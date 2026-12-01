'use client';

/**
 * ## 2026-09-06 第三批:换数据源,补齐三件缺失
 *
 * oa-rightpanel-voiceover.html`):两条配音,`0:25` 挂 `In Use`,`0:37` 没挂。
 * 我们此前只能列时间线 clip(列出来的必然在用),于是三样东西根本长不出来:
 *   1. `IN USE` 徽章没有对照(全都在用,徽章等于装饰);
 *   2. `Add to timeline` 没有意义(已经在轨上了);
 *   3. 失败行整条不存在 —— 用户只看见钱少了、声音没出来。
 * 现在三样都接上了真数据(`GET /api/director/stories/[id]/resources`)。
 *
 * - 行 `h-14` 渐变卡 + 顶部 inset 高光;**只有已完成的行**在 hover/播放时
 *   把 gap 从 12 撑到 16(在途/失败行不动)
 * - 头像 32px 圆角方块,**按轨分色**:配音米色 `#f2e3c2→#f2eee5`、
 *   音乐紫色 `#786df2→#9991f2`;在途时换成 36px 的转圈环 + 26px 内芯
 * - 标题按状态换词:`Queued` / `Generating…` / 资源名
 * - 时长 chip `rounded-[3px]` 灰底 11px 半粗;`In Use` chip 配色随轨
 * - hover 露出 Play / **Add to timeline** / Download 三个 28px 圆钮
 * - 失败行:警示字形 + `Generation failed`(警示色)+ `Credits refunded`
 *   两行,hover 露出 `Retry`
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';

import { isToolAvailable } from '@/config/tools/availability';
import type { DirectorClip } from '@/shared/contracts/director';
import { cn } from '@/shared/lib/utils';

import {
  IconAddExtra,
  IconDownloadArrowBold,
  IconMusicFill,
  IconPauseFill,
  IconPlayFill,
  IconRefreshArrowBold,
  IconVoiceoverFill,
} from './director-panel-icons';
import {
  DirectorIconButton,
  DirectorPanelEmptyState,
  DirectorPanelFooter,
  PANEL_NESTED_HIGHLIGHT,
  RowListSkeleton,
} from './director-panel-ui';
import { useDirectorStudioT } from './director-studio-i18n';
import {
  panelAudioItems,
  panelAudioItemsFromClips,
  timelineAudioUrls,
  type PanelAudioItem,
} from './shot-media';
import type { DirectorResourcesApi } from './use-director-resources';

export type AudioTrackKind = 'bgm' | 'vo';

const TRACK_CATEGORY: Record<AudioTrackKind, 'music' | 'voiceover'> = {
  bgm: 'music',
  vo: 'voiceover',
};

function fmtClock(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function AudioStatusIcon({
  beige,
  status,
}: {
  beige: boolean;
  status: PanelAudioItem['status'];
}) {
  const Icon = beige ? IconVoiceoverFill : IconMusicFill;
  const core = beige
    ? 'bg-gradient-to-b from-[#f2e3c2] to-[#f2eee5] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3)]'
    : 'bg-gradient-to-b from-[#786df2] to-[#9991f2] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)]';

  if (status === 'pending' || status === 'processing') {
    return (
      <span className="relative flex size-9 shrink-0 items-center justify-center rounded-full">
        <span className="absolute inset-0 rounded-full border-[2.25px] border-[rgba(214,225,255,0.12)]" />
        {status === 'processing' ? (
          <span
            className={cn(
              'absolute inset-0 animate-spin rounded-full border-[2.25px] border-transparent',
              beige ? 'border-t-[#f2eee5]' : 'border-t-[#9991f2]'
            )}
          />
        ) : null}
        <span
          className={cn(
            'relative flex size-[26px] items-center justify-center rounded-full text-[#111113]',
            core
          )}
        >
          <Icon className="size-4" />
        </span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        'relative flex size-8 shrink-0 items-center justify-center rounded-[6px] text-[#111113]',
        core
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}

/**
 * 走警示色,下行 `Credits refunded` 走普通灰 —— 后者只在服务端确认预留
 * 真的被 RELEASE 掉之后才显示(见 contracts 里 refundedCredits 的注释)。
 */
