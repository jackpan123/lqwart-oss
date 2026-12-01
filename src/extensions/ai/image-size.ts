/**
 * 图像尺寸换算 —— fal 与官方直连适配器共用的「比例 × 分辨率档 → 宽高」算法。
 *
 * 从 fal/images.ts 抽取(2026-08-14):官方 BytePlus Seedream 的 `size` 参数
 * 也收显式像素串 "WxH"(或 1K/2K/4K token),而 token 不表达比例档 ——
 * 与 fal 端点「preset 之外必须走宽高」是同一件事,算法搬过来共用。
 */
export type ImageSizeLimits = {
  maxSide: number;
  minSide: number;
  maxArea: number;
  multiple: number;
};

/** tier → 目标总像素:1K≈1MP、2K≈4MP、3K≈9MP、4K≈16MP。 */
export const TIER_AREA: Record<string, number> = {
  '1k': 1024 * 1024,
  '2k': 2048 * 2048,
  '3k': 3072 * 3072,
  '4k': 4096 * 4096,
  /*
   * 这里的值就是字面总像素,不必再换算。
   */
  '1mp': 1_000_000,
  '2.3mp': 2_300_000,
  '4mp': 4_000_000,
};

/**
 * 按 比例 × 分辨率档 计算自定义宽高。算法:目标面积配比例 → 超边等比收缩 →
 * 步长对齐向下取整(round 会把已花满面积预算的边再抬一步,乘积越过端点
 * 硬 max_area 必 422;floor 只减不增)。
 */
export function customImageSize(
  aspectRatio: string | undefined,
  tier: string | undefined,
  limits: ImageSizeLimits
): { width: number; height: number } | undefined {
  if (!tier || !(tier in TIER_AREA)) return undefined;
  const [wStr, hStr] = (aspectRatio ?? '1:1').split(':');
  const arW = Number(wStr);
  const arH = Number(hStr);
  if (!arW || !arH) return undefined;
  const ratio = arW / arH;
  const area = Math.min(TIER_AREA[tier], limits.maxArea);
  let width = Math.sqrt(area * ratio);
  let height = width / ratio;
  const scale = Math.min(1, limits.maxSide / width, limits.maxSide / height);
  width *= scale;
  height *= scale;
  const snap = (value: number) =>
    Math.max(
      limits.minSide,
      Math.floor(value / limits.multiple) * limits.multiple
    );
  return { width: snap(width), height: snap(height) };
}

/** Seedream/官方直连系默认包络(与 fal seedream 分支同参)。 */
export const SEEDREAM_LIMITS: ImageSizeLimits = {
  maxSide: 4096,
  minSide: 256,
  maxArea: 4096 * 4096,
  multiple: 16,
};

/** 官方 Seedream `size` 字段:有比例档 → "WxH" 像素串;无 → 分辨率 token。 */
export function seedreamSizeParam(
  aspectRatio: string | undefined,
  tier: string | undefined
): string | undefined {
  const size = customImageSize(aspectRatio, tier, SEEDREAM_LIMITS);
  if (size) return `${size.width}x${size.height}`;
  if (tier === '1k' || tier === '2k' || tier === '4k') {
    return tier.toUpperCase();
  }
  return undefined;
}
