'use client';

/**
 * 场景参考生成器(VFX 的 `Create with AI`;2026-09-01 批④,LQW-142 改版)。
 *
 * - 宽 700 的面板,头部只有标题 + 关闭钮;
 * - 视频播放区(16:9,object-contain,点击播放 / 暂停);
 * - 时间轴行:20×20 Play 圆钮 + 帧条(24 张 34×34 缩略 + 2px 播放头,
 *   overflow-clip)+ 右对齐 11px 帧号 `Frame{n}(0-{N})`;
 * - 描述卡:当前帧卡 `@Frame{n}`、已附参考卡(@ 引用帧 / 追加图)、
 *   `Image` 追加卡;textarea 里敲 `@` 出引用帧浮层;
 * - 底行:模型下拉(向上展开)+ Generate(带价)。
 *
 * 提交成功即把 jobId 交给宿主(onSubmitted)并关闭 —— 跟单与回填由宿主在
 *
 * LQW-105 定下、这里保持的:
 * - 提交键 `create-image:{规范 id}`,模型表由宿主页从生图目录传进来(价签
 *   credits、参考上限 refImagesMax 同源,不写死数字);
 * - 帧必取:底帧 = 当前时刻那一帧,取不到报 Could not capture frame,不回落
 *   纯文生图;imageUrls 与 visualReferences 同序同值,底帧在首位;
 * - 画幅按视频宽高比取十档表里对数距离最近的一档;gpt-image-2 带 quality low(LQW-213,原 auto 会按最高档实扣)。
 * - 价签按提交体取档(LQW-220):gpt-image-2 按 Quality 分档计价,Generate 上的数 =
 *   creditsForVariant(模型, billingVariantOf(本对话框送的计价字段)),与内核实扣同一只。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ChevronDown, Loader2, Pause, Play, Plus, X } from 'lucide-react';
import { toast } from 'sonner';

import { creationFormId } from '@/config/tools/form-id';
import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';
import { EnhanceIcon } from '@/shared/blocks/image-suite/suite-icons';
import {
  billingVariantOf,
  creditsForVariant,
} from '@/shared/models/price-variant';

const FRAME_COUNT = 24;

const FALLBACK_FPS = 24;

/**
 * 宿主传进来的一条生图模型(服务端生图目录的投影):slug = 规范 id
 * (= 生图表单键的模型段),credits = model_price 现行价(张数恒为 1),
 * refImagesMax = 目录的参考图总上限(底帧占一张)。
 *
 * refImagesMax 在类型上可缺:中间层 workbench 的 prop 类型只声明了前三项
 * (运行时整条透传);真缺时按「只有底帧、不能再附」处理,不自带数字。
 */
export interface SceneRefModel {
  slug: string;
  name: string;
  credits: number;
  /**
   * 分档价(LQW-220,生图目录的 creditsByVariant 原样透传;gpt-image-2 的
   * `~low` / `~medium` / `~high`)。缺省 = 一口价,价签就是 credits。
   */
  creditsByVariant?: Record<string, number>;
  refImagesMax?: number;
}

/**
 * 本对话框提交体里决定计价档的字段:gpt-image-2 显式送 quality low(LQW-213:
 * 不送 / auto 由端点按默认 high 出图,内核按最贵档实扣);其余模型不送。
 * 提交体与价签都摊这一份。
 */
export function sceneRefPricingInput(slug: string): { quality?: string } {
  return slug === 'gpt-image-2' ? { quality: 'low' } : {};
}

/** Generate 上的价 = 这一单的实扣(张数恒为 1)。 */
export function sceneRefCredits(model: SceneRefModel): number {
  return creditsForVariant(
    model,
    billingVariantOf(sceneRefPricingInput(model.slug))
  );
}

/** 可选参考上限 = 目录总上限 − 底帧那一张。 */
export function sceneRefOptionalLimit(model: SceneRefModel): number {
  return Math.max(0, (model.refImagesMax ?? 1) - 1);
}

/** 描述卡里的一张已附参考(@ 引用帧 或 追加图)。 */
interface SceneRefAttachment {
  kind: 'frame' | 'image';
  /** 卡上与 prompt 里的引用名(`@Frame12` / `@Image1`)。 */
  label: string;
  url: string;
  thumb: string;
}

const SCENE_REF_ASPECT_RATIOS = [
  '21:9',
  '16:9',
  '3:2',
  '4:3',
  '5:4',
  '1:1',
  '4:5',
  '3:4',
  '2:3',
  '9:16',
] as const;

