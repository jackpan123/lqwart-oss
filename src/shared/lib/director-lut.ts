import { filterPreset } from '@/shared/contracts/director-filter';

export interface DirectorLut {
  size: number;
  pixels: Uint8Array;
}
const cache = new Map<string, Promise<DirectorLut>>();

/**
 * Bundled LUTs live under `public/luts` and are referenced by site-relative paths.
 * Browsers resolve those against the page; server-side callers (the render service)
 * resolve them against the public app URL.
 */
function resolveLutUrl(url: string): string {
  if (!url.startsWith('/')) return url;
  if (typeof window !== 'undefined') return url;
  const base = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  return new URL(url, base).toString();
}
/** Immutable, allowlisted first-party assets. Failed loads remain retryable. */
export function loadDirectorLut(id: string): Promise<DirectorLut> {
  if (cache.has(id)) return cache.get(id)!;
  const promise = (async () => {
    const preset = filterPreset(id);
    const response = await fetch(resolveLutUrl(preset.lutUrl), {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('Filter resource unavailable');
    const text = await response.text();
    if (text.length > 2_000_000) throw new Error('Invalid filter resource');
    const { size, data } = JSON.parse(text);
    if (
      size !== preset.size ||
      !Number.isInteger(size) ||
      size < 2 ||
      size > 64 ||
      typeof data !== 'string'
    )
      throw new Error('Invalid filter resource');
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const stream = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream('deflate'));
    const pixels = new Uint8Array(await new Response(stream).arrayBuffer());
    if (pixels.length !== size ** 3 * 3) throw new Error('Invalid filter data');
    return { size, pixels };
  })();
  cache.set(id, promise);
  promise.catch(() => cache.delete(id));
  return promise;
}
/** The texture atlas is indexed by green rows, blue tiles and red columns. */
export function directorLutCube(lut: DirectorLut, intensity: number): string {
  if (!Number.isFinite(intensity) || intensity < 0 || intensity > 1)
    throw new Error('Invalid intensity');
  const { size: n, pixels } = lut;
  const lines = [`LUT_3D_SIZE ${n}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'];
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        const offset = (g * n * n + b * n + r) * 3;
        lines.push(
          [r, g, b]
            .map((channel, i) =>
              (
                ((1 - intensity) * channel) / (n - 1) +
                (intensity * pixels[offset + i]) / 255
              ).toFixed(8)
            )
            .join(' ')
        );
      }
  return lines.join('\n') + '\n';
}
