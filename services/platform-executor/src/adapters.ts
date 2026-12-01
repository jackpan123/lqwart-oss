/**
 * Provider 适配器注册面 —— 已迁至 src/extensions/ai/registry.ts(ADR 0006
 * §2.2:platform-api 凭据探针与 executor 共享同一名录)。本文件保留为
 * re-export 垫片,既有 executor 导入面(index.ts 等)零改动。
 */
export {
  apiKeyFor,
  ASYNC_ADAPTERS,
  baseUrlFor,
  IMAGE_ADAPTERS,
  PROVIDER_MANIFESTS,
  providerRegistryDrift,
  VIDEO_ADAPTERS,
} from '@/extensions/ai/registry';
export type { ProviderRegistryDrift } from '@/extensions/ai/registry';
