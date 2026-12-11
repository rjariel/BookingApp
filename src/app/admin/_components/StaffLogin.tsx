import LoginForm from '@/components/LoginForm';
import { passwordResetEnabled } from '@/lib/email';
import type { StudioProfile } from '@/lib/store-settings';

/** The staff sign-in screen shown at /admin when signed out. */
export default function StaffLogin({ studio }: { studio: StudioProfile }) {
  return (
    <div className="w-full max-w-sm">
      <div className="flex flex-col gap-8">
        <header className="flex flex-col gap-1">
          <div className="flex items-center gap-2.5">
            {studio.logoUrl && (
              // biome-ignore lint/performance/noImgElement: arbitrary uploaded/data-URL logo, not a next/image-optimizable static asset
              <img
                src={studio.logoUrl}
                alt={studio.studioName}
                className="h-8 w-8 rounded-lg object-contain"
              />
            )}
            <h1 className="text-2xl font-semibold tracking-tight">{studio.studioName}</h1>
          </div>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">Admin &amp; staff portal</p>
        </header>

        <LoginForm showForgotPassword={passwordResetEnabled()} />

        {/* Plain link: a full page load, so no app styles carry over to the website. */}
        <a
          href="/"
          className="text-center text-xs text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
        >
          ← Back to the website
        </a>
      </div>
    </div>
  );
}
