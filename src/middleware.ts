import { NextRequest, NextResponse } from 'next/server';
import { getSessionCookie } from 'better-auth/cookies';
import createIntlMiddleware from 'next-intl/middleware';

import { routing } from '@/core/i18n/config';
import { isToolAvailable } from '@/config/tools/availability';

const intlMiddleware = createIntlMiddleware(routing);

/** Signed-out visitors are sent to sign-in for these. */
const PROTECTED_PREFIXES = ['/admin', '/settings'];

/**
 * Personalised app routes: never cached at the edge. Must mirror the folders
 * under src/app/[locale]/(app) — anything missing falls into the public-cache
 * branch below. `/share` is public but revocable, so it is never cached either.
 */
const NO_STORE_PREFIXES = [
  '/suite',
  '/home',
  '/director',
  '/director-projects',
  '/media',
  '/characters-and-worlds',
  '/brand-kit',
  '/character',
  '/tools',
  '/world',
  '/share',
];

const PUBLIC_CACHE = 'public, s-maxage=3600, stale-while-revalidate=14400';

const under = (path: string, prefixes: string[]) =>
  prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

function setCache(response: NextResponse, value: string, edgeValue = value) {
  response.headers.set('Cache-Control', value);
  response.headers.set('CDN-Cache-Control', edgeValue);
  response.headers.set('Cloudflare-CDN-Cache-Control', edgeValue);
  return response;
}

/**
 * Runs on the edge runtime. (Next 16's `proxy` convention is Node-only, which
 * the OpenNext Cloudflare adapter cannot deploy yet.)
 */
export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const intlResponse = intlMiddleware(request);

  const first = pathname.split('/')[1];
  const locale = (routing.locales as readonly string[]).includes(first) ? first : null;
  const path = locale ? pathname.slice(locale.length + 1) || '/' : pathname;
  // Default locale has no prefix ('as-needed'), so building "/en/..." would cost an extra redirect.
  const prefix = locale && locale !== routing.defaultLocale ? `/${locale}` : '';
  const signedIn = Boolean(getSessionCookie(request));

  // Tools switched off for this deployment get an explanation page instead of a broken form.
  const tool = path.match(/^\/(?:suite|tools)\/([^/]+)/)?.[1];
  if (tool && !isToolAvailable(tool)) {
    const target = new URL(`${prefix}/suite/tool-unavailable`, request.url);
    target.searchParams.set('tool', tool);
    return setCache(NextResponse.redirect(target, 307), 'private, no-store', 'no-store');
  }

  /*
   * Signed-in visitors skip the marketing page. Always a 307 with no-store:
   * a cached or permanent redirect would keep sending signed-out visitors to
   * /home. Only cookie presence is checked (the edge cannot query the DB);
   * a stale cookie lands on /home's signed-out shell, which is fine.
   */
  if (path === '/' && signedIn) {
    return setCache(NextResponse.redirect(new URL(`${prefix}/home`, request.url), 307), 'private, no-store', 'no-store');
  }

  // Cheap gate only; pages still check permissions on the server.
  if (under(path, PROTECTED_PREFIXES) && !signedIn) {
    const signIn = new URL(`${locale ? `/${locale}` : ''}/sign-in`, request.url);
    signIn.searchParams.set('callbackUrl', path + search);
    return NextResponse.redirect(signIn);
  }

  intlResponse.headers.set('x-pathname', pathname);
  intlResponse.headers.set('x-url', request.url);

  if (under(path, NO_STORE_PREFIXES)) {
    setCache(intlResponse, 'private, no-store', 'no-store');
  } else if (!signedIn && !under(path, PROTECTED_PREFIXES) && !path.startsWith('/sign-') && !path.startsWith('/auth')) {
    // Anonymous public page: shareable at the edge, so it must not set cookies.
    intlResponse.headers.delete('Set-Cookie');
    setCache(intlResponse, PUBLIC_CACHE);
  }
  return intlResponse;
}

export const config = {
  matcher: '/((?!api|trpc|_next|_vercel|.*\\..*).*)',
};
