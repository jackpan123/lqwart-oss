import { revalidateTag, unstable_cache } from 'next/cache';

import { getConfiguredSocialProviderNames, SOCIAL_PROVIDERS_PUBLIC_KEY } from '@/core/auth/social-providers';
import { db } from '@/core/db';
import { envConfigs } from '@/config';
import { config } from '@/config/db/schema';
import { isCloudflareWorker } from '@/shared/lib/env';
import { ALL_SETTING_NAMES, publicSettingNames } from '@/shared/services/settings';

/** Setting name → value. Values are always strings ('true' / 'false' for switches). */
export type Configs = Record<string, string>;

const CONFIGS_TAG = 'configs';

/**
 * Whether the settings table can be read. Workers reach Postgres through a
 * binding and carry no DATABASE_URL, so they count too; a plain `next build`
 * (no DSN, not a Worker) must never open a connection.
 */
export function hasConfigDatabase(): boolean {
  return Boolean(envConfigs.database_url) || isCloudflareWorker;
}

/** Stored settings, cached for an hour and invalidated whenever they are saved. */
export const getConfigs = unstable_cache(
  async (): Promise<Configs> => {
    if (!hasConfigDatabase()) return {};
    const rows: { name: string; value: string | null }[] = await db().select().from(config);
    return Object.fromEntries(rows.map((row) => [row.name, row.value ?? '']));
  },
  [CONFIGS_TAG],
  { revalidate: 3600, tags: [CONFIGS_TAG] }
);

/** Upserts settings in one transaction and drops the cached copy. */
export async function saveConfigs(values: Configs): Promise<void> {
  const entries = Object.entries(values);
  if (entries.length) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db().transaction(async (tx: any) => {
      for (const [name, value] of entries) {
        await tx.insert(config).values({ name, value }).onConflictDoUpdate({ target: config.name, set: { value } });
      }
    });
  }
  revalidateTag(CONFIGS_TAG, 'max');
}

/** Env value for a setting, matching either the upper- or lower-case variable name. */
function envOverride(name: string): string | undefined {
  return process.env[name.toUpperCase()] || process.env[name] || undefined;
}

/**
 * Effective server-side settings: static env config, then stored values, then
 * per-setting environment overrides.
 */
export async function getAllConfigs(): Promise<Configs> {
  let stored: Configs = {};
  if (typeof window === 'undefined' && hasConfigDatabase()) {
    try {
      stored = await getConfigs();
    } catch (error) {
      console.error('[config] reading settings failed', error);
    }
  }
  const overrides: Configs = {};
  for (const name of ALL_SETTING_NAMES) {
    const value = envOverride(name);
    if (value !== undefined) overrides[name] = value;
  }
  return { ...(envConfigs as Configs), ...stored, ...overrides };
}

/**
 * The subset the browser may see: allow-listed flags and public IDs, plus two
 * derived values — which social sign-ins are fully configured, and whether
 * password-reset mail can be sent. Secrets never leave the server.
 */
export async function getPublicConfigs(): Promise<Configs> {
  const all = await getAllConfigs();
  const visible: Configs = {};
  for (const name of publicSettingNames) {
    if (all[name] !== undefined) visible[name] = String(all[name]);
  }
  visible[SOCIAL_PROVIDERS_PUBLIC_KEY] = getConfiguredSocialProviderNames(all).join(',');
  visible.password_reset_available = all.resend_api_key ? 'true' : 'false';
  return visible;
}
