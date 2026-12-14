import 'server-only';
import { env } from '@/env';

interface ResetEmailPayload {
  to: string;
  resetUrl: string;
}

/**
 * Password reset emails go out through the studio's Gmail account (SMTP with a
 * Google App Password). In production reset stays off until GMAIL_USER,
 * GMAIL_APP_PASSWORD and AUTH_URL are all set; otherwise the link would only be
 * written to the server logs (and point at localhost), and /forgot-password
 * tells staff to ask an admin instead. Development keeps the console fallback.
 */
export function passwordResetEnabled(): boolean {
  if (process.env.NODE_ENV !== 'production') return true;
  return Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD && env.AUTH_URL);
}

/** Sends the reset link. Throws if Gmail refuses the message. */
export async function sendPasswordResetEmail({ to, resetUrl }: ResetEmailPayload) {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) {
    // Dev fallback: log the link so the flow works without mail credentials.
    console.log(`[email] Password reset link for ${to}: ${resetUrl}`);
    return;
  }

  const nodemailer = await import('nodemailer');
  const transport = nodemailer.createTransport({
    service: 'gmail',
    // App Passwords are shown with spaces; Gmail wants the 16 characters only.
    auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD.replace(/\s+/g, '') },
  });

  await transport.sendMail({
    from: { name: env.EMAIL_FROM_NAME ?? 'Studio staff portal', address: env.GMAIL_USER },
    to,
    subject: 'Reset your staff portal password',
    text: [
      'Someone asked to reset the password for your staff account.',
      '',
      `Open this link to choose a new password (it expires in 1 hour):`,
      resetUrl,
      '',
      "If you didn't ask for this, ignore this email. Your password stays the same.",
    ].join('\n'),
    html: `
      <p>Someone asked to reset the password for your staff account.</p>
      <p><a href="${resetUrl}">Choose a new password</a> (the link expires in 1 hour).</p>
      <p>If you didn't ask for this, ignore this email. Your password stays the same.</p>
    `,
  });
}
