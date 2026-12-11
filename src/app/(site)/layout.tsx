import { Bricolage_Grotesque, Plus_Jakarta_Sans } from 'next/font/google';
import './site.css';

// Loaded here, not in the root layout, so the admin bundle doesn't pay for
// them. latin-ext is required: it holds the peso sign (₱).
const display = Bricolage_Grotesque({
  subsets: ['latin', 'latin-ext'],
  axes: ['opsz'],
  variable: '--font-display',
  display: 'swap',
});
const body = Plus_Jakarta_Sans({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600', '700'],
  style: ['normal', 'italic'],
  variable: '--font-body',
  display: 'swap',
});

/** The public website (`/`, `/gallery`): light-only, its own fonts and styles. */
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-site="public" className={`${display.variable} ${body.variable}`}>
      {children}
    </div>
  );
}
