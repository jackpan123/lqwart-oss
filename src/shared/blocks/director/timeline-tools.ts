/**
 * 出现 **0** 次;`Create Video` 反过来 —— 空项目 2 次、有成片 0 次。
 *
 * 我们这边的落地:能路由的挂真动作(`DirectorShotAction`/上传),路不通的
 * 保留条目但置灰带原因 —— 与本仓既有纪律一致(`Dub Video` 零后端即禁用),
 */
import { isToolAvailable } from '@/config/tools/availability';

import type { DirectorShotAction } from './director-shot-view';

/** 正脸与菜单项共用的媒体分型:镜头激活版是视频 / 是图 / 还没有媒体。 */
export type TimelineMediaType = 'video' | 'image' | 'empty';

export interface TimelineToolEntry {
  key: string;
  label: string;
  /** 能路由到我们某个镜头动作面板的挂这里。 */
  action?: DirectorShotAction;
  /** 上传媒体(建新版本),不走动作面板。 */
  upload?: true;
  /** 置灰原因;有值即禁用(tooltip/title 就用它)。 */
  disabledReason?: string;
}

export type TimelineToolItem =
  | ({ kind: 'entry' } & TimelineToolEntry)
  | { kind: 'separator'; key: string };

const RECREATE: TimelineToolEntry = {
  key: 'recreate',
  label: 'Recreate',
  action: 'recreate',
};
const MODIFY: TimelineToolEntry = {
  key: 'modify',
  label: 'Modify Video',
  action: 'modify',
};
const CREATE_VIDEO: TimelineToolEntry = {
  key: 'create-video',
  label: 'Create Video',
  action: 'recreate',
};

/** `eV` —— 激活版是视频。六条全部真路由,只有 Dub 零后端置灰。 */
const VIDEO_TOOLS: TimelineToolItem[] = [
  { kind: 'entry', ...RECREATE },
  { kind: 'entry', ...MODIFY },
  { kind: 'entry', key: 'extend', label: 'Extend Video', action: 'extend' },
  { kind: 'entry', key: 'upscale', label: 'Upscale Video', action: 'upscale' },
  {
    kind: 'entry',
    key: 'dub',
    label: 'Dub Video',
    disabledReason: 'Dubbing is not available yet',
  },
  { kind: 'separator', key: 'sep-grab' },
  { kind: 'entry', key: 'grab', label: 'Grab Frame', action: 'grab' },
];

/**
 * `ez` —— 激活版是图。`Recreate` 在图镜头上本来就走 animate-video(i2v),
 * 所以 `Image to video` 指到同一条动作面板是真行为不是别名占位;其余四条
 * 是 image-suite 的独立工具,还没接进 Director 的镜头管线,置灰说明原因。
 */
const IMAGE_TOOLS: TimelineToolItem[] = [
  { kind: 'entry', ...RECREATE },
  {
    kind: 'entry',
    key: 'image-to-video',
    label: 'Image to video',
    action: 'recreate',
  },
  {
    kind: 'entry',
    key: 'change-angle',
    label: 'Change Angle',
    disabledReason: 'Not wired into shots yet — use the Image suite',
  },
  {
    kind: 'entry',
    key: 'upscale-image',
    label: 'Upscale Image',
    disabledReason: 'Not wired into shots yet — use the Image suite',
  },
  {
    kind: 'entry',
    key: 'multi-view',
    label: 'Multi View',
    disabledReason: 'Not wired into shots yet — use the Image suite',
  },
  {
    kind: 'entry',
    key: 'create-variation',
    label: 'Create Variation',
    disabledReason: 'Not wired into shots yet — use the Image suite',
  },
  {
    kind: 'entry',
    key: 'face-swap',
    label: 'Face Swap',
    disabledReason: 'Not wired into shots yet — use the Image suite',
  },
];

/** `e$` —— 镜头还没有媒体。 */
const EMPTY_TOOLS: TimelineToolItem[] = [
  { kind: 'entry', ...CREATE_VIDEO },
  {
    kind: 'entry',
    key: 'create-image',
    label: 'Create starting frame',
    action: 'starting-frame',
  },
  { kind: 'separator', key: 'sep-upload' },
  { kind: 'entry', key: 'upload', label: 'Upload Media', upload: true },
];

export function timelineToolsFor(media: TimelineMediaType): TimelineToolItem[] {
  const toolSlugs: Record<string, string> = {
    modify: 'modify-video',
    extend: 'extend-video',
    upscale: 'video-upscale',
    dub: 'dub-video',
    'change-angle': 'camera-angle-control',
    'upscale-image': 'image-upscale',
    'multi-view': 'multi-view',
    'create-variation': 'image-variations',
    'face-swap': 'face-swap',
  };
  const entries = (
    media === 'video'
      ? VIDEO_TOOLS
      : media === 'image'
        ? IMAGE_TOOLS
        : EMPTY_TOOLS
  ).filter(
    (item) =>
      item.kind === 'separator' ||
      !toolSlugs[item.key] ||
      isToolAvailable(toolSlugs[item.key])
  );
  return entries.filter(
    (item, index) =>
      item.kind !== 'separator' ||
      (index > 0 &&
        index < entries.length - 1 &&
        entries[index - 1].kind !== 'separator')
  );
}

/** `eH`:正脸(主按钮)的文案与它按下去执行的那一条。 */
export function timelineToolFaceFor(media: TimelineMediaType): {
  label: string;
  entry: TimelineToolEntry;
} {
  if (media === 'video') return { label: 'Manual edit', entry: MODIFY };
  if (media === 'image') return { label: 'Manual edit', entry: RECREATE };
  return { label: CREATE_VIDEO.label, entry: CREATE_VIDEO };
}

/** 镜头激活版 → 媒体分型。 */
export function mediaTypeOf(
  activeVersionType: string | null | undefined
): TimelineMediaType {
  if (activeVersionType === 'video') return 'video';
  if (activeVersionType === 'image') return 'image';
  return 'empty';
}
