import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * Google Gemini 官方图像 API —— fal 之外的官方直连供应商(ADR 0006 §2.4
 * R2 首家)。同一把供应商面覆盖 nano-banana 系三档:
 *
 *   gemini-2.5-flash-image        Nano Banana(初代)
 *   gemini-2.5-flash-image        Nano Banana 2(Google 官方称谓不变,详见
 *                                 0024 迁移头注的映射表)
 *   gemini-3-pro-image-preview    Nano Banana Pro
 *
 * 密钥 `GEMINI_API_KEY` 只存 Secret Manager(api 与 executor 双面挂载,
 * cloudbuild.yaml 头注);本 manifest 只声明变量名,永不载值。
 */
export const googleManifest: ProviderManifest = {
  slug: 'google',
  label: 'Google Gemini (official)',
  homepage: 'https://ai.google.dev',
  docsUrl: 'https://ai.google.dev/gemini-api/docs/image-generation',
  mediaTypes: ['image'],
  lanes: ['sync-image'],
  credentials: [
    {
      env: 'GEMINI_API_KEY',
      required: true,
      label: 'API Key',
    },
  ],
};
