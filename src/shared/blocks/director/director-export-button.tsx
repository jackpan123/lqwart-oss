'use client';

/**
 * 此前是一屏手搓面板(240px,只有分辨率/帧率两组 + 一颗粉钮),而且点外面、
 * 280px 的 Radix 浮层,**三视图**:
 *
 *   menu            分组「Export」= Export Video / Download Assets /
 *                   Export Entire Series(2026-10-12 S5:整剧批量导出,
 *                   走 projects/[id]/export-all,toast 汇报 queued/skipped)
 *                   分组「Share」 = Copy link / Reddit / Linkedin / Twitter/X
 *                   (+ 2026-10-12 自加 TikTok / YouTube:微短剧发行流,平台
 *                   没有公开发布 API,走 CapCut 网页版式"下载成片 + 复制建议
 *                   文案 + 打开官方上传页";移动端支持时用 Web Share Level 2
 *                   直递文件唤起系统分享面板,可直达已装 TikTok)
 *                   底部 End card(默认开)/ Next-episode teaser(project 内
 *                   >1 story 才可用)/ Watermark 三个开关
 *   export          返回头 + Resolution / Format / Frame Rate + 提交钮
 *   download-assets 返回头 + Shots / Voiceovers / Music / Unused & Alternative
 *
 * 与我们后端的三处实情(**不做假 UI**):
 * - **MOV 档位呈禁用态**:渲染服务当前只出 mp4(services/platform-render
 *   的产物键就写死 `.mp4`),摆一个能点的 MOV 等于骗人。
 * - **水印开关呈禁用+关**:我们的导出本来就不打水印,这是"事实呈现"而不是
 * - Share 走**真链接**:导出完成后成片在 media 域上是公开可读的,拿它的
 *   直链去复制/开分享意图页,不伪造分享页。
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Loader2, Upload, Youtube } from 'lucide-react';
import { toast } from 'sonner';

import { useStudioCopy } from '@/shared/blocks/studio/studio-copy';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { Switch } from '@/shared/components/ui/switch';
import type { DirectorExport } from '@/shared/contracts/director';
import type { DirectorQualityState } from '@/shared/contracts/director-quality';
import { cn } from '@/shared/lib/utils';

import { DirectorToolbarStageContext } from './director-console-frame';
import { useDirectorStudioT } from './director-studio-i18n';
import { DirectorExportStatusCard } from './director-topbar-export-status';
import { IconExportArrow01Bold } from './director-topbar-icons';
import { DIRECTOR_UNTITLED } from './director-topbar-tokens';
import { DirectorToolButton } from './director-topbar-tool-button';

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

type Tier = '480p' | '720p' | '768p' | '1080p';
type View = 'menu' | 'export' | 'download-assets';
type ShareChannel =
  | 'copy'
  | 'reddit'
  | 'linkedin'
  | 'twitter'
  | 'tiktok'
  | 'youtube';

function tierTable(
  aspect: string
): { tier: Tier; label: string; size: string }[] {
  if (aspect === '1:1') {
    return [
      { tier: '480p', label: '480P', size: '480×480' },
      { tier: '720p', label: '720P', size: '720×720' },
      // Native MiniMax-H3 tier: 768 short edge, not a 720 relabel.
      { tier: '768p', label: '768P', size: '768×768' },
      { tier: '1080p', label: '1080P', size: '1080×1080' },
    ];
  }
  if (aspect === '9:16') {
    return [
      { tier: '480p', label: '480P', size: '480×854' },
      { tier: '720p', label: '720P', size: '720×1280' },
      { tier: '768p', label: '768P', size: '768×1366' },
      { tier: '1080p', label: '1080P', size: '1080×1920' },
    ];
  }
  if (aspect === '4:3') {
    return [
      { tier: '480p', label: '480P', size: '640×480' },
      { tier: '720p', label: '720P', size: '960×720' },
      { tier: '768p', label: '768P', size: '1024×768' },
      { tier: '1080p', label: '1080P', size: '1440×1080' },
    ];
  }
  if (aspect === '3:4') {
    return [
      { tier: '480p', label: '480P', size: '480×640' },
      { tier: '720p', label: '720P', size: '720×960' },
      { tier: '768p', label: '768P', size: '768×1024' },
      { tier: '1080p', label: '1080P', size: '1080×1440' },
    ];
  }
  return [
    { tier: '480p', label: '480P', size: '854×480' },
    { tier: '720p', label: '720P', size: '1280×720' },
    { tier: '768p', label: '768P', size: '1366×768' },
    { tier: '1080p', label: '1080P', size: '1920×1080' },
  ];
}

const SHARE_CHANNELS: {
  id: ShareChannel;
  label: string;
  icon?: React.ReactNode;
}[] = [
  { id: 'copy', label: 'Copy link' },
  { id: 'reddit', label: 'Reddit' },
  { id: 'linkedin', label: 'Linkedin' },
  { id: 'twitter', label: 'Twitter/X' },
  /* lucide 没有 TikTok 品牌标,用通用上传图标;YouTube 用项目里已有的品牌标。 */
  { id: 'tiktok', label: 'TikTok', icon: <Upload size={15} /> },
  { id: 'youtube', label: 'YouTube', icon: <Youtube size={15} /> },
];

