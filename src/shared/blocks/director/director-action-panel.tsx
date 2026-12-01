'use client';

/**
 * 逐镜动作面板(P3):Recreate / Modify / Extend / Upscale 四个真接线面,
 *
 * 表单字段只摆我们端点真吃的参数(video-suite 各面同款纪律):
 * - Recreate = create-video(t2v)/ animate-video(激活版是图时作起始帧);
 * - Modify = modify-video(video.edit,prompt 必填)。钉 Edit Video 池默认条
 *   (与 /suite/modify-video 裸路由同一条,LQW-127),按镜头秒数 × 默认档计价,
 *   提交体带同样的 duration / resolution —— 面上价 = 冻结 = 实扣;
 * - Extend = extend-video(video.extend,duration 2-10)。钉 grok-extend-video,自 0106
 *   起按秒(LQW-196):价签 = 每秒价 × Extend by 秒数,提交体 duration 同值;
 * - Upscale = video-upscale(video.upscale)。钉 Upscale 池的 BytePlus vCube 主条
 *   (LQW-45,与 /suite/video-upscale 裸路由同一条);Resolution / Frame Rate / Mode
 *   三排选项读 video-suite/data.ts 的 vCube 字段表(与工具面同一份),Pro 打影子条;
 *   价签 = 所选「分辨率 × 帧率」档每秒积分 × 镜头秒数(同一只 composeVariant)。
 * 价签与内核实扣同源(unit='second' 按秒乘,'job' 全价;缺 duration 镜像
 * billableSeconds 的该能力上限 fail-closed,不许估价比实扣少)。
 *
 * 状态清零靠父层 `key={action + shot.id}` 重挂 —— 换动作/换镜头即新表单。
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowUp, Check, ChevronDown, Layers, Loader2, X } from 'lucide-react';

import type { AnimateVideoModel } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import type { VideoPanelParam } from '@/shared/blocks/video-suite/types';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import type { DirectorShot } from '@/shared/contracts/director';
import { sniffVideoMeta } from '@/shared/lib/video-duration';
import {
  composeVariant,
  creditsForVariant,
} from '@/shared/models/price-variant';
import { defaultResolutionOf } from '@/shared/models/video-resolution';

import type {
  DirectorSubmitRequest,
  DirectorSubmitResult,
} from './use-director-generation';

export type DirectorActionKey = 'recreate' | 'modify' | 'extend' | 'upscale';

/** 工具面单模型(video-catalog VideoToolModel 的客户端安全镜像)。 */
export interface DirectorToolModel {
  slug: string;
  name: string;
  credits: number;
  unit: string;
  /** 分档价(Modify 钉的 Edit Video 默认条、Upscale 钉的 vCube 主条带;Extend 不带)。 */
  creditsByVariant?: Record<string, number>;
  /** 端点可选分辨率档,首项 = 默认档(Modify 按它取价、随提交体送)。 */
  resolutions?: readonly string[];
  /**
   * Mode 卡 Pro 档的影子条(Upscale 的 byteplus-vcube-pro,LQW-45)。缺省 = 不摆
   * Pro 或影子条闸不过 —— 面板把 Pro 回落 Standard,不摆一档提交必 400 的选项。
   */
  pro?: {
    slug: string;
    credits: number;
    unit: string;
    creditsByVariant?: Record<string, number>;
  };
}

export interface DirectorGenerationCatalog {
  t2v: AnimateVideoModel[];
  i2v: AnimateVideoModel[];
  tools: {
    edit?: DirectorToolModel;
    extend?: DirectorToolModel;
    upscale?: DirectorToolModel;
  };
  /** 素材抽屉 Music 的 Generate 用(audio.music 单模型;缺席=禁用态)。 */
  music?: { slug: string; name: string; credits: number } | null;
}

const ACTION_TITLES: Record<DirectorActionKey, string> = {
  recreate: 'Recreate',
  modify: 'Modify Video',
  extend: 'Extend Video',
  upscale: 'Upscale Video',
};

