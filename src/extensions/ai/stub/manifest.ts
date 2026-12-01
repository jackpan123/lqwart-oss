import type { ProviderManifest } from '@/platform/kernel/provider-manifest';

/**
 * 验证桩(S11 验证线)。只经 `stub-*` registry 行可达,永不出网。
 *
 * 它走的是与真供应商**完全同一条上架路径**(适配器 + 名录一行 + manifest +
 * registry 三行)——这就是「零改架构」的机器证明:桩不是旁路,是这套检查单的
 * 最小实例。
 *
 * 无凭据需求,`composeApiKey` 返回定值让派发门放行(门判的是 `!apiKey`,
 * 任意非空串即可)。
 */
export const stubManifest: ProviderManifest = {
  slug: 'stub',
  label: 'Stub (validation lane)',
  mediaTypes: ['image', 'video'],
  lanes: ['sync-image', 'async'],
  credentials: [],
  composeApiKey: () => 'stub-key',
};
