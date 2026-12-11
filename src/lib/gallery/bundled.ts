import type { GalleryData, GalleryPhoto } from './types';

/**
 * Photos shipped with the app (`public/site/photos/`): the approved gallery and
 * hero carousel from the design, used whenever Drive has no usable photos or
 * can't be read. If a customer withdraws consent for one of these, delete the
 * file AND its entries here (removing it from Drive doesn't remove these).
 */

const SIZE: Record<string, [number, number]> = {
  'friends-graduation-group': [1280, 1920],
};

function bundledPhoto(id: string, file: string, alt: string, categories: string[]): GalleryPhoto {
  const [width, height] = SIZE[file] ?? [1066, 1600];
  return {
    id,
    src: `/site/photos/${file}.jpg`,
    width,
    height,
    orientation: 'portrait',
    alt,
    categories,
  };
}

/** The 8 approved filters, in the approved order. */
export const KNOWN_CATEGORIES = [
  'Solo',
  'Couples',
  'Friends',
  'Family',
  'Birthday',
  'Graduation',
  'Anniversary',
  'Casual',
] as const;

const A = 'A real photo from a session at The Studio — ';

// The 16 tiles of the approved gallery page, in order, with their verbatim alt text.
const GALLERY_TILES: Array<[file: string, category: string, alt: string]> = [
  [
    'toddler-birthday-portrait',
    'solo',
    `${A}a toddler in a yellow party dress, hands under her chin, smiling beside a birthday balloon.`,
  ],
  [
    'couple-dance-dip',
    'couples',
    `${A}a couple mid-laugh in a playful dance-dip pose, one of them holding up a phone.`,
  ],
  [
    'friends-graduation-group',
    'friends',
    `${A}five friends in graduation caps and gowns, arms around each other, laughing together.`,
  ],
  [
    'family-multigenerational-group',
    'family',
    `${A}a multi-generational family of seven posed together, including two family members in graduation caps and gowns.`,
  ],
  [
    'toddler-birthday-portrait',
    'birthday',
    `${A}a toddler in a yellow party dress smiling beside a birthday balloon and a basket of apples.`,
  ],
  [
    'graduates-red-backdrop',
    'graduation',
    `${A}two seated and two standing graduates in caps and gowns against a red backdrop.`,
  ],
  [
    'couple-formal-bouquet',
    'anniversary',
    `${A}a couple dressed formally, seated together, the woman holding a bouquet of white flowers.`,
  ],
  [
    'couple-matching-outfits',
    'casual',
    `${A}a couple in matching blue polo shirts, smiling together.`,
  ],
  [
    'toddler-birthday-peekaboo',
    'solo',
    `${A}the same toddler in a yellow party dress, peeking out playfully from behind a birthday balloon.`,
  ],
  [
    'couple-hug-from-behind',
    'couples',
    `${A}a couple relaxed and smiling, one hugging the other from behind.`,
  ],
  [
    'friends-graduation-blowing-kiss',
    'friends',
    `${A}the same five friends in graduation caps and gowns, blowing kisses toward the camera.`,
  ],
  [
    'family-playful-lean',
    'family',
    `${A}a father holding his toddler and a mother in sunglasses, both leaning in playfully toward the camera.`,
  ],
  [
    'toddler-birthday-peekaboo',
    'birthday',
    `${A}a toddler peeking out from behind a number-shaped birthday balloon.`,
  ],
  [
    'graduates-mixed-gowns',
    'graduation',
    `${A}four graduates in caps and gowns, two seated and two standing, against a gray backdrop.`,
  ],
  [
    'couple-proposal',
    'anniversary',
    `${A}a man kneeling with a ring and a rose, proposing to a woman who is covering her mouth in surprise.`,
  ],
  [
    'couple-holding-hands',
    'casual',
    `${A}a couple smiling and holding hands, walking together toward the camera.`,
  ],
];

// Hero carousel: column A scrolls up, column B down (approved order).
const HERO_A = [
  'couple-dance-dip',
  'family-multigenerational-group',
  'toddler-birthday-portrait',
  'friends-graduation-group',
  'couple-proposal',
  'family-playful-lean',
  'graduates-red-backdrop',
  'couple-matching-outfits',
];
const HERO_B = [
  'couple-holding-hands',
  'graduates-mixed-gowns',
  'family-seated-matching-outfits',
  'toddler-birthday-peekaboo',
  'couple-formal-bouquet',
  'friends-graduation-blowing-kiss',
  'couple-hug-from-behind',
];

/** Bundled hero photos, interleaved A0, B0, A1, B1… so even/odd indexes split back into A/B. */
export function bundledHeroPhotos(): GalleryPhoto[] {
  const out: GalleryPhoto[] = [];
  for (let i = 0; i < Math.max(HERO_A.length, HERO_B.length); i++) {
    for (const file of [HERO_A[i], HERO_B[i]]) {
      if (file) out.push(bundledPhoto(`bundled:hero-${file}`, file, '', []));
    }
  }
  return out;
}

/** The complete bundled gallery (fallback mode). */
export function bundledGallery(now: Date = new Date()): GalleryData {
  const photos: Record<string, GalleryPhoto> = {};
  const allPhotoIds: string[] = [];
  for (const [file, category, alt] of GALLERY_TILES) {
    const id = `bundled:${file}-${category}`;
    photos[id] = bundledPhoto(id, file, alt, [category]);
    allPhotoIds.push(id);
  }
  const categories = KNOWN_CATEGORIES.map((label) => {
    const slug = label.toLowerCase();
    return {
      slug,
      label,
      photoIds: allPhotoIds.filter((id) => photos[id]?.categories[0] === slug),
    };
  }).filter((c) => c.photoIds.length > 0);

  const hero = bundledHeroPhotos();
  for (const p of hero) photos[p.id] = p;

  return {
    source: 'bundled',
    refreshedAt: now.toISOString(),
    categories,
    allPhotoIds,
    featuredPhotoIds: hero.map((p) => p.id),
    photos,
  };
}

/** Face-safe crop for a photo frame (design handoff §9 and §18.3). */
export function photoObjectPosition(photo: GalleryPhoto): string {
  if (photo.id.startsWith('bundled:')) {
    return photo.src.includes('family-playful-lean') ? '50% 40%' : '50% 25%';
  }
  return photo.orientation === 'landscape' ? '50% 40%' : '50% 30%';
}
