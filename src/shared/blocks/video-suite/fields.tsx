'use client';

/**
 * Video Suite 控件库 —— `VideoField` 每个 kind 一个受控展示控件。
 *
 * ## 纪律(与 image-suite/fields.tsx 同源)
 *
 * 1. **纯展示 + 受控**:控件不自带业务状态,值与回调一律由渲染器给。
 *    工具面之间的差异全部落在 data.ts 的声明里,控件只认 kind 不认工具 ——
 *    这样 14 个面共用一套渲染路径,新增一面不需要动这里任何一行。
 * 2. **色板不发明**:底色/圆角/间距沿用图像域现成 token ——
 *    区块卡 `#101112` r16、卡内可点面 `#1a1a1a`、次级底
 *    `rgba(221,234,248,.08)`、虚线边 `rgba(211,237,248,.11)`、
 *    卡边 `rgba(214,225,255,.02)`、强调粉 `#fb23c2`(开关沿用 `#ff3bcd`)。
 * 3. **媒体占位**:缩略图一律由调用方传 URL,缺位时退化为纯色块 ——
 *    `suite-icons`;两处都没有的才拿 lucide 里形状最接近的顶上。
 **/
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import Image from 'next/image';
import {
  ArrowLeftRight,
  Brush,
  Camera,
  Clock,
  Layers,
  Loader2,
  Mic,
  Pencil,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  User,
  X,
  ZoomIn,
} from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { AUDIO_UPLOAD_COVER_IMAGE } from '@/shared/blocks/audio-suite/assets';
import {
  AudioPlayerTile,
  AudioUploadDropIcon,
} from '@/shared/blocks/audio-suite/upload-tile';
import { appHomeAsset } from '@/shared/blocks/home/assets';
import {
  OaBrandKit,
  OaBrandKitFill,
  OaDownload,
  OaKitPlusBold,
  OaSound,
  OaTypeVideo,
  OaVideo,
} from '@/shared/blocks/icons/oa';
import { AssetAnchoredPopover } from '@/shared/blocks/image-suite/asset-anchored-popover';
import {
  assetUrl,
  corsSafeUrl,
  referenceMediaKind,
  videoFrameUrl,
} from '@/shared/blocks/image-suite/asset-url';
import type { PromptCameraPresetConfig } from '@/shared/blocks/image-suite/prompt-camera-preset';
import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import type {
  PromptReferenceConfig,
  PromptReferenceOption,
} from '@/shared/blocks/image-suite/prompt-reference-mention';
import { ModelBrandIcon } from '@/shared/blocks/image-suite/provider-icons';
import {
  AddIcon,
  GalleryIcon,
  RefreshArrowIcon,
  ReverseTimeArrowIcon,
  SearchZoomInIcon,
  TrashIcon,
  UploadArrowIcon,
} from '@/shared/blocks/image-suite/suite-icons';
import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import { useAssetLibrary } from '@/shared/hooks/use-asset-library';
import {
  BLUR_BG_WIDTH,
  mediaTransformUrl,
  PREVIEW_WIDTH,
} from '@/shared/lib/media-transform';

import {
  AudioLevelsIcon,
  CameraMovementIcon,
  CardArrowIcon,
  CubeIcon,
  LipsIcon,
  MagicpenIcon,
  MagicStarIcon,
  MaximizeIcon,
  MessageIcon,
  OutputSettingIcon,
  RgbModeIcon,
  ScanFrameIcon,
  TrashBoldIcon,
  VideoCameraIcon,
  VideoPlayIcon,
  VolumeHighIcon,
} from './icons';
import { LanguageFlag } from './language-flags';
import { ReferenceAddIcon, ReferenceFrameSwapIcon } from './reference-add-icon';
import type {
  PickerFilledAction,
  VideoCardGalleryItem,
  VideoCardIcon,
} from './types';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';

/* ------------------------------------------------------------------ *
 * 共用皮肤常量
 * ------------------------------------------------------------------ */

/**
 * 卡壳:区块卡(Block)与三张「行卡」(modelCard / selectCard / switchRow)
 * 抽成常量而不是各写一遍:这四处只要有一处改了皮,视觉就会分叉。
 */
/*
 * rgb(22,24,26))。此前写的 `#101112` 是面板底色本身,卡与面板因此糊成一片
 * 卡的边界,那圈 2% 描边只是描边。
 *
 * 投放区(DROPZONE)反倒真的是 `#101112`:它比卡**更暗**,压在卡里。两处
 * 色号相邻但不同源,不能合并成一个常量。
 */
const CARD_SHELL =
  'rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1';

/**
 * 2026-08-31:图标底从 40 涨到 48 之后这里**不能再留自己的 4px 内距** ——
 * 合出来的几何一样(1 + 4 + 48 + 4 + 1 = 58)。右内距同理要减掉卡壳那 4px:
 */
const CARD_ROW =
  'flex w-full cursor-pointer items-center gap-3 rounded-[14px] pr-1.5 text-left transition-colors hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent';

/**
 * 行卡左侧 48×48 图标底。
 *
 * **48×48 + rgba(214,225,255,0.04)** —— 卡高同为 58,差的 8px 全在图标底上。
 */
const ICON_BOX =
  'flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-[#d6e1ff]/[0.04] text-[#edeef0]';

/**
 * 按展示性资源方针转存到我们自己的 R2,不热链)。
 */
const REFERENCE_STACK_THUMB = appHomeAsset('suite-video/reference-thumb.webp');

/**
 * (三张常量图,四种文案共用两张),不是单色图标 —— 我们此前画的是灰底
 * 圆角方块里一颗线框相册,并排一眼就不一样。
 *
 * 2026-08-31 按 docs/development.md 的展示性资源方针把原件转存自有 R2(不热链外站)。
 */
const SOURCE_THUMBS = {
  media: appHomeAsset('suite-video/source-media.webp'),
  /** `Characters` / `Characters & Worlds` 共用。 */
  entity: appHomeAsset('suite-video/source-entity.webp'),
  brandKit: appHomeAsset('suite-video/source-brand-kit.webp'),
} as const;

