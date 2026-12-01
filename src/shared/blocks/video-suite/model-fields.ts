/**
 * 一份 impl —— 结束帧槽、音轨行(有没有/叫什么/默认开关)、Output 三节的顺序、
 * 参考图区(有没有/限制句/来源钮文案)、prompt 的占位与 `Optional` 标、张数
 * 落地那一个两边长得一样。
 *
 * 做法:**不再一条一条往 `fieldsByModel` 里塞派生表**(那是 O(模型数) 份要同步
 * 维护的副本),而是让装饰表(video-decor)多带几维,由本文件把基表按当前模型
 * 变形一次。新增一条模型 = 加一行数据,不改渲染器。
 *
 * ⚠️ 变形会**增删字段**,而工作台所有表单状态都按下标索引 —— 所以
 * `workbench` 的 `fields` memo 与 `consumeHandoff` 必须走同一个入口
 * (`resolveVideoFields`),否则 handoff 回填会写到没人读的下标上。
 */
import type { VideoReferenceSupport } from '@/config/tools/video-references';
import type { VideoModelDecor } from '@/shared/blocks/image-suite/video-decor';

import type { VideoField, VideoToolConfig } from './types';

/** 变形只需要装饰那几维 —— 传 `VideoModel`(它继承 VideoModelDecor)即可。 */
type Decor = VideoModelDecor;

/**
 * 一个 `half` 卡如果左右都没有同伴,就把它撑回整行。
 *
 * 删掉音轨行(端点没有这个字段的模型)之后,原本与它同行的 Output 会剩下一张
 * 跑,免得每个删字段的分支各写一遍。
 */
function normalizeHalfRuns(fields: VideoField[]): VideoField[] {
  const isHalf = (field: VideoField | undefined): boolean =>
    !!field &&
    (field.kind === 'selectCard' || field.kind === 'switchRow') &&
    field.half === true;
  return fields.map((field, index) => {
    if (!isHalf(field)) return field;
    if (isHalf(fields[index - 1]) || isHalf(fields[index + 1])) return field;
    return { ...field, half: false } as VideoField;
  });
}

/** Output 卡的三节按装饰声明的顺序重排(卡面摘要就是节序拼出来的)。 */
function reorderOutputSections(
  field: VideoField,
  decor: Decor,
  isI2v: boolean
): VideoField {
  // t2v 面允许单独覆盖(HappyHorse 两代两面节序不同,见 decor 注)。
  const order = isI2v
    ? decor.outputOrder
    : (decor.t2vOutputOrder ?? decor.outputOrder);
  if (field.kind !== 'selectCard' || !field.panel || !order) {
    return field;
  }
  const rank = new Map<string, number>(order.map((key, index) => [key, index]));
  const keyOf = (kind: string): string | null =>
    kind === 'modelAspect'
      ? 'aspect'
      : kind === 'modelResolution'
        ? 'resolution'
        : kind === 'modelDuration'
          ? 'duration'
          : null;
  const sections = [...field.panel.sections];
  // 只重排这三节;其余节(segmented / slider / static)留在原位。
  const movable = sections
    .map((section, index) => ({ section, index, key: keyOf(section.kind) }))
    .filter((item) => item.key !== null);
  if (movable.length < 2) return field;
  const slots = movable.map((item) => item.index);
  const sorted = [...movable].sort(
    (a, b) => (rank.get(a.key!) ?? 99) - (rank.get(b.key!) ?? 99)
  );
  slots.forEach((slot, at) => {
    sections[slot] = sorted[at].section;
  });
  return { ...field, panel: { ...field.panel, sections } };
}

/**
 * 把基表按当前模型变形。`decor` 为 null(无池的面)时原样返回。
 **/