/**
 * 镜像 video-forms estimateCredits:unit='second' 缺时长回 30(fail-closed);
 * 每秒积分按所选分辨率档取(0084 起 seedance 家族分档,不带档就是最贵那档)。
 */
function estimateCredits(
  model: {
    credits: number;
    unit: string;
    creditsByVariant?: Record<string, number>;
  },
  duration?: number,
  resolution?: string | null
): number {
  const perUnit = creditsForVariant(model, resolution ?? null);
  if (model.unit !== 'second') return perUnit;
  const seconds =
    Number.isFinite(duration) && (duration as number) >= 1
      ? Math.min(Math.round(duration as number), 30)
      : 30;
  return perUnit * seconds;
}

/** 按秒计费的秒数上限,镜像内核 MAX_BILLABLE_SECONDS(video.edit = 30)。 */
const MAX_BILLABLE_SECONDS = 30;
/** 同上,video.upscale = 60(内核 MAX_BILLABLE_SECONDS_BY_CAPABILITY,LQW-45)。 */
const MAX_BILLABLE_SECONDS_UPSCALE = 60;
const PROBE_TIMEOUT_MS = 8000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

/**
 * 镜头视频的秒数:先按 atom 头读 MP4 / MOV 的 moov,读不出再让 <video>
 * 探 loadedmetadata。都拿不到回 null(调用方按 30 秒 fail-closed)。
 */
async function probeVideoSeconds(url: string): Promise<number | null> {
  const meta = await withTimeout(
    sniffVideoMeta(url).catch(() => null),
    PROBE_TIMEOUT_MS
  );
  if (meta && Number.isFinite(meta.seconds) && meta.seconds > 0) {
    return meta.seconds;
  }
  if (typeof document === 'undefined') return null;
  return withTimeout(
    new Promise<number | null>((resolve) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      video.onloadedmetadata = () =>
        resolve(
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : null
        );
      video.onerror = () => resolve(null);
      video.src = url;
    }),
    PROBE_TIMEOUT_MS
  );
}

/**
 * 工具面上逐模型的源片时长范围(video-suite/data.ts 的 videoUpload 声明,与
 * /suite/modify-video、/suite/video-upscale 同一份数据,不在面板写死)。
 */
function sourceDurationRange(
  toolSlug: string,
  modelSlug: string
): {
  min?: number;
  max?: number;
} {
  const tool = videoToolBySlug(toolSlug);
  const fields = tool?.fieldsByModel?.[modelSlug] ?? tool?.fields ?? [];
  for (const field of fields) {
    if (field.kind === 'videoUpload') {
      return {
        min: field.minDurationSeconds,
        max: field.maxDurationSeconds,
      };
    }
  }
  return {};
}

/** Upscale 面的一排设置(一张 selectCard 的分段节)。 */
interface UpscaleSettingRow {
  title: string;
  param: VideoPanelParam;
  options: { label: string; value: string | number | boolean }[];
  defaultValue: string | number | boolean;
}

/**
 * Upscale 面上逐模型的设置卡(video-suite/data.ts 的 video-upscale 条,与
 * /suite/video-upscale 同一份数据):每张带分段浮层的 selectCard 出一排,选项与
 * 面板上摆的每个选项都是端点真吃的参数,不在这里另写一份档位。
 */
function upscaleSettingRows(modelSlug: string): UpscaleSettingRow[] {
  const tool = videoToolBySlug('video-upscale');
  const fields = tool?.fieldsByModel?.[modelSlug] ?? tool?.fields ?? [];
  const rows: UpscaleSettingRow[] = [];
  for (const field of fields) {
    if (field.kind !== 'selectCard' || !field.panel) continue;
    for (const section of field.panel.sections) {
      if (section.kind !== 'segmented' || section.options.length === 0) {
        continue;
      }
      rows.push({
        title: field.title,
        param: section.param,
        options: section.options.map(({ label, value }) => ({ label, value })),
        defaultValue: section.defaultValue ?? section.options[0].value,
      });
    }
  }
  return rows;
}

const formatSeconds = (seconds: number) => `${Number(seconds.toFixed(1))}s`;

