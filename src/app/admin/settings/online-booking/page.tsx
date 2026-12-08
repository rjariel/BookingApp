import { headers } from 'next/headers';
import { requireModule } from '@/lib/permissions';
import { getOnlineBookingSettings } from '@/lib/store-settings';
import { OnlineBookingForm } from './_components/OnlineBookingForm';

export const metadata = { title: 'Online Booking' };

export default async function OnlineBookingSettingsPage() {
  await requireModule('settings');
  const [settings, h] = await Promise.all([getOnlineBookingSettings(), headers()]);
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? '';
  const proto = h.get('x-forwarded-proto') ?? 'https';
  const publicUrl = `${proto}://${host}/book`;

  return (
    <div className="px-4 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">Online Booking</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          The public form where clients pick a package, date and time, add notes, and upload their
          GCash receipt. Times come from your store hours and existing bookings.
        </p>
        <p className="mt-3 text-sm">
          <span className="text-zinc-500">Link to share: </span>
          <a
            href="/book"
            target="_blank"
            rel="noopener"
            className="font-medium text-zinc-900 underline underline-offset-2 dark:text-zinc-100"
          >
            {publicUrl}
          </a>
          {!settings.enabled && <span className="ml-2 text-xs text-zinc-500">(currently off)</span>}
        </p>
      </div>

      <OnlineBookingForm enabled={settings.enabled} />
    </div>
  );
}
