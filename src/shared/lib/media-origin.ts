/**
 * Public base URL of the media bucket (NEXT_PUBLIC_MEDIA_BASE_URL), without a
 * trailing slash. Empty when the deployment has not configured media yet.
 */
export const MEDIA_BASE_URL = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(/\/+$/, '');

/** Origin of MEDIA_BASE_URL (scheme + host), or '' when unset or invalid. */
export const MEDIA_ORIGIN = (() => {
  try {
    return MEDIA_BASE_URL ? new URL(MEDIA_BASE_URL).origin : '';
  } catch {
    return '';
  }
})();
