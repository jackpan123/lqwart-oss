'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  directorTrackId,
  type DirectorBoard,
  type DirectorClip,
} from '@/shared/contracts/director';
import {
  directorCanvasStyle,
  directorPictureStyle,
  directorVisualTransform,
} from '@/shared/contracts/director-visual';
import {
  directorClipDurationMs as clipDurationMs,
  directorPictureClipAt,
  directorScenePreviewClips,
} from '@/shared/lib/director-timeline-timing';
import { cn } from '@/shared/lib/utils';

import { DirectorCaptionOverlay } from './director-caption-overlay';
import { DirectorFilterPreview } from './director-filter-preview';
import { DirectorStageEmptyState } from './director-stage-empty-state';
import { DirectorPlayButton } from './director-stage-play-button';
import { formatTimecode } from './director-stage-timecode';
import { useDirectorStudioT } from './director-studio-i18n';
import { IconCloseCircleFill } from './director-topbar-icons';
import { resolveDirectorPictureClip } from './timeline-picture';
import { useTimelinePlayback } from './use-timeline-playback';

export function DirectorStandalonePreview({
  open,
  onOpenChange,
  board,
  clips: allClips,
  filtersHidden = false,
  storyId,
  sceneId,
  onPlaybackReview,
  /** Scene 行的 ▶ 传它:从该镜头对应的片段起播(顶栏 Preview 不传 = 从头)。 */
  fromShotId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  board: DirectorBoard | null;
  clips: DirectorClip[];
  filtersHidden?: boolean;
  storyId: string;
  fromShotId?: string | null;
  sceneId?: string | null;
  onPlaybackReview?: () => void;
}) {
  const t = useDirectorStudioT();
  const [playheadMs, setPlayheadMs] = useState(0);
  const previewScene = sceneId
    ? board?.scenes.find((scene) => scene.id === sceneId)
    : undefined;
  const clips = useMemo(
    () =>
      sceneId
        ? directorScenePreviewClips(
            allClips,
            new Set(previewScene?.shots.map((shot) => shot.id) ?? []),
            directorTrackId(storyId, 'video'),
            previewScene?.productionPlan
          )
        : allClips,
    [allClips, previewScene, sceneId, storyId]
  );

  const videoClips = useMemo(
    () =>
      clips
        .filter((c) => c.trackId === directorTrackId(storyId, 'video'))
        .sort((a, b) => a.timelineStartMs - b.timelineStartMs),
    [clips, storyId]
  );
  const audioClips = useMemo(
    () =>
      clips.filter(
        (c) =>
          c.trackId === directorTrackId(storyId, 'bgm') ||
          c.trackId === directorTrackId(storyId, 'vo')
      ),
    [clips, storyId]
  );
  const captionClips = useMemo(
    () =>
      clips.filter((c) => c.trackId === directorTrackId(storyId, 'captions')),
    [clips, storyId]
  );

  /*     `Math.max(15_000, …)` 的地板会让 8 秒的片子播完后空跑 7 秒)。 */
  const totalMs = useMemo(
    () =>
      previewScene?.productionPlan?.targetDurationMs ??
      clips.reduce(
        (max, c) => Math.max(max, c.timelineStartMs + clipDurationMs(c)),
        0
      ),
    [clips, previewScene]
  );

  // Freeze the actual final composition, including an underlying longer layer.
  const shownClip = directorPictureClipAt(
    videoClips,
    totalMs > 0 && playheadMs >= totalMs ? totalMs - 1 : playheadMs
  );
  const shown = shownClip ? resolveDirectorPictureClip(board, shownClip) : null;

  const caption = captionClips.find(
    (c) =>
      playheadMs >= c.timelineStartMs &&
      playheadMs < c.timelineStartMs + clipDurationMs(c)
  );

  const playback = useTimelinePlayback({
    playheadMs,
    setPlayheadMs,
    totalMs,
    videoClip: shown?.mediaType === 'video' ? shown.clip : null,
    audioClips,
  });
  const { play, pause, toggle, seek } = playback;

  /* 打开即从头(或从指定镜头)连播;关闭即暂停。 */
  const filterBoxRef = useRef<HTMLDivElement>(null);
  const openedRef = useRef(false);
  useEffect(() => {
    if (!open) {
      if (openedRef.current) {
        openedRef.current = false;
        pause();
      }
      return;
    }
    if (openedRef.current) return;
    openedRef.current = true;

    document
      .querySelectorAll<HTMLMediaElement>('video, audio')
      .forEach((el) => {
        if (!el.paused) el.pause();
      });
    const start = fromShotId
      ? (videoClips.find((c) => c.shotId === fromShotId)?.timelineStartMs ?? 0)
      : 0;
    setPlayheadMs(start);
    seek(start);
    if (totalMs > 0) play();
  }, [open, fromShotId, videoClips, totalMs, play, pause, seek]);

  /* 空格切播放:捕获阶段拦,先 blur —— 否则焦点在关闭钮上时空格会"点"它。 */
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      event.preventDefault();
      event.stopPropagation();
      (document.activeElement as HTMLElement | null)?.blur?.();
      toggle();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, toggle]);

  const onScrub = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (totalMs <= 0) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const ratio = Math.min(
        1,
        Math.max(0, (event.clientX - rect.left) / rect.width)
      );
      const next = Math.round(ratio * totalMs);
      setPlayheadMs(next);
      seek(next);
    },
    [seek, totalMs]
  );

  const progress = totalMs > 0 ? Math.min(1, playheadMs / totalMs) : 0;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/90" />
        <Dialog.Content
          className="fixed inset-0 z-50 flex items-center justify-center outline-none"
          data-testid="director-standalone-preview"
        >
          <Dialog.Title className="sr-only">
            {t('editor.videoPreview')}
          </Dialog.Title>
          <div className="relative flex h-[90vh] w-[90vw] flex-col overflow-hidden rounded-2xl bg-[#101112]">
            <Dialog.Close
              title={t('editor.closePreview')}
              aria-label={t('editor.closePreview')}
              className="absolute top-3 right-3 z-10 cursor-pointer text-white/70 transition-colors hover:text-white"
            >
              <IconCloseCircleFill className="size-6" />
            </Dialog.Close>

            <div
              className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black"
              style={{ containerType: 'size' }}
            >
              <div
                ref={filterBoxRef}
                className="relative overflow-hidden bg-black"
                style={directorCanvasStyle(board?.story.aspectRatio)}
              >
                {totalMs <= 0 ? (
                  <DirectorStageEmptyState context="timeline" />
                ) : shown ? (
                  shown.mediaType === 'video' ? (
                    <video
                      key={shown.url}
                      ref={playback.videoRef}
                      crossOrigin="anonymous"
                      src={corsSafeUrl(shown.url)}
                      playsInline
                      preload="auto"
                      className="bg-black"
                      style={directorPictureStyle(
                        directorVisualTransform(shown.clip.style)
                      )}
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={shown.url}
                      crossOrigin="anonymous"
                      src={corsSafeUrl(shown.url)}
                      alt=""
                      className="bg-black"
                      style={directorPictureStyle(
                        directorVisualTransform(shown.clip.style)
                      )}
                    />
                  )
                ) : null}

                {totalMs > 0 ? (
                  <DirectorFilterPreview
                    clips={clips}
                    hidden={filtersHidden}
                    timeMs={
                      totalMs > 0
                        ? Math.min(playheadMs, totalMs - 1)
                        : playheadMs
                    }
                    container={filterBoxRef}
                    visual={directorVisualTransform(shown?.clip.style)}
                  />
                ) : null}
                {playback.stalled ? (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30">
                    <div className="size-10 animate-spin rounded-full border-2 border-white/15 border-t-[#fb23c2]" />
                  </div>
                ) : null}

                {caption?.text ? (
                  <DirectorCaptionOverlay
                    caption={caption}
                    aspectRatio={board?.story.aspectRatio}
                  />
                ) : null}

                {/* 音轨:与时间线同一只引擎驱动的隐藏元素。 */}
                {audioClips.map((clip) =>
                  clip.resourceUrl ? (
                    <audio
                      key={clip.id}
                      ref={playback.audioRef(clip.id)}
                      src={clip.resourceUrl}
                      preload="auto"
                      className="hidden"
                    />
                  ) : null
                )}
              </div>
            </div>

            {/* 运输条:进度条 + size-8 播放钮 + 品牌色当前 / 白色总长。 */}
            <div className="shrink-0">
              <div
                onPointerDown={onScrub}
                className="group relative h-1 cursor-pointer bg-white/10 transition-[height] hover:h-1.5"
              >
                <div
                  className="absolute inset-y-0 left-0 bg-[#fb23c2]"
                  style={{ width: `${progress * 100}%` }}
                />
              </div>
              <div className="flex items-center gap-3 px-4 py-3">
                <DirectorPlayButton
                  isPlaying={playback.playing}
                  onClick={toggle}
                  size="32"
                  color="white"
                  disabled={totalMs <= 0}
                />
                <span
                  className={cn(
                    'text-[12px] leading-4 font-semibold tracking-[0.05px] tabular-nums'
                  )}
                >
                  <span className="text-[#fb23c2]">
                    {formatTimecode(playheadMs)}
                  </span>
                  <span className="text-white">
                    {' '}
                    / {formatTimecode(totalMs)}
                  </span>
                </span>
                {onPlaybackReview ? (
                  <button
                    type="button"
                    onClick={() => {
                      pause();
                      onPlaybackReview();
                    }}
                    className="ml-auto rounded-lg border border-white/15 px-3 py-1.5 text-[12px] text-white hover:bg-white/10"
                  >
                    播放验收
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
