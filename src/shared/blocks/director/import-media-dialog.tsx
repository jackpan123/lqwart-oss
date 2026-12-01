'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Image from 'next/image';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Video,
  X,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';

import { VideoCoverImage } from '@/shared/blocks/image-suite/asset-card';
import { videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';
import { appendUploadFiles } from '@/shared/blocks/image-suite/upload-duration';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';
import {
  ASSET_UPLOAD_ACCEPTED_TYPES,
  ASSET_UPLOAD_ACCEPTED_VIDEO_TYPES,
  ASSET_UPLOAD_MAX_FILES,
} from '@/shared/contracts/asset-uploads';
import { useAssetLibrary } from '@/shared/hooks/use-asset-library';

import {
  IMPORT_PANEL_SKIN,
  ImportGridFrame,
  ImportTabPills,
  ImportUploadTile,
} from './import-panel-parts';
import { useDirectorStoryResources } from './use-director-resources';

export type ImportMediaType = 'image' | 'video';

/**
 * 交给宿主的一条选中项。
 *
 * 两种宿主语义各取所需,所以四个字段一个都不能省:
 * - 「挂到某个镜头」(Shot view / Scene view / 版本墙)只用 `url` + `type`
 *   调 `addVersionFromUrl()`,不碰新表 —— 它本来就挂上了,天然在资源池里;
 * - 「入池」(右栏 Media 面板底栏)用 `assetId` 调
 *   `POST /api/director/stories/[id]/resources` 的 `{action:'import'}`。
 *
 * **这是对外契约,四个宿主都在用,不许变。**
 */
export interface ImportMediaItem {
  /** `media_asset` 主键。仅 shotReplacementStoryId 模式可为项目资源 ID，宿主只消费 URL。 */
  assetId: string;
  /** 原件公开 URL(不是缩略图:缩略图分辨率喂不动下游)。 */
  url: string;
  /**
   * 缩略图;**没有就是 `null`**(消费方自己按类型兜底:image 退原件、video 走
   * 边缘取帧)。这一版直接来自资产库列表项的 nullable `thumbUrl` —— 上一版是
   * 内嵌组件先把 `thumbUrl ?? url` 合并过一道,这里只能靠「两者相等即无缩略图」
   * 反推。网格归我们自己画之后那条推断连同它的误判风险一起没了。
   */
  thumbnailUrl: string | null;
  type: ImportMediaType;
}

const TABS = ['Creations', 'Uploads', 'Favorites'] as const;
type HistoryTab = (typeof TABS)[number];

const MEDIA_LABEL: Record<ImportMediaType, string> = {
  image: 'Images',
  video: 'Video',
};

const MEDIA_ICON: Record<ImportMediaType, LucideIcon> = {
  image: ImageIcon,
  video: Video,
};

/**
 * `<p> 253x16 "Upload Videos"`);图片档的 `Upload Images` 是按同一句式推的,
 */
const MEDIA_UPLOAD_LABEL: Record<ImportMediaType, string> = {
  image: 'Upload Images',
  video: 'Upload Videos',
};

/**
 * 文件选择器的 `accept` **从契约常量拼**,不手写第二份白名单:服务端
 * (`/api/assets/upload`)拿同两个数组做闸,手写一份迟早与它漂开 —— 漂开的
 * 症状是「选得中、传上去被 `invalid_type` 静默跳过」。
 */
const MEDIA_ACCEPT: Record<ImportMediaType, string> = {
  image: ASSET_UPLOAD_ACCEPTED_TYPES.join(','),
  video: ASSET_UPLOAD_ACCEPTED_VIDEO_TYPES.join(','),
};

/** 一页拉多少。60 = 资产库契约的 `ASSET_PAGE_SIZE_MAX`。 */
const PAGE_SIZE = 60;

/** 距底不足此值就翻下一页;取两行格子的高度,滚到边前数据已在路上。 */
const LOAD_MORE_THRESHOLD_PX = 280;

const EMPTY_COPY: Record<HistoryTab, Record<ImportMediaType, string>> = {
  Creations: {
    image: 'No creations yet. Generate an image and it will show up here.',
    video: 'No creations yet. Generate a video and it will show up here.',
  },
  Uploads: {
    image: 'No uploads yet. Images you upload will show up here.',
    video: 'No uploads yet. Videos you upload will show up here.',
  },
  Favorites: {
    image: 'No favourite images yet. Star an image to keep it here.',
    video: 'No favourite videos yet. Star a video to keep it here.',
  },
};

/** 网格里的一格(三个页签同一种渲染单元)。 */
interface GridEntry {
  id: string;
  /** 缩略格渲染源(资产有缩略图就用缩略图)。 */
  thumbSrc: string;
  /** 点选带走的原件 URL + 灯箱预览源。 */
  url: string;
  /** 真·缩略图,没有就是 null(直接交给 `ImportMediaItem.thumbnailUrl`)。 */
  thumbUrl: string | null;
  label: string;
  kind: AssetLibraryItem['kind'];
}

/**
 * **对外契约,四个宿主(右栏 Media 面板 / Shot view / Scene view / 版本墙)
 * 都在用,不许变。**
 */
interface ImportMediaDialogProps {
  /** Only URL-based shot replacement: includes existing project media. */
  shotReplacementStoryId?: string;
  translate?: (key: string, values?: Record<string, string | number>) => string;
  /** 关弹层。 */
  onClose: () => void;
  /**
   * 交货。宿主决定挂镜头还是入池；项目资源模式仅用于按 URL 挂镜头。
   *
   * 返回 Promise 时会被 await:期间按钮转成 `Adding…` 且不可再点(入池是一次
   * 网络往返,没有这个态用户会连点两下 → 同一批 assetId 提交两遍)。**抛错
   * 就不关弹层** —— 关了用户连重选的机会都没有,报错由宿主吐 toast。
   */
  onSelect: (items: ImportMediaItem[]) => void | Promise<void>;
  /** 打开时选中哪张媒体类型卡。Director 的入口全传 `'video'`。 */
  defaultMediaType?: ImportMediaType;
  videoFirst?: boolean;
  /**
   * 最多选几条。`1`(缺省)= 点一下即交货并关闭;`>1` = 多选 + 底部条。
   * 满了之后再点新格子**不收**(不做「挤掉最早那条」),与底部条许诺的数一致。
   */
  max?: number;
}

export function ImportMediaDialog({
  open,
  ...rest
}: ImportMediaDialogProps & { open: boolean }) {
  /*
   * 壳与面板拆两层,**这不是风格问题**:面板里挂着 `useAssetLibrary`,它一挂载
   * 就发请求。四个宿主都是常驻渲染 `<ImportMediaDialog open={false}>` 的,hook
   * 写在同一个组件里 = Director 一进来就凭空多四次资产库拉取(还各带一次冷启
   * 重试链)。关着的时候整棵子树不存在,顺带把「每次打开回到初始态」变成
   * 挂载即初始 —— 不需要那条 `useEffect(() => reset(), [open])`。
   */
  if (!open) return null;
  return <ImportMediaPanel {...rest} />;
}

function ImportMediaPanel({
  onClose,
  onSelect,
  defaultMediaType = 'image',
  videoFirst = false,
  max = 1,
  translate,
  shotReplacementStoryId,
}: ImportMediaDialogProps) {
  const copy = (
    key: string,
    fallback: string,
    values?: Record<string, string | number>
  ) => translate?.(key, values) ?? fallback;
  const limit = Math.max(1, Math.floor(max));
  const titleId = useId();
  const [mediaType, setMediaType] = useState<ImportMediaType>(defaultMediaType);
  const [tab, setTab] = useState<HistoryTab>('Creations');
  const [chosen, setChosen] = useState<ImportMediaItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  /** 灯箱:当前列表里的下标;null = 关。 */
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  /**
   * 直传的一句话状态,成功/失败共用一行(失败标红)。传成功的那几条现在会真的
   * 出现在网格里(下面 `uploadFiles` 末尾会把页签切到 Uploads 并刷新),所以这
   * 一行主要是替**部分失败**说话:服务端逐文件跳过(类型/体积/字节读不动)是
   * 200 + 少几条,不是错误响应 —— 少的那几条不说出来,用户以为全传上去了。
   */
  const [uploadNote, setUploadNote] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /*
   * 「这只面板还在吗」。上传/交货是几秒的网络往返,这期间用户完全可能按
   * Escape 或点遮罩把它关掉(关掉 = 本组件卸载)。回调里不看这只 ref 的话:
   * 传完 → 面板早没了 → `submit()` 照样把这份媒体交给宿主,用户眼里就是
   * 「关掉之后凭空多出一条」。
   */
  const mountedRef = useRef(true);
  const uploadController = useRef<AbortController | null>(null);
  useEffect(() => {
    /*
     * 进来先置 true:StrictMode 的开发双挂载是「挂载 → 清理 → 再挂载」,
     * 只写 cleanup 的话第二次挂载后这只 ref 永远停在 false —— 上传成功了却
     * 一律被当成「面板已关」丢掉,而且只在开发态复现。
     */
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadController.current?.abort();
    };
  }, []);
  /*
   * 交货闸走 ref 而不是只看 `submitting`:`setSubmitting(true)` 要等下一次提交
   * 才生效,同一 tick 内的第二次点击(`max=1` 档尤其容易 —— 手快点了两个格子)
   * 读到的还是 false,于是同一批 assetId 会被提交两遍。ref 是同步的。
   */
  const submittingRef = useRef(false);

  /*
   * `kind` 单值下推的理由见头注;`favorite` 关掉时必须是 `undefined` 不是 false。
   */
  const library = useAssetLibrary({
    limit: PAGE_SIZE,
    kind: mediaType,
    favorite: tab === 'Favorites' ? true : undefined,
    ...(tab === 'Uploads' ? { scope: 'upload' as const } : {}),
  });

  /*
   * 服务端已经按 kind 过滤过(单值下推),这里不再前端 filter —— 再滤一道只会
   * 在契约加了新 kind 时静默吞行。
   */
  const project = useDirectorStoryResources(
    shotReplacementStoryId ?? null,
    [mediaType],
    Boolean(shotReplacementStoryId)
  );
  const projectEntries: GridEntry[] = project.resources
    .filter(
      (item) =>
        item.status === 'completed' &&
        item.url &&
        item.kind === mediaType &&
        tab !== 'Favorites' &&
        (tab === 'Uploads'
          ? item.source === 'uploaded'
          : item.source === 'generated')
    )
    .map((item) => ({
      id: item.id,
      thumbSrc: item.thumbnailUrl ?? item.url!,
      url: item.url!,
      thumbUrl: item.thumbnailUrl,
      label: item.prompt || item.title || item.kind,
      kind: item.kind,
    }));
  const libraryEntries: GridEntry[] = library.items.map((item) => ({
    id: item.id,
    thumbSrc: item.thumbUrl ?? item.url,
    url: item.url,
    thumbUrl: item.thumbUrl,
    label: item.prompt || item.kind,
    kind: item.kind,
  }));

  const seenUrls = new Set<string>();
  const entries = [...projectEntries, ...libraryEntries].filter((item) => {
    if (seenUrls.has(item.url)) return false;
    seenUrls.add(item.url);
    return true;
  });

  const chosenIds = new Set(chosen.map((item) => item.assetId));
  const preview =
    previewIndex !== null ? (entries[previewIndex] ?? null) : null;

  /*
   * 切媒体类型即清空选择。两档的 kind 不相交,切过去之后旧选中项在网格里一个都
   * 看不见,底部条却还在数它们 —— 那是在**撒谎**。灯箱下标同理会指到别的资产上。
   */
  useEffect(() => {
    setChosen([]);
    setPreviewIndex(null);
    /* 上一档那句「上传了 2 个」在这一档是句错话,一起清掉。 */
    setUploadNote(null);
  }, [mediaType]);

  /*
   * 再去 Favorites 挑一条,底栏数 3)。下标不清则会指到另一份列表的同位置上。
   */
  useEffect(() => {
    setPreviewIndex(null);
  }, [tab]);

  /*
   * Escape / 方向键。网格是自己的了,顺序也就自己说了算:灯箱开着先关灯箱,
   * 否则关弹层。监听挂 document —— 弹层不是焦点陷阱,焦点大概率还停在触发钮上。
   *
   * ⚠️ **不要写成「全站只此一处」** —— 那是假的。`director-timeline.tsx` 也在
   * document 上挂了一条 keydown(只守 `isTypingTarget`,不看有没有弹层开着),
   * 而**同一个节点上的两条监听之间 `stopPropagation()` 是拦不住彼此的**
   * (那要 `stopImmediatePropagation`)。所以今天弹层开着按 ← / →,时间线的
   * 播放头也跟着挪;按 Esc,时间线的选中/菜单/裁剪面板一起被清。
   *
   * 这是**上一版就有的**行为(上一版这条链在 `ImageHistoryDialog` 里,同样是
   * document 裸监听),不是本批引入的回归 —— 但也别假装已经解决了。真要收口
   * 二选一:这里改 `stopImmediatePropagation()`(会连带压掉同节点其它监听,
   * 先确认没有第三方必须收到 Esc),或给 timeline 那条加一条「有 `[role=dialog]`
   * 就 return」的守卫。
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (previewIndex !== null) {
          setPreviewIndex(null);
          return;
        }
        /* 交货在飞的时候不许关:关了那次 await 的结果就没人接了。 */
        if (!submittingRef.current) onClose();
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
  }, [previewIndex, entries.length, onClose]);

  /** 滚动翻页。onScroll 而不是 IntersectionObserver:一个滚动容器,够用。 */
  const handleScroll = () => {
    const node = scrollRef.current;
    if (!node) return;
    const remaining = node.scrollHeight - node.scrollTop - node.clientHeight;
    if (remaining < LOAD_MORE_THRESHOLD_PX && library.canLoadMore) {
      void library.loadMore();
    }
  };

  const submit = async (items: ImportMediaItem[]) => {
    if (items.length === 0 || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await onSelect(items);
      onClose();
    } catch {
      /* 宿主报错;弹层留着,选中项也留着,用户可以直接重试。 */
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const pick = (entry: GridEntry) => {
    const item: ImportMediaItem = {
      assetId: entry.id,
      url: entry.url,
      thumbnailUrl: entry.thumbUrl,
      /*
       * 类型信资产自己的 kind,不信当前档:两者在正常路径上恒等(kind 已下推到
       * 服务端),但信 kind 的那一版在契约变动时不会悄悄把类型说错。
       */
      type: entry.kind === 'video' ? 'video' : 'image',
    };
    if (limit === 1) {
      void submit([item]);
      return;
    }
    setChosen((prev) => {
      if (prev.some((picked) => picked.assetId === item.assetId)) {
        return prev.filter((picked) => picked.assetId !== item.assetId);
      }
      return prev.length >= limit ? prev : [...prev, item];
    });
  };

  /**
   * 走 `/api/assets/upload`(**不是** `/api/storage/upload-image`):只有这一条
   * 落 `media_asset` 行、`source='upload'`,响应 `items` 是完整的资产库列表项,
   * `id` 就是入池端点要的 assetId。走另一条的话:传成功、不报错、Creations 里
   * 没有、Uploads 里也没有、更没有 assetId 可提交 —— 一颗按下去什么都不会发生
   * 的钮。文件从 `onChange` 里就复制成 `File[]` 传进来:那边随后要清
   * `input.value`,而 `FileList` 是活视图,清完再读会空手。
   */
  const uploadFiles = async (files: File[]) => {
    if (files.length === 0 || uploading || submittingRef.current) return;
    /*
     * 一次能传几个受两条闸:服务端 `ASSET_UPLOAD_MAX_FILES`(超了整批 400,
     * 不是部分成功),以及底部条许诺的 `limit`(多传的也塞不进选择集)。
     * 单选档恒 1。
     */
    const room =
      limit === 1 ? 1 : Math.min(limit - chosen.length, ASSET_UPLOAD_MAX_FILES);
    if (room <= 0) {
      setUploadNote({
        text: copy('limit', `You can add at most ${limit} items.`, {
          count: limit,
        }),
        error: true,
      });
      return;
    }
    const batch = files.slice(0, room);
    setUploading(true);
    setUploadNote(null);
    const controller = new AbortController();
    uploadController.current = controller;
    const timeout = setTimeout(() => controller.abort(), 120_000);
    try {
      const form = new FormData();
      /* 视频的时长在这里探(浏览器才探得出),随表单带上;图片探不到、不带。 */
      await appendUploadFiles(form, batch);
      const res = await fetch('/api/assets/upload', {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
      const payload = (await res.json().catch(() => null)) as {
        success?: boolean;
        data?: { items?: AssetLibraryItem[] };
      } | null;
      /* 失败信封(`{success:false}`)与网络失手在这里同形:都得空列表。 */
      const uploaded: AssetLibraryItem[] =
        (payload?.success && payload.data?.items) || [];
      const items: ImportMediaItem[] = uploaded.map(
        (item): ImportMediaItem => ({
          assetId: item.id,
          url: item.url,
          thumbnailUrl: item.thumbUrl,
          /*
           * 类型信服务端回的 kind,不信当前档:上传口的白名单只有图与视频两类,
           * 但「在 Images 档挑了个 mp4」这种事(某些系统的文件框可以绕过
           * accept)只有 kind 认得出来。
           */
          type: item.kind === 'video' ? 'video' : 'image',
        })
      );
      /* 见 mountedRef 的头注:传的这几秒里面板被关掉了就到此为止。 */
      if (!mountedRef.current) return;
      if (items.length === 0) {
        setUploadNote({
          text:
            mediaType === 'video'
              ? copy(
                  'uploadFailed',
                  'Upload failed — please try another video.'
                )
              : copy(
                  'uploadFailed',
                  'Upload failed — please try another image.'
                ),
          error: true,
        });
        return;
      }
      if (limit === 1) {
        void submit([items[0]]);
        return;
      }
      /*
       * 多选档:并进选择集。**用函数式更新** —— 上传在飞的这几秒里用户还能点
       * 网格里的格子,闭包里的 `chosen` 会是旧的。同 assetId 不重复入列(同用户
       * 重传同一份字节会被 (userId,md5) 去重成同一行)。
       */
      setChosen((prev) => {
        const merged = [...prev];
        for (const item of items) {
          if (merged.length >= limit) break;
          if (!merged.some((picked) => picked.assetId === item.assetId)) {
            merged.push(item);
          }
        }
        return merged;
      });
      /*
       * 让刚落库的那几条**在网格里真的看得见**:Creations 档的 scope 是 `all`,
       * 而 `all` 在 scopePredicate 里恒等于 **notUpload** —— 刚落的这条
       * `source='upload'` 按定义不在当前页。已经在 Uploads 就只刷新;不在就切
       * 过去(切页签会让 filterKey 变,hook 自己重取,再 refresh 一次是白发一个
       * 请求 —— 那次请求还带着旧 queryString)。
       */
      if (tab === 'Uploads') void library.refresh();
      else setTab('Uploads');
      const missing = batch.length - items.length;
      const noun = items.length === 1 ? 'file' : 'files';
      const added = copy('uploaded', `Uploaded ${items.length} ${noun}.`, {
        count: items.length,
      });
      setUploadNote({
        text:
          missing > 0
            ? `${added} ${copy('uploadMissing', `${missing} could not be uploaded.`, { count: missing })}`
            : added,
        error: false,
      });
    } catch {
      if (!mountedRef.current) return;
      setUploadNote({
        text:
          mediaType === 'video'
            ? copy('uploadFailed', 'Upload failed — please try another video.')
            : copy('uploadFailed', 'Upload failed — please try another image.'),
        error: true,
      });
    } finally {
      clearTimeout(timeout);
      if (uploadController.current === controller)
        uploadController.current = null;
      if (mountedRef.current) setUploading(false);
    }
  };

  const order: ImportMediaType[] = videoFirst
    ? ['video', 'image']
    : ['image', 'video'];

  return (
    /*
     * 遮罩带 `data-agent-overlay`、面板带 `role="dialog"`:两者都是**功能性记号**,
     * 不是装饰。`director-floating-composer.tsx` 的「点外面就收起」判据
     * (OVERLAY_SELECTOR)靠它们把「点在这只弹层上」认出来 —— 面板内的点击被
     * `[role="dialog"]` 认走,点在遮罩空白处只有 `data-agent-overlay` 认得。
     *
     * z-[70]:Director 控制台是 `fixed inset-0 z-50` 的全屏工作区,里面的菜单/
     * 抽屉在 z-[60]~z-[65],本弹层必须压过它们;灯箱的 z-50 是**本遮罩层叠上下文
     * 里**的 50,照样浮在面板之上。
     **/
    <div
      data-agent-overlay
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#090a0a]/60"
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      {/*
       * 面板。实测:860×702.391(= 80vh)、r20、bg #1b1d1f、border 1px
       * #d6e1ff/.12、shadow `0 9px 64px rgba(0,0,0,0.45)`。
       * 上一版这里的阴影 alpha 写的是 0.6 —— 差的就是这一位。
       */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="director-import-media"
        /*
         * 壳皮那半段搬进了 `import-panel-parts.tsx` 的 `IMPORT_PANEL_SKIN`
         *   flex h-[80vh] w-[min(860px,calc(100vw-64px))] flex-col
         *   overflow-hidden rounded-[20px] border border-[#d6e1ff]/[0.12]
         *   bg-[#1b1d1f] shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]
         */
        className={`flex h-[80vh] w-[min(860px,calc(100vw-64px))] flex-col ${IMPORT_PANEL_SKIN}`}
      >
        {/*
         * 直传的文件框。`accept` 与 `multiple` 都跟当前档走;`onChange` 里先把
         * FileList 复制成数组再清 `value`(清完那个活视图就空了),清 value 是
         * 为了「同一个文件连传两次」也能触发 change。
         */}
        <input
          ref={fileRef}
          type="file"
          accept={MEDIA_ACCEPT[mediaType]}
          multiple={limit > 1}
          className="hidden"
          data-testid="director-import-media-file"
          onChange={(event) => {
            const picked = event.target.files;
            const files: File[] = picked ? Array.from(picked) : [];
            event.target.value = '';
            void uploadFiles(files);
          }}
        />

        {/*
         * 56 不是写死的高度,是「40px 关闭钮 + py-2」撑出来的 —— 别改成 h-14
         * 再把 padding 调回去,那样标题的垂直位置会差 4px。
         * `Upload Videos` 是多出来的,已撤。
         */}
        <div className="flex shrink-0 items-center px-5 py-2">
          {/*
           * 标题实测:`flex-1 text-base font-semibold leading-6`、白色、
           * letterSpacing **normal**(上一版多写了 `tracking-[-0.1px]`)。
           * flex-1 是它自己的类,不是靠 ml-auto 把钮推到右边。
           */}
          <h2
            id={titleId}
            className="flex-1 text-[16px] leading-6 font-semibold text-white"
          >
            {copy('title', 'Select images or video')}
          </h2>
          <button
            type="button"
            aria-label={copy('close', 'Close')}
            onClick={onClose}
            data-testid="director-import-media-close"
            className="flex size-10 cursor-pointer items-center justify-center rounded-[12px] text-[#696e77] transition-colors hover:bg-[#ddeaf8]/[0.08]"
          >
            <X size={20} />
          </button>
        </div>

        {/*
         * 内容层。实测:858×644、`flex flex-1 flex-col gap-5 overflow-hidden
         * px-2 pb-2`(gap 20px、padding 0 8px 8px)。类型条与内容列之间那 20px
         * 是这一层的 gap,不是谁的 margin。
         */}
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-hidden px-2 pb-2">
          {/*
           * 类型条的**外层胶囊容器** —— 上一版整层缺失(直接摆了两颗钮)。
           * r16)、bg rgb(31,34,36)=#1f2224、border 1px rgba(214,225,255,.02)。
           * 高度 68 = 58(钮)+ 4 + 4 + 1 + 1,同样不是写死的。
           */}
          <div className="flex shrink-0 gap-0.5 rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#1f2224] p-1">
            {order.map((entry) => {
              const Icon = MEDIA_ICON[entry];
              const active = mediaType === entry;
              return (
                /*
                 * 类型钮实测:415×58、`flex flex-1 items-center gap-3 rounded-xl
                 * p-3`(r12、padding 12、gap 12)—— **左对齐,没有 justify-center**。
                 * 选中:border rgba(255,36,197,.98) + bg rgba(252,2,165,.19);
                 * 未选:border **transparent**、**没有底色**,hover 才有
                 * background-neutral-soft。上一版未选态多画了一圈 #d6e1ff/.12 的
                 * 边和一层 #ddeaf8/.08 的底,把「哪个被选中」削平了。
                 * 高度 58 = 32(图标)+ 12×2 + 1×2,不写 h-。
                 */
                <button
                  key={entry}
                  type="button"
                  aria-pressed={active}
                  data-testid={`director-import-media-type-${entry}`}
                  onClick={() => setMediaType(entry)}
                  className={`flex flex-1 cursor-pointer items-center gap-3 overflow-hidden rounded-[12px] border p-3 transition-colors ${
                    active
                      ? 'border-[#ff24c5]/[0.98] bg-[#fc02a5]/[0.19]'
                      : 'border-transparent hover:bg-[#ddeaf8]/[0.08]'
                  }`}
                >
                  {/*
                   * **我们不热链外站**,贴图本批也不转存(见头注 ②),所以容器
                   */}
                  <span className="relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-[#ddeaf8]/[0.08] text-[#b0b4ba]">
                    <Icon size={16} />
                  </span>
                  {/*
                   * 文字实测:13px / **行高 20** / semibold,**两态都是白色**
                   * (上一版未选态写成了 #b0b4ba,行高 19.5)。
                   */}
                  <span className="text-[13px] leading-5 font-semibold text-white">
                    {copy(entry, MEDIA_LABEL[entry])}
                  </span>
                </button>
              );
            })}
          </div>

          {/*
           * 内容列。实测:842×548、`flex flex-1 flex-col gap-3 overflow-hidden
           * px-1`(gap 12、padding 0 4px)。
           */}
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-1">
            {/*
             * 页签行。实测:834×50、`flex items-center px-[4px] py-[8px] w-full
             * overflow-x-auto overflow-y-hidden scrollbar-hide`。
             * 上一版没有这一层(胶囊组直接 `mx-3 mt-3 self-start`),于是页签
             * 在窄面板下会被挤而不是横滚。`scrollbar-hide` 是本仓 global.css
             * 里已有的工具类,不是新造的。
             */}
            <div className="scrollbar-hide flex w-full items-center overflow-x-auto overflow-y-hidden px-[4px] py-[8px]">
              {/*
               * **无 padding**(34 = 32 + 上下各 1px 边框)、bg rgba(211,237,248,.11)、
               * border 1px rgba(214,225,255,.02);钮 h32 `px-[10px] py-[8px]
               * rounded-[100px]`、文字 12/16、激活白底 rgb(17,17,19) 600、未激活
               * rgb(176,180,186) **500**。
               * 上一版是 253×36 带 `p-[2px]` + `bg-white/10` —— 高了 2px、宽了 30px。
               *
               * 2026-09-07:整块搬进 `import-panel-parts.tsx` 的 `ImportTabPills`
               * —— 音频浮层量到的是**同一套类名**,只有词表与默认页签不同
               * (那边是 Uploads / Creations / Favorites、默认 Uploads)。
               */}
              <ImportTabPills
                labelFor={(key) => copy(key, key)}
                tabs={TABS}
                value={tab}
                onChange={setTab}
                testIdPrefix="director-import-media-tab"
              />
            </div>

            {uploadNote && (
              <p
                aria-live="polite"
                data-testid="director-import-media-note"
                className={`shrink-0 px-1 text-[12px] leading-[16px] ${
                  uploadNote.error ? 'text-[#ff6b81]' : 'text-[#b0b4ba]'
                }`}
              >
                {uploadNote.text}
              </p>
            )}

            <div className="flex min-h-0 flex-1 flex-col">
              <div className="relative h-full w-full flex-1 p-1">
                <div
                  ref={scrollRef}
                  onScroll={handleScroll}
                  className="scrollbar-hide size-full overflow-x-hidden overflow-y-scroll"
                >
                  {/*
                   * 容器查询锚在这一层(826px),不锚在滚动视口上 —— 断点算的是
                   * `grid grid-cols-3 @md:grid-cols-4 @xl:grid-cols-5
                   * @2xl:grid-cols-6 gap-[4px] items-start w-full min-w-0`,
                   * 826 宽下六列 × 134.328px。上一版是 `content-start` 且外层
                   * padding 是 px-3 pb-3,格子因此 133px —— 差的是外层 padding。
                   *
                   * 2026-09-07:这两层搬进 `import-panel-parts.tsx` 的
                   */}
                  <ImportGridFrame>
                    {/*
                     * 上一版把它做成了标题行上的一颗 130×32 小钮 —— 位置与形态
                     * 整个不同。四层构造(空覆盖层 / 按钮 / 内格 / 圆环)与音频
                     * 那边 `Upload Audio`。
                     */}
                    <ImportUploadTile
                      label={
                        uploading
                          ? copy('uploading', 'Uploading…')
                          : copy(
                              `upload_${mediaType}`,
                              MEDIA_UPLOAD_LABEL[mediaType]
                            )
                      }
                      disabled={uploading || submitting}
                      onClick={() => fileRef.current?.click()}
                      testId="director-import-media-upload"
                    />

                    {library.skeleton &&
                      entries.length === 0 &&
                      Array.from({ length: 10 }).map((_, index) => (
                        <span
                          key={index}
                          aria-hidden
                          className="aspect-square animate-pulse rounded-[12px] bg-white/[0.05]"
                        />
                      ))}

                    {entries.map((entry, index) => {
                      const isSelected = chosenIds.has(entry.id);
                      return (

                        <div key={entry.id} className="cursor-pointer">
                          <div className="flex flex-col gap-[4px]">
                            <div className="relative">
                              <div className="relative overflow-hidden rounded-[12px]">
                                <div className="relative">
                                  <div className="group/media relative aspect-square w-full overflow-hidden rounded-[12px] bg-[#16181a]">
                                    {/*
                                     * 两种画法(音频进不来这只弹层:kind 只会是
                                     * image / video):视频缺缩略图时走**边缘取帧**
                                     * 而不是摆 <video> —— 22 个格子各挂一个 video
                                     * 去拉整段 mp4 会全卡在 readyState=0,屏幕一
                                     * 片黑(2026-08-17 线上实测)。
                                     */}
                                    {entry.kind === 'video' &&
                                    entry.thumbUrl === null ? (
                                      <VideoCoverImage
                                        src={videoFrameUrl(entry.url, 256)}
                                      />
                                    ) : (
                                      <Image
                                        src={entry.thumbSrc}
                                        alt=""
                                        fill
                                        sizes="134px"
                                        unoptimized
                                        className="object-cover"
                                      />
                                    )}
                                    {/*
                                     * onClick 的 div(`cursor-pointer`),我们要
                                     * 键盘可达,所以垫一颗透明按钮 —— 几何不变。
                                     */}
                                    <button
                                      type="button"
                                      onClick={() => pick(entry)}
                                      aria-pressed={isSelected}
                                      aria-label={
                                        limit === 1
                                          ? copy('use', `Use ${entry.label}`, {
                                              name: entry.label,
                                            })
                                          : copy(
                                              isSelected
                                                ? 'deselect'
                                                : 'select',
                                              `${isSelected ? 'Deselect' : 'Select'} ${entry.label}`,
                                              { name: entry.label }
                                            )
                                      }
                                      data-testid="director-import-media-item"
                                      className="absolute inset-0 cursor-pointer"
                                    />
                                    {limit > 1 && (
                                      <>
                                        <span
                                          aria-hidden
                                          className="pointer-events-none absolute inset-0 z-[1] bg-black/30"
                                        />
                                        <span
                                          aria-hidden
                                          className={`pointer-events-none absolute top-[6px] left-[6px] z-[2] flex size-[18px] items-center justify-center rounded-[6px] border-2 ${
                                            isSelected
                                              ? 'border-[#fb23c2] bg-[#fb23c2] text-white'
                                              : 'border-white/60 bg-white/15'
                                          }`}
                                        >
                                          {isSelected && (
                                            <Check size={11} strokeWidth={3} />
                                          )}
                                        </span>
                                      </>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => setPreviewIndex(index)}
                                      aria-label={copy(
                                        'preview',
                                        `Preview ${entry.label}`,
                                        { name: entry.label }
                                      )}
                                      data-testid="director-import-media-zoom"
                                      className="absolute top-2 right-2 z-20 flex size-7 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-focus-within/media:opacity-100 group-hover/media:opacity-100"
                                    >
                                      <ZoomIn size={14} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                              <span
                                aria-hidden
                                className={`pointer-events-none absolute inset-0 rounded-[12px] transition-shadow ${
                                  isSelected
                                    ? 'ring-2 ring-[#ff24c5]/[0.98]'
                                    : 'ring-0 ring-transparent'
                                }`}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </ImportGridFrame>

                  {!library.skeleton &&
                    entries.length === 0 &&
                    !library.error &&
                    !library.unauthenticated && (
                      <p
                        data-testid="director-import-media-empty"
                        className="mt-16 text-center text-[13px] text-[#b0b4ba]"
                      >
                        {copy(`empty_${tab}`, EMPTY_COPY[tab][mediaType])}
                      </p>
                    )}

                  {library.unauthenticated && (
                    <p className="mt-16 text-center text-[13px] text-[#b0b4ba]">
                      {copy('signIn', '登录后查看历史素材')}
                    </p>
                  )}

                  {library.error && !library.unauthenticated && (
                    <div
                      aria-live="polite"
                      className="mt-16 flex flex-col items-center gap-2"
                    >
                      <p className="text-[13px] text-[#ff6b81]">
                        {library.error}
                      </p>
                      <button
                        type="button"
                        data-testid="director-import-media-retry"
                        onClick={() => void library.refresh()}
                        className="cursor-pointer rounded-full bg-white/10 px-3 py-1 text-[12px] font-semibold text-white transition-colors hover:bg-white/15"
                      >
                        {copy('retry', '重试')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {limit > 1 && (
          <div className="flex shrink-0 items-center justify-end gap-3 border-t border-[#d3edf8]/[0.11] px-5 py-3">
            <span
              data-testid="director-import-media-count"
              className="text-[13px] text-[#696e77]"
            >
              {copy('selected', `${chosen.length} selected`, {
                count: chosen.length,
              })}
            </span>
            {/*
             * 上传在飞的时候也锁住:这时候点 Add 会把弹层关掉,而那份还没落地的
             * 文件就此消失(用户明明看着 `Uploading…`)。
             */}
            <button
              type="button"
              disabled={chosen.length === 0 || submitting || uploading}
              data-testid="director-import-media-add"
              onClick={() => void submit(chosen)}
              className={`inline-flex h-10 items-center justify-center rounded-[10px] bg-[#fb23c2] px-4 text-[14px] font-semibold text-white transition-[filter] ${
                chosen.length === 0 || submitting || uploading
                  ? 'cursor-not-allowed opacity-40'
                  : 'cursor-pointer hover:brightness-110'
              }`}
            >
              {submitting ? (
                copy('adding', 'Adding…')
              ) : translate ? (
                translate('add', { count: chosen.length })
              ) : (
                /*
                 * `["Add ", k.length>0?k.length:"", " ", k.length===1?"item":"items"]`
                 * —— 0 选中时数字那一格是**空串**,渲染出来是 `Add items`。
                 * 合成 `Add ${n} …` 会变成 `Add 0 items`,那是另一句话。
                 */
                <>
                  {'Add '}
                  {chosen.length > 0 ? chosen.length : ''}{' '}
                  {chosen.length === 1 ? 'item' : 'items'}
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/*
       * 灯箱是**面板的兄弟**,不是它的后代:面板 `overflow-hidden`,而 fixed
       * 后代只有在祖先带 transform/filter 时才会被裁 —— 我们这条链上没有
       * (见头注 ①),放在外面则连这层顾虑都省了。它落在遮罩的层叠上下文里,
       */}
      {preview && (
        <div
          data-testid="director-import-media-lightbox"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90"
          onClick={() => setPreviewIndex(null)}
        >
          <div
            className="relative h-[92vh] w-[92vw]"
            onClick={(event) => event.stopPropagation()}
          >
            {preview.kind === 'video' ? (
              // eslint-disable-next-line jsx-a11y/media-has-caption -- 库里的素材没有字幕轨
              <video
                src={preview.url}
                controls
                autoPlay
                loop
                className="size-full object-contain"
              />
            ) : (
              <Image
                src={preview.url}
                alt={preview.label}
                fill
                unoptimized
                className="object-contain"
              />
            )}
          </div>
          <button
            type="button"
            aria-label={copy('closePreview', 'Close preview')}
            onClick={() => setPreviewIndex(null)}
            className="absolute top-4 right-4 flex size-9 cursor-pointer items-center justify-center rounded-[8px] bg-white/10 text-white transition-colors hover:bg-white/20"
          >
            <X size={16} />
          </button>
          <button
            type="button"
            aria-label={copy('previous', 'Previous item')}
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
            aria-label={copy('next', 'Next item')}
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
}
