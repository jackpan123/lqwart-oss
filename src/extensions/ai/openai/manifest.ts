import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * OpenAI 官方图像 API —— fal 之外第四家官方直连(ADR 0006 R3)。
 *
 *   POST https://api.openai.com/v1/images/generations
 *     { model, prompt, n, size, quality, output_format } → data[].b64_json
 *   POST https://api.openai.com/v1/images/edits(multipart)
 *     { model, image[], prompt, size, quality, output_format }
 *
 * 与 fal 生态完全同价($0.009/$0.034/$0.133),直连功能最全;国内用户走
 * fal 或第三方网关。密钥 `OPENAI_API_KEY` 只存 Secret Manager。
 */
export const openaiManifest: ProviderManifest = {
  slug: 'openai',
  label: 'OpenAI (official)',
  homepage: 'https://platform.openai.com',
  docsUrl: 'https://platform.openai.com/docs/guides/image-generation',
  mediaTypes: ['image'],
  lanes: ['sync-image'],
  credentials: [
    {
      env: 'OPENAI_API_KEY',
      required: true,
      label: 'API Key',
    },
  ],
};