function AudioFailedRow({
  refundedCredits,
  onRetry,
}: {
  refundedCredits: number | null;
  onRetry?: () => void;
}) {
  const [hover, setHover] = useState(false);
  const showActions = Boolean(onRetry) && hover;
  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={cn(
        'relative flex h-14 shrink-0 items-center overflow-hidden rounded-[8px] px-3 py-2.5',
        'transition-[gap] duration-300 ease-out',
        'bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)]',
        PANEL_NESTED_HIGHLIGHT,
        showActions ? 'gap-4' : 'gap-3'
      )}
    >
      <div
        className={cn(
          'shrink-0 overflow-hidden transition-[max-width,opacity] duration-[400ms] ease-out',
          showActions ? 'max-w-0 opacity-0' : 'max-w-8 opacity-100'
        )}
      >
        <span
          className={cn(
            'relative flex size-8 items-center justify-center rounded-[6px]',
            'bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)]',
            PANEL_NESTED_HIGHLIGHT
          )}
        >
          <TriangleAlert size={16} className="text-[#f2b53c]" />
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
        <p className="truncate px-0.5 text-[12px] leading-4 font-medium tracking-[0.05px] text-[#f2b53c]">
          Generation failed
        </p>
        {refundedCredits != null ? (
          <p className="truncate px-0.5 text-[11px] leading-4 font-medium tracking-[0.1px] text-[#b0b4ba]">
            Credits refunded
          </p>
        ) : null}
      </div>
      {onRetry ? (
        <div
          className={cn(
            'flex shrink-0 items-center gap-1.5 overflow-hidden',
            'transition-[max-width,opacity] duration-[400ms] ease-out',
            showActions
              ? 'max-w-[80px] opacity-100'
              : 'pointer-events-none max-w-0 opacity-0'
          )}
        >
          <DirectorIconButton
            color="gray"
            icon={IconRefreshArrowBold}
            tooltip="Retry"
            onClick={onRetry}
          />
        </div>
      ) : null}
    </div>
  );
}

export function DirectorPanelAudioRow({
  track,
  name,
  url,
  durationMs,
  inUse,
  status = 'completed',
  onAddToTimeline,
}: {
  track: AudioTrackKind;
  name: string;
  url: string | null;
  durationMs: number | null;
  inUse: boolean;
  status?: PanelAudioItem['status'];
  /** 传了才画 `Add to timeline`(已经在轨上 / 只读面就不画)。 */
  onAddToTimeline?: () => void;
}) {
  const beige = track === 'vo';
  const [hover, setHover] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const done = status === 'completed';
  const expanded = done && (hover || playing);

  /* 换行/卸载时停住:列表里同时响两条是实打实的 bug。 */
  useEffect(
    () => () => {
      audioRef.current?.pause();
    },
    []
  );

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => setPlaying(false));
    else el.pause();
  };

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={cn(
        'relative flex h-14 shrink-0 items-center overflow-hidden rounded-[8px] px-3 py-2.5',
        'transition-[gap,opacity,background-color] duration-300 ease-out',
        'bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)]',
        PANEL_NESTED_HIGHLIGHT,
        expanded ? 'gap-4' : 'gap-3',
        done ? undefined : 'cursor-default select-none'
      )}
    >
      {done && url ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <audio
          ref={audioRef}
          src={url}
          preload="none"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setProgress(0);
          }}
          onTimeUpdate={(event) => {
            const el = event.currentTarget;
            setProgress(el.duration > 0 ? el.currentTime / el.duration : 0);
          }}
        />
      ) : null}

      <div
        className={cn(
          'shrink-0 overflow-hidden transition-[max-width,opacity] duration-[400ms] ease-out',
          expanded
            ? 'max-w-0 opacity-0'
            : done
              ? 'max-w-8 opacity-100'
              : 'max-w-9 opacity-100'
        )}
      >
        <AudioStatusIcon beige={beige} status={status} />
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
        <p className="truncate px-0.5 text-[12px] leading-4 font-medium tracking-[0.05px] text-white">
          {status === 'pending'
            ? 'Queued'
            : status === 'processing'
              ? 'Generating…'
              : name}
        </p>
        <div className="flex items-start gap-0.5">
          {durationMs != null && durationMs > 0 ? (
            <span className="rounded-[3px] bg-[rgba(211,237,248,0.11)] px-0.5 text-[11px] leading-4 font-semibold tracking-[0.1px] text-[#b0b4ba]">
              {fmtClock(durationMs)}
            </span>
          ) : null}
          {done && inUse ? (
            <span
              className={cn(
                'rounded-[3px] px-1 text-[10px] leading-4 font-bold uppercase',
                beige
                  ? 'bg-[rgba(242,238,229,0.2)] tracking-[0.1px] text-[#f2eee5]'
                  : 'bg-[rgba(138,128,255,0.2)] tracking-[0.15px] text-[#8a80ff]'
              )}
            >
              In Use
            </span>
          ) : null}
        </div>
      </div>

      <div
        className={cn(
          'flex shrink-0 items-center gap-1.5 overflow-hidden',
          'transition-[max-width,opacity] duration-[400ms] ease-out',
          expanded
            ? 'max-w-[120px] opacity-100'
            : 'pointer-events-none max-w-0 opacity-0'
        )}
      >
        <DirectorIconButton
          color={beige ? 'beige' : 'purple'}
          icon={playing ? IconPauseFill : IconPlayFill}
          tooltip={playing ? 'Pause' : 'Play'}
          disabled={!url}
          onClick={toggle}
        />
        {onAddToTimeline ? (
          <DirectorIconButton
            color="white"
            icon={IconAddExtra}
            tooltip="Add to timeline"
            disabled={!url}
            onClick={onAddToTimeline}
          />
        ) : null}
        <DirectorIconButton
          color="gray"
          icon={IconDownloadArrowBold}
          tooltip="Download"
          disabled={!url}
          onClick={() => url && window.open(url, '_blank')}
        />
      </div>

      {playing ? (
        <div
          aria-hidden
          style={{ width: `${Math.min(100, progress * 100)}%` }}
          className={cn(
            'pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full',
            beige ? 'bg-[#f2eee5]' : 'bg-[#8a80ff]'
          )}
        />
      ) : null}
    </div>
  );
}