export function applyModelDecor(
  fields: VideoField[],
  decor: Decor | null,
  /**
   * 这一面是不是图生视频。两处用到面的身份:
   *  - 画幅节的值域(i2v 读 i2vAspectRatios,t2v 读 t2vAspectRatios)由
   *    workbench 那边按同一判据取,这里不重复;
   *  - `Optional` 小标只在 i2v 面挂 —— i2v 有起始帧就能出片(表单 prompt
   *    默认空串),t2v 空提示词是拿用户的积分换一段噪声(服务端
   *    这么分的:Kling 2.5 的 i2v 有这枚标、t2v 没有;
   *  - Output 节序的 t2v 覆盖位(HappyHorse 两代两面不同)。
   */
  isI2v = false
): VideoField[] {
  if (!decor) return fields;
  const out: VideoField[] = [];
  /** 参考图区被摘掉时,它的标题/展开钮要交给紧随其后的 prompt。 */
  let promptTakeover: { title: string; maximizable?: boolean } | null = null;

  for (const field of fields) {
    switch (field.kind) {
      case 'frameSlots': {
        // 只收起始帧的模型:标题跟着变,右格整格不摆(endLabel = null)。
        if (decor.endFrame === false) {
          out.push({ ...field, title: 'Set start frame', endLabel: null });
        } else {
          out.push(field);
        }
        continue;
      }
      case 'switchRow': {
        if (!/audio/i.test(field.label)) {
          out.push(field);
          continue;
        }
        if (decor.promptExpansion) {
          // wan 那三条:这一格是 Prompt expansion,不是 Audio。
          out.push({
            kind: 'switchRow',
            label: 'Prompt expansion',
            value: true,
            icon: 'sparkle',
            half: field.half,
            param: 'promptExpansion',
          });
          continue;
        }
        // 端点没有音轨字段 = 摆出来也点了没用(提交侧本来就不发这个键)。
        if (!decor.audio) continue;
        out.push({ ...field, value: decor.audioDefault ?? field.value });
        continue;
      }
      case 'reference': {
        if (decor.supportsReferences === false) {
          // Merged legacy cards hand the title back; separate reference tiles do not.
          promptTakeover =
            field.layout === 'tiles'
              ? null
              : {
                  title: field.title,
                  maximizable: field.maximizable,
                };
          continue;
        }
        out.push({
          ...field,
          ...(decor.refHint ? { hint: decor.refHint } : {}),
          ...(decor.refImagesMax !== undefined
            ? { max: decor.refImagesMax }
            : {}),
          ...(decor.refSourceLabels
            ? { sourceLabels: decor.refSourceLabels }
            : {}),
        });
        continue;
      }
      case 'prompt': {
        const takeover = promptTakeover;
        promptTakeover = null;
        out.push({
          ...field,
          ...(takeover ?? {}),
          ...(decor.promptOptional && isI2v ? { optional: true } : {}),
          ...(decor.multiShot ? { multiShot: true } : {}),
          ...(decor.promptPlaceholder
            ? { placeholder: decor.promptPlaceholder }
            : {}),
          /*
           * 的 t2v 面两样都没有、Scan/Magicpen/清空仍在;i2v 面不受影响)。
           */
          ...(!isI2v && decor.t2vCameraPolish === false
            ? { cameraTool: false, autoPolish: false }
            : {}),
        });
        continue;
      }
      case 'selectCard': {
        out.push(reorderOutputSections(field, decor, isI2v));
        continue;
      }
      default:
        out.push(field);
    }
  }
  return normalizeHalfRuns(out);
}

/**
 * 当前生效的字段表。`fieldsByMode` → `fieldsByModel` → 基表的优先级不变,
 * 最后再套一层逐模型变形。
 *
 * 工作台的 `fields` memo 与 `consumeHandoff` **都**必须走这里:两处解析出
 * 不同长度的表,按下标存的表单状态就会错位(0054 Mode 卡那次就是这个形状的
 * 错,只是当时只差一位)。
 */
