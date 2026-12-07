import 'server-only';
import { env } from '@/env';

interface ResetEmailPayload {
  to: string;
  resetUrl: string;
}

/**
 * Password reset needs a real mailer and a public base URL for the link.
 * In production it stays off until both RESEND_API_KEY and AUTH_URL are set —
 * otherwise the link would only be written to the server logs (and point at
 * localhost). Development keeps the console fallback.
 */
export function passwordResetEnabled(): boolean {
  if (process.env.NODE_ENV !== 'production') return true;
  return Boolean(env.RESEND_API_KEY && env.AUTH_URL);
}

export async function sendPasswordResetEmail({ to, resetUrl }: ResetEmailPayload) {
  // Dev fallback: log the link so the flow works without a Resend key.
  if (!env.RESEND_API_KEY) {
    console.log(`[email] Password reset link for ${to}: ${resetUrl}`);
    return;
  }

  const { Resend } = await import('resend');
  const resend = new Resend(env.RESEND_API_KEY);

  await resend.emails.send({
    from: 'BookingApp <noreply@yourdomain.com>',
    to,
    subject: 'Reset your password',
    html: `
      <p>Click the link below to reset your password. It expires in 1 hour.</p>
      <p><a href="${resetUrl}">${resetUrl}</a></p>
      <p>If you didn't request this, ignore this email.</p>
    `,
  });
}