/** 投放区:虚线框 + 与区块同色的底(边界靠虚线交代,不靠色差)。 */
/** 按扩展名认视频(与 video-form-panel 同一判据);主体槽有货态按它分画面 / 视频。 */
const VIDEO_URL_RE = /\.(mp4|mov|webm|m4v)(\?|#|$)/i;

const DROPZONE =
  'flex w-full flex-col items-center justify-center gap-3 overflow-clip rounded-[12px] border border-dashed bg-[#101112] px-2 text-center transition-colors duration-300';

/** 投放区边框:平时 / 拖入时 两态。 */
const DROPZONE_IDLE = 'border-[#d3edf8]/[0.11] hover:border-white/30';
const DROPZONE_OVER = 'border-white/50 bg-white/5';

/**
 * (垫的是外壳那层)。图卡型与纯文字型共用同一套辉光,只有卡高不同;
 * 少抄任何一层,卡上下缘那圈亮粉边就整个不见(图像域踩过这个坑)。
 */
const MODE_TAB_ACTIVE_BG = [
  'radial-gradient(40.23% 21.05% at 49.78% 0%, rgba(255,255,255,0.37) 0%, rgba(118,52,142,0) 100%)',
  'radial-gradient(64.38% 127.63% at 51.44% 189.47%, rgb(255,75,207) 0%, rgba(255,75,207,0.14) 75.41%, rgba(255,75,207,0) 100%)',
  'radial-gradient(62.56% 123.04% at 56.08% -62.5%, rgb(255,75,207) 0%, rgba(255,75,207,0.14) 63.27%, rgba(255,75,207,0) 100%)',
  'radial-gradient(132.84% 167.33% at 3.65% -101.97%, rgba(255,75,207,0.7) 0%, rgba(255,75,207,0.3) 52.68%, rgba(255,75,207,0.24) 62.41%, rgba(255,75,207,0) 100%)',
  'radial-gradient(108.19% 123.4% at 103.21% -59.87%, rgba(255,75,207,0.7) 0%, rgba(255,75,207,0.3) 45.38%, rgba(255,75,207,0.24) 56.19%, rgba(255,75,207,0) 100%)',
].join(', ');

/**
 * 文件框 / 拖放交给 onUploadFiles 的文件(LQW-169)。
 *
 * 一律传**快照数组**,不传实时 FileList:文件框 onChange 紧接着同步把
 * `event.target.value` 清成空串(同一个文件连选两次也要触发 change),浏览器
 * 随之把同一只 FileList 清空。下游若在 await / .then 之后才读 `files[0]`
 * (LQW-166 的「先探本地元数据再传」正是这样),拿到的就是 undefined ——
 * 零次上传、槽位空、无报错。
 */
export type PickedFiles = FileList | readonly File[] | null;

function snapshotFiles(files: FileList | null): File[] | null {
  return files ? Array.from(files) : null;
}

/* ------------------------------------------------------------------ *
 * 区块外壳
 * ------------------------------------------------------------------ */

/**
 * 区块卡容器:标题 + 可选副题 + 标题行右侧动作位 + 内容。
 *
 * 与 image-suite 的 `Block` 同形:外层只有 4px 内距,标题自带 `8px 12px`,
 * 内容因此**铺满卡内宽**。此前图像域在这里用过 p-3,结果每个区块凭空高出
 * 16px、内容还被再收窄 8px —— 整列的垂直节奏就是这么一路错开的。
 */
export function Block({
  title,
  caption,
  optional,
  action,
  className,
  referenceHeading = false,
  children,
}: {
  referenceHeading?: boolean;
  className?: string;
  title?: string;
  caption?: string;
  /** 标题后那枚 `Optional` 徽章(Smart Shot 的 Add references 等)。 */
  optional?: boolean;
  /** 标题行右侧动作位(Maximize / Multi-shot 开关)。 */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div
      className={
        referenceHeading
          ? 'flex flex-col rounded-[16px] bg-[#16181a]'
          : `flex flex-col gap-1 ${CARD_SHELL} ${className ?? ''}`
      }
    >
      {(title || caption) && (
        // 标题与副题同住**一个** `px-3 py-2` 的头部,两行之间 gap 4 ——
        // 副题若拆成标题格外面的一段,有副题的卡会整整高出 6px。
        <div
          className={
            referenceHeading
              ? 'flex h-14 shrink-0 flex-col justify-center px-4'
              : 'flex flex-col gap-1 px-3 py-2'
          }
        >
          <div className="flex w-full items-center gap-2">
            <span
              className={
                referenceHeading
                  ? 'suite-typography truncate text-[14px] leading-5 font-semibold text-white'
                  : 'truncate text-[14px] leading-[20px] font-semibold text-white'
              }
            >
              {formCopy(title)}
            </span>
            {optional && <OptionalBadge />}
            {action && (
              <span className="ml-auto flex items-center">{action}</span>
            )}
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
 * 裸标题行(`sectionTitle` kind)—— Replace Character 的 `Settings` 这类
 * 凭空多出一圈边。Choose reference background/lighting 两行**不是**这个
 */
export function SectionHeading({
  title,
  caption,
  optional,
}: {
  title: string;
  caption?: string;
  optional?: boolean;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="flex flex-col gap-1 px-1 pt-1">
      <div className="flex items-center gap-2">
        <span className="truncate text-[14px] leading-[20px] font-semibold text-white">
          {formCopy(title)}
        </span>
        {optional && <OptionalBadge />}
      </div>
      {caption && (
        <p className="text-[12px] leading-4 text-[#696e77]">
          {formCopy(caption)}
        </p>
      )}
    </div>
  );
}

function OptionalBadge() {
  const formCopy = useSharedFormCopy();
  return (
    <span className="shrink-0 rounded-[5px] bg-[#ddeaf8]/[0.08] px-1.5 py-0.5 text-[10px] leading-4 text-[#9ba1a6]">
      {formCopy('Optional')}
    </span>
  );
}

/**
 * Auto Polish)是同一颗,所以只画一次:32×20 轨、16 把手,开态粉 `#ff3bcd`
 * (与图像域滑杆/开关同一支粉),关态走次级底。
 */
function Switch({
  checked,
  onChange,
  label,
  disabled,
  currentStyle = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** 无可见文字标签时给(a11y);有 <label> 包裹时可省。 */
  label?: string;
  disabled?: boolean;
  currentStyle?: boolean;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={formCopy(label)}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-8 shrink-0 rounded-full transition-colors ${
        checked
          ? currentStyle
            ? 'bg-[#fb23c2]'
            : 'bg-[#ff3bcd]'
          : currentStyle
            ? 'bg-[#696e77]'
            : 'bg-[#ddeaf8]/[0.08]'
      } ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
    >
      <span
        aria-hidden
        className={`absolute top-0.5 size-4 rounded-full transition-all ${currentStyle && !checked ? 'bg-white/50' : 'bg-white'} ${
          checked ? 'left-[14px]' : 'left-0.5'
        }`}
      />
    </button>
  );
}

/**
 * 投放区副行里那颗 `History` —— 它与主区域是**两个动作位**(主区域开系统
 * 文件选择,History 开资产库),所以必须 stopPropagation,否则点它会连带
 * 触发外层的文件选择。
 */
function HistoryLink({
  onClick,
  tone = 'default',
}: {
  onClick: () => void;
  tone?: 'default' | 'muted';
}) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={`cursor-pointer underline underline-offset-2 transition-colors hover:text-white ${
        tone === 'muted' ? 'text-[#696e77]' : 'text-[#b0b4ba]'
      }`}
    >
      {formCopy('History')}
    </button>
  );
}

/** 已选素材右上角那排 hover 钮(放大 / 下载 / 换一个 / 移除),与图像域同规格。 */
export function HoverActions({
  onPreview,
  onDownload,
  onUpload,
  onHistory,
  onReplace,
  onClear,
  previewLabel = 'Expand preview',
  downloadLabel = 'Download',
  uploadLabel = 'Upload',
  historyLabel = 'History',
  replaceLabel,
  clearLabel,
}: {
  onPreview?: () => void;
  onDownload?: () => void;
  /**
   * History / Remove 同一套图标)。Upload 开系统文件框,History 开素材弹框。
   */
  onUpload?: () => void;
  onHistory?: () => void;
  onReplace?: () => void;
  onClear: () => void;
  previewLabel?: string;
  downloadLabel?: string;
  uploadLabel?: string;
  historyLabel?: string;
  replaceLabel: string;
  clearLabel: string;
}) {
  const formCopy = useSharedFormCopy();
  const button =
    'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-black/95 p-[8px] text-white transition-colors duration-150 hover:bg-black active:bg-black/80';
  return (
    // 浮现是 200ms 的「淡入 + 下落 4px」;focus-within 分支给键盘用户 ——
    // opacity-0 的按钮仍可被 Tab 聚焦,不给就等于按在看不见的钮上。
    <div className="pointer-events-none absolute top-[4px] right-[4px] z-10 flex -translate-y-1 items-center gap-[2px] opacity-0 transition-all duration-200 ease-out group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 focus-within:pointer-events-auto focus-within:translate-y-0 focus-within:opacity-100">
      {onPreview && (
        <button
          type="button"
          aria-label={formCopy(previewLabel)}
          onClick={onPreview}
          className={button}
        >
          <SearchZoomInIcon className="size-4" />
        </button>
      )}
      {onDownload && (
        <button
          type="button"
          aria-label={formCopy(downloadLabel)}
          onClick={onDownload}
          className={button}
        >
          <OaDownload className="size-4" />
        </button>
      )}
      {onUpload && (
        <button
          type="button"
          aria-label={formCopy(uploadLabel)}
          onClick={onUpload}
          className={button}
        >
          <UploadArrowIcon className="size-4" />
        </button>
      )}
      {onHistory && (
        <button
          type="button"
          aria-label={formCopy(historyLabel)}
          onClick={onHistory}
          className={button}
        >
          <ReverseTimeArrowIcon className="size-4" />
        </button>
      )}
      {onReplace && (
        <button
          type="button"
          aria-label={formCopy(replaceLabel)}
          onClick={onReplace}
          className={button}
        >
          <RefreshArrowIcon className="size-4" />
        </button>
      )}
      <button
        type="button"
        aria-label={formCopy(clearLabel)}
        onClick={onClear}
        className={button}
      >
        <TrashIcon className="size-4" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * modeTabs
 * ------------------------------------------------------------------ */

/**
 * 顶部模式 tab(`modeTabs`)。**只有一种皮**:图卡型,每项 74 高 / r12 /
 * 一张 56×28 贴图 + 13/500 文案。
 *
 * 2026-08-17 复量删掉了此前那个 `text`(纯文字 40 高)分支 —— 那是量岔了:
 * 145×74 的图卡(各自有贴图),只是三列而不是两列,整条 84 高。按纯文字画
 * 出来只有 50 高,整面往上缩了 34。
 *
 * 交给 next 的 Link 走正常导航;不给则原地回调 `onChange` 换 fieldsByMode。
 */
export function ModeTabs({
  options,
  active,
  onChange,
  onNavigate,
}: {
  options: {
    value: string;
    label: string;
    /** 切 tab 即切路由时给。 */
    href?: string;
    /** 贴图;缺位时退化为纯色块(媒体占位纪律)。 */
    thumb?: string | null;
    /** 玻璃图标的逐 tab 定位裁切(见 types.ts modeTabs 注);缺省整图 cover。 */
    thumbCrop?: { height: string; left: string; top: string; width: string };
  }[];
  active: string;
  onChange?: (value: string) => void;
  /**
   * 切路由 tab 被点下的瞬间(导航之前)回调 —— switchx 三面用它把已填的
   * 表单值 stash 进 handoff,目标面 mount 时回填(2026-09-01 批④)。
   */
  onNavigate?: (value: string, href: string) => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    // 容器:#101112 / r16 / 内距 4 / **卡间距 2**(不是 4,给 4 卡高会被挤矮)。
    <div
      role="tablist"
      aria-label={formCopy('Mode')}
      className={`flex items-center gap-[2px] ${CARD_SHELL}`}
    >
      {options.map((option) => {
        const isActive = option.value === active;
        const className = `flex h-[74px] flex-1 cursor-pointer flex-col items-center justify-start gap-1.5 rounded-[12px] px-2 pt-3 pb-2.5 text-[13px] leading-[20px] font-medium transition-colors ${
          isActive
            ? 'text-[#edeef0]'
            : 'text-[#b0b4ba] hover:bg-white/5 hover:text-white'
        }`;
        const style = isActive
          ? { backgroundImage: MODE_TAB_ACTIVE_BG }
          : undefined;
        const body = (
          <>
            {option.thumb && option.thumbCrop ? (

              <span className="relative h-7 w-14 shrink-0 overflow-clip">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={option.thumb}
                  alt=""
                  className="absolute max-w-none"
                  style={option.thumbCrop}
                  draggable={false}
                />
              </span>
            ) : option.thumb ? (
              <Image
                src={option.thumb}
                alt=""
                width={56}
                height={28}
                unoptimized
                className="h-7 w-14 shrink-0 object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="h-7 w-14 shrink-0 rounded-[2px] bg-[#ddeaf8]/[0.08]"
              />
            )}
            <span className="w-full truncate text-center">
              {formCopy(option.label)}
            </span>
          </>
        );

        if (option.href && !isActive) {
          const href = option.href;
          return (
            <Link
              key={option.value}
              href={href}
              role="tab"
              aria-selected={false}
              className={className}
              onClick={() => onNavigate?.(option.value, href)}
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

/* ------------------------------------------------------------------ *
 * modelCard
 * ------------------------------------------------------------------ */

/**
 * 模型卡(`modelCard`):左 48×48 厂商图标 + `Model` / 模型名 + 行尾 17×17 的
 * create-video 上两种卡实读同为 `card 58 / 左框 48×48 rgba(214,225,255,.04) /
 *
 * 厂商图标不自己画 —— 走图像域已有的 `ModelBrandIcon`(按 slug/provider 解
 * 品牌,未知落中性模型符号)。传 `icon` 可以整块顶替,给不认识的视频供应商
 * 留一条口子;两者都不给才回落到中性 ✦。
 */
export function ModelCard({
  label = 'Model',
  value,
  slug,
  provider = '',
  icon,
  onOpen,
}: {
  label?: string;
  /** 当前模型显示名(如 `Kling 3.0 Omni`)。 */
  value: string;
  /** 交给 ModelBrandIcon 解品牌用;不给则看 `icon`。 */
  slug?: string;
  provider?: string;
  /** 整块顶替左侧图标位(优先级高于 slug)。 */
  icon?: React.ReactNode;
  onOpen: () => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className={CARD_SHELL}>
      <button type="button" onClick={onOpen} className={CARD_ROW}>
        {icon ??
          (slug ? (
            <ModelBrandIcon
              slug={slug}
              provider={provider}
              name={value}
              // 那个位,留在 40 会让 Model 卡比同排的选择卡矮 8。
              className="size-12 shrink-0"
            />
          ) : (
            <span className={ICON_BOX}>
              <Sparkles size={20} />
            </span>
          ))}
        <span className="flex min-w-0 flex-col">
          <span className="text-[12px] leading-4 font-medium text-[#696e77]">
            {formCopy(label)}
          </span>
          <span className="truncate text-[14px] leading-5 font-medium text-[#edeef0]">
            {value}
          </span>
        </span>
        <CardArrowIcon
          size={16.667}
          className="ml-auto shrink-0 text-[#696e77]"
        />
      </button>
    </div>
  );
}

/**
 * 有货态槽位上的处理中浮层(LQW-171)。此前本地时长/边长先判(选中文件后、
 * 真正直传前那段)在已有素材的槽(Replace / Upload hover 钮)上完全没有可见
 * 反馈——框里还是旧素材原样躺着,合规片探测慢的话(854×736 以上分辨率实测
 * 30–45s)用户分不清点没点上。空态槽本就有「Uploading…」文案(见
 * VideoUploadField/PickerUploadField 空态分支),这里补的是有货态那半。
 */
function ProcessingOverlay({ label = 'Checking…' }: { label?: string }) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/70 text-white">
      <Loader2 className="size-5 animate-spin" />
      <span className="text-[12px] leading-4 font-medium">
        {formCopy(label)}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * videoUpload
 * ------------------------------------------------------------------ */

/**
 * 视频上传区(`videoUpload`,9 面同款)。
 *
 * 空态 = 虚线框内「Video 图标(28 圆角方)右下叠 Add」+ 两行文案,第二行的
 * `History` 是独立动作位。整框可点、可拖放。有值时换成 `<video>` 预览 +
 * 右上 hover 两钮(换一个 / 移除)。
 */
export function VideoUploadField({
  title,
  hint,
  historySuffix,
  onPreview,
  height = 176,
  accept = '.mp4,.mov,.qt',
  value,
  uploading,
  error,
  onUploadFiles,
  onPickHistory,
  onClear,
}: {
  title: string;
  /** 标题下那行灰字(格式/体积/时长限制),逐面不同;不给则不渲染。 */
  hint?: string;
  /**
   * `· up to 30s` / `· 3s–10s`,与 History 同一行、同一色,不另起灰字行;
   */
  historySuffix?: string;
  /**
   * Expand preview / Upload / History / Remove(、
   */
  onPreview?: () => void;
  /** 框高;缺省 176(多数面实测值),Upscale 面是 200。 */
  height?: number;
  /**
   * 「MP4/MOV」同源;2026-09-01 批④,此前 `video/*` 让文件框列得出端点
   * 不吃的 mkv/webm)。逐面可覆盖(grok extend 只吃 `.mp4`)。
   */
  accept?: string;
  /** 已选视频 URL;null = 空态。 */
  value: string | null;
  uploading?: boolean;
  error?: string | null;
  onUploadFiles: (files: PickedFiles) => void;
  onPickHistory: () => void;
  onClear: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const input = (
    <input
      ref={fileRef}
      type="file"
      accept={accept}
      className="hidden"
      onChange={(event) => {
        onUploadFiles(snapshotFiles(event.target.files));
        // 清空 value:同一个文件连选两次也要触发 change。
        event.target.value = '';
      }}
    />
  );

  if (value) {
    return (
      <Block title={formCopy(title)} caption={formCopy(hint)}>
        <div
          style={{ height }}
          className="group relative flex items-center justify-center overflow-clip rounded-[12px] bg-[#101112]"
        >
          {/* 预览按 contain:竖屏素材塞进横框里两侧才不是被拦腰裁掉。 */}
          <video
            src={value}
            controls
            playsInline
            preload="metadata"
            className="h-full w-full object-contain"
          />
          {input}
          <HoverActions
            onPreview={onPreview}
            onUpload={() => fileRef.current?.click()}
            onHistory={onPickHistory}
            onClear={onClear}
            replaceLabel="Replace video"
            clearLabel="Remove"
          />
          {uploading && <ProcessingOverlay />}
        </div>
      </Block>
    );
  }

  return (
    <Block title={formCopy(title)} caption={formCopy(hint)}>
      <div
        role="button"
        tabIndex={0}
        aria-label={formCopy('Upload or choose a video')}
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
          if (!uploading)
            onUploadFiles(snapshotFiles(event.dataTransfer.files));
        }}
        style={{ height }}
        className={`${DROPZONE} cursor-pointer ${dragOver ? DROPZONE_OVER : DROPZONE_IDLE}`}
      >
        {input}
        {/* 2026-09-01 批④复量(video-upscale / extend / modify 三面 SSR 同款):
            此前是 28px 圆角方 + 资产库那颗带闪光的 OaVideo),24px 圆形 Add
            徽章压在圆盘右下 —— 徽章的底与投放区同色,看着像从圆盘上「抠」
            出来一块。 */}
        <span className="relative inline-flex shrink-0">
          <span className="flex size-11 items-center justify-center rounded-full bg-[#ddeaf8]/[0.10] text-white">
            <VideoCameraIcon size={20} />
          </span>
          <span className="absolute -right-[6px] -bottom-[6px] flex size-6 items-center justify-center rounded-full bg-[#101112] text-white">
            <AddIcon className="size-4" />
          </span>
        </span>
        <div className="flex w-full flex-col items-center gap-0.5">
          <p className="text-[13px] leading-5 font-medium text-[#edeef0]">
            {formCopy(uploading ? 'Uploading…' : 'Upload or choose a video')}
          </p>
          {error ? (
            <p className="text-[12px] leading-4 text-[#ff6b81]">{error}</p>
          ) : (
            <p className="text-[12px] leading-4 text-[#43484e]">
              {formCopy('Click or drag to upload / choose from')}
              {formCopy(' ')}
              <HistoryLink onClick={onPickHistory} />
              {historySuffix ? ` · ${historySuffix}` : null}
            </p>
          )}
        </div>
      </div>
    </Block>
  );
}

/* ------------------------------------------------------------------ *
 * pickerUpload
 * ------------------------------------------------------------------ */

/**
 * 入口钮分行:最多两行,前一行 `ceil(n/2)` 项。
 *
 * 与 3 项(2 + 1);4 项按同一式子会摊成 2 + 2,与这条规则自洽。
 */
function splitEntryRows<T>(entries: T[]): T[][] {
  if (entries.length <= 1) return [entries];
  const first = Math.ceil(entries.length / 2);
  return [entries.slice(0, first), entries.slice(first)];
}

/*
 * UPLOAD_IMAGE_CONFIG 那组贴图转存到自有 R2 的稳定键。空态大插画按
 * `art` 有一张缺省(data.ts 可用 artKey 逐面覆盖),入口钮小贴图按
 */
const UPLOAD_ART = 'suite/presets/upload-art';

/** 空态大插画的缺省贴图(按 art 类型)。 */
const DEFAULT_ART_KEY: Record<
  'character' | 'video' | 'image' | 'audio',
  string
> = {
  character: `${UPLOAD_ART}/upload-thumbnail-circle.webp`,
  video: `${UPLOAD_ART}/video.webp`,
  image: `${UPLOAD_ART}/image.webp`,
  audio: `${UPLOAD_ART}/audio.webp`,
};

/**
 * (2026-08-31 复核纠偏:此前 `includes('upload')` 一把抓,Upload video 与
 * Upload image 撞同一张,Choose Audio 一条分支都没命中落到自绘 SVG ——
 */
function entryThumbKey(entry: string): string | null {
  if (entry.includes('character')) return `${UPLOAD_ART}/character.webp`;
  if (entry.includes('record'))
    return entry.includes('audio')
      ? `${UPLOAD_ART}/record-audio.webp`
      : `${UPLOAD_ART}/record-video.webp`;
  if (entry.includes('upload-image')) return `${UPLOAD_ART}/image.webp`;
  if (entry.includes('upload-video')) return `${UPLOAD_ART}/video.webp`;
  if (entry.includes('choose') || entry.includes('upload'))
    return `${UPLOAD_ART}/upload.webp`;
  return null;
}

/**
 * 入口钮左侧那颗 32×32 图标 —— 语义映射到共享贴图,映射不到(Choose
 * Audio 这类)按 `entry.value` 的语义挑形状最近的图标兜底。判据放在
 * value 而不是 label:label 是界面文案,大小写与措辞逐面不同
 * (`Upload Image` ‖ `Upload image`),拿它做判据等于让一处文案订正顺手
 * 换掉一颗图标。
 */
function EntryIcon({
  entry,
  thumbOverride,
}: {
  entry: string;
  thumbOverride?: string;
}) {
  const thumbKey = thumbOverride ?? entryThumbKey(entry);
  const thumbUrl = thumbKey ? assetUrl(thumbKey) : null;
  if (thumbUrl) {
    return (
      <Image
        src={thumbUrl}
        alt=""
        width={32}
        height={32}
        unoptimized
        // 这批贴图带透明通道(3D 图标),不裁不垫,底板由按钮层决定。
        className="size-8 object-contain"
      />
    );
  }
  const size = 16;
  if (entry.includes('character')) return <User size={size} />;
  if (entry.includes('record'))
    return entry.includes('audio') ? (
      <Mic size={size} />
    ) : (
      <Camera size={size} />
    );
  if (entry.includes('audio')) return <OaSound size={size} />;
  if (entry.includes('video')) return <OaVideo size={size} />;
  return <GalleryIcon className="size-4" />;
}

/**
 * 双/三入口上传区(`pickerUpload`,Motion Sync / Lip-Sync / Replace
 * Character)。
 *
 * 空态居中「插画 + 主副标题」;**鼠标悬到框上时,框内浮出 entries 入口钮**
 * hover 驱动两段式,不是点一下才换(点击驱动会让用户永远看不到入口,而且
 * 点完没有回退路径,图像域参考图区踩过这个坑)。
 *
 * 键盘可达:入口钮 opacity-0 时仍可被 Tab 聚焦,所以展开层同时挂
 * `group-focus-within`。
 */
export function PickerUploadField({
  title,
  caption,
  action,
  entries,
  emptyTitle,
  emptyHint,
  art = 'image',
  artKey,
  artWidth = 120,
  artHeight = 56,
  height = 176,
  entryLayout,
  value,
  uploading,
  error,
  extra,
  framedExtra = false,
  variant,
  accept = 'audio/*',
  onEntry,
  onClear,
  onUploadFiles,
  onPreview,
  filledActions,
}: {
  /** 见 types.ts pickerUpload.filledActions;缺省按图片四颗 / 视频三颗。 */
  filledActions?: readonly PickerFilledAction[];
  /** 见 types.ts pickerUpload.entryLayout:'row' = 一行各半、钮高 64、层内距 8。 */
  entryLayout?: 'row';
  /** 有货态 hover 的 Expand preview(开灯箱);不给就不摆那颗。 */
  onPreview?: () => void;
  title: string;
  /** 标题下的副题(灰字一行)。 */
  caption?: string;
  /** 见 types.ts pickerUpload.variant:`dropzone` = 虚线投放区 + 波形播放瓦片。 */
  variant?: 'dropzone';
  /** dropzone 直传的 accept 串。 */
  accept?: string;
  /** dropzone 的点击/拖放直传(缺省形态不用)。 */
  onUploadFiles?: (files: PickedFiles) => void;
  /** 标题行右端的动作(lip-sync 音频超限时的红字 `Trim Audio`)。 */
  action?: React.ReactNode;
  entries: { value: string; label: string; sub?: string; thumbKey?: string }[];
  emptyTitle: string;
  emptyHint: string;
  /** 空态插画;同时决定有值时怎么预览(音频不放 <video>)。 */
  art?: 'character' | 'video' | 'image' | 'audio';
  /**
   * 空态插画的贴图键覆盖(R2 稳定键;2026-08-20 展示性资源方针)。
   * 缺省按 art 取 DEFAULT_ART_KEY 的共享贴图;显式给 null 才回落自绘。
   */
  artKey?: string;
  artWidth?: number;
  artHeight?: number;
  height?: number;
  /** 已选素材 URL;null = 空态。 */
  value: string | null;
  uploading?: boolean;
  error?: string | null;
  /**
   * 并进这张卡的第二块(Motion Sync:上传区下面那段无标题 prompt)。
   *
   * 没有自己的卡壳。给了就渲染在上传区下方、同一层内框里。
   */
  extra?: React.ReactNode;
  /**
   * 投放区与 extra 一起包进一层下沉框(motion-sync 的双层形态:外层
   */
  framedExtra?: boolean;
  /** 点了哪个入口(值 = entries[].value),开哪个选择器由渲染器决定。 */
  onEntry: (entry: string) => void;
  onClear: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  /*
   * 空态 = 144 高虚线框 + 44 圆声纹章 + 「Upload or choose an audio file」+
   * 副行只有一颗 `History` 链;点框 / 拖放直传,History 开素材库(audio);
   * 有货态 = audio-suite 的波形播放瓦片(hover 三键 Upload / History / Remove)。
   */
  if (variant === 'dropzone') {
    const input = (
      <input
        ref={fileRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(event) => {
          onUploadFiles?.(snapshotFiles(event.target.files));
          event.target.value = '';
        }}
      />
    );
    return (
      <Block
        title={formCopy(title)}
        caption={formCopy(caption)}
        action={action}
      >
        {value ? (
          <div style={{ height }} className="relative w-full">
            {input}
            <AudioPlayerTile
              src={value}
              onUpload={() => fileRef.current?.click()}
              onHistory={() => onEntry(entries[0]?.value ?? 'choose-audio')}
              onRemove={onClear}
            />
          </div>
        ) : (
          <div
            role="button"
            tabIndex={0}
            aria-label={formCopy(emptyTitle)}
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
              if (!uploading)
                onUploadFiles?.(snapshotFiles(event.dataTransfer.files));
            }}
            style={{ height }}
            className={`${DROPZONE} cursor-pointer ${
              dragOver ? DROPZONE_OVER : DROPZONE_IDLE
            }`}
          >
            {input}
            <AudioUploadDropIcon />
            <div className="flex w-full flex-col items-center gap-0.5">
              <p className="text-[13px] leading-5 font-medium text-[#edeef0]">
                {formCopy(uploading ? 'Uploading…' : emptyTitle)}
              </p>
              <p className="text-[12px] leading-4 text-[#43484e]">
                {error ?? (
                  <HistoryLink
                    onClick={() => onEntry(entries[0]?.value ?? 'choose-audio')}
                  />
                )}
              </p>
            </div>
          </div>
        )}
      </Block>
    );
  }

  /** motion 的双层框(见 framedExtra 注);lip-sync 的并卡 prompt 不包。 */
  const wrapExtra = (zone: React.ReactNode) =>
    framedExtra && extra ? (
      <div className="flex flex-col rounded-[12px] border border-[#d3edf8]/[0.11] bg-[#101112] p-1">
        {zone}
        {extra}
      </div>
    ) : (
      <>
        {zone}
        {extra}
      </>
    );

  if (value) {
    /*
     * - 图片 / 视频主体:毛玻璃放大底 + 居中原件,hover 右上四颗 Expand preview /
     *   Upload / History / Remove(Upload 开系统文件框走 onUploadFiles,History
     *   开素材弹框 = 第一个入口的语义);
     * - 音频:与 A2V dropzone 同一只可播放的波形瓦片(计时 + 播放钮 + 点状波形,
     *   hover 三颗 Upload / History / Remove),不再是静态图标 + 文件名。
     */
    const isVideo = art === 'video' || VIDEO_URL_RE.test(value);
    const openFilePicker = () => fileRef.current?.click();
    const hiddenInput = (
      <input
        ref={fileRef}
        type="file"
        accept={art === 'audio' ? accept : isVideo ? 'video/*' : 'image/*'}
        className="hidden"
        onChange={(event) => {
          onUploadFiles?.(snapshotFiles(event.target.files));
          event.target.value = '';
        }}
      />
    );
    return (
      <Block
        title={formCopy(title)}
        caption={formCopy(caption)}
        action={action}
      >
        {wrapExtra(
          art === 'audio' ? (
            <div style={{ height }} className="relative w-full">
              {hiddenInput}
              <AudioPlayerTile
                src={value}
                onUpload={() => fileRef.current?.click()}
                onHistory={() => onEntry(entries[0]?.value ?? 'choose-audio')}
                onRemove={onClear}
              />
            </div>
          ) : (
            <div
              style={{ height }}
              className="group relative flex items-center justify-center overflow-clip rounded-[12px] bg-[#101112]"
            >
              {hiddenInput}
              {!isVideo && (
                <Image
                  src={mediaTransformUrl(value, BLUR_BG_WIDTH) ?? value}
                  alt=""
                  fill
                  unoptimized
                  sizes="480px"
                  aria-hidden
                  className="scale-125 object-cover opacity-40 blur-2xl"
                />
              )}
              {isVideo ? (
                <video
                  src={value}
                  controls
                  playsInline
                  preload="metadata"
                  className="relative h-full w-full object-contain"
                />
              ) : (
                <Image
                  src={mediaTransformUrl(value, PREVIEW_WIDTH) ?? value}
                  alt="Selected reference"
                  fill
                  unoptimized
                  sizes="480px"
                  loading="eager"
                  fetchPriority="high"
                  className="object-contain"
                />
              )}
              <HoverActions
                onPreview={
                  (filledActions ? filledActions.includes('preview') : !isVideo)
                    ? onPreview
                    : undefined
                }
                onUpload={
                  onUploadFiles &&
                  (!filledActions || filledActions.includes('upload'))
                    ? openFilePicker
                    : undefined
                }
                onHistory={
                  !filledActions || filledActions.includes('history')
                    ? () =>
                        onEntry(
                          entries.find((entry) =>
                            isVideo
                              ? /video/.test(entry.value)
                              : /image/.test(entry.value)
                          )?.value ??
                            entries[0]?.value ??
                            ''
                        )
                    : undefined
                }
                // Replace 开同一只隐藏 input。
                onReplace={
                  onUploadFiles && filledActions?.includes('replace')
                    ? openFilePicker
                    : undefined
                }
                onClear={onClear}
                replaceLabel="Replace"
                clearLabel="Remove"
              />
              {uploading && <ProcessingOverlay />}
            </div>
          )
        )}
      </Block>
    );
  }

  return (
    <Block title={formCopy(title)} caption={formCopy(caption)} action={action}>
      {wrapExtra(
        <div
          style={{ height }}
          className={`group relative ${DROPZONE} ${DROPZONE_IDLE}`}
        >
          {/* 空态本体:hover / 聚焦时淡出,把位置让给入口钮。 */}
          <div className="flex flex-col items-center gap-2 transition-opacity duration-300 group-focus-within:opacity-0 group-hover:opacity-0">
            {(() => {
              // 键解析不出 URL 时回落自绘图形,形态不塌。
              const url = assetUrl(artKey ?? DEFAULT_ART_KEY[art]);
              return url ? (
                <Image
                  src={url}
                  alt=""
                  width={artWidth}
                  height={artHeight}
                  unoptimized
                  style={{ height: artHeight }}
                  className="w-auto object-contain"
                />
              ) : (
                <PickerArt kind={art} />
              );
            })()}
            {/*
            2026-08-31 复量:主标题 13px/500(此前 14px/600 大一号粗一档,
          */}
            <p className="text-[13px] leading-5 font-medium tracking-[-0.13px] text-[#edeef0]">
              {formCopy(uploading ? 'Uploading…' : emptyTitle)}
            </p>
            <p className="text-[12px] leading-4 text-[#43484e]">
              {error ?? emptyHint}
            </p>
          </div>
          {/*
          入口钮层:与空态交叉淡入,同一格里换内容(不是撑开第二块)。

          居中文案」有三处不同:
          - 容器内距 **4px**、行间 **2px**,两行各占一半高(176 的框 → 每行
            83,VFX 那个 144 的框 → 每行 67);
          - 钮内是**横排**:左 32×32 图标位 + 右文案左对齐(不是居中);
          - 钮皮是 r8 的 `#16181a` 实底 + 2% 描边,hover 是**品牌粉内发光**
            (before 层三段 inset shadow rgba(255,26,198,…))+ 粉描边 ——
            2026-08-31 复量纠正:此前 hover 只把底色提到 #1f2022,并排一眼
            就是「一边发光一边变灰」;图标位也不再垫 8% 底板(贴图带透明

          分行按 `ceil(n/2)`:2 项 → 各占一整行(Motion Sync / Replace
        */}
          <div
            className={`pointer-events-none absolute inset-0 flex flex-col gap-[2px] opacity-0 transition-opacity duration-300 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 ${entryLayout === 'row' ? 'p-2' : 'p-1'}`}
          >
            {/*
            在 270,713 的 148 高框里;两颗钮贴顶,下面留空,不撑满。
          */}
            {(entryLayout === 'row' ? [entries] : splitEntryRows(entries)).map(
              (row, rowIndex) => (
                <div
                  key={row.map((entry) => entry.value).join('|') || rowIndex}
                  className={
                    entryLayout === 'row'
                      ? 'flex h-16 shrink-0 gap-[2px]'
                      : 'flex min-h-0 flex-1 basis-0 gap-[2px]'
                  }
                >
                  {row.map((entry) => (
                    <button
                      key={entry.value}
                      type="button"
                      onClick={() => onEntry(entry.value)}
                      // 无描边 px-[13px] 的几何等值 —— 加描边后不再多垫那 1px。
                      className="relative flex min-w-0 flex-1 basis-0 cursor-pointer items-center gap-3 overflow-hidden rounded-[8px] border border-[#d6e1ff]/[0.02] bg-[#16181a] px-3 text-left transition-colors before:absolute before:inset-0 before:rounded-[inherit] before:opacity-0 before:shadow-[inset_0_-8px_24px_0_rgba(255,26,198,0.18),inset_0_2px_6px_0_rgba(255,26,198,0.18),inset_0_-4px_8px_0_rgba(255,26,198,0.3)] before:transition-opacity hover:border-[#ff1ac6] hover:before:opacity-100"
                    >
                      <span
                        aria-hidden
                        className="flex size-8 shrink-0 items-center justify-center text-white"
                      >
                        <EntryIcon
                          entry={entry.value}
                          thumbOverride={entry.thumbKey}
                        />
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-[13px] leading-5 font-medium text-[#edeef0]">
                          {entry.label}
                        </span>
                        {entry.sub && (
                          <span className="truncate text-[12px] leading-4 text-[#43484e]">
                            {entry.sub}
                          </span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              )
            )}
          </div>
        </div>
      )}
    </Block>
  );
}

/* ------------------------------------------------------------------ *
 * refPair
 * ------------------------------------------------------------------ */

/**
 * 并排双参考卡(`refPair`,Smart Shot 的 Characters & Objects ‖ Environment)。
 * 每张卡右上角 `0/N` 计数,底部一行 `History` 下划线入口。
 */
export function RefPairField({
  title,
  optional,
  cards,
  items,
  onRemoveItem,
  onDropFiles,
  height = 150,
  onAdd,
  onPickHistory,
}: {
  title: string;
  optional?: boolean;
  cards: { value: string; label: string; max: number; art: string }[];
  /**
   * 每张卡的已选参考 URL(键 = cards[].value;2026-09-01 批④)。选中后卡里
   * 只有空卡才落空态插画 —— 此前恒画插画只改角标数字,用户看不见自己选了
   * 什么。计数徽章直接由它算,不再单收一份 counts。
   */
  items?: Record<string, string[]>;
  onRemoveItem?: (card: string, url: string) => void;
  /**
   * 色)。回调收「按剩余容量截断后」的文件,上传落位由调用方接线。
   */
  onDropFiles?: (card: string, files: File[]) => void;
  height?: number;
  onAdd: (card: string) => void;
  onPickHistory: (card: string) => void;
}) {
  const formCopy = useSharedFormCopy();
  const [dragCard, setDragCard] = useState<string | null>(null);
  const droppable = (file: File) =>
    /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name) ||
    file.type.startsWith('image/');
  return (
    <Block title={formCopy(title)} optional={optional}>
      <div className="flex items-stretch gap-2">
        {cards.map((card) => {
          const picked = items?.[card.value] ?? [];
          const lead = picked.slice(0, 3);
          const extra = picked.length - lead.length;
          return (
            <div
              key={card.value}
              role="button"
              tabIndex={0}
              aria-label={formCopy(card.label)}
              onClick={() => onAdd(card.value)}
              onKeyDown={(event) => {
                // 只认卡本体的按键 —— 缩略图上的删除钮回车时会冒泡到这里,
                // 不拦就是「删一张 = 顺手再开一次选择面板」。
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onAdd(card.value);
                }
              }}
              onDragOver={(event) => {
                if (!onDropFiles) return;
                event.preventDefault();
                setDragCard(card.value);
              }}
              onDragLeave={() =>
                setDragCard((cur) => (cur === card.value ? null : cur))
              }
              onDrop={(event) => {
                if (!onDropFiles) return;
                event.preventDefault();
                setDragCard(null);
                const room = Math.max(0, card.max - picked.length);
                const files = Array.from(event.dataTransfer.files)
                  .filter(droppable)
                  .slice(0, room);
                if (files.length > 0) onDropFiles(card.value, files);
              }}
              style={{ height }}
              /*
                1px solid rgba(211,237,248,.11)、r16、内距 16/12/12),不是
                虚线投放区 —— 复用 DROPZONE 让它长成了一对虚线框。
              */
              className={`relative flex min-w-0 flex-1 basis-0 cursor-pointer flex-col items-center justify-center gap-2 overflow-clip rounded-[16px] border bg-[#16181a] px-3 pt-4 pb-3 text-center transition-colors ${
                dragCard === card.value
                  ? 'border-[#fb23c2] bg-[#1b1d1f]'
                  : 'border-[#d3edf8]/[0.11] hover:border-white/30'
              }`}
            >
              {/* 计数徽章:11/14/500 #696e77 底 4%(2026-08-31 实测;此前是
                  白字 leading-4)。 */}
              <span className="absolute top-2 right-2 rounded-[6px] bg-[#d6e1ff]/[0.04] px-1.5 py-0.5 text-[11px] leading-[14px] font-medium text-[#696e77]">
                {picked.length}/{card.max}
              </span>
              {picked.length > 0 ? (
                <div className="flex items-center justify-center gap-1">
                  {lead.map((url) => (
                    <span key={url} className="relative block shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element -- 用户已选素材,域不可枚举 */}
                      <img
                        src={url}
                        alt=""
                        className="size-12 rounded-[8px] object-cover"
                        loading="lazy"
                      />
                      {onRemoveItem && (
                        <button
                          type="button"
                          aria-label={formCopy(
                            `Remove ${card.label.toLowerCase()} reference`
                          )}
                          onClick={(event) => {
                            // 别让删除冒泡成「点卡 = 再开选择面板」。
                            event.stopPropagation();
                            onRemoveItem(card.value, url);
                          }}
                          className="absolute -top-1 -right-1 flex size-[18px] cursor-pointer items-center justify-center rounded-full bg-white text-black shadow-[0_1px_4px_rgba(0,0,0,0.4)]"
                        >
                          <X size={10} />
                        </button>
                      )}
                    </span>
                  ))}
                  {extra > 0 && (
                    <span className="flex size-12 shrink-0 items-center justify-center rounded-[8px] bg-[#ddeaf8]/[0.08] text-[12px] leading-4 font-medium text-[#edeef0]">
                      +{extra}
                    </span>
                  )}
                </div>
              ) : (
                <RefPairArt kind={card.art} />
              )}
              {/* 卡名:14/20/600 纯白(2026-08-31 实测;此前 13/20/500 #edeef0)。 */}
              <p className="w-full truncate px-2 text-[14px] leading-5 font-semibold text-white">
                {card.label}
              </p>
              <p className="text-[12px] leading-4">
                <HistoryLink
                  tone="muted"
                  onClick={() => onPickHistory(card.value)}
                />
              </p>
            </div>
          );
        })}
      </div>
    </Block>
  );
}

/* ------------------------------------------------------------------ *
 * prompt
 * ------------------------------------------------------------------ */

/**
 * prompt 卡标题行的 `Multi-shot` 开关(文字 + Switch)。
 *
 * 抽成组件是因为它有**两个**渲染点:独立 prompt 卡的 Block action(下面的
 * PromptField 自渲),以及 Text to Video 那面「参考图 + prompt 并成一卡」时
 * 的外层 Block action —— 并卡时 PromptField 走 `bare`,自己的标题行(连同
 * 这颗开关)整个不渲,开关必须由外层 Block 摆(workbench 的 merged 分支)。
 * 只写在 PromptField 里的话,kling 在 t2v 面的 Multi-shot 就会静默消失。
 */
export type MultiShot = { prompt: string; duration: number };

export const MULTI_SHOT_DEFAULT_SECONDS = 3;

/**
 * 此前开关拨了下面什么都不变,是个死开关)。开关一开,提示区换成
 * `Shot 1 … Shot N` 的列表:每镜一个编辑器(占位「Describe the first scene you
 * imagine, with details.」)+ 一枚 `3s` 时长胶囊(点开成滑杆 + ✕ 收起)+ 第二镜
 * 起右上有删除钮;底部 `Add shot`。总时长 = Σ 每镜秒数,回写 Output 卡与价签
 * 这里直接夹住)。提交走 toolParams.multiPrompt,fal 方言里翻成 `multi_prompt`。
 */
export function MultiShotList({
  shots,
  onChange,
  maxTotal,
  placeholder,
}: {
  shots: MultiShot[];
  onChange: (shots: MultiShot[]) => void;
  /** 模型允许的最长总秒数(kling o3 / v3 是 15)。 */
  maxTotal: number;
  placeholder: string;
}) {
  const formCopy = useSharedFormCopy();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const total = shots.reduce((sum, shot) => sum + shot.duration, 0);
  const update = (at: number, patch: Partial<MultiShot>) =>
    onChange(shots.map((shot, k) => (k === at ? { ...shot, ...patch } : shot)));
  const chip =
    'flex h-8 items-center gap-1 rounded-[8px] bg-[#ddeaf8]/[0.08] px-2 text-[12px] font-medium leading-4 text-[#edeef0]';
  return (
    <div className="flex flex-col gap-2" data-testid="multi-shot-list">
      {shots.map((shot, index) => {
        const others = total - shot.duration;
        const cap = Math.max(1, maxTotal - others);
        return (
          <div
            key={index}
            className="flex flex-col gap-2 rounded-[12px] border border-[#d3edf8]/[0.11] bg-[#101112] p-3 focus-within:border-[#fb23c2]"
          >
            <div className="flex items-center justify-between">
              <span className="text-[13px] leading-5 font-semibold text-[#8b9099]">
                {formCopy('Shot ')}
                {index + 1}
              </span>
              {shots.length > 1 && (
                <button
                  type="button"
                  aria-label={formCopy(`Remove shot ${index + 1}`)}
                  onClick={() => {
                    onChange(shots.filter((_, k) => k !== index));
                    setOpenIndex(null);
                  }}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-[8px] text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
                >
                  <TrashBoldIcon size={14} />
                </button>
              )}
            </div>
            <PromptEditor
              value={shot.prompt}
              onChange={(value) => update(index, { prompt: value })}
              placeholder={formCopy(placeholder)}
              ariaLabel={formCopy(`Shot ${index + 1}`)}
              minHeight={72}
              className="text-[13px] leading-[20px] whitespace-pre-wrap text-[#edeef0]"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={formCopy(`Shot ${index + 1} duration`)}
                aria-expanded={openIndex === index}
                onClick={() =>
                  setOpenIndex((prev) => (prev === index ? null : index))
                }
                className={`${chip} cursor-pointer`}
              >
                <Clock size={14} className="text-[#b0b4ba]" />
                {shot.duration}s
              </button>
              {openIndex === index && (
                <>
                  <input
                    type="range"
                    min={1}
                    max={maxTotal}
                    step={1}
                    value={shot.duration}
                    aria-label={formCopy(`Shot ${index + 1} seconds`)}
                    onChange={(event) =>
                      update(index, {
                        duration: Math.min(Number(event.target.value), cap),
                      })
                    }
                    className="h-1 flex-1 cursor-pointer accent-[#fb23c2]"
                  />
                  <button
                    type="button"
                    aria-label={formCopy('Close duration')}
                    onClick={() => setOpenIndex(null)}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-[8px] text-[#b0b4ba] hover:bg-white/5 hover:text-white"
                  >
                    <X size={14} />
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}
      <button
        type="button"
        disabled={total >= maxTotal}
        onClick={() =>
          onChange([
            ...shots,
            {
              prompt: '',
              duration: Math.max(
                1,
                Math.min(MULTI_SHOT_DEFAULT_SECONDS, maxTotal - total)
              ),
            },
          ])
        }
        className="flex h-[38px] w-full cursor-pointer items-center justify-center gap-1 rounded-[10px] border border-[#d3edf8]/[0.11] text-[13px] font-medium text-[#edeef0] transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Plus size={14} />
        {formCopy('Add shot')}
      </button>
    </div>
  );
}

export function PromptMultiShotSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <span className="flex items-center gap-2 text-[13px] leading-5 text-[#edeef0]">
      {formCopy('Multi-shot')}
      <Switch
        checked={checked}
        onChange={onChange}
        label={formCopy('Multi-shot')}
      />
    </span>
  );
}

/**
 * `Prompt Examples` 钮 + 模板浮层(2026-09-01 批④,Edit Video)。
 *
 * 文案;浮层 280 宽、右侧贴钮(offset 8)、内容区 240 高可滚、条目是
 * 「label 12/500 + value 11px 两行截断」,点条目把 value 整段灌进输入框并
 * 关浮层。定位走 `fixed`(SelectPanel 同款理由:左栏 overflow-y-auto,
 * 行内 absolute 必被裁);右侧放不下落到钮下方。
 */
function PromptExamplesButton({
  examples,
  onPick,
}: {
  examples: { id: string; label: string; value: string }[];
  onPick: (value: string) => void;
}) {
  const formCopy = useSharedFormCopy();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 280;
      let left = rect.right + 8;
      let top = rect.top;
      if (left + width + 8 > window.innerWidth) {
        left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
        top = rect.bottom + 8;
      }
      top = Math.max(8, Math.min(top, window.innerHeight - 8 - 248));
      setPos({ left, top });
    };
    place();
    window.addEventListener('resize', place);
    // 第三参 true:滚动多发生在左栏那层,冒泡阶段听不到。
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
        className="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] leading-4 font-medium text-[#edeef0] transition-colors hover:bg-white/5"
      >
        <MessageIcon size={16} />
        <span className="hidden md:block">{formCopy('Prompt Examples')}</span>
      </button>
      {open && pos && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={formCopy('Prompt examples')}
          style={{ left: pos.left, top: pos.top }}
          className="fixed z-50 w-[280px] overflow-hidden rounded-[12px] border border-[#d6e1ff]/[0.02] bg-[#1a1a1a] shadow-[0_9px_32px_0_rgba(0,0,0,0.45)]"
        >
          <div className="max-h-[240px] w-full overflow-y-auto">
            <div className="p-1">
              {examples.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onPick(item.value);
                    setOpen(false);
                  }}
                  className="w-full cursor-pointer rounded-[8px] px-3 py-2.5 text-left transition-colors hover:bg-white/[0.06]"
                >
                  <p className="mb-0.5 text-[12px] leading-4 font-medium text-[#edeef0]">
                    {formCopy(item.label)}
                  </p>
                  <p className="line-clamp-2 text-[11px] leading-4 text-[#696e77]">
                    {item.value}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * LQW-66 /)。
 */
export const ENHANCE_NEEDS_START_FRAME_COPY =
  'Upload a start frame to enhance the prompt';

/**
 * 提示词框(`prompt`)。
 *
 * 标题行右侧按面挂 `Multi-shot` 开关(仅 Frame to Video)与 Maximize;
 * 工具条**左起** TrashBold,其后可选 Camera / Scan / Magicpen 三件套,
 * 右端二选一:Auto Polish 开关 或 字数 `N / max`。
 *
 * 连续的卡,拆成两个 Block 会在中间多出一条卡片边界。渲染器可以把
 * `reference` 与 `prompt` 两个字段一起塞进一个 Block,两者都传 `bare`。
 */
export function PromptField({
  title,
  caption,
  placeholder,
  value,
  onChange,
  optional,
  maximizable,
  onMaximize,
  multiShot,
  multiShotOn = false,
  onMultiShotChange,
  shots,
  onShotsChange,
  shotMaxTotal = 15,
  promptTools,
  cameraTool = true,
  compactTools = false,
  brandKitOn = false,
  onBrandKit,
  enhanceTool = true,
  enhanceBlockedReason,
  cameraPreset,
  referenceMentions,
  onCamera,
  onScan,
  scanning,
  onEnhance,
  enhancing,
  autoPolish,
  autoPolishOn = false,
  autoPolishDisabled,
  onAutoPolishChange,
  counterMax,
  examples,
  onClear,
  bare = false,
  inset = false,
  plain = false,
  inputSize,
  fill = false,
  autoFocus = false,
}: {
  /** 空串 = 不渲染标题行(Motion Sync 那面的 prompt 没有标题)。 */
  title: string;
  /** 标题下那行灰字(LQW-38:Grok / LTX 2.3 Retake);缺省不摆。 */
  caption?: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
  maximizable?: boolean;
  onMaximize?: () => void;
  /** 标题行右侧的 `Multi-shot` 开关(仅 Frame to Video)。 */
  multiShot?: boolean;
  multiShotOn?: boolean;
  onMultiShotChange?: (on: boolean) => void;
  /** Multi-shot 开着时的分镜列表(见 MultiShotList);没给就退回单编辑器。 */
  shots?: MultiShot[];
  onShotsChange?: (shots: MultiShot[]) => void;
  shotMaxTotal?: number;
  /** 工具条上的 Camera / Scan / Magicpen 三件套。 */
  promptTools?: boolean;
  /**
   * `false` = 三件套里不摆 Camera 钮与其后那道竖线(Scan/Magicpen/清空仍在)
   */
  cameraTool?: boolean;
  compactTools?: boolean;
  brandKitOn?: boolean;
  onBrandKit?: () => void;
  /**
   * LTX 2.3 Retake 的 Actions 只有 ImageToPrompt + ClearPrompt)。
   */
  enhanceTool?: boolean;
  /**
   * 给了 = Enhance 钮灰掉,title 与 aria-label 都换成这句(LQW-66:起始帧
   * 未就位,见 ENHANCE_NEEDS_START_FRAME_COPY)。缺省 = 不挡(现行为)。
   */
  enhanceBlockedReason?: string;
  cameraPreset?: PromptCameraPresetConfig;
  /** 参考区的 `@` 引用候选(见 PromptEditor 同名参数)。 */
  referenceMentions?: PromptReferenceConfig;
  onCamera?: () => void;
  onScan?: () => void;
  scanning?: boolean;
  onEnhance?: () => void;
  enhancing?: boolean;
  autoPolish?: boolean;
  autoPolishOn?: boolean;
  /** 增强后端未开通时置灰 —— 不留「开了没效果」的空开关。 */
  autoPolishDisabled?: boolean;
  onAutoPolishChange?: (on: boolean) => void;
  /** 工具条右端的字数上限,给了就显示 `N / max`。 */
  counterMax?: number;
  /** `Prompt Examples` 模板(见 types.ts prompt.examples 注);缺省不摆钮。 */
  examples?: { id: string; label: string; value: string }[];
  onClear?: () => void;
  /** 去掉自己的卡壳,交给外层 Block(见上方说明)。 */
  bare?: boolean;
  /**
   * 文本区渲染成独立输入面(深一档的底 + 一圈描边,聚焦转品牌粉)。
   */
  inset?: boolean;
  /**
   * 纯输入框(lip-sync 主体卡,见 types.ts prompt.plain 注):不摆工具条,
   * 框 min-h 120 / r14 / px6 py4、字号 15 / 行高 22。上间距:Block 自带
   */
  plain?: boolean;
  /**
   * 可写区尺寸档(见 types.ts prompt.inputSize 注):`'lg'` = 最小高 120、
   * 字号 15 / 行高 22;缺省 100、13 / 20。
   */
  inputSize?: 'lg';
  /**
   * Expand 弹框用:内框撑满宿主高度、编辑器不设最小高而是吃掉剩余空间,
   * `p-1 rounded-xl border bg-…-panel-surface` + `min-h-[100px] h-full`)。
   */
  fill?: boolean;
  /** 打开即聚焦(Expand 弹框)。 */
  autoFocus?: boolean;
}) {
  const formCopy = useSharedFormCopy();
  const proseEmpty = value.trim().length === 0;
  const clearEmpty = proseEmpty && !cameraPreset?.moveId;
  const iconButton =
    'flex size-9 shrink-0 items-center justify-center rounded-[8px] transition-colors';
  const iconIdle =
    'cursor-pointer text-[#b0b4ba] hover:bg-white/5 hover:text-white';
  const iconOff = 'cursor-not-allowed text-[#d9edff]/[0.36] opacity-50';
  const handleClear = () => {
    onClear?.();
    cameraPreset?.onChange(null);
  };

  /* 位次随三件套变(见工具条里的注释),所以抽出来在两处各摆一次。 */
  const clearButton = onClear ? (
    <button
      type="button"
      title={formCopy('Clear prompt')}
      aria-label={formCopy('Clear Prompt')}
      disabled={clearEmpty}
      onClick={handleClear}
      className={`${iconButton} ${clearEmpty ? iconOff : iconIdle}`}
    >
      <TrashBoldIcon size={16} />
    </button>
  ) : null;

  /*
   * `Prompt Examples`(2026-09-01 批④,Edit Video):Message 图标 + 文案的
   * ClearPrompt **之前**;浮层在组件内部用 `fixed` 定位(SelectPanel 同款
   * 理由)—— 左栏是 overflow-y-auto,行内 absolute 必被裁(本工程栽过三次
   * 的那口井)。
   */
  const examplesButton =
    examples && examples.length > 0 ? (
      <PromptExamplesButton examples={examples} onPick={onChange} />
    ) : null;

  /*
   * 不另上色),border-box min-h 120 含上下内距 4,故可写区最小 112。
   */
  const plainBody = (
    <div className="mt-2 flex min-h-[120px] w-full flex-col rounded-[14px] px-[6px] py-[4px]">
      <PromptEditor
        value={value}
        onChange={onChange}
        placeholder={formCopy(placeholder)}
        ariaLabel={formCopy(title || 'Prompt')}
        minHeight={112}
        className="text-[15px] leading-[22px] whitespace-pre-wrap text-[#edeef0]"
        referenceMentions={referenceMentions}
        autoFocus={autoFocus}
      />
    </div>
  );

  /*
   * 那层 [5,57,436,172] 是 `r12 p4`,底色与卡同色 —— 它不是另一块面,是一道
   */
  const body = (
    <div
      className={`relative flex min-h-0 flex-1 flex-col gap-1 rounded-[12px] p-1 ${
        fill
          ? 'h-full border border-[#d3edf8]/[0.11] bg-[#1b1d1f]'
          : inset
            ? 'border border-[#d3edf8]/[0.11] bg-[#101112] focus-within:border-[#fb23c2]'
            : ''
      }`}
    >
      {/*
        高度恒等于 min-height,长提示词撑不动祖先链、只能在框内滚,左栏那条
        `overflow-y-auto` 因此永远不出现。换成 contenteditable 后框随内容长高、
        内距落在这层,`minHeight={100}` 给可写区,两者相加还原原先那 122。
      */}
      <div className="flex min-h-0 w-full flex-1 flex-col px-2 pt-1.5 pb-4">
        <PromptEditor
          value={value}
          onChange={onChange}
          placeholder={formCopy(placeholder)}
          ariaLabel={formCopy(title || 'Prompt')}
          minHeight={fill ? 0 : inputSize === 'lg' ? 120 : 100}
          className={`${
            inputSize === 'lg'
              ? 'text-[15px] leading-[22px]'
              : 'text-[13px] leading-[20px]'
          } whitespace-pre-wrap text-[#edeef0] ${
            fill ? 'h-full min-h-0 flex-1' : ''
          }`}
          cameraPreset={cameraPreset}
          referenceMentions={referenceMentions}
          autoFocus={autoFocus}
        />
      </div>
      {/*
        又改回去了)。gap-y 留着给窄栏换行用。
      */}
      <div className="flex flex-wrap items-center gap-y-3">
        {/*
          清空钮的位次跟着有没有三件套走(2026-08-16 线上复量修正):
          `Camera | Scan | Magicpen | 🗑`,清空排在**最后**;没有三件套的面
          (Smart Shot / Edit Video / Motion Sync …)它是工具条里唯一一颗,
        */}
        {!promptTools && examplesButton}
        {!promptTools && clearButton}
        {promptTools && (
          <>
            {/*
              2026-08-31 复量:它**常驻带底**(`#ddeaf8`/8% 实底,不是 hover
              才有)、文字走主色 `#edeef0`、图标是粉的 `#ff82db` —— 此前整颗
              `cameraTool: false` 的面(Gemini t2v)连钮带竖线一起收掉。
            */}
            {cameraTool && (
              <>
                <button
                  type="button"
                  title={formCopy('Camera movement')}
                  aria-label={formCopy('Add camera movement')}
                  onClick={onCamera}
                  className={
                    compactTools
                      ? `${iconButton} ${iconIdle}`
                      : 'flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-[10px] bg-[#ddeaf8]/[0.08] px-3 text-[13px] leading-5 text-[#edeef0] transition-colors hover:bg-[#ddeaf8]/[0.14]'
                  }
                >
                  <CameraMovementIcon size={16} className="text-[#ff82db]" />
                  {!compactTools && 'Camera'}
                </button>
                {compactTools && onBrandKit && (
                  <button
                    type="button"
                    aria-label={formCopy('Add brand kit')}
                    aria-pressed={brandKitOn}
                    onClick={onBrandKit}
                    className={`${iconButton} ${brandKitOn ? 'text-[#fb23c2]' : iconIdle}`}
                  >
                    <OaBrandKit size={16} />
                  </button>
                )}
                {/* Camera 与后面三颗图标钮之间那道 1×16 竖线(实测两侧各 4)。 */}
                <span
                  aria-hidden
                  className="mx-1 h-4 w-px shrink-0 bg-[#d6e1ff]/[0.12]"
                />
              </>
            )}
            {onScan && (
              <button
                type="button"
                title={formCopy('Prompt from Image')}
                aria-label={formCopy('Prompt from Image')}
                disabled={!onScan || scanning}
                onClick={onScan}
                className={`${iconButton} ${
                  !onScan || scanning ? iconOff : iconIdle
                } ${scanning ? 'text-[#ff3bcd]' : ''}`}
              >
                <ScanFrameIcon size={16} />
              </button>
            )}
            {enhanceTool && (
              <button
                type="button"
                title={formCopy(enhanceBlockedReason ?? 'Enhance prompt')}
                aria-label={formCopy(enhanceBlockedReason ?? 'Enhance Prompt')}
                disabled={
                  proseEmpty || enhancing || Boolean(enhanceBlockedReason)
                }
                onClick={onEnhance}
                className={`${iconButton} ${
                  proseEmpty || enhancing || enhanceBlockedReason
                    ? iconOff
                    : iconIdle
                } ${enhancing ? 'text-[#ff3bcd]' : ''}`}
              >
                <MagicpenIcon size={16} />
              </button>
            )}
            {clearButton}
          </>
        )}
        {autoPolish && (
          <label
            title={formCopy(
              autoPolishDisabled
                ? 'Auto Polish is not available right now'
                : 'Automatically polish the prompt before generating'
            )}
            className={`ml-auto flex items-center gap-2 text-[13px] leading-5 ${
              autoPolishDisabled
                ? 'cursor-not-allowed text-[#5c6166]'
                : 'cursor-pointer text-[#edeef0]'
            }`}
          >
            {formCopy('Auto Polish')}
            <Switch
              checked={autoPolishOn}
              disabled={autoPolishDisabled}
              onChange={(on) => onAutoPolishChange?.(on)}
              label={formCopy('Auto Polish')}
              currentStyle={compactTools}
            />
          </label>
        )}
      </div>
      {/*
       * 排队;超 90% 上限转品牌粉。pointer-events-none —— 它压在工具行同一
       * 纵带的右端,别挡按钮。
       */}
      {!autoPolish && typeof counterMax === 'number' && (
        <span
          className={`pointer-events-none absolute right-5 bottom-4 text-[11px] leading-4 tabular-nums ${
            value.length > counterMax * 0.9
              ? 'text-[#fb23c2]'
              : 'text-[#696e77]'
          }`}
        >
          {value.length} / {counterMax}
        </span>
      )}
    </div>
  );

  /*
   * Magicpen / 清空那排随之隐藏,标题行的开关与 Maximize 留着)。
   */
  const content =
    multiShot && multiShotOn && shots && onShotsChange ? (
      <MultiShotList
        shots={shots}
        onChange={onShotsChange}
        maxTotal={shotMaxTotal}
        placeholder={formCopy(
          'Describe the opening shot in detail.'
        )}
      />
    ) : plain ? (
      plainBody
    ) : (
      body
    );

  if (bare) return content;

  return (
    <Block
      title={formCopy(title || undefined)}
      caption={formCopy(caption)}
      optional={optional}
      action={
        multiShot || maximizable ? (
          <span className="flex items-center gap-3">
            {multiShot && (
              <PromptMultiShotSwitch
                checked={multiShotOn}
                onChange={(on) => onMultiShotChange?.(on)}
              />
            )}
            {maximizable && (
              <button
                type="button"
                aria-label={formCopy('Expand prompt')}
                onClick={onMaximize}
                className="flex size-8 cursor-pointer items-center justify-center rounded-[10px] text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
              >
                <MaximizeIcon size={16} />
              </button>
            )}
          </span>
        ) : undefined
      }
    >
      {content}
    </Block>
  );
}

/* ------------------------------------------------------------------ *
 * reference
 * ------------------------------------------------------------------ */

/**
 * 参考图区(`reference`,Text to Video 的 `Add visual references`)。
 *
 * 粉描边卡 + `Optional` 徽章 + 右上 `0/max` + 一行格式限制;**hover 时**
 * 带 Brand Kit 的模型(视频面只有 seedance-2.0)是 `From Creations`
 * (Characters and images)+ `From Brand Kit`(Rules and visual assets),双行;
 * 只能钉在这里 —— 它们对这一面是常量,不是数据。
 */
/**
 * auto-fill 96 起步同宽度下同列数;瓦片底部居中一行 `@imageN` 标(11/16 · 500 · 白 95% ·
 * 文字阴影);× 是 26 见方的实底圆钮,骑在右上角外侧(top/right −12);hover 整格压黑
 * 40% 出放大镜,点了开灯箱。不设 max-h —— 投放区随张数长高。
 */
/**
 * 参考区每一项的标签与类型(瓦片底部的 `@imageN` 与编辑器里 `@` 候选共用一套):
 * image / video / audio 各自从 1 数,品牌 logo 那张标 `logo` 且不占计数。
 */
export function referenceLabels(
  refs: readonly string[],
  logoUrl?: string | null
): {
  url: string;
  label: string;
  kind: 'image' | 'video' | 'audio' | 'logo';
}[] {
  const counters = { image: 0, video: 0, audio: 0 };
  return refs.map((url) => {
    if (logoUrl && url === logoUrl) return { url, label: 'logo', kind: 'logo' };
    const kind = referenceMediaKind(url);
    counters[kind] += 1;
    return { url, label: `${kind}${counters[kind]}`, kind };
  });
}

/** 编辑器 `@` 候选:同一套标签 + 16 见方缩略。 */
export function referenceMentionOptions(
  refs: readonly string[],
  logoUrl?: string | null
): PromptReferenceOption[] {
  return referenceLabels(refs, logoUrl).map((entry) => ({
    label: entry.label,
    kind: entry.kind,
    url: entry.url,
    thumb:
      entry.kind === 'video'
        ? videoFrameUrl(entry.url, 64)
        : entry.kind === 'audio'
          ? null
          : entry.url,
  }));
}

export function ReferenceTiles({
  refs,
  onRemoveRef,
  onPreviewRef,
  brandUrls,
  logoUrl,
  className = '',
}: {
  refs: readonly string[];
  onRemoveRef?: (index: number) => void;
  /** 点瓦片(hover 放大镜)→ 宿主开灯箱;不给则瓦片不可点、不画放大镜。 */
  onPreviewRef?: (index: number) => void;
  /**
   * 从品牌套件来的那些 URL:瓦片左上角压一枚品牌角标
   * (26 圆、黑 30%、毛玻璃),logo 那张标 `@logo` 且不占 `@imageN` 的计数。
   */
  brandUrls?: readonly string[];
  logoUrl?: string | null;
  className?: string;
}) {
  const formCopy = useSharedFormCopy();
  /*
   * 从 1 数)。缩略:视频用 <video> 首帧、音频用
   */
  const labels = referenceLabels(refs, logoUrl).map(
    (entry) => `@${entry.label}`
  );
  const isBrand = (src: string) =>
    Boolean(brandUrls?.includes(src) || (logoUrl && src === logoUrl));
  const cover = (src: string) => {
    const kind = referenceMediaKind(src);
    if (kind === 'video') {
      return (
        <video
          src={src}
          muted
          playsInline
          preload="metadata"
          className="absolute inset-0 size-full object-cover"
        />
      );
    }
    if (kind === 'audio') {
      return (
        // eslint-disable-next-line @next/next/no-img-element -- 音频域共享封面(R2 转存)
        <img
          src={AUDIO_UPLOAD_COVER_IMAGE}
          alt=""
          className="absolute inset-0 size-full object-cover"
          loading="lazy"
        />
      );
    }
    return (
      // eslint-disable-next-line @next/next/no-img-element -- 缩略图来自
      // 用户已选素材(任意来源域),next/image 的域白名单管不了它们
      <img
        src={src}
        alt=""
        className="absolute inset-0 size-full object-cover"
        loading="lazy"
      />
    );
  };
  return (
    <div
      className={`grid [grid-template-columns:repeat(auto-fill,minmax(96px,1fr))] items-start gap-1 ${className}`}
    >
      {refs.map((src, index) => (
        <div
          key={`${src}-${index}`}
          data-testid="video-ref-thumb"
          data-kind={referenceMediaKind(src)}
          data-brand={isBrand(src) ? 'true' : undefined}
          className="group/thumb relative flex aspect-square w-full flex-col items-center justify-end rounded-[8px] px-2 py-1.5"
        >
          <div className="absolute inset-0 overflow-hidden rounded-[8px] bg-black">
            {onPreviewRef ? (
              <button
                type="button"
                aria-label={formCopy(`Preview reference ${index + 1}`)}
                onClick={() => onPreviewRef(index)}
                className="group/zoom relative size-full cursor-pointer overflow-hidden rounded-[8px]"
              >
                {cover(src)}
                <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover/zoom:opacity-100">
                  <ZoomIn size={20} className="text-white" />
                </span>
              </button>
            ) : (
              cover(src)
            )}
          </div>
          {isBrand(src) && (
            <span
              aria-hidden
              data-testid="video-ref-brand-badge"
              className="pointer-events-none absolute top-0.5 left-0.5 z-[5] flex h-[26px] items-center rounded-full bg-black/30 px-1.5 backdrop-blur-[6px]"
            >
              <OaBrandKitFill size={14} className="text-white" />
            </span>
          )}
          <p className="pointer-events-none relative z-[5] line-clamp-2 text-[11px] leading-4 font-medium tracking-[0.1px] break-all text-white/95 [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]">
            {labels[index]}
          </p>
          {onRemoveRef && (
            <button
              type="button"
              aria-label={formCopy('Remove reference')}
              onClick={() => onRemoveRef(index)}
              className="absolute -top-3 -right-3 z-10 flex size-[26px] cursor-pointer items-center justify-center rounded-full border border-white/15 bg-[#26282b] text-white opacity-0 transition-opacity group-hover/thumb:opacity-100"
            >
              <X size={16} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function ReferenceField({
  title,
  label,
  hint,
  max,
  count = 0,
  refs = [],
  onRemoveRef,
  onPreviewRef,
  optional = true,
  maximizable,
  onMaximize,
  onUploadMedia,
  onCharacters,
  onBrandKit,
  brandKit,
  brandUrls,
  logoUrl,
  sourceLabels,
  bare = false,
  layout,
  onVideo,
  onAudio,
  onStartFrame,
  startFrameAvailable = true,
}: {
  onStartFrame?: () => void;
  startFrameAvailable?: boolean;
  layout?: 'tiles';
  onVideo?: () => void;
  onAudio?: () => void;
  title: string;
  /** 卡上的主文案,如 `Add visual references`。 */
  label: string;
  /** 卡内副行的格式限制,如 `JPEG/PNG/WEBP, 30 MB max, 300–6000 px per side`。 */
  hint: string;
  max: number;
  /** 已选参考图数量(右上角 `count/max`)。 */
  count?: number;
  /**
   * 已选参考图 URL(投放区缩略图)。2026-08-18 之前这块只画计数不画图 ——
   * 从实体面板 / handoff 灌进来的参考图「计数变了、区域全空」,用户没法
   * 确认也没法删。缩略图 + 删除钮就落在粉卡下方那片本来就留着的投放区。
   */
  refs?: string[];
  onRemoveRef?: (index: number) => void;
  /** 点瓦片(hover 放大镜)→ 宿主开灯箱;不给则瓦片不可点、不画放大镜。 */
  onPreviewRef?: (index: number) => void;
  optional?: boolean;
  maximizable?: boolean;
  onMaximize?: () => void;
  onUploadMedia: () => void;
  /** 不给则只出一个来源钮。 */
  onCharacters?: () => void;
  /**
   * `From Brand Kit` 来源;给了就换成 brandKit 模型那一套双行来源钮
   */
  onBrandKit?: () => void;
  /**
   * 已选的品牌套件:粉卡下一行「<kit 名> Brand kit」,
   * hover 出 ✎(重开弹框)与 🗑(整套撤掉);不给就不出这一行。
   */
  brandKit?: { name: string; onEdit: () => void; onRemove: () => void };
  /** 见 ReferenceTiles 同名参数。 */
  brandUrls?: readonly string[];
  logoUrl?: string | null;
  /**
   * `Upload Media`、只收图的叫 `Images`;第二颗按能不能选世界分
   * 缺省 = `Upload Media` / `Characters`。
   */
  sourceLabels?: { media: string; entity: string };
  /** 去掉自己的卡壳,交给外层 Block(见 PromptField 的同名参数)。 */
  bare?: boolean;
}) {
  const formCopy = useSharedFormCopy();
  const [imageMenuOpen, setImageMenuOpen] = useState(false);
  const tilesRef = useRef<HTMLDivElement>(null);
  const [menuWidth, setMenuWidth] = useState(674);
  useEffect(() => {
    if (!tilesRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) =>
      setMenuWidth(entry.contentRect.width)
    );
    observer.observe(tilesRef.current);
    return () => observer.disconnect();
  }, []);
  const full = count >= max;
  /*
   * 边框色带 `!`:全局 `button { @apply border-border }`(global.css)是**无层**
   * 规则,优先级压过 Tailwind 的 `@layer utilities` —— 不加重要修饰,凡是画在
   * <button> 上的 border 颜色一律被它吃掉。
   */
  const cardClass =
    'absolute inset-0 flex items-center gap-[12px] overflow-hidden rounded-[inherit] border border-[#ff24c5]/[0.98]! bg-[#f8008d]/[0.08] px-[12px] py-[8px] text-left transition-opacity duration-500';

  const body = (
    /*
     * 投放区**随内容长**,不给固定高(2026-08-31 复量推翻了此前那个 240):
     * 160(64 卡 + 8 + 80 缩略图 + 8),再多就继续长。写死 240 的后果是空态
     * 白空 176px,把工具条和 Audio/Output 两张卡整体顶出首屏 —— 用户一进来
     * 就看不到它们,得先滚动。
     */
    <div
      className={
        layout === 'tiles' ? 'px-1 pb-1' : 'rounded-[12px] bg-[#101112] p-[5px]'
      }
    >
      {layout === 'tiles' ? (
        <div ref={tilesRef} className="flex gap-1">
          {(
            [
              { label: 'Image', kind: 'image', onClick: onUploadMedia },
              ...(onVideo
                ? [{ label: 'Video', kind: 'video', onClick: onVideo }]
                : []),
              ...(onAudio
                ? [{ label: 'Audio', kind: 'audio', onClick: onAudio }]
                : []),
              ...(onBrandKit
                ? [{ label: 'Brandkit', kind: 'brand', onClick: onBrandKit }]
                : []),
            ] as {
              label: string;
              kind: 'image' | 'video' | 'audio' | 'brand';
              onClick: () => void;
            }[]
          ).map((action) => {
            const tile = (
              <button
                type="button"
                aria-label={formCopy(action.label)}
                title={formCopy(action.label)}
                onClick={
                  action.kind === 'image' && onStartFrame
                    ? () => setImageMenuOpen((open) => !open)
                    : action.onClick
                }
                aria-expanded={
                  action.kind === 'image' && onStartFrame
                    ? imageMenuOpen
                    : undefined
                }
                aria-haspopup={
                  action.kind === 'image' && onStartFrame ? 'dialog' : undefined
                }
                disabled={action.kind !== 'brand' && full}
                className={`flex h-20 min-w-0 flex-1 cursor-pointer items-center justify-center overflow-hidden rounded-[12px] border px-3.5 text-[#edeef0] disabled:cursor-not-allowed disabled:opacity-40 ${action.kind === 'image' && imageMenuOpen ? 'border-solid !border-[#ff24c5]/[0.98] bg-[#f8008d]/[0.08] shadow-[inset_0_-8px_24px_rgba(255,26,198,0.18),inset_0_2px_6px_rgba(255,26,198,0.18),inset_0_-4px_8px_rgba(255,26,198,0.3)]' : 'border-dashed !border-[#d6e1ff]/[0.08] bg-[#d6e1ff]/[0.04] hover:!border-[#fb23c2]'}`}
              >
                {action.kind === 'brand' ? (
                  <OaBrandKitFill size={20} />
                ) : (
                  <ReferenceAddIcon kind={action.kind} />
                )}
              </button>
            );
            if (action.kind !== 'image' || !onStartFrame)
              return (
                <span key={action.kind} className="contents">
                  {tile}
                </span>
              );
            return (
              <span key={action.kind} className="contents">
                {tile}
                {imageMenuOpen && (
                  <AssetAnchoredPopover
                    anchor={tilesRef}
                    onClose={() => setImageMenuOpen(false)}
                    testId="video-image-mode-menu"
                    role="dialog"
                    ariaLabel={formCopy('Image input mode')}
                    align="start"
                    gap={4}
                    width={menuWidth}
                    className="z-50 flex flex-col gap-0.5 rounded-[16px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] p-[7px] shadow-[0_8px_64px_rgba(0,0,0,0.55)]"
                  >
                    {[
                      {
                        title: 'Use as image reference',
                        description: 'Use reference to guide the video',
                        image: 'image-reference',
                        pick: onUploadMedia,
                        disabled: false,
                      },
                      {
                        title: 'Set a starting frame',
                        description: 'Use exact frame to animate your images',
                        image: 'start-frame',
                        pick: onStartFrame,
                        disabled: !startFrameAvailable,
                      },
                    ].map((choice) => (
                      <button
                        key={choice.title}
                        type="button"
                        disabled={choice.disabled}
                        title={formCopy(
                          choice.disabled
                            ? 'This model has no available image-to-video execution route.'
                            : undefined
                        )}
                        onClick={() => {
                          setImageMenuOpen(false);
                          choice.pick();
                        }}
                        className="flex h-[62px] items-center gap-3 rounded-[12px] px-3 text-left hover:bg-white/5 disabled:opacity-40"
                      >
                        <Image
                          src={
                            assetUrl(
                              `suite/presets/video-reference/${choice.image}.webp`
                            ) ??
                            showcaseMediaUrl(`suite/presets/video-reference/${choice.image}.webp`) ?? ''
                          }
                          alt=""
                          width={36}
                          height={36}
                          unoptimized
                          className="size-9 shrink-0"
                        />
                        <span className="flex flex-col gap-0.5">
                          <span className="text-[13px] leading-5 font-semibold text-[#edeef0]">
                            {choice.title}
                          </span>
                          <span className="text-[12px] leading-4 text-[#696e77]">
                            {choice.description}
                          </span>
                        </span>
                      </button>
                    ))}
                  </AssetAnchoredPopover>
                )}
              </span>
            );
          })}
        </div>
      ) : (
        <div className="group/ref relative h-[64px] w-full rounded-[8px]">
          <div
            aria-hidden
            className={`${cardClass} pointer-events-none opacity-100 group-focus-within/ref:opacity-0 group-hover/ref:opacity-0`}
          >
            {/*
            合成图)。2026-08-31 按展示性资源方针镜像到我们自己的 R2 ——
            此前这里是三块空白线框,一眼就是占位。
          */}
            <Image
              src={REFERENCE_STACK_THUMB}
              alt=""
              width={64}
              height={36}
              unoptimized
              className="h-9 w-16 shrink-0 rounded-[4px] object-cover"
            />
            <span className="flex min-w-0 grow basis-0 flex-col items-start justify-center gap-[2px]">
              <span className="flex w-full shrink-0 items-center gap-[4px]">
                <span className="shrink-0 truncate text-[13px] leading-[20px] font-medium text-white">
                  {formCopy(label)}
                </span>
                {optional && (
                  <span className="rounded-[8px] bg-[#ddeaf8]/[0.08] px-[4px] py-[1px] text-[11px] leading-[16px] font-medium text-[#b0b4ba]">
                    {formCopy('Optional')}
                  </span>
                )}
              </span>
              {/*
              的卡里直接溢出。
            */}
              <span className="w-full truncate text-[12px] leading-[16px] text-[#696e77]">
                {hint}
              </span>
            </span>
            <span className="absolute top-[1px] right-[1px] rounded-[6px] bg-[#ddeaf8]/[0.08] px-[6px] py-[2px] text-[11px] leading-[16px] font-medium text-white">
              {count}/{max}
            </span>
          </div>

          <div className="pointer-events-none absolute inset-0 flex h-full items-center gap-[2px] overflow-hidden rounded-[inherit] opacity-0 transition-opacity duration-500 group-focus-within/ref:pointer-events-auto group-focus-within/ref:opacity-100 group-hover/ref:pointer-events-auto group-hover/ref:opacity-100">
            {/*
            gpt/seedance-2.0 那一套双行文案,其余走 `Upload Media` ‖
          */}
            {onBrandKit ? (
              <>
                <SourceButton
                  title={formCopy('From Creations')}
                  caption={formCopy('Characters and images')}
                  disabled={full}
                  thumb={SOURCE_THUMBS.media}
                  onClick={onCharacters ?? onUploadMedia}
                />
                <SourceButton
                  title={formCopy('From Brand Kit')}
                  caption={formCopy('Rules and visual assets')}
                  thumb={SOURCE_THUMBS.brandKit}
                  onClick={onBrandKit}
                />
              </>
            ) : (
              <>
                <SourceButton
                  title={formCopy(sourceLabels?.media ?? 'Upload Media')}
                  disabled={full}
                  thumb={SOURCE_THUMBS.media}
                  onClick={onUploadMedia}
                />
                {onCharacters && (
                  <SourceButton
                    title={formCopy(sourceLabels?.entity ?? 'Characters')}
                    thumb={SOURCE_THUMBS.entity}
                    onClick={onCharacters}
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/*
        右侧两颗 24 见方的钮只在 hover 时现身;触屏常显)。
      */}
      {brandKit && (
        <div className="mt-1 pb-2">
          <div
            data-testid="brand-kit-row"
            className="group/bk flex items-center gap-2 rounded-[10px] bg-[#ddeaf8]/[0.08] px-2.5 py-1.5"
          >
            <OaBrandKit size={16} className="shrink-0 text-[#b0b4ba]" />
            <span className="min-w-0 flex-1 truncate text-[12px] leading-4 font-medium tracking-[0.05px] text-[#edeef0]">
              {brandKit.name} {formCopy(' Brand kit')}
            </span>
            <span className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/bk:opacity-100">
              <button
                type="button"
                aria-label={formCopy('Edit brand kit')}
                onClick={brandKit.onEdit}
                className="flex size-6 cursor-pointer items-center justify-center rounded-md text-[#b0b4ba] transition-colors hover:bg-white/10 hover:text-[#edeef0]"
              >
                <Pencil size={16} />
              </button>
              <button
                type="button"
                aria-label={formCopy('Remove brand kit')}
                onClick={brandKit.onRemove}
                className="flex size-6 cursor-pointer items-center justify-center rounded-md text-[#b0b4ba] transition-colors hover:bg-white/10 hover:text-[#edeef0]"
              >
                <Trash2 size={16} />
              </button>
            </span>
          </div>
        </div>
      )}

      {/* 参考瓦片网格(与 Expand 弹框顶部同一份,见 ReferenceTiles)。 */}
      {refs.length > 0 && (
        <div className="relative mt-1">
          <ReferenceTiles
            refs={refs}
            onRemoveRef={onRemoveRef}
            onPreviewRef={onPreviewRef}
            brandUrls={brandUrls}
            logoUrl={logoUrl}
            className="pt-1 pb-2"
          />
        </div>
      )}
    </div>
  );

  if (layout === 'tiles')
    return (
      <section className="overflow-hidden rounded-[16px] bg-[#16181a] shadow-[inset_0_0_0_1px_rgba(214,225,255,0.02)]">
        <div className="flex h-14 items-center gap-1.5 pr-3 pl-4">
          <h3 className="suite-typography text-[14px] leading-5 font-semibold text-white">
            {formCopy(title)}
          </h3>
          {optional && (
            <span className="suite-typography rounded-full bg-[#ddeaf8]/[0.08] px-1.5 py-0.5 text-[11px] leading-4 font-medium text-[#b0b4ba]">
              {formCopy('Optional')}
            </span>
          )}
        </div>
        {body}
      </section>
    );
  if (bare) return body;

  return (
    <Block
      title={formCopy(title)}
      action={
        maximizable ? (
          <button
            type="button"
            aria-label={formCopy('Expand')}
            onClick={onMaximize}
            className="flex size-8 cursor-pointer items-center justify-center rounded-[10px] text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
          >
            <MaximizeIcon size={16} />
          </button>
        ) : undefined
      }
    >
      {body}
    </Block>
  );
}

/**
 * 参考图区 hover 出来的来源钮(等宽两列)。
 *
 * 13/500 文案(2026-08-17 复量:此前是 `#1a1a1a` 底 + 两行,副行那句是我们
 * 给了就有。
 */
function SourceButton({
  title,
  caption,
  thumb,
  disabled = false,
  onClick,
}: {
  title: string;
  caption?: string;
  /** 左侧 32×32 缩略图(SOURCE_THUMBS 里的一张)。 */
  thumb: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    // 边框色的 `!` 见 ReferenceField 里 cardClass 上的注释(全局 button 规则)。
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-full flex-1 cursor-pointer items-center gap-[12px] overflow-hidden rounded-[8px] border border-[#d6e1ff]/[0.02]! bg-[#16181a] p-[12px] text-left transition-all hover:bg-[#1f2022] disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Image
        src={thumb}
        alt=""
        width={32}
        height={32}
        unoptimized
        className="size-8 shrink-0 object-cover"
      />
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

/* ------------------------------------------------------------------ *
 * frameSlots
 * ------------------------------------------------------------------ */

/**
 * 起止帧双格(`frameSlots`,Frame to Video 独有)。
 *
 * 两格并排,中间**绝对定位**一颗 ArrowSwap 圆钮(压在缝上,不占列宽 ——
 */
export function FrameSlotsField({
  title,
  layout,
  optional,
  startLabel,
  endLabel,
  start,
  end,
  height = 144,
  uploadingSlot,
  onUploadFiles,
  onPickHistory,
  onClear,
  onSwap,
  onPreview,
}: {
  title: string;
  layout?: 'reference';
  optional?: boolean;
  startLabel: string;
  /**
   * 交换钮一并不渲染,左格独占整行。
   */
  endLabel: string | null;
  /** 起始帧 URL;null = 空态。 */
  start: string | null;
  /** 结束帧 URL;null = 空态。 */
  end: string | null;
  height?: number;
  /** 正在直传的那一格(两格各自置灰用)。 */
  uploadingSlot?: 'start' | 'end' | null;
  onUploadFiles: (slot: 'start' | 'end', files: PickedFiles) => void;
  onPickHistory: (slot: 'start' | 'end') => void;
  onClear: (slot: 'start' | 'end') => void;
  onSwap: () => void;
  /** 有图态 hover 的 Expand preview。 */
  onPreview?: (slot: 'start' | 'end') => void;
}) {
  const formCopy = useSharedFormCopy();
  const startFilled = Boolean(start);
  return (
    <Block
      title={formCopy(title)}
      optional={optional}
      referenceHeading={layout === 'reference'}
    >
      {/* 两格之间 8(实测:两格各 214,244 - (22 + 214) = 8)。 */}
      <div
        className={
          layout === 'reference'
            ? 'relative mx-1 mb-1 flex items-stretch gap-1 rounded-[16px] bg-[#ddeaf8]/[0.04] p-1'
            : 'relative flex items-stretch gap-2'
        }
      >
        {layout === 'reference' && endLabel !== null && (
          <span className="suite-typography absolute top-[5px] right-[5px] z-10 rounded-full bg-[#ddeaf8]/[0.08] px-1.5 py-0.5 text-[11px] leading-4 font-medium text-[#b0b4ba]">
            {formCopy('Optional')}
          </span>
        )}
        <FrameSlot
          currentStyle={layout === 'reference'}
          label={formCopy(startLabel)}
          value={start}
          height={height}
          uploading={uploadingSlot === 'start'}
          onUploadFiles={(files) => onUploadFiles('start', files)}
          onPickHistory={() => onPickHistory('start')}
          onClear={() => onClear('start')}
          onPreview={onPreview ? () => onPreview('start') : undefined}
        />
        {endLabel !== null && (
          <>
            <FrameSlot
              currentStyle={layout === 'reference'}
              label={formCopy(endLabel)}
              value={end}
              height={height}
              disabled={!startFilled}
              uploading={uploadingSlot === 'end'}
              onUploadFiles={(files) => onUploadFiles('end', files)}
              onPickHistory={() => onPickHistory('end')}
              onClear={() => onClear('end')}
              onPreview={onPreview ? () => onPreview('end') : undefined}
            />
            <button
              type="button"
              aria-label={formCopy('Swap start and end frame')}
              disabled={!start && !end}
              onClick={onSwap}
              className={
                layout === 'reference'
                  ? 'absolute top-1/2 left-1/2 z-10 flex size-[42px] -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[64px] border border-[#d6e1ff]/[0.02]! bg-[#121314] text-[#edeef0] transition-colors hover:bg-[#26282b] disabled:cursor-default disabled:opacity-50'
                  : 'absolute top-1/2 left-1/2 z-10 flex size-8 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-[#d3edf8]/[0.11]! bg-[#1a1a1a] text-[#edeef0] transition-colors hover:bg-[#26282b] disabled:cursor-not-allowed disabled:opacity-40'
              }
            >
              {layout === 'reference' ? (
                <ReferenceFrameSwapIcon />
              ) : (
                <ArrowLeftRight size={16} />
              )}
            </button>
          </>
        )}
      </div>
    </Block>
  );
}

/**
 * 起止帧的一格。空态 = Gallery 图标叠 Add + 文案 + History。
 *
 * `object-cover` 做底衬,上面盖 `backdrop-blur-[40px] bg-black/65`,再放
 * `object-contain` 的原图 —— 竖图不会两边露黑;hover 右上三颗 32 见方钮
 * Expand preview(开灯箱)/ Replace(系统文件选择器)/ Remove。
 */
function FrameSlot({
  label,
  currentStyle = false,
  value,
  height,
  disabled = false,
  uploading = false,
  onUploadFiles,
  onPickHistory,
  onClear,
  onPreview,
}: {
  label: string;
  currentStyle?: boolean;
  value: string | null;
  height: number;
  disabled?: boolean;
  uploading?: boolean;
  onUploadFiles: (files: PickedFiles) => void;
  onPickHistory: () => void;
  onClear: () => void;
  /** 有图态 hover 的 Expand preview → 宿主开灯箱;不给则不画那颗钮。 */
  onPreview?: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (value) {
    return (
      <div
        style={{ height }}
        className="group relative flex min-w-0 flex-1 basis-0 items-center justify-center overflow-clip rounded-[12px] bg-[#101112]"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 底衬是同一张已选图,任意来源域 */}
        <img
          src={value}
          alt=""
          aria-hidden
          className="pointer-events-none absolute inset-0 size-full max-w-none rounded-[12px] object-cover"
        />
        <div className="absolute inset-0 rounded-[12px] bg-black/65 backdrop-blur-[40px]" />
        <Image
          src={value}
          alt={label}
          fill
          unoptimized
          sizes="240px"
          className="object-contain"
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            onUploadFiles(snapshotFiles(event.target.files));
            event.target.value = '';
          }}
        />
        <HoverActions
          onPreview={onPreview}
          onReplace={() => fileRef.current?.click()}
          onClear={onClear}
          replaceLabel="Replace"
          clearLabel="Remove"
        />
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label={formCopy(label)}
      aria-disabled={disabled}
      onClick={() => !disabled && !uploading && fileRef.current?.click()}
      onKeyDown={(event) => {
        if (disabled) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (!uploading) fileRef.current?.click();
        }
      }}
      onDragOver={(event) => {
        if (disabled) return;
        event.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        if (disabled) return;
        event.preventDefault();
        setDragOver(false);
        if (!uploading) onUploadFiles(snapshotFiles(event.dataTransfer.files));
      }}
      style={{ height }}
      className={`min-w-0 flex-1 basis-0 justify-center ${currentStyle ? 'relative flex flex-col items-center gap-0 overflow-hidden rounded-[12px] bg-[#101112]' : `gap-2 ${DROPZONE}`} ${
        disabled
          ? 'pointer-events-none border-[#d3edf8]/[0.11] opacity-40'
          : `cursor-pointer ${dragOver ? DROPZONE_OVER : DROPZONE_IDLE}`
      }`}
    >
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          onUploadFiles(snapshotFiles(event.target.files));
          event.target.value = '';
        }}
      />
      <span
        className={
          currentStyle
            ? 'absolute top-[38px] left-1/2 inline-flex shrink-0 -translate-x-1/2 text-white'
            : 'relative inline-flex shrink-0 text-white'
        }
      >
        {currentStyle ? (
          <ReferenceAddIcon kind="image" />
        ) : (
          <>
            <GalleryIcon className="size-5" />
            <AddIcon className="absolute top-[18px] left-6 size-4" />
          </>
        )}
      </span>
      <p
        className={
          currentStyle
            ? 'suite-typography absolute top-[75px] w-full truncate px-2 text-center text-[13px] leading-5 font-medium text-[#edeef0]'
            : 'w-full truncate px-2 text-[13px] leading-5 font-medium text-[#edeef0]'
        }
      >
        {formCopy(uploading ? 'Uploading…' : label)}
      </p>
      <p
        className={
          currentStyle
            ? 'suite-typography absolute top-[97px] text-[12px] leading-4 font-normal text-[#b0b4ba]'
            : 'text-[12px] leading-4 text-[#43484e]'
        }
      >
        <HistoryLink onClick={onPickHistory} />
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * maskPicker
 * ------------------------------------------------------------------ */

/**
 * 遮罩选择块(`maskPicker`,VFX 的 `Areas to Keep`)。
 *
 * 空态 = 虚线极淡边的下沉框 + 玻璃凸起粗加号 + 主文案 + 灰字前置条件;
 * 的 canvas)+ 黑药丸「✎ Select Mask」+ hover 出移除遮罩的垃圾桶。
 */
export function MaskPickerField({
  title,
  label,
  hint,
  disabled = false,
  frameUrl,
  maskUrl,
  onSelect,
  onRemoveMask,
}: {
  title: string;
  /** 按钮块主文案,如 `Select Mask`。 */
  label: string;
  /** 主文案下那行灰字,如 `Upload a video first to mark protected areas.` */
  hint: string;
  /** 前置条件未满足(还没传视频)时置灰 —— 点不动比点了没反应诚实。 */
  disabled?: boolean;
  /** 源视频首帧(CF 边缘取帧 URL);与 maskUrl 都有值才画预览。 */
  frameUrl?: string | null;
  /** 已保存的遮罩图(白=重绘、黑=保留)。 */
  maskUrl?: string | null;
  onSelect: () => void;
  /** 单独移除遮罩(不重开编辑器)。 */
  onRemoveMask?: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const hasPreview = Boolean(frameUrl && maskUrl);

  /*
   * 遮罩按 `alpha = 255 * (r <= 127)` 二值化(我们的遮罩黑=保留),再用
   * `destination-in` 抠出保留区。两张图都过 corsSafeUrl —— getImageData
   * 碰过污染画布会直接抛(CF 边缘不按 Vary:Origin 分键的老坑)。
   */
  useEffect(() => {
    if (!frameUrl || !maskUrl) return;
    const canvas = previewRef.current;
    if (!canvas) return;
    let alive = true;
    const load = (src: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new window.Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('mask preview load failed'));
        img.src = corsSafeUrl(src);
      });
    void Promise.all([load(frameUrl), load(maskUrl)])
      .then(([frame, mask]) => {
        if (!alive) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const W = canvas.width;
        const H = canvas.height;
        ctx.clearRect(0, 0, W, H);
        const fit = (img: HTMLImageElement) => {
          const scale = Math.min(W / img.width, H / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          return [(W - w) / 2, (H - h) / 2, w, h] as const;
        };
        ctx.drawImage(frame, ...fit(frame));
        // 遮罩先在离屏二值化成 alpha 通道,再 destination-in 抠首帧。
        const off = document.createElement('canvas');
        off.width = W;
        off.height = H;
        const octx = off.getContext('2d');
        if (!octx) return;
        octx.drawImage(mask, ...fit(mask));
        const data = octx.getImageData(0, 0, W, H);
        for (let i = 0; i < data.data.length; i += 4) {
          // 黑(r<=127)= 用户涂的保留区 → 不透明;白 → 透明。
          data.data[i + 3] = data.data[i] <= 127 ? 255 : 0;
        }
        octx.putImageData(data, 0, 0);
        ctx.globalCompositeOperation = 'destination-in';
        ctx.drawImage(off, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
      })
      .catch(() => {
        /* 预览画不出就留空框 —— 药丸仍能点进编辑器,不拦功能。 */
      });
    return () => {
      alive = false;
    };
  }, [frameUrl, maskUrl, hasPreview]);

  return (
    <Block title={formCopy(title)}>
      {/*
        那个视频投放区同一种「空态框」语言:虚线**极淡**边(border token
        #d6e1ff05 ≈ 2%)+ 下沉底 #101112(2026-09-01 批④复量;此前是实线
        11% 亮边 + #1a1a1a,和正上方的虚线投放区一眼就不是一套)。
      */}
      <div className="group relative h-[144px] w-full overflow-clip rounded-[12px] border border-dashed border-[#d6e1ff]/[0.02] bg-[#101112]">
        {hasPreview && (
          <>
            <canvas
              ref={previewRef}
              width={320}
              height={144}
              className="absolute inset-0 h-full w-full"
              aria-hidden
            />
            {onRemoveMask && (
              <button
                type="button"
                aria-label={formCopy('Remove mask')}
                onClick={onRemoveMask}
                className="absolute top-[6px] right-[6px] z-10 flex size-8 cursor-pointer items-center justify-center rounded-[10px] bg-black/80 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:bg-black focus-visible:opacity-100"
              >
                <TrashIcon className="size-4" />
              </button>
            )}
          </>
        )}
        <button
          type="button"
          disabled={disabled}
          onClick={onSelect}
          className={
            hasPreview
              ? // 预览态:居中一颗黑药丸「✎ Select Mask」压在合成图上。
                'absolute inset-0 flex cursor-pointer items-center justify-center disabled:cursor-not-allowed'
              : 'flex h-full w-full cursor-pointer flex-col items-center justify-center gap-2 px-4 text-center transition-colors hover:bg-white/[0.02] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'
          }
        >
          {hasPreview ? (
            <span className="flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1.5 text-[13px] leading-5 font-medium text-white">
              <MagicpenIcon size={14} />
              {formCopy(label)}
            </span>
          ) : (
            <>
              <span
                aria-hidden
                className="flex size-10 shrink-0 items-center justify-center rounded-full border border-[#d3edf8]/[0.11] bg-[#1b1d1f] text-white shadow-[inset_0_-2.2px_8.9px_0_rgba(217,237,255,0.25),inset_0_2.2px_6.7px_0_rgba(217,237,255,0.25),inset_0_-4.4px_13.3px_0_rgba(217,237,255,0.25)]"
              >
                <OaKitPlusBold size={22} />
              </span>
              <span className="flex min-w-0 flex-col gap-[2px]">
                <span className="truncate text-[13px] leading-5 font-medium text-[#edeef0]">
                  {formCopy(label)}
                </span>
                <span className="text-[12px] leading-4 text-[#696e77]">
                  {hint}
                </span>
              </span>
            </>
          )}
        </button>
      </div>
    </Block>
  );
}

/* ------------------------------------------------------------------ *
 * targetLook
 * ------------------------------------------------------------------ */

/**
 * scene-ref-*.png 原件):空态占位插画 + 两张动作卡的 32×32 缩略。
 */
const SCENE_REF_ART = {
  placeholder: assetUrl('suite/presets/scene-ref/placeholder.png'),
  ai: assetUrl('suite/presets/scene-ref/ai.png'),
  upload: assetUrl('suite/presets/scene-ref/upload.png'),
} as const;

/** 场景参考的预计时长(生图单张,秒;生成中块下那行提示)。 */
const SCENE_REF_ESTIMATE_SECONDS = 30;

/**
 * 中心秒表 `{n}s`,下面 `Generating` + 预计时长。
 */
function SceneRefGenerating({ startedAt }: { startedAt: number }) {
  const formCopy = useSharedFormCopy();
  const [elapsed, setElapsed] = useState(() =>
    Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  );
  useEffect(() => {
    const timer = window.setInterval(
      () =>
        setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000))),
      1000
    );
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return (
    <div
      role="status"
      aria-label={formCopy('Generating')}
      data-testid="scene-ref-generating"
      className="flex h-[144px] flex-col items-center justify-center gap-2 rounded-[12px] bg-[#101112]"
    >
      <span className="relative inline-flex size-12 items-center justify-center">
        <span className="absolute inset-0 rounded-full border-2 border-white/10" />
        <span className="absolute inset-0 animate-[spin_2s_linear_infinite] rounded-full border-2 border-transparent border-t-[#fb23c2]" />
        <span className="text-[11px] font-medium text-[#edeef0] tabular-nums">
          {elapsed}s
        </span>
      </span>
      <p className="text-[13px] leading-5 font-medium text-[#edeef0]">
        {formCopy('Generating')}
      </p>
      <p className="text-[12px] leading-4 text-[#696e77]">
        {formCopy('Estimated time: ~')}
        {SCENE_REF_ESTIMATE_SECONDS}s
      </p>
    </div>
  );
}

/**
 * 「AI 生成 或 上传」块(`targetLook`,VFX 的 `Target Look of Output`)。
 *
 * 空态是**双层**(2026-09-01 批④复量;此前两张卡常显、无占位插画):
 * 底层 = 虚线框 + 居中占位插画 + 居中标题「Create with AI or upload」;
 * 已选图 = 144 高 contain 预览 + hover 三颗(Download/Replace/Remove)。
 */
export function TargetLookField({
  title,
  caption,
  footer,
  value,
  onCreateWithAi,
  onUploadFiles,
  onPickHistory,
  onClear,
  generatingSince = null,
}: {
  title: string;
  /** 标题下那行灰字说明。 */
  caption: string;
  footer: string;
  /** 已选目标图 URL;null = 空态双卡。 */
  value: string | null;
  onCreateWithAi: () => void;
  onUploadFiles: (files: PickedFiles) => void;
  onPickHistory: () => void;
  onClear: () => void;
  /**
   * Create with AI 提交后的生成中(LQW-142):提交时刻的 ms 时间戳;
   * 非 null 时槽里换成生成中块,完成由宿主回填 value。
   */
  generatingSince?: number | null;
}) {
  const formCopy = useSharedFormCopy();
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <Block title={formCopy(title)} caption={formCopy(caption)}>
      {generatingSince !== null ? (
        <SceneRefGenerating startedAt={generatingSince} />
      ) : value ? (
        <div className="group relative flex h-[144px] items-center justify-center overflow-clip rounded-[12px] bg-[#101112]">
          <Image
            src={value}
            alt="Target look"
            fill
            unoptimized
            sizes="480px"
            className="object-contain"
          />
          <HoverActions
            onDownload={() =>
              window.open(value, '_blank', 'noopener,noreferrer')
            }
            onReplace={() => fileRef.current?.click()}
            onClear={onClear}
            replaceLabel="Replace"
            clearLabel="Remove"
          />
          <input
            ref={fileRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,.heic,.heif"
            className="hidden"
            onChange={(event) => {
              onUploadFiles(snapshotFiles(event.target.files));
              event.target.value = '';
            }}
          />
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          aria-label={formCopy(footer)}
          onClick={() => fileRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              fileRef.current?.click();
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
            onUploadFiles(snapshotFiles(event.dataTransfer.files));
          }}
          className={`group/tl relative h-[144px] cursor-pointer overflow-clip rounded-[12px] border border-dashed transition-colors ${
            dragOver
              ? 'border-white/50 bg-white/5'
              : 'border-[#d3edf8]/[0.11] bg-[#101112]'
          }`}
        >
          <input
            ref={fileRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,.heic,.heif"
            className="hidden"
            onChange={(event) => {
              onUploadFiles(snapshotFiles(event.target.files));
              event.target.value = '';
            }}
          />
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
            {SCENE_REF_ART.placeholder ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={SCENE_REF_ART.placeholder}
                alt=""
                width={170}
                height={88}
                className="h-[68px] w-auto object-contain"
                draggable={false}
              />
            ) : (
              <span
                aria-hidden
                className="h-[68px] w-[130px] rounded-[10px] bg-[#ddeaf8]/[0.08]"
              />
            )}
            <p className="text-[13px] leading-5 font-medium text-[#edeef0]">
              {footer}
            </p>
          </div>
          <div className="pointer-events-none absolute inset-0 flex flex-col gap-[2px] bg-[#101112] p-1 opacity-0 transition-opacity duration-200 group-hover/tl:pointer-events-auto group-hover/tl:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onCreateWithAi();
              }}
              className="flex min-h-0 flex-1 basis-0 cursor-pointer items-center gap-3 rounded-[8px] bg-[#16181a] px-[13px] text-left transition-colors hover:bg-[#1f2022]"
            >
              {/* 卡左是 32×32 **图片缩略**(scene-ref-ai),不是图标芯片。 */}
              {SCENE_REF_ART.ai ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={SCENE_REF_ART.ai}
                  alt=""
                  width={32}
                  height={32}
                  className="size-8 shrink-0 rounded-[8px] object-cover"
                  draggable={false}
                />
              ) : (
                <span
                  aria-hidden
                  className="size-8 shrink-0 rounded-[8px] bg-[#ddeaf8]/[0.08]"
                />
              )}
              <span className="truncate text-[13px] leading-5 font-medium text-[#edeef0]">
                {formCopy('Create with AI')}
              </span>
            </button>
            <div
              role="button"
              tabIndex={0}
              aria-label={formCopy('Upload Image')}
              onClick={(event) => {
                event.stopPropagation();
                fileRef.current?.click();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  fileRef.current?.click();
                }
              }}
              className="flex min-h-0 flex-1 basis-0 cursor-pointer items-center gap-3 overflow-clip rounded-[8px] bg-[#16181a] px-[13px] text-left transition-colors hover:bg-[#1f2022]"
            >
              {SCENE_REF_ART.upload ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={SCENE_REF_ART.upload}
                  alt=""
                  width={32}
                  height={32}
                  className="size-8 shrink-0 rounded-[8px] object-cover"
                  draggable={false}
                />
              ) : (
                <span
                  aria-hidden
                  className="size-8 shrink-0 rounded-[8px] bg-[#ddeaf8]/[0.08]"
                />
              )}
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[13px] leading-5 font-medium text-[#edeef0]">
                  {formCopy('Upload Image')}
                </span>
                <span className="truncate text-[12px] leading-4 text-[#43484e]">
                  {formCopy('Drop here or from ')}
                  <HistoryLink onClick={onPickHistory} />
                </span>
              </span>
            </div>
          </div>
        </div>
      )}
    </Block>
  );
}

/* ------------------------------------------------------------------ *
 * sampleStrip
 * ------------------------------------------------------------------ */

/**
 * 社区样本条(`sampleStrip`,Lip-Sync 的 `Sample characters`)。
 *
 * `p-2 pt-3 mt-2` 的 #101112 底卡,内层 `grid-cols-6 gap-1.5`,格子随面板
 * 宽度等分、`aspect-square` + 2px 描边),不是 72px 定宽的横滚带 ——
 * 480 宽面板下横滚带只露得出 5 张半还得拖。视频角标在**左下**、胶囊形
 * + backdrop-blur。
 *
 * 为纯色块 —— 形态在、内容不冒充。
 */
export function SampleStrip({
  title,
  count,
  videoFrom,
  thumbs,
  duration = '0:10',
  value,
  onSelect,
}: {
  title: string;
  count: number;
  /** 从第几张(0 基)起带视频角标;不给则整排都是静图。 */
  videoFrom?: number;
  /** 样本缩略图 URL,按序对位;缺位的位置退化为纯色块。 */
  thumbs?: (string | null)[];
  duration?: string;
  /** 当前选中的样本序号。 */
  value?: number | null;
  onSelect: (index: number) => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="mt-2 flex flex-col gap-2 rounded-[12px] bg-[#101112] p-2 pt-3">
      <p className="px-[6px] text-[12px] leading-4 text-[#696e77]">
        {formCopy(title)}
      </p>
      <div className="grid grid-cols-6 gap-1.5">
        {Array.from({ length: count }, (_, index) => {
          const thumb = thumbs?.[index] ?? null;
          const isVideo = typeof videoFrom === 'number' && index >= videoFrom;
          const selected = value === index;
          return (
            <button
              key={index}
              type="button"
              aria-label={formCopy(`Community character ${index + 1}`)}
              aria-pressed={selected}
              onClick={() => onSelect(index)}
              className={`relative aspect-square cursor-pointer overflow-hidden rounded-[10px] border-2 bg-[#ddeaf8]/[0.08] transition-colors ${
                selected
                  ? 'border-[#fb23c2]!'
                  : 'border-[#d6e1ff]/[0.02]! hover:border-white/30!'
              }`}
            >
              {thumb ? (
                <Image
                  src={thumb}
                  alt=""
                  fill
                  unoptimized
                  sizes="80px"
                  className="object-cover"
                />
              ) : (
                <span
                  aria-hidden
                  className="absolute inset-0 flex items-center justify-center text-[#d9edff]/[0.36]"
                >
                  <SampleArt />
                </span>
              )}
              {isVideo && (
                <span className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded-full bg-black/70 px-1 py-0.5 text-[10px] leading-4 font-medium text-white backdrop-blur-[6px]">
                  <OaTypeVideo size={10} />
                  {duration}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * selectCard
 * ------------------------------------------------------------------ */

/** `VideoCardIcon` → 具体图形。oa 里有的优先用 oa,其余取 lucide 最近形。 */
function CardIcon({ icon }: { icon: VideoCardIcon }) {
  switch (icon) {
    case 'layers':
      return <Layers size={20} />;
    case 'brush':
      return <Brush size={20} />;
    /*
     * "Cube"/"VideoPlay"/"MagicStar"` —— MagicStar 是「星 + 45° 魔杖手柄」、
     * VideoPlay 是「圆角片框 + 实心播放三角」,此前拿 lucide 的
     * Sparkles/CirclePlay 顶着,形不同源。原件 path 已取进 ./icons。
     */
    case 'magicStar':
      return <MagicStarIcon size={20} />;
    case 'videoPlay':
      return <VideoPlayIcon size={20} />;
    /*
     * OaVideo(资产库角标)、Setting 位拿 lucide Settings2 描边款顶着,
     * 并排就是「一边实心一边线框」。原件 path 已取进 ./icons。
     */
    case 'video':
      return <VideoCameraIcon size={16.667} />;
    case 'rgbMode':
      return <RgbModeIcon size={20} />;
    case 'setting':
      return <OutputSettingIcon size={16.667} />;
    case 'cube':
      return <CubeIcon size={20} />;
    case 'model':
      return <Sparkles size={20} />;
    /*
     * 不是 lucide 的 sliders-horizontal(四条线 + 竖刻度、描边)。缺省换成它 ——
     */
    case 'sliders':
    default:
      return <OutputSettingIcon size={20} />;
  }
}

/**
 * (Output / Resolution / Mode / Quality / Style / Strength / Frame Rate /
 * Sheet Quality / Character Orientation / Video Mode / Background / Lighting)。
 *
 * 的是左面板右缘外的浮层,那一层要拿触发卡的位置定位,不该藏在这里。
 */
export function SelectCard({
  title,
  value,
  icon = 'sliders',
  swatch = false,
  swatchSrc,
  half = false,
  raised = false,
  disabled = false,
  expanded = false,
  openable = true,
  onOpen,
}: {
  title: string;
  value: string;
  icon?: VideoCardIcon;
  /** 缩略位:`true` = 值左侧插一个;`'lead'` = 缩略图占图标位(见 types.ts)。 */
  swatch?: boolean | 'lead';
  /** 缩略图 URL;缺位时退化为纯色块(媒体占位纪律)。 */
  swatchSrc?: string | null;
  /** 与相邻 selectCard / switchRow 同行各占一半。 */
  half?: boolean;
  /**
   * 抬高胶囊皮(section 区块内的行卡):底从卡色换 raised-2(#d6e1ff 4%),
   */
  raised?: boolean;
  disabled?: boolean;
  /** 面板正开着(给箭头一个状态反馈)。 */
  expanded?: boolean;
  /**
   * `false` = 纯展示卡(2026-09-01 批④):没有浮层/画廊的卡此前照样渲染成
   * button(cursor-pointer + hover 底 + 尾部箭头 + aria-expanded),点下去
   * 什么都不出 —— Upscale 的 Frame Rate 就是这么被勘察记成 blocker 的。
   * 常态观感,整排半透明比一行静态卡错得更远)。
   */
  openable?: boolean;
  onOpen: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const inner = (
    <>
      {icon === 'none' && swatch !== 'lead' ? null : swatch === 'lead' ? (
        swatchSrc ? (
          /*
           * 48×48(2026-09-01 批④):ICON_BOX 2026-08-31 从 40 提到 48 时
           * 漏了这一支,Background/Lighting 卡因此比同页 Resolution 卡矮
           * 同为 48)。
           */
          <Image
            src={swatchSrc}
            alt=""
            width={48}
            height={48}
            unoptimized
            className="size-12 shrink-0 rounded-[12px] object-cover"
          />
        ) : (
          <span
            aria-hidden
            className="size-12 shrink-0 rounded-[12px] bg-[#ddeaf8]/[0.08]"
          />
        )
      ) : (
        <span className={ICON_BOX}>
          <CardIcon icon={icon} />
        </span>
      )}
      <span className="flex min-w-0 flex-col">
        <span className="text-[12px] leading-4 font-medium text-[#696e77]">
          {formCopy(title)}
        </span>
        <span className="flex min-w-0 items-center gap-2">
          {swatch === true &&
            (swatchSrc ? (
              <Image
                src={swatchSrc}
                alt=""
                width={32}
                height={32}
                unoptimized
                className="size-8 shrink-0 rounded-[8px] object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="size-8 shrink-0 rounded-[8px] bg-[#ddeaf8]/[0.08]"
              />
            ))}
          <span className="truncate text-[14px] leading-5 font-medium text-[#edeef0]">
            {value}
          </span>
        </span>
      </span>
      {/*
          (DOM class `w-[16.667px]`,此前记的 17px 是同一读数的取整)、
          `getComputedStyle(chevron).transform` = `none`)。#381 同一天给的
          `#9ba1a6` + `rotate-90` 与这次实读打架,以实读为准。`expanded` 仍要
          收 —— 卡的 aria-expanded 在用,只是不再画成图标的旋转。
        */}
      {openable && (
        <CardArrowIcon
          size={16.667}
          className="ml-auto shrink-0 text-[#696e77]"
        />
      )}
    </>
  );
  return (
    <div
      className={`${
        raised
          ? // 抬高胶囊:同 CARD_SHELL 的内距几何,底换 raised-2。
            'rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#d6e1ff]/[0.04] p-1'
          : CARD_SHELL
      } ${half ? 'min-w-0 flex-1 basis-0' : ''}`}
    >
      {openable ? (
        <button
          type="button"
          onClick={onOpen}
          disabled={disabled}
          aria-expanded={expanded}
          className={CARD_ROW}
        >
          {inner}
        </button>
      ) : (
        <div className="flex w-full items-center gap-3 rounded-[14px] pr-1.5 text-left">
          {inner}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * switchRow
 * ------------------------------------------------------------------ */

/**
 * 开关行(`switchRow`):左 40×40 图标 + 「标题 / On·Off」两行 + 右 Switch。
 *
 * 各半,两张卡必须严丝合缝地一样高。
 */
export function SwitchRow({
  label,
  value,
  icon = 'volume',
  half = false,
  disabled = false,
  valueLabel,
  onChange,
}: {
  label: string;
  value: boolean;
  icon?: 'volume' | 'audio' | 'trim' | 'sparkle' | 'lips';
  half?: boolean;
  disabled?: boolean;
  /** 值行文案覆盖(缺省 On/Off)—— 见 types.ts switchRow.valueLabel 注。 */
  valueLabel?: string;
  onChange: (value: boolean) => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className={`${CARD_SHELL} ${half ? 'min-w-0 flex-1 basis-0' : ''}`}>
      <label
        className={`flex w-full items-center gap-3 rounded-[14px] pr-1.5 transition-colors ${
          disabled
            ? 'cursor-not-allowed opacity-50'
            : 'cursor-pointer hover:bg-white/[0.07]'
        }`}
      >
        <span className={ICON_BOX}>
          {icon === 'audio' ? (
            <AudioLevelsIcon size={20} />
          ) : icon === 'trim' ? (
            <Scissors size={20} />
          ) : icon === 'lips' ? (
            <LipsIcon size={20} />
          ) : icon === 'sparkle' ? (
            <Sparkles size={20} />
          ) : (
            /*
             * VolumeHigh、16.667px —— lucide 的 Volume2 是描边喇叭,
             * 并排即露。原件 path 见 ./icons。
             */
            <VolumeHighIcon size={16.667} />
          )}
        </span>
        {/*
          此前是单行「白标题 + 可选的灰状态字」,而且那个状态字只在 Add
          Audio、Motion Sync / Add Sound Effect 的 Keep Original Sound)
          张皮,同行各半时也才对得齐。
        */}
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[12px] leading-4 font-medium text-[#696e77]">
            {formCopy(label)}
          </span>
          <span className="truncate text-[14px] leading-5 font-medium text-[#edeef0]">
            {formCopy(valueLabel ?? (value ? 'On' : 'Off'))}
          </span>
        </span>
        <span className="ml-auto flex shrink-0 items-center">
          <Switch
            checked={value}
            disabled={disabled}
            onChange={onChange}
            label={formCopy(label)}
          />
        </span>
      </label>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 空态插画
 *
 * (仓库规矩:代码原创、媒体占位)。
 * ------------------------------------------------------------------ */

/** pickerUpload 的空态插画:人像 / 视频 / 图片 / 音波 四款。 */
function PickerArt({
  kind,
}: {
  kind: 'character' | 'video' | 'image' | 'audio';
}) {
  if (kind === 'audio') {
    // 音波:一排高低不等的圆头竖条,中段最高(「说话」的节奏)。
    const bars = [8, 16, 26, 34, 26, 40, 30, 20, 34, 24, 14, 8];
    return (
      <svg
        width="72"
        height="44"
        viewBox="0 0 72 44"
        fill="none"
        aria-hidden
        className="shrink-0"
      >
        {bars.map((h, index) => (
          <rect
            key={index}
            x={index * 6 + 1}
            y={22 - h / 2}
            width="3"
            height={h}
            rx="1.5"
            fill="#5a6068"
          />
        ))}
      </svg>
    );
  }
  if (kind === 'video') {
    // 一格胶片:方框 + 居中播放三角 + 两侧齿孔。
    return (
      <svg
        width="48"
        height="44"
        viewBox="0 0 48 44"
        fill="none"
        aria-hidden
        className="shrink-0"
      >
        <rect x="4" y="6" width="40" height="32" rx="6" fill="#2c3035" />
        <rect
          x="4"
          y="6"
          width="40"
          height="32"
          rx="6"
          stroke="#5a6068"
          strokeWidth="1.5"
        />
        <path d="M20 15.5 30 22l-10 6.5z" fill="#d3dbe4" />
        <g fill="#5a6068">
          <rect x="7" y="10" width="3" height="3" rx="1" />
          <rect x="7" y="30" width="3" height="3" rx="1" />
          <rect x="38" y="10" width="3" height="3" rx="1" />
          <rect x="38" y="30" width="3" height="3" rx="1" />
        </g>
      </svg>
    );
  }
  if (kind === 'character') {
    // 半身像:圆头 + 肩线,外面套一枚软圆底。
    return (
      <svg
        width="44"
        height="44"
        viewBox="0 0 44 44"
        fill="none"
        aria-hidden
        className="shrink-0"
      >
        <circle cx="22" cy="22" r="21" fill="#43484e" fillOpacity=".18" />
        <circle cx="22" cy="17" r="7" fill="#c9d2dc" />
        <path d="M9 38a13 13 0 0 1 26 0z" fill="#8d98a6" />
      </svg>
    );
  }
  // image:一张照片(天空 + 太阳 + 山脊),与图像域 landscape 同族。
  return (
    <svg
      width="44"
      height="44"
      viewBox="0 0 88 88"
      fill="none"
      aria-hidden
      className="shrink-0"
    >
      <rect width="88" height="88" rx="12" fill="#20262c" />
      <path
        d="M0 12a12 12 0 0 1 12-12h64a12 12 0 0 1 12 12v40H0z"
        fill="#3d5a75"
      />
      <circle cx="64" cy="19" r="7" fill="#e4cf9e" opacity=".85" />
      <path d="M0 52l24-22 19 17 13-11 32 25v15H0z" fill="#4a6355" />
      <path
        d="M0 63l26-15 21 12 18-9 23 12v13a12 12 0 0 1-12 12H12A12 12 0 0 1 0 76z"
        fill="#2c4a39"
      />
    </svg>
  );
}

/**
 * refPair 的空态插画(2026-08-31 换成真图)。
 *
 * 不是矢量图形 —— 我们此前画的抽象色块在同一位置上一眼就是另一件东西。
 */
const REF_PAIR_ART: Record<'characters' | 'environment', string> = {
  characters: 'suite/presets/smart-shot/v1/characters.png',
  environment: 'suite/presets/smart-shot/v1/environment.png',
};

function RefPairArt({ kind }: { kind: string }) {
  const variant = kind.toLowerCase().includes('environment')
    ? 'environment'
    : 'characters';
  const src = assetUrl(REF_PAIR_ART[variant]);
  // 媒体域没配时不画空 img —— 与全站占位纪律一致:宁可少一张图。
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      draggable={false}
      className="pointer-events-none max-h-[72px] w-auto shrink-0 object-contain select-none"
    />
  );
}

/** sampleStrip 缩略图缺位时的占位图形(中性人像剪影,不冒充真实素材)。 */
function SampleArt() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden>
      <circle cx="16" cy="12" r="5" fill="currentColor" />
      <path d="M6 28a10 10 0 0 1 20 0z" fill="currentColor" />
    </svg>
  );
}

/* ------------------------------------------------------------------ *
 *
 * 底对齐;内容由「分段钮组 / 滑杆 / (我们补的)静态说明位」三种节拼成。
 *
 * ## 为什么必须 `position: fixed`
 *
 * 触发卡活在左面板的滚动列里(overflow-y-auto),absolute 浮层伸出右缘会被
 * 连 X 轴一起裁掉 —— 「浮层被祖先裁掉且不报错」这个坑已经栽过三次
 * (asset-anchored-popover.tsx 头注同一条)。fixed 不受祖先 overflow 影响;
 * 这条祖先链上没有 transform/filter(资产库同一条链已验证过)。
 *
 * ## 这里只管长相,不管语义
 *
 * 节的取值解析(模型档位 → 选项)在渲染器(workbench)里完成,传进来的
 * 已经是铺平的 ResolvedPanelSection;本组件纯受控。
 * ------------------------------------------------------------------ */

/** 铺平后的一节(模型驱动节已由渲染器解析成具体选项/值域)。 */
export type ResolvedPanelSection = {
  /** 写状态用的键(参数键;static 节给空串)。 */
  key: string;
  title: string;
} & (
  | {
      kind: 'segmented';
      options: {
        label: string;
        value: string | number | boolean;
        description?: string;
        /** 卡面短名(缺省 = label;LTX Replace Mode 的 `Audio only` 等)。 */
        faceLabel?: string;
      }[];
      cols?: number;
      ratioIcons?: boolean;
      value: string | number | boolean;
    }
  | {
      kind: 'slider';
      min: number;
      max: number;
      step: number;
      unit: string;
      value: number;
      /** 只允许这些值(veo 只有 4/6/8);拖动时吸附到最近合法档。 */
      allowed?: number[];
      /**
       * 滑杆下那行说明(Smart Shot 的「Pro allows up to 30s.」)。
       * `action` 给了就在右端摆一颗品牌色文字钮(「Switch to Pro」)。
       * 文案由渲染器按**真模型的最大时长**拼,这里只负责显示。
       */
      note?: { text: string; action?: { label: string; onClick: () => void } };
    }
  | { kind: 'static'; value: string }
);

/** `16:9` → 示意框宽高(短边压到 12,长边等比,上限 22)。 */
function ratioBox(ratio: string): { w: number; h: number } {
  const [w, h] = ratio.split(':').map(Number);
  if (!w || !h) return { w: 16, h: 16 };
  return w >= h
    ? { w: Math.min(22, Math.round((w / h) * 12)), h: 12 }
    : { w: 12, h: Math.min(22, Math.round((h / w) * 12)) };
}

/*
 * 浮层外壳两套。缺省 = 通用壳(Output 等多节浮层);
 * gap 4,标题行 p-8 字 13/20 medium —— 单节无描述 100 高、带描述 120 高。
 * 类名字面写(Tailwind 只认源码里的完整类名)。
 */
const PANEL_SHELL_DEFAULT =
  'fixed z-50 flex flex-col gap-4 rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#1a1a1a] p-5 shadow-[0_9px_32px_0_rgba(0,0,0,0.45)]';
const PANEL_SHELL_RADIO =
  'fixed z-50 flex flex-col gap-1 rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#1a1a1a] p-2 shadow-[0_9px_32px_0_rgba(0,0,0,0.45)]';

export function CardSettingsPanel({
  anchor,
  title,
  subtitle,
  sections,
  width = 540,
  variant,
  onChange,
  onClose,
}: {
  /** 触发卡的外框(定位锚)。 */
  anchor: HTMLElement | null;
  title: string;
  subtitle?: string;
  sections: ResolvedPanelSection[];
  width?: number;
  /** 外壳变体(见 types.ts VideoCardPanel.variant);缺省 = 通用壳。 */
  variant?: 'radio';
  onChange: (key: string, value: string | number | boolean) => void;
  onClose: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const radio = variant === 'radio';
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [placement, setPlacement] = useState<{
    left: number;
    top: number;
  } | null>(null);

  /*
   * 这里铺的是一整屏透明 <button> 当背板 —— Esc 关不掉;用户选完档位直接去点
   * Generate,第一下被背板吃掉(浮层关了、单没发),看起来就是「按钮没反应」。
   * document 级 pointerdown / keydown 监听(与 PromptExamples 那只浮层同一套):
   * 点在浮层里不关;点在触发卡上不在这里关(卡自己的 onOpen 会切换,否则一开一关
   * 闪一下);其余地方关,事件继续冒泡到目标。
   */
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (anchor?.contains(target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [anchor, onClose]);

  // 首帧量高定位:右缘外 8px、与触发卡底对齐;放不下再往视口里夹。
  // 不跟随 —— 点外即关,重开重新定位。)
  const measure = (node: HTMLDivElement | null) => {
    panelRef.current = node;
    if (!node || !anchor) return;
    const anchorRect = anchor.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    let left = anchorRect.right + 8;
    if (left + rect.width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - rect.width - 8);
    }
    let top = anchorRect.bottom - rect.height;
    top = Math.min(Math.max(top, 8), window.innerHeight - rect.height - 8);
    setPlacement((prev) =>
      prev && prev.left === left && prev.top === top ? prev : { left, top }
    );
  };

  return (
    <>
      <div
        ref={measure}
        role="group"
        aria-label={formCopy(title)}
        style={{
          left: placement?.left ?? 0,
          top: placement?.top ?? 0,
          visibility: placement ? 'visible' : 'hidden',
          // 宽度逐浮层不同(320 / 540),走 style 而不是工具类:任意 px 值
          // 在 Tailwind 里要么写死枚举、要么生成不出来。
          width: `min(${width}px, calc(100vw - 16px))`,
        }}
        data-panel-variant={variant}
        className={radio ? PANEL_SHELL_RADIO : PANEL_SHELL_DEFAULT}
      >
        {radio ? (
          <div className="flex flex-col gap-1 p-2">
            <h3 className="text-[13px] leading-5 font-medium text-[#edeef0]">
              {formCopy(title)}
            </h3>
            {subtitle && (
              <p className="text-[12px] leading-4 text-[#696e77]">
                {formCopy(subtitle)}
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <h3 className="text-[14px] leading-5 font-semibold text-[#edeef0]">
              {formCopy(title)}
            </h3>
            {subtitle && (
              <p className="text-[12px] leading-4 text-[#696e77]">
                {formCopy(subtitle)}
              </p>
            )}
          </div>
        )}
        {sections.map((section) => (
          <PanelSection
            key={`${section.key}:${section.title}`}
            section={section}
            variant={variant}
            onChange={(value) => onChange(section.key, value)}
          />
        ))}
      </div>
    </>
  );
}

function PanelSection({
  section,
  variant,
  onChange,
}: {
  section: ResolvedPanelSection;
  /** 外壳变体(见 CardSettingsPanel);只影响分段钮组的皮。 */
  variant?: 'radio';
  onChange: (value: string | number | boolean) => void;
}) {
  const formCopy = useSharedFormCopy();
  // 单节浮层的节标题给空串:浮层标题已经说了这件事,不重复一遍。
  const heading = section.title ? (
    <p className="text-[12px] leading-4 font-medium text-[#9ba1a6]">
      {formCopy(section.title)}
    </p>
  ) : null;

  if (section.kind === 'static') {
    return (
      <div className="flex flex-col gap-2">
        {heading}
        {/* 静态说明位:端点不吃该参数,写真话(如 `Auto` = 跟随源片)。 */}
        <div className="flex h-10 items-center rounded-[10px] bg-[#101112] px-3 text-[13px] font-medium text-[#696e77]">
          {formCopy(section.value)}
        </div>
      </div>
    );
  }

  if (section.kind === 'slider') {
    const { min, max, step, unit, value, allowed, note } = section;
    const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    return (
      <div className="flex flex-col gap-2">
        {heading}
        <div className="relative h-9 overflow-hidden rounded-[10px] bg-[#101112]">
          <div
            aria-hidden
            className="absolute inset-y-0 left-0 bg-[#2c3035]"
            style={{ width: `${pct}%` }}
          />
          <div
            aria-hidden
            className="absolute top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-full bg-white"
            style={{ left: `calc(${pct}% - 1px)` }}
          />
          <span className="absolute inset-y-0 left-3 flex items-center text-[13px] font-semibold text-[#edeef0]">
            {value}
            {unit}
          </span>
          <input
            type="range"
            aria-label={formCopy(section.title)}
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(event) => {
              const raw = Number(event.target.value);
              // 端点是离散枚举时吸附到最近合法档(veo 只有 4/6/8)。
              const next = allowed?.length
                ? allowed.reduce((best, item) =>
                    Math.abs(item - raw) < Math.abs(best - raw) ? item : best
                  )
                : raw;
              onChange(next);
            }}
            className="absolute inset-0 w-full cursor-pointer opacity-0"
          />
        </div>
        {/* 上限说明行(Smart Shot 的「Pro allows up to 30s.」)。低档时右端*/}
        {note && (
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-[12px] leading-4 text-[#696e77]">
              {formCopy(note.text)}
            </span>
            {note.action && (
              <button
                type="button"
                onClick={note.action.onClick}
                className="shrink-0 cursor-pointer rounded-[8px] px-2 py-1 text-[12px] leading-4 font-medium text-[#fb23c2] transition-colors hover:bg-white/[0.05]"
              >
                {formCopy(note.action.label)}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  const cols = section.cols ?? section.options.length;
  /*
   * `radio` 壳(LQW-71):选项组 r12 + 1px 描边、无内距、选项间 gap 2;选项
   */
  const radio = variant === 'radio';
  return (
    <div className="flex flex-col gap-2">
      {heading}
      <div
        role="radiogroup"
        aria-label={formCopy(section.title || 'Options')}
        className={
          radio
            ? 'grid gap-0.5 rounded-[12px] border border-[#d6e1ff]/[0.04] bg-[#101112]'
            : 'grid gap-1 rounded-[12px] bg-[#101112] p-1'
        }
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {section.options.map((option) => {
          const selected = option.value === section.value;
          const box = section.ratioIcons
            ? ratioBox(String(option.label))
            : null;
          return (
            <button
              key={String(option.value)}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(option.value)}
              className={`${
                radio
                  ? 'flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[12px] px-2 py-2.5 transition-colors'
                  : 'flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[10px] px-2 py-2.5 transition-colors'
              } ${
                selected
                  ? 'bg-[#2c3035] text-[#edeef0]'
                  : 'text-[#9ba1a6] hover:bg-white/[0.05] hover:text-[#edeef0]'
              }`}
            >
              {box && (
                <span
                  aria-hidden
                  className={`rounded-[3px] border-[1.5px] ${
                    selected ? 'border-[#edeef0]' : 'border-[#696e77]'
                  }`}
                  style={{ width: box.w, height: box.h }}
                />
              )}
              <span className="text-[13px] leading-5 font-medium">
                {formCopy(option.label)}
              </span>
              {option.description && (
                <span
                  className={
                    radio
                      ? 'text-[12px] leading-4 font-medium text-[#696e77]'
                      : 'text-[11px] leading-4 text-[#696e77]'
                  }
                >
                  {formCopy(option.description)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 预设画廊大模态(2026-08-18)
 *
 * 大模态:标题 + tabs(Presets/Creations/Uploads/Favorites)+ 网格
 * (Upload 磁贴 + 预设图卡)。先做 Presets 网格 + Upload 磁贴,其余 tab
 * 后补 —— tab 条摆出来但只有 Presets 可点,不画四个点了没内容的假 tab。
 *
 * 与 CardSettingsPanel 一样纯受控:选中态/回调全由渲染器给。
 * ------------------------------------------------------------------ */

const GALLERY_PLACEHOLDER = 'linear-gradient(160deg,#1a1a2a,#2a2a3a,#3a3a4a)';

const GALLERY_SOURCE_TABS = [
  'Presets',
  'Creations',
  'Uploads',
  'Favorites',
] as const;
type GallerySourceTab = (typeof GALLERY_SOURCE_TABS)[number];

/**
 * Creations / Uploads / Favorites 三个来源 tab 的资产网格。
 *
 * 独立成组件是为了**按需挂载**:useAssetLibrary 挂载即拉数,收在 tab 切换
 * 后面才不会一打开画廊就发三条列表请求。取数参数与 ImageHistoryDialog
 * 同一套(kind=image 下推服务端;Favorites=favorite:true;Uploads=
 * scope:'upload')。
 */
function GallerySourceGrid({
  tab,
  onPick,
}: {
  tab: Exclude<GallerySourceTab, 'Presets'>;
  onPick: (url: string) => void;
}) {
  const formCopy = useSharedFormCopy();
  const library = useAssetLibrary({
    limit: 60,
    kind: 'image',
    ...(tab === 'Favorites' ? { favorite: true } : {}),
    ...(tab === 'Uploads' ? { scope: 'upload' as const } : {}),
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const empty: Record<typeof tab, string> = {
    Creations: 'No creations yet. Generate an image and it will show up here.',
    Uploads: 'No uploads yet. Images you upload will show up here.',
    Favorites:
      'No favorite images yet. Star some images to add them to favorites.',
  };
  return (
    <div
      ref={scrollRef}
      onScroll={() => {
        const node = scrollRef.current;
        if (!node) return;
        const remaining =
          node.scrollHeight - node.scrollTop - node.clientHeight;
        if (remaining < 280 && library.canLoadMore) void library.loadMore();
      }}
      className="min-h-0 flex-1 overflow-y-auto px-5 pb-5"
    >
      {library.unauthenticated ? (
        <p className="py-10 text-center text-[13px] text-[#9ba1a6]">
          {formCopy('Sign in to use your ')}
          {tab.toLowerCase()}.
        </p>
      ) : library.skeleton ? (
        <div className="grid grid-cols-4 gap-2">
          {Array.from({ length: 8 }, (_, i) => (
            <span
              key={i}
              className="aspect-[16/10] animate-pulse rounded-xl bg-white/5"
            />
          ))}
        </div>
      ) : library.items.length === 0 ? (
        <p className="py-10 text-center text-[13px] text-[#9ba1a6]">
          {empty[tab]}
        </p>
      ) : (
        <div className="grid grid-cols-4 gap-2">
          {library.items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onPick(item.url)}
              className="group relative aspect-[16/10] cursor-pointer overflow-hidden rounded-xl border-2 border-transparent p-0 transition-colors hover:border-[#fb23c2]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.thumbUrl ?? item.url}
                alt=""
                className="h-full w-full rounded-[10px] object-cover"
                loading="lazy"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 预设画廊(Background / Lighting / Style)。
 *
 * (r20、阴影 0/8/64、头 56 高),不再是压黑整页的居中大模态 —— 遮罩只盖
 * 面板右侧,表单列全程可见。内容:来源 tab(sources)+ 分类胶囊(分组
 * 画廊一次只渲染当前类)+ 固定四列 16/10 网格(首格 Upload 磁贴)。
 * 浮层用 fixed 定位 —— 左栏是 overflow-y-auto,行内 absolute 必被裁
 * (本工程栽过三次的那口井)。
 */
export function GalleryPickerModal({
  title,
  groups,
  upload = false,
  sources = false,
  anchor,
  selectedId,
  resolveImage,
  onSelect,
  onUpload,
  onClose,
}: {
  title: string;
  groups: { label?: string; items: VideoCardGalleryItem[] }[];
  upload?: boolean;
  /** 摆 Presets|Creations|Uploads|Favorites 来源 tab(见 types.ts)。 */
  sources?: boolean;
  /** 左面板列根节点 —— 侧板贴它的右缘定位;缺位回落居中。 */
  anchor?: HTMLElement | null;
  selectedId: string | null;
  /** imageKey → 可访问 URL(媒体域拼接在渲染器侧,这里不 import env)。 */
  resolveImage: (imageKey: string) => string | null;
  onSelect: (item: VideoCardGalleryItem & { imageUrl?: string }) => void;
  onUpload?: () => void;
  onClose: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const [tab, setTab] = useState<GallerySourceTab>('Presets');
  /** 分组画廊(Lighting/Mood/Atmosphere)当前显示哪一组。 */
  const [groupAt, setGroupAt] = useState(0);
  const grouped = groups.length > 1;
  const activeGroups = grouped ? [groups[groupAt] ?? groups[0]] : groups;

  const pill = (active: boolean) =>
    `flex h-8 cursor-pointer items-center rounded-full px-3 text-[13px] leading-5 font-medium transition-colors ${
      active
        ? 'bg-white/10 text-white'
        : 'text-[#9ba1a6] hover:bg-white/5 hover:text-white'
    }`;

  return (
    <SidePanelShell title={formCopy(title)} anchor={anchor} onClose={onClose}>
      {sources && (
        <div className="px-5 pb-2">
          <div
            role="tablist"
            aria-label={formCopy('Reference source')}
            className="inline-flex items-center gap-0.5 rounded-full border border-white/10 p-0.5"
          >
            {GALLERY_SOURCE_TABS.map((entry) => (
              <button
                key={entry}
                type="button"
                role="tab"
                aria-selected={tab === entry}
                onClick={() => setTab(entry)}
                className={pill(tab === entry)}
              >
                {entry}
              </button>
            ))}
          </div>
        </div>
      )}
      {tab === 'Presets' ? (
        <>
          {grouped && (
            /* 分类胶囊(Lighting|Mood|Atmosphere):一次只渲染当前类。 */
            <div className="flex items-center gap-1 px-5 pb-2">
              {groups.map((group, at) => (
                <button
                  key={group.label ?? at}
                  type="button"
                  aria-pressed={groupAt === at}
                  onClick={() => setGroupAt(at)}
                  className={pill(groupAt === at)}
                >
                  {group.label ?? `Group ${at + 1}`}
                </button>
              ))}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
            {activeGroups.map((group, groupIndex) => (
              <div key={group.label ?? groupIndex}>
                <div className="grid grid-cols-4 gap-2">
                  {groupIndex === 0 && upload && (
                    /*
                     * Upload 磁贴(网格首格,与图块同为 16/10):实心软底 +
                     * 内阴影玻璃圆钮(UploadArrow)+ `Upload` 居中字。
                     */
                    <button
                      type="button"
                      onClick={onUpload}
                      className="flex aspect-[16/10] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl bg-[#ddeaf8]/[0.06] text-[#b0b4ba] transition-colors hover:bg-[#ddeaf8]/[0.1] hover:text-white"
                    >
                      <span
                        aria-hidden
                        className="flex size-8 items-center justify-center rounded-full border border-[#d3edf8]/[0.11] bg-[#1b1d1f] text-white shadow-[inset_0_-2.2px_8.9px_0_rgba(217,237,255,0.25),inset_0_2.2px_6.7px_0_rgba(217,237,255,0.25)]"
                      >
                        <UploadArrowIcon className="size-4" />
                      </span>
                      <span className="text-[12px] leading-4 font-medium">
                        {formCopy('Upload')}
                      </span>
                    </button>
                  )}
                  {group.items.map((item) => {
                    const src = item.imageKey
                      ? resolveImage(item.imageKey)
                      : null;
                    const selected = item.id === selectedId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelect(item)}
                        className="group flex cursor-pointer flex-col gap-1 text-left"
                      >
                        <span
                          className={`relative block aspect-[16/10] w-full overflow-hidden rounded-xl border-2 p-0 transition-colors ${
                            selected
                              ? 'border-[#fb23c2]'
                              : 'border-transparent group-hover:border-[#fb23c2]'
                          }`}
                          style={
                            src
                              ? undefined
                              : { background: GALLERY_PLACEHOLDER }
                          }
                        >
                          {src && (
                            <Image
                              src={src}
                              alt=""
                              fill
                              unoptimized
                              sizes="140px"
                              className="rounded-[10px] object-cover"
                            />
                          )}
                        </span>
                        <span className="w-full truncate text-center text-[12px] leading-4 text-[#b0b4ba] group-hover:text-white">
                          {formCopy(item.label)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <GallerySourceGrid
          tab={tab}
          onPick={(url) =>
            /*
             * 历史/收藏图选中 = 自定义参考:与 Upload 磁贴同一落点
             * (imageUrl + `Custom reference` 卡面值)。prompt 留空 ——
             * workbench 只在 item.prompt 非空时才动输入框。
             */
            onSelect({
              id: `asset-${url}`,
              label: 'Custom reference',
              prompt: '',
              imageUrl: url,
            })
          }
        />
      )}
    </SidePanelShell>
  );
}

/* ------------------------------------------------------------------ *
 * 左栏侧板外壳(画廊侧板与语言侧板共用;LQW-110 从 GalleryPickerModal 抽出)
 * ------------------------------------------------------------------ */

/**
 * 贴左栏右缘滑出的整高侧板:fixed 定位,left = 锚右缘 + 8,上下各留 2rem
 * 320)回落居中 —— 侧板形态在小屏本来就不成立。头 56 高:标题 16/600 左、32 的
 * Close 右;Esc 同关。宽 = min(maxWidth, 可用宽度)。
 */
export function SidePanelShell({
  title,
  ariaLabel,
  anchor,
  maxWidth = 560,
  onClose,
  children,
}: {
  title: React.ReactNode;
  /** 对话框的无障碍名;缺省取 title(字符串时)。 */
  ariaLabel?: string;
  /** 左面板列根节点 —— 侧板贴它的右缘定位;缺位回落居中。 */
  anchor?: HTMLElement | null;
  /** 侧板最大宽(画廊 560、语言 360)。 */
  maxWidth?: number;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rect = anchor?.getBoundingClientRect() ?? null;
  const fitsRight = rect !== null && window.innerWidth - rect.right >= 320 + 16;
  const panelStyle: React.CSSProperties = fitsRight
    ? {
        left: rect.right + 8,
        top: '2rem',
        height: 'calc(100vh - 4rem)',
        width: Math.min(maxWidth, window.innerWidth - rect.right - 24),
      }
    : {
        left: '50%',
        top: '2rem',
        height: 'calc(100vh - 4rem)',
        width: `min(${maxWidth}px, 94vw)`,
        transform: 'translateX(-50%)',
      };

  return (
    <div className="fixed inset-0 z-50">
      <div
        aria-hidden
        onClick={onClose}
        className="absolute inset-y-0 right-0 bg-black/60"
        style={{ left: rect && fitsRight ? rect.right : 0 }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={formCopy(
          ariaLabel ?? (typeof title === 'string' ? title : undefined)
        )}
        style={panelStyle}
        className="absolute flex flex-col rounded-[20px] border border-white/10 bg-[#161718] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]"
      >
        {/* 头 56 高:标题 16/600 左、32 的 Close 右。 */}
        <div className="flex h-14 shrink-0 items-center justify-between pr-3 pl-5">
          <h2 className="text-[16px] leading-6 font-semibold text-white">
            {formCopy(title)}
          </h2>
          <button
            type="button"
            aria-label={formCopy('Close')}
            onClick={onClose}
            className="flex size-8 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 多选语言(LQW-110,Dub Video 的 Target language)
 * ------------------------------------------------------------------ */

export function orderLanguagePicks(
  options: readonly { value: string }[],
  picked: readonly string[]
): string[] {
  const set = new Set(picked);
  return options
    .map((option) => option.value)
    .filter((value) => set.has(value));
}

/** 侧板首行:已全选 → 清空;否则全选。 */
export function toggleAllLanguages(
  options: readonly { value: string }[],
  picked: readonly string[]
): string[] {
  const all =
    options.length > 0 &&
    orderLanguagePicks(options, picked).length === options.length;
  return all ? [] : options.map((option) => option.value);
}

/** 区块头文字 `Target language (n/M)`。 */
export function languagePickerHeading(
  title: string,
  picked: number,
  total: number
): string {
  return `${title} (${picked}/${total})`;
}

/**
 * 左栏那一节:区块头 `title (n/M)` + 右上 32 的箭头幽灵钮;空态整行
 * `＋ Choose language` 钮(r16、描边、上下 12),有选中时换成芯片墙
 * (外框 r16 描边 p4、flex-wrap gap4;芯片 r12、px12 py8、13 字、16 旗、24 删除钮)。
 */
export function LanguagePickerField({
  title,
  options,
  value,
  chooseLabel,
  openLabel,
  onOpen,
  onChange,
}: {
  title: string;
  options: readonly { value: string; label: string }[];
  value: readonly string[];
  chooseLabel: string;
  openLabel: string;
  onOpen: () => void;
  onChange: (next: string[]) => void;
}) {
  const formCopy = useSharedFormCopy();
  const picked = orderLanguagePicks(options, value);
  return (
    <Block
      title={formCopy(
        languagePickerHeading(title, picked.length, options.length)
      )}
      action={
        <button
          type="button"
          aria-label={formCopy(openLabel)}
          onClick={onOpen}
          className="flex size-8 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
        >
          <CardArrowIcon size={17} />
        </button>
      }
    >
      {picked.length === 0 ? (
        <button
          type="button"
          onClick={onOpen}
          className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-[16px] border border-[#d3edf8]/[0.11] py-3 text-[13px] leading-5 font-semibold text-[#edeef0] transition-colors hover:bg-white/[0.05]"
        >
          <Plus size={16} aria-hidden />
          {chooseLabel}
        </button>
      ) : (
        <div className="flex flex-wrap gap-1 rounded-[16px] border border-[#d3edf8]/[0.11] p-1">
          {picked.map((code) => {
            const label =
              options.find((option) => option.value === code)?.label ?? code;
            return (
              <span
                key={code}
                data-language-chip={code}
                className="flex items-center gap-1.5 rounded-[12px] bg-[#ddeaf8]/[0.06] px-3 py-2 text-[13px] leading-5 font-semibold text-[#edeef0]"
              >
                <LanguageFlag code={code} size={16} radius={5} />
                <span>{formCopy(label)}</span>
                <button
                  type="button"
                  aria-label={formCopy(`Remove ${label}`)}
                  onClick={() =>
                    onChange(picked.filter((entry) => entry !== code))
                  }
                  className="-mr-1 flex size-6 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X size={14} aria-hidden />
                </button>
              </span>
            );
          })}
        </div>
      )}
    </Block>
  );
}

/**
 * 侧板里的一行:原生复选框(品红强调色)+ 可选图标 + 名字。整行可点;
 * 复选框自身的点击交给 onChange 同一条路(不走 label 的默认转发,免得双触发)。
 */
function LanguageRow({
  checked,
  onToggle,
  className,
  children,
  rowKey,
}: {
  checked: boolean;
  onToggle: () => void;
  className: string;
  children: React.ReactNode;
  rowKey?: string;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      data-language-row={rowKey}
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onToggle();
        }
      }}
      className={`flex cursor-pointer items-center gap-3 rounded-[12px] py-2 pr-3 pl-2 transition-colors hover:bg-white/[0.05] ${className}`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={() => undefined}
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none size-4 shrink-0 accent-[#fb23c2]"
      />
      {children}
    </div>
  );
}

/**
 * 语言侧板:贴左栏右缘(SidePanelShell,宽 min(360, 可用宽度));头部同一句
 * `title (n/M)`;首行 `All language`(复选框 + 14 粗体),其下 M 行(复选框 +
 * 20 图标 + 13 粗体名,r12、上下 8、右 12),底部灰字。
 */
export function LanguagePickerPanel({
  title,
  options,
  value,
  allLabel,
  footer,
  anchor,
  onChange,
  onClose,
}: {
  title: string;
  options: readonly { value: string; label: string }[];
  value: readonly string[];
  allLabel: string;
  footer?: string;
  anchor?: HTMLElement | null;
  onChange: (next: string[]) => void;
  onClose: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const picked = orderLanguagePicks(options, value);
  const set = new Set(picked);
  const all = options.length > 0 && picked.length === options.length;
  return (
    <SidePanelShell
      title={formCopy(
        languagePickerHeading(title, picked.length, options.length)
      )}
      ariaLabel={formCopy(title)}
      anchor={anchor}
      maxWidth={360}
      onClose={onClose}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-4">
        <LanguageRow
          checked={all}
          onToggle={() => onChange(toggleAllLanguages(options, picked))}
          className="text-[14px] leading-5 font-semibold text-white"
        >
          <span>{allLabel}</span>
        </LanguageRow>
        {options.map((option) => {
          const checked = set.has(option.value);
          return (
            <LanguageRow
              key={option.value}
              rowKey={option.value}
              checked={checked}
              onToggle={() =>
                onChange(
                  orderLanguagePicks(
                    options,
                    checked
                      ? picked.filter((entry) => entry !== option.value)
                      : [...picked, option.value]
                  )
                )
              }
              className="text-[13px] leading-5 font-semibold text-[#edeef0]"
            >
              <LanguageFlag code={option.value} size={20} radius={5} />
              <span className="truncate">{formCopy(option.label)}</span>
            </LanguageRow>
          );
        })}
        {footer && (
          <p className="px-2 pt-2 text-[12px] leading-4 text-[#696e77]">
            {footer}
          </p>
        )}
      </div>
    </SidePanelShell>
  );
}

/* ------------------------------------------------------------------ *
 * VFX 遮罩编辑器(2026-08-18)
 *
 * 第一期先做 Brush + Eraser(自动选区要接分割模型,另立一单)。
 *
 * ## 语义与导出
 *
 * 供给端(wan-vace inpainting)的惯例是 mask **白=重绘、黑=保留**,所以
 * 导出时反相:涂过的地方黑、其余白。涂层单独一张 canvas(首帧只是 <img>
 * 视觉底,不进导出画布)—— 因此不碰跨域像素,也就没有 canvas 污染问题。
 * ------------------------------------------------------------------ */

const MASK_BRUSH_SIZES = [12, 24, 40, 64] as const;

export function MaskEditorOverlay({
  frameUrl,
  onSave,
  onClose,
}: {
  /** 源视频首帧(CF 边缘取帧 URL)。 */
  frameUrl: string;
  /** 导出的 mask PNG(白=重绘、黑=保留)。 */
  onSave: (mask: Blob) => void;
  onClose: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const drawingRef = useRef(false);
  const panningRef = useRef<{ x: number; y: number } | null>(null);
  const spaceRef = useRef(false);
  /** 上一笔的画布坐标 —— pointermove 是离散采样,不连线会画成一串圆点。 */
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  /** 撤销/重做:整画布 ImageData 快照栈(720p 一张 ~3.7MB,封顶 20 张)。 */
  const undoRef = useRef<ImageData[]>([]);
  const redoRef = useRef<ImageData[]>([]);
  const [mode, setMode] = useState<'brush' | 'eraser'>('brush');
  const [brushSize, setBrushSize] = useState(24);
  const [eraserSize, setEraserSize] = useState(24);
  const [sizeMenu, setSizeMenu] = useState<'brush' | 'eraser' | null>(null);
  const [hasStrokes, setHasStrokes] = useState(false);
  const [historyLen, setHistoryLen] = useState(0);
  const [redoLen, setRedoLen] = useState(0);
  /** 两段式:edit(涂抹)→ preview(合成确认)→ Confirm 才导出。 */
  const [stage, setStage] = useState<'edit' | 'preview'>('edit');
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });

  /* 空格按住 = 拖移模式(全局监听:焦点可能落在任意按钮上)。 */
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        spaceRef.current = true;
        event.preventDefault();
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === 'Space') spaceRef.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  /*
   * passive** 监听:React 把 wheel 在根上注册成 passive,onWheel 里的
   * preventDefault 不生效,Ctrl+滚轮会触发浏览器整页缩放而不是画布缩放。
   */
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.metaKey && !event.ctrlKey) return;
      event.preventDefault();
      setView((prev) => ({
        ...prev,
        scale: Math.min(
          4,
          Math.max(0.5, prev.scale * (event.deltaY < 0 ? 1.1 : 0.9))
        ),
      }));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  const pushUndo = () => {
    const ctx = canvasRef.current?.getContext('2d');
    const canvas = canvasRef.current;
    if (!ctx || !canvas) return;
    undoRef.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (undoRef.current.length > 20) undoRef.current.shift();
    redoRef.current = [];
    setHistoryLen(undoRef.current.length);
    setRedoLen(0);
  };

  const restore = (from: ImageData[], to: ImageData[]) => {
    const ctx = canvasRef.current?.getContext('2d');
    const canvas = canvasRef.current;
    if (!ctx || !canvas) return;
    const snap = from.pop();
    if (!snap) return;
    to.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    ctx.putImageData(snap, 0, 0);
    setHistoryLen(undoRef.current.length);
    setRedoLen(redoRef.current.length);
    // 恢复后有没有笔画:扫快照 alpha,见到第一个非透明像素即停(通常几步)。
    let any = false;
    for (let i = 3; i < snap.data.length; i += 4) {
      if (snap.data[i] > 32) {
        any = true;
        break;
      }
    }
    setHasStrokes(any);
  };

  const strokeAt = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // getBoundingClientRect 已含缩放/平移变换,rect 映射天然正确。
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const radius = (mode === 'eraser' ? eraserSize : brushSize) / 2;
    ctx.globalCompositeOperation =
      mode === 'eraser' ? 'destination-out' : 'source-over';
    // 半透明紫是**显示色**;导出时按 alpha 二值化,不看色相。
    ctx.fillStyle = 'rgba(168, 85, 247, 0.65)';
    ctx.strokeStyle = 'rgba(168, 85, 247, 0.65)';
    const last = lastPointRef.current;
    if (last) {
      // 与上一采样点连线(线宽 = 笔刷直径),快速拖动不再断成点串。
      ctx.lineWidth = radius * 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(x, y);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    lastPointRef.current = { x, y };
    setHasStrokes(true);
  };

  /** 进 Preview:把「首帧∩涂层」合成画到预览布上(与行卡预览同一算法)。 */
  const buildPreview = () => {
    setStage('preview');
    // 等 preview canvas 挂载后再画(同一帧里 ref 还是 null)。
    requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      const out = previewRef.current;
      if (!canvas || !out) return;
      const ctx = out.getContext('2d');
      if (!ctx) return;
      out.width = canvas.width;
      out.height = canvas.height;
      const img = new window.Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        ctx.clearRect(0, 0, out.width, out.height);
        ctx.drawImage(img, 0, 0, out.width, out.height);
        const strokes = canvas
          .getContext('2d')
          ?.getImageData(0, 0, canvas.width, canvas.height);
        if (!strokes) return;
        const frame = ctx.getImageData(0, 0, out.width, out.height);
        for (let i = 0; i < strokes.data.length; i += 4) {
          // 没涂到的像素压暗到 25%,涂到的原亮 —— 保留区一眼可辨。
          if (strokes.data[i + 3] <= 32) {
            frame.data[i] = frame.data[i] * 0.25;
            frame.data[i + 1] = frame.data[i + 1] * 0.25;
            frame.data[i + 2] = frame.data[i + 2] * 0.25;
          }
        }
        ctx.putImageData(frame, 0, 0);
      };
      img.src = corsSafeUrl(frameUrl);
    });
  };

  const exportMask = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setExporting(true);
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    // 白底(=重绘),涂过的像素落黑(=保留)。按涂层 alpha 二值化。
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    const strokes = canvas
      .getContext('2d')
      ?.getImageData(0, 0, canvas.width, canvas.height);
    if (strokes) {
      const mask = ctx.getImageData(0, 0, out.width, out.height);
      for (let i = 0; i < strokes.data.length; i += 4) {
        if (strokes.data[i + 3] > 32) {
          mask.data[i] = 0;
          mask.data[i + 1] = 0;
          mask.data[i + 2] = 0;
        }
      }
      ctx.putImageData(mask, 0, 0);
    }
    out.toBlob((blob) => {
      setExporting(false);
      if (blob) onSave(blob);
    }, 'image/png');
  };

  const toolButton = (active: boolean) =>
    `flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-medium transition-colors ${
      active
        ? 'bg-white/15 text-white'
        : 'text-[#9ba1a6] hover:bg-white/5 hover:text-white'
    }`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={formCopy('Edit Protected Areas')}
        className="flex h-[min(780px,92vh)] w-[min(1432px,96vw)] flex-col rounded-[16px] border border-white/10 bg-[#161718] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]"
      >
        <div className="flex shrink-0 items-center justify-between px-5 py-4">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-[15px] font-semibold text-white">
              {formCopy('Edit Protected Areas')}
            </h2>
            <p className="text-[12px] leading-4 text-[#696e77]">
              {formCopy(
                'Paint the areas that must stay unchanged. Everything else gets regenerated.'
              )}
            </p>
          </div>
          <button
            type="button"
            aria-label={formCopy('Close')}
            onClick={onClose}
            className="flex size-8 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
        <div
          ref={stageRef}
          className="relative mx-5 min-h-0 flex-1 overflow-hidden rounded-[12px] bg-black"
        >
          <div
            className="flex h-full w-full items-center justify-center"
            style={{
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
              transformOrigin: 'center center',
            }}
          >
            <div className="relative">
              {/* 首帧只是视觉底:不进导出画布,不碰跨域像素。 */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={frameUrl}
                alt="First frame"
                className="block max-h-[58vh] max-w-full object-contain"
                draggable={false}
              />
              <canvas
                ref={canvasRef}
                width={1280}
                height={720}
                hidden={stage === 'preview'}
                className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
                onPointerDown={(event) => {
                  if (spaceRef.current) {
                    // 空格按住 = 拖移画面,不落笔。
                    panningRef.current = { x: event.clientX, y: event.clientY };
                    event.currentTarget.setPointerCapture(event.pointerId);
                    return;
                  }
                  drawingRef.current = true;
                  lastPointRef.current = null;
                  pushUndo();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  strokeAt(event);
                }}
                onPointerMove={(event) => {
                  const pan = panningRef.current;
                  if (pan) {
                    const dx = event.clientX - pan.x;
                    const dy = event.clientY - pan.y;
                    panningRef.current = { x: event.clientX, y: event.clientY };
                    setView((prev) => ({
                      ...prev,
                      x: prev.x + dx,
                      y: prev.y + dy,
                    }));
                    return;
                  }
                  if (drawingRef.current) strokeAt(event);
                }}
                onPointerUp={() => {
                  drawingRef.current = false;
                  panningRef.current = null;
                  lastPointRef.current = null;
                }}
              />
              <canvas
                ref={previewRef}
                hidden={stage === 'edit'}
                className="absolute inset-0 h-full w-full"
                aria-hidden
              />
            </div>
          </div>
        </div>
        <p className="shrink-0 px-5 pt-2 text-center text-[11px] leading-4 text-[#5c6166]">
          {formCopy(
            'Cmd + Scroll to zoom · Space Bar or two-finger drag to move'
          )}
        </p>
        <div className="flex shrink-0 items-center justify-between gap-3 px-5 py-3">
          {stage === 'edit' ? (
            <div className="flex items-center gap-2">
              {(['brush', 'eraser'] as const).map((tool) => (
                <div key={tool} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      if (mode === tool) {
                        // 笔刷/橡皮各有一层 12/24/40/64 档位)。
                        setSizeMenu((open) => (open === tool ? null : tool));
                      } else {
                        setMode(tool);
                        setSizeMenu(null);
                      }
                    }}
                    aria-pressed={mode === tool}
                    className={toolButton(mode === tool)}
                  >
                    {tool === 'brush' && <Brush size={14} />}
                    {formCopy(tool === 'brush' ? 'Brush' : 'Eraser')}
                    <span className="text-[11px] text-[#696e77]">
                      {tool === 'brush' ? brushSize : eraserSize}
                    </span>
                  </button>
                  {sizeMenu === tool && (
                    <div className="absolute bottom-full left-0 z-10 mb-2 flex items-center gap-1 rounded-[12px] border border-white/10 bg-[#1b1d1f] p-1 shadow-[0px_8px_24px_0px_rgba(0,0,0,0.45)]">
                      {MASK_BRUSH_SIZES.map((size) => {
                        const current =
                          tool === 'brush' ? brushSize : eraserSize;
                        return (
                          <button
                            key={size}
                            type="button"
                            aria-pressed={current === size}
                            onClick={() => {
                              if (tool === 'brush') setBrushSize(size);
                              else setEraserSize(size);
                              setSizeMenu(null);
                            }}
                            className={`flex size-9 cursor-pointer items-center justify-center rounded-[8px] text-[12px] transition-colors ${
                              current === size
                                ? 'bg-white/15 text-white'
                                : 'text-[#9ba1a6] hover:bg-white/5 hover:text-white'
                            }`}
                          >
                            {size}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
              <span aria-hidden className="mx-1 h-4 w-px bg-[#d6e1ff]/[0.12]" />
              <button
                type="button"
                disabled={historyLen === 0}
                onClick={() => restore(undoRef.current, redoRef.current)}
                className="cursor-pointer rounded-[10px] px-3 py-2 text-[13px] font-medium text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {formCopy('Undo')}
              </button>
              <button
                type="button"
                disabled={redoLen === 0}
                onClick={() => restore(redoRef.current, undoRef.current)}
                className="cursor-pointer rounded-[10px] px-3 py-2 text-[13px] font-medium text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {formCopy('Redo')}
              </button>
              <button
                type="button"
                disabled={!hasStrokes}
                onClick={() => {
                  const canvas = canvasRef.current;
                  const ctx = canvas?.getContext('2d');
                  if (canvas && ctx) {
                    pushUndo();
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                  }
                  setHasStrokes(false);
                }}
                className="cursor-pointer rounded-[10px] px-3 py-2 text-[13px] font-medium text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {formCopy('Clear all')}
              </button>
            </div>
          ) : (
            <p className="text-[12px] leading-4 text-[#696e77]">
              {formCopy(
                'Bright areas stay as shot; dimmed areas get regenerated.'
              )}
            </p>
          )}
          <div className="flex items-center gap-2">
            {stage === 'edit' ? (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="cursor-pointer rounded-[10px] px-4 py-2 text-[13px] font-medium text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white"
                >
                  {formCopy('Cancel')}
                </button>
                <button
                  type="button"
                  disabled={!hasStrokes}
                  onClick={buildPreview}
                  className="cursor-pointer rounded-[10px] bg-[#fb23c2] px-4 py-2 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {formCopy('Preview')}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setStage('edit')}
                  className="cursor-pointer rounded-[10px] px-4 py-2 text-[13px] font-medium text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white"
                >
                  {formCopy('Back to Edit')}
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={exportMask}
                  className="cursor-pointer rounded-[10px] bg-[#fb23c2] px-4 py-2 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {formCopy(exporting ? 'Saving…' : 'Confirm')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
