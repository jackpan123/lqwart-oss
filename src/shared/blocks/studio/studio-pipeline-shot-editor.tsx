'use client';

/**
 * 重新生成 | 更多⌄」,下方浮出提示词面板:「提示词 / Agent 对话」两个页签、
 * 参考图行(图片1…)、提示词正文,底栏「模型⌄(名称 + 一句卖点)| 画幅 · 时长 ·
 *
 * 提交走与右栏 Recreate 面板**同一个**请求形状(有首帧 → animate-video 以首帧
 * 出视频,否则 create-video),经 `generation.submit` 落内核受理 —— 价签按同一
 * 只 creditsForVariant 计算,不另写一份价目。
 *
 * 多图参考分镜段(LQW-327 单段重拍):提示词默认 = 段视频提示词,参考图 = 段的
 * 场景主图 + 出场角色主图,模型只列带参考能力的;提交 create-video + imageUrls,
 * 映射头与 Agent 出段视频同一只 segmentVideoReferences,新版本落回这一段。
 */
import { useEffect, useMemo, useState } from 'react';
import { PROMPT_ASSISTANCE_AVAILABLE } from '@/platform/registry/provider-policy';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Download,
  Images,
  Languages,
  Lightbulb,
  Link2,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
  RefreshCw,
  Save,
  ScanSearch,
  Scissors,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { isToolAvailable } from '@/config/tools/availability';
import type { VideoReferenceSupport } from '@/config/tools/video-references';
import {
  DirectorActionPanel,
  type DirectorGenerationCatalog,
} from '@/shared/blocks/director/director-action-panel';
import { DirectorTemplateDialog } from '@/shared/blocks/director/director-composer-toolbar';
import { useDirectorStudioT } from '@/shared/blocks/director/director-studio-i18n';
import {
  ImportMediaDialog,
  type ImportMediaItem,
} from '@/shared/blocks/director/import-media-dialog';
import { probeMediaMetadataFromUrl } from '@/shared/blocks/director/use-director-board';
import type {
  DirectorSubmitRequest,
  DirectorSubmitResult,
} from '@/shared/blocks/director/use-director-generation';
import type { DirectorTimelineApi } from '@/shared/blocks/director/use-director-timeline';
import type { AnimateVideoModel } from '@/shared/blocks/image-suite/video-decor';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import type { DirectorShot } from '@/shared/contracts/director';
import { DIRECTOR_COLOR_LABELS } from '@/shared/contracts/director-color-label';
import { DIRECTOR_MODEL_POLICY } from '@/shared/contracts/director-model-policy';
import {
  segmentVideoReferences,
  type DirectorPlannedSegment,
  type DirectorScenePlan,
  type DirectorStoryboardPlan,
} from '@/shared/contracts/director-scene-plan';
import { segmentContinuityContext } from '@/shared/lib/director-continuity';
import {
  composeVariant,
  creditsForVariant,
} from '@/shared/models/price-variant';
import { defaultResolutionOf } from '@/shared/models/video-resolution';

import { ContinuityPanel } from './studio-continuity-panel';
import { PipelineShotFrame } from './studio-pipeline-frame';
import { PipelineShotMediaEdit } from './studio-pipeline-split';
import {
  PipelineShotTrim,
  type PipelineTrimPreview,
} from './studio-pipeline-trim';
import { StudioPromptEditor } from './studio-prompt-editor';
import { shortcutAction, type CanvasShortcuts } from './studio-shortcuts';

/** 与右栏 Recreate 同一口径:按秒计费缺时长按 30 秒(fail-closed)。 */
export function estimateShotCredits(
  model: Pick<AnimateVideoModel, 'credits' | 'unit'> & {
    creditsByVariant?: Record<string, number>;
  },
  duration: number,
  variant: string | null
): number {
  const perUnit = creditsForVariant(model, variant);
  if (model.unit !== 'second') return perUnit;
  const seconds =
    Number.isFinite(duration) && duration >= 1
      ? Math.min(Math.round(duration), 30)
      : 30;
  return perUnit * seconds;
}

/** 目录运行时带 referenceVideo(video-catalog.ts),面板类型没声明它。 */
type ReferenceCapableModel = AnimateVideoModel & {
  referenceVideo?: VideoReferenceSupport;
};

/** 段时长收口到模型可选档:取最接近的一档(等距取较短,不多收钱)。 */
export function nearestDuration(
  durations: readonly number[],
  target: number
): number | null {
  let best: number | null = null;
  for (const value of durations) {
    if (
      best === null ||
      Math.abs(value - target) < Math.abs(best - target) ||
      (Math.abs(value - target) === Math.abs(best - target) && value < best)
    )
      best = value;
  }
  return best;
}

const pillButton =
  'flex h-9 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-3 text-[13px] text-[#edeef0] hover:bg-white/10';
const toolbarButton =
  'flex h-9 shrink-0 whitespace-nowrap items-center gap-2 rounded-full px-2.5 text-[13px] [font-family:PingFang_SC,sans-serif] [line-height:normal] tracking-[0.02em] text-white hover:bg-white/10 [&>svg:first-child]:size-[22px] [&>svg:first-child]:p-0.5';
