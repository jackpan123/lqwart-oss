/**
 * Cookie helpers: browser-side read/write, and server-side lookups on
 * better-auth hook contexts.
 */

/** Reads a cookie in the browser ('' when absent or on the server). */
export function getCookie(name: string): string {
  if (typeof document === 'undefined') return '';
  for (const pair of document.cookie.split(';')) {
    const [key, ...rest] = pair.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return '';
}

/** Writes a cookie for the whole site, optionally expiring after `days`. */
export function setCookie(name: string, value: string, days?: number): void {
  if (typeof document === 'undefined') return;
  const expires = days ? `; expires=${new Date(Date.now() + days * 86_400_000).toUTCString()}` : '';
  document.cookie = `${name}=${value}${expires}; path=/`;
}

/** Finds a cookie in a raw `Cookie` header. */
function cookieFromHeader(header: string | null | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return trimmed.slice(name.length + 1);
  }
  return undefined;
}

/** Header value from a hook context whose headers are a Headers object or a plain record. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getHeaderValue(ctx: any, headerName: string): string | undefined {
  const headers = ctx?.headers ?? ctx?.request?.headers;
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get(headerName) ?? undefined;
  return headers[headerName] ?? headers[headerName.toLowerCase()] ?? undefined;
}

/** Cookie value from a hook context (its getCookie helper, else the Cookie header). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getCookieFromCtx(ctx: any, name: string): string | undefined {
  const direct = typeof ctx?.getCookie === 'function' ? ctx.getCookie(name) : undefined;
  if (typeof direct === 'string') return direct;
  return cookieFromHeader(getHeaderValue(ctx, 'cookie'), name);
}

/** Primary language subtag from an Accept-Language header ("zh-CN,zh;q=0.9" → "zh"). */
export function guessLocaleFromAcceptLanguage(header: string | undefined): string {
  const first = header?.split(',')[0]?.trim() ?? '';
  return first.split('-')[0].replace(/[^\w-]/g, '').slice(0, 10);
}
