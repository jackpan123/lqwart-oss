import { getTranslations } from 'next-intl/server';

import type { SocialProviderName } from '@/core/auth/social-providers';
import { ROLE_SEEDS } from '@/shared/services/rbac-catalog';
import type { Tab } from '@/shared/types/blocks/common';

/**
 * Admin-editable settings. Values live in the `config` table; an environment
 * variable with the same name (upper- or lower-case) overrides the stored value.
 */

export type SettingType = 'text' | 'password' | 'url' | 'number' | 'textarea' | 'switch' | 'select' | 'upload_image';

export interface SettingField {
  name: string;
  type: SettingType;
  label: string;
  hint?: string;
  placeholder?: string;
  defaultValue?: string;
  options?: { title: string; value: string }[];
}

export const SETTING_TABS = ['general', 'auth', 'email', 'storage', 'ai', 'analytics'] as const;
export type SettingTab = (typeof SETTING_TABS)[number];

export interface SettingGroup {
  /** Also the translation key under `admin.settings.groups`. */
  id: string;
  tab: SettingTab;
  fields: SettingField[];
}

type Extra = Partial<Omit<SettingField, 'name' | 'type' | 'label'>>;
const field =
  (type: SettingType) =>
  (name: string, label: string, extra: Extra = {}): SettingField => ({ name, type, label, ...extra });

const text = field('text');
const secret = field('password');
const url = field('url');
const number = field('number');
const longText = field('textarea');
const image = field('upload_image');
const toggle = (name: string, label: string, on = false, extra: Extra = {}) =>
  field('switch')(name, label, { defaultValue: on ? 'true' : 'false', ...extra });

function oauth(provider: SocialProviderName, label: string, extra: SettingField[] = []): SettingGroup {
  return {
    id: `${provider}_auth`,
    tab: 'auth',
    fields: [
      toggle(`${provider}_auth_enabled`, `Allow ${label} sign-in`),
      ...extra,
      text(`${provider}_client_id`, 'Client ID'),
      secret(`${provider}_client_secret`, 'Client secret'),
    ],
  };
}

export const SETTING_GROUPS: SettingGroup[] = [
  {
    id: 'appinfo',
    tab: 'general',
    fields: [
      text('app_name', 'Site name', { placeholder: 'LQW Art' }),
      longText('app_description', 'One-line description'),
      image('app_logo', 'Logo'),
      image('app_preview_image', 'Link preview image', { hint: 'Shown when pages are shared (1200×630 works well).' }),
    ],
  },
  {
    id: 'user_role',
    tab: 'general',
    fields: [
      toggle('initial_role_enabled', 'Give new accounts a role'),
      field('select')('initial_role_name', 'Role for new accounts', {
        defaultValue: 'viewer',
        options: ROLE_SEEDS.map((r) => ({ title: r.title, value: r.name })),
        hint: 'Roles grant admin-console access; most sites leave this off.',
      }),
    ],
  },
  {
    id: 'credit',
    tab: 'general',
    fields: [
      toggle('initial_credits_enabled', 'Welcome credits for new accounts'),
      number('initial_credits_amount', 'Credits per new account', { placeholder: '0' }),
      number('initial_credits_valid_days', 'Expire after (days)', { placeholder: '30', hint: '0 keeps them forever.' }),
      text('initial_credits_description', 'Ledger note', { placeholder: 'Welcome credits' }),
    ],
  },
  {
    id: 'email_auth',
    tab: 'auth',
    fields: [
      toggle('email_auth_enabled', 'Email and password sign-in', true),
      toggle('email_verification_enabled', 'Require a verified email', false, {
        hint: 'Needs a Resend API key on the Email tab.',
      }),
    ],
  },
  oauth('google', 'Google', [toggle('google_one_tap_enabled', 'Google One Tap prompt')]),
  oauth('github', 'GitHub'),
  oauth('apple', 'Apple'),
  oauth('discord', 'Discord'),
  oauth('twitter', 'X'),
  {
    id: 'resend',
    tab: 'email',
    fields: [
      secret('resend_api_key', 'Resend API key'),
      text('resend_sender_email', 'From address', { placeholder: 'LQW Art <hello@example.com>' }),
    ],
  },
  {
    id: 'r2',
    tab: 'storage',
    fields: [
      text('r2_account_id', 'Account ID'),
      url('r2_endpoint', 'Endpoint', { hint: 'Leave empty to use the account endpoint.' }),
      text('r2_access_key', 'Access key ID'),
      secret('r2_secret_key', 'Secret access key'),
      text('r2_bucket_name', 'Bucket'),
      text('r2_upload_path', 'Key prefix', { placeholder: 'uploads' }),
      url('r2_domain', 'Public base URL', { placeholder: 'https://media.example.com' }),
    ],
  },
  {
    id: 's3',
    tab: 'storage',
    fields: [
      url('s3_endpoint', 'Endpoint'),
      text('s3_region', 'Region', { placeholder: 'us-east-1' }),
      text('s3_access_key', 'Access key ID'),
      secret('s3_secret_key', 'Secret access key'),
      text('s3_bucket', 'Bucket'),
      url('s3_domain', 'Public base URL'),
    ],
  },
  {
    id: 'openrouter',
    tab: 'ai',
    fields: [
      secret('openrouter_api_key', 'OpenRouter API key', { hint: 'Used by the Ori assistant.' }),
      url('openrouter_base_url', 'Base URL', { placeholder: 'https://openrouter.ai/api/v1' }),
    ],
  },
  {
    id: 'google_analytics',
    tab: 'analytics',
    fields: [text('google_analytics_id', 'Measurement ID', { placeholder: 'G-XXXXXXXXXX' })],
  },
  {
    id: 'cloudflare_analytics',
    tab: 'analytics',
    fields: [text('cloudflare_analytics_token', 'Web Analytics token')],
  },
];

export const ALL_SETTING_NAMES: string[] = SETTING_GROUPS.flatMap((group) => group.fields.map((f) => f.name));

/**
 * Settings the browser may read through getPublicConfigs(). Only feature flags
 * and public client IDs belong here, never keys or secrets.
 */
export const publicSettingNames = [
  'email_auth_enabled',
  'email_verification_enabled',
  'google_auth_enabled',
  'google_one_tap_enabled',
  'google_client_id',
  'github_auth_enabled',
  'apple_auth_enabled',
  'discord_auth_enabled',
  'twitter_auth_enabled',
];

/** Kept async for callers that awaited the previous implementation. */
export async function getAllSettingNames(): Promise<string[]> {
  return ALL_SETTING_NAMES;
}

export function isSettingTab(value: string): value is SettingTab {
  return (SETTING_TABS as readonly string[]).includes(value);
}

/** Tab bar for the settings page. */
export async function getSettingTabs(active: string): Promise<Tab[]> {
  const t = await getTranslations('admin.settings.tabs');
  return SETTING_TABS.map((tab) => ({
    name: tab,
    title: t(tab),
    url: `/admin/settings/${tab}`,
    is_active: tab === active,
  }));
}
