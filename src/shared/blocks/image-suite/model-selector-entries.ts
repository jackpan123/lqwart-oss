/**
 * 模型选择器的**通用行数据**(图片面 / 视频面共用一个面板组件,各自把自己的
 * 模型投影成这一种条目 —— 面板不认 ImageModel / VideoModel)。
 *
 * 徽章 + 一句描述 + 一排芯片;芯片里「功能」带 16px 图标(Reference /
 * Start/End / Variations → GalleryBold,Multi-shots → VideoBold,Audio →
 * VoiceSquareBold,4K / SVG → AotoBold),分辨率/时长/2K/3K 这类纯文字芯片
 * 不带图标。筛选按 vendor(All providers 菜单)与 feature(All features 菜单)。
 */

export type ModelFlag = 'New' | 'Fast';

export type SelectorChipIcon = 'gallery' | 'voice' | 'video' | 'aoto';

/**
 * 挂一颗功能图标:lip-sync 面板里 Byte Plus Omni Human 1.5 那一行是 `Cube`,
 * 与该面设置卡同一颗(video-suite/icons 的 CubeIcon)。
 */
export type ModelPanelIcon = 'cube';

export type SelectorChip = {
  label: string;
  icon?: SelectorChipIcon;
};

export type SelectorEntry = {
  /** 提交用的 canonical id(选中即回调这个)。 */
  slug: string;
  name: string;
  description: string;
  /** registry 的 provider 名,只喂给品牌图标解析(与筛选菜单无关)。 */
  provider: string;
  /**
   * 面板行图标覆盖(见 ModelPanelIcon);缺省 = 按 slug / provider 解厂商标。
   * 只作用于模型面板这一行,资产库徽章、模型卡照旧按品牌。
   */
  panelIcon?: ModelPanelIcon;
  /** All providers 菜单里的厂商文案;没有的条目不参与厂商筛选。 */
  vendor?: string;
  flags: readonly ModelFlag[];
  /** All features 菜单匹配用的功能名(与芯片文案同词表)。 */
  features: readonly string[];
  chips: readonly SelectorChip[];
  /** 顶部 Recommended 轮播位。 */
  recommended: boolean;
  /** 视频卡的 poster(静止态露它,hover 才播;没有则首帧前是黑块)。 */
  recommendedMedia?: {
    src: string;
    mediaType: 'video' | 'image';
    poster?: string;
  };
  /** 列出来但暂不可选(图片面 legacy 条)。缺省可选。 */
  available?: boolean;
};

export type SelectorFilters = {
  query: string;
  vendor: string | null;
  feature: string | null;
};

export function filterEntries(
  entries: readonly SelectorEntry[],
  filters: SelectorFilters
): SelectorEntry[] {
  // toLowerCase 而非 toLocaleLowerCase:后者随系统 locale 变(土耳其语 I→ı),
  // 同一份目录在不同机器上搜索结果会不同。
  const query = filters.query.trim().toLowerCase();
  return entries.filter(
    (entry) =>
      (!filters.vendor || entry.vendor === filters.vendor) &&
      (!filters.feature || entry.features.includes(filters.feature)) &&
      (!query ||
        `${entry.name}\n${entry.description}`.toLowerCase().includes(query))
  );
}
