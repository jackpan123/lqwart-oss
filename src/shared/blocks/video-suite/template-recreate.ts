/**
 * 视频模板 Recreate 的纯函数层(spec §5.4,2026-08-21)。
 *
 * `originInput` → `SuiteHandoff` 包裹 / 详情弹层的 SETTINGS chips。
 *
 * (`byte-plus-seedance-2:text2video` → `byte-plus-seedance-2`),而我们池里每条
 * 所以前缀原样带给目标面,由目标面在**自己的真池**里查 `routeSlug` 即可。
 * 这里**不查 decor 表**判「有没有这个模型」:decor 是全域装饰登记,不分
 * t2v/i2v 车道也不管上下架,照它深链会跳到一个 `notFound()` 的段上。
 *
 * 落位纪律(spec §8):能落的都落、落不了的跳过,不报错、不丢 prompt。
 */
import type { SuiteHandoff } from '@/shared/blocks/image-suite/handoff';
import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';

export const VIDEO_TOOL_BY_TEMPLATE_TOOL: Record<string, string> = {
  'text-to-video': 'create-video',
  'image-to-video': 'animate-video',
  'motion-sync': 'motion-sync',
  'relight-video': 'relight-video',
  'replace-background': 'replace-background',
};

/**
 * formId 前缀 → 详情弹层 SETTINGS 的模型显示名(spec §5.2)。只登记生产库里
 * 的内部白牌端点,不是用户可见的模型,故意不登记。
 */
export const VIDEO_TEMPLATE_MODEL_LABELS: Record<string, string> = {
  'byte-plus-seedance-2': 'Seedance 2.0',
  'byte-plus-seedance-2-5': 'Seedance 2.5',
  'kling-3-omni': 'Kling 3.0 Omni',
  'kling-v3': 'Kling 3.0',
  'kling2-6': 'Kling 2.6',
  'kling2-5': 'Kling 2.5',
  'grok-imagine': 'Grok Imagine',
  'veo3-1': 'Veo 3.1',
  'kling-O1': 'Kling O1',
};

/** 有 `[model]` 路由段的模板面;其余面(vfx / relight / replace-background)一律裸路由。 */
const TOOLS_WITH_MODEL_ROUTE = new Set(['create-video', 'animate-video', 'motion-sync']);

/** `formId`(`{路由段}:{feature}`)→ 路由段;没有 formId / 空前缀 → null。 */
export function templateRouteSlug(formId?: string): string | null {
  if (!formId) return null;
  const prefix = formId.split(':')[0].trim();
  return prefix ? prefix : null;
}

export interface VideoTemplateTarget {
  /** 目标工具面 slug。 */
  tool: string;
  /** 跳转地址:**恒为裸工具路由**(模型由目标面自己切)。 */
  href: string;
  /** 想切到的模型路由段;无模型段的面(vfx / relight / …)为 null。 */
  routeSlug: string | null;
}

/**
 * 模板 → 跳转目标。`href` **恒为裸工具路由**:客户端不知道 t2v/i2v 车道与
 * 模型上下架(create-video 的池是 t2v 投影,animate-video 的是 i2v 投影,
 * `[model]` 页对池外段 notFound),盲目深链会 404。想要的模型以 `routeSlug`
 * 带给目标面,由它在自己的真池里查找并原地换段(VideoWorkbench.consumeHandoff)。
 */
export function resolveVideoTemplateTarget(
  preset: Pick<TemplatePreset, 'tool' | 'formId'>
): VideoTemplateTarget {
  const tool = VIDEO_TOOL_BY_TEMPLATE_TOOL[preset.tool] ?? 'create-video';
  const prefix = templateRouteSlug(preset.formId);
  return {
    tool,
    href: `/suite/${tool}`,
    routeSlug: prefix && TOOLS_WITH_MODEL_ROUTE.has(tool) ? prefix : null,
  };
}

/* ------------------------------------------------------------------ *
 * ------------------------------------------------------------------ */

type MediaRef = { url?: unknown; type?: unknown };

function urlOf(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const url = (value as MediaRef).url;
  return typeof url === 'string' && url ? url : undefined;
}

function urlsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(urlOf).filter((url): url is string => Boolean(url));
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function bool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function audioOf(input: Record<string, unknown>): boolean | undefined {
  return bool(input.generateAudio) ?? bool(input.generateSound);
}

/**
 * 模板 → handoff 包裹。`target` 是 resolveVideoTemplateTarget 的结果:`tool`
 * 决定 vfx 独有字段 / motion-sync 的 mode 要不要带,`routeSlug` 作为
 * `modelRouteSlug` 带给目标面(它自己在真池里查得到才换模型)。
 */
export function videoHandoffFromPreset(
  preset: TemplatePreset,
  target: VideoTemplateTarget
): SuiteHandoff {
  const input: Record<string, unknown> = preset.originInput ?? {};
  const refs = urlsOf(input.visualReferences);
  const reference = input.reference as MediaRef | undefined;
  const motionRef =
    reference && reference.type === 'video' ? urlOf(reference) : undefined;
  const source = urlOf(input.videoReference) ?? motionRef;
  const start = urlOf(input.startFrame);
  const end = urlOf(input.endFrame);
  const audio = audioOf(input);
  const duration = num(input.duration);
  const resolution = str(input.resolution);
  const aspectRatio = str(input.aspectRatio);
  const mode = target.tool === 'motion-sync' ? str(input.mode) : undefined;
  const presetId = str(input.selectedPresetId);
  const maskUrl = target.tool === 'vfx' ? str(input.maskUrl) : undefined;
  const targetLook =
    target.tool === 'vfx' ? urlOf(input.referenceImage) : undefined;

  const video: NonNullable<SuiteHandoff['video']> = {
    ...(duration !== undefined ? { duration } : {}),
    ...(resolution ? { resolution } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(audio !== undefined ? { generateAudio: audio } : {}),
    ...(mode ? { mode } : {}),
    ...(presetId ? { presetId } : {}),
    ...(maskUrl ? { maskUrl } : {}),
    ...(targetLook ? { targetLook } : {}),
  };

  return {
    tool: target.tool,
    ...(target.routeSlug ? { modelRouteSlug: target.routeSlug } : {}),
    prompt: preset.prompt,
    ...(refs.length ? { refs } : {}),
    ...(source ? { source } : {}),
    ...(start || end
      ? { frames: { ...(start ? { start } : {}), ...(end ? { end } : {}) } }
      : {}),
    ...(Object.keys(video).length ? { video } : {}),
    view: 'templates',
  };
}

/**
 * 详情弹层 SETTINGS chips(spec §5.2):模型显示名、`${n}s`、比例、分辨率、
 * `Audio On/Off`;缺的字段不出 chip。
 */
export function videoTemplateChips(preset: TemplatePreset): string[] {
  const input: Record<string, unknown> = preset.originInput ?? {};
  const prefix = templateRouteSlug(preset.formId);
  const model = prefix ? VIDEO_TEMPLATE_MODEL_LABELS[prefix] : undefined;
  const duration = num(input.duration);
  const audio = audioOf(input);
  return [
    model,
    duration !== undefined ? `${duration}s` : undefined,
    str(input.aspectRatio),
    str(input.resolution),
    audio === undefined ? undefined : audio ? 'Audio On' : 'Audio Off',
  ].filter((chip): chip is string => Boolean(chip));
}
