'use client';

/**
 *   chooser  「Create World」渐变标题 + 两路径卡(Create from image /
 *            Describe your world)+ Explore 42 格。定高 h-[min(80vh,530px)]。
 *   describe 渐变底大 prompt 框 + 工具条(Prompt samples 弹 4 张世界模板卡 /
 *            Image to prompt / Clear);
 *   image    按张数三态:0 张 = 拼贴插画空态(Upload image + Image history
 *            两颗钮,支持拖放);1 张 = 大预览(同图模糊铺底)+ 右侧
 *            Add views (up to 3) 槽;≥2 张 = Front/Right/Back/Left 四格
 *            视角栅格 + Auto Layout 开关行 + 「多图不收文本」横幅。
 *   非 chooser 步定高 h-[min(80vh,518px)],内容区贴边 px-[8px] pb-[8px],
 *   顶栏三态共用一行(返回箭头 + 标题 + 右端 40px 关闭);点遮罩不关窗
 *   (onInteractOutside preventDefault),关窗保留 prompt/images 草稿,
 *   只有 pano 出图建完实体(草稿被消费)才清。
 *   pano     360° 可拖拽预览(three.js 球)+ Edit Pano 可迭代 + 右侧
 *            三步进度栏(Pano → Refine → 3D World)。
 *
 * Preview 360° Pano 先出全景;Create 3D World 是「一步直出」—— 前端仍走
 * 我们的两段链(pano 出图 → 自动接着提交 create-3d-world),价签显示两段
 * 之和,用户只看到一颗按钮在跑。此前第二颗写死 disabled 是错的。
 *
 * 实体闭环:pano 出图即建 draft 世界(Browse Library 立即可见);建 3D 提交
 * 即 building,完成即 ready。中途关页由 world-entities 的 reconcile 兜底。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowRight,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import {
  OaAiImage,
  OaAiTextBold,
  OaCloseBold,
  OaGalleryBold,
  OaTutorialPlay,
  type OaIconProps,
} from '@/shared/blocks/icons/oa';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { SLOW_FACTOR } from '@/shared/blocks/image-suite/generation-cell';
import { ImageHistoryDialog } from '@/shared/blocks/image-suite/image-history-dialog';
import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import { ImageToPromptDialog } from '@/shared/blocks/image-suite/prompt-tools-dialogs';
import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { Switch } from '@/shared/components/ui/switch';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { PromptTextResult } from '@/shared/contracts/prompt-tools';
import { cn } from '@/shared/lib/utils';

import {
  PANO_ESTIMATED_SECONDS,
  PANO_ETA_LABEL,
  SCENE_ESTIMATED_SECONDS,
  WORLD_CREATE_EMPTY,
  WORLD_CREATE_THUMBS,
  WORLD_TUTORIAL_VIDEO_URL,
  worldNameFromPrompt,
  type WorldSuiteModels,
} from './data';
import {
  OaAddBold,
  OaArrowLeftBold,
  OaArrowOutwardBold,
  OaClockBold,
  OaInfoCircleBold,
  OaMessageTextBold,
  OaRefreshArrowBold,
  OaScan,
  OaTrashBold,
  OaUploadArrow,
} from './dialog-icons';
import { landPano, type PanoInflight } from './pano-inflight';
import { submitWorldJob, worldSubmitErrorMessage } from './submit';
import { useJobPoll } from './use-job-poll';
import { patchWorld, type WorldEntity } from './world-entities';

/*
 * 全景预览只在浏览器里跑(three + WebGL)。静态 import 会把 pano-viewer 连同
 * three 一起编进本组件的 SSR chunk,再被 OpenNext 打进 Cloudflare Worker
 * (2026-09-11 实测该 chunk 594 KB / ~146 KB gz,Worker 离 10 MiB 上限只剩 4%,
 * Workers Builds 连续失败)。`ssr: false` 的 dynamic() 让 Turbopack 把这棵子树
 * 整个留在客户端 —— 与 world-cam-client.tsx 对 WorldCamPage 的做法相同。
 */
const PanoViewer = dynamic(
  () => import('./pano-viewer').then((mod) => mod.PanoViewer),
  { ssr: false }
);

type Step = 'chooser' | 'describe' | 'image' | 'pano';

const PromptTextEnvelope = itemEnvelope(PromptTextResult);

const VIEW_DIRECTIONS = ['Front', 'Right', 'Back', 'Left'] as const;

/** World 模板 ↻ Recreate 的种子:打开即落「Create from image」步并预填(spec §5.5)。 */
export interface CreateWorldSeed {
  /** 世界名(World 模板 Recreate 用模板名;缺省从 prompt 自动起名)。 */
  name?: string;
  /** 预填进 prompt 的文案(World 模板的 caption)。 */
  description: string;
  /** 预填进「Create from image」的原图(我们 R2 上的公开 URL);缺省 = 只预填文案,用户自己上传。 */
  imageUrl?: string;
}

/**
 * 与 Character 域那三张不同:那边整张演示图里就画好了 UI 浮层,贴图即可;这里
 * 是 DOM —— 所以两卡各画各的,不能抽成一个「图 + 图标」的通用壳。
 *
 * 断点值写死。
 */
const CREATE_PATHS = [
  {
    key: 'image',
    title: 'Create from image',
    subtitle: 'Build a world you can walk through from one image',
    badge: OaAiImage,
    art: (
      <>
        <span className="absolute top-0 left-0 z-10 text-[10px] leading-none text-white select-none md:text-[14px]">
          ✦
        </span>
        <span className="absolute top-0 right-0 block h-10 w-[46px] rounded-[5px] bg-[#3d4346] md:h-[66px] md:w-[76px] md:rounded-[7px]" />
        <span className="absolute top-[10px] left-0 block h-[34px] w-[46px] -rotate-[8deg] overflow-hidden rounded-[5px] shadow-[0_4px_16px_rgba(0,0,0,0.5)] md:top-4 md:h-[57px] md:w-[77px] md:rounded-[7px]">
          {/* eslint-disable-next-line @next/next/no-img-element -- 装饰图 */}
          <img
            src={WORLD_CREATE_THUMBS.image}
            alt=""
            decoding="async"
            className="size-full object-cover"
          />
        </span>
      </>
    ),
  },
  {
    key: 'describe',
    title: 'Describe your world',
    subtitle: 'Turn your ideas into an immersive world',
    badge: OaAiTextBold,
    art: (
      <>
        <span className="absolute bottom-[2px] left-0 block h-[33px] w-[47px] rounded-[5px] bg-[#3d4346] md:bottom-1 md:h-[54px] md:w-[78px] md:rounded-[7px]">
          <span className="flex flex-col gap-[3px] px-[5px] pt-2 md:gap-[5px] md:px-2 md:pt-3.5">
            <span className="block h-[3px] w-[14px] rounded-[1px] bg-white md:h-[5px] md:w-6" />
            <span className="block h-[3px] w-[22px] rounded-[1px] bg-white/50 md:h-[5px] md:w-9" />
            <span className="block h-[3px] w-7 rounded-[1px] bg-white/20 md:h-[5px] md:w-[46px]" />
          </span>
        </span>
        <span className="absolute top-0 right-[5px] block h-5 w-6 rotate-[16deg] overflow-hidden rounded-[3px] shadow-[0_2px_8px_rgba(0,0,0,0.4)] md:right-2 md:h-[34px] md:w-10 md:rounded-[5px]">
          {/* eslint-disable-next-line @next/next/no-img-element -- 装饰图 */}
          <img
            src={WORLD_CREATE_THUMBS.describe}
            alt=""
            decoding="async"
            className="size-full object-cover"
          />
        </span>
      </>
    ),
  },
] as const satisfies readonly {
  key: Extract<Step, 'image' | 'describe'>;
  title: string;
  subtitle: string;
  badge: (props: OaIconProps) => ReactNode;
  art: ReactNode;
}[];

/** 弹框态超时提示原文(LQW-173);语气延续 3D 阶段那句「Safe to close — …」。 */
export const SLOW_DIALOG_HINT =
  "Taking longer than usual — still generating. Safe to close, it'll finish and land in your library.";

