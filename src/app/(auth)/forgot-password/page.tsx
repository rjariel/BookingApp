import { redirect } from 'next/navigation';
import { passwordResetEnabled } from '@/lib/email';
import ForgotPasswordForm from './ForgotPasswordForm';

export default function ForgotPasswordPage() {
  // Hidden until email delivery is configured (see passwordResetEnabled).
  if (!passwordResetEnabled()) redirect('/login');
  return <ForgotPasswordForm />;
}
