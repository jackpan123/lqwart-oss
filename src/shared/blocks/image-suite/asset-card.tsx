'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import {
  AudioLines,
  Box,
  ChevronDown,
  Image as ImageIcon,
  MoreVertical,
  Star,
  Video,
} from 'lucide-react';

import { GrabFrameDialog } from '@/shared/blocks/video-suite/grab-frame-dialog';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';
import type {
  AssetCollectionKind,
  AssetCollectionView as TaxonCollection,
} from '@/shared/hooks/use-asset-collections';

import { AssetCardMenu } from './asset-card-menu';
import { isPromptHiddenTool, toolBySlug } from './data';
import { videoFrameUrl } from './asset-url';
import { AssetUseMenu } from './asset-use-menu';
import { AudioWaveform } from './audio-waveform';
import { ModelBrandGlyph, modelBrandOf } from './provider-icons';

/** 时长角标 `0:05` / `1:30`。 */
export function formatDuration(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * 封面取帧失败后的重试间隔:成片刚
 * 落 R2 时边缘取帧常先回错,隔 2 / 5 / 10 / 20 秒各重拉一次,四次都失败才收
 * 骨架。次数有上限 —— 真坏的源不会被无限轮询。
 */
export const VIDEO_COVER_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000] as const;

/** 第 N 次重试的地址:加一个无害查询参数避开浏览器 / 边缘缓存的失败结果。 */
export function videoCoverRetrySrc(src: string, attempt: number): string {
  if (attempt <= 0) return src;
  return `${src}${src.includes('?') ? '&' : '?'}cover_retry=${attempt}`;
}

/**
 * 视频封面(边缘取帧)+ 加载骨架。
 *
 * 取帧是 CF 实时转码,冷缓存首拍要好几秒 —— 这几秒里卡面是纯黑,一屏视频
 * 看起来像**空的**(2026-08-18 owner 实遇:切到 Videos 过滤只见黑格子+时长
 * 角标,以为测试视频全丢了)。骨架把「在加载」和「没内容」区分开;加载失败
 * 按 VIDEO_COVER_RETRY_DELAYS_MS 重试,用完仍失败才停骨架 —— 永动的微光比
 * 黑格子更误导。卸载时清掉挂着的重试定时器。
 */
export function VideoCoverImage({
  src,
  className = 'size-full object-cover',
  priority = false,
}: {
  src: string;
  className?: string;
  /** 首屏卡:立即加载 + 高抓取优先级(LQW-208)。缺省仍是懒加载。 */
  priority?: boolean;
}) {
  const [settled, setSettled] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 换源从头来(第 0 次、骨架重新亮),并丢掉上一个源挂着的重试。
  const [trackedSrc, setTrackedSrc] = useState(src);
  if (trackedSrc !== src) {
    setTrackedSrc(src);
    setAttempt(0);
    setSettled(false);
  }
  useEffect(
    () => () => {
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    },
    [src]
  );

  const handleError = () => {
    const delay = VIDEO_COVER_RETRY_DELAYS_MS[attempt];
    if (delay === undefined) {
      setSettled(true);
      return;
    }
    if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      setAttempt((prev) => prev + 1);
    }, delay);
  };

  return (
    <>
      {!settled && (
        <span
          aria-hidden
          className="absolute inset-0 animate-pulse bg-white/[0.06]"
        />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element -- 边缘变换 URL,不过 next 优化器 */}
      <img
        src={videoCoverRetrySrc(src, attempt)}
        alt=""
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : undefined}
        onLoad={() => setSettled(true)}
        onError={handleError}
        className={className}
      />
    </>
  );
}

/**
 * 左下角那枚**格式徽章**的内容(与它右边的品牌 logo 是两枚独立胶囊)。
 *
 * 四种形态各报各的,不是 fallback 链:3D 报「这是个世界」、音频与视频报时长、
 * 图片报分辨率档。视频**不报**分辨率 —— 契约(contracts/asset-library.ts)
 * 里写死了这条降级:360×640 的竖版视频套进 K 档会被标成 `1K`,那是在撒谎。
 *
 * 返回 null = 这张卡没有可报的格式信息(例如宽高缺失的图片),此时那一格
 * 空着,右边的 logo 照常显示。
 */