/**
 * 本地计时:jobId 挂上后过了 estimatedSeconds × 1.75 还在跑就返回 true。
 * 一单一个 setTimeout(不是每秒 tick);jobId 换新或清空即重置。
 * 调用方自己再与「是否仍在途」相与 —— 终态后不该再说慢。
 */
function useTakingLong(jobId: string | null, estimatedSeconds: number) {
  const [slowJobId, setSlowJobId] = useState<string | null>(null);
  useEffect(() => {
    if (!jobId) return;
    const timer = setTimeout(
      () => setSlowJobId(jobId),
      estimatedSeconds * SLOW_FACTOR * 1000
    );
    return () => clearTimeout(timer);
  }, [jobId, estimatedSeconds]);
  return jobId !== null && slowJobId === jobId;
}

function StepRail({ stage }: { stage: 'pano' | 'refine' | 'scene' | 'done' }) {
  const steps = [
    { key: 'pano', label: '360° Pano' },
    { key: 'refine', label: 'Review & refine' },
    { key: 'scene', label: 'Create in 3D' },
  ] as const;
  const activeIndex = stage === 'pano' ? 0 : stage === 'refine' ? 1 : 2;
  return (
    <div className="flex w-[150px] shrink-0 flex-col gap-4 border-l border-white/[0.06] pl-4">
      {steps.map((step, i) => (
        <div key={step.key} className="flex items-center gap-2">
          <span
            className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
              i < activeIndex || stage === 'done'
                ? 'bg-[#fb23c2] text-white'
                : i === activeIndex
                  ? 'border border-[#fb23c2] text-[#fb23c2]'
                  : 'border border-white/20 text-[#696e77]'
            }`}
          >
            {i + 1}
          </span>
          <span
            className={`text-[12px] leading-4 ${
              i <= activeIndex ? 'text-white' : 'text-[#696e77]'
            }`}
          >
            {step.label}
          </span>
        </div>
      ))}
    </div>
  );
}

function FilledImageCell({
  url,
  direction,
  hideDirection,
  onReplace,
  onRemove,
}: {
  url: string;
  direction?: string;
  hideDirection?: boolean;
  onReplace: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="relative h-full overflow-hidden rounded-[12px] border border-dashed border-[rgba(214,225,255,0.02)]">
      {/* eslint-disable-next-line @next/next/no-img-element -- 同图模糊底 */}
      <img
        src={url}
        alt=""
        aria-hidden
        className="absolute inset-0 size-full scale-110 object-cover blur-[20px]"
      />
      {/* eslint-disable-next-line @next/next/no-img-element -- 上传图预览 */}
      <img
        src={url}
        alt="Uploaded image"
        className="absolute inset-0 size-full object-contain"
      />
      <div className="absolute top-[3px] right-[3px] flex gap-[1px]">
        <button
          type="button"
          aria-label="Replace image"
          onClick={onReplace}
          className="flex cursor-pointer items-center justify-center rounded-[8px] bg-black/50 p-[8px] shadow-[0px_2px_4px_0px_rgba(0,0,0,0.15)] backdrop-blur-[6px]"
        >
          <OaRefreshArrowBold size={16} className="text-white" />
        </button>
        <button
          type="button"
          aria-label="Remove image"
          onClick={onRemove}
          className="flex cursor-pointer items-center justify-center rounded-[8px] bg-black/50 p-[8px] shadow-[0px_2px_4px_0px_rgba(0,0,0,0.15)] backdrop-blur-[6px]"
        >
          <OaTrashBold size={16} className="text-white" />
        </button>
      </div>
      {direction && !hideDirection && (
        <div className="absolute right-[3px] bottom-[3px] flex items-center rounded-[8px] bg-black/50 px-[10px] py-[8px] text-[12px] leading-4 font-medium tracking-[0.05px] whitespace-nowrap text-white">
          {direction}
        </div>
      )}
    </div>
  );
}

function AddViewsSlot({
  label,
  rounded,
  uploading,
  onAdd,
  onHistory,
}: {
  label: string;
  /** 单图右槽是 rounded-[24px],四格栅格里的空格是 rounded-[12px]。 */
  rounded: string;
  uploading?: boolean;
  onAdd: () => void;
  onHistory: () => void;
}) {
  if (uploading) {
    return (
      <div
        className={cn(
          'relative flex h-full w-full items-center justify-center overflow-hidden border border-dashed border-white/[0.13] bg-[#101112]',
          rounded
        )}
      >
        <Loader2 size={24} className="animate-spin text-[#9ba1a6]" />
      </div>
    );
  }
  return (
    <button
      type="button"
      data-testid="world-add-view"
      onClick={onAdd}
      className={cn(
        'relative flex h-full w-full cursor-pointer flex-col items-center justify-center gap-[12px] overflow-hidden border border-dashed border-[rgba(214,225,255,0.02)] bg-[#101112] px-[8px]',
        rounded
      )}
    >
      <span className="pointer-events-none absolute top-2 right-2 z-10 rounded-full bg-white/[0.08] px-[6px] py-[2px] text-[11px] leading-4 font-medium text-[#b0b4ba]">
        Optional
      </span>
      <span className="relative size-[44px]">
        <span className="absolute inset-0 rounded-full bg-white/[0.08]" />
        <OaGalleryBold className="absolute inset-0 m-auto size-5 text-[#b0b4ba]" />
        <OaAddBold className="absolute top-[29px] left-[36px] size-4 text-[#b0b4ba]" />
      </span>
      <span className="flex w-full flex-col items-center gap-[2px] text-center">
        <span className="text-[13px] leading-5 font-medium text-white">
          {label}
        </span>
        <span
          role="button"
          tabIndex={0}
          data-testid="world-views-history"
          onClick={(event) => {
            event.stopPropagation();
            onHistory();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.stopPropagation();
              onHistory();
            }
          }}
          className="cursor-pointer text-[12px] leading-4 font-medium tracking-[0.05px] text-[#fb4dcd] hover:underline"
        >
          Choose from History
        </span>
      </span>
    </button>
  );
}

interface ImageToPromptState {
  open: boolean;
  image: string | null;
  text: string | null;
  loading: boolean;
  uploading: boolean;
  error: string | null;
}

const I2P_CLOSED: ImageToPromptState = {
  open: false,
  image: null,
  text: null,
  loading: false,
  uploading: false,
  error: null,
};

export function CreateWorldDialog({
  open,
  onOpenChange,
  models,
  /** 从库里点开一个 draft 世界继续(带 pano 直接进 pano 步)。 */
  resume,
  /**
   * 预填 caption + 原图。只在弹窗刚打开时初始化一次;resume 优先。
   */
  initial,
  onWorldChanged,
  templates = [],
  onEnterTemplate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  models: WorldSuiteModels;
  resume?: WorldEntity | null;
  initial?: CreateWorldSeed | null;
  /** 实体新建/状态变化时通知宿主刷新库视图。 */
  onWorldChanged?: () => void;
  /** chooser 步 Explore 42 格 + describe 步 Prompt samples 的官方世界(SSR 全量传入)。 */
  templates?: TemplatePreset[];
  /** 点 Explore 一格:关弹框 + 同页覆盖层进去漫游(与 Templates 的 Enter 同路)。 */
  onEnterTemplate?: (template: TemplatePreset) => void;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>('chooser');
  const [prompt, setPrompt] = useState('');
  const [seedName, setSeedName] = useState<string | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [autoLayout, setAutoLayout] = useState(true);
  const [ratioMismatch, setRatioMismatch] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** History 弹层为谁开('views' 加视角图 / 'i2p' 给 Image to prompt 选图)。 */
  const [historyTarget, setHistoryTarget] = useState<'views' | 'i2p' | null>(
    null
  );
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [i2p, setI2p] = useState<ImageToPromptState>(I2P_CLOSED);

  const [panoJobId, setPanoJobId] = useState<string | null>(null);
  const [panoKey, setPanoKey] = useState<string | null>(null);
  const [entity, setEntity] = useState<WorldEntity | null>(null);
  const [editPrompt, setEditPrompt] = useState('');

  const [sceneJobId, setSceneJobId] = useState<string | null>(null);
  const [sceneDone, setSceneDone] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** 四格栅格「换图」的目标下标(null = 普通追加)。 */
  const replaceIndexRef = useRef<number | null>(null);
  /**
   * 在跑那张全景的落库记录(提交时定目标 + 是否 autoBuild,见 pano-inflight.ts)。
   * 落库只认它,不读落库那一刻的 entity;关窗标 detached、清 autoBuild,
   * 轮询照跑 —— 弹窗组件由宿主常挂,只切 open(LQW-137)。
   */
  const inflightRef = useRef<PanoInflight | null>(null);
  /** 落库回调(异步)里读「此刻弹窗开没开」用。 */
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  /** resume 模式:打开即落 pano 步(只在弹窗刚打开时初始化一次)。 */
  const resumedRef = useRef(false);
  /**
   * 重开时有关窗前留下的在跑全景(且不是 resume / Recreate 进来的):
   * 落回它的进行中状态 —— 只允许一单在跑,旧单不失联。autoBuild 不恢复
   * (关窗即放弃自动建 3D)。
   */
  const reattachedRef = useRef(false);
  if (
    open &&
    !resume &&
    !initial &&
    !reattachedRef.current &&
    inflightRef.current?.detached
  ) {
    reattachedRef.current = true;
    inflightRef.current.detached = false;
    setEntity(inflightRef.current.target);
    setStep('pano');
  }
  if (!open && reattachedRef.current) reattachedRef.current = false;
  if (open && resume && !resumedRef.current) {
    resumedRef.current = true;
    setEntity(resume);
    setPanoKey(resume.world?.panoR2Key ?? null);
    setPrompt(resume.description ?? '');
    setStep('pano');
  }
  if (!open && resumedRef.current) resumedRef.current = false;

  /** Recreate 模式:打开即落「Create from image」步,预填 caption + 原图(只初始化一次)。 */
  const seededRef = useRef(false);
  if (open && initial && !resume && !seededRef.current) {
    seededRef.current = true;
    setPrompt(initial.description);
    setSeedName(initial.name?.trim() || null);
    setImages(initial.imageUrl ? [initial.imageUrl] : []);
    setStep('image');
  }
  if (!open && seededRef.current) seededRef.current = false;

  const panoUrl = panoKey ? assetUrl(panoKey) : null;
  const multi = images.length > 1;

  /*
   * 首张差 >0.05 → Auto Layout 强制关 + 开关禁用挂 tooltip;比值恢复一致且
   * 刚进入多图态时回到默认开。
   */
  const wasMultiRef = useRef(multi);
  const imagesSignature = images.join('|');
  useEffect(() => {
    const wasMulti = wasMultiRef.current;
    wasMultiRef.current = multi;
    if (!multi) {
      setRatioMismatch(false);
      return;
    }
    let cancelled = false;
    void Promise.all(
      images.map(
        (url) =>
          new Promise<number>((resolve) => {
            const probe = new window.Image();
            probe.onload = () =>
              resolve(probe.naturalWidth / probe.naturalHeight);
            probe.onerror = () => resolve(0);
            probe.src = url;
          })
      )
    ).then((ratios) => {
      if (cancelled) return;
      const valid = ratios.filter((ratio) => ratio > 0);
      const first = valid[0] ?? 0;
      const mismatch = valid.some((ratio) => Math.abs(ratio - first) > 0.05);
      setRatioMismatch(mismatch);
      if (mismatch) setAutoLayout(false);
      else if (!wasMulti) setAutoLayout(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- imagesSignature 已覆盖 images
  }, [imagesSignature, multi]);

  const resetDraft = () => {
    setPrompt('');
    setSeedName(null);
    setImages([]);
    setAutoLayout(true);
    setSamplesOpen(false);
  };

  const submitScene = async (
    target?: WorldEntity | null,
    panoUrlArg?: string | null
  ) => {
    const worldEntity = target ?? entity;
    const url = panoUrlArg ?? panoUrl;
    if (!models.scene || !worldEntity || !url) return;
    setError(null);
    const res = await submitWorldJob({
      tool: 'create-3d-world',
      canonicalId: models.scene.slug,
      imageUrls: [url],
      toolParams: { worldId: worldEntity.id, worldName: worldEntity.name },
    });
    if ('jobId' in res) {
      setSceneJobId(res.jobId);
      void patchWorld(worldEntity.id, {
        world: { status: 'building', sceneJobId: res.jobId },
      }).then(() => onWorldChanged?.());
    } else {
      setError(worldSubmitErrorMessage(res.errorCode));
    }
  };

  const panoPoll = useJobPoll(panoJobId, {
    onSettled: (view) => {
      const inflight = inflightRef.current;
      // 记录与这单对不上(理论上不会):不落库,免得写进别的世界。
      if (!inflight || inflight.jobId !== panoJobId) return;
      // 记录留到落库结束再清:这段时间关窗仍要能清掉 autoBuild。
      const release = () => {
        if (inflightRef.current === inflight) inflightRef.current = null;
      };
      if (view.status === 'completed' && view.assetRefs[0]) {
        const key = view.assetRefs[0];
        const url = assetUrl(key);
        if (!inflight.detached) setPanoKey(key);
        if (url) {
          const isNew = inflight.target === null;
          void landPano(inflight, key, url)
            .catch(() => null)
            .then((landed) => {
              release();
              if (inflight.detached) {
                // 关窗后落的库:不碰弹窗里此刻显示的东西(可能是另一个草稿)。
                setPanoJobId((current) =>
                  current === inflight.jobId ? null : current
                );
                if (!landed) return;
                onWorldChanged?.();
                if (isNew && !openRef.current) resetDraft();
                return;
              }
              if (!landed) return;
              onWorldChanged?.();
              setEntity(landed);
              if (isNew) resetDraft();
              // 一步直出:pano 落版后自动接 3D(用户点的是 Create 3D World,且弹框一直开着)。
              if (inflight.autoBuild) {
                inflight.autoBuild = false;
                void submitScene(landed, url);
              }
            });
        } else {
          release();
        }
      } else if (view.status === 'failed') {
        release();
        setPanoJobId(null);
        if (inflight.detached) {
          toast.error('Pano generation failed — credits refunded.');
        } else {
          setError('Pano generation failed — credits refunded. Try again.');
        }
      } else {
        release();
      }
    },
  });

  const scenePoll = useJobPoll(sceneJobId, {
    onSettled: (view) => {
      if (!entity) return;
      if (view.status === 'completed') {
        setSceneDone(true);
        void patchWorld(entity.id, {
          world: {
            status: 'ready',
            ...(view.assetRefs[0] ? { sceneR2Key: view.assetRefs[0] } : {}),
          },
        }).then(() => onWorldChanged?.());
      } else {
        setError(
          '3D world build failed — credits refunded. You can retry from the pano.'
        );
        setSceneJobId(null);
        void patchWorld(entity.id, { world: { status: 'draft' } }).then(() =>
          onWorldChanged?.()
        );
      }
    },
  });

  const panoBusy =
    panoJobId !== null &&
    (panoPoll.status === 'pending' || panoPoll.status === 'generating');
  const sceneBusy =
    sceneJobId !== null &&
    (scenePoll.status === 'pending' || scenePoll.status === 'generating');
  /**
   * pano 步的「正在生成」只画弹窗自己跟着的那单:关窗后留下的在跑单
   * (detached)不该盖住此刻 resume 进来的另一个草稿。提交闸仍看 panoBusy
   * —— 有单在跑就不许再发(只允许一单在跑)。
   */
  const panoShownBusy = panoBusy && !inflightRef.current?.detached;
  const panoSlow =
    useTakingLong(panoJobId, PANO_ESTIMATED_SECONDS) && panoShownBusy;
  const sceneSlow =
    useTakingLong(sceneJobId, SCENE_ESTIMATED_SECONDS) && sceneBusy;
  const inflightAutoBuild = inflightRef.current?.autoBuild ?? false;

  const canPreview =
    !panoBusy &&
    !sceneBusy &&
    models.pano !== null &&
    (step === 'describe' ? prompt.trim().length > 0 : images.length > 0);
  /** Create 3D World 的价签 = 两段之和(我们的一步直出仍是 pano+scene 两单)。 */
  const createAllCredits =
    models.pano && models.scene
      ? models.pano.credits + models.scene.credits
      : null;

  const submitPano = async (
    input: {
      prompt: string;
      imageUrls?: string[];
      autoLayout?: boolean;
    },
    /** 这单落到哪、落完是否接着建 3D —— 提交时定死,落库只认它。 */
    plan: { target: WorldEntity | null; autoBuild: boolean }
  ) => {
    if (!models.pano) return;
    // 命名素材也在提交这一刻快照(关窗后 prompt 草稿可能被改)。
    const name = seedName ?? worldNameFromPrompt(prompt);
    const description = prompt.slice(0, 480) || undefined;
    setError(null);
    const res = await submitWorldJob({
      tool: 'create-pano',
      canonicalId: models.pano.slug,
      prompt: input.prompt,
      imageUrls: input.imageUrls,
      autoLayout: input.autoLayout,
    });
    if ('jobId' in res) {
      inflightRef.current = {
        jobId: res.jobId,
        target: plan.target,
        name,
        description,
        autoBuild: plan.autoBuild,
        detached: false,
      };
      setPanoJobId(res.jobId);
      setStep('pano');
    } else {
      setError(worldSubmitErrorMessage(res.errorCode));
    }
  };

  /** 底部两颗按钮的共同提交面(autoBuild = Create 3D World 那颗)。 */
  const footerSubmit = (autoBuild: boolean) => {
    const payload =
      step === 'image'
        ? multi
          ? { prompt: '', imageUrls: images, autoLayout }
          : { prompt, imageUrls: images }
        : { prompt };
    void submitPano(payload, { target: entity, autoBuild });
  };

  const uploadFiles = async (files: FileList | File[] | null) => {
    const list = files ? Array.from(files) : [];
    if (list.length === 0) return;
    const replaceIndex = replaceIndexRef.current;
    replaceIndexRef.current = null;
    setUploading(true);
    try {
      const form = new FormData();
      const room = replaceIndex !== null ? 1 : 4 - images.length;
      for (const file of list.slice(0, Math.max(room, 0))) {
        form.append('files', file);
      }
      form.append('history', '1');
      const res = await fetch('/api/storage/upload-image', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as { data?: { urls?: string[] } };
      const urls = payload?.data?.urls ?? [];
      if (urls.length === 0) return;
      setImages((prev) => {
        if (replaceIndex !== null) {
          const nextImages = [...prev];
          nextImages[replaceIndex] = urls[0];
          return nextImages;
        }
        return [...prev, ...urls].slice(0, 4);
      });
    } catch {
      setError('Upload failed — try again.');
    } finally {
      setUploading(false);
    }
  };

  const openUpload = (replaceIndex: number | null = null) => {
    replaceIndexRef.current = replaceIndex;
    fileInputRef.current?.click();
  };

  /** 拖放(0/1/多图三态的图区都接;此前写着 Drag and drop 却没接 onDrop)。 */
  const dropHandlers = {
    onDragOver: (event: React.DragEvent) => {
      event.preventDefault();
      setDragOver(true);
    },
    onDragLeave: () => setDragOver(false),
    onDrop: (event: React.DragEvent) => {
      event.preventDefault();
      setDragOver(false);
      void uploadFiles(event.dataTransfer.files);
    },
  };

  // —— Image to prompt(复用 create-image 面板的真后端,#116)——
  const runImageToPrompt = async (imageUrl: string) => {
    setI2p((prev) => ({
      ...prev,
      open: true,
      image: imageUrl,
      text: null,
      loading: true,
      error: null,
    }));
    try {
      const res = await fetch('/api/prompt/from-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl }),
      });
      const payload: unknown = await res.json();
      const ok = PromptTextEnvelope.safeParse(payload);
      if (ok.success) {
        setI2p((prev) => ({
          ...prev,
          loading: false,
          text: ok.data.data.text,
        }));
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      const details = err.success
        ? (err.data.error.details as { reason?: string } | undefined)
        : undefined;
      setI2p((prev) => ({
        ...prev,
        loading: false,
        error:
          details?.reason === 'unconfigured'
            ? 'This feature is not configured yet.'
            : "Couldn't read this image — try another one.",
      }));
    } catch {
      setI2p((prev) => ({
        ...prev,
        loading: false,
        error: "Couldn't read this image — try another one.",
      }));
    }
  };

  const i2pUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setI2p((prev) => ({ ...prev, uploading: true, error: null }));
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
      setI2p((prev) => ({ ...prev, uploading: false }));
      if (!url) {
        setI2p((prev) => ({ ...prev, error: 'Upload failed — try again.' }));
        return;
      }
      void runImageToPrompt(url);
    } catch {
      setI2p((prev) => ({
        ...prev,
        uploading: false,
        error: 'Upload failed — try again.',
      }));
    }
  };

  /**
   * 关窗只收「会话态」(步骤/任务/实体/错误),**保留** prompt / images /
   * 只有提交成功(实体建成,resetDraft)才清。此前 onOpenChange 里无条件
   * reset(),误点一下遮罩填了一半的描述和图全没了。
   */
  const softReset = () => {
    /*
     * 在跑的全景不丢(LQW-137):轮询照跑,出图照样落进 World Draft;关窗即
     * 视为放弃自动建 3D —— 关窗之后绝不提交 create-3d-world。
     */
    const inflight = inflightRef.current;
    if (inflight && !inflight.detached) {
      const droppedBuild = inflight.autoBuild;
      inflight.detached = true;
      inflight.autoBuild = false;
      toast('Your 360° pano is still generating', {
        description: `It will be saved to Browse Library › World Draft — keep this page open.${
          droppedBuild ? ' The 3D world will not be built automatically.' : ''
        }`,
      });
    } else if (!inflight) {
      setPanoJobId(null);
    }
    setStep('chooser');
    setPanoKey(null);
    setEntity(null);
    setEditPrompt('');
    setSceneJobId(null);
    setSceneDone(false);
    setError(null);
    setHistoryTarget(null);
    setSamplesOpen(false);
    setI2p(I2P_CLOSED);
  };

  const sampleTemplates = templates.slice(0, 4);

  const stepTitle =
    step === 'describe'
      ? 'Describe your world'
      : step === 'image'
        ? 'Create from image'
        : (entity?.name ?? seedName ?? worldNameFromPrompt(prompt));

  const footer = (
    <div className="flex shrink-0 flex-col gap-[4px]">
      <div className="hidden items-center gap-[4px] py-[8px] pr-[12px] pl-[8px] md:flex">
        <OaInfoCircleBold size={12} className="shrink-0 text-[#9ba1a6]" />
        <span className="text-[12px] leading-4 tracking-[0.05px] text-[#9ba1a6]">
          Preview a draft version of your world to review and refine before
          creating it in 3D.
        </span>
      </div>
      <div className="flex flex-col gap-[2px] md:flex-row">
        <button
          type="button"
          data-testid="world-preview-pano"
          disabled={!canPreview}
          onClick={() => footerSubmit(false)}
          className="group relative flex flex-1 cursor-pointer flex-col items-center justify-center rounded-[12px] bg-white px-[14px] py-[8px] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span className="flex flex-col items-center transition-transform group-active:translate-y-[2px]">
            <span className="flex items-center gap-[6px] text-[14px] leading-5 font-semibold tracking-[-0.03px] text-black">
              {panoBusy && <Loader2 size={14} className="animate-spin" />}
              <span className="md:hidden">Preview World Draft (360° Pano)</span>
              <span className="hidden md:inline">Preview 360° Pano</span>
              <span className="font-bold">✦{models.pano?.credits ?? '—'}</span>
            </span>
            <span className="text-[12px] leading-4 tracking-[0.05px] text-black/60">
              Estimated time: {PANO_ETA_LABEL}
            </span>
          </span>
          <span className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.3),inset_0px_-4px_0px_0px_rgba(0,0,0,0.3)] transition-all group-active:opacity-0" />
        </button>
        {/* Create 3D World:与 Preview 同一启用条件,一步直出(见头注)。 */}
        <button
          type="button"
          data-testid="world-create-3d"
          disabled={!canPreview || !models.scene}
          onClick={() => footerSubmit(true)}
          className="group relative flex flex-1 cursor-pointer flex-col items-center justify-center rounded-[12px] bg-[#fb23c2] px-[14px] py-[8px] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span className="flex flex-col items-center transition-transform group-active:translate-y-[2px]">
            <span className="flex items-center gap-[6px] text-[14px] leading-5 font-semibold tracking-[-0.03px] text-white">
              Create 3D World
              <span className="font-bold">✦{createAllCredits ?? '—'}</span>
            </span>
            <span className="text-[12px] leading-4 tracking-[0.05px] text-white/60">
              Estimated time: ~5 min
            </span>
          </span>
          <span className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.3),inset_0px_-4px_0px_0px_rgba(0,0,0,0.3)] transition-all group-active:opacity-0" />
        </button>
      </div>
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) softReset();
      }}
    >
      <DialogContent
        data-testid="world-create-dialog"
        // 顶栏三态共用,自带 × 的位置对不上,全部自己画。
        showCloseButton={false}
        // 填一半的描述/图不因误点丢失;Esc 与右上 × 仍可关。
        onInteractOutside={(event) => event.preventDefault()}
        // tailwind-merge 不跨断点合并,`sm:max-w-lg` 只能由 `sm:max-w-[874px]`
        //
        // chooser 的 Explore 42 格有 11 行,滚条长在内容区里;describe/image
        // 定高才能让图区/文本框 flex-1 吃满,不随内容跳动。
        className={`flex w-[min(92vw,874px)] max-w-[874px] flex-col gap-0 overflow-hidden rounded-[20px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-0 text-[#edeef0] shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)] sm:max-w-[874px] ${
          step === 'chooser' ? 'h-[min(80vh,530px)]' : 'h-[min(80vh,518px)]'
        }`}
      >
        {/* —— 顶栏(三态共用一行:pl-[8px] pr-[10px] py-[8px])—— */}
        <div className="flex shrink-0 items-center py-[8px] pr-[10px] pl-[8px]">
          {step === 'chooser' ? (
            <>
              {/*
                渐变大标题 —— 两处不同时出现,所以这里不是 DialogTitle
                (a11y 的标题由下面那块承担,它只是 `hidden` 不是不渲染)。
              */}
              <span className="ml-1 flex-1 truncate text-[16px] leading-6 font-semibold text-white md:hidden">
                Create World
              </span>
              <div className="hidden flex-1 md:block" />
              {WORLD_TUTORIAL_VIDEO_URL && (
                <>
                  <button
                    type="button"
                    data-testid="world-create-tutorial"
                    onClick={() => setTutorialOpen(true)}
                    className="flex cursor-pointer items-center gap-1.5 rounded-[8px] px-3 py-2 transition-colors hover:bg-[rgba(221,234,248,0.08)]"
                  >
                    <OaTutorialPlay className="size-4 shrink-0 text-white" />
                    <span className="text-[13px] leading-5 font-medium text-white">
                      Watch Tutorial
                    </span>
                  </button>
                  <div className="mx-1 h-3 w-px shrink-0 bg-[rgba(211,237,248,0.11)]" />
                </>
              )}
            </>
          ) : (
            <>
              {/* pano 步没有返回(生成已在跑);describe/image 返回 chooser,*/}
              {step !== 'pano' && (
                <button
                  type="button"
                  aria-label="Back"
                  data-testid="world-create-back"
                  onClick={() => {
                    if (samplesOpen && step === 'describe') {
                      setSamplesOpen(false);
                      return;
                    }
                    setSamplesOpen(false);
                    setStep('chooser');
                  }}
                  className="flex size-10 cursor-pointer items-center justify-center rounded-lg text-white transition-colors hover:bg-[rgba(221,234,248,0.08)]"
                >
                  <OaArrowLeftBold size={20} />
                </button>
              )}
              <DialogTitle className="ml-1 flex-1 truncate text-[16px] leading-6 font-semibold text-white">
                {stepTitle}
              </DialogTitle>
            </>
          )}
          <DialogClose
            aria-label="Close"
            data-testid="world-create-close"
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-white transition-colors hover:bg-[rgba(221,234,248,0.08)]"
          >
            <OaCloseBold size={20} />
          </DialogClose>
        </div>

        {step === 'chooser' && (
          <>
            {/*
              max-w-[746px] 的列 —— 两个写一层会把列压成 634,卡就不是 369 了。
            */}
            <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pb-5 md:px-14">
              <div className="flex w-full max-w-[746px] flex-col gap-3 md:gap-5">
                <div className="hidden flex-col gap-1 text-center md:flex">
                  <DialogTitle className="font-display mx-auto w-fit bg-[linear-gradient(to_right,#ffffff_0%,#fb23c2_100%)] bg-clip-text text-[28px] leading-8 font-semibold text-transparent">
                    Create World
                  </DialogTitle>
                  <DialogDescription className="text-center text-[13px] leading-5 text-[#b0b4ba]">
                    ✨ Create a 3D world to generate consistent backgrounds for
                    video storytelling.
                  </DialogDescription>
                </div>

                <p className="text-[12px] leading-4 text-[#696e77] md:hidden">
                  ✨ Create a 3D world to generate consistent backgrounds for
                  video storytelling.
                </p>

                <div className="flex flex-col gap-2 md:flex-row">
                  {CREATE_PATHS.map((path) => {
                    const Badge = path.badge;
                    return (
                      <button
                        key={path.key}
                        type="button"
                        data-testid={`world-create-path-${path.key}`}
                        onClick={() => setStep(path.key)}
                        className="flex flex-1 cursor-pointer flex-row items-center gap-3 rounded-[16px] border border-[rgba(214,225,255,0.02)] bg-[rgba(216,244,246,0.04)] px-4 py-3.5 text-left transition-colors hover:bg-[rgba(221,234,248,0.08)] md:min-h-[207px] md:flex-col md:items-center md:justify-center md:gap-3 md:pt-5 md:pb-6 md:text-center"
                      >
                        <span className="relative block h-[46px] w-[60px] shrink-0 md:h-20 md:w-full">
                          <span className="relative mx-auto block h-[46px] w-[60px] md:h-[76px] md:w-[100px]">
                            {path.art}
                            <span className="absolute right-0 bottom-0 z-10 flex size-5 items-center justify-center rounded-full bg-[#fb23c2] shadow-[0_2px_8px_rgba(0,0,0,0.4)] md:size-7">
                              <Badge className="size-[10px] text-white md:size-[14px]" />
                            </span>
                          </span>
                        </span>
                        <span className="flex flex-col gap-0.5 md:gap-1">
                          <span className="text-[14px] leading-5 font-semibold text-white md:text-[15px] md:leading-[22px]">
                            {path.title}
                          </span>
                          <span className="text-[12px] leading-4 text-[#696e77] md:leading-[18px]">
                            {path.subtitle}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/*
                  Explore 42 格 —— 点一格不是「拿它当模板重建」,而是直接
                  **同页覆盖层进去漫游**(弹框随之关掉),所以这里报的是
                  onEnterTemplate,与右侧 Templates 视图的 Enter 同一条路,
                */}
                {templates.length > 0 && (
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center md:justify-center">
                      <p className="text-[14px] leading-5 text-[#b0b4ba]">
                        Explore lqwart World
                      </p>
                    </div>
                    <div
                      data-testid="world-create-explore-grid"
                      className="grid grid-cols-2 gap-1 md:grid-cols-4"
                    >
                      {templates.map((template) => (
                        <button
                          key={template.id}
                          type="button"
                          data-testid="world-create-explore-card"
                          aria-label={`Enter ${template.name}`}
                          onClick={() => {
                            onOpenChange(false);
                            softReset();
                            onEnterTemplate?.(template);
                          }}
                          className="group cursor-pointer"
                        >
                          <span className="block overflow-hidden rounded-[8px] ring-1 ring-[rgba(211,237,248,0.11)] transition-all group-hover:ring-2 group-hover:ring-[#fb23c2]">
                            {/* eslint-disable-next-line @next/next/no-img-element -- 装饰缩略图 */}
                            <img
                              src={template.poster}
                              alt={template.name}
                              loading="lazy"
                              decoding="async"
                              className="aspect-[146/85] w-full object-cover"
                            />
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {(step === 'describe' || step === 'image') && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-[8px] pb-[8px]">
            <DialogDescription className="sr-only">
              {step === 'describe'
                ? 'Describe the world you want to generate.'
                : 'Upload up to four images and optionally describe the world.'}
            </DialogDescription>
            <div className="flex min-h-0 flex-1 flex-col gap-[4px]">
              {step === 'image' ? (
                <>
                  {/* 图区面板:rounded-[16px] p-[4px],内容按张数三态。 */}
                  <div className="flex min-h-0 flex-1 flex-col overflow-clip rounded-[16px] border border-white/[0.08] bg-[#101113] p-[4px]">
                    <div className="min-h-0 flex-1">
                      {images.length === 0 ? (
                        /* —— 0 张:拼贴插画空态(整块可点/可拖放)—— */
                        <div
                          role="button"
                          tabIndex={0}
                          data-testid="world-image-empty"
                          onClick={() => openUpload()}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              openUpload();
                            }
                          }}
                          {...dropHandlers}
                          className={cn(
                            'relative flex h-full cursor-pointer flex-col items-center justify-center gap-[28px] overflow-clip rounded-[12px] border p-[8px]',
                            dragOver
                              ? 'border-[#fb23c2]'
                              : 'border-[rgba(214,225,255,0.04)]'
                          )}
                        >
                          <div className="absolute inset-0 bg-[#101112]" />
                          <div className="absolute inset-0 bg-[#090a0a]" />
                          <div
                            className="absolute inset-0 bg-cover bg-center opacity-40"
                            style={{
                              backgroundImage: `url(${WORLD_CREATE_EMPTY.background})`,
                            }}
                          />
                          <div className="relative z-10 h-[153px] w-[306px] shrink-0 overflow-clip rounded-[14px]">
                            <div className="absolute top-[26px] left-[107px]">
                              <div className="rotate-[7.41deg]">
                                <div className="h-[103px] w-[155px] overflow-hidden rounded-[12px]">
                                  {/* eslint-disable-next-line @next/next/no-img-element -- 装饰图 */}
                                  <img
                                    src={WORLD_CREATE_EMPTY.collageA}
                                    alt=""
                                    width={155}
                                    height={103}
                                    className="size-full object-cover"
                                  />
                                </div>
                              </div>
                            </div>
                            <div className="absolute top-[79px] left-[56px]">
                              <div className="-rotate-[8.64deg]">
                                <div className="h-[60px] w-[61px] overflow-hidden rounded-[12px] border-2 border-white">
                                  {/* eslint-disable-next-line @next/next/no-img-element -- 装饰图 */}
                                  <img
                                    src={WORLD_CREATE_EMPTY.collageB}
                                    alt=""
                                    width={61}
                                    height={60}
                                    className="size-full object-cover"
                                  />
                                </div>
                              </div>
                            </div>
                            <ArrowRight className="absolute top-[50px] left-[78px] size-[22px] text-white" strokeWidth={2.5} aria-hidden />
                          </div>
                          <div className="relative z-10 flex max-w-[518px] flex-col items-center gap-[4px] text-center">
                            <p className="text-[13px] leading-5 font-medium text-white">
                              Add images (up to 4)
                            </p>
                            <p className="text-[12px] leading-4 font-medium tracking-[0.05px] text-[rgba(214,225,255,0.5)]">
                              <span className="md:hidden">Tap to upload</span>
                              <span className="hidden md:inline">
                                Drag and drop to upload
                              </span>
                            </p>
                          </div>
                          <div className="relative z-10 flex items-start gap-1">
                            <button
                              type="button"
                              data-testid="world-upload-image"
                              disabled={uploading}
                              onClick={(event) => {
                                event.stopPropagation();
                                openUpload();
                              }}
                              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] bg-white/[0.08] px-3 text-[13px] font-medium text-[#d6dbe0] transition-colors hover:bg-white/[0.14] disabled:opacity-45"
                            >
                              {uploading ? (
                                <Loader2 size={16} className="animate-spin" />
                              ) : (
                                <OaUploadArrow size={16} />
                              )}
                              Upload image
                            </button>
                            <button
                              type="button"
                              data-testid="world-image-history"
                              onClick={(event) => {
                                event.stopPropagation();
                                setHistoryTarget('views');
                              }}
                              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] bg-white/[0.08] px-3 text-[13px] font-medium text-[#d6dbe0] transition-colors hover:bg-white/[0.14]"
                            >
                              <OaClockBold size={16} />
                              Image history
                            </button>
                          </div>
                        </div>
                      ) : images.length === 1 ? (
                        /* —— 1 张:大预览(同图模糊铺底)+ 右侧 Add views 槽 —— */
                        <div
                          className="flex h-full w-full flex-col gap-[2px] md:flex-row"
                          {...dropHandlers}
                        >
                          <div className="relative flex min-h-[200px] min-w-0 flex-1 overflow-clip rounded-[24px] border border-[rgba(214,225,255,0.04)] p-[8px] md:min-h-0">
                            <div className="absolute inset-0 rounded-[24px] bg-[#101112]" />
                            <div className="absolute inset-0 rounded-[24px] bg-[#090a0a]" />
                            <div
                              className="absolute inset-0 rounded-[24px] bg-cover bg-center opacity-40"
                              style={{
                                backgroundImage: `url(${WORLD_CREATE_EMPTY.background})`,
                              }}
                            />
                            <div
                              className="relative h-full w-full"
                              data-testid="world-main-image"
                            >
                              <FilledImageCell
                                url={images[0]}
                                onReplace={() => openUpload(0)}
                                onRemove={() => setImages([])}
                              />
                            </div>
                          </div>
                          <div className="min-h-[120px] w-full shrink-0 md:h-full md:w-[220px]">
                            <AddViewsSlot
                              label="Add views (up to 3)"
                              rounded="rounded-[24px]"
                              uploading={uploading}
                              onAdd={() => openUpload()}
                              onHistory={() => setHistoryTarget('views')}
                            />
                          </div>
                        </div>
                      ) : (
                        /* —— ≥2 张:Front/Right/Back/Left 四格视角栅格 —— */
                        <div
                          data-testid="world-view-grid"
                          className="grid h-full grid-cols-2 gap-[2px] p-[4px] md:grid-cols-4"
                          {...dropHandlers}
                        >
                          {VIEW_DIRECTIONS.map((direction, index) => {
                            const url = images[index];
                            return (
                              <div
                                key={direction}
                                className="aspect-square md:aspect-auto md:h-full"
                              >
                                {url ? (
                                  <FilledImageCell
                                    url={url}
                                    direction={direction}
                                    hideDirection={autoLayout}
                                    onReplace={() => openUpload(index)}
                                    onRemove={() =>
                                      setImages((prev) =>
                                        prev.filter((_, i) => i !== index)
                                      )
                                    }
                                  />
                                ) : (
                                  <AddViewsSlot
                                    label="Add views"
                                    rounded="rounded-[12px]"
                                    uploading={
                                      uploading && index === images.length
                                    }
                                    onAdd={() => openUpload()}
                                    onHistory={() => setHistoryTarget('views')}
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {multi && (
                    <div
                      data-testid="world-auto-layout"
                      className="flex shrink-0 items-center justify-between px-[12px] py-[8px] md:px-0 md:py-0"
                    >
                      <div className="flex items-center gap-[4px] md:justify-center md:py-[8px] md:pr-[12px] md:pl-[8px]">
                        <span className="text-[13px] leading-5 font-medium text-white md:hidden">
                          Auto Layout
                        </span>
                        <span
                          title="Use Auto Layout when all the images show the same location."
                          className="inline-flex shrink-0"
                        >
                          <OaInfoCircleBold
                            size={12}
                            className="text-[#9ba1a6]"
                          />
                        </span>
                        <span className="hidden text-[12px] leading-4 tracking-[0.05px] text-[#9ba1a6] md:inline">
                          Turn on Auto Layout if you&apos;re creating a world
                          with images of the same place.
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center md:justify-center md:gap-[10px] md:rounded-[10px] md:p-[8px]">
                        <span className="hidden text-[13px] leading-5 font-medium whitespace-nowrap text-white md:inline">
                          Auto Layout
                        </span>
                        {ratioMismatch ? (
                          <span
                            title="Images must be the same aspect ratio for Auto Layout"
                            className="inline-flex cursor-help"
                          >
                            <Switch checked={false} disabled tabIndex={-1} />
                          </span>
                        ) : (
                          <Switch
                            checked={autoLayout}
                            onCheckedChange={setAutoLayout}
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {/*
                    multi_image 提交体根本不带 prompt);多图换成禁用横幅,
                    不再让用户填一段其实不会生效的描述。
                  */}
                  {images.length === 1 && (
                    <div className="flex shrink-0 cursor-text flex-col rounded-[16px] border border-white/[0.08] bg-[#101113] px-[12px] pt-[8px] pb-[2px]">
                      <PromptEditor
                        value={prompt}
                        onChange={setPrompt}
                        placeholder="Extra details (optional)"
                        ariaLabel="Describe the world"
                        minHeight={60}
                        testId="world-image-caption"
                        className="text-[13px] leading-5 text-white"
                      />
                      <button
                        type="button"
                        aria-label="Clear Prompt"
                        disabled={prompt.length === 0}
                        onClick={() => setPrompt('')}
                        className="-ml-1 flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-[#5c6166] transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
                      >
                        <OaTrashBold size={14} />
                      </button>
                    </div>
                  )}
                  {multi && (
                    <div className="relative h-[80px] shrink-0 overflow-hidden rounded-[16px] bg-[#101113]">
                      <div className="absolute inset-0 bg-black/30 backdrop-blur-[20px]" />
                      <div className="relative flex h-full items-center justify-center gap-[6px] px-[12px]">
                        <OaInfoCircleBold
                          size={16}
                          className="shrink-0 text-[#9ba1a6]"
                        />
                        <span className="text-center text-[14px] leading-5 font-medium tracking-[-0.03px] text-[#9ba1a6]">
                          Text input is not available when using more than one
                          image
                        </span>
                      </div>
                    </div>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(event) => {
                      void uploadFiles(event.target.files);
                      event.target.value = '';
                    }}
                  />
                </>
              ) : (
                /* —— describe 步:渐变底大 prompt 框 + 工具条 —— */
                <div
                  className={cn(
                    'flex flex-col overflow-clip rounded-[16px] border border-white/[0.08] bg-[#101113] p-[4px]',
                    samplesOpen
                      ? 'shrink-0 md:min-h-0 md:flex-1'
                      : 'min-h-0 flex-1'
                  )}
                >
                  <div className="flex min-h-0 flex-1 flex-col rounded-[12px] bg-[linear-gradient(180deg,#16181A_0%,#101112_50%,#16181A_100%)]">
                    <div className="min-h-0 flex-1 overflow-y-auto p-4">
                      <PromptEditor
                        value={prompt}
                        onChange={setPrompt}
                        placeholder="e.g. a desert canyon at sunrise with a hidden temple"
                        ariaLabel="Describe your world"
                        minHeight={120}
                        testId="world-describe-input"
                        className="text-[14px] leading-5 text-white"
                      />
                    </div>

                    {/*
                      WORLD_TEMPLATES.slice(0,4)),点卡把 caption 灌进
                      prompt —— 不再是随机填死数组。
                    */}
                    {samplesOpen && sampleTemplates.length > 0 && (
                      <div
                        id="create-world-prompt-samples"
                        className="shrink-0 rounded-[16px] bg-[#1b1d1f] p-[4px] shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]"
                      >
                        <div className="flex gap-[4px]">
                          {sampleTemplates.map((template) => (
                            <button
                              key={template.id}
                              type="button"
                              data-testid="world-prompt-sample"
                              onClick={() => {
                                setPrompt(template.prompt);
                                setSamplesOpen(false);
                              }}
                              className="group flex flex-1 cursor-pointer flex-col gap-[8px] rounded-[12px] bg-[#101113] p-[12px] transition-colors hover:bg-white/[0.06]"
                            >
                              <span className="flex items-center gap-[4px]">
                                <span className="line-clamp-2 h-[32px] flex-1 text-left text-[12px] leading-4 font-semibold tracking-[0.05px] text-white">
                                  {template.name}
                                </span>
                                <span className="flex shrink-0 items-center justify-center rounded-full bg-white/[0.08] p-[6px]">
                                  <OaArrowOutwardBold
                                    size={12}
                                    className="text-[#9ba1a6]"
                                  />
                                </span>
                              </span>
                              <span className="line-clamp-3 h-[48px] text-left text-[12px] leading-4 tracking-[0.05px] text-[#b0b4ba]">
                                {template.prompt}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex shrink-0 items-center px-[8px] py-[8px]">
                      <div className="flex items-center gap-[4px]">
                        <button
                          type="button"
                          data-testid="world-prompt-samples"
                          aria-expanded={samplesOpen}
                          aria-controls="create-world-prompt-samples"
                          onClick={() => setSamplesOpen((prev) => !prev)}
                          className={cn(
                            'flex cursor-pointer items-center gap-[6px] rounded-[8px] px-[10px] py-[8px] transition-colors hover:bg-white/[0.06]',
                            samplesOpen && 'bg-white/[0.08]'
                          )}
                        >
                          <OaMessageTextBold size={16} className="text-white" />
                          <span className="hidden text-[13px] leading-5 font-medium text-white md:inline-block">
                            Prompt samples
                          </span>
                        </button>
                        <button
                          type="button"
                          data-testid="world-image-to-prompt"
                          onClick={() => setI2p({ ...I2P_CLOSED, open: true })}
                          className="flex cursor-pointer items-center gap-[6px] rounded-[8px] px-[10px] py-[8px] transition-colors hover:bg-white/[0.06]"
                        >
                          <OaScan size={16} className="text-white" />
                          <span className="hidden text-[13px] leading-5 font-medium text-white md:inline-block">
                            Image to prompt
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label="Clear Prompt"
                          disabled={prompt.length === 0}
                          onClick={() => setPrompt('')}
                          className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
                        >
                          <OaTrashBold size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {footer}
              {error && (
                <p className="shrink-0 text-center text-[12px] text-[#ff7a7a]">
                  {error}
                </p>
              )}
            </div>
          </div>
        )}

        {step === 'pano' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-[8px] pb-[8px]">
            <DialogDescription className="sr-only">
              Preview and refine the 360° panorama, then build the 3D world.
            </DialogDescription>
            <div className="flex gap-4 pt-1">
              <div className="min-w-0 flex-1">
                <div className="relative h-[300px] overflow-hidden rounded-[14px] bg-[#0c0d0f]">
                  {panoUrl && !panoShownBusy ? (
                    <PanoViewer src={panoUrl} className="size-full" />
                  ) : (
                    <div className="flex size-full flex-col items-center justify-center gap-3 text-[#9ba1a6]">
                      <Loader2 size={22} className="animate-spin" />
                      <span className="text-[13px]">
                        Generating your 360° panorama… ({PANO_ETA_LABEL})
                      </span>
                      {panoSlow && (
                        <span
                          data-testid="world-slow-hint"
                          className="max-w-[420px] px-4 text-center text-[12px] text-[#9ba1a6]"
                        >
                          {SLOW_DIALOG_HINT}
                        </span>
                      )}
                    </div>
                  )}
                  {panoUrl && !panoShownBusy && (
                    <span className="absolute top-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white/80">
                      Drag to look around
                    </span>
                  )}
                </div>

                {panoUrl && !panoBusy && !sceneBusy && !sceneDone && (
                  <div className="mt-3 flex items-center gap-2">
                    <input
                      data-testid="world-edit-pano-input"
                      value={editPrompt}
                      onChange={(e) => setEditPrompt(e.target.value)}
                      placeholder="Describe what to change in the panorama…"
                      className="h-10 min-w-0 flex-1 rounded-[10px] border border-white/[0.08] bg-[#101113] px-3 text-[13px] text-white outline-none placeholder:text-[#696e77]"
                    />
                    <button
                      type="button"
                      data-testid="world-edit-pano"
                      disabled={editPrompt.trim().length === 0}
                      onClick={() => {
                        const instruction = editPrompt;
                        setEditPrompt('');
                        void submitPano(
                          {
                            prompt: instruction,
                            imageUrls: panoUrl ? [panoUrl] : undefined,
                          },
                          { target: entity, autoBuild: false }
                        );
                      }}
                      className="h-10 shrink-0 cursor-pointer rounded-[10px] bg-[#2a2c30] px-3.5 text-[13px] font-semibold text-white hover:bg-[#37393e] disabled:opacity-45"
                    >
                      Edit Pano ✦{models.pano?.credits ?? '—'}
                    </button>
                  </div>
                )}

                {/* 建 3D:pano 就绪才亮;building 时显示进度;done 给入口。 */}
                <div className="mt-3">
                  {sceneDone ? (
                    <button
                      type="button"
                      data-testid="world-open-cam"
                      onClick={() => {
                        onOpenChange(false);
                        const worldId = entity?.id ?? '';
                        softReset();
                        router.push(
                          `/suite/3d-world-cam?world=${encodeURIComponent(worldId)}`
                        );
                      }}
                      className="flex w-full cursor-pointer flex-col items-center rounded-[12px] bg-[#fb23c2] py-2.5 text-white hover:bg-[#e01fae]"
                    >
                      <span className="text-[14px] font-semibold">
                        World ready — open 3D World Cam
                      </span>
                    </button>
                  ) : sceneBusy || (panoShownBusy && inflightAutoBuild) ? (
                    <div className="flex w-full flex-col items-center rounded-[12px] bg-[#a3208f]/40 py-2.5 text-white">
                      <span className="flex items-center gap-2 text-[14px] font-semibold">
                        <Loader2 size={14} className="animate-spin" />
                        Building your 3D world… (~5 min)
                      </span>
                      {/* 3D 已提交才真安全(reconcileWorlds 补账);全景阶段关窗只落草稿。 */}
                      <span
                        data-testid="world-build-hint"
                        className="text-[11px] text-white/60"
                      >
                        {sceneBusy
                          ? 'Safe to close — it keeps building in your library.'
                          : 'Closing now only saves the pano as a World Draft — the 3D build won’t start.'}
                      </span>
                      {sceneSlow && (
                        <span
                          data-testid="world-slow-hint"
                          className="px-4 pt-1 text-center text-[11px] text-white/60"
                        >
                          {SLOW_DIALOG_HINT}
                        </span>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-testid="world-create-3d-go"
                      disabled={
                        !panoUrl || panoBusy || !models.scene || !entity
                      }
                      onClick={() => void submitScene()}
                      className="flex w-full cursor-pointer flex-col items-center rounded-[12px] bg-[#fb23c2] py-2.5 text-white transition-colors hover:bg-[#e01fae] disabled:cursor-not-allowed disabled:bg-[#a3208f] disabled:text-white/60"
                    >
                      <span className="text-[14px] font-semibold">
                        Create 3D World ✦{models.scene?.credits ?? '—'}
                      </span>
                      <span className="text-[11px] text-white/60">
                        Estimated time: ~5 min
                      </span>
                    </button>
                  )}
                </div>

                {error && (
                  <p className="mt-3 text-center text-[12px] text-[#ff7a7a]">
                    {error}
                  </p>
                )}
              </div>

              <StepRail
                stage={
                  sceneDone
                    ? 'done'
                    : sceneBusy
                      ? 'scene'
                      : panoUrl
                        ? 'refine'
                        : 'pano'
                }
              />
            </div>
          </div>
        )}
      </DialogContent>

      {/*
        Choose from History 走自己的一层 Radix Dialog(嵌 embedded 模式的历史选择器,
        kit-dialogs 同款):Esc / 遮罩只关最上面这一层,不会把整个 Create World 弹窗
        连带 prompt / images / 种子一起收掉;几何也是居中模态,不再是贴在大弹窗
        内角的 800px 内联面板。'views' 加视角图,'i2p' 给 Image to prompt 选图。
      */}
      <Dialog
        open={historyTarget !== null}
        onOpenChange={(next) => {
          if (!next) setHistoryTarget(null);
        }}
      >
        <DialogContent
          data-testid="world-history-dialog"
          className="max-w-[840px] gap-0 rounded-[16px] border-[rgba(214,225,255,0.1)] bg-[#17181a] p-4 text-[#edeef0] sm:max-w-[840px]"
        >
          <DialogTitle className="text-[16px] font-semibold">
            Choose from History
          </DialogTitle>
          <DialogDescription className="sr-only">
            Pick an image from your history.
          </DialogDescription>
          <div className="mt-3 flex h-[min(620px,70vh)] min-h-0 flex-col">
            <ImageHistoryDialog
              open
              embedded
              onClose={() => setHistoryTarget(null)}
              onPick={(src) => {
                if (historyTarget === 'i2p') {
                  void runImageToPrompt(src);
                } else {
                  setImages((prev) =>
                    prev.includes(src) || prev.length >= 4
                      ? prev
                      : [...prev, src]
                  );
                }
                setHistoryTarget(null);
              }}
              selectedUrls={historyTarget === 'i2p' ? [i2p.image] : images}
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* Image to prompt(复用 image-suite 的受控模态;识别结果写回 prompt)。 */}
      <ImageToPromptDialog
        open={i2p.open}
        image={i2p.image}
        text={i2p.text}
        loading={i2p.loading}
        uploading={i2p.uploading}
        error={i2p.error}
        onUploadFiles={(files) => void i2pUpload(files)}
        onPickFromHistory={() => setHistoryTarget('i2p')}
        onUsePrompt={() => {
          if (i2p.text) setPrompt(i2p.text);
          setI2p(I2P_CLOSED);
        }}
        onClose={() => {
          setI2p(I2P_CLOSED);
          if (historyTarget === 'i2p') setHistoryTarget(null);
        }}
      />

      {/*
        是 864 宽 / 圆角 16 / bg #121314 / 描边 rgba(211,237,248,.11),顶栏 54px
        带下边框、标题只有 14px medium(不是 Create 那边的 28px 渐变)。
        2026-08-24 逐项实读。
      */}
      {WORLD_TUTORIAL_VIDEO_URL && (
        <Dialog open={tutorialOpen} onOpenChange={setTutorialOpen}>
          <DialogContent
            showCloseButton={false}
            data-testid="world-tutorial-dialog"
            className="flex w-[calc(100%-32px)] max-w-[864px] flex-col gap-0 overflow-hidden rounded-[16px] border-[rgba(211,237,248,0.11)] bg-[#121314] p-0 text-[#edeef0] shadow-xl sm:max-w-[864px]"
          >
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[rgba(211,237,248,0.11)] px-4 py-3">
              <DialogTitle className="min-w-0 flex-1 truncate text-[14px] leading-[21px] font-medium text-white">
                World Studio Tutorial
              </DialogTitle>
              <DialogClose
                aria-label="Close"
                data-testid="world-tutorial-close"
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-white transition-colors hover:bg-[rgba(221,234,248,0.08)]"
              >
                <OaCloseBold size={16} />
              </DialogClose>
            </div>
            <DialogDescription className="sr-only">
              Video tutorial for World Studio
            </DialogDescription>
            <div className="w-full px-3 py-3">
              <div className="relative aspect-video w-full overflow-hidden rounded-[4px] bg-black">
                <iframe
                  src={WORLD_TUTORIAL_VIDEO_URL}
                  title="World Studio Tutorial"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="absolute inset-0 size-full border-0"
                />
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Dialog>
  );
}
