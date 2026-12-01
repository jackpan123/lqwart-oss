'use client';

/**
 * 资产 → 工具面的八项跨工具流转(`Use ⌄` 菜单与详情弹层动作列共用词表与
 * 执行逻辑;两处只做渲染)。每一项都是「带着这张图/这套参数」过去 ——
 * stash handoff 再导航,目标工作台 mount 时消费回填。此前这些入口是裸
 * 跳转(过去后表单是空的,用户还得重新选图),等于没接。
 */
import { isToolAvailable } from '@/config/tools/availability';
import {
  AssetGenerationInput,
  type AssetLibraryItem,
} from '@/shared/contracts/asset-library';
import { itemEnvelope } from '@/shared/contracts/http-envelope';

import { DEFAULT_CREATE_MODEL, toolBySlug } from './data';
import { stashHandoff } from './handoff';
import { CREATE_MODEL_DECOR, variantParentOf } from './model-decor';
import { SUITE_BASE, toolHref } from './routes';

const GenerationInputEnvelope = itemEnvelope(AssetGenerationInput);

export interface AssetFlowEntry {
  label: string;
  /**
   * 流转形态:
   * source    = 图进目标面的源图槽(Edit/Expand/Upscale/Variations/Camera/
   *             Animate —— 视频面的「起始帧」就是这个槽)
   * reference = 图进 create-image 的参考区
   * recreate  = 取该资产的完整生成参数回填 create-image
   * grabFrame = 打开抽帧器(视频资产专有;不导航,由调用方开弹层)
   * none      = 恒禁用占位(眼下没有这样的项;保留是因为下一个「摆着但没接」
   *             的入口会需要它,而那时重新发明一次不划算)
   */
  kind: 'source' | 'reference' | 'recreate' | 'grabFrame' | 'none';
  /** source 形态的目标工具面。 */
  toolSlug?: string;
  /** 目标面在视频域(路由是裸 `/suite/{slug}`,不查图像域的 toolBySlug)。 */
  video?: boolean;
}

const ALL_ASSET_FLOWS: readonly AssetFlowEntry[] = [
  // 2026-08-15 接通:视频面(animate-video)落地后它不再是禁用占位,
  // 图带过去就是起始帧。
  { label: 'Image to video', kind: 'source', toolSlug: 'animate-video' },
  { label: 'Edit Image', kind: 'source', toolSlug: 'edit-image' },
  { label: 'Recreate image', kind: 'recreate' },
  { label: 'Expand image', kind: 'source', toolSlug: 'expand-image' },
  { label: 'Upscale image', kind: 'source', toolSlug: 'image-upscale' },
  { label: 'Reference image', kind: 'reference' },
  { label: 'Image variations', kind: 'source', toolSlug: 'image-variations' },
  {
    label: 'Change camera angle',
    kind: 'source',
    toolSlug: 'camera-angle-control',
  },
];

/**
 * 此前视频资产拿到的是上面那份**图片域**词表,而 `assetFlowAvailable` 又把
 * 非图片一律判为不可用 —— 于是一段视频的 Use 菜单是「Edit Image / Expand
 * image / …」八项全灰,既不对也没用。
 */
const ALL_VIDEO_ASSET_FLOWS: readonly AssetFlowEntry[] = [
  {
    label: 'Modify Video',
    kind: 'source',
    toolSlug: 'modify-video',
    video: true,
  },
  { label: 'Recreate video', kind: 'recreate' },
  { label: 'Grab a frame', kind: 'grabFrame' },
  {
    label: 'Upscale video',
    kind: 'source',
    toolSlug: 'video-upscale',
    video: true,
  },
];

export const ASSET_FLOWS = ALL_ASSET_FLOWS.filter(
  (entry) => !entry.toolSlug || isToolAvailable(entry.toolSlug)
);
export const VIDEO_ASSET_FLOWS = ALL_VIDEO_ASSET_FLOWS.filter(
  (entry) => !entry.toolSlug || isToolAvailable(entry.toolSlug)
);

/** 按资产类型取词表:视频走上面那份,其余(图片 / 3d)走图片域那份。 */
export function assetFlowsFor(
  kind: AssetLibraryItem['kind']
): readonly AssetFlowEntry[] {
  return kind === 'video' ? VIDEO_ASSET_FLOWS : ASSET_FLOWS;
}

/**
 * 该资产能不能走这一项。词表分图片域与视频域两份(见 assetFlowsFor),
 * 这里只负责「同一份词表里,这一条对这个资产成不成立」——
 * 音频两份都不沾(给一段 mp3 摆 `Upscale image` 或 `Grab a frame`,
 * 点下去都只会把用户扔进一个用不了的面)。
 *
 * 点过去只能填一张图不如走 Reference。
 */
