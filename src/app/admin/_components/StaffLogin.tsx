import { BrandLogo } from '@/components/BrandLogo';
import LoginForm from '@/components/LoginForm';
import type { StudioProfile } from '@/lib/store-settings';

/** The staff sign-in screen shown at /admin when signed out. */
export default function StaffLogin({ studio }: { studio: StudioProfile }) {
  return (
    <div className="w-full max-w-sm">
      <div className="flex flex-col gap-8">
        <header className="flex flex-col gap-1">
          <h1>
            <BrandLogo alt={studio.studioName} className="h-20" />
          </h1>
          <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">Admin &amp; staff portal</p>
        </header>

        <LoginForm />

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
