import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * xAI 官方图像 API(Grok Imagine)—— fal 之外的第二家官方直连
 * (ADR 0006 R3)。API 形态与 OpenAI 兼容(images/generations + images/edits):
 *
 *   POST https://api.x.ai/v1/images/generations
 *     { model: 'grok-imagine-image-2.0', prompt, response_format: 'url'|'b64_json', n }
 *   POST https://api.x.ai/v1/images/edits
 *     { model, prompt, image: { url, type: 'image_url' } }
 *
 * 密钥 `XAI_API_KEY` 只存 Secret Manager;本 manifest 只声明变量名。
 */
export const xaiManifest: ProviderManifest = {
  slug: 'xai',
  label: 'xAI (official)',
  homepage: 'https://x.ai',
  docsUrl: 'https://docs.x.ai/developers/rest-api-reference/inference/images',
  mediaTypes: ['image'],
  lanes: ['sync-image'],
  credentials: [
    {
      env: 'XAI_API_KEY',
      required: true,
      label: 'API Key',
    },
  ],
};
