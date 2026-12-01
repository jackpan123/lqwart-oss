export const isProduction = process.env.NODE_ENV === 'production';

/** True inside the Cloudflare Workers runtime (workerd exposes `Cloudflare`). */
export const isCloudflareWorker = typeof globalThis !== 'undefined' && 'Cloudflare' in globalThis;
