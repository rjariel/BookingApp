'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { compressImage } from '@/lib/compress-image';
import { removePackageImage, setPackageImage } from '../actions';

/** Sample photo for a package: upload, replace or remove. Open to staff too. */
export default function PackageImageUploader({
  packageId,
  packageName,
  imageUrl,
}: {
  packageId: string;
  packageName: string;
  /** Current image URL, or null when the package has none. */
  imageUrl: string | null;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(imageUrl);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // choosing the same file again still fires
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Choose an image (JPG, PNG or WebP).');
      return;
    }
    let dataUrl: string;
    try {
      dataUrl = await compressImage(file, 1600, 0.8);
    } catch {
      setError('We couldn’t read that image. Try a JPG or PNG.');
      return;
    }
    const previous = preview;
    setPreview(dataUrl);
    startTransition(async () => {
      const result = await setPackageImage(packageId, dataUrl);
      if (!result.ok) {
        setPreview(previous);
        setError(result.error);
      }
    });
  }

  function onRemove() {
    setError(null);
    const previous = preview;
    setPreview(null);
    startTransition(async () => {
      const result = await removePackageImage(packageId);
      if (!result.ok) {
        setPreview(previous);
        setError(result.error);
      }
    });
  }

  return (
    <section className="rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
      <h2 className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">Sample image</h2>
      <p className="mb-3 text-xs text-zinc-500">A photo that shows what this package looks like.</p>

      {preview ? (
        // biome-ignore lint/performance/noImgElement: data URL / route preview, not a static asset
        <img
          src={preview}
          alt={`Sample of the ${packageName} package`}
          className="mb-3 aspect-[4/3] w-full rounded-md border border-zinc-200 object-cover dark:border-zinc-800"
        />
      ) : (
        <div className="mb-3 flex aspect-[4/3] w-full items-center justify-center rounded-md border border-dashed border-zinc-300 text-xs text-zinc-400 dark:border-zinc-700">
          No sample image yet
        </div>
      )}

      {error && (
        <p role="alert" className="mb-3 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        onChange={onFileChange}
        disabled={pending}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={pending}
          className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-80 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {pending ? 'Saving…' : preview ? 'Replace image' : 'Upload image'}
        </button>
        {preview && !pending && (
          <button
            type="button"
            onClick={onRemove}
            className="rounded-md px-3 py-1.5 text-sm text-zinc-500 underline-offset-2 hover:text-red-600 hover:underline"
          >
            Remove image
          </button>
        )}
      </div>
    </section>
  );
}
