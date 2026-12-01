'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import {
  ChevronDown,
  Clock,
  Crosshair,
  Download,
  Highlighter,
  MessageSquare,
  Plus,
  Save,
  Scan,
  Sparkles,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import { Link } from '@/core/i18n/navigation';
import { PreviewVideo } from '@/shared/blocks/home-landing/preview-video';
import {
  SUITE_IMAGES,
  SUITE_WORKBENCH_MEDIA,
} from '@/shared/blocks/home/assets';
import { useAppContext } from '@/shared/contexts/app';
import { creationFormId } from '@/config/tools/form-id';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { JobSubmitResult } from '@/shared/contracts/jobs';
import type { GenerationJobView } from '@/shared/hooks/use-generation-job';

import { AssetLibrary } from './asset-library';
import { AssetAnchoredPopover } from './asset-anchored-popover';
import { suiteCardThumb } from './assets';
import { ArrowLeftIcon, InfoCircleBoldIcon } from './suite-icons';
import {
  executionErrorCopy,
  GENERIC_EXECUTION_FAILURE,
} from './execution-errors';
import { downloadImageFromUrl } from './asset-download';
import { corsSafeUrl } from './asset-url';
import { LiveGenerationCell } from './generation-cell';
import { EditCanvas, type EditCanvasHandle } from './edit-canvas';
import { EditModelDialog } from './edit-model-dialog';
import { takeHandoff } from './handoff';
import { ModelBrandIcon } from './provider-icons';
import {
  DEFAULT_EDIT_MODEL,
  type EditMode,
} from './data';
import type { EditImageModel } from './types';
import { ImageHistoryDialog } from './image-history-dialog';
import { SuiteDock } from './suite-dock';
import { SuiteShell } from './suite-shell';

const SubmitEnvelope = itemEnvelope(JobSubmitResult);

/**
 * 四角取景框 / 斜置马克笔。
 */
const EDIT_MODES: { value: EditMode; label: string; icon: LucideIcon }[] = [
  { value: 'describe', label: 'Describe', icon: MessageSquare },
  { value: 'area', label: 'Area Edit', icon: Scan },
  { value: 'annotate', label: 'Annote', icon: Highlighter },
];

/**
 * 画布视图工具(竖排,贴正文区右内缘)。三组、8 键,顺序与文案 2026-08-16
 * Upload / Choose from History / Clear ｜ Download / Save ｜ Zoom Out /
 * Zoom In / Fit。壳与绘制条同款(见 edit-canvas.tsx 的复量注释)。
 */
const CANVAS_ACTION_GROUPS: { label: string; icon: LucideIcon }[][] = [
  [
    { label: 'Upload', icon: Upload },
    { label: 'Choose from History', icon: Clock },
    { label: 'Clear', icon: Trash2 },
  ],
  [
    { label: 'Download', icon: Download },
    { label: 'Save', icon: Save },
  ],
  [
    { label: 'Zoom Out', icon: ZoomOut },
    { label: 'Zoom In', icon: ZoomIn },
    { label: 'Fit', icon: Crosshair },
  ],
];

const EDIT_IMAGE_TIP = 'Edit an image with a prompt and optional reference images';

/** Annotate 模式没有 prompt 框:意图全靠图上的标注表达,提交时补这句锚定语。 */
const ANNOTATION_PROMPT = 'Apply the edits marked on the image.';

/** 受理阶段(POST /api/jobs)的拒绝码。 */
const SUBMIT_ERROR_COPY: Record<string, string> = {
  unauthenticated: 'Sign in to generate.',
  insufficient_credits: 'Not enough credits — top up and try again.',
  accepts_disabled: 'Under maintenance — please try again later.',
  rate_limited: 'Too many requests — please try again later.',
  model_unavailable: 'This model is unavailable right now — try another.',
  conflict: 'This submission conflicted with a previous one — please retry.',
};