export function resolveVideoFields(
  tool: VideoToolConfig,
  mode: string,
  decor: ResolvableDecor | null
): VideoField[] {
  const base =
    (mode ? tool.fieldsByMode?.[mode] : undefined) ??
    (decor ? tool.fieldsByModel?.[decor.slug] : undefined) ??
    tool.fields;
  /*
   * Text to Video 参考区门控(LQW-67):面上承诺 = 真送得到供应商。
   * 主条与各档影子条都没有目录下发的 `referenceVideo`(在线参考图通道)的模型,
   * 放了图点 Generate 也只会被前端/服务端拒 —— 按 `supportsReferences === false`
   * 处理,整块不摆(标题与 Expand 交给 prompt,LTX 2.5 面同形)。只作用于
   * t2v 池;Edit Video / Reference Video / Frame to Video 的参考区不受影响。
   * 「任一档」含多档 Mode 卡的影子档(LQW-74:Veo 3.1 的 Lite 没有通道,但 Fast /
   * Quality 有 —— 参考区照摆,放图时 Lite 自动切 Fast)。
   */
  const effective =
    decor &&
    tool.capability === 'video.t2v' &&
    !decor.referenceVideo &&
    !decor.pro?.referenceVideo &&
    !decor.tiers?.some((tier) => tier.referenceVideo)
      ? { ...decor, supportsReferences: false }
      : decor;
  return applyModelDecor(base, effective, tool.capability === 'video.i2v');
}

/** resolveVideoFields 读的模型形状:decor + 目录下发的参考图通道(主条/影子条)。 */
export type ResolvableDecor = Decor & {
  slug: string;
  referenceVideo?: VideoReferenceSupport;
  pro?: { referenceVideo?: VideoReferenceSupport };
  tiers?: readonly { referenceVideo?: VideoReferenceSupport }[];
};

/* ------------------------------------------------------------------ *
 * videoUpload 落槽闸的判定(LQW-38 抽成纯函数,单测直接喂元数据)
 * ------------------------------------------------------------------ */

type VideoUploadField = Extract<VideoField, { kind: 'videoUpload' }>;

/** 字段声明了任何一道需要探元数据的闸。 */
export function videoUploadHasGate(field: VideoField | undefined): boolean {
  return (
    field?.kind === 'videoUpload' &&
    Boolean(
      field.maxDurationSeconds ||
        field.minDurationSeconds ||
        field.maxSide ||
        field.minSide
    )
  );
}

/**
 * 探出的元数据 → 拒收句(null = 放行)。顺序:时长上限 → 时长下限 → 最短边 →
 * 最长边。容差只抹 float 精度,不放宽语义(grok 拒过一条 15.023 s 的「15 s 成片」)。
 */