/** 视频宽高 → 十档里 |ln(视频比 ÷ 档位比)| 最小的那档;尺寸无效时 1:1。 */
export function nearestSceneRefAspectRatio(
  width: number,
  height: number
): string {
  if (!(width > 0) || !(height > 0)) return '1:1';
  const target = Math.log(width / height);
  let best: string = SCENE_REF_ASPECT_RATIOS[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const ratio of SCENE_REF_ASPECT_RATIOS) {
    const [w, h] = ratio.split(':').map(Number);
    const distance = Math.abs(target - Math.log(w / h));
    if (distance < bestDistance) {
      best = ratio;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * 之前,图卡追加到末尾 —— 结果恒为「帧在前、图在后」。
 */
function insertAttachment(
  list: readonly SceneRefAttachment[],
  next: SceneRefAttachment
): SceneRefAttachment[] {
  if (next.kind === 'image') return [...list, next];
  const firstImage = list.findIndex((entry) => entry.kind === 'image');
  if (firstImage < 0) return [...list, next];
  return [...list.slice(0, firstImage), next, ...list.slice(firstImage)];
}

/** 画布 → Blob(toBlob 抛错或给空都回 null)。 */
function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.95);
    } catch {
      resolve(null);
    }
  });
}

/** 上传一张图,回媒体域 URL;失败回 null。键名是 **files**(upload-image 契约)。 */
async function uploadImageFile(file: File): Promise<string | null> {
  try {
    const form = new FormData();
    form.append('files', file);
    const res = await fetch('/api/storage/upload-image', {
      method: 'POST',
      body: form,
    });
    const payload = (await res.json()) as { data?: { urls?: string[] } };
    return payload.data?.urls?.[0] ?? null;
  } catch {
    return null;
  }
}

