/**
 * Showcase media (tool thumbnails, empty-state art, demo clips).
 *
 * The open-source build ships no third-party showcase media. Every slot is
 * addressed by a stable key (e.g. `suite/create-image.webp`) and resolved here:
 *
 * - When `NEXT_PUBLIC_DEMO_MEDIA_BASE_URL` is set, keys resolve under that base,
 *   so a deployment can upload its own media with the same key layout.
 * - Otherwise images resolve to one of the bundled neutral placeholders in
 *   `public/imgs/placeholders`, and video/audio resolve to an empty string;
 *   components treat an empty clip as "poster only".
 */

const VIDEO_OR_AUDIO = /\.(mp4|webm|mov|m4v|mp3|wav|m4a|ogg)$/i;

const PLACEHOLDERS = [
  '/imgs/placeholders/lq-panel-a.png',
  '/imgs/placeholders/lq-panel-b.png',
  '/imgs/placeholders/lq-panel-c.png',
  '/imgs/placeholders/lq-panel-d.png',
  '/imgs/placeholders/lq-panel-e.png',
  '/imgs/placeholders/lq-feature-1.png',
  '/imgs/placeholders/lq-feature-2.png',
  '/imgs/placeholders/lq-feature-3.png',
  '/imgs/placeholders/lq-feature-4.png',
  '/imgs/placeholders/lq-feature-5.png',
  '/imgs/placeholders/lq-feature-6.png',
  '/imgs/placeholders/lq-feature-7.png',
  '/imgs/placeholders/lq-feature-8.png',
] as const;

export function demoMediaBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_DEMO_MEDIA_BASE_URL ?? '').replace(/\/+$/, '');
}

/** Deterministic placeholder for a key, so the same slot keeps the same art. */
export function placeholderFor(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return PLACEHOLDERS[Math.abs(hash) % PLACEHOLDERS.length];
}

function assertSafeKey(key: string): void {
  const bad =
    !key ||
    key.startsWith('/') ||
    /^[a-z][a-z\d+.-]*:/i.test(key) ||
    /[\\?#]/.test(key) ||
    key.split('/').some((part) => {
      if (part === '' || part === '.' || part === '..') return true;
      try {
        const decoded = decodeURIComponent(part);
        return decoded === '.' || decoded === '..' || /[\\/]/.test(decoded);
      } catch {
        return true;
      }
    });
  if (bad) throw new Error(`Invalid media key: ${key}`);
}

/**
 * Returns a resolver for one key prefix (e.g. `app-home`). The prefix keeps
 * different surfaces from colliding when a deployment provides its own media.
 */
export function createDemoMediaResolver(prefix: string): (key: string) => string {
  return (key: string) => {
    assertSafeKey(key);
    const base = demoMediaBaseUrl();
    if (base) return `${base}/${prefix}/${key}`;
    return VIDEO_OR_AUDIO.test(key) ? '' : placeholderFor(`${prefix}/${key}`);
  };
}

/** Key prefixes that hold bundled showcase media rather than user content. */
export const SHOWCASE_KEY_PREFIXES = ['suite/presets/', 'home/'] as const;

export function isShowcaseKey(key: string): boolean {
  return SHOWCASE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * URL for a showcase key: under NEXT_PUBLIC_DEMO_MEDIA_BASE_URL when set,
 * otherwise a placeholder image (or null for video/audio, which callers render
 * as an empty/poster-only state).
 */
export function showcaseMediaUrl(key: string): string | null {
  const base = demoMediaBaseUrl();
  if (base) return `${base}/${key}`;
  return VIDEO_OR_AUDIO.test(key) ? null : placeholderFor(key);
}
