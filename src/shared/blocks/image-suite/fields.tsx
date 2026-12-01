'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Image from 'next/image';
import {
  ChevronRight,
  Loader2,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
  ZoomIn,
} from 'lucide-react';
import { createPortal } from 'react-dom';

import { Link } from '@/core/i18n/navigation';
import { sampleStill } from '@/shared/blocks/home/assets';
import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import { mediaTransformUrl, PREVIEW_WIDTH } from '@/shared/lib/media-transform';

import { REFERENCE_SOURCE_TILES, UPLOAD_ART_IMAGES } from './assets';
import { IMAGE_UPLOAD_ACCEPT } from './data';
import { PromptEditor } from './prompt-editor';
import {
  AddIcon,
  AspectGlyph,
  EnhanceIcon,
  GalleryIcon,
  InfoCircleIcon,
  MagicPenIcon,
  MinusIcon,
  RefreshArrowIcon,
  ReverseTimeArrowIcon,
  RotateLeftIcon,
  ScanFrameIcon,
  SearchZoomInIcon,
  TrashBoldIcon,
  TrashIcon,
  UploadArrowIcon,
} from './suite-icons';
import type { AspectRatio, SegmentedOption } from './types';

/** 区块外壳:统一的卡片容器 + 标题 + 可选副题 + 标题行右侧动作位。 */
export function Block({
  title,
  caption,
  optional,
  action,
  children,
}: {
  title?: string;
  caption?: string;
  optional?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  return (
    /*
     * rgba(214,225,255,.02) / r16 / **padding 4** / gap 4;标题自带
     * `8px 12px` 内距,内容则**铺满卡内宽**(452 = 462 − 4×2 − 边框)。
     * 此前这里是 p-3,内容被再收窄 8px、每个区块凭空高出 16px —— 九个面
     * 的垂直节奏就是这么一路错开的。
     */
    <div className="flex flex-col gap-1 rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1">
      {(title || caption) && (
        /*
         * 两行之间 gap 4 —— 头部因此在有副题时正好 56 高、无副题时 36 高。
         * 此前副题是标题格外面的一段 `px-3 pb-1`,行高又跟着 14px 基准走,
         * 于是有副题的卡整整高出 6px,卡内第一件东西也随之下移。
         */
        <div className="flex flex-col gap-1 px-3 py-2">
          <div className="flex w-full items-center gap-2">
            <span className="truncate text-[14px] leading-[20px] font-semibold text-white">
              {formCopy(title)}
            </span>
            {optional && (
              <span className="rounded-[5px] bg-white/8 px-1.5 py-0.5 text-[10px] text-[#9ba1a6]">
                {formCopy('Optional')}
              </span>
            )}
            {action && <span className="ml-auto">{action}</span>}
          </div>
          {caption && (
            <p className="line-clamp-2 text-[12px] leading-4 text-[#696e77]">
              {formCopy(caption)}
            </p>
          )}
        </div>
      )}
      {children}
    </div>
  );
}

/**
 * (#16181a)里再套一层更暗的框(#101112),参考图卡与 prompt 同住这一层。
 * 我们此前把参考图与 prompt 拆成两个并列的区块卡,于是两者之间多出一条
 */
export function BlockSunken({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-[12px] border border-[#d3edf8]/[0.11] bg-[#101112] p-1">
      {children}
    </div>
  );
}

/** 顶部模式双 tab(Create Image ↔ Image Variations、Swap Face ↔ Swap Head)。 */
export function ModeTabs({
  options,
  active,
  onChange,
}: {
  options: {
    value: string;
    label: string;
    href?: string;
    thumb?: string | null;
  }[];
  active: string;
  onChange?: (value: string) => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    /*
     * 卡间距 **2**、外加一道 1px rgba(214,225,255,.02) 的边(2026-08-16 逐项
     * 复量;此前是 gap 4 且没有那道边,于是卡高只能挤到 76)。
     */
    <div
      role="tablist"
      aria-label={formCopy('Mode')}
      className="flex items-center gap-[2px] rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1"
    >
      {options.map((option) => {
        const isActive = option.value === active;
        /*
         * 卡 219×74:内距 `12px 8px 10px`、图文间距 6 —— 12 + 28(贴图) + 6 +
         * leading-5,渲染出来是 18);给 20 会把卡顶到 76、字再往下挪 1px。
         */
        const className = `flex h-[74px] flex-1 cursor-pointer flex-col items-center justify-start gap-1.5 rounded-[12px] px-2 pt-3 pb-2.5 text-[13px] leading-[18px] font-medium transition-colors ${
          isActive
            ? 'text-[#edeef0]'
            : 'text-[#b0b4ba] hover:bg-white/5 hover:text-white'
        }`;
        /*
         * (垫的是外壳那层 #16181a)。此前只抄了前两层、还补了一层
         * #1c1420 实底 —— 少掉的三层正是压在卡上下缘的粉色辉光,于是我们
         */
        const style = isActive
          ? {
              backgroundImage: [
                'radial-gradient(40.23% 21.05% at 49.78% 0%, rgba(255,255,255,0.37) 0%, rgba(118,52,142,0) 100%)',
                'radial-gradient(64.38% 127.63% at 51.44% 189.47%, rgb(255,75,207) 0%, rgba(255,75,207,0.14) 75.41%, rgba(255,75,207,0) 100%)',
                'radial-gradient(62.56% 123.04% at 56.08% -62.5%, rgb(255,75,207) 0%, rgba(255,75,207,0.14) 63.27%, rgba(255,75,207,0) 100%)',
                'radial-gradient(132.84% 167.33% at 3.65% -101.97%, rgba(255,75,207,0.7) 0%, rgba(255,75,207,0.3) 52.68%, rgba(255,75,207,0.24) 62.41%, rgba(255,75,207,0) 100%)',
                'radial-gradient(108.19% 123.4% at 103.21% -59.87%, rgba(255,75,207,0.7) 0%, rgba(255,75,207,0.3) 45.38%, rgba(255,75,207,0.24) 56.19%, rgba(255,75,207,0) 100%)',
              ].join(', '),
            }
          : undefined;
        const body = (
          <>
            {option.thumb && (
              <Image
                src={option.thumb}
                alt=""
                width={56}
                height={28}
                unoptimized
                className="h-7 w-14 shrink-0 object-cover"
              />
            )}
            <span className="w-full truncate text-center">
              {formCopy(option.label)}
            </span>
          </>
        );

        if (option.href && !isActive) {
          return (
            <Link
              key={option.value}
              href={option.href}
              role="tab"
              aria-selected={false}
              className={className}
              onClick={(event) => {
                // 左键走零导航状态切换(workbench.handleModeTab):preventDefault
                // 后 Next Link 不再发起路由导航。带修饰键(cmd/ctrl/shift/alt)
                // 与中键保持浏览器原生行为 —— href 仍指向壳页,新标签可直达。
                if (!onChange) return;
                if (
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                ) {
                  return;
                }
                event.preventDefault();
                // NextTopLoader 在 document 上监听所有链接点击，且不检查
                // defaultPrevented。这里本来只做本地状态切换 + replaceState，
                // 若继续冒泡，它会在 replaceState 的 done() 之后重新 start()，
                // 留下永不结束的绿色进度条与 spinner。生产下两个监听器可能
                // 落在同一委托节点，stopPropagation 不会拦同节点后续监听器，
                // 所以还要终止 native event 的剩余监听器。
                event.stopPropagation();
                event.nativeEvent.stopImmediatePropagation();
                onChange(option.value);
              }}
            >
              {body}
            </Link>
          );
        }

        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange?.(option.value)}
            className={className}
            style={style}
          >
            {body}
          </button>
        );
      })}
    </div>
  );
}

