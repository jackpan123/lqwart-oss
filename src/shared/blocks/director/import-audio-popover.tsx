'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { X } from 'lucide-react';

import { SUITE_WORKBENCH_MEDIA } from '@/shared/blocks/home/assets';
import { OaPauseFill, OaPlayFill, OaSound } from '@/shared/blocks/icons/oa';
import { appendUploadFiles } from '@/shared/blocks/image-suite/upload-duration';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';
import {
  ASSET_UPLOAD_ACCEPTED_AUDIO_TYPES,
  ASSET_UPLOAD_MAX_FILES,
} from '@/shared/contracts/asset-uploads';
import { useAssetLibrary } from '@/shared/hooks/use-asset-library';

import { useDirectorStudioT } from './director-studio-i18n';
import {
  IMPORT_PANEL_SKIN,
  ImportGridFrame,
  ImportTabPills,
  ImportUploadTile,
} from './import-panel-parts';

/**
 * 交给宿主的一条选中项。
 *
 * `assetId` 是入池端点(`{action:'import', assetIds}`)唯一收的东西;另外三样
 * 是给宿主做 toast / 乐观渲染用的,不上 wire。
 */
export interface ImportAudioItem {
  /** `media_asset` 主键。 */
  assetId: string;
  url: string;
  durationMs: number | null;
  name: string;
}

/**
 * `Uploads` / `Creations` / `Favorites`(图像那面是
 */
const TABS = ['Uploads', 'Creations', 'Favorites'] as const;
type AudioTab = (typeof TABS)[number];

/**
 * 默认页签 —— **默认就是 `Uploads`。**
 *
 * 曾经短暂改成 `Creations`,理由是那时 `/api/assets/upload` 不收音频、
 * `scope='upload'` 恒为空,默认落在 Uploads 等于每次打开都给一片永远不可能
 * 有货的空网格。2026-09-08 加了音频白名单(见头注 ①)之后那条理由没了,
 * 这里改回实测值。
 *
 * 别再把它改成 `Creations`:那是当时为绕开服务端窟窿的权宜,窟窿已经堵上了。
 */
const DEFAULT_TAB: AudioTab = 'Uploads';

const UPLOAD_TILE_LABEL = 'Upload Audio';

/**
 * 空态文案。
 */
const EMPTY_COPY: Record<AudioTab, string> = {
  Uploads: 'No uploaded audio yet. Upload some audio files to get started.',
  Creations: 'No creations yet. Generate audio and it will show up here.',
  Favorites: 'No favorite audio yet. Star some audio to add them to favorites.',
};

/** 一页拉多少。60 = 资产库契约的 `ASSET_PAGE_SIZE_MAX`。 */
const PAGE_SIZE = 60;

/** 距底不足此值就翻下一页。 */
const LOAD_MORE_THRESHOLD_PX = 240;

/* 浮层几何(实测)与我们自己的锚定钳位常量。 */
const PANEL_WIDTH = 400;
const PANEL_HEIGHT = 700;
/** 视口边距:纯我们的钳位值,**未实测**(单点采样里浮层没贴到任何一条边)。 */
const VIEWPORT_MARGIN = 8;
/** 浮层右边缘与抽屉左边缘之间的缝。实测那一点上是 4px(1588 → 1592)。 */
const ANCHOR_GAP = 4;

interface Placement {
  left: number;
  top: number;
  height: number;
}

/** 见头注「锚定」那段:落到实测的那个位置,规则本身未实测。 */
function placeNextTo(anchor: HTMLElement | null): Placement {
  if (typeof window === 'undefined') {
    return { left: 0, top: 0, height: PANEL_HEIGHT };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  /* 视口比 700 还矮时整只浮层跟着缩,内部是 flex-col + min-h-0,列表自己让位。 */
  const height = Math.min(PANEL_HEIGHT, vh - VIEWPORT_MARGIN * 2);
  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - PANEL_WIDTH - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - height - VIEWPORT_MARGIN);
  const rect = anchor?.getBoundingClientRect();
  if (!rect) return { left: maxLeft, top: VIEWPORT_MARGIN, height };
  const left = Math.min(
    Math.max(rect.left - ANCHOR_GAP - PANEL_WIDTH, VIEWPORT_MARGIN),
    maxLeft
  );
  const top = Math.min(Math.max(rect.top, VIEWPORT_MARGIN), maxTop);
  return { left, top, height };
}

