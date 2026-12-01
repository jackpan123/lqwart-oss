/**
 * 卡片点击一律传 `director_page`;深链进来但没带 `?quickStartSource=`
 * 的按 `navigation` 记。带了但不认识的值也退回 `navigation` —— 陈旧书签
 * 不该让弹窗打不开。
 */
export const QUICK_START_EXPOSE_SOURCE = {
  navigation: 'navigation',
  banner: 'banner',
  director_page: 'director_page',
  seo_page: 'seo_page',
} as const;

export type QuickStartSource =
  (typeof QUICK_START_EXPOSE_SOURCE)[keyof typeof QUICK_START_EXPOSE_SOURCE];

export function toQuickStartSource(raw: string | null | undefined): QuickStartSource {
  if (raw && raw in QUICK_START_EXPOSE_SOURCE) {
    return QUICK_START_EXPOSE_SOURCE[raw as QuickStartSource];
  }
  return QUICK_START_EXPOSE_SOURCE.navigation;
}
