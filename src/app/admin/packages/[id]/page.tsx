import { eq, isNull } from 'drizzle-orm';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { db } from '@/db';
import {
  addons,
  inventoryItems,
  packageAddons,
  packageImages,
  packageItems,
  packages,
} from '@/db/schema';
import { isAdmin } from '@/lib/auth-utils';
import { packageImageUrl } from '@/lib/package-image';
import { requireModule } from '@/lib/permissions';
import PackageAddonsManager from '../_components/PackageAddonsManager';
import PackageForm from '../_components/PackageForm';
import PackageImageUploader from '../_components/PackageImageUploader';
import PackageItemsManager from '../_components/PackageItemsManager';
import ToggleActiveButton from '../_components/ToggleActiveButton';
import { updatePackage } from '../actions';

export const metadata = { title: 'Edit Package — BookingApp' };

export default async function EditPackagePage({ params }: { params: Promise<{ id: string }> }) {
  // Staff with the packages module see the package read-only; only the sample
  // image is editable for them. Every edit action re-checks requireAdmin().
  await requireModule('packages');
  const admin = await isAdmin();

  const { id } = await params;

  const [pkg] = await db.select().from(packages).where(eq(packages.id, id)).limit(1);

  if (!pkg) notFound();

  const [image] = await db
    .select({ updatedAt: packageImages.updatedAt })
    .from(packageImages)
    .where(eq(packageImages.packageId, id))
    .limit(1);
  const imageUrl = image ? packageImageUrl(id, image.updatedAt) : null;

  // Fetch package items with inventory details
  const pkgItems = await db
    .select({
      itemId: packageItems.itemId,
      qty: packageItems.qty,
      name: inventoryItems.name,
      price: inventoryItems.price,
    })
    .from(packageItems)
    .innerJoin(inventoryItems, eq(packageItems.itemId, inventoryItems.id))
    .where(eq(packageItems.packageId, id));

  // Fetch all active inventory items
  const allItems = await db.select().from(inventoryItems).where(eq(inventoryItems.active, true));

  // Fetch global add-ons (packageId IS NULL)
  const globalAddons = await db.select().from(addons).where(isNull(addons.packageId));

  // Fetch linked global add-ons for this package
  const linkedGlobalAddonIds = await db
    .select({ addonId: packageAddons.addonId })
    .from(packageAddons)
    .where(eq(packageAddons.packageId, id));

  // Fetch custom add-ons for this package
  const customAddons = await db.select().from(addons).where(eq(addons.packageId, id));

  // Combine global add-ons with link status
  const globalAddonsWithStatus = globalAddons.map((addon) => ({
    ...addon,
    isLinked: linkedGlobalAddonIds.some((link) => link.addonId === addon.id),
  }));

  const uploader = (
    <PackageImageUploader packageId={id} packageName={pkg.name} imageUrl={imageUrl} />
  );

  if (!admin) {
    const addonList = [...globalAddonsWithStatus.filter((a) => a.isLinked), ...customAddons].filter(
      (a) => a.active,
    );
    return (
      <div className="p-6">
        <div className="mb-6">
          <Link
            href="/admin/packages"
            className="text-sm text-zinc-500 underline hover:text-zinc-800 dark:hover:text-zinc-200"
          >
            ← Packages
          </Link>
          <h1 className="mt-2 text-xl font-semibold text-zinc-900 dark:text-zinc-100">
            {pkg.name}
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            View only. You can upload a sample image; ask an admin to change anything else.
          </p>
        </div>

        <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
          <div className="w-full max-w-lg space-y-6 rounded-lg border border-zinc-200 p-5 text-sm dark:border-zinc-800">
            <dl className="grid grid-cols-2 gap-4">
              <ReadOnlyField label="Price" value={`₱${Number(pkg.price).toFixed(2)}`} />
              <ReadOnlyField
                label="Duration"
                value={pkg.durationMin === 0 ? 'No studio time' : `${pkg.durationMin} min`}
              />
              <ReadOnlyField label="Status" value={pkg.active ? 'Active' : 'Inactive'} />
            </dl>
            {pkg.details && <ReadOnlyField label="Details" value={pkg.details} />}
            <ReadOnlyList
              title="Included items"
              empty="No items included."
              rows={pkgItems.map((i) => ({ key: i.itemId, label: `${i.qty} × ${i.name}` }))}
            />
            <ReadOnlyList
              title="Add-ons"
              empty="No add-ons."
              rows={addonList.map((a) => ({
                key: a.id,
                label: a.name,
                value: `₱${Number(a.price).toFixed(2)}`,
              }))}
            />
          </div>
          <div className="w-full max-w-xs">{uploader}</div>
        </div>
      </div>
    );
  }

  async function action(formData: FormData) {
    'use server';
    const result = await updatePackage(id, formData);
    if (result.ok) redirect('/admin/packages');
    return result;
  }

  return (
    <div className="p-6">
      <div className="mb-6">
        <Link
          href="/admin/packages"
          className="text-sm text-zinc-500 underline hover:text-zinc-800 dark:hover:text-zinc-200"
        >
          ← Packages
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-zinc-900 dark:text-zinc-100">{pkg.name}</h1>
      </div>

      <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
        {/* Left column: Edit form + items manager + add-ons manager */}
        <div className="w-full max-w-lg space-y-6">
          <PackageForm pkg={pkg} action={action} submitLabel="Save changes" />
          <PackageItemsManager packageId={id} items={pkgItems} allInventoryItems={allItems} />
          <PackageAddonsManager
            packageId={id}
            globalAddons={globalAddonsWithStatus}
            customAddons={customAddons}
          />
        </div>

        {/* Status panel */}
        <div className="w-full max-w-xs rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
          <h2 className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">Status</h2>
          <p className="mb-4 text-sm text-zinc-500">
            {pkg.active
              ? 'This package is active and selectable in bookings.'
              : 'This package is inactive and hidden from booking forms.'}
          </p>
          <ToggleActiveButton id={pkg.id} active={pkg.active} />
          <div className="mt-6">{uploader}</div>
        </div>
      </div>
    </div>
  );
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-zinc-500">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line text-zinc-900 dark:text-zinc-100">{value}</dd>
    </div>
  );
}

function ReadOnlyList({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: { key: string; label: string; value?: string }[];
}) {
  return (
    <div>
      <h2 className="mb-1 text-xs font-medium text-zinc-500">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-zinc-400">{empty}</p>
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {rows.map((r) => (
            <li key={r.key} className="flex justify-between gap-4 py-1.5">
              <span className="text-zinc-800 dark:text-zinc-200">{r.label}</span>
              {r.value && <span className="text-zinc-500">{r.value}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
