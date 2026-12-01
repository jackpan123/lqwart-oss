'use client';

/**
 * Expand Image(扩图/外绘)工作台。
 *
 * ## 为什么不走 `workbench.tsx`
 *
 * 通用工作台是「声明式 field schema → 表单控件」的渲染器,而这个面的主体是
 * 一块**画布**:输出画幅由「比例档 × 扩展倍率」算出来,源图在画幅里可拖,
 * 棋盘格露出来的部分就是要补的内容 —— 这些都不是 field 能表达的东西。
 * 与 edit-image / animate-video 同样的取舍:自有面板,壳与总线全部复用。
 *
 * ## 提交
 *
 * 供应商契约里没有独立的画布/蒙版通道(`imageUrls` only),所以扩图在提交
 * **前**先把「源图落在目标画幅上、四周留空」的合成图画出来上传,再作为主图
 * 提交 —— 模型看到的就是一张四周待补的图,与 prompt 里的补全指令对得上。
 * 这条路子与 edit-image 的 Area/Annotate 合成层是同一套(见那边 handleGenerate)。
 * 合成失败(跨域取图挂了之类)不阻塞提交:退回原图 + 比例参数,至少还能出图。
 *
 * 左面板三张卡:`Choose an image to expand`(空态 280px 虚线投放区;选图后
 * 变画布 + 100–300% 滑杆)、`Aspect Ratio`(点开右区 640px 大面板)、
 * `Describe how you'd like to fill`(Optional,纯 textarea 无工具条)。
 * 底条 `− 4/8 +` + `Generate`;**没扩画幅时提交钮置灰**。无 Model 卡。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';

import { Link } from '@/core/i18n/navigation';
import { creationFormId } from '@/config/tools/form-id';
import { useAppContext } from '@/shared/contexts/app';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { JobSubmitResult } from '@/shared/contracts/jobs';
import type { GenerationJobView } from '@/shared/hooks/use-generation-job';

import {
  AspectRatioPanel,
  RatioGlyph,
  socialPresetByName,
  type RatioSelection,
} from './aspect-ratio-panel';
import { AssetLibrary } from './asset-library';
import { getTemplateFilters } from './template-filters';
import { corsSafeUrl } from './asset-url';
import { SUITE_DROPZONE_IMAGES } from './assets';
import { EXPAND_IMAGE_MODEL, IMAGE_UPLOAD_ACCEPT } from './data';
import { executionErrorCopy } from './execution-errors';
import { ExpandCanvas } from './expand-canvas';
import {
  canvasLimit,
  CENTERED,
  clampExpand,
  compositeRect,
  expandForSize,
  EXPAND_MIN,
  hasExpansion,
  outputSize,
  type Offset,
  type RatioValue,
  type Size,
} from './expand-geometry';
import { Block, CountStepper, GenerateButton, PromptField } from './fields';
import { FailedGenerationCell, LiveGenerationCell } from './generation-cell';
import { takeHandoff } from './handoff';
import { ImageHistoryDialog } from './image-history-dialog';
import { ReferencePreviewLightbox } from './reference-preview-lightbox';
import { SuiteDock } from './suite-dock';
import { SuiteShell } from './suite-shell';
import type { ImageModel } from './types';

const SubmitEnvelope = itemEnvelope(JobSubmitResult);

const COUNT_MAX = 8;
const DEFAULT_COUNT = 4;

const DROPZONE_ART = SUITE_DROPZONE_IMAGES['expand-image'];

const HINT_SEEN_KEY = 'expand-image-canvas-position-hint-seen';

/**
 * 补图指令。用户那句 `Describe how you'd like to fill` 是**可选**的,所以
 * 无论他写没写,提交体里都得有一句把「四周是空的、请续画」说清楚的话 ——
 * 否则模型收到的就只是一张带白边的图,多半原样还回来。
 */