export function assetFlowAvailable(
  item: AssetLibraryItem,
  entry: AssetFlowEntry
): boolean {
  if (
    entry.kind === 'none' ||
    (entry.toolSlug && !isToolAvailable(entry.toolSlug))
  )
    return false;
  if (item.kind === 'video') {
    if (!VIDEO_ASSET_FLOWS.includes(entry)) return false;
    if (entry.kind === 'recreate') {
      return item.jobId !== null || item.prompt !== null;
    }
    return true;
  }
  if (item.kind !== 'image') return false;
  if (entry.kind === 'recreate') {
    return item.jobId !== null || item.prompt !== null;
  }
  return true;
}

export function createImageHref(canonicalModelId: string | null): string {
  // client 模块拿不到 registry 投影,路由段查装饰表(canonicalModelId→
  // routeSlug 是稳定 UI 事实);装饰缺条/未知模型回落默认段,与旧名录
  // 行为一致——宁跳默认模型也不 404。
  // Mode / Format 影子条(LQW-56)没有自己的路由段:回父条的段,否则会
  // 落到默认模型,等于悄悄换了模型。
  const routeId = canonicalModelId
    ? (variantParentOf(canonicalModelId)?.parentId ?? canonicalModelId)
    : null;
  const routeSlug =
    (routeId ? CREATE_MODEL_DECOR[routeId]?.routeSlug : undefined) ??
    DEFAULT_CREATE_MODEL;
  return `${SUITE_BASE}/create-image/${routeSlug}`;
}

/**
 * 执行一项流转:stash handoff → 返回目标 href(导航由调用方做,便于两个
 * 渲染点各自接 router);同页面板已就地收下包裹时返回 null,不必导航。
 * Recreate 是唯一的异步分支(先取回填包);取不到时退化为 prompt+图的最小回填 —— 绝不空手跳转。
 */
export async function runAssetFlow(
  item: AssetLibraryItem,
  entry: AssetFlowEntry
): Promise<string | null> {
  if (!assetFlowAvailable(item, entry)) return null;

  if (entry.kind === 'source' && entry.toolSlug) {
    /*
     * 视频域的面全部住裸路由 `/suite/{slug}`(见 video-suite-home 的头注),
     * 查图像域的 `toolBySlug` 只会得到 undefined 然后原地返回 null ——
     * 那正是「菜单点了没反应」的样子。
     */
    if (entry.video) {
      return stashHandoff({ tool: entry.toolSlug, source: item.url })
        ? null
        : `${SUITE_BASE}/${entry.toolSlug}`;
    }
    const tool = toolBySlug(entry.toolSlug);
    if (!tool) return null;
    return stashHandoff({ tool: entry.toolSlug, source: item.url })
      ? null
      : toolHref(tool);
  }

  /* 抽帧器由调用方开弹层,这里不导航。 */
  if (entry.kind === 'grabFrame') return null;

  if (entry.kind === 'reference') {
    return stashHandoff({ tool: 'create-image', refs: [item.url] })
      ? null
      : createImageHref(null);
  }

  if (entry.kind === 'recreate' && item.kind === 'video') {
    /*
     * 视频的 Recreate 落 `create-video`(文生视频那一面)并把 prompt 带过去。
     * 不去取 `generation-input`:那份回填包是图像域的形状(比例 / 张数 /
     * 参考图),灌进视频面没有一项能落位,取了也只是白跑一次请求。
     */
    return stashHandoff({
      tool: 'create-video',
      prompt: item.prompt ?? undefined,
    })
      ? null
      : `${SUITE_BASE}/create-video`;
  }

  if (entry.kind === 'recreate') {
    let input: AssetGenerationInput | null = null;
    try {
      const res = await fetch(
        `/api/assets/${encodeURIComponent(item.id)}/generation-input`
      );
      const parsed = GenerationInputEnvelope.safeParse(await res.json());
      if (parsed.success) input = parsed.data.data;
    } catch {
      // 网络失败走最小回填。
    }

    const sourceModel = input?.canonicalModelId ?? item.modelSlug;
    // 影子条出的图:反解出 Mode / Format 组合,落地后面板据此恢复。
    const variant = sourceModel ? variantParentOf(sourceModel) : undefined;
    const handledInPlace = stashHandoff({
      tool: 'create-image',
      // 面板就地收包裹时靠它切模型(影子条换回父条,面板只认池里的父条);
      // 跨页落地时与路由段同值,无副作用。
      ...(sourceModel
        ? { canonicalModelId: variant?.parentId ?? sourceModel }
        : {}),
      prompt: input?.prompt ?? item.prompt ?? undefined,
      refs: input?.refs ?? undefined,
      aspectRatio: input?.aspectRatio ?? undefined,
      resolutionTier: input?.resolutionTier ?? undefined,
      quality: input?.quality ?? undefined,
      outputFormat: input?.outputFormat ?? undefined,
      imageCount: input?.imageCount ?? undefined,
      ...(variant?.mode ? { mode: variant.mode } : {}),
      ...(variant?.format ? { format: variant.format } : {}),
    });
    // 已被同页面板收下就别再导航:见 handoff.ts HANDOFF_EVENT 头注。
    return handledInPlace ? null : createImageHref(sourceModel);
  }

  return null;
}
