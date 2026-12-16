import type { Metadata } from 'next';
import { signOut } from '@/auth';
import type { ModuleSlug } from '@/lib/permissions';
import { getSessionWithModules } from '@/lib/permissions';
import { getStudioProfile } from '@/lib/store-settings';
import packageJson from '../../../package.json';
import MobileNav from './_components/MobileNav';
import NavDropdown from './_components/NavDropdown';
import NavLink from './_components/NavLink';
import SettingsDropdown from './_components/SettingsDropdown';
import StaffLogin from './_components/StaffLogin';

// Staff-only: keep every admin page (and the login at /admin) out of search results.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Shown when the user has `module` (or any one of them, for a list). */
type NavItem = {
  href: string;
  label: string;
  module: ModuleSlug | ModuleSlug[];
  /** Shown to admins only, whatever modules the role grants. */
  adminOnly?: boolean;
};
type NavGroup = { label?: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    items: [{ href: '/admin', label: 'Dashboard', module: 'dashboard' }],
  },
  {
    label: 'Operations',
    items: [
      { href: '/admin/bookings', label: 'Bookings', module: 'bookings' },
      { href: '/admin/inventory', label: 'Inventory', module: 'inventory' },
      { href: '/admin/packages', label: 'Packages', module: 'packages' },
      { href: '/admin/addons', label: 'Add-ons', module: 'addons' },
      { href: '/admin/employees', label: 'Employees', module: 'employees' },
      { href: '/admin/duty', label: 'Duty', module: 'duty' },
    ],
  },
  {
    label: 'Finance',
    items: [
      // Cash Flow + Expenses, one page with tabs.
      { href: '/admin/finances', label: 'Finance', module: ['cashflow', 'expenses'] },
      { href: '/admin/reports', label: 'Reports', module: 'cashflow' },
      { href: '/admin/audit', label: 'Audit', module: 'cashflow', adminOnly: true },
    ],
  },
];

function hasAny(modules: Set<ModuleSlug>, needed: ModuleSlug | ModuleSlug[]) {
  return (Array.isArray(needed) ? needed : [needed]).some((m) => modules.has(m));
}

const SETTINGS_ITEMS: NavItem[] = [
  { href: '/admin/settings/studio', label: 'Studio Profile', module: 'settings' },
  { href: '/admin/settings/store-hours', label: 'Store Hours', module: 'settings' },
  { href: '/admin/settings/online-booking', label: 'Online Booking', module: 'settings' },
  { href: '/admin/settings/payment-modes', label: 'Payment Modes', module: 'payment_modes' },
  { href: '/admin/settings/expense-types', label: 'Expense Types', module: 'expense_types' },
  { href: '/admin/settings/users', label: 'User Permissions', module: 'settings' },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Independent lookups — fetch together rather than one after the other.
  const [ctx, studio] = await Promise.all([getSessionWithModules(), getStudioProfile()]);
  // Signed out: /admin shows the staff login in place (deeper admin URLs are
  // redirected here by proxy.ts). No admin header, nav or footer.
  if (!ctx) {
    return (
      <main className="flex min-h-screen items-center justify-center px-4">
        <StaffLogin studio={studio} />
      </main>
    );
  }

  const { user, modules } = ctx;
  const isAdmin = user.role === 'admin';

  const visibleNavGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => hasAny(modules, item.module) && (!item.adminOnly || isAdmin),
    ),
  })).filter((group) => group.items.length > 0);

  const visibleSettings = SETTINGS_ITEMS.filter((item) => hasAny(modules, item.module));

  const signOutAction = async () => {
    'use server';
    await signOut({ redirectTo: '/admin' });
  };

  return (
    <div className="flex min-h-full flex-col">
      {/* Top nav — sticky so it stays visible while scrolling any admin page */}
      <header className="sticky top-0 z-40 flex h-12 items-center justify-between border-b border-zinc-200 bg-white px-4 dark:border-zinc-800 dark:bg-zinc-950">
        {/* Left: burger (mobile) + logo + desktop nav */}
        <div className="flex items-center gap-3 md:gap-6">
          {/* Burger — mobile only */}
          <div className="md:hidden">
            <MobileNav
              navGroups={visibleNavGroups}
              settingsItems={visibleSettings}
              userName={user.name ?? user.email ?? ''}
              isAdmin={isAdmin}
              studioName={studio.studioName}
              logoUrl={studio.logoUrl}
              signOutAction={signOutAction}
              showRoadmap={isAdmin}
            />
          </div>

          {/* Logo + studio name */}
          <div className="flex items-center gap-2">
            {studio.logoUrl && (
              // biome-ignore lint/performance/noImgElement: arbitrary uploaded/data-URL logo, not a next/image-optimizable static asset
              <img
                src={studio.logoUrl}
                alt={studio.studioName}
                className="h-6 w-6 rounded object-contain"
              />
            )}
            <span className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              {studio.studioName}
            </span>
          </div>

          {/* Desktop nav — hidden on mobile */}
          <nav className="hidden items-center gap-0.5 md:flex">
            {visibleNavGroups.map((group) =>
              group.label ? (
                <NavDropdown key={group.label} label={group.label} items={group.items} />
              ) : (
                group.items.map((item) => (
                  <NavLink key={item.href} href={item.href} exact={item.href === '/admin'}>
                    {item.label}
                  </NavLink>
                ))
              ),
            )}
            {visibleSettings.length > 0 && <SettingsDropdown items={visibleSettings} />}
            {isAdmin && <NavLink href="/admin/roadmap">Roadmap</NavLink>}
          </nav>
        </div>

        {/* Right: user info + sign out — desktop only */}
        <div className="hidden items-center gap-3 md:flex">
          <span className="text-xs text-zinc-500">
            {user.name ?? user.email}
            {isAdmin && (
              <span className="ml-1.5 rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 dark:bg-zinc-800">
                admin
              </span>
            )}
          </span>
          <form action={signOutAction}>
            <button
              type="submit"
              className="rounded-md border border-zinc-200 px-2.5 py-1 text-xs text-zinc-600 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              Sign out
            </button>
          </form>
        </div>
      </header>

      {/* Main */}
      <main className="flex-1">{children}</main>

      {/* Footer */}
      <footer className="border-t border-zinc-200 px-4 py-3 text-center text-xs text-zinc-400 dark:border-zinc-800 dark:text-zinc-600">
        {studio.studioName} · v{packageJson.version}
      </footer>
    </div>
  );
}
