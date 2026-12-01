import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * OpenRouter —— 休眠的逃生路由(ADR 0002 §2.4)。适配器一直接线,registry 里
 * 的 openrouter 行以更高 priority 数值挂着(0022 起多数已 enabled=false);
 * 「换回来」是一次 priority 编辑,不是一次发版。
 *
 * 唯一一家报带内实际成本的供应商(`usage.cost`),也是唯一一家 webhook 已接通
 * 的(`src/platform/kernel/webhook.ts` 目前是它专用)。
 */
export const openRouterManifest: ProviderManifest = {
  slug: 'openrouter',
  label: 'OpenRouter',
  homepage: 'https://openrouter.ai',
  docsUrl: 'https://openrouter.ai/docs',
  mediaTypes: ['image', 'video'],
  lanes: ['sync-image', 'async'],
  credentials: [{ env: 'OPENROUTER_API_KEY', required: true, label: 'API Key' }],
};
