import Link from 'next/link';
import { connection } from 'next/server';
import { passwordResetEnabled } from '@/lib/email';
import ForgotPasswordForm from './ForgotPasswordForm';

export default async function ForgotPasswordPage() {
  // Decide per request: whether email reset is on depends on runtime env, not build time.
  await connection();
  if (passwordResetEnabled()) return <ForgotPasswordForm />;

  // No email delivery configured (see passwordResetEnabled): an admin resets it instead.
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Forgot your password?</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Ask the studio admin to set a new password for you. Admins can do this in{' '}
          <span className="font-medium text-zinc-800 dark:text-zinc-200">Employees</span> → your
          name →{' '}
          <span className="font-medium text-zinc-800 dark:text-zinc-200">Change password</span>.
        </p>
      </header>
      <Link
        href="/admin"
        className="text-sm text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
      >
        ← Back to sign in
      </Link>
    </div>
  );
}