/**
 * 它自己从故事级资源库取数并按 `audio_category` 分流 —— 这一列与 Media tab
 * 一样是「素材池」,不是「时间线的投影」。`IN USE` 的判据是**这条 URL 是否
 * 那一列,音频落轨的幂等键本来就是 URL,语义等价)。
 */
export function DirectorPanelAudioLibrary({
  track,
  resources,
  clips,
  locked,
  onGenerate,
  onUpload,
  onAddToTimeline,
  footerChildren,
  lockedTitle,
}: {
  track: AudioTrackKind;
  resources?: DirectorResourcesApi;
  clips: DirectorClip[];
  locked?: boolean;
  onGenerate?: () => void;
  onUpload?: () => void;
  /** 把一条没落轨的音频加到时间线;不传就不画那个钮。 */
  onAddToTimeline?: (item: PanelAudioItem) => void;
  /** Music 的面板内生成表单占 Generate 的位。 */
  footerChildren?: React.ReactNode;
  lockedTitle?: string;
}) {
  const t = useDirectorStudioT();
  const usedUrls = useMemo(() => timelineAudioUrls(clips), [clips]);
  /*
   * 有资源库就用资源库;没有(只读示例页)退回时间线 clip 的投影 ——
   * 不然示例页的 Music / Voiceover 两 tab 会整块空掉。
   */
  const rows = useMemo(
    () =>
      resources
        ? panelAudioItems(resources.resources, TRACK_CATEGORY[track], usedUrls)
        : panelAudioItemsFromClips(clips, track),
    [resources, track, usedUrls, clips]
  );
  const loading = Boolean(resources?.isLoading);

  return (
    <div className="flex h-full flex-col gap-2 overflow-x-hidden">
      {loading && rows.length === 0 ? (
        <div className="px-3">
          <RowListSkeleton />
        </div>
      ) : rows.length === 0 ? (
        <DirectorPanelEmptyState
          title={t(track === 'vo' ? 'editor.noVoiceover' : 'editor.noMusic')}
          description={t(
            track === 'vo'
              ? 'editor.importVoiceover'
              : isToolAvailable('create-music')
                ? 'editor.generateMusic'
                : 'editor.importMusic'
          )}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-x-clip overflow-y-auto px-3">
          {rows.map((item) => (
            <div key={item.resourceId} className="w-full pb-0.5">
              {item.status === 'failed' ? (
                <AudioFailedRow
                  refundedCredits={item.failure?.refundedCredits ?? null}
                  onRetry={
                    resources &&
                    item.failure?.retryable &&
                    item.jobId &&
                    !locked
                      ? () => {
                          const jobId = item.jobId as string;
                          void resources.retry(jobId).then((next) => {
                            /* 失败静默 = 用户按了钮什么都没发生(本仓审查实锤)。 */
                            if (!next) {
                              toast.error(
                                'Could not retry that — try generating again.'
                              );
                            }
                          });
                        }
                      : undefined
                  }
                />
              ) : (
                <DirectorPanelAudioRow
                  track={track}
                  name={item.name}
                  url={item.url}
                  durationMs={item.durationMs}
                  inUse={item.inUse}
                  status={item.status}
                  onAddToTimeline={
                    /*
                     * (oa-rightpanel-voiceover.html)两条行各一个
                     * `aria-label="Add to timeline"`,而只有第一条挂
                     * `In Use`。同一段音乐铺两遍是正当操作,不该拦。
                     */
                    onAddToTimeline && !locked && item.url
                      ? () => onAddToTimeline(item)
                      : undefined
                  }
                />
              )}
            </div>
          ))}
        </div>
      )}
      <DirectorPanelFooter
        disabled={locked}
        generateTitle={lockedTitle}
        uploadTitle={lockedTitle}
        onUpload={onUpload}
        onGenerate={onGenerate}
      >
        {footerChildren}
      </DirectorPanelFooter>
    </div>
  );
}