export function videoUploadRejection(
  field: VideoUploadField,
  meta: { seconds: number | null; width: number; height: number } | null
): string | null {
  const duration = meta?.seconds ?? null;
  const cap = field.maxDurationSeconds;
  if (duration !== null && cap !== undefined && duration > cap + 0.001) {
    return `This video is ${duration.toFixed(1)}s — pick one that is ${cap}s or shorter.`;
  }
  const floor = field.minDurationSeconds;
  if (duration !== null && floor !== undefined && duration < floor - 0.001) {
    return `This video is ${duration.toFixed(1)}s — pick one that is ${floor}s or longer.`;
  }
  if (!meta || !(meta.width > 0) || !(meta.height > 0)) return null;
  const { width, height } = meta;
  if (field.minSide !== undefined && Math.min(width, height) < field.minSide) {
    return `Resolution too low (${width}×${height}). Each side must be at least ${field.minSide}px.`;
  }
  if (field.maxSide !== undefined && Math.max(width, height) > field.maxSide) {
    return (
      field.maxSideMessage ??
      `Resolution too high (${width}×${height}). Each side must be at most ${field.maxSide}px.`
    );
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * 按模型各记一份的参数
 * ------------------------------------------------------------------ */

/**
 * 一张字段表里「按模型记」的状态位。`input` = 它在提交体(草稿 input)里的
 * 落点:core 键读一等字段,tool 键读 toolParams —— 草稿水合跨模型时按它剥值。
 */
export type ModelScopedSlot =
  | {
      param: string;
      kind: 'switch';
      index: number;
      input: { scope: 'core' | 'tool'; key: string };
    }
  | {
      param: string;
      kind: 'panel';
      key: string;
      input: { scope: 'core' | 'tool'; key: string };
    };

/**
 * 只有 prompt / 参考 / 首尾帧 / 源素材 / 条数 这些走 sharedParams 跨模型):
 *
 * - 按**节的种类**恒定生效:Output 卡的 modelDuration / modelResolution /
 *   modelAspect 三节,加音轨开关(第一条标题带 Audio、且没声明 param 的开关行
 *   —— 与提交时取 generateAudio 同一判据;声明了 param 的是源片类开关,
 *   如 keepAudio,按下一条走);
 * - 再加工具声明的 `modelScopedParams`:switchRow 按 `param`、设置浮层的
 *   segmented / slider 节按 `param.key`。
 *
 * panelValues 键 = `${下标}:${键}`。同一状态位只出一次。
 * 草稿水合(跨模型剥值)与面内切模型(先存后取)共用这一份判定。
 */
export function modelScopedSlots(
  fields: readonly VideoField[],
  scoped: readonly string[] = []
): ModelScopedSlot[] {
  const out: ModelScopedSlot[] = [];
  const seen = new Set<string>();
  const audioAt = fields.findIndex(
    (field) => field.kind === 'switchRow' && /audio/i.test(field.label)
  );
  fields.forEach((field, index) => {
    if (field.kind === 'switchRow') {
      if (field.param && scoped.includes(field.param)) {
        out.push({
          param: field.param,
          kind: 'switch',
          index,
          input: { scope: 'tool', key: field.param },
        });
      } else if (index === audioAt && !field.param) {
        out.push({
          param: 'generateAudio',
          kind: 'switch',
          index,
          input: { scope: 'core', key: 'generateAudio' },
        });
      }
      return;
    }
    if (field.kind !== 'selectCard' || !field.panel) return;
    for (const section of field.panel.sections) {
      let param: string | null = null;
      let input: { scope: 'core' | 'tool'; key: string } | null = null;
      if (section.kind === 'modelDuration') param = 'duration';
      else if (section.kind === 'modelResolution') param = 'resolution';
      else if (section.kind === 'modelAspect') param = 'aspectRatio';
      if (param) {
        input = { scope: 'core', key: param };
      } else if (
        (section.kind === 'segmented' || section.kind === 'slider') &&
        scoped.includes(section.param.key)
      ) {
        param = section.param.key;
        input = { scope: section.param.scope, key: section.param.key };
      }
      if (!param || !input) continue;
      const key = `${index}:${param}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ param, kind: 'panel', key, input });
    }
  });
  return out;
}

/**
 * 从草稿 input 里剥掉按模型记的那几位(草稿是别的模型存的时候用):core 键
 * 删一等字段(音轨连同 resolve 后的别名 generate_audio),tool 键删
 * toolParams 里的同名键。其余(prompt / 参考 / 首尾帧 / 源素材 / 选段)原样。
 */
export function stripModelScopedInput(
  input: Record<string, unknown>,
  slots: readonly ModelScopedSlot[]
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...input };
  const params =
    input.toolParams &&
    typeof input.toolParams === 'object' &&
    !Array.isArray(input.toolParams)
      ? { ...(input.toolParams as Record<string, unknown>) }
      : null;
  for (const slot of slots) {
    if (slot.input.scope === 'core') {
      delete next[slot.input.key];
      if (slot.input.key === 'generateAudio') delete next.generate_audio;
    } else if (params) {
      delete params[slot.input.key];
    }
  }
  if (params) next.toolParams = params;
  return next;
}
