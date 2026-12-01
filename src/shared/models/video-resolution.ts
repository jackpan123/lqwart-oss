/**
 * 分辨率档位的默认档 —— **客户端可用**的小模块(不 import 任何服务端东西)。
 *
 * 2026-09-09 #507 把它写在 video-catalog.ts 里,而那个文件顶部 import 了
 * `@/core/db`(postgres 客户端);三个客户端组件一 import,next build 就在
 * "Module not found" 上挂掉,Cloudflare 前端自 #506 起没再部署(后端照常)。
 * 价表 / 目录投影那类带 IO 的东西留在 video-catalog,这里只放纯函数。
 *
 * 语义:顺序归 `resolutions` 的数组序、默认归
 * decor.resolutionDefault;它不在表里(参考图态换了档位表 / pro 影子收窄)
 * 就退回首项 —— 调用方一律走这里,别再各自 `resolutions[0]`。
 */
export function defaultResolutionOf(
  resolutions: readonly string[],
  preferred?: string
): string | undefined {
  return preferred && resolutions.includes(preferred)
    ? preferred
    : resolutions[0];
}

/**
 * Case-insensitive match that returns the **catalog spelling** (the value the
 * provider endpoint expects: `768P`, `2K`, `720p` …). Normalization belongs
 * here, at the boundary between the lowercase product token (`768p`) and the
 * model catalogue; the adapter must not silently rewrite or downgrade it.
 */
export function matchResolution(
  resolutions: readonly string[],
  value: string | undefined
): string | undefined {
  const token = value?.trim().toLowerCase();
  if (!token) return undefined;
  return resolutions.find((item) => item.trim().toLowerCase() === token);
}

/**
 * Pick a selectable production resolution without drifting to a model default.
 *
 * Order: the requested token (case-insensitive) → native 768P → 720p → 1080p
 * → 480p → catalogue first. Native 768P ranks above 720p so choosing
 * MiniMax-H3 never silently lands on 2K or on a fabricated 720 label.
 */
export function chooseProductionResolution(
  resolutions: readonly string[],
  desired?: string
): string | undefined {
  const match = matchResolution(resolutions, desired);
  if (match) return match;
  for (const token of ['768p', '720p', '1080p', '480p'])
    for (const resolution of resolutions)
      if (resolution.trim().toLowerCase() === token) return resolution;
  return resolutions[0];
}