type Phase = { kind: 'idle' } | { kind: 'running' };

/**
 * Edit Image 工作台——画布式编辑器,与其余 8 个工具面异构。
 *
 * 三处流程要点:
 * ① 编辑模式**逐模型闸**:被禁的页签整体置灰(Qwen 关 Area Edit、
 *    Wan 2.7 Image Pro 关 Annotate)。
 * ② Annotate 模式下 prompt 框与 `+ Image` 整块消失。
 * ③ 点 Generate 后**左侧面板完全不变**(源图、指令、按钮均保留、可连发),
 *    进度与结果出现在右侧资产库首格。
 */
export function EditImageWorkbench({
  models,
}: {
  /** 编辑池(i2i-only)—— 页面 RSC 从 registry 投影注入(model-catalog) */
  models: EditImageModel[];
}) {
  // props 数组建局部查表/禁用闸(替代原 data.ts 的全局函数)。
  const editModelBySlug = (slug: string) =>
    models.find((entry) => entry.slug === slug);
  const editModeDisabled = (slug: string, editMode: EditMode) =>
    editModelBySlug(slug)?.disabledModes.includes(editMode) ?? false;

  const appContext = useAppContext();
  const { user, setIsShowSignModal } = appContext;

  const [source, setSource] = useState<string | null>(null);
  const [extras, setExtras] = useState<string[]>([]);
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<EditMode>('describe');
  const [modelSlug, setModelSlug] = useState<string>(DEFAULT_EDIT_MODEL);
  const [modelPanelOpen, setModelPanelOpen] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<'source' | 'extra' | null>(
    null
  );
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [uploading, setUploading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  /**
   * 在飞 job 的模型名(占位格标注)与资产库刷新令牌 —— 与 create 工作台
   * 同一套闭环(#116):completed → 移格 + bump 令牌,新产物以完整资产卡
   * 出现在网格首位。
   */
  const [activeJobModelName, setActiveJobModelName] = useState('');
  const [libraryRefreshToken, setLibraryRefreshToken] = useState(0);
  /** 画布上的绘制对象数 —— Annotate 的 Generate 门槛(实测:无标注不可提交)。 */
  const [drawingCount, setDrawingCount] = useState(0);
  const [tipOpen, setTipOpen] = useState(false);
  const idempotencyKeyRef = useRef<string | null>(null);
  const sourceFileRef = useRef<HTMLInputElement>(null);
  const extraFileRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<EditCanvasHandle>(null);
  const tipButtonRef = useRef<HTMLButtonElement>(null);

  /**
   * job 终态由**网格首格的 LiveGenerationCell** 订阅上报(SSE,回退轮询)——
   * 与 create 工作台同一条已被生产验证的链路。此前这里自持一份
   * useGenerationJob 订阅并手搓结果格,但 onSettled 里先把 activeJobId 置
   * null,订阅随之重置,resultUrl 一帧都留不住;完成后又没有任何资产库刷新
   * 信号 —— 线上表现为「提交后首格无占位、完成后不出图、刷新页面才看到」。
   * 现在:completed → 移格 + bump refreshToken(新产物以完整资产卡出现在
   * 首位);failed → 面板红字(edit 的既有失败呈现),占位格移除。
   */
  // 一次只有一个在飞 job(running 期间 Generate 禁用),无需按 jobId 分流。
  const handleCellSettled = (_jobId: string, view: GenerationJobView) => {
    setPhase({ kind: 'idle' });
    setActiveJobId(null);
    if (view.status === 'completed') {
      setLibraryRefreshToken((token) => token + 1);
    } else if (view.status === 'failed') {
      setSubmitError(executionErrorCopy(view.errorCode));
    }
    (
      appContext as typeof appContext & {
        refreshCredits?: () => void | Promise<unknown>;
      }
    ).refreshCredits?.();
  };

  const model = editModelBySlug(modelSlug) ?? models[0];
  /** 画布动作条 8 键全部接线(此前 Download / Save / Zoom×3 是死按钮)。 */
  const canvasActionHandlers: Record<string, () => void> = {
    Upload: () => sourceFileRef.current?.click(),
    'Choose from History': () => openHistory('source'),
    Clear: () => setSource(null),
    Download: () => void handleDownload(),
    Save: () => void handleSaveToLibrary(),
    'Zoom Out': () => canvasRef.current?.zoomOut(),
    'Zoom In': () => canvasRef.current?.zoomIn(),
    Fit: () => canvasRef.current?.fitToCanvas(),
  };
  const running = phase.kind === 'running';
  /*
    2026-08-16 复测:一进这个模式、一笔没画,Generate 就是满色可点的。
  */
  const promptSatisfied = mode === 'annotate' || prompt.trim().length > 0;
  const canGenerate =
    Boolean(source) && promptSatisfied && !running && !uploading;

  /**
   * 模式页签置灰;反过来在某模式下打开模型列表,不支持该模式的模型整行
   * 消失(Area Edit 下无 Qwen,Annotate 下无 Wan 2.7)。
   */
  const availableModels = models.filter(
    (entry) => !entry.disabledModes.includes(mode)
  );

  // 切模型后当前模式若被该模型禁用,退回 Describe(Describe 恒可用)。
  useEffect(() => {
    if (editModeDisabled(modelSlug, mode)) setMode('describe');
    // editModeDisabled 闭包随 models 变——依赖以 models 表达。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelSlug, mode, models]);

  /*
   * 跨工具流转入包(资产卡 Use ⌄「Edit Image」/ 详情弹层主按钮):mount 时
   * 把带过来的那张图直接上画布。takeHandoff 消费即删,StrictMode 双跑幂等。
   */
  useEffect(() => {
    const handoff = takeHandoff('edit-image');
    if (handoff?.source) setSource(handoff.source);
  }, []);

  /** 本地文件 → R2 → 平台可达 URL(供应商要能拉取,故不能用 blob/dataURL)。 */
  const uploadFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return [];
      /*
        未登录必须在这里拦:上传接口对未登录回 200 + code:-1,前端只会看到
        「图片上传失败」这句误导文案 —— 登出用户永远进不了画布态还不知道
        为什么(2026-08-11 生产实测)。
      */
      if (!user) {
        setIsShowSignModal(true);
        return [];
      }
      setUploading(true);
      setSubmitError(null);
      try {
        const form = new FormData();
        Array.from(files).forEach((file) => form.append('files', file));
        // 工具内上传都记入上传历史(Image History 弹层 Uploads 页签的数据源)。
        form.append('history', '1');
        const res = await fetch('/api/storage/upload-image', {
          method: 'POST',
          body: form,
        });
        const payload = (await res.json()) as { data?: { urls?: string[] } };
        const urls = payload.data?.urls ?? [];
        if (urls.length === 0) setSubmitError('Upload failed — please try another image.');
        return urls;
      } catch {
        setSubmitError('Upload failed — please try another image.');
        return [];
      } finally {
        setUploading(false);
      }
    },
    [user, setIsShowSignModal]
  );

  /** History 弹层入口统一走这里:未登录先弹登录框而不是打开空弹层。 */
  const openHistory = (target: 'source' | 'extra') => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setHistoryTarget(target);
  };

  const handleDownload = async () => {
    if (!source) return;
    // corsSafeUrl:跨域 fetch 与画布同键,避开无 ACAO 的展示用边缘缓存副本。
    const ok = await downloadImageFromUrl(corsSafeUrl(source));
    if (!ok) {
      // 跨域 fetch 挂了(典型是 CORS 缺失)就退回新标签页打开,至少能右键另存。
      toast.error('Download failed — opened the image in a new tab instead.');
      window.open(source, '_blank', 'noopener');
    }
  };

  /**
   * Save to library = 把当前画布图记入上传历史(Image History → Uploads)。
   * 服务端按 md5 去重、重复保存只是把它顶回历史最前,所以不做前端防抖。
   */
  const handleSaveToLibrary = async () => {
    if (!source) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    try {
      const res = await fetch(corsSafeUrl(source));
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const ext = blob.type.includes('webp')
        ? 'webp'
        : blob.type.includes('jpeg')
          ? 'jpg'
          : 'png';
      const form = new FormData();
      form.append(
        'files',
        new File([blob], `edit-source.${ext}`, {
          type: blob.type || 'image/png',
        })
      );
      form.append('history', '1');
      const upload = await fetch('/api/storage/upload-image', {
        method: 'POST',
        body: form,
      });
      const payload = (await upload.json()) as { data?: { urls?: string[] } };
      if ((payload.data?.urls ?? []).length === 0) throw new Error('empty');
      toast.success('Saved to your library (Image History → Uploads).');
    } catch {
      toast.error('Save failed — please try again later.');
    }
  };

  const handleGenerate = async () => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    if (!canGenerate || !source) return;
    setPhase({ kind: 'running' });
    setSubmitError(null);
    idempotencyKeyRef.current ??= crypto.randomUUID();

    /**
     * Area/Annotate 有绘制时,把「源图+绘制层」的合成图作为主图提交 ——
     * provider 契约没有独立 mask 通道(imageUrls only),模型直接看用户
     * 圈画/标注过的图,与 ANNOTATION_PROMPT 的锚定语对得上。合成或上传
     * 失败时回退为原图,宁可丢标注也不阻塞提交。
     */
    let mainUrl = source;
    if (mode !== 'describe' && drawingCount > 0) {
      const blob = await canvasRef.current?.exportComposite();
      if (blob) {
        try {
          const form = new FormData();
          form.append(
            'files',
            new File([blob], 'annotated.png', { type: 'image/png' })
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
    }

    // capability 由总线按注册表 resolve('edit-image:{model}' → image.i2i),
    const input = {
      tool: 'edit-image',
      prompt: mode === 'annotate' ? ANNOTATION_PROMPT : prompt,
      editMode: mode,
      // 首个必须是待编辑主图 —— 顺序即语义(见 provider.ts imageUrls 注释)。
      imageUrls: mode === 'annotate' ? [mainUrl] : [mainUrl, ...extras],
    };

    try {
      const res = await fetch(
        `/api/forms/creations/${encodeURIComponent(creationFormId('edit-image', modelSlug))}`,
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
        // 受理成功只是拿到了 jobId;终态由网格首格 LiveGenerationCell 的
        // 订阅上报(handleCellSettled)推动。
        setActiveJobModelName(model.name);
        setActiveJobId(ok.data.data.jobId);
        return;
      }
      setPhase({ kind: 'idle' });
      const err = ErrorEnvelope.safeParse(payload);
      if (err.success && err.data.error.code === 'unauthenticated') {
        setIsShowSignModal(true);
      }
      setSubmitError(
        err.success
          ? (SUBMIT_ERROR_COPY[err.data.error.code] ?? GENERIC_EXECUTION_FAILURE)
          : GENERIC_EXECUTION_FAILURE
      );
    } catch {
      setPhase({ kind: 'idle' });
      setSubmitError(GENERIC_EXECUTION_FAILURE);
    }
  };

  return (
    <SuiteShell
      domain="image"
      left={
        <>
          <input
            ref={sourceFileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (event) => {
              const [url] = await uploadFiles(event.target.files);
              if (url) setSource(url);
              event.target.value = '';
            }}
          />
          <input
            ref={extraFileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={async (event) => {
              const urls = await uploadFiles(event.target.files);
              if (urls.length > 0) setExtras((prev) => [...prev, ...urls]);
              event.target.value = '';
            }}
          />

          {/*
            标题行与其余八面同款(2026-08-16 复量):56 高、内距 8、返回钮
            40 见方的**圆**且色 #b0b4ba、标题 16/600/24 且左距 8、末尾一颗
            32 见方的 ⓘ。此前这里是自成一套的 `px-4 pt-4` + 32 见方方钮 +
            15px 标题 + 一枚不可点的 Info 图标。
          */}
          <header className="flex h-14 shrink-0 items-center p-2">
            <Link
              href="/suite/image"
              aria-label="Back to Image"
              className="flex size-10 shrink-0 items-center justify-center rounded-full text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
            >
              <ArrowLeftIcon className="size-5" />
            </Link>
            <h1 className="ml-2 min-w-0 truncate text-[16px] leading-6 font-semibold tracking-[-0.12px] text-white">
              Edit Image
            </h1>
            <button
              ref={tipButtonRef}
              type="button"
              aria-label="Preview tutorials"
              aria-expanded={tipOpen}
              onClick={() => setTipOpen((open) => !open)}
              className={`ml-auto flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition hover:bg-[#ddeaf8]/[0.08] hover:opacity-100 ${
                tipOpen ? 'bg-[#ddeaf8]/[0.08] opacity-100' : 'opacity-[0.88]'
              }`}
            >
              <InfoCircleBoldIcon className="size-4" />
            </button>
            {tipOpen && (
              <AssetAnchoredPopover
                anchor={tipButtonRef}
                onClose={() => setTipOpen(false)}
                testId="tool-tip-popover"
                side="bottom"
                align="center"
                role="none"
                ariaLabel="Edit Image overview"
                className="z-50 w-[324px] rounded-[16px] border-0 bg-[#242729] p-3 shadow-[0_9px_32px_0_rgba(0,0,0,0.45)]"
              >
                <div className="flex w-[300px] flex-col items-start gap-2">
                  <div className="flex min-h-[60px] w-full min-w-0 items-center justify-center px-1">
                    <p className="text-[13px] leading-5 font-medium text-white">
                      {EDIT_IMAGE_TIP}
                    </p>
                  </div>
                  {suiteCardThumb('edit-image') && (
                    <div className="relative h-[169px] w-full shrink-0 overflow-hidden rounded-[6px] bg-black/50">
                      <Image
                        src={suiteCardThumb('edit-image') as string}
                        alt=""
                        fill
                        unoptimized
                        className="object-cover"
                      />
                    </div>
                  )}
                </div>
              </AssetAnchoredPopover>
            )}
          </header>

          {source ? (
            /*
              (478×638),控制台是浮在它上面的一层 —— 左右下各留 16;图片按
              实际观感。此前是 flex 两段(画布 flex-1 + 控制台在下方占位),
            */
            <div className="relative min-h-0 flex-1">
              <EditCanvas
                ref={canvasRef}
                src={source}
                mode={mode}
                onDrawingChange={setDrawingCount}
                actionRail={
                  <div
                    role="toolbar"
                    aria-label="Canvas actions"
                    className="flex flex-col gap-2"
                  >
                    {CANVAS_ACTION_GROUPS.map((group, groupIdx) => (
                      <div
                        key={groupIdx}
                        className="flex flex-col gap-1 rounded-[8px] border border-[rgba(214,225,255,0.02)] bg-[#1b1d1f] p-1"
                      >
                        {group.map((tool) => (
                          <button
                            key={tool.label}
                            type="button"
                            aria-label={tool.label}
                            title={tool.label}
                            onClick={canvasActionHandlers[tool.label]}
                            className={`flex size-9 cursor-pointer items-center justify-center rounded-[10px] transition-colors hover:bg-[rgba(211,237,248,0.06)] ${
                              tool.label === 'Clear'
                                ? 'text-[#ff9592] hover:text-[#ffb3b1]'
                                : 'text-[#b0b4ba] hover:text-white'
                            }`}
                          >
                            <tool.icon size={16} />
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                }
              />

              {/*
                控制台浮层。外框只做定位不吃事件(pointer-events-none),
                否则它两侧的空白会盖住画布 —— 画笔在那一带点不下去。
              */}
              <div className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-col gap-2">
                <div className="pointer-events-auto flex flex-col gap-2 rounded-[16px] border border-[rgba(211,237,248,0.11)] bg-[#16181a] p-1">
                  {/* Annotate 模式下附图格与指令框整块消失(实测)。 */}
                  {mode !== 'annotate' && (
                    <div className="p-1.5">
                      {/* 138 = 内容 130 + 这一层 p4 上下;外层再包 p6 得 150。 */}
                      <div className="flex h-[138px] gap-3 p-1">
                        <div className="flex shrink-0 gap-3">
                          {extras.map((src, index) => (
                            <span
                              key={index}
                              className="relative size-14 overflow-hidden rounded-[8px] border border-[rgba(214,225,255,0.02)]"
                            >
                              <Image
                                src={src}
                                alt=""
                                fill
                                sizes="56px"
                                unoptimized
                                className="object-cover"
                              />
                            </span>
                          ))}
                          {/*
                            r8 / 1px rgba(214,225,255,.02)),不是虚线框:
                          */}
                          <button
                            type="button"
                            aria-label="Add reference image"
                            onClick={() => extraFileRef.current?.click()}
                            // border 色带 `!`:global.css 里 `button {}` 是
                            // 未分层规则,压得过 Tailwind 的 utilities 层。
                            className="flex size-14 shrink-0 cursor-pointer flex-col items-center justify-center rounded-[8px] border border-[#d6e1ff]/[0.02]! bg-[#1f2224] transition-colors hover:bg-[#24282a]"
                          >
                            <Plus size={16} className="text-white" />
                            <span className="text-[11px] leading-4 font-medium text-[#696e77]">
                              Image
                            </span>
                          </button>
                        </div>

                        {/*
                          直接落在左上角。字 13/400/20 #edeef0。

                          2026-08-23:全站提示词框改走 TipTap
                          (image-suite/prompt-editor.tsx),**这一处刻意留着
                          textarea**。换的收益是「框随内容长高」,而这里外层
                          是 `h-[138px]` 的定高浮层、又压在画布上 —— 定高容器
                          里 contenteditable 一样得内滚,用户看到的行为分毫不
                          溢出行为要进画布态才量得到,没量之前不改。
                          Maximize 弹窗(prompt-tools-dialogs.tsx)同理。
                        */}
                        <textarea
                          aria-label="Edit instruction"
                          value={prompt}
                          onChange={(event) => setPrompt(event.target.value)}
                          // bg 带 `!`:同上,global.css 的 `textarea {}` 给它
                          // 垫了页面底色,不盖掉就是卡里嵌一块更黑的方块。
                          className="h-full min-w-0 flex-1 resize-none bg-transparent! px-2 pt-2 text-[13px] leading-5 text-[#edeef0] outline-none"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col gap-2 pl-1">
                    {/*
                      模式页签 = 一整条分段选择器(#1f2224 底 / r12 / 段距 2),
                      段 48 高、图标上文字下;选中段垫 rgba(252,2,165,.19)
                      并镶一圈 1px rgba(255,36,197,.98)。此前是三枚 46×58 的
                      独立方块、选中色用的是 Generate 那支更艳的 #ff3bcd。
                    */}
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-0.5 rounded-[12px] border border-[rgba(214,225,255,0.02)] bg-[#1f2224]">
                        {EDIT_MODES.map((entry) => {
                          const disabled = editModeDisabled(
                            modelSlug,
                            entry.value
                          );
                          const active = entry.value === mode;
                          return (
                            <button
                              key={entry.value}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              disabled={disabled}
                              title={
                                disabled
                                  ? `${model.name} doesn't support ${entry.label}`
                                  : undefined
                              }
                              onClick={() => setMode(entry.value)}
                              className={`flex h-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-[12px] border px-3 pt-1.5 pb-1 text-[12px] leading-[18px] font-medium transition-colors ${
                                disabled
                                  ? 'cursor-not-allowed border-transparent! text-[#3f4448]'
                                  : active
                                    ? 'cursor-pointer border-[#ff24c5]/[0.98]! bg-[rgba(252,2,165,0.19)] text-white'
                                    : 'cursor-pointer border-transparent! text-white hover:bg-white/5'
                              }`}
                            >
                              <entry.icon size={16} />
                              {entry.label}
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        aria-label="Clear instruction"
                        onClick={() => {
                          setPrompt('');
                          setExtras([]);
                        }}
                        className="ml-auto flex size-9 cursor-pointer items-center justify-center rounded-[8px] text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>

                    {/* 模型键在这一行里**顶对齐**(实测 y 与 Generate 同为行顶)。 */}
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        // 可访问名不能只有模型名 —— 那样读屏只念出「Nano Banana Pro」,
                        // 听不出这是个可展开的选择器。aria-label 恒定、展开态用
                        // aria-expanded 表达(同时让 e2e 有稳定选择器)。
                        aria-label="Change model"
                        aria-haspopup="dialog"
                        aria-expanded={modelPanelOpen}
                        onClick={() => setModelPanelOpen(true)}
                        className="flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-[10px] px-3 text-[13px] leading-[19.5px] font-medium text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
                      >
                        {/*
                          `p-0! bg-transparent!`:ModelBrandIcon 自带一枚
                          48 见方设计的底片(p8 + 4% 白底),塞进 18 见方的位
                          是**裸的** 18 见方 Google 标。
                        */}
                        <ModelBrandIcon
                          slug={model.slug}
                          provider={model.provider}
                          name={model.name}
                          className="size-[18px] shrink-0 bg-transparent! p-0!"
                        />
                        <span className="max-w-[110px] truncate">
                          {model.name}
                        </span>
                        <ChevronDown size={18} className="shrink-0" />
                      </button>
                      {/*
                        Generate:44 高、r12、纯 #fb23c2(**不是**渐变 ——
                        紫→粉那支是 create 面的),禁用只降到 50% 不换底色。
                      */}
                      <button
                        type="button"
                        disabled={!canGenerate}
                        onClick={() => void handleGenerate()}
                        className="flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[12px] bg-[#fb23c2] px-2 pt-2 pb-3 text-[15px] leading-6 font-bold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
                      >
                        {uploading ? 'Uploading…' : 'Generate'}
                        <span className="flex items-center gap-1">
                          <Sparkles size={16} />
                          {model.credits}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
                {submitError && (
                  <p
                    role="alert"
                    data-testid="edit-error"
                    className="pointer-events-auto rounded-[10px] bg-black/70 px-3 py-1.5 text-center text-[12px] text-[#ff6b81]"
                  >
                    {submitError}
                  </p>
                )}
              </div>
            </div>
          ) : (
            /* 正文区内距实测 8/6(上下 8、左右 6),卡片吃满剩下的 466×622。 */
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-1.5 py-2">
              {/*
              blur(30px)+放大+20% 透明度铺在背景层,所以氛围色始终跟着画面走。
              两路 <video> 播同一个 URL:网络只取一次,多的是一路解码,单张卡片
              这点开销换的是「不需要再维护一张首帧图」。
            */}
              <div className="relative flex flex-1 flex-col items-center justify-center gap-[28px] overflow-hidden rounded-[24px] p-2 text-center">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 overflow-hidden rounded-[24px]"
                >
                  <PreviewVideo
                    src={SUITE_WORKBENCH_MEDIA.editImageDemo}
                    poster={SUITE_IMAGES.editImage}
                    label=""
                    className="size-full scale-110 object-cover opacity-20 blur-[30px]"
                  />
                </div>

                {/* 演示位吃满卡片内容宽(450),固定 360 高、r32。 */}
                <div className="relative h-[360px] w-full shrink-0 overflow-hidden rounded-[32px]">
                  <PreviewVideo
                    src={SUITE_WORKBENCH_MEDIA.editImageDemo}
                    poster={SUITE_IMAGES.editImage}
                    label="Edit Image demo"
                    className="size-full object-cover"
                  />
                </div>

                <div className="relative flex w-full shrink-0 flex-col items-center gap-1">
                  <h2 className="text-[28px] leading-[48px] font-bold text-[#edeef0] capitalize">
                    Edit Image
                  </h2>
                  <div className="flex w-full flex-col gap-2">
                    <p className="text-[16px] leading-6 text-balance text-[#edeef0]">
                      Powerful AI image edit tools - Describe, Annotate, Inpaint
                      Area to edit
                    </p>
                    <p className="text-[16px] leading-6 text-[#edeef0]">
                      Drag and drop to upload, or choose from{' '}
                      <button
                        type="button"
                        onClick={() => openHistory('source')}
                        className="cursor-pointer underline underline-offset-2"
                      >
                        History
                      </button>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => sourceFileRef.current?.click()}
                  className="relative flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-[#fb23c2] px-6 pt-[11px] pb-[13px] text-[15px] leading-6 font-bold text-[#edeef0] transition-all hover:brightness-110 active:translate-y-px disabled:opacity-60"
                >
                  <Upload size={20} />
                  {uploading ? 'Uploading…' : 'Upload image'}
                </button>

                {submitError && (
                  <p
                    role="alert"
                    className="relative text-[12px] text-[#ff6b81]"
                  >
                    {submitError}
                  </p>
                )}
              </div>
            </div>
          )}

          <SuiteDock active="image" />
        </>
      }
      right={
        <div className="relative flex min-w-0 flex-1">
          {/*
            生成中以**网格首格占位卡**呈现,完成后原位被真资产卡取代(与
            create 工作台同一套 #116 闭环:LiveGenerationCell 订阅上报 →
            handleCellSettled 移格 + bump refreshToken)。此前手搓的
            running/resultUrl 结果格已删:完成态依赖的本地订阅在 onSettled
            里被自己重置,结果一帧都留不住,且没有刷新信号 —— 即线上
            「占位不出现、完成不出图」的断链根因。
          */}
          <AssetLibrary
            refreshToken={libraryRefreshToken}
            leadingCells={
              activeJobId
                ? [
                    <LiveGenerationCell
                      key={activeJobId}
                      jobId={activeJobId}
                      modelName={activeJobModelName}
                      // 典型耗时(秒),超 1.75 倍出「Taking longer」提示(LQW-173 默认值表)。
                      estimatedSeconds={45}
                      onSettled={handleCellSettled}
                    />,
                  ]
                : []
            }
          />

          {/*
            不是居中模态)——挂在这个 relative 容器里做 absolute 覆盖,
            打开时左侧画布与控制台保持全亮,只压暗面板外的资产区。
          */}
          <EditModelDialog
            open={modelPanelOpen}
            models={availableModels}
            selectedSlug={modelSlug}
            onSelect={(slug) => setModelSlug(slug)}
            onClose={() => setModelPanelOpen(false)}
          />

          <ImageHistoryDialog
            open={historyTarget !== null}
            onClose={() => setHistoryTarget(null)}
            // 这边要自己挡重复 —— 连点同一格不该攒出两份同图。
            selectedUrls={historyTarget === 'extra' ? extras : [source]}
            onPick={(src) => {
              if (historyTarget === 'extra') {
                setExtras((prev) =>
                  prev.includes(src) ? prev : [...prev, src]
                );
              } else {
                setSource(src);
              }
            }}
          />
        </div>
      }
    />
  );
}
