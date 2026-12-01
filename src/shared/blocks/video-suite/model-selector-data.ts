/**
 * 视频面模型选择器的数据投影:VideoModel(registry 投影 + video-decor 装饰)
 * → 面板通用条目(SelectorEntry)。
 *
 * 的 `features`);**分辨率/时长区间按我们真实档位生成** —— 那两位就是用户在
 */
import type {
  ModelSelectorMenus,
  ModelSelectorMode,
} from '@/shared/blocks/image-suite/model-selector';
import type {
  ModelFlag,
  ModelPanelIcon,
  SelectorChip,
  SelectorChipIcon,
  SelectorEntry,
} from '@/shared/blocks/image-suite/model-selector-entries';

import type { VideoFeatureTag } from '@/shared/blocks/image-suite/video-decor';

import { VIDEO_RECOMMENDED_MEDIA } from './recommended-media';

export const VIDEO_PROVIDER_ORDER = [
  'Kling',
  'Google',
  'Flux',
  'Seedance',
  'Wan',
  'Sora',
  'Minimax',
  'Vidu',
  'PixVerse',
  'xAI',
  'HappyHorse',
  'LTX',
] as const;

export const VIDEO_FEATURE_MENU = [
  'All features',
  'Reference',
  'Start/End',
  'Multi-shots',
  'Audio',
  '4K',
] as const;

const FEATURE_ICONS: Partial<Record<VideoFeatureTag, SelectorChipIcon>> = {
  Reference: 'gallery',
  'Start/End': 'gallery',
  'Multi-shots': 'video',
  Audio: 'voice',
  '4K': 'aoto',
};

/**
 * 分辨率档位字面值(fal 枚举拼写各异:'768P' / '2K' / '4k')→ 像素高度 + 单位。
 * K 档按 1K=1000 行估高,只用来排序。
 */
function parseResolution(value: string): { height: number; label: string } {
  const match = value.trim().match(/^(\d+)\s*([pPkK])$/);
  if (!match) return { height: Number.MAX_SAFE_INTEGER, label: value };
  const n = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 'p' && n === 2160) return { height: 2160, label: '4K' };
  return unit === 'k'
    ? { height: n * 1000, label: `${n}K` }
    : { height: n, label: `${n}p` };
}

/** `['720p','480p']` → `480-720p`;`['2K','768P']` → `768p-2K`;空 → null。 */
export function resolutionRangeLabel(
  resolutions: readonly string[]
): string | null {
  if (resolutions.length === 0) return null;
  const sorted = resolutions.map(parseResolution).sort((a, b) => a.height - b.height);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  if (min.label === max.label) return min.label;
  const bothP = min.label.endsWith('p') && max.label.endsWith('p');
  return bothP ? `${min.label.slice(0, -1)}-${max.label}` : `${min.label}-${max.label}`;
}

/** `[5,4,…,30]` → `4-30s`;`[8]` → `8s`;空 → null。 */
export function durationRangeLabel(durations: readonly number[]): string | null {
  if (durations.length === 0) return null;
  const min = Math.min(...durations);
  const max = Math.max(...durations);
  return min === max ? `${min}s` : `${min}-${max}s`;
}

/** 适配器吃的最小形状 —— VideoModel 与 MotionSyncModel 都满足。 */
export type VideoSelectorModel = {
  slug: string;
  name: string;
  tagline: string;
  durations: readonly number[];
  resolutions: readonly string[];
  provider?: string;
  flags?: readonly ModelFlag[];
  features?: readonly VideoFeatureTag[];
  recommended?: boolean;
  /** 字面量芯片(decor.extraChips;音频形没有档位表)。 */
  extraChips?: readonly string[];
  /** 分辨率芯片的字面写法(decor.resolutionChipLabel);缺省按档位生成。 */
  resolutionChipLabel?: string;
  /** 面板行图标覆盖(decor.panelIcon,LQW-71);缺省按品牌解厂商标。 */
  panelIcon?: ModelPanelIcon;
};

export function videoModelToSelectorEntry(
  model: VideoSelectorModel
): SelectorEntry {
  const features = model.features ?? [];
  const chips: SelectorChip[] = features.map((feature) => {
    const icon = FEATURE_ICONS[feature];
    return icon ? { label: feature, icon } : { label: feature };
  });
  // 没有档位表的模型(音频形)登记字面量芯片(decor.extraChips)。
  for (const label of model.extraChips ?? []) chips.push({ label });
  const resolution =
    model.resolutionChipLabel ?? resolutionRangeLabel(model.resolutions);
  if (resolution) chips.push({ label: resolution });
  const duration = durationRangeLabel(model.durations);
  if (duration) chips.push({ label: duration });
  const media =
    model.recommended === true
      ? VIDEO_RECOMMENDED_MEDIA[model.slug as keyof typeof VIDEO_RECOMMENDED_MEDIA]
      : undefined;
  return {
    slug: model.slug,
    name: model.name,
    description: model.tagline,
    // 品牌图标解析按 slug 前缀就够(resolveBrand 认 kling-/seedance-/…);
    // provider 这里给菜单文案的小写形态,作为兜底线索。
    provider: (model.provider ?? '').toLowerCase(),
    ...(model.panelIcon ? { panelIcon: model.panelIcon } : {}),
    vendor: model.provider,
    flags: model.flags ?? [],
    features,
    chips,
    recommended: model.recommended === true,
    recommendedMedia: media
      ? {
          src: media.src,
          mediaType: media.mediaType,
          poster: 'poster' in media ? media.poster : undefined,
        }
      : undefined,
  };
}

export function videoProviderMenu(
  entries: readonly SelectorEntry[]
): string[] {
  const present = new Set(entries.map((entry) => entry.vendor));
  return [
    'All providers',
    ...VIDEO_PROVIDER_ORDER.filter((vendor) => present.has(vendor)),
  ];
}

/**
 * 工作台喂给面板的三样:条目、模式、菜单。
 *
 * - 有池的面列整池。decor 带 provider / features 的池(animate-video /
 *   create-video / smart-shot)走 full 模式 —— Recommended 三卡 + All models /
 *   All providers / All features / Search + 芯片;Motion Sync / Lip-Sync 这类
 * - 没池但有单个 toolModel 的面(modify / upscale 这类)也开 simple 面板,只列
 */
export function videoSelectorState(
  models: readonly VideoSelectorModel[],
  toolModel: { slug: string; name: string } | null | undefined
): {
  entries: SelectorEntry[];
  mode: ModelSelectorMode;
  menus: ModelSelectorMenus;
} {
  const source: VideoSelectorModel[] =
    models.length > 0
      ? [...models]
      : toolModel
        ? [{ ...toolModel, tagline: '', durations: [], resolutions: [] }]
        : [];
  const entries = source.map(videoModelToSelectorEntry);
  const mode: ModelSelectorMode = models.some(
    (model) => model.provider !== undefined || model.features !== undefined
  )
    ? 'full'
    : 'simple';
  return {
    entries,
    mode,
    menus: {
      providers: videoProviderMenu(entries),
      features: VIDEO_FEATURE_MENU,
    },
  };
}