/** 平台官方上传页(没有公开发布 API,下载后引导过去 —— 不伪造集成)。 */
const SHARE_UPLOAD_URLS = {
  tiktok: 'https://www.tiktok.com/upload',
  youtube: 'https://www.youtube.com/upload',
} as const;

/** 发布建议文案:状态卡 Copy caption 与 TikTok/YouTube 分享共用。 */
function shareCaption(title: string, hashtags = '#shorts #microdrama'): string {
  return `${title} | made with lqwart ${hashtags}`;
}

const ASSET_GROUPS = [
  { id: 'shots' as const, label: 'Shots' },
  { id: 'voiceovers' as const, label: 'Voiceovers' },
  { id: 'music' as const, label: 'Music' },
  { id: 'unused' as const, label: 'Unused & Alternative Assets' },
];

interface AssetItem {
  ref: string;
  group: (typeof ASSET_GROUPS)[number]['id'];
  filename: string;
}


function SegRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex w-full flex-col items-start justify-center overflow-clip rounded-lg px-2.5 py-1">
      <span className="truncate text-[12px] leading-4 font-bold tracking-[0.05px] text-[#8b8d98]">
        {label}
      </span>
      <div className="mt-1 flex w-full items-center gap-0.5 rounded-lg border border-white/[0.06] bg-white/[0.03]">
        {children}
      </div>
    </div>
  );
}

function SegItem({
  selected,
  label,
  sub,
  disabled,
  title,
  onClick,
}: {
  selected: boolean;
  label: string;
  sub?: string;
  disabled?: boolean;
  title?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        'flex flex-1 cursor-pointer flex-col items-center justify-center gap-1 overflow-clip rounded-lg p-2 transition-colors',
        'disabled:cursor-not-allowed disabled:text-[#d9edff5c]',
        selected
          ? 'bg-[#d9edfe26] text-white'
          : 'font-medium text-[#b0b4ba] hover:bg-white/[0.04]'
      )}
    >
      <span
        className={cn(
          'w-full truncate text-center text-[12px] leading-4',
          selected ? 'font-normal' : 'font-medium'
        )}
      >
        {label}
      </span>
      {sub ? (
        <span className="w-full truncate text-center text-[10px] leading-3 text-[#8b8d98]">
          {sub}
        </span>
      ) : null}
    </button>
  );
}

function BackHeader({
  title,
  onBack,
  testId,
}: {
  title: string;
  onBack: () => void;
  testId?: string;
}) {
  const t = useDirectorStudioT();
  return (
    <div className="flex w-full items-center py-2">
      <button
        type="button"
        onClick={onBack}
        aria-label={t('editor.back')}
        data-testid={testId}
        className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#edeef0] transition-colors hover:bg-[#ddeaf814]"
      >
        <ArrowLeft size={16} />
      </button>
      <span className="min-w-0 truncate text-[16px] leading-6 font-semibold tracking-[-0.12px] text-white">
        {title}
      </span>
    </div>
  );
}

/* ---------------------------------------------------------------- */

