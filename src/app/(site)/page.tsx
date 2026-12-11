import type { Metadata } from 'next';
import Image from 'next/image';
import { connection } from 'next/server';
import { type BookablePackageRow, loadBookablePackages } from '@/lib/bookable-packages';
import { getGallery } from '@/lib/gallery';
import { detailLines, durationText, heroFromStats, peso } from '@/lib/package-format';
import { bookCta, fmtHours, MAPS_SEARCH_URL, SITE } from '@/lib/public-site';
import { getOnlineBookingSettings, getStoreHours } from '@/lib/store-settings';
import CtaLink from './_components/CtaLink';
import HeroCarousel from './_components/HeroCarousel';
import { CheckIcon, ClockIcon, MailIcon, PhoneIcon, PinIcon } from './_components/icons';
import SiteShell from './_components/SiteShell';

export const metadata: Metadata = {
  title: 'The Studio — Self-Shoot Photography in Dasmariñas',
  description:
    'Your moment. Your camera. Your way. The Studio is a self-shoot photography studio in Dasmariñas, Cavite — no photographer, no pressure, just you.',
};

const A = 'A real photo from a session at The Studio';

/** A bundled photo filling its `.frame` / container. */
function StaticPhoto({ file, alt, sizes }: { file: string; alt: string; sizes: string }) {
  return <Image src={`/site/photos/${file}.jpg`} alt={alt} fill sizes={sizes} />;
}

async function loadPackages(): Promise<BookablePackageRow[] | null> {
  try {
    const rows = await loadBookablePackages();
    return rows.length > 0 ? rows : null;
  } catch (err) {
    console.error('[site] packages query failed', err);
    return null;
  }
}

async function loadOnlineBookingEnabled(): Promise<boolean> {
  try {
    return (await getOnlineBookingSettings()).enabled;
  } catch (err) {
    // Never send people to a form we can't confirm is open.
    console.error('[site] online booking setting unavailable', err);
    return false;
  }
}

const STEPS = [
  {
    title: 'Arrive & get comfortable',
    text: 'Come as you are — no styling, no hair and makeup required. Settle in, get familiar with the space, and take a minute before the camera starts rolling.',
    file: 'couple-hug-from-behind',
    alt: `${A} — a couple relaxed and smiling, one hugging the other from behind against the studio's plain backdrop.`,
  },
  {
    title: 'Set your scene',
    text: "Choose your backdrop color and the setup that fits your mood — solo, duo, or a full group. The studio's lighting is already dialed in, so you can focus on having fun in front of it.",
    file: 'graduates-red-backdrop',
    alt: `${A}, showing the red backdrop option — four graduates in caps and gowns posed against it.`,
  },
  {
    title: 'Shoot at your own pace',
    text: 'Unlimited shots for your whole time slot. Try a pose, laugh it off, try again. There\'s no one watching the monitor waiting for you to "get it right" — it\'s just your group and the remote.',
    file: 'couple-dance-dip',
    alt: `${A} — a couple mid-laugh in a playful dance-dip pose, one of them holding up a phone.`,
  },
  {
    title: 'Pick your favorites & go',
    text: "Review your shots on the spot and select your keepers within your session's selection window. Soft copies come home with you — plus a complimentary print, so you're not just leaving with a memory card.",
    file: 'couple-holding-hands',
    alt: `${A} — a couple smiling and holding hands, walking together toward the camera.`,
  },
];

const CONTACT_SHEET = [
  {
    file: 'toddler-birthday-portrait',
    ratio: 'portrait',
    tag: 'Solo',
    sizes: '50vw',
    alt: `${A} — a toddler in a yellow party dress, hands under her chin, smiling beside a birthday balloon.`,
  },
  {
    file: 'couple-dance-dip',
    ratio: 'square',
    tag: 'Couples',
    alt: `${A} — a couple mid-laugh in a playful dance-dip pose.`,
  },
  {
    file: 'friends-graduation-group',
    ratio: 'square',
    tag: 'Friends',
    alt: `${A} — five friends in graduation caps and gowns laughing together.`,
  },
  {
    file: 'family-multigenerational-group',
    ratio: 'wide',
    tag: 'Family',
    alt: `${A} — a multi-generational family of seven posed together, including two family members in graduation caps and gowns.`,
  },
  {
    file: 'toddler-birthday-peekaboo',
    ratio: 'square',
    tag: 'Birthday',
    alt: `${A} — the same toddler in a yellow party dress, peeking out playfully from behind a birthday balloon.`,
  },
  {
    file: 'couple-formal-bouquet',
    ratio: 'wide',
    tag: 'Anniversary',
    alt: `${A} — a couple dressed formally, seated together, the woman holding a bouquet of white flowers.`,
  },
];

