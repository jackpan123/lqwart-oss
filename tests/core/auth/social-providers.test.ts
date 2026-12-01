/**
 * 社交登录 provider 判定(2026-09-11,账户就绪度审计「社交登录全假」):
 * 服务端注册与登录页按钮共用一份判据 —— 开关 + client id + secret 三者齐
 * 才算配好;任何一样缺都既不注册也不画按钮。这里钉住的是「没有半配状态」:
 * 此前 Google 是按钮看开关、注册看凭据两套判据,开关开了没填凭据就是
 * 按钮在、provider 不在的 PROVIDER_NOT_FOUND;Apple / Discord / X 则是写死的
 * 占位钮。
 */
import { describe, expect, it } from 'vitest';

import {
  getConfiguredSocialProviderNames,
  getSocialProviders,
  isSocialProviderConfigured,
  parseSocialProviders,
  SOCIAL_PROVIDER_NAMES,
} from '@/core/auth/social-providers';

const full = (name: string) => ({
  [`${name}_auth_enabled`]: 'true',
  [`${name}_client_id`]: `${name}-id`,
  [`${name}_client_secret`]: `${name}-secret`,
});

describe('isSocialProviderConfigured', () => {
  it('三者齐才算配好', () => {
    expect(isSocialProviderConfigured(full('google'), 'google')).toBe(true);
  });

  it.each([
    ['开关关', { ...full('discord'), discord_auth_enabled: 'false' }],
    ['开关缺', { discord_client_id: 'x', discord_client_secret: 'y' }],
    ['缺 client id', { ...full('discord'), discord_client_id: '' }],
    ['缺 secret', { ...full('discord'), discord_client_secret: undefined }],
  ])('%s → 不算配好', (_label, configs) => {
    expect(isSocialProviderConfigured(configs, 'discord')).toBe(false);
  });
});

describe('getSocialProviders / getConfiguredSocialProviderNames', () => {
  it('生产现状(五家全没配)→ 空:登录页只剩邮箱,没有任何占位钮', () => {
    expect(getSocialProviders({})).toEqual({});
    expect(getConfiguredSocialProviderNames({})).toEqual([]);
  });

  it('配齐哪家注册哪家,顺序按设计稿(google, apple, discord, twitter, github)', () => {
    const configs = { ...full('twitter'), ...full('google'), ...full('apple') };
    expect(getConfiguredSocialProviderNames(configs)).toEqual([
      'google',
      'apple',
      'twitter',
    ]);
    expect(getSocialProviders(configs)).toEqual({
      google: { clientId: 'google-id', clientSecret: 'google-secret' },
      apple: { clientId: 'apple-id', clientSecret: 'apple-secret' },
      twitter: { clientId: 'twitter-id', clientSecret: 'twitter-secret' },
    });
  });

  it('开关开但凭据没填 → 不注册(不再有按钮在、provider 不在的半配状态)', () => {
    expect(
      getSocialProviders({ google_auth_enabled: 'true', google_client_id: 'id' })
    ).toEqual({});
  });

  it('名单覆盖五家', () => {
    expect([...SOCIAL_PROVIDER_NAMES]).toEqual([
      'google',
      'apple',
      'discord',
      'twitter',
      'github',
    ]);
  });
});

describe('parseSocialProviders(客户端还原公开配置)', () => {
  it('逗号串 ↔ 集合,空 / 缺省 → 空集', () => {
    expect([...parseSocialProviders('google,apple')]).toEqual([
      'google',
      'apple',
    ]);
    expect(parseSocialProviders('').size).toBe(0);
    expect(parseSocialProviders(undefined).size).toBe(0);
    expect([...parseSocialProviders(' google , ,twitter ')]).toEqual([
      'google',
      'twitter',
    ]);
  });
});