/**
 * 时长未知就不显示(编一个数会让用户按错的长度排轨)。
 */
function formatDuration(ms: number | null): string | null {
  if (ms === null || ms <= 0) return null;
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** 卡面名字:标题(上传件是文件名)→ 提示词 → id 尾 6 位。 */
function audioName(item: AssetLibraryItem): string {
  const title = item.title?.trim();
  if (title) return title;
  const prompt = item.prompt?.trim();
  if (prompt) return prompt.slice(0, 40);
  return `Audio ${item.id.slice(-6)}`;
}

interface ImportAudioPopoverProps {
  onClose: () => void;
  /**
   * 交货。宿主拿 `assetId` 调
   * `POST /api/director/stories/[id]/resources` 的 `{action:'import'}`。
   * 返回 Promise 会被 await:期间 Confirm 转 `Adding…` 且不可再点。
   * **抛错就不关浮层** —— 关了用户连重选的机会都没有,报错由宿主吐 toast。
   */
  onConfirm: (items: ImportAudioItem[]) => void | Promise<void>;
  /** 锚:素材抽屉的根节点。见头注「锚定」。 */
  anchorRef: React.RefObject<HTMLElement | null>;
  /**
   * 最多选几条。**必填,不给缺省** —— 这个数与服务端 `{action:'import'}` 一次
   * 能收的条数(`DIRECTOR_RESOURCE_IMPORT_MAX`)是同一件事,在这里编一个默认值
   * 就是又开一个同步点:契约改了这边不改,底栏许诺的数与端点实收的数会静默漂开。
   */
  max: number;
}

export function ImportAudioPopover({
  open,
  ...rest
}: ImportAudioPopoverProps & { open: boolean }) {
  /*
   * 与 `ImportMediaDialog` 同一条纪律:面板里挂着 `useAssetLibrary`,一挂载就
   * 发请求。抽屉是常驻渲染的,hook 写在同一个组件里 = 一进编辑器就凭空多一次
   * 资产库拉取。关着的时候整棵子树不存在,顺带把「每次打开回到初始态」变成
   * 挂载即初始。
   */
  if (!open) return null;
  return <ImportAudioPanel {...rest} />;
}

function ImportAudioPanel({
  onClose,
  onConfirm,
  anchorRef,
  max,
}: ImportAudioPopoverProps) {
  const limit = Math.max(1, Math.floor(max));
  const t = useDirectorStudioT();
  const [tab, setTab] = useState<AudioTab>(DEFAULT_TAB);
  const [chosen, setChosen] = useState<ImportAudioItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  /**
   * 网格第一格那颗磁贴的直传 —— 与图像面 `import-media-dialog.tsx` 的
   * `uploadFiles` **同一条链**:`/api/assets/upload`,落 `media_asset` +
   * `source='upload'`,回体 `items` 是完整的资产库列表项、`id` 就是入池端点
   * 要的 assetId。
   *
   * ## 为什么不再走「本地文件 → 直接落轨」那条老路
   *
   * 那条路(宿主的 `onUploadLocal` → timeline 的 `pickAudio` →
   * `/api/storage/upload-media`)有三个毛病,而且都不报错:
   *   1. 它**不进全局资产库**,所以传完之后本浮层的 Uploads 页签里仍然看不到
   *      它 —— 用户在同一个面里传完,面里没有;
   *   2. 它**直接改时间轴**(往当前音轨落一条 clip),而这个面里其它每一个动作
   *      (Confirm 在内)都只是把素材拷进 story 池、不动时间轴 —— 同一个面上
   *      两种语义;
   *   3. 它在 OS 文件框还没回来之前就把浮层关了。
   *
   * 2026-09-08 给 `/api/assets/upload` 加了音频白名单
   * (`ASSET_UPLOAD_ACCEPTED_AUDIO_TYPES`,契约里写了为什么非加不可),这条链
   * 才通;通了之后三个毛病一起没。宿主那颗 `onUploadLocal`(Add 主钮等三处仍
   * 在用的本地落轨)**保留**,只是这颗磁贴不再走它。
   *
   * 文件从 `onChange` 里复制成 `File[]` 再传进来:那边随后要清 `input.value`,
   * 而 `FileList` 是活视图,清完再读会空手。
   */
  const uploadFiles = async (files: File[]) => {
    if (files.length === 0 || uploading || submittingRef.current) return;
    const room = Math.min(limit - chosen.length, ASSET_UPLOAD_MAX_FILES);
    if (room <= 0) {
      setUploadNote(`You can add at most ${limit} items.`);
      return;
    }
    setUploading(true);
    setUploadNote(null);
    try {
      const form = new FormData();
      /* 时长在这里探(浏览器才探得出),随表单带上;探不到就没有时长标。 */
      await appendUploadFiles(form, files.slice(0, room));
      const res = await fetch('/api/assets/upload', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json().catch(() => null)) as {
        success?: boolean;
        data?: { items?: AssetLibraryItem[] };
      } | null;
      /* 失败信封与网络失手同形:都得空列表。 */
      const uploaded: AssetLibraryItem[] =
        (payload?.success && payload.data?.items) || [];
      /* 浮层在这几秒里被关掉了就到此为止(见 mountedRef 头注)。 */
      if (!mountedRef.current) return;
      if (uploaded.length === 0) {
        setUploadNote(t('editor.audioUploadFailed'));
        return;
      }
      /*
       * 传完切到 Uploads 页签:Creations 档的 scope 是 `all`,而 `all` 在
       * `scopePredicate` 里恒等于 **notUpload** —— 刚落的这条 `source='upload'`
       * 按定义不会出现在当前页,不切就等于「传成功了却无处可勾」。
       */
      setTab('Uploads');
      setChosen((prev) => {
        const next = [...prev];
        for (const item of uploaded) {
          if (next.length >= limit) break;
          if (next.some((entry) => entry.assetId === item.id)) continue;
          next.push({
            assetId: item.id,
            url: item.url,
            name: audioName(item),
            durationMs: item.durationMs,
          });
        }
        return next;
      });
      void library.refresh();
    } catch {
      if (mountedRef.current) {
        setUploadNote(t('editor.audioUploadFailed'));
      }
    } finally {
      if (mountedRef.current) setUploading(false);
    }
  };

  /** 试听:同一时刻只放一条(共用一只 `<audio>`)。null = 没在放。 */
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [place, setPlace] = useState<Placement>(() =>
    placeNextTo(anchorRef.current)
  );

  const [uploading, setUploading] = useState(false);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);

  useEffect(() => {
    /* 进来先置 true:StrictMode 的开发双挂载是「挂载 → 清理 → 再挂载」。 */
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /*
   * 定位。`useLayoutEffect` 而不是 `useEffect`:布局阶段就把 left/top 写进去,
   * 用户看不到「先在左上角闪一下再跳过去」。resize 时重算 —— 抽屉是
   * `right-2` 贴右的,窗口一变宽它就跑了,浮层不跟着算就会脱锚。
   */
  useLayoutEffect(() => {
    const reflow = () => setPlace(placeNextTo(anchorRef.current));
    reflow();
    window.addEventListener('resize', reflow);
    return () => window.removeEventListener('resize', reflow);
  }, [anchorRef]);

  /*
   * 三个页签 = 同一只 hook 换三组参数(与图像那面同构):
   * - Creations = 默认 `scope='all'`,而 `scopePredicate()` 里 `all` 实为
   *   **notUpload**,正好是「生成件」那一刀;
   * - Uploads   = `scope='upload'`(**今天恒空**,理由见头注 ①);
   * - Favorites = `favorite: true`(关掉这一维必须给 `undefined`,给 `false`
   *   是「只看**没**收藏的」,正好是反面)。
   * `kind` 单值下推 `'audio'`:不下推就退化成「拉最新 60 条再前端 filter」,
   * 而 Director 用户的库里视频占绝对多数,头 60 条全是视频时这一面会谎报空态。
   */
  const library = useAssetLibrary({
    limit: PAGE_SIZE,
    kind: 'audio',
    favorite: tab === 'Favorites' ? true : undefined,
    ...(tab === 'Uploads' ? { scope: 'upload' as const } : {}),
  });

  const entries = library.items;
  const chosenIds = new Set(chosen.map((item) => item.assetId));

  /*
   * 网格第一行里有没有「别的方格」。骨架格与卡片都是 `aspect-square`,
   * 落进第一行就把行高撑成方的;两者都没有时才需要那块行高垫
   * `col-span-full`,三列里塞不下,必然换行,不算「第一行里的方格」。
   */
  const showSkeleton = library.skeleton && entries.length === 0;
  const showRowFiller = entries.length === 0 && !showSkeleton;

  /* 切页签只清试听,**不清选择**:选择集跨页签(与图像那面同一取舍)。 */
  useEffect(() => {
    audioRef.current?.pause();
    setPlayingId(null);
  }, [tab]);

  /* 卸载时把试听停掉 —— 浮层关了声音还在响是最难查的那一类。 */
  useEffect(
    () => () => {
      audioRef.current?.pause();
    },
    []
  );

  /*
   * Escape 关浮层。监听挂 document —— 浮层不是焦点陷阱。
   *
   * ⚠️ 与图像那面同一条已知问题:`director-timeline.tsx` 也在 document 上挂了
   * 一条 keydown(只守 `isTypingTarget`,不看有没有浮层开着),而**同一节点上
   * 的两条监听之间 `stopPropagation()` 拦不住彼此**(那要
   * `stopImmediatePropagation`)。所以浮层开着按 Esc,时间线的选中/菜单也会
   * 一起被清。这是既有行为,不是本批引入的;真要收口见
   * `import-media-dialog.tsx` 里那段同样的说明。
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      /* 交货在飞的时候不许关:关了那次 await 的结果就没人接了。 */
      if (!submittingRef.current) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleScroll = () => {
    const node = scrollRef.current;
    if (!node) return;
    const remaining = node.scrollHeight - node.scrollTop - node.clientHeight;
    if (remaining < LOAD_MORE_THRESHOLD_PX && library.canLoadMore) {
      void library.loadMore();
    }
  };

  const toggle = (item: AssetLibraryItem) => {
    const picked: ImportAudioItem = {
      assetId: item.id,
      url: item.url,
      durationMs: item.durationMs,
      name: audioName(item),
    };
    setChosen((prev) => {
      if (prev.some((one) => one.assetId === picked.assetId)) {
        return prev.filter((one) => one.assetId !== picked.assetId);
      }
      /* 满了之后再点新格子**不收**(不做「挤掉最早那条」),与底栏的数一致。 */
      return prev.length >= limit ? prev : [...prev, picked];
    });
  };

  const togglePreview = (item: AssetLibraryItem) => {
    const node = audioRef.current;
    if (!node) return;
    if (playingId === item.id) {
      node.pause();
      setPlayingId(null);
      return;
    }
    node.src = item.url;
    setPlayingId(item.id);
    /* 播不动(格式/网络)就把状态收回来,别留一颗永远停在「暂停」图标的钮。 */
    void node.play().catch(() => setPlayingId(null));
  };

  /*
   * 交货闸走 ref 而不是只看 `submitting`:`setSubmitting(true)` 要等下一次提交
   * 才生效,同一 tick 内的第二次点击读到的还是 false,于是同一批 assetId 会被
   * 提交两遍。ref 是同步的。(叫 `submit` 不叫 `confirm`:后者与全局
   * `window.confirm` 同名,读代码时最容易看岔的一种。)
   */
  const submit = async () => {
    if (chosen.length === 0 || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await onConfirm(chosen);
      onClose();
    } catch {
      /* 宿主报错;浮层留着,选中项也留着,用户可以直接重试。 */
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const confirmDisabled = chosen.length === 0 || submitting;

  return (
    /*
     * 我们要它办两件事:点外面关掉,以及带上 `data-agent-overlay` —— 那是
     * `director-floating-composer.tsx` 的 OVERLAY_SELECTOR 认「点在浮层上」的
     * 记号(浮层本体由 `role="dialog"` 认走)。**透明**,所以不改变任何观感。
     *
     * z-[70]:Director 控制台是 `fixed inset-0 z-50` 的全屏工作区,里面的菜单/
     * 抽屉在 z-[60]~z-[65],本浮层必须压过它们。
     */
    <div
      data-agent-overlay
      className="fixed inset-0 z-[70]"
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      {/*
       * left/top 走 style(算出来的,见头注「锚定」),尺寸走 style 是为了让
       * 矮视口下的 height 钳位与 700 走同一条路。
       */}
      <div
        className="fixed"
        style={{
          left: place.left,
          top: place.top,
          width: PANEL_WIDTH,
          height: place.height,
        }}
      >
        {/*
         * 浮层本体。实测:z-50 + `flex flex-col overflow-hidden rounded-[20px]`
         * + bg rgb(27,29,31) + border 1px rgba(214,225,255,.12)
         * + shadow `0 9px 64px rgba(0,0,0,0.45)` —— 与图像弹层**同一套壳皮**,
         * 已抽成 `IMPORT_PANEL_SKIN`。
         */}
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('editor.uploadAudio')}
          data-testid="director-import-audio"
          className={`z-50 flex h-full w-full flex-col ${IMPORT_PANEL_SKIN}`}
        >
          {/*
           * 头。实测 398×56:`flex shrink-0 items-center py-2 pl-2 pr-2.5`。
           * 56 = 8 + 40(关闭钮)+ 8,不是写死的高度。
           * **与图像那面不同构**:那边是 `px-5 py-2` 直接摆标题,这边多一层
           * 340×40 的标题槽。
           */}
          <div className="flex shrink-0 items-center py-2 pr-2.5 pl-2">
            {/* 标题槽实测 340×40:`flex h-10 flex-1 items-center px-3`。 */}
            <div className="flex h-10 flex-1 items-center px-3">
              {/*
               * 标题实测:文案 **"Upload"**(不是图像那面的
               * `Select images or video`)、`flex-1 truncate text-base
               * font-semibold leading-6 tracking-[-0.12px]`、白色。
               */}
              <h2 className="flex-1 truncate text-[16px] leading-6 font-semibold tracking-[-0.12px] text-white">
                {t('editor.uploadAudio')}
              </h2>
            </div>
            {/*
             * 关闭钮实测:40×40、**r10**(图像那面是 r12 —— 同一批采集里两面
             * 真的不同,别统一)、图标 20×20、色 rgb(176,180,186)=#b0b4ba
             * (图像那面是 #696e77)。hover 底未实测,沿用图像那面的
             * `background-neutral-soft` = rgba(221,234,248,.08)。
             */}
            <button
              type="button"
              aria-label={t('mediaImport.close')}
              onClick={onClose}
              data-testid="director-import-audio-close"
              className="flex size-10 cursor-pointer items-center justify-center rounded-[10px] text-[#b0b4ba] transition-colors hover:bg-[#ddeaf8]/[0.08]"
            >
              <X size={20} />
            </button>
          </div>

          {/*
           * px-2 pb-2` → 382×558 `flex min-h-0 flex-1 flex-col gap-3 p-1`。
           */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2 pb-2">
            <div className="flex min-h-0 flex-1 flex-col gap-3 p-1">
              <div>
                <div className="scrollbar-hide flex w-full scroll-px-4 items-center overflow-x-auto overflow-y-hidden px-[4px] py-[8px]">
                  <ImportTabPills
                    tabs={TABS}
                    labelFor={(key) => t(`mediaImport.${key}`)}
                    value={tab}
                    onChange={setTab}
                    testIdPrefix="director-import-audio-tab"
                  />
                </div>
              </div>

              <div className="flex min-h-0 flex-1 flex-col">
                <div className="relative h-full w-full flex-1">
                  <div
                    ref={scrollRef}
                    onScroll={handleScroll}
                    className="scrollbar-hide size-full overflow-x-hidden overflow-y-scroll"
                  >
                    {/*
                     * 直传的文件框。`accept` **从契约常量拼**,不手写第二份
                     * 白名单:服务端(`/api/assets/upload`)拿同一个数组做闸,
                     * 手写一份漂开的症状是「选得中、传上去被 `invalid_type`
                     * 静默跳过」。`onChange` 里先把 FileList 复制成数组再清
                     * `value`(清完那个活视图就空了),清 value 是为了「同一个
                     * 文件连传两次」也能触发 change。
                     */}
                    <input
                      ref={fileRef}
                      type="file"
                      accept={ASSET_UPLOAD_ACCEPTED_AUDIO_TYPES.join(',')}
                      multiple={limit > 1}
                      className="hidden"
                      data-testid="director-import-audio-file"
                      onChange={(event) => {
                        const picked = event.target.files;
                        const files: File[] = picked ? Array.from(picked) : [];
                        event.target.value = '';
                        void uploadFiles(files);
                      }}
                    />
                    <ImportGridFrame>
                      {/*
                       * 点它走的是**既有的本地直传链**、并顺手关掉浮层,
                       * 理由见头注 ②。
                       */}
                      <ImportUploadTile
                        label={t('editor.uploadAudio')}
                        disabled={uploading || submitting}
                        onClick={() => fileRef.current?.click()}
                        testId="director-import-audio-upload"
                      />

                      {showRowFiller && (
                        <div className="invisible aspect-square" />
                      )}

                      {showSkeleton &&
                        Array.from({ length: 8 }).map((_, index) => (
                          <span
                            key={index}
                            aria-hidden
                            className="aspect-square animate-pulse rounded-[12px] bg-white/[0.05]"
                          />
                        ))}

                      {/*
                       * 9 张卡,`sink/ref-audio-creations-tree` 184 层 +
                       *
                       *   `cursor-pointer`
                       *   └ `flex flex-col gap-[4px]`
                       *     └ `relative`                                    (A)
                       *       ├ `rounded-[12px] relative overflow-hidden`     (B)
                       *       │ ├ `relative`
                       *       │ │ └ `aspect-square relative rounded-[12px] w-full
                       *       │ │    bg-[#16181a] overflow-hidden group/media`
                       *       │ │    └ `relative h-full w-full overflow-hidden
                       *       │ │       rounded-[12px] bg-[#16181a]`
                       *       │ │       ├ <img fill object-cover> **共用封面图**
                       *       │ │       │   image_tkxF149w…webp;我们那份早已转存:
                       *       │ │       │   SUITE_WORKBENCH_MEDIA.audioCardBackground)
                       *       │ │       ├ <audio preload=none hidden>(我们共用一只,
                       *       │ │       │   见底部那段注,这里不再每卡一只)
                       *       │ │       ├ 标题带 `absolute inset-x-0 bottom-[36px]
                       *       │ │       │   z-10 px-3` → <p> 12/500/16 tracking .05
                       *       │ │       ├ 时长胶囊 `absolute bottom-2 left-2 z-10
                       *       │ │       │   inline-flex items-center gap-[3px]
                       *       │ │       │   rounded-full bg-black/30 px-1.5 py-0.5
                       *       │ │       │   backdrop-blur-[6px]` 11/500/16 tracking .1
                       *       │ │       │   文案 `00:06` —— 分秒各两位)
                       *       │ │       ├ 试听钮 `absolute bottom-2 right-2 z-20
                       *       │ │       │   h-8 w-8 rounded-[8px] bg-white/95 黑字
                       *       │ │       │   shadow-[0px_4px_16px_0px_rgba(0,0,0,0.2)]
                       *       │ │       │   opacity-0 group-hover/media:opacity-100`
                       *       │ │       │   图标 PlayFill 16
                       *       │ │       └ hover 描边层 `absolute inset-0 rounded-[12px]
                       *       │ │           border-2 border-transparent
                       *       │ │           group-hover/media:border-[品牌]`
                       *       │ └ 勾选框壳 `absolute top-[6px] left-[6px] z-[2]`
                       *       │    └ 18×18 r6 border-2 white/60 bg-white/15
                       *       │       backdrop-blur-[6px];选中 = #fb23c2 底 + 同色边
                       *       └ 选中环层 `absolute inset-0 rounded-[12px]
                       *          pointer-events-none transition-shadow`:静止
                       *          `ring-0 ring-transparent`,选中 **`ring-2 ring-inset
                       *          —— 图像那面 #454 猜的是外环,这一面量到的是内环)
                       *
                       * 可达,所以整格垫一颗透明按钮做点选、勾选框只是装饰(aria-hidden)。
                       * 也出(不然键盘用户找不到它)。
                       */}
                      {entries.map((item) => {
                        const selected = chosenIds.has(item.id);
                        const duration = formatDuration(item.durationMs);
                        const playing = playingId === item.id;
                        const name = audioName(item);
                        return (
                          <div key={item.id} className="cursor-pointer">
                            <div className="flex flex-col gap-[4px]">
                              <div className="relative">
                                <div className="relative overflow-hidden rounded-[12px]">
                                  <div className="relative">
                                    <div className="group/media relative aspect-square w-full overflow-hidden rounded-[12px] bg-[#16181a]">
                                      <div className="relative h-full w-full overflow-hidden rounded-[12px] bg-[#16181a]">
                                        <Image
                                          src={
                                            SUITE_WORKBENCH_MEDIA.audioCardBackground
                                          }
                                          alt=""
                                          fill
                                          sizes="122px"
                                          unoptimized
                                          draggable={false}
                                          className="object-cover"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => toggle(item)}
                                          aria-pressed={selected}
                                          aria-label={`${selected ? 'Deselect' : 'Select'} ${name}`}
                                          data-testid="director-import-audio-item"
                                          className="absolute inset-0 cursor-pointer"
                                        />
                                        <div className="pointer-events-none absolute inset-x-0 bottom-[36px] z-10 px-3">
                                          <p className="line-clamp-2 overflow-hidden text-[12px] leading-4 font-medium tracking-[0.05px] [overflow-wrap:anywhere] text-ellipsis text-white">
                                            {name}
                                          </p>
                                        </div>
                                        {duration && (
                                          <div className="pointer-events-none absolute bottom-2 left-2 z-10 inline-flex items-center gap-[3px] rounded-full bg-black/30 px-1.5 py-0.5 text-[11px] leading-4 font-medium tracking-[0.1px] text-white/95 backdrop-blur-[6px]">
                                            <OaSound size={12} />
                                            {duration}
                                          </div>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => togglePreview(item)}
                                          aria-label={t(
                                            playing
                                              ? 'editor.audioPause'
                                              : 'editor.audioPlayback',
                                            { name }
                                          )}
                                          data-testid="director-import-audio-preview"
                                          className="absolute right-2 bottom-2 z-20 flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] bg-white/95 text-black opacity-0 shadow-[0px_4px_16px_0px_rgba(0,0,0,0.2)] transition-opacity duration-150 ease-out group-hover/media:opacity-100 focus-visible:opacity-100"
                                        >
                                          {playing ? (
                                            <OaPauseFill size={16} />
                                          ) : (
                                            <OaPlayFill size={16} />
                                          )}
                                        </button>
                                        <div
                                          aria-hidden
                                          className="pointer-events-none absolute inset-0 rounded-[12px] border-2 border-transparent transition-colors duration-150 ease-out group-hover/media:border-[#ff24c5]/[0.98]"
                                        />
                                      </div>
                                    </div>
                                  </div>
                                  <div className="pointer-events-none absolute top-[6px] left-[6px] z-[2]">
                                    <span
                                      aria-hidden
                                      className={`flex size-[18px] items-center justify-center rounded-[6px] border-2 border-solid backdrop-blur-[6px] transition-colors ${
                                        selected
                                          ? 'border-[#fb23c2] bg-[#fb23c2] text-white'
                                          : 'border-white/60 bg-white/15'
                                      }`}
                                    >
                                      {selected && (
                                        <svg
                                          width={12}
                                          height={12}
                                          viewBox="0 0 12 12"
                                          fill="none"
                                        >
                                          <path
                                            d="M2 6L5 9L10 3"
                                            stroke="currentColor"
                                            strokeWidth={2}
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                          />
                                        </svg>
                                      )}
                                    </span>
                                  </div>
                                </div>
                                <span
                                  aria-hidden
                                  className={`pointer-events-none absolute inset-0 rounded-[12px] transition-shadow ${
                                    selected
                                      ? 'ring-2 ring-[#ff24c5]/[0.98] ring-inset'
                                      : 'ring-0 ring-transparent'
                                  }`}
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {!library.skeleton &&
                        entries.length === 0 &&
                        !library.error &&
                        !library.unauthenticated && (
                          <div className="col-span-full">
                            <div className="flex items-center justify-center p-[48px] text-[#43484e]">
                              <p
                                data-testid="director-import-audio-empty"
                                className="text-[14px] leading-[20px]"
                              >
                                {t(`mediaImport.empty_${tab}`)}
                              </p>
                            </div>
                          </div>
                        )}

                      {library.unauthenticated && (
                        <div className="col-span-full">
                          <div className="flex items-center justify-center p-[48px]">
                            <p className="text-[14px] leading-[20px] text-[#b0b4ba]">
                              登录后查看音频素材
                            </p>
                          </div>
                        </div>
                      )}

                      {library.error && !library.unauthenticated && (
                        <div className="col-span-full">
                          <div
                            aria-live="polite"
                            className="flex flex-col items-center justify-center gap-2 p-[48px]"
                          >
                            <p className="text-[14px] leading-[20px] text-[#ff6b81]">
                              {library.error}
                            </p>
                            <button
                              type="button"
                              data-testid="director-import-audio-retry"
                              onClick={() => void library.refresh()}
                              className="cursor-pointer rounded-full bg-white/10 px-3 py-1 text-[12px] font-semibold text-white transition-colors hover:bg-white/15"
                            >
                              重试
                            </button>
                          </div>
                        </div>
                      )}
                    </ImportGridFrame>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/*
           * 底栏。实测 398×76:`flex shrink-0 items-center gap-2.5 px-4
           * py-[22px]`(76 = 22 + 32 + 22)。
           */}
          <div className="flex shrink-0 items-center gap-2.5 px-4 py-[22px]">
            {/*
             * 色 rgb(237,238,240)=#edeef0,文案 **"0 items selected"** ——
             * 注意是 `items selected`,图像那面(源码)是 `{n} selected`。
             * 的文本节点切成 `0 item` / `s` / ` selected` 三段,也就是复数后缀
             * 单独一个表达式 —— 照它的切法写。
             */}
            <p
              data-testid="director-import-audio-count"
              className="flex-1 text-[12px] leading-4 font-medium tracking-[0.05px] text-[#edeef0]"
            >
              {t('mediaImport.selected', { count: chosen.length })}
            </p>
            {/* 钮组实测 136×32:`flex items-center gap-2.5`。 */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                data-testid="director-import-audio-cancel"
                className="inline-flex h-8 cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-[#ddeaf8]/[0.08] px-[10px] py-[8px] text-[12px] leading-[18px] font-medium whitespace-nowrap text-[#b0b4ba] transition-colors hover:bg-[#ddeaf8]/[0.12] disabled:cursor-not-allowed"
              >
                <span className="shrink-0 text-center">
                  {t('editor.cancel')}
                </span>
              </button>
              {/*
               * Confirm 实测 66×32,与 Cancel 同形。采集那一刻是 **disabled 态**
               * (0 选中):bg 仍是 rgba(221,234,248,.08)、色
               * rgba(217,237,255,.36) —— 这两个值是实测的。
               * 启用态 2026-09-08 实测(勾了一条之后):bg rgb(251,35,194)=#fb23c2、
               * 色 rgb(255,255,255) —— 与本仓品牌实心钮同值,下面那套照旧;几何
               * 仍按实测的 32 高 / r10 / px-[10px] py-[8px] / 12px-18 medium
               * ——「32 高」得靠 `h-8` 真写出来,理由见上一颗钮的注。
               */}
              <button
                type="button"
                onClick={() => void submit()}
                disabled={confirmDisabled}
                data-testid="director-import-audio-confirm"
                className={`inline-flex h-8 items-center justify-center gap-2 rounded-[10px] px-[10px] py-[8px] text-[12px] leading-[18px] font-medium whitespace-nowrap transition-colors ${
                  confirmDisabled
                    ? 'cursor-not-allowed bg-[#ddeaf8]/[0.08] text-[#d9edff]/[0.36]'
                    : 'cursor-pointer bg-[#fb23c2] text-white hover:brightness-110'
                }`}
              >
                <span className="shrink-0 text-center">
                  {submitting ? t('mediaImport.adding') : t('editor.confirm')}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/*
       * 试听用的那一只 `<audio>`。共用一只而不是每张卡一只:一屏几十张卡各挂一个
       * `<audio src>` 会同时开几十条流(与图像那面「别给每格挂 <video>」同一条
       * 教训)。放在浮层外面是为了让它不被 `overflow-hidden` 影响 —— 它没有视觉,
       * 位置无所谓,但挂在这一层就不会随列表重排而重建。
       */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- 库里的音频没有字幕轨 */}
      <audio
        ref={audioRef}
        className="hidden"
        onEnded={() => setPlayingId(null)}
      />
    </div>
  );
}
