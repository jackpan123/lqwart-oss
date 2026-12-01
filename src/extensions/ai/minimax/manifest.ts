import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * MiniMax 官方直采(2026-10-16 owner 决策:剔除 fal,按官方 API 直采)。
 *
 * 双端点同一协议(Bearer API Key):
 *   海外 MiniMax Global  https://api.minimax.io      (默认,文档 platform.minimax.io)
 *   国内 platform.minimax.cn  https://api.minimaxi.com
 *   美西低延迟(T2A 专用)  https://api-uw.minimax.io
 * 经 `MINIMAX_BASE_URL` 换区;密钥 `MINIMAX_API_KEY` 只存 Secret Manager。
 *
 * 能力面(官方文档 2026-10-17 取证):
 *   TTS          POST /v1/t2a_v2           speech-2.8-hd / speech-2.8-turbo(同步)
 *   Voice Clone  POST /v1/files/upload + /v1/voice_clone(同步)
 *   Voice Design POST /v1/voice_design     (同步;预览音频见 videos.ts 头注)
 *   Hailuo 视频  POST /v2/video_generation  MiniMax-H3(768P/2K)/ MiniMax-H3-Max(480P/768P)(异步任务)
 *
 * 音频/视频只能走 async 车道(lanes.ts usesAsyncMediaLane);三个语音 API 虽为
 * 同步接口,也由适配器在 create() 内跑完并把结果折叠进 providerTaskId
 * (见 videos.ts 头注「同步接口的异步车道折叠」)。
 *
 * 音乐:官方付费 Music API 自 2026-08-20 起对新用户停售(pricing 页原文
 * "will no longer be available to new users")—— 按任务要求只留接口位,
 * 不实现、不落路由。
 */
export const minimaxManifest: ProviderManifest = {
  slug: 'minimax',
  label: 'MiniMax 官方(Hailuo / Speech)',
  homepage: 'https://www.minimax.io',
  docsUrl: 'https://platform.minimax.io/docs/api-reference/api-overview',
  mediaTypes: ['audio', 'video'],
  lanes: ['async'],
  credentials: [
    {
      env: 'MINIMAX_API_KEY',
      required: true,
      label: 'MiniMax API Key',
    },
  ],
  baseUrlEnv: 'MINIMAX_BASE_URL',
};
