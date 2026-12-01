import { betterAuth, type BetterAuthOptions } from 'better-auth';

import { mark } from '@/shared/lib/server-timing';
import { getAllConfigs } from '@/shared/models/config';

import { getAuthOptions } from './config';

/**
 * Server-side better-auth instance. Options depend on runtime settings
 * (OAuth providers, email verification...), so the instance is built per call
 * from the current configuration.
 */
export async function getAuth() {
  const settings = await mark('cfg', () => getAllConfigs());
  const options = await getAuthOptions(settings);
  return betterAuth(options as BetterAuthOptions);
}