export function SceneRefDialog({
  videoUrl,
  models,
  requireAuth,
  onRequireAuth,
  onClose,
  onSubmitted,
}: {
  /** 源视频(没传时播放区显示 No video loaded,Generate 灰)。 */
  videoUrl: string | null;
  /**
   * 可选生图模型(宿主按 Nano Banana Pro / Nano Banana 2 / GPT Image 2 的
   * 顺序从目录取,查不到的少那一条);默认第一条。没传 / 空表 = 对话框
   * 照开,Generate 灰且不出数字。
   */
  models?: readonly SceneRefModel[] | null;
  /** 未登录 —— 提交前先弹登录(生成真扣积分)。 */
  requireAuth: boolean;
  onRequireAuth: () => void;
  onClose: () => void;
  /** 提交被受理:把 jobId 交给宿主(宿主关对话框、在 Target Look 槽跟单)。 */
  onSubmitted: (jobId: string) => void;
}) {
  const modelList = models ?? [];
  const [modelSlug, setModelSlug] = useState<string | null>(
    modelList[0]?.slug ?? null
  );
  const activeModel =
    modelList.find((entry) => entry.slug === modelSlug) ??
    modelList[0] ??
    null;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const playerRef = useRef<HTMLVideoElement | null>(null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [videoSize, setVideoSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [thumbs, setThumbs] = useState<(string | null)[]>([]);

  const [prompt, setPrompt] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  /** @ 浮层:记下 `@` 在 prompt 里的下标;null = 关。 */
  const [mentionAt, setMentionAt] = useState<number | null>(null);
  const [attachments, setAttachments] = useState<SceneRefAttachment[]>([]);
  const [attaching, setAttaching] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const idempotencyRef = useRef<string | null>(null);

  const fps = FALLBACK_FPS;
  const lastFrame =
    duration > 0 ? Math.max(0, Math.ceil(duration * fps) - 1) : 0;
  const currentFrame = Math.min(lastFrame, Math.floor(currentTime * fps));
  const currentLabel = `@Frame${currentFrame}`;
  const currentThumb =
    duration > 0
      ? (thumbs[
          Math.min(
            FRAME_COUNT - 1,
            Math.floor((currentTime / duration) * FRAME_COUNT)
          )
        ] ?? null)
      : null;

  const optionalLimit = activeModel ? sceneRefOptionalLimit(activeModel) : 0;
  const limitReached = attachments.length >= optionalLimit;

  /*
   * 帧条缩略:另起一个离屏 <video> 串行 seek(并发 seek 只会得到最后一帧,
   * grab-frame-dialog 的老经验),每格画进 160 宽的缩略 canvas。
   */
  useEffect(() => {
    if (!videoUrl) return;
    let alive = true;
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.preload = 'auto';
    video.src = corsSafeUrl(videoUrl);
    const canvas = document.createElement('canvas');

    const seekTo = (t: number) =>
      new Promise<void>((resolve) => {
        const done = () => {
          video.removeEventListener('seeked', done);
          resolve();
        };
        video.addEventListener('seeked', done);
        video.currentTime = t;
      });

    video.addEventListener(
      'loadedmetadata',
      () => {
        void (async () => {
          const total = video.duration;
          if (!Number.isFinite(total) || total <= 0 || !alive) return;
          const stops = Array.from(
            { length: FRAME_COUNT },
            (_, i) => (total * i) / FRAME_COUNT
          );
          setThumbs(Array.from({ length: FRAME_COUNT }, () => null));
          const ratio = video.videoWidth / Math.max(1, video.videoHeight);
          canvas.width = 160;
          canvas.height = Math.max(1, Math.round(160 / Math.max(0.1, ratio)));
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          for (let i = 0; i < stops.length; i += 1) {
            if (!alive) return;
            await seekTo(stops[i]);
            try {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const data = canvas.toDataURL('image/jpeg', 0.7);
              if (!alive) return;
              setThumbs((prev) => {
                const next = [...prev];
                next[i] = data;
                return next;
              });
            } catch {
              // 画布被污染(CORS 副本没带 ACAO):帧条停在占位;提交时取帧
              // 同样会失败并报 Could not capture frame。
              return;
            }
          }
        })();
      },
      { once: true }
    );
    return () => {
      alive = false;
      setThumbs([]);
      video.removeAttribute('src');
      video.load();
    };
  }, [videoUrl]);

  /* 下拉:点外面 / Esc 收起。 */
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const togglePlay = () => {
    const video = playerRef.current;
    if (!video) return;
    if (video.paused) {
      void Promise.resolve(video.play()).catch(() => undefined);
    } else {
      video.pause();
    }
  };

  const seek = useCallback(
    (t: number) => {
      const video = playerRef.current;
      if (!video || !(duration > 0)) return;
      const clamped = Math.min(Math.max(0, t), duration);
      video.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration]
  );

  const onStripPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!(rect.width > 0)) return;
    seek(((event.clientX - rect.left) / rect.width) * duration);
  };

  const onStripKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = 1 / fps;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      seek(currentTime + step);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      seek(currentTime - step);
    }
  };

  /**
   * ({quality:.95}))。画布被污染 / toBlob 给空都回 null。
   */
  const captureCurrentFrame = useCallback(async (): Promise<Blob | null> => {
    const video = playerRef.current;
    if (!video || !(video.videoWidth > 0) || !(video.videoHeight > 0)) {
      return null;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0);
      return await canvasBlob(canvas);
    } catch {
      return null;
    }
  }, []);

  /** 当前帧作为 @ 引用帧卡附上(同名卡已在就不重复)。 */
  const attachCurrentFrame = async () => {
    const label = currentLabel;
    if (attachments.some((entry) => entry.label === label)) return;
    if (limitReached) {
      toast.error('Reference limit reached for this model');
      return;
    }
    setAttaching(true);
    try {
      const blob = await captureCurrentFrame();
      const url = blob
        ? await uploadImageFile(
            new File([blob], `scene-ref-${label.slice(1)}.jpg`, {
              type: 'image/jpeg',
            })
          )
        : null;
      if (!url) {
        toast.error('Failed to attach frame reference');
        return;
      }
      setAttachments((prev) =>
        prev.some((entry) => entry.label === label)
          ? prev
          : insertAttachment(prev, {
              kind: 'frame',
              label,
              url,
              thumb: currentThumb ?? url,
            })
      );
    } finally {
      setAttaching(false);
    }
  };

  const pickMention = () => {
    const at = mentionAt;
    setMentionAt(null);
    if (at === null) return;
    const insert = `${currentLabel} `;
    const next = `${prompt.slice(0, at)}${insert}${prompt.slice(at + 1)}`;
    setPrompt(next);
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(at + insert.length, at + insert.length);
    }, 0);
    void attachCurrentFrame();
  };

  const onPromptChange = (value: string, caret: number) => {
    setPrompt(value);
    // 刚敲下的 `@`,且前面是行首或空白 → 出引用帧浮层。
    const typed = value.length > prompt.length && value[caret - 1] === '@';
    const before = caret >= 2 ? value[caret - 2] : '';
    if (videoUrl && typed && (before === '' || /\s/.test(before))) {
      setMentionAt(caret - 1);
    } else if (mentionAt !== null && value[mentionAt] !== '@') {
      setMentionAt(null);
    }
  };

  const onPromptKey = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionAt === null) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      pickMention();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setMentionAt(null);
    }
  };

  const onImageFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || limitReached) return;
    setAttaching(true);
    try {
      const url = await uploadImageFile(file);
      if (!url) {
        toast.error('Upload failed. Try again.');
        return;
      }
      setAttachments((prev) => {
        // 编号取现有最大号 + 1(移除中间一张后不与剩下的撞名)。
        const top = prev.reduce(
          (max, entry) =>
            entry.kind === 'image'
              ? Math.max(max, Number(entry.label.slice('@Image'.length)) || 0)
              : max,
          0
        );
        return insertAttachment(prev, {
          kind: 'image',
          label: `@Image${top + 1}`,
          url,
          thumb: url,
        });
      });
    } finally {
      setAttaching(false);
    }
  };

  const hasVideo = Boolean(videoUrl) && duration > 0;
  const canGenerate =
    hasVideo &&
    activeModel !== null &&
    prompt.trim().length > 0 &&
    !attaching &&
    attachments.length <= optionalLimit;

  const submit = async () => {
    if (requireAuth) {
      onRequireAuth();
      return;
    }
    if (!prompt.trim()) {
      toast.error('Add a description to generate a reference.');
      return;
    }
    if (!canGenerate || !activeModel || submitting) return;
    setSubmitting(true);
    try {
      // 底帧:当前帧已作为 @ 帧卡附上就复用它的 URL,否则取帧上传。
      const reused = attachments.find(
        (entry) => entry.kind === 'frame' && entry.label === currentLabel
      );
      let baseUrl = reused?.url ?? null;
      if (!baseUrl) {
        const blob = await captureCurrentFrame();
        if (!blob) {
          toast.error('Could not capture frame');
          return;
        }
        baseUrl = await uploadImageFile(
          new File([blob], 'scene-ref-frame.jpg', { type: 'image/jpeg' })
        );
        if (!baseUrl) {
          toast.error('Could not capture frame');
          return;
        }
      }
      const rest = attachments
        .filter((entry) => entry !== reused)
        .map((entry) => entry.url);
      const refs = [baseUrl, ...rest];
      idempotencyRef.current ??= crypto.randomUUID();
      const res = await fetch(
        `/api/forms/creations/${encodeURIComponent(creationFormId('create-image', activeModel.slug))}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyRef.current,
          },
          body: JSON.stringify({
            input: {
              tool: 'create-image',
              prompt,
              imageCount: 1,
              aspectRatio: nearestSceneRefAspectRatio(
                videoSize?.width ?? 0,
                videoSize?.height ?? 0
              ),
              /*
               * imageUrls = i2i 源,visualReferences 与图像工作台同口径,两者
               * 同序同值:[底帧, 其余帧卡…, 追加图…]。resolutionTier 不送:
               */
              imageUrls: refs,
              visualReferences: refs,
              // gpt-image-2 的 quality 显式送 low(LQW-213:auto 由上游自选档、实扣可能高于价签 89);
              // 价签按同一份字段取档(sceneRefPricingInput,LQW-220)。
              ...sceneRefPricingInput(activeModel.slug),
            },
          }),
        }
      );
      const payload = (await res.json()) as {
        data?: { jobId?: string };
        error?: { code?: string; message?: string };
      };
      const accepted = payload.data?.jobId;
      if (accepted) {
        idempotencyRef.current = null;
        onSubmitted(accepted);
      } else if (payload.error?.code === 'unauthenticated') {
        onRequireAuth();
      } else {
        toast.error(
          payload.error?.code === 'insufficient_credits'
            ? 'Not enough credits for this generation.'
            : 'Failed to generate scene reference'
        );
      }
    } catch {
      toast.error('Failed to generate scene reference');
    } finally {
      setSubmitting(false);
    }
  };

  const playheadLeft = useMemo(
    () => (duration > 0 ? `${(currentTime / duration) * 100}%` : '0%'),
    [currentTime, duration]
  );

  const cardClass =
    'group/ref relative flex size-[73px] shrink-0 flex-col overflow-clip rounded-[8px] bg-[#1f2022]';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create with AI"
        className="flex max-h-[96vh] w-[min(96vw,700px)] flex-col overflow-y-auto rounded-[16px] border border-white/10 bg-[#161718] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]"
      >
        <div className="flex shrink-0 items-center justify-between py-[8px] pr-[10px] pl-[8px]">
          <h2 className="flex h-[40px] items-center px-[8px] text-[16px] font-semibold text-white">
            Create with AI
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-8 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-[10px] px-[8px] pt-[4px] pb-[8px]">
          {/* 播放区:16:9,object-contain,点击播放 / 暂停。 */}
          <div className="relative aspect-video w-full overflow-clip rounded-[12px] bg-black">
            {videoUrl ? (
              <video
                ref={playerRef}
                src={corsSafeUrl(videoUrl)}
                crossOrigin="anonymous"
                muted
                playsInline
                preload="auto"
                onClick={togglePlay}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onTimeUpdate={(event) =>
                  setCurrentTime(event.currentTarget.currentTime)
                }
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  if (Number.isFinite(video.duration) && video.duration > 0) {
                    setDuration(video.duration);
                  }
                  setVideoSize({
                    width: video.videoWidth,
                    height: video.videoHeight,
                  });
                }}
                className="absolute inset-0 h-full w-full cursor-pointer object-contain"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[13px] text-[#696e77]">
                No video loaded
              </div>
            )}
          </div>

          {videoUrl && (
            <div className="flex flex-col gap-[4px]">
              <div className="flex h-[42px] items-center gap-[8px] py-[4px] pl-[8px]">
                <button
                  type="button"
                  aria-label={playing ? 'Pause' : 'Play'}
                  onClick={togglePlay}
                  className="flex size-[20px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-white text-black"
                >
                  {playing ? (
                    <Pause size={10} fill="currentColor" />
                  ) : (
                    <Play size={10} fill="currentColor" />
                  )}
                </button>
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Video timeline"
                  aria-valuemin={0}
                  aria-valuemax={lastFrame}
                  aria-valuenow={currentFrame}
                  onPointerDown={onStripPointer}
                  onKeyDown={onStripKey}
                  className="relative flex h-[34px] min-w-0 flex-1 cursor-pointer overflow-clip rounded-[6px]"
                >
                  {Array.from({ length: FRAME_COUNT }, (_, i) => {
                    const thumb = thumbs[i] ?? null;
                    return (
                      <span
                        key={i}
                        className="relative size-[34px] shrink-0 bg-white/5"
                      >
                        {thumb && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={thumb}
                            alt={`Frame ${i + 1}`}
                            width={34}
                            height={34}
                            className="size-[34px] object-cover"
                            draggable={false}
                          />
                        )}
                        <span className="absolute inset-0 bg-black/20" />
                      </span>
                    );
                  })}
                  <span
                    aria-hidden
                    data-testid="scene-ref-playhead"
                    className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 bg-white"
                    style={{ left: playheadLeft }}
                  />
                </div>
              </div>
              <p
                data-testid="scene-ref-frame-label"
                className="h-[16px] text-right text-[11px] leading-4 text-[#9ba1a6] tabular-nums"
              >
                {`Frame${currentFrame}(0-${lastFrame})`}
              </p>
            </div>
          )}

          {/* 描述卡。 */}
          <div className="flex flex-col gap-[16px] rounded-[16px] border border-[#d3edf8]/[0.11] bg-[#101112] p-[6px]">
            <div className="flex flex-wrap gap-[4px]">
              {videoUrl && (
                <div
                  className={cardClass}
                  data-testid="scene-ref-current-frame"
                >
                  {currentThumb && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={currentThumb}
                      alt=""
                      className="absolute inset-0 size-full object-cover"
                      draggable={false}
                    />
                  )}
                  <span className="absolute inset-x-0 bottom-0 truncate bg-black/50 px-1 text-[11px] leading-4 text-white">
                    {currentLabel}
                  </span>
                </div>
              )}
              {attachments.map((entry) => (
                <div
                  key={entry.label}
                  className={cardClass}
                  data-testid="scene-ref-attachment"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={entry.thumb}
                    alt=""
                    className="absolute inset-0 size-full object-cover"
                    draggable={false}
                  />
                  <span className="absolute inset-x-0 bottom-0 truncate bg-black/50 px-1 text-[11px] leading-4 text-white">
                    {entry.label}
                  </span>
                  <button
                    type="button"
                    aria-label="Remove reference"
                    onClick={() =>
                      setAttachments((prev) =>
                        prev.filter((item) => item.label !== entry.label)
                      )
                    }
                    className="absolute top-1 right-1 flex size-5 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition-opacity group-hover/ref:opacity-100 focus:opacity-100"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                aria-label="Add image reference"
                disabled={limitReached || attaching}
                title={
                  limitReached
                    ? 'Reference limit reached for this model'
                    : undefined
                }
                onClick={() => fileRef.current?.click()}
                className="flex size-[73px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed border-[#d3edf8]/[0.11] text-[12px] text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {attaching ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Plus size={16} />
                )}
                Image
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                data-testid="scene-ref-image-input"
                onChange={(event) => {
                  void onImageFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </div>

            <div className="relative">
              <textarea
                ref={textareaRef}
                value={prompt}
                onChange={(event) =>
                  onPromptChange(
                    event.target.value,
                    event.target.selectionStart ?? event.target.value.length
                  )
                }
                onKeyDown={onPromptKey}
                placeholder="Describe changes to your shot (use @ to reference frames)"
                rows={2}
                className="block h-[56px] w-full resize-none bg-transparent px-[6px] text-[13px] leading-5 text-[#edeef0] placeholder:text-[#5c6166] focus:outline-none"
              />
              {mentionAt !== null && (
                <div
                  role="listbox"
                  aria-label="Reference frames"
                  className="absolute top-full left-0 z-10 mt-1 flex gap-1 rounded-[10px] border border-white/10 bg-[#1f2022] p-1 shadow-lg"
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={pickMention}
                    className="flex cursor-pointer items-center gap-2 rounded-[8px] bg-white/10 px-2 py-1 text-[12px] text-white"
                  >
                    {currentThumb && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={currentThumb}
                        alt=""
                        className="size-6 rounded-[4px] object-cover"
                        draggable={false}
                      />
                    )}
                    {currentLabel}
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  aria-label={`Model: ${activeModel?.name ?? 'None'}`}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  disabled={modelList.length === 0}
                  onClick={() => setMenuOpen((open) => !open)}
                  className="flex h-[32px] cursor-pointer items-center gap-1 rounded-[10px] px-[10px] text-[13px] font-medium text-[#edeef0] transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {activeModel?.name ?? 'Model'}
                  <ChevronDown size={14} />
                </button>
                {menuOpen && (
                  <div
                    role="menu"
                    className="absolute bottom-full left-0 z-10 mb-1 flex min-w-[180px] flex-col rounded-[10px] border border-white/10 bg-[#1f2022] p-1 shadow-lg"
                  >
                    {modelList.map((entry) => {
                      const limit = sceneRefOptionalLimit(entry);
                      const over = attachments.length > limit;
                      return (
                        <button
                          key={entry.slug}
                          type="button"
                          role="menuitemradio"
                          aria-checked={entry.slug === activeModel?.slug}
                          disabled={over}
                          title={
                            over
                              ? `${entry.name} supports up to ${limit} optional references (${limit + 1} total including the base frame)`
                              : undefined
                          }
                          onClick={() => {
                            setModelSlug(entry.slug);
                            setMenuOpen(false);
                          }}
                          className="flex h-8 cursor-pointer items-center rounded-[8px] px-2 text-left text-[13px] text-[#edeef0] transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40 aria-checked:bg-white/10"
                        >
                          {entry.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={!canGenerate || submitting}
                onClick={() => void submit()}
                className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-[#fb23c2] px-[20px] pt-[11px] pb-[13px] text-[15px] leading-5 font-bold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>Generating…</span>
                  </>
                ) : (
                  <>
                    <span>Generate</span>
                    {/*
                     * 价签同主表单 Generate(四星簇 + 数字):数字 = 所选模型
                     * 按本单档位的现行价 × 1 张;宿主没传模型表时只出 ✦ 不出数字。
                     */}
                    <span
                      data-testid="scene-ref-price"
                      className="flex shrink-0 items-center gap-[2px]"
                    >
                      <EnhanceIcon className="size-4" />
                      {activeModel ? sceneRefCredits(activeModel) : null}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