function formatBadgeOf(
  item: AssetLibraryItem
): { icon: ReactNode; text: string } | null {
  if (item.kind === '3d') return { icon: <Box size={14} />, text: '3D World' };
  if (item.kind === 'audio')
    return {
      icon: <AudioLines size={14} />,
      text: item.durationMs === null ? '—' : formatDuration(item.durationMs),
    };
  if (item.kind === 'video')
    return item.durationMs === null
      ? null
      : { icon: <Video size={14} />, text: formatDuration(item.durationMs) };
  return item.resolutionLabel
    ? { icon: <ImageIcon size={14} />, text: item.resolutionLabel }
    : null;
}

/** ⋮ 还没被装配层接上时,如实说明它为什么点不动(与菜单里 Brand Kit 同一解法)。 */
const MENU_UNAVAILABLE_TITLE = "Asset actions aren't available here yet.";

/**
 * `⋮` 菜单要的那批**与「是哪一张卡」无关**的东西,一次给一整包。
 *
 * 为什么打成一包而不是摊成七个 props:摊开的话少给一个,表现是菜单里某一项点下去
 * 静默不做事 —— 没有报错、没有红字,只有用户以为自己点空了。整包给或整包不给,
 * 「这张卡的菜单接没接上」就变成一个类型系统能看见的二元问题。
 *
 * 每个回调都把 `item` 原样带回去:卡片不知道下载要拼什么 URL、删除该调哪条端点,
 * 它只知道用户点的是哪一张。
 */
export interface AssetCardMenuActions {
  labels: TaxonCollection;
  folders: TaxonCollection;
  onDownload: (item: AssetLibraryItem) => void | Promise<unknown>;
  onToggleLabel: (
    item: AssetLibraryItem,
    labelId: string,
    next: boolean
  ) => void | Promise<unknown>;
  onMoveToFolder: (
    item: AssetLibraryItem,
    folderId: string | null
  ) => void | Promise<unknown>;
  onDelete: (item: AssetLibraryItem) => void | Promise<unknown>;
  onSaveToBrandKit: (item: AssetLibraryItem) => void | Promise<unknown>;
  onCreateCollection: (kind: AssetCollectionKind) => void;
}

/**
 * 资产库的一格。
 *
 * 尺寸由 justified 装箱给定(width/height 都是算好的像素),所以这里不设
 * aspect —— 卡片是行布局的产物,不是自己决定形状。
 *
 * ## 层级(方案 §3.5 / fe-M2)
 *
 * 铺满卡片的「打开详情」钮 **不给 z-index、DOM 上排在覆盖层之前**;覆盖层显式
 * `z-10`。顺序反过来的话,那个铺满的钮会盖在覆盖层上,把卡内 ☐ / ⋮ / ☆ / Use
 * 四个控件的点击全部吃掉 —— 视觉上一模一样,只是每个控件都点不动了。
 *
 * 两张菜单(`AssetUseMenu` / `AssetCardMenu`)都走 `AssetAnchoredPopover` 的
 * fixed 底座与它默认的 `z-30`,不参与卡内这套层级 —— 卡片根 `overflow-hidden`
 * 会把 absolute 浮层裁掉,Use 菜单曾因此在生产上安静少两项(见该文件头注)。
 *
 * 卡片根本身不能变成 `<button>`:里面已经有四个交互元素,嵌套交互元素是无效
 * HTML 且键盘走不进去;而弹层关闭要把焦点还回来,必须有个真正可聚焦的打开源。
 */