const ToolbarDivider = () => (
  <span aria-hidden="true" className="h-6 w-px shrink-0 bg-white/[0.12]" />
);
const smallSelect =
  'h-8 cursor-pointer rounded-full bg-white/[0.06] px-2.5 text-[12px] text-[#edeef0] outline-none';

export function PipelineShotEditor({
  shot,
  storyId,
  sceneId,
  scenePlan,
  onReload,
  label,
  sceneDescription,
  segment,
  storyboardPlan,
  catalog,
  aspectRatioLock,
  generating,
  onSubmit,
  onAskAgent,
  onOpenTimeline,
  onTool,
  onOpenShotView,
  onClose,
  anchor,
  protectedTerms = [],
  timeline,
  onTrimPreview,
  shortcuts,
}: {
  shot: DirectorShot;
  shortcuts?: CanvasShortcuts;
  storyId?: string;
  sceneId?: string;
  scenePlan?: DirectorScenePlan | null;
  onReload?: () => void;
  label: string;
  sceneDescription: string;
  /** 多图参考分镜段:有它就按段重拍(参考图出片),否则按逐镜旧逻辑。 */
  segment?: DirectorPlannedSegment;
  /** 分镜方案:段重拍默认沿用方案选定的模型与清晰度,与其余段同档同价。 */
  storyboardPlan?: DirectorStoryboardPlan | null;
  catalog: DirectorGenerationCatalog;
  aspectRatioLock: string | null;
  /** 这一镜有本页提交的作业在跑(卡片显示「生成中」)。 */
  generating: boolean;
  onSubmit: (req: DirectorSubmitRequest) => Promise<DirectorSubmitResult>;
  /** 「Agent 对话」页签:带上这一镜的引用发给群聊。 */
  onAskAgent: (text: string) => void;
  onOpenTimeline: () => void;
  onTool?: (action: 'modify' | 'extend' | 'upscale' | 'grab') => void;
  onOpenShotView: () => void;
  onClose: () => void;
  anchor?: {
    left: number;
    top: number;
    toolbarLeft?: number;
    toolbarTop?: number;
    availableWidth?: number;
    trimTop?: number;
    trimLeft?: number;
  };
  protectedTerms?: string[];
  timeline?: DirectorTimelineApi;
  onTrimPreview?: (range: PipelineTrimPreview | null) => void;
}) {
  const t = useDirectorStudioT();
  const [trimOpen, setTrimOpen] = useState<
    false | 'trim' | 'split' | 'audio' | 'frame'
  >(false);
  const [upscaleOpen, setUpscaleOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [labelSaving, setLabelSaving] = useState(false);
  async function saveLabel(colorLabel: DirectorShot['colorLabel']) {
    setLabelSaving(true);
    try {
      const res = await fetch(`/api/director/shots/${shot.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ colorLabel }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error();
      onReload?.();
      setLabelsOpen(false);
    } catch {
      toast.error(t('assetLibrary.saveError'));
    } finally {
      setLabelSaving(false);
    }
  }
  const active = shot.versions.find((v) => v.id === shot.activeVersionId);
  useEffect(() => {
    if (!shortcuts || generating || active?.type !== 'video') return;
    const key = (event: KeyboardEvent) => {
      if (
        (event.target as HTMLElement).closest(
          'input,textarea,select,[contenteditable="true"],[role="dialog"],[role="menu"]'
        )
      )
        return;
      const action = shortcutAction(event, shortcuts);
      const mode =
        action === 'videoTrim'
          ? 'trim'
          : action === 'videoSplit'
            ? 'split'
            : action === 'videoAudio'
              ? 'audio'
              : action === 'videoFrame'
                ? 'frame'
                : null;
      if (
        !mode ||
        (mode === 'trim' && !timeline) ||
        ((mode === 'split' || mode === 'audio') && !timeline?.editClips)
      )
        return;
      event.preventDefault();
      setUpscaleOpen(false);
      setExpanded(false);
      setTrimOpen(mode);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [shortcuts, generating, active?.type, timeline]);
  const frameUrl = active?.type === 'image' ? active.resourceUrl : null;
  const mode: 'ref' | 'i2v' | 't2v' = segment
    ? 'ref'
    : frameUrl
      ? 'i2v'
      : 't2v';
  const pool: ReferenceCapableModel[] = useMemo(() => {
    const base: ReferenceCapableModel[] =
      mode === 'i2v'
        ? catalog.i2v
        : mode === 'ref'
          ? (catalog.t2v as ReferenceCapableModel[]).filter(
              (entry) => entry.referenceVideo
            )
          : catalog.t2v;
    return aspectRatioLock && mode !== 'i2v'
      ? base.filter((entry) => entry.t2vAspectRatios.includes(aspectRatioLock))
      : base;
  }, [catalog, mode, aspectRatioLock]);

  const [tab, setTab] = useState<'description' | 'prompt' | 'agent'>('prompt');
  const [prompt, setPrompt] = useState(
    segment?.videoPrompt ?? sceneDescription
  );
  const [agentText, setAgentText] = useState('');
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  async function replaceMedia(items: ImportMediaItem[]) {
    const item = items[0];
    if (!item) return;
    try {
      const metadata = await probeMediaMetadataFromUrl(item.url, item.type);
      const res = await fetch(`/api/director/shots/${shot.id}/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: item.type,
          resourceUrl: item.url,
          resourceMetadata: { mediaType: item.type, ...metadata },
        }),
      });
      if (!res.ok) throw new Error(t('continuity.saveFailed'));
      onReload?.();
      setReplaceOpen(false);
    } catch (error) {
      toast.error(t('continuity.saveFailed'));
      throw error;
    }
  }
  const [expanded, setExpanded] = useState(false);
  const [assisting, setAssisting] = useState(false);
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  async function savePrompt() {
    if (!scenePlan || !sceneId || !storyId || savingPrompt) return;
    setSavingPrompt(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/director/scenes/${sceneId}/continuity`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storyId,
            shotId: shot.id,
            expectedSavedAt: scenePlan.savedAt,
            continuity: scenePlan.continuity ?? {
              lockedFacts: [],
              reviewedViewUrls: [],
            },
            segmentContinuity: segment?.continuity ?? {
              opening: [],
              closing: [],
            },
            videoPrompt: prompt,
          }),
        }
      );
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error?.message ?? t('continuity.saveFailed'));
      onReload?.();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : t('continuity.saveFailed')
      );
    } finally {
      setSavingPrompt(false);
    }
  }
  const [suggestion, setSuggestion] = useState<{
    before: string;
    after: string;
  } | null>(null);
  async function assist(
    operation: 'polish' | 'translate',
    language = 'English'
  ) {
    if (!prompt.trim() || assisting) return;
    const before = prompt;
    setAssisting(true);
    setError(null);
    try {
      const response = await fetch('/api/director/prompt', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: before,
          operation,
          language,
          protectedTerms: [
            ...new Set([
              ...(segment?.referenceImages?.map((image) => image.name) ?? []),
              ...protectedTerms,
            ]),
          ].slice(0, 50),
        }),
      });
      const body = await response.json();
      if (!body.success || typeof body.data?.text !== 'string')
        throw Error('failed');
      setSuggestion({ before, after: body.data.text });
    } catch {
      setError(t('shotEditor.assistFailed'));
    } finally {
      setAssisting(false);
    }
  }
  const [modelSlug, setModelSlug] = useState<string | null>(null);
  const [modelMenu, setModelMenu] = useState(false);
  const [moreMenu, setMoreMenu] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);
  const [resolution, setResolution] = useState<string | null>(null);
  const [aspect, setAspect] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const plan = segment ? (storyboardPlan ?? null) : null;
  const model =
    pool.find((entry) => entry.slug === modelSlug) ??
    pool.find((entry) => entry.slug === plan?.videoModelSlug) ??
    pool.find((entry) => entry.slug === DIRECTOR_MODEL_POLICY.video) ??
    pool[0] ??
    null;
  /* 带参考图时端点可能只收部分时长 / 清晰度(video-references.ts)。 */
  const durations: number[] =
    (mode === 'ref' ? model?.referenceVideo?.durations : undefined) ??
    model?.durations ??
    [];
  const resolutions: string[] =
    (mode === 'ref' ? model?.referenceVideo?.resolutions : undefined) ??
    model?.resolutions ??
    [];
  const chosenDuration =
    duration != null && durations.includes(duration)
      ? duration
      : ((segment ? nearestDuration(durations, segment.durationSec) : null) ??
        durations[0] ??
        5);
  const chosenResolution =
    resolution && resolutions.includes(resolution)
      ? resolution
      : plan &&
          model?.slug === plan.videoModelSlug &&
          resolutions.includes(plan.resolution)
        ? plan.resolution
        : ((model
            ? defaultResolutionOf(resolutions, model.resolutionDefault)
            : undefined) ?? null);
  const references =
    segment && model?.referenceVideo
      ? segmentVideoReferences(
          segment.referenceImages ?? [],
          model.referenceVideo.maxImages,
          scenePlan?.continuity?.reviewedViewUrls
        )
      : null;
  const referenceCards =
    references?.ok && segment
      ? references.urls.map((url) => ({
          url,
          name:
            segment.referenceImages?.find((image) => image.url === url)?.name ??
            '',
        }))
      : [];
  const continuityCheck = scenePlan
    ? segmentContinuityContext(scenePlan, shot.id)
    : null;
  const blocked =
    (references !== null && !references.ok) ||
    Boolean(continuityCheck?.errors.length);
  const aspectOptions = model?.t2vAspectRatios ?? [];
  const chosenAspect =
    aspectRatioLock ??
    (aspect && aspectOptions.includes(aspect)
      ? aspect
      : (aspectOptions[0] ?? null));
  const price = model
    ? estimateShotCredits(
        model,
        chosenDuration,
        composeVariant(chosenResolution, model.audio === true)
      )
    : null;

  const regenerate = async () => {
    if (!model || busy || !prompt.trim() || blocked) return;
    setBusy(true);
    setError(null);
    const result = await onSubmit({
      tool: mode === 'i2v' ? 'animate-video' : 'create-video',
      modelSlug: model.slug,
      modelName: model.name,
      shotId: shot.id,
      input: {
        prompt: references?.ok
          ? `${references.header}\n${prompt.trim()}`
          : prompt.trim(),
        duration: chosenDuration,
        ...(chosenResolution ? { resolution: chosenResolution } : {}),
        ...(references?.ok ? { imageUrls: references.urls } : {}),
        ...(mode === 'i2v'
          ? { imageUrls: [frameUrl] }
          : chosenAspect
            ? { aspectRatio: chosenAspect }
            : {}),
        ...(model.audio ? { generateAudio: true } : {}),
      },
    });
    setBusy(false);
    if (!result.ok) setError(result.message);
  };

  return (
    <div
      className={`pointer-events-auto absolute z-20 flex ${expanded ? 'w-[min(1000px,calc(100%-32px))]' : 'w-[min(680px,calc(100%-32px))]'} ${anchor && !expanded ? '' : 'bottom-4 left-1/2 -translate-x-1/2'} max-h-[calc(100%-100px)] flex-col gap-2`}
      style={
        anchor && !expanded
          ? {
              left: trimOpen ? (anchor.trimLeft ?? anchor.left) : anchor.left,
              top: trimOpen ? (anchor.trimTop ?? anchor.top) : anchor.top,
              maxHeight: `calc(100% - ${anchor.top + 16}px)`,
            }
          : undefined
      }
    >
      <div
        role="toolbar"
        aria-label={t('advancedVideo.title')}
        style={
          anchor && !expanded && anchor.toolbarTop != null
            ? {
                position: 'absolute',
                top:
                  anchor.toolbarTop -
                  (trimOpen ? (anchor.trimTop ?? anchor.top) : anchor.top),
                left:
                  (anchor.toolbarLeft ?? anchor.left + 340) -
                  (trimOpen ? (anchor.trimLeft ?? anchor.left) : anchor.left),
                transform: 'translateX(-50%)',
                maxWidth: anchor.availableWidth,
              }
            : undefined
        }
        hidden={trimOpen === 'frame'}
        className={`${trimOpen === 'frame' ? 'hidden' : 'flex'} h-11 w-max max-w-[calc(100vw-80px)] shrink-0 items-center gap-1 self-center overflow-x-auto rounded-full border border-white/[0.06] bg-[#262626]/80 p-1 backdrop-blur-xl`}
      >
        <button
          type="button"
          onClick={() => setReplaceOpen(true)}
          className={toolbarButton}
        >
          <Images size={14} />
          <span className="flex items-center gap-0.5">
            {t('advancedVideo.replace')}
            <span
              aria-hidden="true"
              className="mt-px size-1 rounded-full bg-[#d2ff5e]"
            />
          </span>
        </button>
        <ToolbarDivider />
        <button
          type="button"
          onClick={onOpenTimeline}
          className={toolbarButton}
        >
          <Scissors size={14} />
          <span className="flex items-center gap-0.5">
            {t('advancedVideo.edit')}
            <ChevronDown size={12} />
          </span>
        </button>
        <ToolbarDivider />
        {isToolAvailable('video-upscale') && catalog.tools.upscale && (
          <>
            <button
              type="button"
              disabled={
                !active ||
                active.type !== 'video' ||
                !catalog.tools.upscale ||
                generating
              }
              onClick={() => {
                setTrimOpen(false);
                setUpscaleOpen((open) => !open);
              }}
              className={`${toolbarButton} disabled:opacity-40`}
            >
              <Maximize2 size={14} />
              {t('advancedVideo.upscale')}
            </button>
            <ToolbarDivider />
          </>
        )}
        <button
          type="button"
          disabled={!active?.resourceUrl}
          onClick={() => {
            setTrimOpen(false);
            setUpscaleOpen(false);
            setTab('agent');
            setAgentText(
              t('advancedVideo.reverseRequest', {
                url: active?.resourceUrl || '',
              })
            );
          }}
          className={toolbarButton}
        >
          <ScanSearch size={14} />
          {t('advancedVideo.reverse')}
        </button>
        <ToolbarDivider />
        <button
          type="button"
          onClick={() => {
            setTrimOpen(false);
            setUpscaleOpen(false);
            setTab('prompt');
            setExpanded(true);
          }}
          className={toolbarButton}
        >
          <RefreshCw size={14} />
          <span className="flex items-center gap-0.5">
            {t('advancedVideo.retake')}
            <ChevronDown size={12} />
          </span>
        </button>
        <ToolbarDivider />
        <button
          type="button"
          disabled={!active?.resourceUrl}
          onClick={() => {
            setTrimOpen(false);
            setUpscaleOpen(false);
            setTab('agent');
            setAgentText(
              t('advancedVideo.extractRequest', {
                url: active?.resourceUrl || '',
              })
            );
          }}
          className={toolbarButton}
        >
          <Clapperboard size={14} />
          <span className="flex items-center gap-0.5">
            {t('advancedVideo.extract')}
            <span
              aria-hidden="true"
              className="mt-px size-1 rounded-full bg-[#d2ff5e]"
            />
          </span>
        </button>
        <ToolbarDivider />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={toolbarButton}>
              <Scissors size={14} />
              <span className="flex items-center gap-0.5">
                {t('advancedVideo.trim')}
                <ChevronDown size={12} />
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="z-[90] w-48 rounded-2xl border-white/10 bg-[#252525] p-2 text-[#ddd]">
            <DropdownMenuItem
              disabled={active?.type !== 'video' || !timeline || generating}
              onSelect={() => {
                setUpscaleOpen(false);
                setExpanded(false);
                setTrimOpen('trim');
              }}
            >
              {t('advancedVideo.trimClip')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={
                active?.type !== 'video' || !timeline?.editClips || generating
              }
              onSelect={() => {
                setUpscaleOpen(false);
                setExpanded(false);
                setTrimOpen('split');
              }}
            >
              {t('advancedVideo.split')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={
                active?.type !== 'video' || !timeline?.editClips || generating
              }
              onSelect={() => {
                setUpscaleOpen(false);
                setExpanded(false);
                setTrimOpen('audio');
              }}
            >
              {t('advancedVideo.separateAudio')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={active?.type !== 'video' || generating}
              onSelect={() => {
                setUpscaleOpen(false);
                setExpanded(false);
                setTrimOpen('frame');
              }}
            >
              {t('advancedVideo.grab')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled title={t('advancedVideo.unavailable')}>
              {t('advancedVideo.removeCaptions')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ToolbarDivider />
        <DropdownMenu open={labelsOpen} onOpenChange={setLabelsOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t('advancedVideo.label')}
              className={`${toolbarButton} w-9 justify-center !px-0`}
            >
              <Tag
                size={14}
                style={{
                  color: shot.colorLabel
                    ? DIRECTOR_COLOR_LABELS[shot.colorLabel]
                    : undefined,
                }}
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="z-[90] w-56 rounded-xl border-white/10 bg-[#252525] p-3 text-sm text-[#ddd]">
            <div className="flex justify-between gap-2">
              {Object.entries(DIRECTOR_COLOR_LABELS).map(([key, color]) => (
                <button
                  key={key}
                  type="button"
                  role="checkbox"
                  aria-checked={shot.colorLabel === key}
                  aria-label={t(`advancedVideo.colors.${key}`)}
                  disabled={labelSaving}
                  onClick={() =>
                    void saveLabel(key as keyof typeof DIRECTOR_COLOR_LABELS)
                  }
                  style={{ background: color }}
                  className="flex size-6 items-center justify-center rounded-md"
                >
                  {shot.colorLabel === key && <Check size={18} />}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={labelSaving || !shot.colorLabel}
              onClick={() => void saveLabel(null)}
            >
              {t('advancedVideo.clearColor')}
            </button>
          </DropdownMenuContent>
        </DropdownMenu>
        {active?.resourceUrl && (
          <a
            href={active.resourceUrl}
            aria-label={t('canvas.downloadVideo')}
            download
            target="_blank"
            rel="noreferrer"
            className={`${toolbarButton} w-9 justify-center !px-0`}
          >
            <Download size={14} />
          </a>
        )}
      </div>
      {moreMenu && (
        <div className="flex flex-wrap justify-center gap-2 rounded-xl bg-[#1a1a1a] p-2">
          <button type="button" onClick={onOpenShotView} className={pillButton}>
            {t('shotEditor.openDetails')}
          </button>
          <button type="button" onClick={onOpenShotView} className={pillButton}>
            <Mic size={14} />
            {t('shotEditor.replaceVoice')}
          </button>
          {(['modify', 'extend', 'grab'] as const).map((action) => (
            <button
              key={action}
              type="button"
              disabled={
                (action !== 'grab' && !onTool) ||
                generating ||
                active?.type !== 'video' ||
                (action !== 'grab' &&
                  !catalog.tools[action === 'modify' ? 'edit' : 'extend'])
              }
              onClick={() => {
                setMoreMenu(false);
                if (action === 'grab') {
                  setUpscaleOpen(false);
                  setExpanded(false);
                  setTrimOpen('frame');
                } else onTool?.(action);
              }}
              className={`${pillButton} disabled:opacity-40`}
            >
              {t(`advancedVideo.${action}`)}
            </button>
          ))}
        </div>
      )}

      <ImportMediaDialog
        open={replaceOpen}
        shotReplacementStoryId={storyId}
        defaultMediaType={active?.type === 'image' ? 'image' : 'video'}
        videoFirst={active?.type !== 'image'}
        translate={(key, values) => t(`mediaImport.${key}`, values)}
        onClose={() => setReplaceOpen(false)}
        onSelect={replaceMedia}
      />
      <Dialog
        open={Boolean(previewUrl)}
        onOpenChange={(open) => {
          if (!open) setPreviewUrl(null);
        }}
      >
        <DialogContent className="max-w-4xl border-white/10 bg-[#111] text-white">
          <DialogTitle>{t('continuity.preview')}</DialogTitle>
          <DialogDescription>{t('shotEditor.segmentRefs')}</DialogDescription>
          {previewUrl && (
            <img
              src={previewUrl}
              alt={t('continuity.preview')}
              className="max-h-[70vh] w-full object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
      <DirectorTemplateDialog
        open={templatesOpen}
        onOpenChange={setTemplatesOpen}
        onPick={(text) => setSuggestion({ before: prompt, after: text })}
      />
      <Dialog
        open={Boolean(suggestion)}
        onOpenChange={(open) => {
          if (!open) setSuggestion(null);
        }}
      >
        <DialogContent className="max-w-3xl border-white/10 bg-[#171717] text-white">
          <DialogTitle>{t('shotEditor.reviewPrompt')}</DialogTitle>
          <DialogDescription className="text-sm text-white/50">
            {t('shotEditor.reviewPromptHint')}
          </DialogDescription>
          <textarea
            aria-label={t('shotEditor.proposedPrompt')}
            value={suggestion?.after ?? ''}
            onChange={(event) =>
              setSuggestion((value) =>
                value ? { ...value, after: event.target.value } : null
              )
            }
            rows={14}
            className="w-full resize-y rounded-lg bg-white/5 p-3 text-sm leading-6 outline-none"
          />
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setSuggestion(null)}
              className="rounded-full bg-white/10 px-4 py-2 text-sm"
            >
              {t('shotEditor.keepOriginal')}
            </button>
            <button
              type="button"
              disabled={
                !suggestion?.after.trim() || suggestion.before !== prompt
              }
              onClick={() => {
                if (suggestion) {
                  setPrompt(suggestion.after);
                  setSuggestion(null);
                }
              }}
              className="rounded-full bg-[#fb23c2] px-4 py-2 text-sm disabled:opacity-40"
            >
              {t('shotEditor.applyPrompt')}
            </button>
          </div>
        </DialogContent>
      </Dialog>
      {trimOpen === 'trim' &&
        !generating &&
        timeline &&
        active?.type === 'video' && (
          <PipelineShotTrim
            key={active.id}
            shotId={shot.id}
            url={active.resourceUrl}
            timeline={timeline}
            disabled={generating}
            onClose={() => setTrimOpen(false)}
            onPreview={onTrimPreview}
          />
        )}
      {(trimOpen === 'split' || trimOpen === 'audio') &&
        !generating &&
        timeline &&
        active?.type === 'video' && (
          <PipelineShotMediaEdit
            key={`${active.id}:${trimOpen}`}
            kind={trimOpen}
            shotId={shot.id}
            url={active.resourceUrl}
            timeline={timeline}
            disabled={generating}
            volume={
              active.resourceMetadata?.dialogueAudioTrack === 'vo' ? 0 : 1
            }
            onClose={() => setTrimOpen(false)}
            onPreview={onTrimPreview}
          />
        )}
      {trimOpen === 'frame' && !generating && active?.type === 'video' && (
        <PipelineShotFrame
          key={active.id}
          storyId={storyId}
          shotId={shot.id}
          url={active.resourceUrl}
          disabled={generating}
          onClose={() => setTrimOpen(false)}
          onPreview={onTrimPreview}
        />
      )}
      {/* 提示词面板 */}
      {upscaleOpen && !generating
        ? createPortal(
            <div className="fixed bottom-7 left-1/2 z-[70] w-[408px] max-w-[calc(100vw-32px)] -translate-x-1/2">
              <DirectorActionPanel
                key={`upscale:${shot.id}:${active?.id}`}
                compact
                action="upscale"
                shot={shot}
                shotLabel={label}
                sceneDescription={sceneDescription}
                catalog={catalog}
                aspectRatioLock={aspectRatioLock}
                onSubmit={onSubmit}
                onClose={() => setUpscaleOpen(false)}
                translate={(key, values) => t(`advancedPanel.${key}`, values)}
              />
            </div>,
            document.body
          )
        : null}
      <div
        hidden={(upscaleOpen || trimOpen) && !generating}
        className={`min-h-0 overflow-y-auto rounded-[18px] border border-white/10 bg-[#1a1a1a] p-3 ${(upscaleOpen || trimOpen) && !generating ? 'hidden' : ''}`}
      >
        <div className="flex items-center gap-4 px-1 text-[13px]">
          {(
            [
              ['description', t('shotEditor.descriptionTab')],
              ['prompt', t('shotEditor.promptTab')],
              ['agent', t('shotEditor.agentTab')],
            ] as const
          ).map(([key, title]) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
              className={
                tab === key
                  ? 'font-semibold text-[#edeef0]'
                  : 'text-[#8a9095] hover:text-[#edeef0]'
              }
            >
              {title}
            </button>
          ))}
          {tab === 'prompt' ? (
            <span className="ml-auto flex items-center gap-2">
              {references?.ok && (
                <button
                  type="button"
                  title={t('shotEditor.smartReference')}
                  aria-label={t('shotEditor.smartReference')}
                  onClick={() => {
                    const clean = prompt
                      .replace(/^(?:角色参考：|场景参考：).*$/gm, '')
                      .trim();
                    setPrompt(
                      `${references.header
                        .split('\n')
                        .filter((line) =>
                          /^(?:角色参考：|场景参考：)/.test(line)
                        )
                        .join('\n')}\n${clean}`
                    );
                  }}
                >
                  <Link2 size={15} />
                </button>
              )}
              {scenePlan && (
                <button
                  type="button"
                  aria-label={t('continuity.savePrompt')}
                  title={t('continuity.savePrompt')}
                  disabled={savingPrompt || !prompt.trim()}
                  onClick={() => void savePrompt()}
                >
                  <Save size={15} />
                </button>
              )}
              <button
                type="button"
                title={t('composer.template')}
                aria-label={t('composer.template')}
                onClick={() => setTemplatesOpen(true)}
              >
                <Lightbulb size={15} />
              </button>
              {PROMPT_ASSISTANCE_AVAILABLE && (
                <>
                  <button
                    type="button"
                    title={t('shotEditor.assistant')}
                    aria-label={t('shotEditor.assistant')}
                    disabled={assisting || !prompt.trim()}
                    onClick={() => void assist('polish')}
                  >
                    {assisting ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Sparkles size={15} />
                    )}
                  </button>
                  <label
                    className="relative flex items-center"
                    title={t('shotEditor.translate')}
                  >
                    <Languages size={15} />
                    <select
                      aria-label={t('shotEditor.translate')}
                      disabled={assisting || !prompt.trim()}
                      value=""
                      className="absolute inset-0 w-5 cursor-pointer opacity-0"
                      onChange={(event) =>
                        void assist('translate', event.target.value)
                      }
                    >
                      <option value="" disabled>
                        {t('shotEditor.translate')}
                      </option>
                      {[
                        ['Chinese', '中文'],
                        ['English', 'English'],
                        ['Japanese', '日本語'],
                        ['Korean', '한국어'],
                        ['Spanish', 'Español'],
                        ['French', 'Français'],
                        ['German', 'Deutsch'],
                      ].map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <button
                type="button"
                aria-label={t(
                  expanded ? 'shotEditor.collapse' : 'shotEditor.expand'
                )}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
            </span>
          ) : null}
          <button
            type="button"
            aria-label={t('shotEditor.more')}
            onClick={() => setMoreMenu(!moreMenu)}
            className="flex size-6 shrink-0 items-center justify-center rounded text-white/65 hover:bg-white/10 hover:text-white"
          >
            <ChevronDown size={14} />
          </button>
          <button
            type="button"
            aria-label={t('shotEditor.close')}
            onClick={onClose}
            className="flex size-6 shrink-0 items-center justify-center rounded text-white/65 hover:bg-white/10 hover:text-white"
          >
            <X size={14} />
          </button>
          {generating ? (
            <span className="ml-auto flex items-center gap-1.5 text-[12px] text-[#8a9095]">
              <Loader2 size={12} className="animate-spin" />
              {t('canvas.generating')}
            </span>
          ) : null}
        </div>

        {tab === 'description' ? (
          <div className="nowheel max-h-[60vh] overflow-y-auto">
            <p className="nowheel mt-3 max-h-72 overflow-y-auto text-sm leading-6 whitespace-pre-wrap text-white/65">
              {sceneDescription}
            </p>
            {scenePlan && sceneId && storyId && (
              <ContinuityPanel
                key={`${shot.id}:${scenePlan.savedAt}`}
                storyId={storyId}
                sceneId={sceneId}
                shotId={shot.id}
                plan={scenePlan}
                onSaved={() => onReload?.()}
              />
            )}
          </div>
        ) : tab === 'prompt' ? (
          <>
            {frameUrl ? (
              <div className="mt-3 flex items-center gap-2 px-1">
                <span className="relative">
                  <img
                    src={frameUrl}
                    alt={t('shotEditor.frameRef')}
                    draggable={false}
                    className="size-12 rounded-[8px] object-cover"
                  />
                  <span className="absolute top-0.5 left-1 text-[10px] text-white drop-shadow">
                    1
                  </span>
                </span>
                <span className="text-[12px] text-[#8a9095]">
                  {t('shotEditor.frameRef')}
                </span>
              </div>
            ) : null}
            {referenceCards.length ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 px-1">
                {referenceCards.map((image, index) => (
                  <button
                    type="button"
                    key={image.url}
                    className="relative"
                    aria-label={`${t('continuity.preview')} ${image.name}`}
                    onClick={() => setPreviewUrl(image.url)}
                  >
                    <img
                      src={image.url}
                      alt={image.name}
                      title={image.name}
                      draggable={false}
                      className="size-12 rounded-[8px] object-cover"
                    />
                    <span className="absolute top-0.5 left-1 text-[10px] text-white drop-shadow">
                      {index + 1}
                    </span>
                  </button>
                ))}
                <span className="text-[12px] text-[#8a9095]">
                  {t('shotEditor.segmentRefs')}
                </span>
              </div>
            ) : null}
            {continuityCheck && (
              <button
                type="button"
                onClick={() => setTab('description')}
                className="mt-2 text-xs text-white/50"
              >
                {t('continuity.title')} ·{' '}
                {continuityCheck.errors.length
                  ? t('continuity.conflicts')
                  : t('continuity.notVisual')}
              </button>
            )}
            <StudioPromptEditor
              value={prompt}
              onChange={setPrompt}
              references={referenceCards}
              label={t('shotEditor.promptLabel')}
              expanded={expanded}
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="relative">
                <button
                  type="button"
                  aria-expanded={modelMenu}
                  onClick={() => setModelMenu(!modelMenu)}
                  className="flex h-8 items-center gap-1.5 rounded-full bg-white/[0.06] px-3 text-[12px] text-[#edeef0]"
                >
                  {model?.name ?? t('shotEditor.noModel')}
                  {modelMenu ? (
                    <ChevronUp size={13} />
                  ) : (
                    <ChevronDown size={13} />
                  )}
                </button>
                {modelMenu ? (
                  <span className="nowheel absolute bottom-10 left-0 z-10 flex max-h-[320px] w-[320px] flex-col overflow-y-auto rounded-[14px] border border-white/10 bg-[#1a1a1a] p-2">
                    <span className="px-2 pb-1 text-[14px] font-semibold text-[#edeef0]">
                      {t('shotEditor.models')}
                    </span>
                    {pool.map((entry) => (
                      <button
                        key={entry.slug}
                        type="button"
                        onClick={() => {
                          setModelSlug(entry.slug);
                          setModelMenu(false);
                        }}
                        className={`flex items-center gap-2 rounded-[10px] px-2 py-2 text-left hover:bg-white/10 ${
                          entry.slug === model?.slug ? 'bg-white/[0.06]' : ''
                        }`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] text-[#edeef0]">
                            {entry.name}
                          </span>
                          {entry.tagline ? (
                            <span className="block truncate text-[11px] text-[#8a9095]">
                              {entry.tagline}
                            </span>
                          ) : null}
                        </span>
                        {entry.slug === model?.slug ? (
                          <Check
                            size={14}
                            className="shrink-0 text-[#edeef0]"
                          />
                        ) : null}
                      </button>
                    ))}
                  </span>
                ) : null}
              </span>
              <span className="ml-auto flex items-center gap-1.5">
                {mode !== 'i2v' &&
                !aspectRatioLock &&
                aspectOptions.length > 1 ? (
                  <select
                    aria-label={t('shotEditor.aspect')}
                    value={chosenAspect ?? ''}
                    onChange={(event) => setAspect(event.target.value)}
                    className={smallSelect}
                  >
                    {aspectOptions.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                ) : chosenAspect ? (
                  <span className="text-[12px] text-[#b0b4ba]">
                    {chosenAspect}
                  </span>
                ) : null}
                <select
                  aria-label={t('shotEditor.duration')}
                  value={chosenDuration}
                  onChange={(event) => setDuration(Number(event.target.value))}
                  className={smallSelect}
                >
                  {durations.map((value) => (
                    <option key={value} value={value}>
                      {value}s
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t('shotEditor.resolution')}
                  value={chosenResolution ?? ''}
                  onChange={(event) => setResolution(event.target.value)}
                  className={smallSelect}
                >
                  {resolutions.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
                {price != null ? (
                  <span className="px-1 text-[12px] text-[#d5f9a5]">
                    ◇ {price}
                  </span>
                ) : null}
                <button
                  type="button"
                  aria-label={t('shotEditor.generate')}
                  disabled={busy || !model || !prompt.trim() || blocked}
                  onClick={() => void regenerate()}
                  className="flex size-8 items-center justify-center rounded-full bg-[#fb23c2] text-white hover:brightness-110 disabled:opacity-50"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" /> : '↑'}
                </button>
              </span>
            </div>
            {error || (references && !references.ok) ? (
              <p className="m-0 mt-2 px-1 text-[12px] text-[#ff7a8a]">
                {error ??
                  (references && !references.ok ? references.message : null)}
              </p>
            ) : null}
          </>
        ) : (
          <div className="mt-3 flex items-end gap-2">
            <textarea
              aria-label={t('shotEditor.agentPlaceholder')}
              placeholder={t('shotEditor.agentPlaceholder')}
              value={agentText}
              onChange={(event) => setAgentText(event.target.value)}
              rows={3}
              className="nowheel min-w-0 flex-1 resize-none bg-transparent px-1 text-[13px] leading-6 text-[#edeef0] outline-none placeholder:text-[#696e77]"
            />
            <button
              type="button"
              aria-label={t('shotEditor.agentSend')}
              disabled={!agentText.trim()}
              onClick={() => {
                onAskAgent(agentText.trim());
                setAgentText('');
              }}
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#fb23c2] text-white hover:brightness-110 disabled:opacity-50"
            >
              ↑
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