export function ModelCard({
  label,
  value,
  icon,
  onOpen,
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
  onOpen: () => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    /*
     * (#16181a / r16 / 1px rgba(214,225,255,.02)),内距 `4px 10px 4px 4px`、
     * gap 12,图标容器 48 见方 r12 底 rgba(214,225,255,.04) 内距 8。
     * 此前是 bg-white/5 + r14 + p-3 + 36 见方圆形渐变图标,四处都不对。
     */
    <div className="rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1">
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full cursor-pointer items-center gap-3 rounded-[14px] p-1 pr-2.5 text-left transition-colors hover:bg-white/[0.07]"
      >
        {icon ?? (
          <span className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-[#d6e1ff]/[0.04]">
            <Sparkles size={20} className="text-white" />
          </span>
        )}
        <span className="flex min-w-0 flex-col">
          <span className="text-[12px] font-medium text-[#696e77]">
            {formCopy(label)}
          </span>
          <span className="truncate text-[14px] font-medium text-[#edeef0]">
            {value}
          </span>
        </span>
        <ChevronRight size={16} className="ml-auto shrink-0 text-[#9ba1a6]" />
      </button>
    </div>
  );
}

/**
 * 上传文件(不经选图弹层绕一跳);副行内嵌独立的 History 按钮,点开选图
 * 弹层 —— 主区域与 History 是两个动作位,不再整块都当「打开历史」用。
 * 有值时显示预览 + 移除钮(不变)。
 */
export function UploadField({
  label,
  value,
  uploading,
  uploadError,
  height = 144,
  heightMd,
  art,
  hintTail,
  accept,
  cube,
  onUploadFiles,
  onPickHistory,
  onPreview,
  onClear,
}: {
  label: string;
  value: string | null;
  /** 直传进行中(主标题换 Loading 文案,交互置灰)。 */
  uploading?: boolean;
  uploadError?: string | null;
  height?: number;
  heightMd?: number;
  /** 空态插画(不给则退化为线框图标)。 */
  art?: 'photos' | 'landscape' | 'emblem' | 'cube';
  /** 副行 History 之后的尾巴,如 `· JPEG/PNG/WEBP, 20 MB max`。 */
  hintTail?: string;
  /**
   * 全站图片投放区同一串(IMAGE_UPLOAD_ACCEPT)—— 此前写死 image/*,
   * gif/svg/avif 在选择器里全可选,到供应商侧才失败。
   */
  accept?: string;
  /**
   * camera-angle 的已选态:可拖拽 3D 机位立方体(preview:'cube' 的面传)。
   */
  cube?: {
    angleX: number;
    angleY: number;
    /** Camera Type 段的当前值(wide/close 时立方体整体缩放 0.85/1.15)。 */
    cameraType: string;
    onAngleChange: (angleX: number, angleY: number) => void;
  };
  onUploadFiles: (files: FileList | null) => void;
  onPickHistory: () => void;
  onPreview?: () => void;
  onClear: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  /*
   * 两档框高走 CSS 变量,不走内联 height —— 内联样式没有断点。类名里的
   * `h-[var(--upload-h)]` 是字面量,Tailwind 构建期就能扫到。
   */
  const boxStyle = heightMd
    ? ({
        '--upload-h': `${height}px`,
        '--upload-h-md': `${heightMd}px`,
      } as React.CSSProperties)
    : { height };
  const boxClass = heightMd
    ? 'h-[var(--upload-h)] md:h-[var(--upload-h-md)]'
    : '';

  /*
   * `openUpload`)与立方体形态的「Upload」都直接拉起系统选择器 —— 此前它
   * 只活在空态分支里,图选上之后就再也回不到本地文件了,只能先 Remove。
   */
  const fileInput = (
    <input
      ref={fileRef}
      type="file"
      accept={accept ?? IMAGE_UPLOAD_ACCEPT}
      className="hidden"
      onChange={(event) => {
        onUploadFiles(event.target.files);
        event.target.value = '';
      }}
    />
  );
  const floatButtonClass =
    'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-black/95 p-[8px] text-white transition-colors duration-150 hover:bg-black active:bg-black/80';

  if (value && cube) {
    /*
     * 是一枚可拖拽 3D 立方体;右上三钮 = 上传/历史/删除 且**恒显**
     * hover 门控)。
     */
    return (
      <div
        style={boxStyle}
        className={`group relative flex items-center justify-center overflow-clip rounded-[12px] bg-[#101112] ${boxClass}`}
      >
        {fileInput}
        <CameraAngleCube
          imageUrl={value}
          angleX={cube.angleX}
          angleY={cube.angleY}
          cameraType={cube.cameraType}
          onAngleChange={cube.onAngleChange}
        />
        <div className="absolute top-[4px] right-[4px] flex items-center gap-[2px]">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              fileRef.current?.click();
            }}
            aria-label={formCopy('Upload')}
            title={formCopy('Upload')}
            className={floatButtonClass}
          >
            <UploadArrowIcon className="size-4" />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onPickHistory();
            }}
            aria-label={formCopy('History')}
            title={formCopy('History')}
            className={floatButtonClass}
          >
            <ReverseTimeArrowIcon className="size-4" />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onClear();
            }}
            aria-label={formCopy('Remove')}
            title={formCopy('Remove')}
            className={floatButtonClass}
          >
            <TrashIcon className="size-4" />
          </button>
        </div>
      </div>
    );
  }

  if (value) {
    const preview = mediaTransformUrl(value, PREVIEW_WIDTH) ?? value;
    return (
      /*
       * **没有**边框;图是 `object-contain` 居中,留白处铺的是同一张图放大
       * 后的模糊版(backdrop-blur 40 + 黑 65%)—— 竖图放进这个横框里两侧
       * 才不是两条死黑。此前是 `object-cover` 裁切 + 一道白边,竖图会被
       * 拦腰截掉。右上角 hover 出三颗钮:放大 / 换一张 / 移除。
       */
      <div
        style={boxStyle}
        className={`group relative flex items-center justify-center overflow-clip rounded-[12px] bg-[#101112] ${boxClass}`}
      >
        {fileInput}
        <Image
          src={preview}
          alt=""
          aria-hidden
          width={571}
          height={height}
          unoptimized
          className="absolute inset-0 h-full w-full object-cover"
        />
        <span className="absolute inset-0 bg-black/65 backdrop-blur-[40px]" />
        {/*
         * 预览位吃变换档:这里渲染盒只有 571×N,而 value 常是一张 7.7MB
         * 的生成原件。变换未启用时 mediaTransformUrl 回 null,落回 value,
         * 与引入前同形。
         */}
        <Image
          src={preview}
          alt="Selected image"
          width={571}
          height={height}
          unoptimized
          className="relative max-h-full max-w-full object-contain"
        />
        {/*
         * 内距 8、图标 16,整条贴在 `top/right 4` 且钮距只有 2;浮现是
         * 200ms ease-out 的「淡入 + 下落 4px」。此前是 28 见方 / r8 /
         * 黑 70% / 贴 8 / 钮距 4 / 图标 14,整条都小一号。
         */}
        <div className="pointer-events-none absolute top-[4px] right-[4px] flex -translate-y-1 items-center gap-[2px] opacity-0 transition-all duration-200 ease-out group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 focus-within:pointer-events-auto focus-within:translate-y-0 focus-within:opacity-100">
          {onPreview && (
            <button
              type="button"
              onClick={onPreview}
              aria-label={formCopy('Preview image')}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-black/95 p-[8px] text-white transition-colors duration-150 hover:bg-black active:bg-black/80"
            >
              <SearchZoomInIcon className="size-4" />
            </button>
          )}
          <button
            type="button"
            /*
             * openUpload):此前接的是 History 弹层,图选上之后从悬浮钮
             * 再也回不到本地文件。History 入口留在空态副行的下划线链接,
             */
            onClick={() => fileRef.current?.click()}
            aria-label={formCopy('Replace image')}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-black/95 p-[8px] text-white transition-colors duration-150 hover:bg-black active:bg-black/80"
          >
            <RefreshArrowIcon className="size-4" />
          </button>
          <button
            type="button"
            onClick={onClear}
            aria-label={formCopy('Remove image')}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-black/95 p-[8px] text-white transition-colors duration-150 hover:bg-black active:bg-black/80"
          >
            <TrashIcon className="size-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={formCopy(label)}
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
        if (!uploading) onUploadFiles(event.dataTransfer.files);
      }}
      style={boxStyle}
      // 虚线 1px rgba(211,237,248,.11);框高逐面给(此处默认 144)。
      className={`flex w-full cursor-pointer flex-col items-center justify-center gap-3 overflow-clip rounded-[12px] border border-dashed bg-[#101112] px-2 text-center transition-colors duration-300 ${boxClass} ${
        dragOver
          ? 'border-white/50 bg-white/5'
          : 'border-[#d3edf8]/[0.11] hover:border-white/30'
      }`}
    >
      {fileInput}
      {/*
        缺省空态 = emblem 合成件(44px 圆底盘 + 20px 图库图标 + 右下 24px
        与 multi-view 用的是**同一个**合成件(rounded-full size-[44px] +
        (双相框 Images + 细加号)漏掉的正是两个圆。
      */}
      <UploadArt kind={art ?? 'emblem'} />
      {/*
        主文案 13px/500/20 #edeef0、副行 12px/400/16 #43484e,
        副行里的 History 是 #b0b4ba 常规字重(此前给成了 #edeef0 + 500)。
      */}
      <div className="flex w-full flex-col items-center gap-0.5 text-center">
        <p className="text-[13px] leading-[20px] font-medium text-[#edeef0]">
          {formCopy(uploading ? 'Uploading…' : label)}
        </p>
        {uploadError ? (
          <p className="text-[12px] leading-4 text-[#ff6b81]">{uploadError}</p>
        ) : (
          <p className="text-[12px] leading-4 font-normal text-[#43484e]">
            {formCopy('Click or drag to upload / choose from')}
            {formCopy(' ')}
            <button
              type="button"
              onClick={(event) => {
                // History 是独立动作位:不冒泡给主区域的文件选择。
                event.stopPropagation();
                onPickHistory();
              }}
              className="cursor-pointer text-[#b0b4ba] underline underline-offset-2 transition-colors hover:text-white"
            >
              {formCopy('History')}
            </button>
            {hintTail ? ` ${hintTail}` : null}
          </p>
        )}
      </div>
    </div>
  );
}

/** Angles the multi-angle models accept: yaw ±90° in 15° steps, pitch ±45° in 45° steps. */
const YAW_LIMIT = 90;
const YAW_STEP = 15;
const PITCH_LIMIT = 45;
const PITCH_STEP = 45;

const snapAngle = (value: number, step: number, limit: number) =>
  Math.max(-limit, Math.min(limit, Math.round(value / step) * step));

/**
 * Drag → angle. Dragging across the whole control turns the cube through the
 * full yaw range; dragging its full height sweeps the pitch range.
 */