export function AssetCard({
  item,
  width,
  height,
  fit = 'cover',
  selected,
  selectionMode = false,
  useMenuOpen,
  cardMenuOpen,
  menuActions,
  onToggleSelect,
  onToggleFavorite,
  onOpenDetail,
  onUseMenuOpenChange,
  onCardMenuOpenChange,
  priority = false,
}: {
  item: AssetLibraryItem;
  width: number;
  height: number;
  /**
   * 首屏卡(LQW-208):媒体 `<img>` 改成 `loading="eager"` +
   * `fetchpriority="high"`。工具页 / 资产库的 LCP 元素就是这里的缩略图,懒加载
   * 会让它先排队等布局判定可见,再以默认低优先级开抓。由网格按「行顶在首屏
   * 可视高度之内」判定后传入;缺省 false = 与引入前同形(懒加载、无优先级)。
   */
  priority?: boolean;
  /**
   * 媒体的 object-fit。mixed-grid / crop-to-fill 两档是 `cover`(格子形状贴合
   * 画幅或有意裁切);original-ratio 档是 `contain`(方格里完整显示、深底留边,
   */
  fit?: 'cover' | 'contain';
  selected: boolean;
  /**
   * 多选态:控件层恒显,不再等 hover。
   *
   * 触屏上根本没有 hover —— 那四个控件(勾选框、⋮、☆、Use)在手机上原本一个都
   * 露不出来,工具条那颗 `Select` 钮就是唯一的入口。桌面端不用它:hover 已经够,
   * 恒显反而会让整片网格挂满控件。
   */
  selectionMode?: boolean;
  useMenuOpen: boolean;
  cardMenuOpen: boolean;
  /** 见 `AssetCardMenuActions`。缺省时 ⋮ 照常渲染但如实标成不可用。 */
  menuActions?: AssetCardMenuActions;
  /**
   * 勾选。第二个参数是按下时 shift 有没有被按住 —— 卡片只负责如实上报,
   * 「连选到哪」由网格算(只有它知道锚点和线性顺序)。
   */
  onToggleSelect: (id: string, shiftKey: boolean) => void;
  /**
   * 收藏。给的是**绝对目标态**而不是「翻转」—— 与 `mutations.setFavorite([id],
   * value)` 同口径,于是重试/重放 N 次 ≡ 1 次,不会把星星又翻回去。
   */
  onToggleFavorite: (id: string, next: boolean) => void;
  /** 缺省时不渲染那个铺满的打开钮:一个读作「打开详情」却什么都不做的可聚焦
   *  元素,比没有它更糟。 */
  onOpenDetail?: (id: string) => void;
  onUseMenuOpenChange: (open: boolean) => void;
  onCardMenuOpenChange: (open: boolean) => void;
}) {
  // 两张浮层都是 fixed 的,必须拿真实元素量坐标 —— ref 各自指向触发钮本身。
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const useButtonRef = useRef<HTMLButtonElement>(null);
  /** 抽帧器开着没(视频资产 `Use ⌄` 的 `Grab a frame`)。 */
  const [grabbing, setGrabbing] = useState(false);

  // 图片/3d 缺缩略时可退回原件;视频原件不能交给 <Image>,否则会生成
  // <img src="…mp4"> 而整格空白。视频没有 poster 时直接预载首帧。
  const previewSrc = item.thumbUrl ?? item.url;
  /*
   * 隐 prompt 工具(multi-view)的卡片文案/alt/aria 不带内部指令 —— 那段
   * 90 词九宫格模板不是用户输入,塞进无障碍文本等于把实现细节念给读屏器。
   * 回落用工具名(`Multi View`)。
   */
  const shownPrompt = isPromptHiddenTool(item.toolSlug) ? null : item.prompt;
  const label =
    shownPrompt ||
    item.title ||
    (item.toolSlug ? toolBySlug(item.toolSlug)?.label : undefined) ||
    `${item.kind} asset`;
  const formatBadge = formatBadgeOf(item);

  return (
    <div
      data-testid="asset-card"
      data-asset-id={item.id}
      role="gridcell"
      aria-label={label}
      style={{ width, height }}
      className="group relative shrink-0 overflow-hidden rounded-[12px] bg-[#101112]"
    >
      {item.kind === 'audio' ? (
        /*
         * 原来这里是「prompt 顶到最上、底下一行时长」,中间整片空 —— 在一格
         * 图片墙里几乎看不出它是段声音。波形按 asset id 派生(见 AudioWaveform
         * 头注:它是装饰,不是真实包络)。
         */
        <div className="flex size-full flex-col bg-[linear-gradient(160deg,#1a1113,#101112)] p-2.5 pb-7">
          <AudioWaveform seed={item.id} className="min-h-0 flex-1" />
          <p className="mt-2 line-clamp-2 text-[12px] leading-snug text-[#edeef0]">
            {item.prompt || 'Untitled'}
          </p>
        </div>
      ) : item.kind === 'video' && item.thumbUrl === null ? (
        /*
         * 视频封面走**边缘取帧**(2026-08-17 实测修正)。此前这里是一个
         * `<video preload="metadata">` —— 一屏 20 张卡就是 20 段整片 mp4 在
         * 同时下载,实测全部停在 `readyState=0`,卡面一片黑。取帧一格只回一张
         * 几十 KB 的 jpeg,与图片缩略图同一套边缘设施。见 videoFrameUrl 的头注。
         */
        <VideoCoverImage
          src={videoFrameUrl(item.url, Math.round(width * 2))}
          priority={priority}
          className={
            fit === 'contain'
              ? 'size-full object-contain'
              : 'size-full object-cover'
          }
        />
      ) : (
        /*
         * unoptimized:媒体走 媒体域(R2 自定义域),尺寸收窄交给
         * 边缘变换(shared/lib/media-transform.ts),不再过 Next 优化器。
         * 该分支会把 srcSet 与 sizes **双双丢弃**,故这里不写 sizes ——
         * 此前那行 `sizes={width}px` 从来没生效过,每格 177px 的缩略图都在
         * 下载 1792px 的原件(2026-08-15 实测)。
         *
         * 首屏卡显式 eager + high(LQW-208),不用 next/image 的 priority /
         * preload:那条路还会插 <link rel="preload">,而网格是客户端取数后才
         * 挂载的,预载提示此时已无提前量,只剩重复请求的风险。
         */
        <Image
          src={previewSrc}
          alt={shownPrompt || ''}
          fill
          unoptimized
          loading={priority ? 'eager' : undefined}
          fetchPriority={priority ? 'high' : undefined}
          className={fit === 'contain' ? 'object-contain' : 'object-cover'}
        />
      )}

      {/*
        铺满整卡的打开钮。透明、无 z-index,所以下面的角标照常画在它上面(角标
        都是 pointer-events-none,点上去仍然落到这个钮)。
      */}
      {onOpenDetail && (
        <button
          type="button"
          data-testid="asset-card-open"
          aria-label={`Open ${label} details`}
          onClick={() => onOpenDetail(item.id)}
          className="absolute inset-0 cursor-pointer"
        />
      )}

      {/*
        left-1 right-1 h-6 flex gap-0.5`,里面两枚**互相独立**的胶囊 ——
        格式徽章 + 品牌 logo,logo 里一个字都没有)。

        三件事和从前不同:

        1. 模型从**文字换成图形**。此前这里印的是 `1K · seedream-4.0` ——
           后半截是内部 canonical slug,带版本号、kebab-case,对用户不成词。
        2. **恒显**,不再挂在 hover 层里:一屏扫过去就知道每张图是谁生成的。
           时长留在右下的话这一行只剩一枚孤零零的 logo。

        格式徽章不淡出,它在 hover 态照样显示)。
      */}
      {(formatBadge || item.modelSlug) && (
        <div className="pointer-events-none absolute inset-x-1 bottom-1 z-10 flex h-6 items-center gap-0.5 p-[2px]">
          {formatBadge && (
            /*
             * 窄卡上 flex 只剩 76px 给这枚胶囊(102 行宽 − 4 内距 − 20 logo
             * − 2 gap),而 `3D World` 单行要 79px —— flex-shrink 把它压扁后
             * 文字折成两行,`h-5` 又钉死了高度,于是第二行直接**溢出到卡面上**。
             * 宁可把字裁掉,也不能让角标行破形。
             */
            <span className="flex h-5 items-center gap-[3px] overflow-hidden rounded-full bg-black/30 px-1.5 text-[11px] font-medium whitespace-nowrap text-white backdrop-blur-[6px]">
              {formatBadge.icon}
              {formatBadge.text}
            </span>
          )}
          {item.modelSlug && (
            <span
              data-testid="asset-card-model-brand"
              // 品牌 key 挂成属性:这是测试唯一能抓的抓手 —— 落到中性标是
              // **静默**的,不报错,只是那张卡看起来没有品牌。
              data-model-brand={modelBrandOf(item.modelSlug)}
              aria-hidden="true"
              className="flex size-5 shrink-0 items-center justify-center rounded-full bg-black/30 text-white backdrop-blur-[6px] transition-opacity group-hover:opacity-0"
            >
              <ModelBrandGlyph slug={item.modelSlug} className="size-3.5" />
            </span>
          )}
        </div>
      )}

      {/*
        整层 pointer-events-none 让未 hover 时不拦截打开钮的点击,内部按钮各自
        pointer-events-auto 恢复可点。group-hover 挂在卡片根节点上,与本层是否
        pointer-events-none 无关。

        这四个控件与打开钮是**兄弟**而不是它的子节点,点击到不了打开钮 ——
        所以它们不再需要 stopPropagation(以前需要,是因为那时打开逻辑挂在
        卡片根上,冒泡会一路撞上去)。
      */}
      <div
        className={`pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-1.5 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 ${
          selected || selectionMode || useMenuOpen || cardMenuOpen
            ? 'opacity-100'
            : 'opacity-0'
        }`}
      >
        <div className="flex items-start justify-between">
          <input
            type="checkbox"
            aria-label={`Select ${shownPrompt || item.kind}`}
            checked={selected}
            /*
             * shift 从 nativeEvent 上读。change 由鼠标点击触发时它是
             * MouseEvent、由键盘(空格)触发时是 KeyboardEvent —— 两者都带
             * shiftKey,所以键盘用户同样能连选。用 onClick 读则只覆盖鼠标。
             */
            onChange={(event) =>
              onToggleSelect(
                item.id,
                Boolean(
                  (event.nativeEvent as MouseEvent | KeyboardEvent).shiftKey
                )
              )
            }
            className="pointer-events-auto size-4 cursor-pointer accent-[#fb23c2]"
          />
          <div className="pointer-events-auto flex gap-1">
            <button
              ref={menuButtonRef}
              type="button"
              data-testid="asset-card-menu-trigger"
              aria-label="More options"
              aria-haspopup={menuActions ? 'menu' : undefined}
              aria-expanded={menuActions ? cardMenuOpen : undefined}
              // 原生 disabled 会把它从 Tab 序里摘掉,键盘用户走过卡片时它凭空
              // 消失;aria-disabled 照样读得到,只是按了不做事。
              aria-disabled={menuActions ? undefined : true}
              title={menuActions ? undefined : MENU_UNAVAILABLE_TITLE}
              onClick={
                menuActions
                  ? () => onCardMenuOpenChange(!cardMenuOpen)
                  : undefined
              }
              className={`flex size-6 items-center justify-center rounded-[6px] bg-black/70 text-white transition-colors hover:bg-black/90 ${
                menuActions ? 'cursor-pointer' : 'cursor-not-allowed'
              }`}
            >
              <MoreVertical size={13} />
            </button>
            <button
              type="button"
              aria-pressed={item.favorite}
              aria-label={
                item.favorite ? 'Remove from favorites' : 'Add to favorites'
              }
              onClick={() => onToggleFavorite(item.id, !item.favorite)}
              className="flex size-6 cursor-pointer items-center justify-center rounded-[6px] bg-black/70 text-white transition-colors hover:bg-black/90"
            >
              <Star
                size={13}
                className={item.favorite ? 'fill-current' : undefined}
              />
            </button>
          </div>
        </div>

        <div className="flex items-end justify-between gap-2">
          {/* 分辨率/模型都搬到恒显的角标行了;这里留个占位,让 `Use ⌄`
              继续被 justify-between 顶到右边。 */}
          <span />
          <button
            ref={useButtonRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={useMenuOpen}
            aria-label="Use this asset"
            onClick={() => onUseMenuOpenChange(!useMenuOpen)}
            className="pointer-events-auto flex h-6 cursor-pointer items-center gap-0.5 rounded-full bg-[#edeef0] pr-1.5 pl-2.5 text-[11px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
          >
            Use
            <ChevronDown size={12} />
          </button>
        </div>
      </div>

      {useMenuOpen && (
        <AssetUseMenu
          item={item}
          anchor={useButtonRef}
          onClose={() => onUseMenuOpenChange(false)}
          onGrabFrame={() => setGrabbing(true)}
        />
      )}

      {/*
        抽帧器挂在**卡片**这一层而不是菜单里:菜单的挂载由 `useMenuOpen`
        控制,点完那一项它当场就被卸载,弹层跟着一起消失(2026-08-17 线上
        实测过这个形态 —— 菜单收起、什么也没出来)。
      */}
      {grabbing && (
        <GrabFrameDialog url={item.url} onClose={() => setGrabbing(false)} />
      )}

      {cardMenuOpen && menuActions && (
        <AssetCardMenu
          anchor={menuButtonRef}
          onClose={() => onCardMenuOpenChange(false)}
          labels={menuActions.labels}
          folders={menuActions.folders}
          labelIds={item.labelIds}
          folderId={item.folderId}
          onDownload={() => menuActions.onDownload(item)}
          onToggleLabel={(labelId, next) =>
            menuActions.onToggleLabel(item, labelId, next)
          }
          onMoveToFolder={(folderId) =>
            menuActions.onMoveToFolder(item, folderId)
          }
          onDelete={() => menuActions.onDelete(item)}
          onSaveToBrandKit={() => menuActions.onSaveToBrandKit(item)}
          brandKitDisabled={item.kind !== 'image'}
          onCreateCollection={menuActions.onCreateCollection}
        />
      )}
    </div>
  );
}