const OCCASIONS = [
  ['Couple', 'couple-dance-dip', 'a couple mid-laugh in a playful dance-dip pose.'],
  ['Family', 'family-multigenerational-group', 'a multi-generational family posed together.'],
  [
    'Friends',
    'friends-graduation-group',
    'five friends in graduation caps and gowns laughing together.',
  ],
  [
    'Birthday',
    'toddler-birthday-peekaboo',
    'a toddler peeking out playfully from behind a birthday balloon.',
  ],
  [
    'Graduation',
    'graduates-red-backdrop',
    'four graduates in caps and gowns against the red backdrop.',
  ],
  [
    'Anniversary',
    'couple-formal-bouquet',
    'a couple dressed formally, the woman holding a bouquet of white flowers.',
  ],
  [
    'Solo',
    'toddler-birthday-portrait',
    'a toddler in a yellow party dress smiling beside a birthday balloon.',
  ],
  ['Just Because', 'couple-matching-outfits', 'a couple in matching outfits smiling together.'],
] as const;

const STUDIO_POINTS = [
  'Single- and multi-color backdrop options, already lit and ready to go',
  'Professional-grade camera and lighting equipment — no phone-camera photos',
  "A simple handheld remote puts the shutter in your hands, not a stranger's",
  'On-site staff nearby if you need a hand — never hovering over your shoot',
];

// Self-shoot inclusions are not in the DB (owner to confirm, handoff Q2).
const INCLUSIONS = [
  'Unlimited photos for your whole time slot',
  'Time to pick your favorites after your session',
  'Free soft copies',
  'One complimentary 4R print',
];

// Event packages are not in the DB. Their prices are an unconfirmed snapshot of
// the retired booking page, so they ship without prices (handoff Q1).
const EVENT_PACKAGES = [
  {
    name: 'Private Styled Session',
    text: 'Themed props, guided setup, professionally edited photos.',
    items: ['Base rate up to 4 people'],
    note: true,
  },
  {
    name: 'Photo Man Package',
    text: 'A photographer plus photo booth for your event.',
    items: ['2–4 hours of coverage', 'Onsite printing', 'Raw images via Google Drive'],
    note: true,
  },
  {
    name: 'Basic Photo Coverage',
    text: 'Unlimited photo coverage of your event with one photographer.',
    items: ['4 hours, unlimited shots', 'Single photographer'],
    note: true,
  },
  {
    name: 'Studio Rental Only',
    text: 'Bring your own camera and photographer — just the space.',
    items: ['Camera & photographer not included'],
    note: false,
  },
];

