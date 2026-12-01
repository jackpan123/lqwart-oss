import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * BytePlus ModelArk —— Seedream 官方海外通道(ADR 0006 R3 补)。
 *
 *   POST {base}/images/generations(OpenAI 兼容)
 *   Authorization: Bearer <ARK_API_KEY>
 *
 * 基址默认亚太东南;国内部署可把
 * `SEEDREAM_BASE_URL` 指向火山方舟(需另行换成 AK/SK 签名,当前适配器
 * 只实现 Bearer 面)。密钥 `SEEDREAM_API_KEY` 只存 Secret Manager。
 *
 * 模型 id(2026-08 官方文档实证):
 *   dola-seedream-5-0-pro-260628 / seedream-5-0-260128 /
 *   seedream-5-0-lite-260128 / seedream-4-5-251128 / seedream-4-0-250828
 */
export const seedreamManifest: ProviderManifest = {
  slug: 'seedream',
  label: 'BytePlus ModelArk (Seedream official)',
  homepage: 'https://byteplus.com',
  docsUrl: 'https://docs.byteplus.com/en/docs/ModelArk/1824121',
  mediaTypes: ['image'],
  lanes: ['sync-image'],
  credentials: [
    {
      env: 'SEEDREAM_API_KEY',
      required: true,
      label: 'ARK API Key',
      aliases: ['ARK_API_KEY', 'BYTEPLUS_API_KEY'],
    },
  ],
  baseUrlEnv: 'SEEDREAM_BASE_URL',
};