const OUTPAINT_INSTRUCTION =
  'Outpaint this image: the subject sits inside a larger canvas and the empty margins around it must be filled in. Continue the existing scene outwards so the result is one seamless photograph — keep the original pixels untouched, match perspective, lighting, colour and grain, and never add borders, frames or letterboxing.';

interface TrackedJob {
  jobId: string;
  modelName: string;
  failure?: string;
}

/**
 * 2:1 / 2.6:1 / 3:1 这类社交版位比例在**卡上**也显示 Custom(格内第二行的
 * ratioLabel 才写 2.6:1,那是 SOCIAL_PRESETS 自己的字段)。
 */
function ratioLabel(ratio: RatioValue): string {
  if (ratio === null) return 'Original';
  const known: [number, string][] = [
    [9 / 16, '9:16'],
    [2 / 3, '2:3'],
    [3 / 4, '3:4'],
    [4 / 5, '4:5'],
    [1, '1:1'],
    [5 / 4, '5:4'],
    [4 / 3, '4:3'],
    [3 / 2, '3:2'],
    [16 / 9, '16:9'],
  ];
  const hit = known.find(([value]) => Math.abs(value - ratio) < 0.005);
  return hit ? hit[1] : 'Custom';
}

/** 提交给供应商的比例串:executor 白名单只收 `\d{1,2}:\d{1,2}`,别的一律不发。 */
function dispatchableRatio(label: string): string | undefined {
  return /^\d{1,2}:\d{1,2}$/.test(label) ? label : undefined;
}