const fieldTitle = 'text-[11px] font-bold text-[#8a9095]';
const selectCls =
  'mt-1.5 h-9 w-full cursor-pointer rounded-[8px] border border-white/10 bg-[#090a0a] px-2.5 text-[13px] text-white outline-none focus:border-[#fb23c2]/60';
const segBtn = (active: boolean) =>
  active
    ? 'h-8 flex-1 cursor-pointer rounded-[7px] bg-[#fb23c2] text-[12px] font-bold text-white'
    : 'h-8 flex-1 cursor-pointer rounded-[7px] bg-white/[0.05] text-[12px] font-medium text-[#c8cbd0] hover:text-white';

export function DirectorActionPanel({
  action,
  shot,
  shotLabel,
  sceneDescription,
  catalog,
  aspectRatioLock = null,
  onSubmit,
  onClose,
  translate,
  compact = false,
}: {
  action: DirectorActionKey;
  shot: DirectorShot;
  shotLabel: string;
  sceneDescription: string;
  catalog: DirectorGenerationCatalog;
  aspectRatioLock?: string | null;
  onSubmit: (req: DirectorSubmitRequest) => Promise<DirectorSubmitResult>;
  onClose: () => void;
  translate?: (key: string, values?: Record<string, string | number>) => string;
  compact?: boolean;
}) {
  const t = (
    key: string,
    fallback: string,
    values?: Record<string, string | number>
  ) => translate?.(key, values) ?? fallback;
  const title = t(action, ACTION_TITLES[action]);
  const activeVersion = shot.versions.find(
    (v) => v.id === shot.activeVersionId
  );
  const activeVideoUrl =
    activeVersion?.type === 'video' ? activeVersion.resourceUrl : null;
  const activeImageUrl =
    activeVersion?.type === 'image' ? activeVersion.resourceUrl : null;

  /* ---------------- Recreate 表单态 ---------------- */
  const [useStartFrame, setUseStartFrame] = useState(true);
  const recreateMode: 'i2v' | 't2v' =
    activeImageUrl && useStartFrame ? 'i2v' : 't2v';
  const basePool = recreateMode === 'i2v' ? catalog.i2v : catalog.t2v;
  const pool =
    aspectRatioLock && recreateMode === 't2v'
      ? basePool.filter((entry) =>
          entry.t2vAspectRatios.includes(aspectRatioLock)
        )
      : basePool;
  const [modelSlug, setModelSlug] = useState<string | null>(null);
  const model = useMemo(() => {
    const bySlug = pool.find((m) => m.slug === modelSlug);
    if (bySlug) return bySlug;
    // 默认 minimax-h3(LQW-302,owner 2026-10-22:阿里系下架,原默认 wan-3.0)。
    return pool.find((m) => m.slug === 'minimax-h3') ?? pool[0] ?? null;
  }, [pool, modelSlug]);
  const [prompt, setPrompt] = useState(
    action === 'recreate' ? sceneDescription : ''
  );
  const [duration, setDuration] = useState<number | null>(null);
  const [resolution, setResolution] = useState<string | null>(null);
  const [aspectRatio, setAspectRatio] = useState<string | null>(null);
  /*
   * 时长必须收口到当前模型档位(对抗审查实锤):各模型 durations 档位差异
   * 极大(grok 1-15、veo [8,4,6]),换模型后残留的手选值不在新档位里时,
   * 服务端 cappedParams 会静默替换成首档、内核按替换后的秒数实扣 ——
   * 不收口则价签低于实扣(头注纪律红线),且受控 select 显示空白。
   */
  const chosenDuration =
    duration != null && model?.durations.includes(duration)
      ? duration
      : (model?.durations[0] ?? 5);
  const chosenResolution =
    resolution && model?.resolutions.includes(resolution as never)
      ? resolution
      : ((model
          ? defaultResolutionOf(model.resolutions, model.resolutionDefault)
          : undefined) ?? null);
  const chosenAspect =
    aspectRatioLock ??
    (aspectRatio && model?.t2vAspectRatios.includes(aspectRatio)
      ? aspectRatio
      : (model?.t2vAspectRatios[0] ?? null));

  /* ---------------- Extend / Upscale 表单态 ---------------- */
  const [extendDuration, setExtendDuration] = useState(6);
  /** Upscale 各排的手选值(键 = 落点参数名);没动过的排取字段表默认值。 */
  const [upscalePicks, setUpscalePicks] = useState<
    Record<string, string | number | boolean>
  >({});

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsVideo = action !== 'recreate';
  const toolModel =
    action === 'modify'
      ? catalog.tools.edit
      : action === 'extend'
        ? catalog.tools.extend
        : action === 'upscale'
          ? catalog.tools.upscale
          : undefined;

  /* ---------------- Modify:镜头秒数 → 计费秒数 ---------------- */
  const metaSeconds = activeVersion?.resourceMetadata?.duration;
  const knownSeconds =
    typeof metaSeconds === 'number' &&
    Number.isFinite(metaSeconds) &&
    metaSeconds > 0
      ? metaSeconds
      : null;
  const [probe, setProbe] = useState<{
    url: string;
    seconds: number | null;
  } | null>(null);
  const shouldProbe =
    (action === 'modify' || action === 'upscale') &&
    !!activeVideoUrl &&
    knownSeconds == null;
  useEffect(() => {
    if (!shouldProbe || !activeVideoUrl) return;
    let cancelled = false;
    void probeVideoSeconds(activeVideoUrl).then((seconds) => {
      if (!cancelled) setProbe({ url: activeVideoUrl, seconds });
    });
    return () => {
      cancelled = true;
    };
  }, [shouldProbe, activeVideoUrl]);
  const probing = shouldProbe && probe?.url !== activeVideoUrl;
  const shotSeconds =
    knownSeconds ?? (probe?.url === activeVideoUrl ? probe.seconds : null);
  /** 秒数未知按上限 30 计价、提交体不带 duration(内核同样按 30 收)。 */
  const modifyBilledSeconds =
    shotSeconds != null
      ? Math.min(Math.ceil(shotSeconds), MAX_BILLABLE_SECONDS)
      : MAX_BILLABLE_SECONDS;
  const modifyResolution =
    action === 'modify' ? (toolModel?.resolutions?.[0] ?? null) : null;
  const modifyRange =
    action === 'modify' && toolModel
      ? sourceDurationRange('modify-video', toolModel.slug)
      : {};
  const modifyOutOfRange =
    shotSeconds != null &&
    ((modifyRange.max != null && shotSeconds > modifyRange.max) ||
      (modifyRange.min != null && shotSeconds < modifyRange.min));

  /* ---------------- Upscale:vCube 三排 → 档位 / 影子条 / 计费秒数 ---------------- */
  const upscaleRows = useMemo(
    () =>
      action === 'upscale' && toolModel
        ? upscaleSettingRows(toolModel.slug).map((row) =>
            // Pro 影子条闸不过(目录没带 pro)就不摆 Pro 这一档 —— 摆了提交必 400。
            row.param.scope === 'tool' &&
            row.param.key === 'videoMode' &&
            !toolModel.pro
              ? {
                  ...row,
                  options: row.options.filter((o) => o.value !== 'pro'),
                }
              : row
          )
        : [],
    [action, toolModel]
  );
  const upscaleValueOf = (row: UpscaleSettingRow) => {
    const picked = upscalePicks[row.param.key];
    return picked !== undefined &&
      row.options.some((option) => option.value === picked)
      ? picked
      : compact &&
          row.param.key === 'resolution' &&
          row.options.some((o) => o.value === '1080p')
        ? '1080p'
        : row.defaultValue;
  };
  const upscaleResolutionRow = upscaleRows.find(
    (row) => row.param.scope === 'core' && row.param.key === 'resolution'
  );
  const upscaleResolution = upscaleResolutionRow
    ? String(upscaleValueOf(upscaleResolutionRow))
    : null;
  const upscaleToolParams: Record<string, string | number | boolean> = {};
  for (const row of upscaleRows) {
    if (row.param.scope === 'tool') {
      upscaleToolParams[row.param.key] = upscaleValueOf(row);
    }
  }
  /** Pro 档打影子条(与工作台 proModel 同判据:toolParams.videoMode === 'pro')。 */
  const upscaleModel =
    action === 'upscale' && toolModel
      ? upscaleToolParams.videoMode === 'pro' && toolModel.pro
        ? toolModel.pro
        : toolModel
      : null;
  /** 秒数未知按上限 60 计价、提交体不带 duration(内核同样按 60 收)。 */
  const upscaleBilledSeconds =
    shotSeconds != null
      ? Math.min(Math.ceil(shotSeconds), MAX_BILLABLE_SECONDS_UPSCALE)
      : MAX_BILLABLE_SECONDS_UPSCALE;
  const upscaleRange =
    action === 'upscale' && toolModel
      ? sourceDurationRange('video-upscale', toolModel.slug)
      : {};
  const upscaleOutOfRange =
    shotSeconds != null &&
    upscaleRange.max != null &&
    shotSeconds > upscaleRange.max;

  const price =
    action === 'recreate'
      ? model
        ? estimateCredits(
            model,
            chosenDuration,
            composeVariant(chosenResolution, model.audio === true)
          )
        : null
      : action === 'modify' && toolModel
        ? creditsForVariant(toolModel, modifyResolution) *
          (toolModel.unit === 'second' ? modifyBilledSeconds : 1)
        : action === 'upscale' && upscaleModel
          ? // 与工作台价签 / 内核实扣同一只拼键函数(分辨率 × 帧率,LQW-45)。
            creditsForVariant(
              upscaleModel,
              composeVariant(
                upscaleResolution,
                undefined,
                upscaleToolParams.frameRate
              )
            ) * (upscaleModel.unit === 'second' ? upscaleBilledSeconds : 1)
          : toolModel
            ? // Extend 按秒(0106,LQW-196):价签 = 每秒价 × Extend by 秒数,与提交体
              // duration 同一个值;按单计价时 estimateCredits 忽略秒数回全价。
              estimateCredits(
                toolModel,
                action === 'extend' ? extendDuration : undefined
              )
            : null;

  const promptMissing =
    (action === 'recreate' || action === 'modify') &&
    prompt.trim().length === 0;
  const blocked =
    busy ||
    promptMissing ||
    (needsVideo && (!activeVideoUrl || !toolModel)) ||
    (action === 'recreate' && !model) ||
    (action === 'modify' && (probing || modifyOutOfRange)) ||
    (action === 'upscale' && (probing || upscaleOutOfRange || !upscaleModel));

  const submit = async () => {
    if (blocked) return;
    setBusy(true);
    setError(null);
    let req: DirectorSubmitRequest | null = null;
    if (action === 'recreate' && model) {
      req = {
        tool: recreateMode === 'i2v' ? 'animate-video' : 'create-video',
        modelSlug: model.slug,
        modelName: model.name,
        shotId: shot.id,
        input: {
          prompt: prompt.trim(),
          duration: chosenDuration,
          ...(chosenResolution ? { resolution: chosenResolution } : {}),
          ...(recreateMode === 'i2v'
            ? { imageUrls: [activeImageUrl] }
            : chosenAspect
              ? { aspectRatio: chosenAspect }
              : {}),
          ...(model.audio ? { generateAudio: true } : {}),
        },
      };
    } else if (action === 'modify' && toolModel && activeVideoUrl) {
      req = {
        tool: 'modify-video',
        modelSlug: toolModel.slug,
        modelName: toolModel.name,
        shotId: shot.id,
        input: {
          prompt: prompt.trim(),
          videoUrl: activeVideoUrl,
          ...(modifyResolution ? { resolution: modifyResolution } : {}),
          ...(shotSeconds != null ? { duration: modifyBilledSeconds } : {}),
        },
      };
    } else if (action === 'extend' && toolModel && activeVideoUrl) {
      req = {
        tool: 'extend-video',
        modelSlug: toolModel.slug,
        modelName: toolModel.name,
        shotId: shot.id,
        input: {
          prompt: prompt.trim(),
          videoUrl: activeVideoUrl,
          duration: extendDuration,
        },
      };
    } else if (
      action === 'upscale' &&
      toolModel &&
      upscaleModel &&
      activeVideoUrl
    ) {
      req = {
        tool: 'video-upscale',
        // Pro 档打影子条的表(video-upscale:<pro slug>),服务端再按 canonical 钉 videoMode。
        modelSlug: upscaleModel.slug,
        modelName: toolModel.name,
        shotId: shot.id,
        input: {
          prompt: '',
          videoUrl: activeVideoUrl,
          ...(upscaleResolution ? { resolution: upscaleResolution } : {}),
          ...(shotSeconds != null ? { duration: upscaleBilledSeconds } : {}),
          toolParams: upscaleToolParams,
        },
      };
    }
    if (!req) {
      setBusy(false);
      return;
    }
    const result = await onSubmit(req);
    setBusy(false);
    if (result.ok) {
      onClose();
    } else {
      setError(result.message);
    }
  };

  if (compact && action === 'upscale') {
    return (
      <section
        role="dialog"
        aria-label={title}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.stopPropagation();
            onClose();
          }
        }}
        className="max-h-[calc(100dvh-120px)] overflow-y-auto rounded-[24px] border border-white/10 bg-[#202020] p-4 text-[12px] text-[#eee] shadow-xl"
      >
        <header className="mb-3 flex h-6 items-center justify-between">
          <h2 className="text-[13px] font-semibold">{title}</h2>
          <button
            type="button"
            autoFocus
            aria-label={t('cancel', 'Cancel')}
            onClick={onClose}
            className="rounded-full p-1 text-white/50 hover:bg-white/5 hover:text-white"
          >
            <X size={16} />
          </button>
        </header>
        {!activeVideoUrl || !toolModel ? (
          <p className="py-3 text-white/50">
            {!activeVideoUrl
              ? t(
                  'needsVideo',
                  'This action needs a video version — generate or upload one first.'
                )
              : t('unavailable', 'This tool is unavailable right now.')}
          </p>
        ) : (
          <div className="space-y-2">
            <div className="grid min-h-10 grid-cols-[128px_minmax(0,1fr)] items-center gap-2">
              <span className="text-white/50">
                {t('modelSelect', 'Model selection')}
              </span>
              <button
                type="button"
                disabled
                aria-label={t('modelSelect', 'Model selection')}
                className="flex h-10 items-center justify-between rounded-xl bg-white/[0.015] px-3 text-left"
              >
                {toolModel.name}
                <ChevronDown size={14} className="text-white/40" />
              </button>
            </div>
            {upscaleRows.map((row) => {
              const current = upscaleValueOf(row);
              const label = t(`setting_${row.param.key}`, row.title);
              const optionLabel = (value: {
                label: string;
                value: string | number | boolean;
              }) =>
                row.param.key === 'videoMode'
                  ? t(value.value === 'pro' ? 'pro' : 'standard', value.label)
                  : value.label;
              return (
                <div
                  key={row.param.key}
                  className="grid min-h-10 grid-cols-[128px_minmax(0,1fr)] items-center gap-2"
                >
                  <span className="text-white/50">{label}</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={label}
                        className="flex h-10 items-center justify-between rounded-xl bg-white/[0.015] px-3 text-left hover:bg-white/5"
                      >
                        {optionLabel(
                          row.options.find((o) => o.value === current) ??
                            row.options[0]
                        )}
                        <ChevronDown size={14} className="text-white/40" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="z-[90] min-w-56 rounded-xl border-white/10 bg-[#292929] p-1.5 text-[#eee]"
                    >
                      {row.options.map((option) => (
                        <DropdownMenuItem
                          key={String(option.value)}
                          onSelect={() =>
                            setUpscalePicks((prev) => ({
                              ...prev,
                              [row.param.key]: option.value,
                            }))
                          }
                          className="flex justify-between rounded-lg text-xs focus:bg-white/10 focus:text-white"
                        >
                          {optionLabel(option)}
                          {option.value === current ? (
                            <Check size={14} />
                          ) : null}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              );
            })}
          </div>
        )}
        {upscaleOutOfRange && shotSeconds != null ? (
          <p className="mt-2 text-white/50">
            {t(
              'upscaleRange',
              `This video is ${formatSeconds(shotSeconds)}; the limit is ${upscaleRange.max}s.`,
              {
                seconds: Number(shotSeconds.toFixed(1)),
                max: upscaleRange.max ?? MAX_BILLABLE_SECONDS_UPSCALE,
              }
            )}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-[#ff7a8a]">
            {error}
          </p>
        ) : null}
        <footer className="mt-3 flex justify-end">
          <div className="flex items-center gap-1 rounded-full bg-white/5 p-1 pl-3">
            <span
              aria-label={t('credits', 'Credits')}
              className="flex items-center gap-1"
            >
              <Layers size={13} />
              {price ?? '—'}
            </span>
            <button
              type="button"
              aria-label={
                busy
                  ? t('submitting', 'Submitting…')
                  : t('start', 'Start processing')
              }
              disabled={blocked}
              onClick={() => void submit()}
              className="flex size-8 items-center justify-center rounded-full bg-[#fb23c2] text-white hover:brightness-110 disabled:opacity-40"
            >
              {busy ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <ArrowUp size={18} />
              )}
            </button>
          </div>
        </footer>
      </section>
    );
  }

  return (
    <div className="rounded-[16px] border border-white/[0.08] bg-[#101112] p-4">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-bold text-white">
          {title}
          <span className="ml-2 text-[11px] font-medium text-[#8a9095]">
            {t('shot', `SHOT ${shotLabel}`, { label: shotLabel })}
          </span>
        </p>
        <button
          type="button"
          aria-label={t('close', 'Close panel')}
          onClick={onClose}
          className="flex size-7 cursor-pointer items-center justify-center rounded-full text-[#8a9095] hover:bg-white/[0.06] hover:text-white"
        >
          <X size={14} />
        </button>
      </div>

      {needsVideo && !activeVideoUrl ? (
        <p className="mt-3 text-[12px] text-[#8a9095]">
          {t(
            'needsVideo',
            'This action needs a video version — generate or upload one first.'
          )}
        </p>
      ) : needsVideo && !toolModel ? (
        <p className="mt-3 text-[12px] text-[#8a9095]">
          {t('unavailable', 'This tool is unavailable right now.')}
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          {action === 'recreate' && activeImageUrl ? (
            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[#c8cbd0]">
              <input
                type="checkbox"
                checked={useStartFrame}
                onChange={(e) => setUseStartFrame(e.target.checked)}
                className="size-3.5 accent-[#fb23c2]"
              />
              {t('startFrame', 'Use current image as start frame')}
            </label>
          ) : null}

          {action !== 'upscale' ? (
            <div>
              <p className={fieldTitle}>
                {action === 'recreate'
                  ? t('describe', 'Describe the shot')
                  : action === 'modify'
                    ? t(
                        'describeEdit',
                        'Describe how you want to edit the video'
                      )
                    : t(
                        'describeContinue',
                        'Describe how the video should continue (optional)'
                      )}
              </p>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={4}
                placeholder={
                  action === 'extend'
                    ? t('continuePlaceholder', 'Continue the video naturally.')
                    : t('shotPlaceholder', 'A cinematic shot of…')
                }
                className="mt-1.5 w-full resize-none rounded-[10px] border border-white/10 bg-[#090a0a] px-3 py-2.5 text-[13px] leading-relaxed text-white outline-none placeholder:text-[#4a4e53] focus:border-[#fb23c2]/60"
              />
            </div>
          ) : null}

          {action === 'recreate' && model ? (
            <>
              <div>
                <p className={fieldTitle}>{t('model', 'Model')}</p>
                <select
                  value={model.slug}
                  aria-label={t('model', 'Model')}
                  onChange={(e) => setModelSlug(e.target.value)}
                  className={selectCls}
                >
                  {pool.map((m) => (
                    <option key={m.slug} value={m.slug}>
                      {m.name}
                      {m.unit === 'second'
                        ? ` — ✦${creditsForVariant(m, composeVariant(defaultResolutionOf(m.resolutions, m.resolutionDefault) ?? null, m.audio === true))}/s`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <div className="flex-1">
                  <p className={fieldTitle}>{t('duration', 'Duration')}</p>
                  <select
                    value={chosenDuration}
                    aria-label={t('duration', 'Duration')}
                    onChange={(e) => setDuration(Number(e.target.value))}
                    className={selectCls}
                  >
                    {[...model.durations]
                      .sort((a, b) => a - b)
                      .map((d) => (
                        <option key={d} value={d}>
                          {d}s
                        </option>
                      ))}
                  </select>
                </div>
                {model.resolutions.length > 0 ? (
                  <div className="flex-1">
                    <p className={fieldTitle}>
                      {t('resolution', 'Resolution')}
                    </p>
                    <select
                      value={chosenResolution ?? ''}
                      aria-label={t('resolution', 'Resolution')}
                      onChange={(e) => setResolution(e.target.value)}
                      className={selectCls}
                    >
                      {model.resolutions.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                {recreateMode === 't2v' && model.t2vAspectRatios.length > 0 ? (
                  <div className="flex-1">
                    <p className={fieldTitle}>{t('aspect', 'Aspect')}</p>
                    <select
                      value={chosenAspect ?? ''}
                      aria-label={t('aspect', 'Aspect')}
                      disabled={Boolean(aspectRatioLock)}
                      onChange={(e) => setAspectRatio(e.target.value)}
                      className={selectCls}
                    >
                      {model.t2vAspectRatios.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}

          {action === 'extend' ? (
            <div>
              <p className={fieldTitle}>
                {t('extendBy', `Extend by — ${extendDuration}s`, {
                  seconds: extendDuration,
                })}
              </p>
              <input
                type="range"
                min={2}
                max={10}
                step={1}
                value={extendDuration}
                onChange={(e) => setExtendDuration(Number(e.target.value))}
                className="mt-2 w-full accent-[#fb23c2]"
              />
            </div>
          ) : null}

          {action === 'upscale' ? (
            <>
              <div>
                <p className={fieldTitle}>{t('model', 'Model')}</p>
                <p className="mt-1 text-sm text-white">{toolModel?.name}</p>
              </div>
              {upscaleRows.map((row) => {
                const current = upscaleValueOf(row);
                return (
                  <div key={row.param.key}>
                    <p className={fieldTitle}>
                      {t(`setting_${row.param.key}`, row.title)}
                    </p>
                    <div className="mt-1.5 flex gap-1.5">
                      {row.options.map((option) => (
                        <button
                          key={String(option.value)}
                          type="button"
                          aria-pressed={current === option.value}
                          onClick={() =>
                            setUpscalePicks((prev) => ({
                              ...prev,
                              [row.param.key]: option.value,
                            }))
                          }
                          className={segBtn(current === option.value)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {upscaleOutOfRange && shotSeconds != null ? (
                <p className="text-[12px] text-[#8a9095]">
                  {`This shot is ${formatSeconds(shotSeconds)} — ${toolModel?.name ?? 'This model'} upscales clips up to ${upscaleRange.max}s.`}
                </p>
              ) : null}
            </>
          ) : null}

          {action === 'modify' && modifyOutOfRange && shotSeconds != null ? (
            <p className="text-[12px] text-[#8a9095]">
              {`This shot is ${formatSeconds(shotSeconds)} — ${toolModel?.name ?? 'This model'} edits ${modifyRange.min ?? 1}s–${modifyRange.max ?? MAX_BILLABLE_SECONDS}s clips.`}
            </p>
          ) : null}

          {error ? <p className="text-[12px] text-[#ff7a8a]">{error}</p> : null}

          <button
            type="button"
            disabled={blocked}
            onClick={() => void submit()}
            className="flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-[#fb23c2] text-[13px] font-bold text-white hover:opacity-90 disabled:cursor-default disabled:opacity-40"
          >
            {busy
              ? t('submitting', 'Submitting…')
              : `✦ ${price ?? '—'} · ${title}`}
          </button>
        </div>
      )}
    </div>
  );
}
