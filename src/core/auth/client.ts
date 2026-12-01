import { oneTapClient, organizationClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

import { envConfigs } from '@/config';

/** Minimum gap between browser get-session calls (NEXT_PUBLIC_* so it is inlined). */
const SESSION_MIN_INTERVAL_MS =
  Number(process.env.NEXT_PUBLIC_AUTH_GET_SESSION_MIN_INTERVAL_MS) || 2000;

function requestUrl(input: RequestInfo | URL): URL {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return new URL(raw, typeof window === 'undefined' ? 'http://localhost' : window.location.origin);
}

/**
 * fetch wrapper that coalesces concurrent GET …/get-session calls and spaces
 * them at least `minIntervalMs` apart, so many components asking for the
 * session at once produce a single request.
 */
export function sessionThrottledFetch(minIntervalMs: number): typeof fetch {
  const pending = new Map<string, Promise<Response>>();
  let lastStart = 0;

  return (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = requestUrl(input);
    if (!minIntervalMs || method !== 'GET' || !url.pathname.endsWith('/get-session')) {
      return fetch(input, init);
    }
    const key = url.origin + url.pathname;
    const existing = pending.get(key);
    if (existing) return existing;

    const delay = Math.max(0, lastStart + minIntervalMs - Date.now());
    const request = new Promise<void>((resolve) => setTimeout(resolve, delay))
      .then(() => {
        lastStart = Date.now();
        return fetch(input, init);
      })
      .finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
}

const fetchOptions = {
  // Never retry auth calls: a retried sign-up could send the verification email twice.
  retry: 0,
  customFetchImpl: sessionThrottledFetch(SESSION_MIN_INTERVAL_MS),
};

/** Default client. The organization plugin backs workspaces (switcher, members, invites). */
export const authClient = createAuthClient({
  baseURL: envConfigs.auth_url,
  plugins: [organizationClient()],
  fetchOptions,
});

export const { useSession, signIn, signUp, signOut } = authClient;

/** Client with settings-dependent plugins (e.g. Google One Tap). */
export function getAuthClient(configs: Record<string, string>) {
  const oneTap =
    configs.google_client_id && configs.google_one_tap_enabled === 'true'
      ? [
          oneTapClient({
            clientId: configs.google_client_id,
            autoSelect: false,
            cancelOnTapOutside: false,
            context: 'signin',
            // A single attempt avoids repeated console errors when One Tap is unavailable.
            promptOptions: { baseDelay: 1000, maxAttempts: 1 },
          }),
        ]
      : [];
  return createAuthClient({
    baseURL: envConfigs.auth_url,
    plugins: [organizationClient(), ...oneTap],
    fetchOptions,
  });
}
