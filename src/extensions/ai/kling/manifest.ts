import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * 可灵 Kling AI 官方开放平台(owner 2026-10-16 直采决策,契约见
 * docs/ops/2026-10-16-provider-direct-sourcing-contract.md)。
 *
 * 鉴权(2026-10-17 真实密钥实测校准):新控制台只发**单 API Key**
 * (api-key-kling- 前缀),请求头 `Authorization: Bearer <key>` 直连,
 * 官方 quick-start 同口径。旧文档的 AK/SK 双头 HS256 JWT 已废弃
 * (旧 jwt.ts 已删);凭据因此是单 env KLING_API_KEY,不再需要
 * composeApiKey。缺失 ⇒ undefined ⇒ PROVIDER_KEY_MISSING 结算退款。
 *
 * **刻意只声明 `async` 一种车道**(与 Modal 同理,触发 usesAsyncMediaLane):
 * 可灵连图像生成(/v1/images/generations)也是「创建任务 → 轮询」的异步
 * 协议,没有同步图像端点可注册进 IMAGE_ADAPTERS。
 *
 * 基址:默认国际站 api-singapore.klingai.com(2026-10-17 实测:本 key 在
 * api-beijing 报 "api key not found",两区密钥不通用);国内部署的密钥需
 * 另行申请并经 KLING_BASE_URL 换 api-beijing.klingai.com。
 */
export const klingManifest: ProviderManifest = {
  slug: 'kling',
  label: 'Kling AI (official)',
  homepage: 'https://klingai.com',
  docsUrl: 'https://kling.ai/document-api',
  mediaTypes: ['image', 'video'],
  lanes: ['async'],
  credentials: [
    { env: 'KLING_API_KEY', required: true, label: 'API Key' },
  ],
  baseUrlEnv: 'KLING_BASE_URL',
};