export function dragToAngles(
  start: { yaw: number; pitch: number },
  dx: number,
  dy: number,
  sidePx: number
): { yaw: number; pitch: number } {
  const span = Math.max(1, sidePx);
  return {
    yaw: snapAngle(start.yaw + (dx / span) * (2 * YAW_LIMIT), YAW_STEP, YAW_LIMIT),
    pitch: snapAngle(start.pitch + (dy / span) * (2 * PITCH_LIMIT), PITCH_STEP, PITCH_LIMIT),
  };
}

const CUBE_SCALE_BY_CAMERA_TYPE: Record<string, number> = {
  wide: 0.85,
  close: 1.15,
};

function CameraAngleCube({
  imageUrl,
  angleX,
  angleY,
  cameraType,
  onAngleChange,
  size = 100,
}: {
  imageUrl: string;
  angleX: number;
  angleY: number;
  cameraType: string;
  onAngleChange: (angleX: number, angleY: number) => void;
  size?: number;
}) {
  const formCopy = useSharedFormCopy();
  const rootRef = useRef<HTMLDivElement>(null);
  const cubeRef = useRef<HTMLDivElement>(null);
  const yawRef = useRef(angleX);
  const pitchRef = useRef(angleY);
  const draggingRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0, yaw: 0, pitch: 0 });
  const [side, setSide] = useState(size);

  const applyTransform = (yaw: number, pitch: number, animate: boolean) => {
    if (!cubeRef.current) return;
    cubeRef.current.style.transition = animate
      ? 'transform 200ms ease'
      : 'none';
    cubeRef.current.style.transform = `rotateX(${-pitch}deg) rotateY(${yaw}deg)`;
  };

  useEffect(() => {
    yawRef.current = angleX;
    pitchRef.current = angleY;
    applyTransform(angleX, angleY, true);
  }, [angleX, angleY]);

  useEffect(() => {
    const measure = () => {
      const width = rootRef.current?.clientWidth;
      if (width) setSide(Math.max(80, Math.min(size, width - 64)));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [size]);

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    rootRef.current?.releasePointerCapture(event.pointerId);
    if (rootRef.current) rootRef.current.style.cursor = 'grab';
  };

  const depth = side / 2 + 8;
  const faces: Array<{
    key: string;
    transform: string;
    label?: string;
    bg?: string;
  }> = [
    { key: 'front', transform: `translateZ(${depth}px)` },
    {
      key: 'right',
      label: 'R',
      bg: '#333',
      transform: `rotateY(90deg) translateZ(${depth}px)`,
    },
    {
      key: 'left',
      label: 'L',
      bg: '#333',
      transform: `rotateY(-90deg) translateZ(${depth}px)`,
    },
    {
      key: 'top',
      label: 'T',
      bg: '#444',
      transform: `rotateX(90deg) translateZ(${depth}px)`,
    },
    {
      key: 'bottom',
      label: 'B',
      bg: '#444',
      transform: `rotateX(-90deg) translateZ(${depth}px)`,
    },
  ];
  const scale = CUBE_SCALE_BY_CAMERA_TYPE[cameraType] ?? 1;

  return (
    <div
      ref={rootRef}
      className="group relative flex h-full w-full cursor-grab items-center justify-center rounded-[18px] bg-[#121314]/80 py-6"
      onPointerDown={(event) => {
        // 落在按钮上的按下不进入拖拽(Reset 胶囊 / 浮动三钮)。
        if (
          event.target instanceof Element &&
          event.target.closest("button, a, input, [role='button']")
        ) {
          return;
        }
        event.preventDefault();
        draggingRef.current = true;
        startRef.current = {
          x: event.clientX,
          y: event.clientY,
          yaw: yawRef.current,
          pitch: pitchRef.current,
        };
        rootRef.current?.setPointerCapture(event.pointerId);
        if (rootRef.current) rootRef.current.style.cursor = 'grabbing';
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current) return;
        const { yaw, pitch } = dragToAngles(
          startRef.current,
          event.clientX - startRef.current.x,
          event.clientY - startRef.current.y,
          side * 2
        );
        if (yaw !== yawRef.current || pitch !== pitchRef.current) {
          yawRef.current = yaw;
          pitchRef.current = pitch;
          applyTransform(yaw, pitch, false);
          onAngleChange(yaw, pitch);
        }
      }}
      onPointerUp={endDrag}
      onPointerLeave={endDrag}
      onPointerCancel={endDrag}
    >
      <div
        className="transition-transform duration-200 ease-out"
        style={{ transform: `scale(${scale})` }}
      >
        <div style={{ width: side, height: side, perspective: 3 * side }}>
          <div
            ref={cubeRef}
            className="relative h-full w-full [transform-style:preserve-3d]"
          >
            {faces.map((face) => (
              <div
                key={face.key}
                className={`border transition-[border-color,border-width] group-hover:border-2 ${
                  face.key === 'front'
                    ? 'border-white/40 group-hover:border-[#fb23c2]'
                    : 'border-white/20'
                }`}
                style={{
                  position: 'absolute',
                  width: side,
                  height: side,
                  margin: '8px',
                  borderRadius: '10px',
                  boxSizing: 'border-box',
                  transform: face.transform,
                  overflow: 'hidden',
                  background: face.bg ?? '#0a0a0a',
                }}
              >
                {face.key === 'front' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={imageUrl}
                    alt="Camera preview"
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                ) : face.label ? (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-xs text-white">{face.label}</span>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          yawRef.current = 0;
          pitchRef.current = 0;
          applyTransform(0, 0, true);
          onAngleChange(0, 0);
        }}
        className="absolute bottom-3 left-3 flex cursor-pointer items-center gap-1 rounded-md bg-black/60 px-2 py-1 text-xs text-white"
      >
        <RotateLeftIcon className="size-3" />
        {formCopy('Reset')}
      </button>
    </div>
  );
}

/**
 * `photos` 三张真人照片斜叠(112×56)、`landscape` 一张风景照(44×44)、
 * `cube` 白立方体侧面贴真人照片(64×64)。三张原件已按 2026-08-19
 * 展示性资源方针转存自有 R2(assets.ts 的 UPLOAD_ART_IMAGES)—— 此前的
 * 自绘 SVG 是「媒体占位」老纪律的产物,那条纪律已被替代。`emblem` 仍是
 */
function UploadArt({
  kind,
}: {
  kind: 'photos' | 'landscape' | 'emblem' | 'cube';
}) {
  if (kind === 'emblem') {
    /*
     * 20px 图库图标落在左上 12/12(即圆心),右下角另挂一枚 24 圆 —— 它的
     * 底色与投放区同为 #101112,所以看着像从圆底上「抠」出来一块,里面
     * 嵌 16px 加号。徽标溢出圆底,外层不能裁。
     */
    return (
      <span className="relative size-[44px] shrink-0 rounded-full">
        <span className="absolute inset-0 rounded-full bg-[#43484e]/10" />
        <span className="absolute top-[12px] left-[12px] size-[20px] overflow-clip text-white">
          <GalleryIcon className="size-[20px]" />
        </span>
        <span className="absolute top-[26px] left-[32px] flex size-[24px] items-center justify-center overflow-clip rounded-full bg-[#101112] text-white">
          <AddIcon className="size-[16px]" />
        </span>
      </span>
    );
  }
  if (kind === 'cube') {
    return (
      <Image
        src={UPLOAD_ART_IMAGES.cube}
        alt="Camera upload"
        width={64}
        height={64}
        unoptimized
        className="size-[64px] shrink-0"
      />
    );
  }
  if (kind === 'landscape') {
    // change-background 参考槽空态:真实风景照原件(88×88 渲染 44)。
    return (
      <Image
        src={UPLOAD_ART_IMAGES.landscape}
        alt="Background reference"
        width={44}
        height={44}
        unoptimized
        className="size-[44px] shrink-0"
      />
    );
  }
  // change-background 主槽空态:三张真人照片斜叠原件(254×120 渲染 112×56
  // —— 此前自绘 SVG 渲成 112×53,矮了 3px,一并改对)。
  return (
    <Image
      src={UPLOAD_ART_IMAGES.photos}
      alt="Change Background"
      width={112}
      height={56}
      unoptimized
      className="h-[56px] w-[112px] shrink-0 object-contain"
    />
  );
}

/**
 * 改版移除(console-ui-diff P1#8:来源选择进选图弹层);卡左是三张叠放
 * 示意小图(P1#7,素材由调用方传入),缺素材退化为 + 方块。
 */
/**
 * 标签、hover 铺黑 40% 遮罩 + 居中放大镜、移除钮是挂在格子右上角**外面**
 * 的 26px 浅色圆)。加载失败的图给红边 + 警示底 —— 失效 URL(如已退役域名
 * 的陈年快照残留)必须一眼可见、可删,否则用户只能对着「生成失败了」
 * 干瞪眼(nano-banana-2 事故的根因通路)。
 *
 * 图层与标签分层:遮罩只罩图(`overflow-hidden` 的内层),@imageN 与移除钮
 * 在外层 —— 否则 -12px 外挂的圆钮会被圆角裁掉半个。
 */
function ReferenceThumbCell({
  src,
  index,
  onRemove,
  onPreview,
}: {
  src: string;
  index: number;
  onRemove: () => void;
  onPreview?: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const [broken, setBroken] = useState(false);
  return (
    <div
      title={formCopy(
        broken
          ? 'This reference image is unavailable — remove it before generating'
          : undefined
      )}
      className="group relative flex aspect-square w-full flex-col items-center justify-end px-[8px] py-[6px]"
    >
      <span
        className={`absolute inset-0 overflow-hidden rounded-[8px] ${
          broken ? 'border border-red-500/70 bg-red-500/10' : 'bg-white/5'
        }`}
      >
        {broken ? (
          <span className="absolute inset-0 flex items-center justify-center text-[18px]">
            ⚠️
          </span>
        ) : (
          <>
            <Image
              src={src}
              alt={`Reference image ${index + 1}`}
              fill
              unoptimized
              sizes="96px"
              className="object-cover"
              onError={() => setBroken(true)}
            />
            {onPreview && (
              <button
                type="button"
                aria-label={formCopy(`Preview reference image ${index + 1}`)}
                onClick={onPreview}
                className="absolute inset-0 flex cursor-pointer items-center justify-center bg-black/40 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
              >
                <ZoomIn size={20} />
              </button>
            )}
          </>
        )}
      </span>
      <p className="pointer-events-none relative z-[5] line-clamp-2 text-[11px] leading-[16px] font-medium tracking-[0.1px] break-all text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.8)]">
        {formCopy('@image')}
        {index + 1}
      </p>
      <button
        type="button"
        aria-label={formCopy(`Remove reference image ${index + 1}`)}
        onClick={onRemove}
        className="absolute -top-[12px] -right-[12px] z-10 flex size-[26px] cursor-pointer items-center justify-center rounded-full border border-[#d6e1ff]/[0.12]! bg-[#edeef0] text-[#111113] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-white focus-visible:opacity-100"
      >
        <X size={16} />
      </button>
    </div>
  );
}

/**
 * 住在组件这一侧而不是各 workbench 里:这四张是 `ReferenceField` 自带的视觉,
 * 调用方不该关心贴的是哪几张图。image / video / audio 三域共用同一份,
 * 换素材只改这里一处。
 */
export const REFERENCE_STACK_THUMBS = [
  sampleStill('reference-1'),
  sampleStill('reference-2'),
  sampleStill('reference-3'),
  sampleStill('reference-4'),
];

/** 当前打开着的参考图来源面板(对应来源按钮高亮)。 */
export type ReferenceSource = 'images' | 'entities' | 'brandkit';

/**
 * 参考图区。
 *
 * ① 两段式是 **hover 驱动**,不是点击驱动 —— 鼠标悬到卡上,粉卡与来源按钮
 *    在同一个 64px 高的盒子里做 opacity 交叉淡入(duration-500);移开就换
 *    回粉卡。上一轮实现成「点一下才换」,于是用户永远看不到来源按钮除非
 *    先点一次,而点完又没有回退路径。
 * ② 两个来源钮**逐模型两套**(2026-08-24 复测,纠正上一轮的过度归纳):
 *    带 Brand Kit 的模型(图片面只有 gpt-image-2,面板里明写「only available
 *    with Image 2」)是 `From references`(Characters and images)+`From Brand
 *    Kit`(Rules and visual assets),双行带副标题;其余模型是 `Images` +
 *    `Characters & Worlds`,**单行无副标题**,两格各自直达同一面板的对应页签。
 *    上一轮把 gpt 那一套当成了全模型通用,于是 nano/seedream 面既顶掉了
 *
 * 键盘可达性:opacity-0 的按钮仍可被 Tab 聚焦,所以展开层同时挂
 * `group-focus-within` —— 否则键盘用户按到一个看不见的按钮上。
 */
export function ReferenceField({
  label,
  count,
  max,
  maxMb,
  totalMb,
  formats,
  maxMegapixels,
  minPx,
  maxPx,
  stackThumbs = REFERENCE_STACK_THUMBS,
  refs,
  activeSource,
  onAdd,
  onAddFromImages,
  onAddFromEntities,
  onAddFromBrandKit,
  onRemove,
  onPreview,
}: {
  label: string;
  count: number;
  max: number;
  maxMb: number;
  totalMb?: number;
  /**
   * `formats: null` = 不输出格式前缀(grok-image-2);缺省 JPEG/PNG/WEBP。
   */
  formats?: string[] | null;
  maxMegapixels?: number;
  minPx?: number;
  maxPx?: number;
  /** 卡左扇形叠放示意图(≤4 张);缺省退化为 + 方块。 */
  stackThumbs?: string[];
  /** 已选参考图(渲染成卡下缩略图网格,每张可移除)。 */
  refs?: string[];
  activeSource?: ReferenceSource | null;
  onAdd: () => void;
  /**
   * `Images` 钮 —— 直达面板的散图页签。两段式下卡片本身是 aria-hidden 的
   * 展示层(pointer-events:none),`onAdd` 在那条路径上点不到,所以散图必须
   * 有自己的钮,否则用户只能先进角色页签再切一次。
   */
  onAddFromImages?: () => void;
  /**
   * `Characters & Worlds`(gpt 面叫 `From references`)—— 面板的角色/世界
   * 页签。不传则整个两段式退化成「点卡直接开图库」,别的工具面就走这条。
   */
  onAddFromEntities?: () => void;
  /** `From Brand Kit` 来源;只有 brandKit 模型给(见上面的注释②)。 */
  onAddFromBrandKit?: () => void;
  onRemove?: (index: number) => void;
  onPreview?: (index: number) => void;
}) {
  const formCopy = useSharedFormCopy();
  const full = count >= max;
  // 两段式只在有第二来源时成立;否则卡本身就是「开图库」的按钮。
  const twoStage = Boolean(
    onAddFromImages || onAddFromEntities || onAddFromBrandKit
  );

  /*
   * 此前是一根写死的「JPEG/PNG/WEBP, N MB max」模板,MP 与边长两段永远
   * 出不来,grok-image-2 那种无格式前缀的也表达不了。
   */
  const subtitleParts: string[] = [];
  if (formats !== null) {
    const prefix = (formats ?? ['JPEG', 'PNG', 'WEBP']).join('/');
    if (prefix) subtitleParts.push(prefix);
  }
  subtitleParts.push(`${maxMb} MB max`);
  if (totalMb) subtitleParts.push(`${totalMb} MB total`);
  if (maxMegapixels) subtitleParts.push(`${maxMegapixels}MP max`);
  if (minPx != null && maxPx != null) {
    subtitleParts.push(`${minPx}–${maxPx} px per side`);
  } else if (maxPx != null) {
    subtitleParts.push(`up to ${maxPx} px per side`);
  } else if (minPx != null) {
    subtitleParts.push(`at least ${minPx} px per side`);
  }
  const subtitle = subtitleParts.join(', ');

  const cardInner = (
    <>
      {stackThumbs && stackThumbs.length > 0 ? (
        <span className="relative h-9 w-16 shrink-0">
          {stackThumbs.slice(0, 4).map((src, position) => {
            const offset = position - (Math.min(stackThumbs.length, 4) - 1) / 2;
            return (
              <Image
                key={src}
                src={src}
                alt=""
                width={26}
                height={34}
                unoptimized
                className="absolute top-1/2 left-1/2 h-[34px] w-[26px] rounded-[4px] border-[1.5px] border-white object-cover shadow-[0_2px_6px_rgba(0,0,0,0.45)]"
                style={{
                  transform: `translate(-50%,-50%) translateX(${offset * 11}px) rotate(${offset * 7}deg)`,
                  zIndex: position,
                }}
              />
            );
          })}
        </span>
      ) : (
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[8px] bg-white/10">
          <Plus size={16} className="text-white" />
        </span>
      )}
      <span className="flex min-w-0 grow basis-0 flex-col items-start justify-center gap-[2px]">
        <span className="flex w-full shrink-0 items-center gap-[4px]">
          <span className="shrink-0 truncate text-[13px] leading-[20px] font-medium text-white">
            {formCopy(label)}
          </span>
          <span className="rounded-[8px] bg-[#ddeaf8]/[0.08] px-[4px] py-[1px] text-[11px] leading-[16px] font-medium text-[#b0b4ba]">
            {formCopy('Optional')}
          </span>
        </span>
        <span className="w-full text-[12px] leading-[16px] text-[#696e77]">
          {formCopy(subtitle)}
        </span>
      </span>
      <span className="absolute top-[1px] right-[1px] rounded-[6px] bg-[#ddeaf8]/[0.08] px-[6px] py-[2px] text-[11px] leading-[16px] font-medium text-white">
        {count}/{max}
      </span>
    </>
  );

  /*
   * 边框色带 `!`:全局 `button { @apply border-border }`(global.css)是**无层**
   * 规则,优先级压过 Tailwind 的 `@layer utilities` —— 不加重要修饰,凡是画在
   * <button> 上的 border 颜色一律被它吃掉(同一组类挪到 <div> 上就正常)。
   * 这条卡片在两段式下是 div、退化路径下是 button,两边共用同一串类。
   */
  const cardClass =
    'absolute inset-0 flex items-center gap-[12px] overflow-hidden rounded-[inherit] border border-[#ff24c5]/[0.98]! bg-[#f8008d]/[0.08] px-[12px] py-[8px] text-left transition-opacity duration-500';

  return (
    <div className="space-y-1">
      <div className="group/ref relative h-[64px] w-full rounded-[8px]">
        {twoStage ? (
          <div
            aria-hidden
            className={`${cardClass} pointer-events-none opacity-100 group-focus-within/ref:opacity-0 group-hover/ref:opacity-0`}
          >
            {cardInner}
          </div>
        ) : (
          <button
            type="button"
            onClick={onAdd}
            disabled={full}
            className={`${cardClass} cursor-pointer hover:bg-[#f8008d]/[0.15] disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {cardInner}
          </button>
        )}

        {twoStage && (
          <div className="pointer-events-none absolute inset-0 flex h-full items-center gap-[2px] overflow-hidden rounded-[inherit] opacity-0 transition-opacity duration-500 group-focus-within/ref:pointer-events-auto group-focus-within/ref:opacity-100 group-hover/ref:pointer-events-auto group-hover/ref:opacity-100">
            {onAddFromBrandKit ? (
              <>
                <SourceButton
                  testId="reference-source-images"
                  title={formCopy('From references')}
                  caption={formCopy('Characters and images')}
                  active={
                    activeSource === 'images' || activeSource === 'entities'
                  }
                  disabled={full}
                  icon={
                    <SourceTileIcon
                      src={REFERENCE_SOURCE_TILES.images}
                      alt="From references"
                    />
                  }
                  onClick={onAddFromEntities ?? onAdd}
                />
                <SourceButton
                  testId="reference-source-brandkit"
                  title={formCopy('From Brand Kit')}
                  caption={formCopy('Rules and visual assets')}
                  active={activeSource === 'brandkit'}
                  icon={
                    <SourceTileIcon
                      src={REFERENCE_SOURCE_TILES.brandKit}
                      alt="From Brand Kit"
                    />
                  }
                  onClick={onAddFromBrandKit}
                />
              </>
            ) : (
              <>
                <SourceButton
                  testId="reference-source-images"
                  title={formCopy('Images')}
                  active={activeSource === 'images'}
                  disabled={full}
                  icon={
                    <SourceTileIcon
                      src={REFERENCE_SOURCE_TILES.images}
                      alt="Images"
                    />
                  }
                  onClick={onAddFromImages ?? onAdd}
                />
                <SourceButton
                  testId="reference-source-entities"
                  title={formCopy('Characters & Worlds')}
                  active={activeSource === 'entities'}
                  disabled={full}
                  icon={
                    <SourceTileIcon
                      src={REFERENCE_SOURCE_TILES.entities}
                      alt="Characters & Worlds"
                    />
                  }
                  onClick={onAddFromEntities ?? onAdd}
                />
              </>
            )}
          </div>
        )}
      </div>

      {/*
       * 列数随**左面板**宽度走容器查询(`/panel` 由 workbench 的滚动容器
       * 尺寸是这一区「像不像」的主要变量。
       */}
      {refs && refs.length > 0 && onRemove ? (
        <div>
          <div className="grid grid-cols-3 items-start gap-1 pt-[4px] pb-[8px] @[380px]/panel:grid-cols-4 @[420px]/panel:grid-cols-5 @[530px]/panel:grid-cols-6">
            {refs.map((src, index) => (
              <ReferenceThumbCell
                key={`${src}-${index}`}
                src={src}
                index={index}
                onRemove={() => onRemove(index)}
                onPreview={onPreview ? () => onPreview(index) : undefined}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * 里的一张 3D 渲染图,不是画出来的渐变块 —— 此前 `Characters & Worlds` 那格
 * 是一颗没有任何图形的空粉圆)。素材已按展示性资源方针转存自有 R2
 * (assets.ts 的 REFERENCE_SOURCE_TILES)。unoptimized:R2 直链域不在
 * next/image 优化白名单,32px 贴图也无需再压。
 */
function SourceTileIcon({ src, alt }: { src: string; alt: string }) {
  const formCopy = useSharedFormCopy();
  return (
    <span className="relative size-8 shrink-0 overflow-hidden">
      <Image
        src={src}
        alt={formCopy(alt)}
        width={32}
        height={32}
        unoptimized
        className="size-8 object-cover"
      />
    </span>
  );
}

/**
 * 高亮态 = 该来源的面板正开着;`caption` 只有 brandKit 模型那一套有
 */
function SourceButton({
  testId,
  title,
  caption,
  icon,
  active = false,
  disabled = false,
  onClick,
}: {
  testId: string;
  title: string;
  caption?: string;
  icon: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      // 边框色的 `!` 见 ReferenceField 里 cardClass 上的注释(全局 button 规则)。
      className={`flex h-full flex-1 cursor-pointer items-center gap-[12px] overflow-hidden rounded-[8px] border p-[12px] text-left transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
        active
          ? 'border-[#ff24c5]/[0.98]! bg-[#f8008d]/[0.08]'
          : 'border-[#d6e1ff]/[0.02]! bg-[#16181a] hover:bg-[#1d2023]'
      }`}
    >
      <span className="shrink-0">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col items-start justify-center gap-[2px]">
        <span className="w-full truncate text-[13px] leading-[20px] font-medium text-white">
          {formCopy(title)}
        </span>
        {caption && (
          <span className="w-full truncate text-[12px] leading-[16px] text-[#43484e]">
            {formCopy(caption)}
          </span>
        )}
      </span>
    </button>
  );
}

/** 提示词输入,可带 Auto Polish 开关 / Prompt from Image 反推。 */
export function PromptField({
  placeholder,
  value,
  onChange,
  autoPolish,
  autoPolishOn,
  autoPolishDisabled,
  onAutoPolishChange,
  promptFromImage,
  onPromptFromImage,
  generateFromImage,
  onEnhance,
  enhancing,
  onClear,
  bare = false,
  maxLength,
}: {
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  autoPolish?: boolean;
  autoPolishOn?: boolean;
  /** 增强后端未开通(FAL key 未配)时置灰(诚实呈现,不留「开了没效果」的空开关)。 */
  autoPolishDisabled?: boolean;
  onAutoPolishChange?: (on: boolean) => void;
  promptFromImage?: boolean;
  onPromptFromImage?: () => void;
  /**
   * 图标 + 12px 文字)。与 Scan 同一动作(onPromptFromImage)。
   */
  generateFromImage?: boolean;
  /** 魔法棒:LLM 增强当前 prompt(仅传入时渲染;image-variations 面不传)。 */
  onEnhance?: () => void;
  enhancing?: boolean;
  onClear?: () => void;
  /**
   * 去掉自己的边框与底色。用在 `BlockSunken` 里 —— 那一层已经是框了,
   */
  bare?: boolean;
}) {
  const formCopy = useSharedFormCopy();
  const empty = value.trim().length === 0;
  return (
    <div
      className={`flex min-h-0 flex-1 flex-col gap-1 ${bare ? '' : 'rounded-[12px] border border-white/10 bg-black/20'}`}
    >
      {/*
        (可写区因此正好 100),占卡内余高 —— 内距落在这层,`minHeight={100}`
        给可写区,两者相加正好还原那 122。
        链,长提示词只会在框内滚,左栏那条 `overflow-y-auto` 永远不出现。
        换成 contenteditable 后框随内容长高、滚动落回左栏(见 prompt-editor.tsx)。
      */}
      <div className="flex min-h-0 w-full flex-1 flex-col px-2 pt-1.5 pb-4">
        <PromptEditor
          value={value}
          onChange={onChange}
          placeholder={formCopy(placeholder)}
          ariaLabel={formCopy('Prompt')}
          minHeight={100}
          maxLength={maxLength}
          className="text-[13px] leading-[20px] text-[#edeef0]"
        />
      </div>
      {/*
        36 见方、图标 16 的图标钮,**没有**文字按钮 —— 此前那颗
      */}
      <div className="flex flex-wrap items-center justify-start gap-y-1">
        {promptFromImage && (
          <button
            type="button"
            title={formCopy('Prompt from Image')}
            aria-label={formCopy('Scan')}
            onClick={onPromptFromImage}
            className="flex size-9 cursor-pointer items-center justify-center rounded-[8px] text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
          >
            <ScanFrameIcon className="size-4" />
          </button>
        )}
        {generateFromImage && (
          <button
            type="button"
            onClick={onPromptFromImage}
            className="flex h-9 cursor-pointer items-center gap-1 rounded-[8px] px-2 text-[12px] leading-4 text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
          >
            <GalleryIcon className="size-[11px]" />
            {formCopy('Generate from image')}
          </button>
        )}
        {onEnhance && (
          <button
            type="button"
            title={formCopy(enhancing ? 'Enhancing…' : 'Enhance prompt')}
            aria-label={formCopy('Enhance prompt')}
            disabled={empty || enhancing}
            onClick={onEnhance}
            className={`flex size-9 items-center justify-center rounded-[8px] transition-colors ${
              empty || enhancing
                ? 'cursor-not-allowed text-[#d9edff]/[0.36] opacity-50'
                : 'cursor-pointer text-[#b0b4ba] hover:bg-white/5 hover:text-white'
            } ${enhancing ? 'text-[#ff3bcd]' : ''}`}
          >
            {enhancing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <MagicPenIcon className="size-4" />
            )}
          </button>
        )}
        {onClear && (
          <button
            type="button"
            title={formCopy('Clear prompt')}
            aria-label={formCopy('Clear prompt')}
            disabled={empty}
            onClick={onClear}
            className={`flex size-9 items-center justify-center rounded-[8px] transition-colors ${
              empty
                ? 'cursor-not-allowed text-[#d9edff]/[0.36] opacity-50'
                : 'cursor-pointer text-[#b0b4ba] hover:bg-white/5 hover:text-white'
            }`}
          >
            <TrashBoldIcon className="size-4" />
          </button>
        )}
        {autoPolish && (
          <label
            title={formCopy(
              autoPolishDisabled
                ? 'Auto Polish is not available right now'
                : 'Automatically polish the prompt before generating'
            )}
            className={`ml-auto flex items-center gap-2 text-[13px] ${
              autoPolishDisabled
                ? 'cursor-not-allowed text-[#5c6166]'
                : 'cursor-pointer text-[#edeef0]'
            }`}
          >
            {formCopy('Auto Polish')}
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(autoPolishOn)}
              aria-label={formCopy('Auto Polish')}
              disabled={autoPolishDisabled}
              onClick={() => onAutoPolishChange?.(!autoPolishOn)}
              className={`relative h-5 w-9 rounded-full transition-colors ${
                autoPolishOn ? 'bg-[#ff3bcd]' : 'bg-white/15'
              } ${
                autoPolishDisabled
                  ? 'cursor-not-allowed opacity-50'
                  : 'cursor-pointer'
              }`}
            >
              <span
                className={`absolute top-0.5 size-4 rounded-full bg-white transition-all ${
                  autoPolishOn ? 'left-[18px]' : 'left-0.5'
                }`}
              />
            </button>
          </label>
        )}
      </div>
    </div>
  );
}

/**
 * 卡片式选择器(Output / Preset / Aspect Ratio)。
 *
 * 独立面板(覆盖在画廊上方,带标题,Escape/点外关闭)。浮层用 portal + fixed
 * 定位——左面板是 overflow-y-auto 滚动容器,absolute 会被剪裁。
 */
export function SelectCard({
  title,
  value,
  expanded,
  onToggle,
  icon = 'sliders',
  options,
  cols = 3,
  onSelect,
  children,
}: {
  title: string;
  value: string;
  expanded: boolean;
  onToggle: () => void;
  icon?: 'sliders' | 'sparkles';
  /**
   * 不给则弹层内容由 children 编排(Output/Quality 卡走那条路)。
   */
  options?: readonly { value: string; label: string; description: string }[];
  cols?: 2 | 3;
  onSelect?: (value: string) => void;
  children?: React.ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  const cardRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // 打开时按触发卡定位;面板高度未知,先按卡顶对齐,渲染后夹回视口。
  useLayoutEffect(() => {
    if (!expanded) {
      setPos(null);
      return;
    }
    const place = () => {
      const rect = cardRef.current?.getBoundingClientRect();
      if (!rect) return;
      const panelH = panelRef.current?.offsetHeight ?? 0;
      const top = Math.max(
        16,
        Math.min(rect.top, window.innerHeight - panelH - 16)
      );
      setPos({ top, left: rect.right + 12 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [expanded]);

  // Escape / 点外关闭(点回触发卡本身交给卡的 onToggle,不在这里重复关)。
  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onToggle();
    };
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (cardRef.current?.contains(target)) return;
      onToggle();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [expanded, onToggle]);

  return (
    // (外框 p-1 + 内层按钮 `4px 10px 4px 4px` + 48 见方图标格)。
    <div className="rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1">
      <button
        ref={cardRef}
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center gap-3 rounded-[14px] p-1 pr-2.5 text-left transition-colors hover:bg-white/[0.07]"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-[#d6e1ff]/[0.04]">
          {icon === 'sparkles' ? (
            <Sparkles size={20} className="text-[#edeef0]" />
          ) : (
            <SlidersHorizontal size={20} className="text-[#edeef0]" />
          )}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-[12px] font-medium text-[#696e77]">
            {formCopy(title)}
          </span>
          <span className="truncate text-[14px] font-medium text-[#edeef0]">
            {value}
          </span>
        </span>
        <ChevronRight
          size={16}
          className={`ml-auto shrink-0 text-[#9ba1a6] transition-transform ${
            expanded ? 'rotate-90' : ''
          }`}
        />
      </button>
      {expanded &&
        options &&
        createPortal(
          /*
           * 壳 320 宽 #1b1d1f r16 p8 border rgba(214,225,255,.12);标题行
           * h36 p8 内 13px/500 #b0b4ba;网格 3 列 gap2 r12 底
           * rgba(214,225,255,.04);格子 r12 p[10px_8px] 居中,名 13px/500
           */
          <div
            ref={panelRef}
            role="dialog"
            aria-label={formCopy(title)}
            style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
            className="fixed z-40 w-[320px] max-w-[calc(100vw-32px)] rounded-[16px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] p-2"
          >
            <p className="px-2 py-2 text-[13px] font-medium text-[#b0b4ba]">
              {formCopy(title)}
            </p>
            <div
              role="radiogroup"
              aria-label={formCopy(title)}
              className={`grid ${cols === 2 ? 'grid-cols-2' : 'grid-cols-3'} gap-0.5 rounded-[12px] border border-[#d6e1ff]/[0.02] bg-[#d6e1ff]/[0.04]`}
            >
              {options.map((option) => {
                const active = option.label === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onSelect?.(option.value)}
                    className={`flex cursor-pointer flex-col items-center gap-1 rounded-[12px] px-2 py-2.5 text-center transition-colors ${
                      active ? 'bg-[#d9edfe]/15' : 'hover:bg-white/5'
                    }`}
                  >
                    <span className="text-[13px] font-medium text-[#edeef0]">
                      {formCopy(option.label)}
                    </span>
                    <span className="text-[12px] font-medium text-[#696e77]">
                      {formCopy(option.description)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
      {expanded &&
        !options &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={formCopy(title)}
            style={{
              top: pos?.top ?? -9999,
              left: pos?.left ?? -9999,
            }}
            className="fixed z-40 w-[440px] max-w-[calc(100vw-32px)] rounded-[16px] border border-white/[0.08] bg-[#1a1b1d] p-4 shadow-[0_16px_48px_rgba(0,0,0,0.55)]"
          >
            <p className="text-[13px] font-semibold text-white">
              {formCopy(title)}
            </p>
            <div className="mt-3 space-y-3">{children}</div>
          </div>,
          document.body
        )}
    </div>
  );
}

/**
 * 参数网格里的**开关卡**:SelectCard 同款外壳(48px 图标格 + 标题 + 值),
 * Output 之后的 `grid grid-cols-2` 里 —— 不是提示词框下的一行裸开关。
 * 设计为通用件(icon/label 均入参),别的域要摆开关卡直接复用。
 */
export function SwitchCard({
  title,
  checked,
  onChange,
  icon,
}: {
  title: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** 48 格里的图标;缺省推杆(与 SelectCard 默认一致)。 */
  icon?: React.ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={formCopy(title)}
        onClick={() => onChange(!checked)}
        className="flex w-full cursor-pointer items-center gap-3 rounded-[14px] p-1 pr-2.5 text-left transition-colors hover:bg-white/[0.07]"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-[#d6e1ff]/[0.04]">
          {icon ?? <SlidersHorizontal size={20} className="text-[#edeef0]" />}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[12px] font-medium text-[#696e77]">
            {formCopy(title)}
          </span>
          <span className="text-[14px] font-medium text-[#edeef0]">
            {formCopy(checked ? 'On' : 'Off')}
          </span>
        </span>
        <span
          aria-hidden="true"
          className={`relative ml-auto h-5 w-9 shrink-0 rounded-full transition-colors ${
            checked ? 'bg-[#ff3bcd]' : 'bg-white/15'
          }`}
        >
          <span
            className={`absolute top-0.5 size-4 rounded-full bg-white transition-all ${
              checked ? 'left-[18px]' : 'left-0.5'
            }`}
          />
        </span>
      </button>
    </div>
  );
}

/** 分段选择器(2~3 段)。 */
export function Segmented({
  options,
  value,
  onChange,
  label,
}: {
  options: SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  const formCopy = useSharedFormCopy();
  return (
    /*
     * Mode 两段):
     *   容器 42 高、**无内距**、gap 2、r12、底 rgba(214,225,255,.04)、
     *   1px rgba(214,225,255,.02) 边;
     *   段本身 40 高、r12、内距 `10px 8px`,选中态另盖一层
     *   rgba(214,235,253,.19) + 1px rgba(211,237,248,.11) 的浮层。
     * 此前是「黑 25% 底 + 3px 内距 + 36 高 + r8/r10 + 选中白 12%」——
     * 选中态也少了那道亮边。
     */
    <div
      role="radiogroup"
      aria-label={formCopy(label)}
      className="relative grid gap-[2px] rounded-[12px] border border-[#d6e1ff]/[0.02] bg-[#d6e1ff]/[0.04]"
      style={{
        gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
      }}
    >
      {/*
        rounded-[12px] pointer-events-none … transition-all duration-200
        ease-out` + `left:50%;width:50%` 之类的分数定位),点别的段时它
        200ms 滑过去 —— 此前把选中色画在按钮自己身上,只有原地淡入淡出。
      */}
      {options.some((option) => option.value === value) && (
        <div
          aria-hidden
          className="pointer-events-none absolute h-full rounded-[12px] border border-[#d3edf8]/[0.11] bg-[#d6ebfd]/[0.19] transition-all duration-200 ease-out"
          style={{
            left: `${(options.findIndex((option) => option.value === value) / options.length) * 100}%`,
            width: `${100 / options.length}%`,
          }}
        />
      )}
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          // 段文字 13px/20/500;选中 #edeef0、未选中 rgba(217,237,255,.36)。
          // 底色/边全在滑动层上,按钮自己保持透明。
          className={`relative h-10 cursor-pointer rounded-[12px] px-2 py-2.5 text-[13px] leading-5 font-medium transition-colors ${
            option.value === value
              ? 'text-[#edeef0]'
              : 'text-[#d9edff]/[0.36] hover:text-[#edeef0]'
          }`}
        >
          {formCopy(option.label)}
        </button>
      ))}
    </div>
  );
}

/** 比例网格:每格带按比例缩放的形状图标。 */
/**
 * 底 rgba(214,225,255,.04) / 1px rgba(214,225,255,.02)),标题在卡外。
 * 与 Output 卡里那种「卡内嵌一行小网格」不是同一个东西,所以做成独立组件
 */
export function AspectGridCard({
  options,
  value,
  onChange,
  columns = 5,
}: {
  options: AspectRatio[];
  value: AspectRatio;
  onChange: (value: AspectRatio) => void;
  columns?: number;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div
      role="radiogroup"
      aria-label={formCopy('Aspect ratio')}
      className="grid gap-[2px] rounded-[12px] border border-[#d6e1ff]/[0.02] bg-[#d6e1ff]/[0.04] p-[4px]"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {options.map((option) => {
        const checked = option === value;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => onChange(option)}
            // 56 高 = py8 + 图标 20 + gap4 + 标签 16。选中底
            className={`relative flex cursor-pointer flex-col items-center justify-center gap-[4px] rounded-[10px] px-[6px] py-[8px] transition-colors ${
              checked ? 'bg-[#d9edfe]/[0.15]' : 'hover:bg-[#d9edfe]/[0.09]'
            }`}
          >
            <AspectGlyph
              ratio={option}
              className={`size-[20px] ${checked ? 'text-[#edeef0]' : 'text-[#b0b4ba]'}`}
            />
            <span
              className={`text-[12px] leading-[16px] font-medium ${
                checked ? 'text-[#edeef0]' : 'text-[#b0b4ba]'
              }`}
            >
              {option}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function AspectGrid({
  options,
  value,
  onChange,
  columns = 5,
}: {
  options: AspectRatio[];
  value: AspectRatio;
  onChange: (value: AspectRatio) => void;
  columns?: number;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div
      role="radiogroup"
      aria-label={formCopy('Aspect ratio')}
      className="grid gap-1"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {options.map((option) => {
        const isAuto = option === 'Auto';
        const [w, h] =
          option === 'Original' || isAuto
            ? [1, 1]
            : option.split(':').map(Number);
        const scale = 18 / Math.max(w, h);
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={option === value}
            onClick={() => onChange(option)}
            className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[8px] py-2 transition-colors ${
              option === value ? 'bg-white/12' : 'hover:bg-white/5'
            }`}
          >
            {isAuto ? (
              <span
                aria-hidden="true"
                className={`flex h-[18px] items-center justify-center ${
                  option === value ? 'text-white' : 'text-[#9ba1a6]'
                }`}
              >
                <Sparkles size={16} />
              </span>
            ) : (
              <span
                aria-hidden="true"
                className={`rounded-[3px] border ${
                  option === value ? 'border-white' : 'border-[#9ba1a6]'
                }`}
                style={{ width: w * scale, height: h * scale }}
              />
            )}
            <span
              className={`text-[11px] ${
                option === value ? 'text-white' : 'text-[#9ba1a6]'
              }`}
            >
              {option}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * 转角杆、image-upscale/topaz-lab 的 Upscale factor —— **同一个控件**,
 * 逐项相等):
 *
 *   轨 6px / r100 / 剩余段 rgba(221,234,248,.08) / 已填充段 #ff82db,
 *   把手 18px 纯白 + 1px rgba(214,225,255,.12) 描边。
 *
 * 此前是「轨 4px、剩余段白 15%、填充段 #ff3bcd、把手 14px 无描边」——
 * 五个数没有一个对得上:轨细一圈、把手小 4px、填充段用的是 Generate 键
 * 那支更饱和的粉。原生 `accent-color` 做不到「粉轨白把手」(它把两者刷成
 * 同色),所以仍走 linear-gradient 背景 + 伪元素把手。
 */
const RANGE_CLASS =
  'h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none ' +
  '[&::-moz-range-thumb]:size-[18px] [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-[#d6e1ff]/[0.12] [&::-moz-range-thumb]:bg-white ' +
  '[&::-webkit-slider-thumb]:size-[18px] [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-[#d6e1ff]/[0.12] [&::-webkit-slider-thumb]:bg-white';

function rangeBackground(min: number, max: number, value: number): string {
  const span = max - min;
  const filled = span > 0 ? ((value - min) / span) * 100 : 0;
  const clamped = Math.min(100, Math.max(0, filled));
  return `linear-gradient(to right, #ff82db 0%, #ff82db ${clamped}%, rgba(221,234,248,0.08) ${clamped}%, rgba(221,234,248,0.08) 100%)`;
}

/**
 * 0 与负值不带)。
 */
function readoutText(
  value: number,
  unit: string,
  precision?: number,
  signed?: boolean
): string {
  const shown =
    typeof precision === 'number' ? value.toFixed(precision) : String(value);
  return `${signed && value > 0 ? '+' : ''}${shown}${unit}`;
}

/** 滑杆,带读数与可选 Reset。三种读数排布见 types.ts 的 `readout`。 */
export function SliderField({
  title,
  min,
  max,
  value,
  unit,
  step = 1,
  resettable,
  readout,
  precision,
  signed,
  onChange,
  onReset,
}: {
  title: string;
  min: number;
  max: number;
  value: number;
  unit: string;
  step?: number;
  resettable?: boolean;
  readout?: 'block' | 'inline' | 'none';
  precision?: number;
  /** 正值读数带 `+`(camera-angle 两根转角杆;见 types.ts)。 */
  signed?: boolean;
  onChange: (value: number) => void;
  onReset?: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const track = (
    <>
      {/*
        居中、18px 的把手上下各溢出 6px。此前轨道是裸 input 直接落在容器里,
        把手只能靠溢出自己找地方,行高由 4px 的轨说了算 —— 上下两侧都压线。
      */}
      <div className="flex h-6 items-center">
        <input
          type="range"
          aria-label={formCopy(title)}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className={RANGE_CLASS}
          style={{ background: rangeBackground(min, max, value) }}
        />
      </div>
      {/*
        文案是 `-90°` 连写 —— 此前 `{min}` 与 `{unit}` 分行,JSX 在两者之间
        塞了一个空格,线上渲染成 `-90 °`。
      */}
      <div className="mt-0.5 flex justify-between text-[12px] leading-4 font-medium text-[#696e77]">
        <span>{`${min}${unit}`}</span>
        <span>{`${max}${unit}`}</span>
      </div>
    </>
  );

  // Advanced 折叠区内的紧凑行:标题灰小、与读数同行,轨道住在下沉卡里。
  if (readout === 'inline') {
    return (
      <div>
        <div className="mb-1.5 flex items-center">
          <span className="text-[12px] text-[#9ba1a6]">{formCopy(title)}</span>
          <span className="ml-auto text-[12px] text-[#9ba1a6]">
            {readoutText(value, unit, precision, signed)}
          </span>
        </div>
        <div className="rounded-[12px] border border-white/[0.06] bg-black/20 px-3 py-2.5">
          {track}
        </div>
      </div>
    );
  }

  // 卡壳与 Block 同款(p-1 + 标题自带 `8px 12px`),垂直节奏才对得上。
  if (readout === 'block') {
    return (
      <div className="flex flex-col gap-1 rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1">
        <p className="px-3 py-2 text-[14px] font-semibold text-white">
          {formCopy(title)}
        </p>
        <div className="px-3 pb-2">
          <p className="text-right text-[12px] text-[#696e77]">
            {readoutText(value, unit, precision, signed)}
          </p>
          <div className="mt-2">{track}</div>
        </div>
      </div>
    );
  }

  return (
    /*
     * 这一形态**不是**一块扁平小卡,是与别处区块同款的两层壳 ——
     *
     *   区块卡 450×134(#16181a / r16 / 1px rgba(214,225,255,.02) / p4 / gap4)
     *   ├ 标题行 440×36(`8px 12px`):标题 14/20/600 白;
     *   └ 卡内容 440×84(`0 12px 16px`)
     *       └ 下沉框 416×68(#16181a / r12 / 1px rgba(214,225,255,.12) / p12)
     *
     * 此前是「r14 / #101112 底 / 白 6% 边 / p12」的单层卡,高 106:少了整条
     * 标题行的 36,底色与圆角也是另一套;读数 #9ba1a6 偏亮,Reset 还多挂了
     */
    <Block
      title={formCopy(title)}
      action={
        <span className="flex items-center gap-2">
          {readout !== 'none' && (
            <span className="text-[12px] leading-4 text-[#696e77]">
              {readoutText(value, unit, precision, signed)}
            </span>
          )}
          {resettable && (
            <button
              type="button"
              onClick={onReset}
              className="cursor-pointer text-[12px] leading-4 text-[#696e77] transition-colors hover:text-white"
            >
              {formCopy('Reset')}
            </button>
          )}
        </span>
      }
    >
      <div className="px-3 pb-4">
        <div className="rounded-[12px] border border-[#d6e1ff]/[0.12] bg-[#16181a] p-3">
          {track}
        </div>
      </div>
    </Block>
  );
}

/**
 * 独立一段)。标题行「Negative Prompt + Optional」,下面一个矮 textarea。
 *
 * 只在模型 `extras.negativePrompt` 声明时渲染 —— 端点没有 negative_prompt
 * 字段的模型摆出来就是假开关(送过去 422),与 quality/Format 同一条门控纪律。
 */
export function NegativePromptField({
  value,
  onChange,
  placeholder = 'Low quality, blurry, distorted, etc.',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const formCopy = useSharedFormCopy();
  /*
   * (border + r16 + p-1)→ 标题行带 16px ⓘ(hover 出「What you do NOT want
   * to see in the image.」)+ Optional 徽章 → 里层再一圈 border r12 包住
   * min-h-80 的 textarea。此前是裸标签 + 裸框,没壳、没 ⓘ、没那句解释。
   */
  return (
    <div className="flex flex-col gap-1 rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1">
      <div className="flex items-center gap-1.5 px-2 pt-1">
        <p className="text-[13px] font-medium text-[#edeef0]">
          {formCopy('Negative Prompt')}
        </p>
        <span className="group/nptip relative flex items-center">
          <InfoCircleIcon className="size-4 text-[#696e77]" />
          <span
            role="tooltip"
            className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 w-max max-w-[220px] -translate-x-1/2 rounded-[8px] bg-[#26282c] px-2.5 py-1.5 text-[12px] leading-[16px] text-[#edeef0] opacity-0 shadow-[0_4px_16px_rgba(0,0,0,0.45)] transition-opacity duration-150 group-hover/nptip:opacity-100"
          >
            {formCopy('What you do NOT want to see in the image.')}
          </span>
        </span>
        <span className="rounded-[4px] bg-white/5 px-1.5 py-0.5 text-[11px] text-[#9ba1a6]">
          {formCopy('Optional')}
        </span>
      </div>
      <div className="rounded-xl border border-[#d3edf8]/[0.11] px-3 py-2">
        <textarea
          aria-label={formCopy('Negative Prompt')}
          placeholder={formCopy(placeholder)}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          style={{ backgroundColor: 'transparent' }}
          className="min-h-[80px] w-full resize-none text-[13px] leading-[20px] text-[#edeef0] outline-none placeholder:text-[#696e77]"
        />
      </div>
    </div>
  );
}

/**
 * 语义与键盘可达,视觉由 peer 伪类驱动。
 */
export function SwitchField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <label className="flex cursor-pointer items-center justify-between py-1">
      <span className="text-[13px] font-semibold text-white">
        {formCopy(label)}
      </span>
      <span className="relative inline-flex">
        <input
          type="checkbox"
          role="switch"
          aria-checked={checked}
          aria-label={formCopy(label)}
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="peer size-0 opacity-0"
        />
        <span
          aria-hidden="true"
          className="block h-[22px] w-[38px] rounded-full bg-white/15 transition-colors peer-checked:bg-[#ff3bcd]"
        />
        <span
          aria-hidden="true"
          className="absolute top-[3px] left-[3px] size-4 rounded-full bg-white transition-transform peer-checked:translate-x-4"
        />
      </span>
    </label>
  );
}

/** 复选框行。 */
export function CheckboxField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    /*
     * 勾选框 16 见方、accent 用 Generate 那支 #fb23c2(不是滑杆的 #ff3bcd),
     * 文案 13/18/400 纯白。此前是 `py-1` 撑到 28 高、accent 拿错了粉。
     */
    <label className="flex cursor-pointer items-center justify-center gap-2 text-[13px] leading-[18px] text-white">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 cursor-pointer accent-[#fb23c2]"
      />
      {formCopy(label)}
    </label>
  );
}

/** 多模型兼容性提示条。 */
export function Notice({ text }: { text: string }) {
  const formCopy = useSharedFormCopy();
  return (
    <p className="rounded-[12px] border border-[#ff3bcd]/25 bg-[#ff3bcd]/8 p-3 text-[12px] text-[#f0b6e0]">
      {formCopy(text)}
    </p>
  );
}

/** 数量步进器 `− n/max +`。 */
export function CountStepper({
  value,
  max,
  onChange,
  variant = 'bar',
  noun = 'image',
}: {
  value: number;
  max: number;
  onChange: (value: number) => void;
  /**
   * 分别念的是 `Decrease image count` / `Decrease video count`,我们此前
   * 两面共用组件、也就共用了 `image`,屏幕阅读器在 Text to Video 上把
   * 视频条数念成图片张数(2026-08-31 复量)。
   */
  noun?: 'image' | 'video';
  /**
   * - `bar`(change-background 等,与 sticky 提交条同住):固定 48×130、
   *   底 #1b1d1f、边 rgba(214,225,255,.02);
   * - `inline`(multi-view,提交条静态内联):不定尺寸(内容撑出 46.67)、
   *   底 #16181a、边 rgba(211,237,248,.11) —— 那道边明显得多。
   */
  variant?: 'bar' | 'inline';
}) {
  const formCopy = useSharedFormCopy();
  if (variant === 'inline') {
    const stepClass =
      'flex size-[36.667px] cursor-pointer items-center justify-center rounded-[18px] p-[10px] text-white transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent';
    return (
      <div className="flex shrink-0 items-center gap-[6px] rounded-[12px] border border-[#d3edf8]/[0.11] bg-[#16181a] p-[4px]">
        <button
          type="button"
          aria-label={formCopy(`Decrease ${noun} count`)}
          disabled={value <= 1}
          onClick={() => onChange(Math.max(1, value - 1))}
          className={stepClass}
        >
          <MinusIcon className="size-[16.667px]" />
        </button>
        <span className="flex h-6 items-baseline gap-[2px] px-1 text-[15px] whitespace-nowrap">
          <span className="font-semibold text-white">{value}</span>
          <span className="font-normal text-[#696e77]">/ {max}</span>
        </span>
        <button
          type="button"
          aria-label={formCopy(`Increase ${noun} count`)}
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className={stepClass}
        >
          <AddIcon className="size-[16.667px]" />
        </button>
      </div>
    );
  }
  return (
    /*
     * p4、1px rgba(214,225,255,.02) 边、#1b1d1f 底,两颗 37 见方的圆钮把
     * 中间的数字撑到两端。此前这里是「透明容器 + 24 见方小钮」(P2#11 那次
     */
    <div className="flex h-12 w-[130px] shrink-0 items-center justify-between gap-1.5 rounded-[12px] border border-[#d6e1ff]/[0.02] bg-[#1b1d1f] p-1">
      <button
        type="button"
        aria-label={formCopy(`Decrease ${noun} count`)}
        disabled={value <= 1}
        onClick={() => onChange(Math.max(1, value - 1))}
        className="flex size-[37px] cursor-pointer items-center justify-center rounded-[18px] text-white transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
      >
        <MinusIcon className="size-[16.667px]" />
      </button>
      <span className="flex h-6 items-baseline gap-[2px] px-1 text-[15px] whitespace-nowrap">
        <span className="font-semibold text-white">{value}</span>
        <span className="font-normal text-[#696e77]">/ {max}</span>
      </span>
      <button
        type="button"
        aria-label={formCopy(`Increase ${noun} count`)}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        className="flex size-[37px] cursor-pointer items-center justify-center rounded-[18px] text-white transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
      >
        <AddIcon className="size-[16.667px]" />
      </button>
    </div>
  );
}

export function GenerateButton({
  credits,
  label = 'Generate',
  busy,
  disabled,
  onClick,
}: {
  credits: number;
  /** 主钮文案;缺省 `Generate`(聊天列的表单面板要换成宿主给的字)。 */
  label?: string;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="submit"
      onClick={onClick}
      disabled={busy || disabled}
      // #fb23c2;未激活 = 同色 + opacity .5。
      // radius 12、gap 6、文字 15px/700/24、内距 `8px 8px 12px`,外加两道
      // inset 阴影 —— 底下 4px 的 #ed00b5 压出「厚底键帽」,顶上 1px 提亮。
      // 按下时整键下沉 1px(active:translate)。
      //
      // h-12(48)——多出的 4px 被 items-center 均摊回上下,那道 4px 厚底就
      // 不再压在文字正下方,键帽看着虚了一圈。face-swap / create-image
      // 两面复量都是 44。
      className="group inline-flex w-full flex-1 cursor-pointer items-center justify-center gap-1.5 overflow-hidden rounded-[12px] bg-[#fb23c2] px-2 pt-2 pb-3 text-[15px] leading-6 font-bold tracking-[-0.08px] text-white shadow-[inset_0_-4px_0_0_#ed00b5,inset_0_1px_0_0_#ed00b5] transition hover:brightness-105 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100 disabled:active:translate-y-0"
    >
      <span className="min-w-0 truncate">
        {formCopy(busy ? 'Generating…' : label)}
      </span>
      {!busy && (
        <span className="flex shrink-0 items-center gap-[2px]">
          <EnhanceIcon className="size-4" />
          {credits}
        </span>
      )}
    </button>
  );
}
