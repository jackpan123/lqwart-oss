'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import * as Dialog from '@radix-ui/react-dialog';
import {
  AudioLines,
  Check,
  ChevronLeft,
  ChevronRight,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';

import { AUDIO_UPLOAD_COVER_IMAGE } from '@/shared/blocks/audio-suite/assets';
import { useAssetLibrary } from '@/shared/hooks/use-asset-library';
import { useUploadHistory } from '@/shared/hooks/use-upload-history';
import { useIsMobile } from '@/shared/hooks/use-mobile';

import { OaClose, OaDownload } from '@/shared/blocks/icons/oa';
import { VideoCoverImage } from './asset-card';
import { videoFrameUrl } from './asset-url';

const TABS = ['Creations', 'Uploads', 'Favorites'] as const;
type Tab = (typeof TABS)[number];

/**
 * 弹层收哪几类资产。
 *
 * 图像域的 9 个入口只收得下图(视频喂不进图像编辑器),视频域的 11 个面反过来
 * ——源视频必须从这里选。缺省保持图像域的老行为,视频/音频面显式点名。
 */
export type HistoryKind = 'image' | '3d' | 'video' | 'audio';

/** 弹层网格的统一渲染单元 —— 三个页签的数据源不同,渲染面相同。 */
interface HistoryEntry {
  id: string;
  /** 缩略格渲染源(资产有缩略图用缩略图)。 */
  thumbSrc: string;
  /** 点选带走的原件 URL(缩略图分辨率不够当输入)+ 灯箱预览源。 */
  url: string;
  label: string;
  /** 决定这一格怎么画:视频画 <video> 首帧,音频画文字卡,其余走 <Image>。 */
  kind: HistoryKind;
  /** 视频没有缩略图时(`thumb_r2_key` 至今无写入方)只能拿原件抽首帧。 */
  hasThumb: boolean;
  /** 音频卡的时长角标(资产库 durationMs;没有就不画角标)。 */
  durationMs?: number | null;
}

function clockLabel(durationMs: number): string {
  const total = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** 距底不足此值就翻下一页;取两行格子的高度,滚到边前数据已在路上。 */
const LOAD_MORE_THRESHOLD_PX = 280;

/** 缺省只收图(图像域 9 个入口的老行为)。 */
const DEFAULT_KINDS: readonly HistoryKind[] = ['image', '3d'];

const EMPTY_COPY: Record<Tab, string> = {
  Creations: 'No creations yet. Generate an image and it will show up here.',
  Uploads: 'No uploads yet. Images you upload will show up here.',
  Favorites: 'No favourite images yet. Star an image to keep it here.',
};

/**
 * Image History 弹层——所有「从素材库选图」入口的共用组件(9 个工具页)。
 *
 * ① 点缩略图 = 立即带进目标槽位,**弹层不关**,被选中的格子加品红描边 ——
 *    用户可以连续换着试,X / Escape 才是关闭;宿主要求时(closeAfterImageUpload),
 *    Upload Images 上传成功后关;
 * ② 格子是统一方格(1920 视口下 126px、间距 4px、圆角 12px),cover 裁切,
 *    不是保比 justified 行;首格「Upload Images」占两列;
 * ③ 悬停格子右上角出放大镜 → 全屏灯箱(左右切换、Escape 先关灯箱再关弹层);
 * ④ 三页签数据:Creations = 资产库里的生成产物(含 3d,喂得进图像编辑器),
 *    Uploads = 上传历史(asset_upload,与资产库不同源),Favorites = 已收藏。
 *
 * 圆角 20、1px 淡边框 + 大投影 —— 与右面板资产库的 #0c0d0d 底不同层。
 *
 * 已知一致性欠账(沿袭上轮登记,本轮不动):`role="dialog"` 标在了一个
 * 非模态内联面板上(不盖全视口、无焦点陷阱),整改记为后续项。
 */
export function ImageHistoryDialog({
  open,
  onClose,
  onPick,
  selectedUrls,
  embedded = false,
  mode = 'pick',
  selectedIds,
  onToggle,
  uploadsFromLibrary = false,
  kinds = DEFAULT_KINDS,
  showChecks = true,
  onBeforeUpload,
  closeAfterImageUpload = false,
  variant,
  frameLimit = 2,
}: {
  variant?: 'frames';
  frameLimit?: number;
  open: boolean;
  onClose: () => void;
  onPick: (src: string) => void;
  /** 宿主要求时:Upload Images 上传成功并落槽后自动关弹层(点选格子仍不关)。缺省 false。 */
  closeAfterImageUpload?: boolean;
  showChecks?: boolean;
  selectedUrls?: readonly (string | null | undefined)[];
  /**
   * - `pick`(默认,9 个工具面):点一下**立即**把图带进目标槽位,弹层不关。
   * - `multi`(品牌库的 `Scratch from image history`):点一下只是勾/取消勾,
   *   攒够了由宿主的 `Confirm (N)` 一次提交。
   *
   * 两者的勾选框与选中环长得一样,差别只在点下去发生什么 —— 所以不拆成
   * 两个组件,只在这一处分叉。
   */
  mode?: 'pick' | 'multi';
  /** `multi` 模式的受控选中集(按资产 id);状态归宿主,它还要画 Confirm。 */
  selectedIds?: readonly string[];
  /**
   * 连 `thumbUrl` 一起给出去:宿主拿它回显选中的格子。给原件的话,一个
   * 100px 的回显格会去拉几 MB 的全尺寸图 —— 慢且白费流量。
   */
  onToggle?: (entry: { id: string; url: string; thumbUrl: string }) => void;
  /**
   * Uploads 页签改读**资产库**里 `source=upload` 的那部分,而不是
   * `asset_upload` 上传历史。
   *
   * 两张表不同源:上传历史是工作台参考图的即时上传件,没有 `media_asset` 行,
   * 因而没有 assetId。品牌库的写面只收 assetId(不收 URL),所以它必须走
   * 资产库那条;工具面的参考图区只要 URL,走哪条都行,保持原样。
   */
  uploadsFromLibrary?: boolean;
  /**
   * 嵌入模式:只出内容(页签药丸 + 网格 + 灯箱),外壳与标题行交给宿主。
   * 参考图区的 `Add visual references` 面板把本组件与实体面板收进同一个壳
   * 的两个大页签下,壳只能有一层 —— 嵌套两层 20px 圆角框就穿帮了。
   */
  embedded?: boolean;
  /**
   * 收哪几类资产。缺省 `['image','3d']`(图像域 9 个入口的老行为);视频域
   * 的源视频槽传 `['video']`、配音槽传 `['audio']`。
   *
   * 在这一位存在之前,视频面的 History 是直接退化成开系统文件选择器的 ——
   * 资产库里明明躺着刚生成的视频,用户却只能从本地再传一次。
   */
  kinds?: readonly HistoryKind[];
  /**
   * 弹层本身不知道调用方的时长/边长/体积闸 —— 判据归宿主(video-suite 的
   * videoUploadRejection / pickerVideoConstraintRejection);拒收句非空时就地
   * 报错、零次上传请求,与其余入口(onUploadFiles)先判后传同一条纪律。
   * 只喂**第一个**文件:这里的上传口本就只认 `files[0]`(见 handleUploadFiles)。
   */
  onBeforeUpload?: (file: File) => Promise<string | null>;
}) {
  /*
   * 标题跟着收哪类资产走:只列视频时还写 `Image History` 是一句明显的错话
   * (2026-08-17 视频面接进来之后暴露的)。
   */
  /**
   * 只收视频的弹层(Motion Sync 动作参考 / Edit Video 源片…)。这一档的
   * 磁贴收视频、传完落 media_asset(source='upload'),Uploads 页签就地
   * 可见 —— 而不是图片那条 asset_upload 参考图历史。
   */
  const videoOnly = kinds.length === 1 && kinds[0] === 'video';
  /**
   * 只收音频的弹层(Lip-Sync 配音 / LTX 2.5 A2V / 参考面板 Audio 页签,2026-09-09):
   * 与视频档同一条资产库链路(磁贴收音频、传完落 media_asset),Uploads 页签读
   */
  const audioOnly = kinds.length === 1 && kinds[0] === 'audio';
  const mediaOnly = videoOnly || audioOnly;

  /*
   * 三档都是 Creations / Uploads / Favorites 三页签。09-09 曾把音频档记成两页签,
   * 2026-09-10 lip-sync 与 A2V 两面复采都是三个,
   * Favorites 空态原话 `No favorite audio yet. Star some audio files to add them
   * to favorites.`。
   */
  const visibleTabs = TABS;

  const historyTitle = videoOnly
    ? 'Video History'
    : audioOnly
      ? 'Audio History'
      : 'Image History';

  const [tab, setTab] = useState<Tab>('Creations');
  /** 灯箱:当前页签条目列表里的下标;null = 关。 */
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const isMobile = useIsMobile();
  const mobileFrames = variant === 'frames' && !embedded && isMobile;

  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  /** Uploads 页签走资产库时,它与另外两个页签只差一个 scope。 */
  const libraryScope =
    (uploadsFromLibrary || mediaOnly) && tab === 'Uploads'
      ? ('upload' as const)
      : undefined;
  const library = useAssetLibrary({
    limit: 60,
    // 关掉这一维给的必须是 `undefined` 而不是 `false`:`favorite=false` 在读面
    // 是「只看**没**收藏的」,正好是 Creations / Uploads 两个页签要的反面。
    favorite: tab === 'Favorites' ? true : undefined,
    /*
     * 单一类型的弹层(视频面/音频面)把 kind 下推到服务端过滤。此前只拉
     * 「最新 60 条再前端 filter」:一批新图把 60 条窗口整个占满时,视频弹层
     * 会空态谎报「No creations yet」—— 2026-08-18 owner 实遇(68 张预设图
     * 生成后,Extend 的 History 里所有视频「消失」)。多类型弹层(图+视频)
     * 仍拉全量前端过滤 —— 查询契约的 kind 是单值。
     */
    ...(kinds.length === 1 ? { kind: kinds[0] } : {}),
    ...(libraryScope ? { scope: libraryScope } : {}),
  });
  const uploadHistoryActive =
    open && tab === 'Uploads' && !uploadsFromLibrary && !mediaOnly;
  const uploads = useUploadHistory(uploadHistoryActive);

  /*
   * 三个页签收敛成同一份渲染列表。资产侧只挑可当输入图的项:视频/音频喂不进
   */
  const entries: HistoryEntry[] = uploadHistoryActive
    ? uploads.items.map((item) => ({
        id: item.id,
        thumbSrc: item.url,
        url: item.url,
        label: 'uploaded image',
        kind: 'image' as const,
        hasThumb: true,
      }))
    : library.items
        .filter((item) => kinds.includes(item.kind as HistoryKind))
        .map((item) => ({
          id: item.id,
          thumbSrc: item.thumbUrl ?? item.url,
          url: item.url,
          label: item.prompt || item.kind,
          kind: item.kind as HistoryKind,
          hasThumb: item.thumbUrl !== null,
          durationMs: item.durationMs,
        }));

  /* pick 按 URL 认(槽位里装的是 URL),multi 按 id 认(要提交的是 assetId)。 */
  const selected = new Set(
    mode === 'multi'
      ? (selectedIds ?? [])
      : (selectedUrls ?? []).filter((value): value is string => Boolean(value))
  );
  const isPicked = (entry: HistoryEntry) =>
    selected.has(mode === 'multi' ? entry.id : entry.url);

  const busy = uploadHistoryActive ? uploads.loading : library.skeleton;
  const errorText = uploadHistoryActive ? uploads.error : library.error;
  const unauthenticated = uploadHistoryActive
    ? uploads.unauthenticated
    : library.unauthenticated;

  const loadMoreCurrent = useCallback(() => {
    if (uploadHistoryActive) {
      if (uploads.hasMore && !uploads.loadingMore) void uploads.loadMore();
      return;
    }
    if (library.canLoadMore) void library.loadMore();
  }, [uploadHistoryActive, uploads, library]);

  /** 滚动翻页。onScroll 而不是 IntersectionObserver:一个滚动容器,够用。 */
  const handleScroll = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const remaining = node.scrollHeight - node.scrollTop - node.clientHeight;
    if (remaining < LOAD_MORE_THRESHOLD_PX) loadMoreCurrent();
  }, [loadMoreCurrent]);

  /*
   * 左右方向键只在灯箱态生效。监听挂 document:弹层不是焦点陷阱,焦点大概率
   * 还停在触发按钮上。
   */
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (mobileFrames && previewIndex === null) return;
        event.stopPropagation();
        if (previewIndex !== null) setPreviewIndex(null);
        else onClose();
        return;
      }
      if (previewIndex === null) return;
      if (event.key === 'ArrowLeft') {
        setPreviewIndex((index) =>
          index !== null && index > 0 ? index - 1 : index
        );
      } else if (event.key === 'ArrowRight') {
        setPreviewIndex((index) =>
          index !== null && index < entries.length - 1 ? index + 1 : index
        );
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, previewIndex, entries.length, onClose, mobileFrames]);

  // 关弹层顺带收掉灯箱与上传错误,下次打开是干净的。
  useEffect(() => {
    if (open) return;
    setPreviewIndex(null);
    setUploadError(null);
  }, [open]);

  /** 弹层内上传:落桶 + 记入上传历史(history=1),首张直接带进目标槽位。 */
  const handleUploadFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      setUploading(true);
      setUploadError(null);
      try {
        if (onBeforeUpload) {
          const rejection = await onBeforeUpload(files[0]);
          if (rejection) {
            setUploadError(rejection);
            return;
          }
        }
        /*
         * 走资产库上传口(`/api/assets/upload`,落 media_asset + source='upload')
         * (上面那条 `libraryScope` 就是 `uploadsFromLibrary || videoOnly`):
         *   - `videoOnly`(2026-08-19 视频档);
         *   - `uploadsFromLibrary`(2026-09-07 —— 宿主要的是 **assetId**)。
         *
         * 两处判据一旦分家就是**静默死路**:Uploads 页签读的是资产库
         * `scope='upload'`,而 `upload-image` 那条链只写 `asset_upload`、
         * **不落 media_asset**。于是用户点「Upload Images」→ 上传成功 →
         * 不报错 → Creations 里没有、Uploads 里也没有、更没有 assetId 可提交,
         * 就是本仓明令禁止的「点了没反应」。`uploadsFromLibrary` 今天仅有
         * `assets/kit-dialogs.tsx` 一个调用方,它**只收 assetId**
         * (Director 的导入弹层 2026-09-07 像素批起自己拥有网格与页签,
         * 不再内嵌本组件 —— 但这条判据留着,下一个要 assetId 的宿主照样吃它)。
         *
         * 下面那条 `upload-image` 分支留给**其余**图像入口(9 个面在用,
         * 它们要的是 URL + asset_upload 历史)—— 不动。
         */
        if (mediaOnly || uploadsFromLibrary) {
          const form = new FormData();
          Array.from(files).forEach((file) => form.append('files', file));
          const res = await fetch('/api/assets/upload', {
            method: 'POST',
            body: form,
          });
          const payload = (await res.json()) as {
            data?: { items?: { url?: string }[] };
          };
          const url = payload.data?.items?.[0]?.url;
          if (!url) {
            setUploadError(
              videoOnly
                ? 'Upload failed — please try another video.'
                : audioOnly
                  ? 'Upload failed — please try another audio file.'
                  : 'Upload failed — please try another image.'
            );
            return;
          }
          if (mode === 'pick') onPick(url);
          /*
           * 刷完还得把页签切到 Uploads,否则上传照样「看不见」:Creations 档
           * 的 scope 是 `all`,而 `all` 在 scopePredicate 里恒等于 **notUpload**
           * —— 刚落的这条 `source='upload'` 按定义不会出现在当前页。
           * `mode='multi'` 又不像 pick 那样把首条直接带走(它要用户自己勾),
           * 于是不切页签就等于上传成功却无处可勾。
           */
          setTab('Uploads');
          void library.refresh();
          return;
        }
        const form = new FormData();
        Array.from(files).forEach((file) => form.append('files', file));
        form.append('history', '1');
        const res = await fetch('/api/storage/upload-image', {
          method: 'POST',
          body: form,
        });
        const payload = (await res.json()) as { data?: { urls?: string[] } };
        const urls = payload.data?.urls ?? [];
        if (urls.length === 0) {
          setUploadError('Upload failed — please try another image.');
          return;
        }
        // multi 模式攒的是资产 id,而这条上传走的是 upload-image(只回 URL),
        // 拿不到 id —— 所以那边只刷新列表,让用户从格子里勾。
        if (mode === 'pick') {
          onPick(urls[0]);
          if (closeAfterImageUpload) onClose();
        }
        uploads.markStale();
        if (uploadsFromLibrary) void library.refresh();
      } catch {
        setUploadError(
          videoOnly
            ? 'Upload failed — please try another video.'
            : audioOnly
              ? 'Upload failed — please try another audio file.'
              : 'Upload failed — please try another image.'
        );
      } finally {
        setUploading(false);
      }
    },
    [
      mode,
      onPick,
      uploads,
      uploadsFromLibrary,
      library,
      videoOnly,
      audioOnly,
      mediaOnly,
      onBeforeUpload,
      closeAfterImageUpload,
      onClose,
    ]
  );

  if (!open) return null;

  const preview = previewIndex !== null ? entries[previewIndex] : null;

  const title = (
    <h2
      className={
        variant === 'frames'
          ? 'font-sans text-[16px] leading-6 font-semibold text-white'
          : 'px-1 text-[15px] font-semibold text-white'
      }
    >
      {variant === 'frames'
        ? `Select Start/End frame image (${selected.size}/${frameLimit})`
        : historyTitle}
    </h2>
  );
  const content = (
    <div
      role={embedded ? undefined : 'dialog'}
      aria-label={
        embedded
          ? undefined
          : variant === 'frames'
            ? 'Select Start/End frame image'
            : 'Image history'
      }
      aria-modal={embedded ? undefined : 'true'}
      data-testid="image-history"
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : mobileFrames
            ? 'fixed top-1/2 left-1/2 z-50 flex h-[calc(100dvh-32px)] max-h-[min(720px,calc(100dvh-32px-env(safe-area-inset-top)-env(safe-area-inset-bottom)))] w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-[#d3edf8]/[0.11] bg-[#121314] font-sans shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)] outline-none mt-[calc((env(safe-area-inset-top)-env(safe-area-inset-bottom))/2)]'
          : variant === 'frames'
            ? 'absolute top-0 right-2 -bottom-2 left-0 z-20 flex max-w-[800px] flex-col rounded-[20px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]'
            : 'absolute top-2 bottom-2 left-2 z-20 flex w-[min(800px,calc(100%-16px))] flex-col rounded-[20px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]'
      }
    >
      <input
        ref={fileRef}
        type="file"
        // 视频档收 fal 端点吃得下的三种容器(与资产库上传口白名单一致)。
        accept={
          videoOnly
            ? 'video/mp4,video/quicktime,video/webm'
            : audioOnly
              ? 'audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/webm,.mp3,.wav,.m4a'
              : 'image/*'
        }
        multiple
        className="hidden"
        onChange={async (event) => {
          await handleUploadFiles(event.target.files);
          event.target.value = '';
        }}
      />

      {!embedded && (
        <div
          className={
            variant === 'frames'
              ? 'flex h-14 shrink-0 items-center px-[19px]'
              : 'flex items-center px-3 pt-3'
          }
        >
          {mobileFrames ? <Dialog.Title asChild>{title}</Dialog.Title> : title}
          <button
            type="button"
            onClick={onClose}
            aria-label={variant === 'frames' ? 'Close' : 'Close image history'}
            data-testid="image-history-close"
            className={`ml-auto flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[8px] transition-colors hover:bg-white/5 ${mobileFrames ? 'text-[#696e77]' : 'text-[#9ba1a6]'}`}
          >
            {mobileFrames ? <OaClose size={20} /> : <X size={16} />}
          </button>
        </div>
      )}

      <div
        className={
          variant === 'frames'
            ? `mx-3 mt-2 flex gap-[2px] self-start rounded-full ${mobileFrames ? 'border border-[#d6e1ff]/[0.02] bg-[#d3edf8]/[0.11]' : 'bg-white/10 p-[2px]'}`
            : 'mx-3 mt-3 flex gap-[2px] self-start rounded-full border border-white/[0.02] bg-white/10 p-[2px]'
        }
      >
        {visibleTabs.map((entry) => (
          <button
            key={entry}
            type="button"
            onClick={() => setTab(entry)}
            data-testid={`image-history-tab-${entry.toLowerCase()}`}
            className={`${mobileFrames ? 'h-8 px-[10px] text-[12px] leading-4 tracking-[0.05px]' : 'h-[30px] px-3 text-[13px]'} cursor-pointer rounded-full transition-colors ${
              tab === entry
                ? `${mobileFrames ? 'bg-white' : 'bg-[#edeef0]'} font-semibold text-[#111113]`
                : mobileFrames ? 'font-medium text-[#b0b4ba] hover:text-white' : 'font-semibold text-[#9ba1a6] hover:text-white'
            }`}
          >
            {entry}
          </button>
        ))}
      </div>

      {uploadError && (
        <p
          aria-live="polite"
          data-testid="image-history-error"
          className="px-4 pt-2 text-[12px] text-[#ff6b81]"
        >
          {uploadError}
        </p>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="@container mt-4 min-h-0 flex-1 overflow-y-auto px-3 pb-3"
      >
        <div className="grid grid-cols-3 content-start gap-1 @md:grid-cols-4 @xl:grid-cols-5 @2xl:grid-cols-6">
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            data-testid="image-history-upload"
            style={
              variant === 'frames'
                ? { aspectRatio: 'auto', height: 'calc((100cqw - 8px) / 3)' }
                : undefined
            }
            className="col-span-2 flex aspect-[2/1] cursor-pointer flex-col items-center justify-center gap-3 rounded-[12px] bg-[#ddeaf8]/[0.08] transition-colors hover:bg-[#ddeaf8]/[0.12] disabled:cursor-default disabled:opacity-60"
          >
            <span className={variant === 'frames' ? "flex size-[38px] items-center justify-center rounded-[80px] border border-white/10 bg-[#ddeaf8]/[0.08] text-[#b0b4ba] shadow-[inset_0_-2px_8px_rgba(217,237,255,0.25),inset_0_2px_6px_rgba(217,237,255,0.25)]" : "flex size-9 items-center justify-center rounded-full bg-white/10 text-[#c3c8cc]"}>
              {variant === 'frames' ? <OaDownload size={16} /> : <Upload size={16} />}
            </span>
            <span className={mobileFrames ? 'text-[12px] leading-4 font-semibold tracking-[0.05px] text-[#b0b4ba]' : 'text-[12px] text-[#9ba1a6]'}>
              {uploading
                ? 'Uploading…'
                : videoOnly
                  ? 'Upload Videos'
                  : audioOnly
                    ? 'Upload Audio'
                    : 'Upload Images'}
            </span>
          </button>

          {busy &&
            entries.length === 0 &&
            Array.from({ length: 10 }).map((_, index) => (
              <span
                key={index}
                aria-hidden
                className="aspect-square animate-pulse rounded-[12px] bg-white/[0.05]"
              />
            ))}

          {entries.map((entry, index) => {
            const isSelected = isPicked(entry);
            /*
             * 一格两钮:点选与放大镜必须都是真按钮,而 button 不能嵌 button,
             * 所以格子本体是 div,点选钮以 absolute inset-0 铺满垫底,放大镜
             * 浮在角上(hover / 键盘聚焦时可见)。
             */
            return (
              <div
                key={entry.id}
                className="group relative aspect-square overflow-hidden rounded-[12px]"
              >
                {/*
                  三种画法,与资产库的卡同源:音频没有画面(给文字卡)、视频
                  在缺缩略图时拿原件抽首帧(`thumb_r2_key` 至今无写入方)、
                  其余走 <Image>。
                */}
                {entry.kind === 'audio' ? (
                  /*
                   * 上压一层淡波形插画,标题两行,左下 `00:06` 时长角标(mm:ss)。
                   * 没有时长的旧资产退回写 `audio`。
                   */
                  <div className="relative flex size-full flex-col justify-between overflow-hidden bg-[linear-gradient(160deg,#1a1113,#101112)] p-2.5">
                    <Image
                      src={AUDIO_UPLOAD_COVER_IMAGE}
                      alt=""
                      fill
                      unoptimized
                      aria-hidden
                      sizes="126px"
                      className="object-cover opacity-30"
                    />
                    <p className="relative line-clamp-2 text-[11px] leading-snug font-medium text-[#edeef0]">
                      {entry.label}
                    </p>
                    <span className="relative flex items-center gap-1 text-[11px] font-medium text-[#edeef0]">
                      <AudioLines size={12} />
                      {typeof entry.durationMs === 'number' && entry.durationMs > 0
                        ? clockLabel(entry.durationMs)
                        : 'audio'}
                    </span>
                  </div>
                ) : entry.kind === 'video' && !entry.hasThumb ? (
                  /*
                   * 视频封面走**边缘取帧**,不摆 `<video>`(2026-08-17 线上
                   * 实测修正):22 个格子各挂一个 <video> 去拉整段 mp4,全部
                   * 卡在 `readyState=0`,屏幕上一片黑。`#t=0.1` 也救不回来 ——
                   * 浏览器要 seek 就得先把文件拉到。见 videoFrameUrl 的头注。
                   * 取帧冷缓存那几秒铺骨架,黑格子会被读成「没内容」。
                   */
                  <VideoCoverImage src={videoFrameUrl(entry.url, 256)} />
                ) : (
                  <Image
                    src={entry.thumbSrc}
                    alt=""
                    fill
                    sizes="126px"
                    unoptimized
                    className="object-cover"
                  />
                )}
                <button
                  type="button"
                  onClick={() =>
                    mode === 'multi'
                      ? onToggle?.({
                          id: entry.id,
                          url: entry.url,
                          thumbUrl: entry.thumbSrc,
                        })
                      : onPick(entry.url)
                  }
                  aria-label={
                    mode === 'multi'
                      ? `${isSelected ? 'Deselect' : 'Select'} ${entry.label}`
                      : `Use ${entry.label}`
                  }
                  aria-pressed={isSelected}
                  data-testid="image-history-item"
                  className="absolute inset-0 cursor-pointer"
                />
                {/*
                 * 勾选框在亮图上认不出来。它在点选钮**之上**但 pointer-events-none,
                 * 不挡点击。
                 */}
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 z-[1] bg-black/30"
                />
                {/*
                 * 而不是 button —— 整格已经是一个点选钮,button 不能嵌 button,
                 * 而这个框的点击语义与整格完全相同。
                 */}
                {showChecks && (
                <span
                  aria-hidden
                  className={`pointer-events-none absolute top-[6px] left-[6px] z-[2] flex size-[18px] items-center justify-center rounded-[6px] border-2 ${
                    isSelected
                      ? 'border-[#fb23c2] bg-[#fb23c2] text-white'
                      : 'border-white/60 bg-white/15'
                  }`}
                >
                  {isSelected && <Check size={11} strokeWidth={3} />}
                </span>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewIndex(index)}
                  aria-label={`Preview ${entry.label}`}
                  data-testid="image-history-zoom"
                  className="absolute top-2 right-2 z-20 flex size-7 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                >
                  <ZoomIn size={14} />
                </button>
                {isSelected && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 z-[3] rounded-[12px] border-2 border-[#ff3bcd]"
                  />
                )}
              </div>
            );
          })}
        </div>

        {!busy && entries.length === 0 && !errorText && !unauthenticated && (
          <p
            data-testid="image-history-empty"
            className={
              variant === 'frames'
                ? `mt-[52px] px-12 text-[14px] leading-5 ${mobileFrames ? 'text-[#43484e]' : 'text-[#696e77]'}`
                : 'mt-16 text-center text-[13px] text-[#9ba1a6]'
            }
          >
            {variant === 'frames'
              ? {
                  Creations:
                    'No generated images yet. Create some images to get started.',
                  Uploads:
                    'No uploaded images yet. Upload some images to get started.',
                  Favorites:
                    'No favorite images yet. Star some images to add them to favorites.',
                }[tab]
              : tab === 'Uploads' && videoOnly
                ? 'No uploads yet. Videos you upload will show up here.'
                : tab === 'Uploads' && audioOnly
                  ?
                    'No uploaded audio yet. Upload some audio files to get started.'
                  : tab === 'Favorites' && audioOnly
                    ? 'No favorite audio yet. Star some audio files to add them to favorites.'
                    : EMPTY_COPY[tab]}
          </p>
        )}

        {unauthenticated && (
          <p className="mt-16 text-center text-[13px] text-[#9ba1a6]">
            登录后查看历史素材
          </p>
        )}

        {errorText && !unauthenticated && (
          <div
            aria-live="polite"
            className="mt-16 flex flex-col items-center gap-2"
          >
            <p className="text-[13px] text-[#ff6b81]">{errorText}</p>
            <button
              type="button"
              data-testid="image-history-retry"
              onClick={() =>
                uploadHistoryActive
                  ? void uploads.refresh()
                  : void library.refresh()
              }
              className="cursor-pointer rounded-full bg-white/10 px-3 py-1 text-[12px] font-semibold text-white transition-colors hover:bg-white/15"
            >
              重试
            </button>
          </div>
        )}
      </div>

      {mobileFrames && (
        <div className="shrink-0 px-3 pb-2 pt-3">
          <button
            type="button"
            disabled={selected.size === 0 || uploading}
            onClick={onClose}
            className="flex h-12 w-full cursor-pointer items-center justify-center rounded-[10px] bg-[#fb23c2] text-[12px] leading-[18px] font-medium text-white hover:bg-[#d91ba8] disabled:cursor-not-allowed disabled:bg-[#ddeaf8]/[0.08] disabled:text-[#d9edff]/[0.36]"
          >
            Confirm
          </button>
        </div>
      )}

      {preview && (
        <div
          data-testid="image-history-lightbox"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90"
          onClick={() => setPreviewIndex(null)}
        >
          <div
            className="relative h-[92vh] w-[92vw]"
            onClick={(event) => event.stopPropagation()}
          >
            <Image
              src={preview.url}
              alt={preview.label}
              fill
              unoptimized
              className="object-contain"
            />
          </div>
          <button
            type="button"
            aria-label="Close preview"
            data-testid="image-history-lightbox-close"
            onClick={() => setPreviewIndex(null)}
            className="absolute top-4 right-4 flex size-9 cursor-pointer items-center justify-center rounded-[8px] bg-white/10 text-white transition-colors hover:bg-white/20"
          >
            <X size={16} />
          </button>
          <button
            type="button"
            aria-label="Previous image"
            data-testid="image-history-lightbox-prev"
            disabled={previewIndex === 0}
            onClick={(event) => {
              event.stopPropagation();
              setPreviewIndex((index) =>
                index !== null && index > 0 ? index - 1 : index
              );
            }}
            className="absolute top-1/2 left-4 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[8px] bg-white/10 text-white transition-colors hover:bg-white/20 disabled:cursor-default disabled:opacity-35"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            aria-label="Next image"
            data-testid="image-history-lightbox-next"
            disabled={previewIndex === entries.length - 1}
            onClick={(event) => {
              event.stopPropagation();
              setPreviewIndex((index) =>
                index !== null && index < entries.length - 1 ? index + 1 : index
              );
            }}
            className="absolute top-1/2 right-4 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[8px] bg-white/10 text-white transition-colors hover:bg-white/20 disabled:cursor-default disabled:opacity-35"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
  if (!mobileFrames) return content;
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[#09090a]/70 backdrop-blur-[8px]" />
        <Dialog.Content
          asChild
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => { if (previewIndex !== null) event.preventDefault(); }}
        >
          {content}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