export default async function HomePage() {
  // Prices and the booking switch must match /book at any moment.
  await connection();
  const [packages, bookingOn, hours, gallery] = await Promise.all([
    loadPackages(),
    loadOnlineBookingEnabled(),
    getStoreHours(),
    getGallery(),
  ]);
  const cta = bookCta(bookingOn);
  const stats = packages ? heroFromStats(packages) : null;
  const heroPhotos = gallery.featuredPhotoIds
    .map((id) => gallery.photos[id])
    .filter((p) => p !== undefined);

  return (
    <SiteShell page="home" cta={cta} hoursShort={fmtHours(hours.openTime, hours.closeTime, true)}>
      {/* ── Hero ── */}
      <section className="hero hero--split">
        <div className="hero__pane hero__pane--text tone-dark">
          <div className="hero__content reveal">
            <span className="eyebrow">Self-Shoot Studio · Dasmariñas, Cavite</span>
            <h1 className="type-display">
              Your moment.
              <br />
              Your camera.
              <br />
              Your way.
            </h1>
            <p className="lead">
              Step into a private studio, pick up the remote, and take the photos yourself — at your
              own pace, your own angles, your own faces. No photographer directing you. No pressure
              to perform. Just you, having a genuinely good time.
            </p>
            <div className="hero__actions">
              <CtaLink cta={cta} className="btn btn-primary" />
              <a className="btn btn-secondary" href="#experience">
                Explore the Studio
              </a>
            </div>
            <div className="hero__meta">
              {stats && (
                <>
                  <div>
                    <strong>{stats.fromPrice}</strong>
                    <span>Sessions start from</span>
                  </div>
                  <div>
                    <strong>{stats.fromDuration}</strong>
                    <span>Unlimited shots</span>
                  </div>
                </>
              )}
              <div>
                <strong>1–6</strong>
                <span>People per session</span>
              </div>
            </div>
          </div>
        </div>
        <HeroCarousel photos={heroPhotos} />
      </section>

      {/* ── Concept ── */}
      <section className="wrap concept reveal">
        <h2>What "self-shoot" actually means</h2>
        <p>
          No hired photographer stands between you and the camera. You control the shutter — usually
          with a small handheld remote — so every shot happens exactly when you're ready, doing
          exactly what you want. It's the same studio setup as a professional shoot: real lighting,
          real backdrops, real equipment. The only difference is who's holding the camera. You are.
        </p>
      </section>

      {/* ── The Experience ── */}
      <section id="experience" className="wrap section">
        <div className="section-head">
          <span className="eyebrow">The Experience</span>
          <h2>From walking in to walking out with your favorites</h2>
        </div>
        <div className="steps">
          {STEPS.map((s, i) => (
            <div key={s.title} className="step reveal">
              <div className="step__num">{i + 1}</div>
              <div className="step__body">
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
              <div className="step__media">
                <div className="frame frame--r-square">
                  <StaticPhoto file={s.file} alt={s.alt} sizes="(min-width: 780px) 240px, 90vw" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── Gallery preview ── */}
      <section className="tone-dark section">
        <div className="wrap">
          <div className="section-head section-head--wide reveal">
            <span className="eyebrow">The Gallery</span>
            <h2>What your photos will actually look like</h2>
            <p className="lead">
              Every group is different — solo portraits, couples being goofy, friends mid-laugh,
              families squeezed into frame. This is the range of moods the studio is built for.
            </p>
          </div>
          <div className="contact-sheet reveal">
            {CONTACT_SHEET.map((t) => (
              <div key={t.tag} className={`frame frame--r-${t.ratio}`}>
                <StaticPhoto
                  file={t.file}
                  alt={t.alt}
                  sizes={t.sizes ?? '(min-width: 620px) 25vw, 50vw'}
                />
                <span className="frame__tag">{t.tag}</span>
              </div>
            ))}
          </div>
          <p className="package-note reveal">
            Every photo in this preview is real photography from an actual session at The Studio —
            not stock or stand-ins. See the full gallery for more.
          </p>
          <div className="gallery-cta reveal">
            <a className="btn btn-secondary" href="/gallery">
              View the Full Gallery
            </a>
          </div>
        </div>
      </section>

      {/* ── Inside the Studio ── */}
      <section className="wrap section">
        <div className="studio-split">
          <div className="studio-split__media reveal">
            <div className="frame frame--r-tall">
              <div data-parallax className="parallax-plate">
                <StaticPhoto
                  file="family-seated-matching-outfits"
                  alt={`${A}, showing the studio's plain backdrop and simple stool setup — a family of three in matching outfits.`}
                  sizes="(min-width: 960px) 45vw, 100vw"
                />
              </div>
              <span className="frame__tag">Real Studio photo · Studio setup</span>
            </div>
          </div>
          <div className="reveal">
            <span className="eyebrow">Inside the Studio</span>
            <h2>A space built for taking your own photos, not for being told what to do</h2>
            <p className="lead" style={{ marginTop: 'var(--sp-16)' }}>
              Warm, private, and set up so the technical side is already handled — you just show up.
            </p>
            <ul className="studio-split__list">
              {STUDIO_POINTS.map((point) => (
                <li key={point}>
                  <CheckIcon />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ── Packages ── */}
      <section id="packages" className="tone-surface section">
        <div className="wrap">
          <div className="section-head section-head--wide reveal">
            <span className="eyebrow">Packages</span>
            <h2>Pick a session, then just show up</h2>
            <p className="lead">
              Prices come straight from our booking system — the same ones you'll see when you book.
            </p>
          </div>

          <div className="package-groups">
            <div className="reveal">
              <div className="package-group__head">
                <h3>Self-Shoot — the core experience</h3>
                <span className="small">
                  Walk-in friendly · no staff required to hold the camera
                </span>
              </div>
              {packages ? (
                <>
                  <div
                    className="package-grid package-grid--core"
                    data-testid="self-shoot-packages"
                  >
                    {packages.map((p) => {
                      const details = detailLines(p.details);
                      return (
                        <div key={p.id} className="package-card">
                          <h3>{p.name}</h3>
                          <div className="package-card__price">
                            <strong>{peso(parseFloat(p.price))}</strong>
                            <span className="small">per session</span>
                          </div>
                          {details.length > 0 && <p className="small">{details.join(' · ')}</p>}
                          <div className="package-card__meta">
                            <span>{durationText(p.durationMin)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="package-inclusions">
                    <h4>Every self-shoot session includes</h4>
                    <ul>
                      {INCLUSIONS.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </>
              ) : (
                <p className="package-fallback">
                  <a href="/book">See current packages and prices on the booking page →</a>
                </p>
              )}
              <div className="package-group__cta">
                <CtaLink cta={cta} className="btn btn-primary" />
              </div>
            </div>

            <div className="reveal">
              <div className="package-group__head">
                <h3>For Events &amp; Occasions</h3>
                <span className="small">
                  Assisted sessions — message the studio first to confirm availability
                </span>
              </div>
              <div className="package-grid package-grid--events">
                {EVENT_PACKAGES.map((p) => (
                  <div key={p.name} className="package-card">
                    <h3>{p.name}</h3>
                    <p className="small">{p.text}</p>
                    <ul>
                      {p.items.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    {p.note && (
                      <p className="package-card__note">Message us first to confirm availability</p>
                    )}
                  </div>
                ))}
              </div>
              <div className="package-group__cta">
                <a
                  className="btn btn-secondary"
                  href={SITE.facebookUrl}
                  target="_blank"
                  rel="noopener"
                >
                  Message us on Facebook
                </a>
              </div>
            </div>
          </div>

          <p className="package-note reveal">
            Self-shoot prices are always current. Event and rental prices are confirmed when you
            message us.
          </p>
        </div>
      </section>

      {/* ── Occasions ── */}
      <section className="wrap section">
        <div className="section-head reveal">
          <span className="eyebrow">Any Reason Works</span>
          <h2>What brings people through the door</h2>
        </div>
        <div className="occasions reveal">
          {OCCASIONS.map(([label, file, alt]) => (
            <div key={label} className="occasion">
              <div className="occasion__media">
                <StaticPhoto
                  file={file}
                  alt={`${A} — ${alt}`}
                  sizes="(min-width: 620px) 25vw, 100vw"
                />
              </div>
              <div className="occasion__wash" />
              <span>{label}</span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Why The Studio ── */}
      <section className="tone-dark section why">
        <div className="wrap">
          <span className="eyebrow">Why The Studio</span>
          <p className="why__statement">
            No photographer. No pressure.
            <br />
            No awkward posing.
            <br />
            <span className="accent">Just you.</span>
          </p>
          <div className="why__grid">
            <div className="reveal">
              <h3>You're not a model</h3>
              <p>
                And you don't need to be. The whole point is that anyone can walk in, hit the
                shutter, and walk out with photos they actually like.
              </p>
            </div>
            <div className="reveal">
              <h3>No one's watching</h3>
              <p>
                No hovering photographer, no monitor being checked between shots. It's just your
                group and the camera — try things, laugh at the bad ones, keep the good ones.
              </p>
            </div>
            <div className="reveal">
              <h3>Affordable, on purpose</h3>
              <p>
                Self-shoot pricing exists so you can come back for the next occasion without it
                being a splurge.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ── Find Us (no map until the address is confirmed) ── */}
      <section id="location" className="wrap section">
        <div className="location reveal">
          <span className="eyebrow">Find Us</span>
          <h2>Come see the studio</h2>
          <div className="location__facts">
            <div className="location__fact">
              <PinIcon />
              <div>
                <h3>Address</h3>
                <p className="small">{SITE.addressFull}</p>
              </div>
            </div>
            <div className="location__fact">
              <ClockIcon />
              <div>
                <h3>Hours</h3>
                <p className="small">
                  {SITE.daysLong}, {fmtHours(hours.openTime, hours.closeTime)}
                </p>
              </div>
            </div>
            <div className="location__fact">
              <PhoneIcon />
              <div>
                <h3>Phone</h3>
                <p className="small">
                  <a href={SITE.phoneHref}>{SITE.phoneDisplay}</a>
                </p>
              </div>
            </div>
            <div className="location__fact">
              <MailIcon />
              <div>
                <h3>Email</h3>
                <p className="small">
                  <a href={`mailto:${SITE.email}`}>{SITE.email}</a>
                </p>
              </div>
            </div>
          </div>
          <a className="location__maps-link" href={MAPS_SEARCH_URL} target="_blank" rel="noopener">
            Open in Google Maps
          </a>
          <div className="hero__actions location__actions">
            <CtaLink cta={cta} className="btn btn-primary" />
            <a className="btn btn-secondary" href={SITE.facebookUrl} target="_blank" rel="noopener">
              Message on Facebook
            </a>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}
