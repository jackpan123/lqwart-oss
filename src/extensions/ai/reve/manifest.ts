import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * Reve 官方 API —— fal 之外第三家官方直连(ADR 0006 R3)。
 *
 *   POST https://api.reve.com/v2/image/create
 *     { prompt, version: 'latest', aspect_ratio, references?: [{data: base64}] }
 *   → { image: base64(data: URL 前缀可选) }
 *
 * 要点(2026-08 实证):无分辨率参数(返回自带大图);prompt ≤4000 字符;
 * references ≤8(超过端点先拒);生成 40-80s;content_violation = 拒稿。
 * 密钥 `REVE_API_KEY` 只存 Secret Manager。
 */
export const reveManifest: ProviderManifest = {
  slug: 'reve',
  label: 'Reve (official)',
  homepage: 'https://api.reve.com',
  docsUrl: 'https://api.reve.com',
  mediaTypes: ['image'],
  lanes: ['sync-image'],
  credentials: [
    {
      env: 'REVE_API_KEY',
      required: true,
      label: 'API Key',
      aliases: ['REVE_API_TOKEN'],
    },
  ],
};