export function DirectorExportButton({
  storyId,
  aspectRatio = '16:9',
  thumbnailUrl,
  onPlaybackReview,
}: {
  storyId: string;
  onPlaybackReview?: (exportId?: string) => void;
  /** 顶栏画幅(决定 Resolution 三档的实际宽高标注)。 */
  aspectRatio?: string;
  /** 状态卡左侧的 40px 缩略(取首镜画面)。 */
  thumbnailUrl?: string | null;
}) {
  const collapsed = useContext(DirectorToolbarStageContext) >= 1;
  const t = useDirectorStudioT();
  const copy = useStudioCopy();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('menu');
  const [tier, setTier] = useState<Tier>('720p');
  const [purpose, setPurpose] = useState<'preview' | 'final'>('preview');
  const [quality, setQuality] = useState<DirectorQualityState | null>(null);
  const [fps, setFps] = useState<30 | 60>(30);
  const [shareChannel, setShareChannel] = useState<ShareChannel | undefined>();
  const [current, setCurrent] = useState<DirectorExport | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void fetch(`/api/director/stories/${storyId}/quality`)
      .then((response) => response.json())
      .then((body) => {
        if (alive && body.success) setQuality(body.data);
      })
      .catch(() => {
        if (alive) setQuality(null);
      });
    return () => {
      alive = false;
    };
  }, [open, storyId]);
  const [assets, setAssets] = useState<AssetItem[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(['shots', 'voiceovers', 'music'])
  );
  const [downloading, setDownloading] = useState(false);
  const [storyTitle, setStoryTitle] = useState<string | null>(null);
  /* S5:片尾卡默认开(契约同值);下集预告默认关,仅 project 内 >1 story 可用。 */
  const [endCard, setEndCard] = useState(true);
  const [teaser, setTeaser] = useState(false);
  /** project 内 story 数(预告 eligibility 与整剧导出共用,懒取一次缓存)。 */
  const [seriesSize, setSeriesSize] = useState<number | null>(null);
  const [exportingAll, setExportingAll] = useState(false);
  const aliveRef = useRef(true);
  const downloadedRef = useRef<string | null>(null);
  const shareAfterRef = useRef<ShareChannel | null>(null);
  const storyTitleRef = useRef<Promise<string> | null>(null);
  const seriesRef = useRef<Promise<{
    projectId: string | null;
    episodes: number;
  }> | null>(null);

  const running = current?.status === 'queued' || current?.status === 'running';

  const fetchStatus = useCallback(async (exportId: string) => {
    try {
      const res = await fetch(`/api/director/exports/${exportId}`);
      const payload = (await res.json()) as Envelope<{
        export: DirectorExport;
        shareUrl?: string | null;
      }>;
      if (!payload.success || !payload.data) return null;
      return payload.data;
    } catch {
      return null;
    }
  }, []);

  /** 挂载恢复最近一单(在途接续轮询;历史单不自动重下)。 */
  useEffect(() => {
    aliveRef.current = true;
    void (async () => {
      try {
        const res = await fetch(`/api/director/stories/${storyId}/export`);
        const payload = (await res.json()) as Envelope<{
          export: DirectorExport | null;
        }>;
        if (aliveRef.current && payload.success && payload.data?.export) {
          downloadedRef.current = payload.data.export.id;
          setCurrent(payload.data.export);
          /* 历史单默认不弹卡:一进编辑器就糊一张"Exported!"是噪音。 */
          setDismissed(payload.data.export.id);
        }
      } catch {
        /* 恢复失败静默 —— Export 钮照常可用。 */
      }
    })();
    return () => {
      aliveRef.current = false;
    };
  }, [storyId]);

  /** 分享文案要挂 story 标题:只取一次(两处文案共用),失败兜底 Untitled。 */
  const ensureStoryTitle = useCallback((): Promise<string> => {
    storyTitleRef.current ??= fetch(`/api/director/stories/${storyId}`)
      .then(async (res) => {
        const payload = (await res.json()) as Envelope<{ title?: string }>;
        const title = payload.success ? payload.data?.title?.trim() : null;
        return title || DIRECTOR_UNTITLED;
      })
      .catch(() => DIRECTOR_UNTITLED);
    return storyTitleRef.current;
  }, [storyId]);

  /**
   * 剧级信息(预告开关 eligibility + 整剧导出都要 projectId):story →
   * projectId → episodes 数,懒取一次缓存到组件寿命结束;失败兜底 0 集
   * (开关禁用、整剧导出 toast 报错,不假装有剧)。
   */
  const ensureSeriesInfo = useCallback((): Promise<{
    projectId: string | null;
    episodes: number;
  }> => {
    seriesRef.current ??= fetch(`/api/director/stories/${storyId}`)
      .then(async (res) => {
        const payload = (await res.json()) as Envelope<{ projectId?: string }>;
        const projectId =
          payload.success && payload.data?.projectId
            ? payload.data.projectId
            : null;
        if (!projectId) return { projectId: null, episodes: 0 };
        const listRes = await fetch(
          `/api/director/projects/${projectId}/episodes`
        );
        const list = (await listRes.json()) as Envelope<{ items?: unknown[] }>;
        return {
          projectId,
          episodes:
            list.success && Array.isArray(list.data?.items)
              ? list.data.items.length
              : 0,
        };
      })
      .catch(() => ({ projectId: null, episodes: 0 }));
    return seriesRef.current;
  }, [storyId]);

  /* 面板打开才拉剧级信息(不是一挂载就拉):预告开关的可用态等它来。 */
  useEffect(() => {
    if (!open || seriesSize !== null) return;
    let cancelled = false;
    void ensureSeriesInfo().then((info) => {
      if (!cancelled) setSeriesSize(info.episodes);
    });
    return () => {
      cancelled = true;
    };
  }, [open, seriesSize, ensureSeriesInfo]);

  /* 状态卡进 done 态就有 Copy caption —— 提前把标题拉好,不等用户点。 */
  useEffect(() => {
    if (current?.status !== 'done' || storyTitle !== null) return;
    let cancelled = false;
    void ensureStoryTitle().then((title) => {
      if (!cancelled) setStoryTitle(title);
    });
    return () => {
      cancelled = true;
    };
  }, [current?.status, storyTitle, ensureStoryTitle]);

  /**
   * TikTok/YouTube 没有公开的"一键发布"API,走 CapCut 网页版式引导:
   * 移动端能直递文件就唤起系统分享面板(装了 TikTok 可直达),否则
   * 下载成片 + 复制建议文案 + 打开平台上传页。
   */
  const shareToPlatform = useCallback(
    async (channel: 'tiktok' | 'youtube', exportId: string) => {
      const filename = `${storyId}.mp4`;
      const href = `/api/director/exports/${exportId}/download`;

      /* canShare 探测是同步的:先拿空文件探,支持(Web Share Level 2)才去
         拉真视频,免得桌面端白下整支 mp4;用户关掉分享面板(AbortError)
         视为流程结束,不再落下载。 */
      const probe = new File([], filename, { type: 'video/mp4' });
      if (
        typeof navigator.canShare === 'function' &&
        typeof navigator.share === 'function' &&
        navigator.canShare({ files: [probe] })
      ) {
        try {
          const res = await fetch(href);
          if (res.ok) {
            const file = new File([await res.blob()], filename, {
              type: 'video/mp4',
            });
            const title = await ensureStoryTitle();
            await navigator.share({
              files: [file],
              title,
              text: shareCaption(title, '#shorts #microdrama #madewithlqwart'),
            });
            return;
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
        }
      }

      /* 下载与开上传页必须留在点击上下文里(await 之后 window.open 会被
         拦),文案复制异步行,toast 等复制结果出来再弹。 */
      const a = document.createElement('a');
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.open(SHARE_UPLOAD_URLS[channel], '_blank', 'noopener,noreferrer');
      void ensureStoryTitle()
        .then((title) =>
          navigator.clipboard?.writeText(
            shareCaption(title, '#shorts #microdrama #madewithlqwart')
          )
        )
        .then(() =>
          toast.success(
            'Video downloaded and caption copied — paste it on the upload page.'
          )
        )
        .catch(() =>
          toast.error('Video downloaded, but the caption could not be copied.')
        );
    },
    [ensureStoryTitle, storyId]
  );

  const doShare = useCallback(
    (channel: ShareChannel, url: string | null, exportId: string) => {
      if (channel === 'tiktok' || channel === 'youtube') {
        void shareToPlatform(channel, exportId);
        return;
      }
      if (!url) return;
      if (channel === 'copy') {
        void navigator.clipboard
          ?.writeText(url)
          .then(() => toast.success('Link copied.'))
          .catch(() => toast.error('Could not copy the link.'));
        return;
      }
      const text = encodeURIComponent('Made with lqwart Director');
      const target = encodeURIComponent(url);
      const intent =
        channel === 'reddit'
          ? `https://www.reddit.com/submit?url=${target}&title=${text}`
          : channel === 'linkedin'
            ? `https://www.linkedin.com/sharing/share-offsite/?url=${target}`
            : `https://twitter.com/intent/tweet?url=${target}&text=${text}`;
      window.open(intent, '_blank', 'noopener,noreferrer');
    },
    [shareToPlatform]
  );

  /** 在途轮询;done 边沿自动拉起下载(每单只拉一次),需要分享的顺手分享。 */
  useEffect(() => {
    if (!running || !current) return;
    const timer = setInterval(() => {
      void fetchStatus(current.id).then((next) => {
        if (!next || !aliveRef.current) return;
        setCurrent(next.export);
        setShareUrl(next.shareUrl ?? null);
        if (
          next.export.status === 'done' &&
          next.export.downloadReady &&
          downloadedRef.current !== next.export.id
        ) {
          downloadedRef.current = next.export.id;
          const channel = shareAfterRef.current;
          shareAfterRef.current = null;
          const platform = channel === 'tiktok' || channel === 'youtube';
          if (channel && (next.shareUrl || platform)) {
            doShare(channel, next.shareUrl ?? null, next.export.id);
            return;
          }
          // 同源 <a download> 触发下载,不用顶层导航 —— 下载端点若返回
          // 错误信封,导航会把编辑器 SPA 冲成 JSON 错误页(审查实锤)。
          const a = document.createElement('a');
          a.href = `/api/director/exports/${next.export.id}/download`;
          a.download = `${next.export.storyId}.mp4`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [running, current, fetchStatus, doShare]);

  const submit = async (channel?: ShareChannel) => {
    setError(null);
    try {
      const res = await fetch(`/api/director/stories/${storyId}/export`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(purpose === 'final' && quality?.renderSettings
            ? quality.renderSettings
            : {
                resolution: tier,
                fps,
                aspectRatio,
                endCard,
                nextEpisodeTeaser: teaser,
              }),
          purpose,
        }),
      });
      const payload = (await res.json()) as Envelope<{ exportId: string }>;
      if (!payload.success || !payload.data) {
        setError(
          payload.error?.code === 'conflict'
            ? 'An export is already running.'
            : payload.error?.code === 'validation'
              ? (payload.error.message ??
                'Nothing to export yet — add a shot to the timeline first.')
              : (payload.error?.message ?? 'Export failed to start.')
        );
        return;
      }
      downloadedRef.current = null;
      shareAfterRef.current = channel ?? null;
      setShareUrl(null);
      setDismissed(null);
      setCurrent({
        id: payload.data.exportId,
        purpose,
        storyId,
        status: 'queued',
        resolution: tier,
        fps,
        downloadReady: false,
        error: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      setOpen(false);
    } catch {
      setError('Export failed to start.');
    }
  };

  /** 整剧批量导出(S5):queued/skipped 逐集汇报;片尾卡/预告开关一并带上。 */
  const exportSeries = async () => {
    setExportingAll(true);
    try {
      const { projectId } = await ensureSeriesInfo();
      if (!projectId) {
        toast.error('Could not resolve the series for this story.');
        return;
      }
      const res = await fetch(
        `/api/director/projects/${projectId}/export-all`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            resolution: tier,
            fps,
            aspectRatio,
            endCard,
            nextEpisodeTeaser: teaser,
          }),
        }
      );
      const payload = (await res.json()) as Envelope<{
        queued: string[];
        skipped: { storyId: string; reason: string }[];
      }>;
      if (!payload.success || !payload.data) {
        toast.error(payload.error?.message ?? 'Series export failed to start.');
        return;
      }
      const { queued, skipped } = payload.data;
      if (queued.length > 0 && skipped.length > 0) {
        toast.success(
          `Queued ${queued.length} episode${queued.length === 1 ? '' : 's'}; skipped ${skipped.length} (busy or empty).`
        );
      } else if (queued.length > 0) {
        toast.success(
          `Queued ${queued.length} episode${queued.length === 1 ? '' : 's'} for export.`
        );
      } else if (skipped.length > 0) {
        toast.info('Nothing queued — every episode is busy or empty.');
      } else {
        toast.info('No episodes in this series yet.');
      }
      setOpen(false);
    } catch {
      toast.error('Series export failed to start.');
    } finally {
      setExportingAll(false);
    }
  };

  useEffect(() => {
    const onRequest = () => {
      if (running) return;
      setView('menu');
      setOpen(true);
    };
    window.addEventListener('director:request-export', onRequest);
    return () =>
      window.removeEventListener('director:request-export', onRequest);
  }, [running]);

  useEffect(() => {
    if (open) return;
    setView('menu');
    setShareChannel(undefined);
    setError(null);
  }, [open]);

  /* 进 Download Assets 屏才去要清单(不是一挂载就拉)。 */
  useEffect(() => {
    if (view !== 'download-assets' || assets !== null) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/director/exports/assets?storyId=${encodeURIComponent(storyId)}`
        );
        const payload = (await res.json()) as Envelope<{ items: AssetItem[] }>;
        if (cancelled) return;
        setAssets(payload.success && payload.data ? payload.data.items : []);
      } catch {
        if (!cancelled) setAssets([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [view, assets, storyId]);

  const counts = ASSET_GROUPS.map((g) => ({
    ...g,
    count: (assets ?? []).filter((a) => a.group === g.id).length,
  })).filter((g) => g.count > 0);

  const downloadAssets = async () => {
    const wanted = (assets ?? []).filter((a) => picked.has(a.group));
    if (wanted.length === 0) return;
    setDownloading(true);
    try {
      for (const item of wanted) {
        const a = document.createElement('a');
        a.href = `/api/director/exports/assets/download?storyId=${encodeURIComponent(
          storyId
        )}&ref=${encodeURIComponent(item.ref)}&filename=${encodeURIComponent(
          item.filename
        )}`;
        a.download = item.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // 逐个来:同一 tick 连点十几次浏览器会丢掉后面的。
        await new Promise((r) => setTimeout(r, 350));
      }
      setOpen(false);
    } finally {
      setDownloading(false);
    }
  };

  const tiers = tierTable(
    purpose === 'final'
      ? (quality?.renderSettings?.aspectRatio ?? aspectRatio)
      : aspectRatio
  );

  return (
    /* 注意:这层**故意不加 relative** —— 状态卡的 absolute 要落在 tab 栏上。 */
    <div className="flex items-center justify-end">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <DirectorToolButton
            disabled={running}
            aria-label={running ? t('editor.exporting') : t('editor.export')}
            tooltip={
              running ? undefined : collapsed ? t('editor.export') : undefined
            }
            icon={
              running ? (
                <Loader2 className="size-4 shrink-0 animate-spin" />
              ) : (
                <IconExportArrow01Bold className="size-4 shrink-0" />
              )
            }
            data-testid="director-export-trigger"
          >
            {running ? (
              <span>{t('editor.exporting')}</span>
            ) : collapsed ? null : (
              <span>{t('editor.export')}</span>
            )}
          </DirectorToolButton>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="end"
          sideOffset={8}
          data-view={view}
          className={cn(
            'z-50 w-[280px] rounded-2xl p-2',
            'border border-[#d6e1ff1f] bg-[#1b1d1f]',
            'shadow-[0_9px_64px_rgba(0,0,0,0.45)] focus:outline-none'
          )}
        >
          {view === 'menu' ? (
            <>
              <div className="flex w-full flex-col items-start justify-center rounded-lg px-2.5 py-1">
                <span className="text-[12px] leading-4 font-bold tracking-[0.05px] text-[#8b8d98]">
                  {t('editor.export')}
                </span>
              </div>
              <button
                type="button"
                data-testid="menu-export-video"
                onClick={() => setView('export')}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-white transition-colors hover:bg-[#ddeaf814]"
              >
                {t('editor.exportVideo')}
              </button>
              {onPlaybackReview ? (
                <button
                  type="button"
                  data-testid="menu-playback-review"
                  onClick={() => {
                    setOpen(false);
                    onPlaybackReview(
                      current?.status === 'done' ? current.id : undefined
                    );
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#b0b4ba] transition-colors hover:bg-[#ddeaf814] hover:text-white"
                >
                  {t('editor.qualityReview')}
                </button>
              ) : null}
              <button
                type="button"
                data-testid="menu-download-assets"
                onClick={() => setView('download-assets')}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#b0b4ba] transition-colors hover:bg-[#ddeaf814] hover:text-white"
              >
                {t('editor.downloadAssets')}
              </button>
              <button
                type="button"
                data-testid="menu-export-series"
                disabled={exportingAll}
                onClick={() => void exportSeries()}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#b0b4ba] transition-colors hover:bg-[#ddeaf814] hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {exportingAll ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    {t('editor.queuingSeries')}
                  </>
                ) : (
                  t('editor.exportSeries')
                )}
              </button>

              <div className="mt-1 flex w-full flex-col items-start justify-center rounded-lg px-2.5 py-1">
                <span className="text-[12px] leading-4 font-bold tracking-[0.05px] text-[#8b8d98]">
                  {t('editor.share')}
                </span>
              </div>
              <div className="grid w-full grid-cols-3 gap-2 px-2.5 py-1">
                {SHARE_CHANNELS.map((channel) => (
                  <button
                    key={channel.id}
                    type="button"
                    onClick={() => {
                      /* TikTok/YouTube 不需要成片直链(走下载端点),done 即可点。 */
                      const platform =
                        channel.id === 'tiktok' || channel.id === 'youtube';
                      if (
                        current?.status === 'done' &&
                        (shareUrl || platform)
                      ) {
                        doShare(channel.id, shareUrl, current.id);
                        setOpen(false);
                        return;
                      }
                      /* 还没有成片 → 先去参数屏,导出完成后自动分享。 */
                      setShareChannel(channel.id);
                      setView('export');
                    }}
                    className="flex h-[50px] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg bg-white/[0.04] px-1 text-[11px] leading-4 font-medium text-[#b0b4ba] transition-colors hover:bg-[#ddeaf814] hover:text-white"
                  >
                    {channel.icon}
                    <span className="w-full truncate text-center">
                      {channel.id === 'copy'
                        ? t('editor.copyLink')
                        : channel.label}
                    </span>
                  </button>
                ))}
              </div>

              <div className="flex h-10 w-full items-end justify-between px-2.5 py-3">
                <span
                  id="export-endcard-label"
                  className="text-[13px] font-medium text-white"
                >
                  {t('editor.endCard')}
                </span>
                <Switch
                  checked={endCard}
                  onCheckedChange={setEndCard}
                  aria-labelledby="export-endcard-label"
                  data-testid="export-endcard-toggle"
                />
              </div>

              <div className="flex h-10 w-full items-end justify-between px-2.5 py-3">
                <span
                  id="export-teaser-label"
                  className={cn(
                    'text-[13px] font-medium',
                    (seriesSize ?? 0) > 1 ? 'text-white' : 'text-[#8b8d98]'
                  )}
                >
                  {t('editor.teaser')}
                </span>
                <span
                  title={
                    (seriesSize ?? 0) > 1
                      ? undefined
                      : t('editor.teaserUnavailable')
                  }
                >
                  <Switch
                    checked={teaser}
                    disabled={(seriesSize ?? 0) <= 1}
                    onCheckedChange={setTeaser}
                    aria-labelledby="export-teaser-label"
                    data-testid="export-teaser-toggle"
                  />
                </span>
              </div>

              <div className="flex h-10 w-full items-end justify-between px-2.5 py-3">
                <span
                  id="export-watermark-label"
                  className="text-[13px] font-medium text-[#8b8d98]"
                >
                  {t('editor.watermark')}
                </span>
                <span title={t('editor.noWatermark')}>
                  <Switch
                    checked={false}
                    disabled
                    aria-labelledby="export-watermark-label"
                    data-testid="export-watermark-toggle"
                  />
                </span>
              </div>
            </>
          ) : view === 'export' ? (
            <>
              <BackHeader
                title={t('editor.exportVideo')}
                testId="export-back"
                onBack={() => {
                  setShareChannel(undefined);
                  setView('menu');
                }}
              />
              <SegRow label={t('editor.output')}>
                <SegItem
                  selected={purpose === 'preview'}
                  label={t('editor.preview')}
                  onClick={() => setPurpose('preview')}
                />
                <SegItem
                  selected={purpose === 'final'}
                  label={t('editor.final')}
                  disabled={!quality?.finalGate.allowed}
                  title={
                    copy(quality?.finalGate.reasons.join(' ')) ||
                    t('editor.reviewFirst')
                  }
                  onClick={() => {
                    setPurpose('final');
                    if (quality?.renderSettings) {
                      setTier(quality.renderSettings.resolution as Tier);
                      setFps(quality.renderSettings.fps as 30 | 60);
                    }
                  }}
                />
              </SegRow>
              <p className="px-2.5 py-1 text-[11px] text-[#8b8d98]">
                {purpose === 'final'
                  ? t('editor.reviewedFormat')
                  : t('editor.previewBeforeReview')}
              </p>
              {purpose === 'preview' && quality?.finalGate.reasons.length ? (
                <p className="px-2.5 py-1 text-[11px] text-amber-200">
                  {t('editor.final')}:{' '}
                  {copy(quality.finalGate.reasons.join(' '))}
                </p>
              ) : null}
              <SegRow label={t('editor.resolution')}>
                {tiers.map((row) => (
                  <SegItem
                    key={row.tier}
                    selected={tier === row.tier}
                    label={row.label}
                    sub={row.size}
                    onClick={() => setTier(row.tier)}
                    disabled={purpose === 'final'}
                  />
                ))}
              </SegRow>
              <SegRow label={t('editor.format')}>
                <SegItem selected label="MP4" />
                <SegItem
                  selected={false}
                  label="MOV"
                  disabled
                  title={t('editor.movUnavailable')}
                />
              </SegRow>
              <SegRow label={t('editor.frameRate')}>
                {([30, 60] as const).map((value) => (
                  <SegItem
                    key={value}
                    selected={fps === value}
                    label={`${value} fps`}
                    onClick={() => setFps(value)}
                    disabled={purpose === 'final'}
                  />
                ))}
              </SegRow>
              {error ? (
                <p className="px-2.5 pt-2 text-[11px] text-[#ff7a8a]">
                  {copy(error)}
                </p>
              ) : null}
              <div className="flex w-full flex-col items-start px-2.5 py-3">
                <button
                  type="button"
                  data-testid="export-video-button"
                  disabled={purpose === 'final' && !quality?.finalGate.allowed}
                  onClick={() => void submit(shareChannel)}
                  className="flex h-10 w-full cursor-pointer items-center justify-center rounded-lg bg-[#edeef0] text-[13px] font-bold text-[#0c0d0e] transition-opacity hover:opacity-90"
                >
                  {shareChannel
                    ? shareChannel === 'copy'
                      ? t('editor.copyLink')
                      : t('editor.shareTo', {
                          platform:
                            SHARE_CHANNELS.find((c) => c.id === shareChannel)
                              ?.label ?? '',
                        })
                    : purpose === 'final'
                      ? t('editor.finalExport')
                      : t('editor.renderPreview')}
                </button>
              </div>
            </>
          ) : (
            <>
              <BackHeader
                title={t('editor.downloadAssets')}
                testId="assets-back"
                onBack={() => setView('menu')}
              />
              {assets === null ? (
                <p className="flex items-center gap-2 px-2.5 py-3 text-[12px] text-[#8b8d98]">
                  <Loader2 size={12} className="animate-spin" />
                  {t('editor.loading')}
                </p>
              ) : counts.length === 0 ? (
                <p className="px-2.5 py-3 text-[12px] text-[#8b8d98]">
                  {t('editor.noAssets')}
                </p>
              ) : (
                <>
                  {counts.map((group) => {
                    const on = picked.has(group.id);
                    return (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() =>
                          setPicked((prev) => {
                            const next = new Set(prev);
                            if (next.has(group.id)) next.delete(group.id);
                            else next.add(group.id);
                            return next;
                          })
                        }
                        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[#ddeaf814]"
                      >
                        <span
                          className={cn(
                            'flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
                            on
                              ? 'border-[#fb23c2] bg-[#fb23c2] text-white'
                              : 'border-white/25'
                          )}
                        >
                          {on ? <Check size={11} strokeWidth={3} /> : null}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-white">
                          {t(`editor.group_${group.id}`)}
                        </span>
                        <span className="shrink-0 text-[12px] text-[#8b8d98] tabular-nums">
                          {group.count}
                        </span>
                      </button>
                    );
                  })}
                  <div className="flex w-full flex-col items-start px-2.5 py-3">
                    <button
                      type="button"
                      disabled={downloading}
                      onClick={() => void downloadAssets()}
                      className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#edeef0] text-[13px] font-bold text-[#0c0d0e] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {downloading ? (
                        <>
                          <Loader2 size={13} className="animate-spin" />
                          {t('editor.downloading')}
                        </>
                      ) : (
                        t('editor.download')
                      )}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {current && dismissed !== current.id ? (
        <DirectorExportStatusCard
          status={current.status}
          resolution={current.resolution}
          isRoughCut={current.isRoughCut}
          startedAt={current.createdAt}
          thumbnailUrl={thumbnailUrl}
          errorMessage={current.error}
          caption={storyTitle ? shareCaption(storyTitle) : null}
          onRetryDownload={() => {
            const a = document.createElement('a');
            a.href = `/api/director/exports/${current.id}/download`;
            a.download = `${current.storyId}.mp4`;
            document.body.appendChild(a);
            a.click();
            a.remove();
          }}
          onPlaybackReview={
            onPlaybackReview ? () => onPlaybackReview(current.id) : undefined
          }
          onDismiss={() => setDismissed(current.id)}
        />
      ) : null}
    </div>
  );
}
