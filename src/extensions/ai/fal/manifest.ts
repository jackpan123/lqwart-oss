import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * fal.ai —— owner decision 2026-07-23 起的主媒体车道(ADR 0002 §2.4 修正案)。
 *
 * 双形注册(同步图像 + 异步视频)。视频是 poll-only:`falVideos.webhookCapable`
 * 为 false,executor 从不给它送 callback_url,`/hooks/fal` 恒 404。
 *
 * ⚠️ 密钥双名史:Worker 侧(prompt 增强直连 fal.run)历史上用 `FAL_KEY`
 * 的 wrangler secret,Cloud Run 侧(生成主链路)用 `FAL_API_KEY`。主名收敛到
 * `FAL_API_KEY`,`FAL_KEY` 留作别名兜底,两面都不会在部署窗口里断供。
 */
export const falManifest: ProviderManifest = {
  slug: 'fal',
  label: 'fal.ai',
  homepage: 'https://fal.ai',
  docsUrl: 'https://docs.fal.ai',
  mediaTypes: ['image', 'video', 'audio', 'world'],
  lanes: ['sync-image', 'async'],
  credentials: [
    {
      env: 'FAL_API_KEY',
      required: true,
      label: 'API Key',
      aliases: ['FAL_KEY'],
    },
  ],
};
