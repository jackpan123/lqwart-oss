/**
 * Social sign-in runs in a small popup so the page underneath keeps its state.
 * The popup ends on /auth-callback, which writes this localStorage key; the
 * `storage` event reaches the opener even when Cross-Origin-Opener-Policy has
 * cut the `window.opener` link.
 */
export const OAUTH_DONE_KEY = 'auth-callback-success';

/** Opens a centred popup; null when the browser blocks it. */
export function openCenteredPopup(url: string, width = 500, height = 600): Window | null {
  const left = window.screenX + (window.outerWidth - width) / 2;
  const top = window.screenY + (window.outerHeight - height) / 2;
  return window.open(url, 'oauth-popup', `width=${width},height=${height},left=${left},top=${top},scrollbars=yes`);
}
