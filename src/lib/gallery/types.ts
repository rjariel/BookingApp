/** One file as Drive v3 `files.list` returns it (only the fields we ask for). */
export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  description?: string;
  createdTime: string;
  modifiedTime: string;
  md5Checksum?: string;
  size?: string;
  imageMediaMetadata?: { width?: number; height?: number; rotation?: number };
};

/** A direct subfolder of the gallery root folder, with its image files. */
export type DriveFolder = { id: string; name: string; files: DriveFile[] };

/** One successful listing of the gallery root folder. */
export type DriveListing = { folders: DriveFolder[] };

export type GalleryPhoto = {
  /** Drive file id, or "bundled:<slug>" for a photo shipped with the app. */
  id: string;
  /** "/gallery-image/<id>?v=<modified ms>" or "/site/photos/<file>.jpg". */
  src: string;
  /** Displayed size (rotation applied). */
  width: number;
  height: number;
  orientation: 'portrait' | 'landscape' | 'square';
  /** Caption or generic text. Never derived from the filename. */
  alt: string;
  /** Category slugs. */
  categories: string[];
};

export type GalleryCategory = { slug: string; label: string; photoIds: string[] };

export type GalleryData = {
  source: 'drive' | 'stale' | 'bundled';
  /** ISO time of the listing in use. */
  refreshedAt: string;
  /** Non-empty categories in display order. */
  categories: GalleryCategory[];
  /** "All" order, de-duplicated. */
  allPhotoIds: string[];
  /** Hero carousel order, max 16. */
  featuredPhotoIds: string[];
  photos: Record<string, GalleryPhoto>;
};
