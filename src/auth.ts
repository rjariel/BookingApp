import { and, eq, gt, or, sql } from 'drizzle-orm';
import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { cache } from 'react';
import { z } from 'zod';
import { authConfig } from '@/auth.config';
import { db } from '@/db';
import { activityLog, roles, users } from '@/db/schema';
import { logActivity } from '@/lib/activity-log';
import { verifyPassword } from '@/lib/password';

/**
 * Current access for a signed-in user, read fresh from the database.
 * The JWT lives 30 days, so without this a deactivated user (or a demoted
 * admin) would keep their old access until the token expired. Cached per
 * request so the layout, page and actions share one lookup.
 */
const loadUserAccess = cache(async (userId: string) => {
  const [row] = await db
    .select({
      active: users.active,
      role: users.role,
      roleId: users.roleId,
      roleName: roles.name,
    })
    .from(users)
    .leftJoin(roles, eq(users.roleId, roles.id))
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
});

// Brute-force guard: after this many wrong passwords on one account, sign-in
// for that account is refused for the rest of the window. Counted from the
// activity log, reset by a successful sign-in.
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

async function recentFailedLogins(userId: string): Promise<number> {
  const since = new Date(Date.now() - LOCKOUT_WINDOW_MS);
  const [row] = await db
    .select({ failures: sql<number>`count(*)::int` })
    .from(activityLog)
    .where(
      and(
        eq(activityLog.action, 'login_failed'),
        eq(activityLog.entityId, userId),
        gt(activityLog.createdAt, since),
        sql`${activityLog.createdAt} > coalesce((select max(created_at) from activity_log where action = 'login' and entity_id = ${userId}), '-infinity'::timestamptz)`,
      ),
    );
  return row?.failures ?? 0;
}

const credentialsSchema = z.object({
  login: z.string().min(1),
  password: z.string().min(1),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60 }, // 30 days
  jwt: { maxAge: 30 * 24 * 60 * 60 },
  providers: [
    Credentials({
      credentials: {
        login: { label: 'Email or Username', type: 'text' },
        password: { label: 'Password', type: 'password' },
      },
      authorize: async (credentials) => {
        const parsed = credentialsSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const { login, password } = parsed.data;
        const normalized = login.toLowerCase();

        const [user] = await db
          .select()
          .from(users)
          .where(or(eq(users.email, normalized), eq(users.username, normalized)))
          .limit(1);

        if (!user?.active) return null;

        if ((await recentFailedLogins(user.id)) >= MAX_FAILED_LOGINS) return null;

        const valid = await verifyPassword(user.passwordHash, password);
        if (!valid) {
          await logActivity({ action: 'login_failed', entityType: 'user', entityId: user.id });
          return null;
        }
        await logActivity({
          actorId: user.id,
          action: 'login',
          entityType: 'user',
          entityId: user.id,
        });

        // Load the role name if a role is assigned
        let roleName: string | undefined;
        if (user.roleId) {
          const role = await db.query.roles.findFirst({ where: eq(roles.id, user.roleId) });
          roleName = role?.name;
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name ?? undefined,
          role: user.role,
          roleId: user.roleId ?? undefined,
          roleName,
        };
      },
    }),
  ],
  callbacks: {
    // Keep the edge-safe authorized guard from authConfig.
    authorized: authConfig.callbacks?.authorized,
    async jwt({ token, user }) {
      if (user) {
        token.role = user.role;
        token.roleId = user.roleId;
        token.roleName = user.roleName;
        return token;
      }
      // Every later request: re-check the user. Returning null ends the session,
      // so deactivation and role changes take effect immediately.
      if (!token.sub) return null;
      const access = await loadUserAccess(token.sub);
      if (!access?.active) return null;
      token.role = access.role;
      token.roleId = access.roleId ?? undefined;
      token.roleName = access.roleName ?? undefined;
      return token;
    },
    session({ session, token }) {
      // Preserve user.id (set from token.sub by default in authConfig).
      if (token.sub) session.user.id = token.sub;
      if (token.role) session.user.role = token.role as 'admin' | 'staff' | 'client';
      session.user.roleId = token.roleId as string | undefined;
      session.user.roleName = token.roleName as string | undefined;
      return session;
    },
  },
});