export function ExpandImageWorkbench({ models }: { models: ImageModel[] }) {
  const appContext = useAppContext();
  const { user, setIsShowSignModal } = appContext;

  /**
   * 无 model 路由段:钉死在 EXPAND_IMAGE_MODEL(data.ts)。此前取「池首个
   * 有 i2i 能力的」—— 目录顺序一变(上新/改排序)这个面就静默换模型,生成
   * 卡上的模型名、价签、countMax 全跟着漂。钉死的模型不在池里(下架)时
   * model 为 null:Generate 置灰、显式报缺,不悄悄换一个顶上。
   */
  const model = useMemo(
    () =>
      models.find(
        (item) =>
          item.slug === EXPAND_IMAGE_MODEL &&
          item.available !== false &&
          item.i2i
      ) ?? null,
    [models]
  );

  const [source, setSource] = useState<string | null>(null);
  const [natural, setNatural] = useState<Size>({ width: 0, height: 0 });
  const [ratio, setRatio] = useState<RatioValue>(null);
  const [selection, setSelection] = useState<RatioSelection>('original');
  const [expand, setExpand] = useState(EXPAND_MIN);
  const [offset, setOffset] = useState<Offset>(CENTERED);
  const [prompt, setPrompt] = useState('');
  const [count, setCount] = useState(DEFAULT_COUNT);

  const [ratioPanelOpen, setRatioPanelOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  /** 首图「拖图调位置」气泡;localStorage 守门,每浏览器只出一次。 */
  const [showHint, setShowHint] = useState(false);
  const hintTimerRef = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [trackedJobs, setTrackedJobs] = useState<TrackedJob[]>([]);
  const [libraryRefreshToken, setLibraryRefreshToken] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  const out = useMemo(
    () => outputSize(natural, ratio, expand),
    [natural, ratio, expand]
  );
  const canExpand = hasExpansion(natural, out);

  /**
   * 社交版位与手填尺寸才在后面缀上算出来的画幅(`9:16 (1344x2389)`)——
   * 那两类的诉求本来就是「出多大的图」。文案基底一律走 ratioLabel(命中不了
   * 10 档就是 `Custom (851x315)`,社交版位也不例外);尺寸分隔符是小写 x,
   */
  const cardLabel = useMemo(() => {
    const social = selection.startsWith('social:')
      ? socialPresetByName(selection.slice('social:'.length))
      : undefined;
    const base = ratioLabel(ratio);
    const withSize = Boolean(social) || selection === 'custom';
    return withSize && canExpand
      ? `${base} (${out.width}x${out.height})`
      : base;
  }, [selection, ratio, canExpand, out.width, out.height]);

  /** `Use ⌄ → Expand image` 带过来的源图,mount 时消费一次。 */
  useEffect(() => {
    const handoff = takeHandoff('expand-image');
    if (handoff?.source) setSource(handoff.source);
    if (handoff?.prompt) setPrompt(handoff.prompt);
  }, []);

  /**
   * 首次选图弹「Drag the image to adjust the position」气泡:3 秒自动收,
   * ExpandCanvas onDragStart)也立刻收。存取包 try/catch —— 隐私模式下
   * localStorage 会抛,抛了就当出过。
   */
  const dismissHint = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    setShowHint(false);
  }, []);
  useEffect(() => {
    if (!source) return;
    try {
      if (window.localStorage.getItem(HINT_SEEN_KEY)) return;
      window.localStorage.setItem(HINT_SEEN_KEY, '1');
    } catch {
      return;
    }
    setShowHint(true);
    hintTimerRef.current = window.setTimeout(() => setShowHint(false), 3000);
    return () => {
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
        hintTimerRef.current = null;
      }
    };
  }, [source]);

  useEffect(() => {
    if (!source) {
      setNatural({ width: 0, height: 0 });
      return;
    }
    let alive = true;
    const image = new window.Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (!alive) return;
      setNatural({ width: image.naturalWidth, height: image.naturalHeight });
      setOffset(CENTERED);
    };
    image.onerror = () => {
      // 跨域量不到就退回不带 CORS 的一次:只是拿尺寸,不进画布。
      const plain = new window.Image();
      plain.onload = () => {
        if (!alive) return;
        setNatural({ width: plain.naturalWidth, height: plain.naturalHeight });
        setOffset(CENTERED);
      };
      plain.src = source;
    };
    image.src = corsSafeUrl(source);
    return () => {
      alive = false;
    };
  }, [source]);

  /** 换比例回正中 —— 原来的落位在新画幅里没有意义。 */
  const changeRatio = (next: RatioSelection, value: RatioValue) => {
    setSelection(next);
    setRatio(value);
    setOffset(CENTERED);
  };

  /** 面板里手填尺寸:反解成「比例 + 倍率」,输出仍由同一条式子算,不另存一份。 */
  const changeSize = (size: Size) => {
    if (!natural.width || !natural.height) return;
    setSelection('custom');
    setRatio(size.width / size.height);
    setExpand(expandForSize(natural, size));
    setOffset(CENTERED);
  };

  /**
   * 上限句在「源图长边×3 > 4096」时把 `4096px` 换成 3x 那半句。
   */
  const handleSizeRejected = (reason: 'max' | 'min') => {
    if (reason === 'max') {
      const limit = canvasLimit(natural);
      toast.warning(
        `Custom canvas size cannot exceed ${
          limit.width > 4096 ? "3x the original image's longest side" : '4096px'
        }.`,
        { id: 'expand-image-canvas-size-limit' }
      );
      return;
    }
    toast.warning(
      `Minimum canvas size is the original image size: ${Math.round(natural.width)}x${Math.round(natural.height)}px.`,
      { id: 'expand-image-canvas-min-size-limit' }
    );
  };

  const refreshCredits = useCallback(() => {
    (
      appContext as typeof appContext & {
        refreshCredits?: () => void | Promise<unknown>;
      }
    ).refreshCredits?.();
  }, [appContext]);

  const handleCellSettled = useCallback(
    (jobId: string, view: GenerationJobView) => {
      if (view.status === 'completed') {
        setTrackedJobs((prev) => prev.filter((item) => item.jobId !== jobId));
        setLibraryRefreshToken((token) => token + 1);
      } else if (view.status === 'failed') {
        setTrackedJobs((prev) =>
          prev.map((item) =>
            item.jobId === jobId
              ? { ...item, failure: executionErrorCopy(view.errorCode) }
              : item
          )
        );
      }
      refreshCredits();
    },
    [refreshCredits]
  );

  const generationCells = useMemo(
    () =>
      trackedJobs.map((tracked) =>
        tracked.failure ? (
          <FailedGenerationCell
            key={tracked.jobId}
            modelName={tracked.modelName}
            message={tracked.failure}
            onDismiss={() =>
              setTrackedJobs((prev) =>
                prev.filter((item) => item.jobId !== tracked.jobId)
              )
            }
          />
        ) : (
          <LiveGenerationCell
            key={tracked.jobId}
            jobId={tracked.jobId}
            modelName={tracked.modelName}
            // 典型耗时(秒),超 1.75 倍出「Taking longer」提示(LQW-173 默认值表)。
            estimatedSeconds={45}
            onSettled={handleCellSettled}
          />
        )
      ),
    [handleCellSettled, trackedJobs]
  );

  const uploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setUploading(true);
    setSubmitError(null);
    try {
      const form = new FormData();
      form.append('files', files[0]);
      form.append('history', '1');
      const res = await fetch('/api/storage/upload-image', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as { data?: { urls?: string[] } };
      const url = payload.data?.urls?.[0];
      if (url) setSource(url);
      else setSubmitError('Upload failed — please try another image.');
    } catch {
      setSubmitError('Upload failed — please try another image.');
    } finally {
      setUploading(false);
    }
  };

  const openHistory = () => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setHistoryOpen(true);
  };

  /**
   * 合成「源图落在目标画幅上」的那张图。留白用**透明**而不是纯色:纯色会被
   * 东西」。取不到位图(跨域缺 ACAO)时回 null,调用方退回原图提交。
   */
  const composeExpanded = async (): Promise<Blob | null> => {
    if (!source || !natural.width || !out.width) return null;
    try {
      const bitmap = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new window.Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = corsSafeUrl(source);
      });
      const rect = compositeRect(natural, out, offset);
      const canvas = document.createElement('canvas');
      canvas.width = rect.canvas.width;
      canvas.height = rect.canvas.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(
        bitmap,
        rect.x,
        rect.y,
        natural.width * rect.scale,
        natural.height * rect.scale
      );
      return await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((blob) => resolve(blob), 'image/png')
      );
    } catch {
      return null;
    }
  };

  const handleGenerate = async () => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    if (!model || !source || !canExpand || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    idempotencyKeyRef.current ??= crypto.randomUUID();

    let mainUrl = source;
    const composed = await composeExpanded();
    if (composed) {
      try {
        const form = new FormData();
        form.append(
          'files',
          new File([composed], 'expand-canvas.png', { type: 'image/png' })
        );
        const res = await fetch('/api/storage/upload-image', {
          method: 'POST',
          body: form,
        });
        const payload = (await res.json()) as { data?: { urls?: string[] } };
        mainUrl = payload.data?.urls?.[0] ?? source;
      } catch {
        mainUrl = source;
      }
    }

    const label = ratioLabel(ratio);
    const dispatchRatio = dispatchableRatio(label);
    const userNote = prompt.trim();
    const input = {
      tool: 'expand-image',
      prompt: userNote
        ? `${OUTPAINT_INSTRUCTION} The newly opened areas should show: ${userNote}`
        : OUTPAINT_INSTRUCTION,
      imageUrls: [mainUrl],
      imageCount: count,
      ...(dispatchRatio ? { aspectRatio: dispatchRatio } : {}),
    };

    try {
      const res = await fetch(
        `/api/forms/creations/${encodeURIComponent(
          creationFormId('expand-image', model.slug)
        )}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyKeyRef.current,
          },
          body: JSON.stringify({ input }),
        }
      );
      const payload: unknown = await res.json();
      const ok = SubmitEnvelope.safeParse(payload);
      if (ok.success) {
        idempotencyKeyRef.current = null;
        setTrackedJobs((prev) => [
          ...prev,
          { jobId: ok.data.data.jobId, modelName: model.name },
        ]);
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      if (err.success && err.data.error.code === 'unauthenticated') {
        setIsShowSignModal(true);
      }
      setSubmitError(
        err.success && err.data.error.code === 'insufficient_credits'
          ? 'Not enough credits — top up and try again.'
          : 'Submission failed — please try again later.'
      );
    } catch {
      setSubmitError('Submission failed — please try again later.');
    } finally {
      setSubmitting(false);
    }
  };

  const credits = (model?.credits ?? 0) * Math.min(count, model?.countMax ?? count);

  return (
    <SuiteShell
      domain="image"
      left={
        <>
          <input
            ref={fileRef}
            type="file"
            accept={IMAGE_UPLOAD_ACCEPT}
            className="hidden"
            onChange={(event) => {
              void uploadFiles(event.target.files);
              event.target.value = '';
            }}
          />

          <div className="flex items-center gap-2 px-4 pt-4">
            <Link
              href="/suite/image"
              aria-label="Back to Image"
              className="flex size-7 items-center justify-center rounded-[8px] text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white"
            >
              <ChevronLeft size={16} />
            </Link>
            <h1 className="text-[15px] font-semibold text-white">
              Expand Image
            </h1>
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 pt-4 pb-4">
            <Block title="Choose an image to expand">
              {source ? (
                <ExpandCanvas
                  src={source}
                  natural={natural}
                  out={out}
                  offset={offset}
                  expand={expand}
                  showHint={showHint}
                  onDragStart={dismissHint}
                  // 手填尺寸后倍率滑杆熄火(画幅由那对数字说了算);选社交
                  expandDisabled={selection === 'custom'}
                  onOffsetChange={setOffset}
                  onExpandChange={(value) => setExpand(clampExpand(value))}
                  onPreview={() => setPreviewOpen(true)}
                  // 直接开系统选文件框,**不**开 Image History —— 想换成库里
                  // 的图走「先 Remove、再从投放区的 History 进」那条路。
                  onReplace={() => fileRef.current?.click()}
                  onRemove={() => {
                    // 仍是上一次选的档(上一版误判成「回 Original」,是因为
                    setSource(null);
                    setExpand(EXPAND_MIN);
                    setOffset(CENTERED);
                  }}
                />
              ) : (
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Upload or choose an image"
                  onClick={() => !uploading && fileRef.current?.click()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      if (!uploading) fileRef.current?.click();
                    }
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragOver(false);
                    if (!uploading) void uploadFiles(event.dataTransfer.files);
                  }}
                  className={`flex h-[280px] w-full cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-[12px] border border-dashed px-2 text-center transition-colors ${
                    dragOver
                      ? 'border-white/40 bg-white/[0.06]'
                      : 'border-white/[0.08] bg-black/25 hover:bg-white/[0.03]'
                  }`}
                >
                  {/*
                    同 object-fill)——中间亮的原图、左右压暗区各一枚指向外侧
                    的箭头,「把画幅往外撑」一眼可读。素材已按展示性资源方针
                    转存自有 R2(assets.ts),不再拿九宫格方图裁三条拼。
                  */}
                  <Image
                    src={DROPZONE_ART}
                    alt=""
                    width={147}
                    height={66}
                    unoptimized
                    aria-hidden="true"
                    className="h-[66px] w-[147px] object-fill"
                  />
                  <span className="text-[13px] font-medium text-white">
                    {uploading ? 'Uploading…' : 'Upload or choose an image'}
                  </span>
                  <span className="text-[12px] font-medium text-[#696e77]">
                    Click or drag to upload / choose from{' '}
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        openHistory();
                      }}
                      className="cursor-pointer font-medium text-[#edeef0] underline underline-offset-2 transition-colors hover:text-white"
                    >
                      History
                    </button>
                  </span>
                </div>
              )}
            </Block>

            <button
              type="button"
              onClick={() => setRatioPanelOpen((value) => !value)}
              aria-expanded={ratioPanelOpen}
              data-testid="expand-aspect-card"
              /*
               * 圆角 16、内距 `4px 10px 4px 4px`(左边那 4px 是给 48px 图标
               * 留的)、边框 rgba(214,225,255,0.02)、底 rgba(214,225,255,0.04)
               * —— 它比左面板其余区块卡更「浮」一档,不是 Block 那个 #16181a。
               * 边框色带 `!`:全局 `button { @apply border-border }` 是无层规则。
               */
              className="flex h-[56px] w-full cursor-pointer items-center gap-[12px] rounded-[16px] border border-[#d6e1ff]/[0.02]! bg-[#d6e1ff]/[0.04] py-[4px] pr-[10px] pl-[4px] text-left transition-colors hover:bg-[#d6e1ff]/[0.07]"
            >
              <span className="flex size-[48px] shrink-0 items-center justify-center rounded-[12px] bg-[#d6e1ff]/[0.04] text-[#edeef0]">
                <RatioGlyph
                  ratio={selection === 'custom' ? null : ratio}
                  edge={24}
                  custom={selection === 'custom'}
                />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-[12px] leading-[16px] font-medium text-[#696e77]">
                  Aspect Ratio
                </span>
                <span className="truncate text-[14px] leading-[20px] font-medium text-[#edeef0]">
                  {cardLabel}
                </span>
              </span>
              <ChevronRight
                size={16}
                className={`ml-auto shrink-0 text-[#9ba1a6] transition-transform ${
                  ratioPanelOpen ? 'rotate-90' : ''
                }`}
              />
            </button>

            <Block title="Describe how you'd like to fill" optional>
              <PromptField
                placeholder="Describe what should show up in the expanded areas"
                value={prompt}
                onChange={setPrompt}
              />
            </Block>
          </div>

          <div className="flex items-center gap-2 px-4 pb-2">
            <CountStepper
              value={count}
              max={Math.min(COUNT_MAX, model?.countMax ?? COUNT_MAX)}
              onChange={setCount}
            />
            <GenerateButton
              credits={credits}
              busy={submitting}
              disabled={!model || !source || !canExpand}
              onClick={() => void handleGenerate()}
            />
          </div>
          {submitError && (
            <p
              role="alert"
              className="px-4 pb-2 text-center text-[12px] text-[#ff6b81]"
            >
              {submitError}
            </p>
          )}
          {!model && (
            // 钉死的执行模型不在池里(下架/迁移未跑):显式报缺,不静默
            // 换池里别的模型顶上(那会让价签与生成卡的模型名一起漂)。
            <p className="px-4 pb-2 text-center text-[12px] text-[#ff6b81]">
              执行模型暂不可用,请稍后再试
            </p>
          )}

          <SuiteDock active="image" />
        </>
      }
      right={
        <div className="relative flex min-w-0 flex-1">
          <AssetLibrary
            refreshToken={libraryRefreshToken}
            showTemplates={getTemplateFilters('image', 'expand-image').show}
            leadingCells={generationCells}
          />

          <AspectRatioPanel
            open={ratioPanelOpen}
            onClose={() => setRatioPanelOpen(false)}
            selection={selection}
            onSelect={changeRatio}
            size={out}
            onSizeChange={changeSize}
            hasImage={Boolean(source) && natural.width > 0}
            natural={natural}
            onRequireImage={() =>
              toast.warning('Please upload an image first.', {
                id: 'expand-image-upload-image-first',
              })
            }
            onSizeRejected={handleSizeRejected}
          />

          <ImageHistoryDialog
            open={historyOpen}
            onClose={() => setHistoryOpen(false)}
            onPick={(src) => setSource(src)}
            selectedUrls={[source]}
          />

          <ReferencePreviewLightbox
            refs={source ? [source] : []}
            index={previewOpen && source ? 0 : null}
            onIndexChange={(index) => setPreviewOpen(index !== null)}
          />
        </div>
      }
    />
  );
}
