/**
 * 社交登录 provider 的唯一判定点(2026-09-11,账户就绪度审计「社交登录全假」)。
 *
 * 服务端注册(better-auth `socialProviders`)与登录页按钮都只看这一份:
 * 后台开关开 + client id + client secret 三者齐才算「真能用」;缺任何一样
 * 都不注册、也不画按钮。此前 Apple / Discord / X 是写死 `show: true` 的占位
 * 钮(点了 toast「即将开放」),Google 则是「按钮看开关、注册看凭据」两套
 * 判据 —— 开关开了没填凭据就是按钮在、provider 不在的 PROVIDER_NOT_FOUND。
 *
 * 本模块刻意零依赖:models/config(公开配置)与 core/auth/config(服务端)
 * 都要引用它,带上任何一方都会成环。
 */
export const SOCIAL_PROVIDER_NAMES = [
  'google',
  'apple',
  'discord',
  'twitter',
  'github',
] as const;

export type SocialProviderName = (typeof SOCIAL_PROVIDER_NAMES)[number];

/** 公开配置里的键:逗号分隔的「已配好」provider 名,登录页据此画按钮。 */
export const SOCIAL_PROVIDERS_PUBLIC_KEY = 'social_providers';

type ConfigMap = Record<string, string | undefined>;

export function isSocialProviderConfigured(
  configs: ConfigMap,
  name: SocialProviderName
): boolean {
  return (
    configs[`${name}_auth_enabled`] === 'true' &&
    !!configs[`${name}_client_id`] &&
    !!configs[`${name}_client_secret`]
  );
}

export function getConfiguredSocialProviderNames(
  configs: ConfigMap
): SocialProviderName[] {
  return SOCIAL_PROVIDER_NAMES.filter((name) =>
    isSocialProviderConfigured(configs, name)
  );
}

/** better-auth `socialProviders` 选项:只放真配好的。 */
export function getSocialProviders(
  configs: ConfigMap
): Partial<Record<SocialProviderName, { clientId: string; clientSecret: string }>> {
  const providers: Partial<
    Record<SocialProviderName, { clientId: string; clientSecret: string }>
  > = {};
  for (const name of getConfiguredSocialProviderNames(configs)) {
    providers[name] = {
      clientId: configs[`${name}_client_id`] as string,
      clientSecret: configs[`${name}_client_secret`] as string,
    };
  }
  return providers;
}

/** 客户端:把公开配置里的逗号串还原成集合;缺省(还没拉到)为空集。 */
export function parseSocialProviders(value?: string): Set<string> {
  return new Set(
    (value || '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
  );
}
