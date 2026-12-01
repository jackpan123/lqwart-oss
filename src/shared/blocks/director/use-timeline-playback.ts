'use client';

/**
 * rAF 主时钟推进播放头,媒体元素追赶时钟 —— 视频 clip 到界即切、bgm/vo 音轨
 * 同窗出声、字幕叠层随播放头(叠层本身由组件按 playheadMs 派生,这里不管)。
 *
 * 主时钟为准而不是拿 <video> 当钟:跨 clip 切换/变速/多条音轨对不齐是
 * NLE 连播的经典泥潭,单一时钟 + 漂移超阈值就 reseek 是最稳的形状。
 * 轨道静音是**播放侧**状态(不落库):导出侧的音量语义在 clip.volume 上,
 * 两者职责不同,别合并。
 *
 * 1. **播放头存进引擎自己的 ref,不再读渲染态**。此前 `play()` 读的是
 *    `depsRef.current.playheadMs`,而它只在渲染时赋值 —— 调用方
 *    `setPlayheadMs(x); seek(x); play();` 连着写时,`play()` 拿到的仍是上一帧
 *    的值,于是 "Preview scene from shot 2.3" 会从**上次停下的位置**开播。
 *    按播放钮不该有任何反应,更不该让时码空跑。
 *    素材没缓冲好时冻住主时钟,而不是让时码继续走、画面定在那儿 —— 后者会
 *    让整条片子越播越不同步。冻结有 8s 的硬上限:素材真挂了(404/解码失败)
 *    也得让播放头继续走,不能整个卡死。
 *
 * 时钟改成**逐帧累加**而不是"锚点 + 墙钟差":冻结/恢复只要不累加那一帧即可,
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import type { DirectorClip } from '@/shared/contracts/director';
import {
  directorClipDurationMs,
  directorClipSourceTimeMs,
} from '@/shared/lib/director-timeline-timing';

/** 媒体时钟与主时钟允许的漂移(秒);超过就 reseek。 */
const MAX_DRIFT_S = 0.3;
const STALL_GRACE_MS = 250;
/** 冻结的硬上限:素材真的取不到时也要继续走,别把播放卡死。 */
const STALL_GIVE_UP_MS = 8000;
const BUFFER_STALL_S = 0.5;
const BUFFER_READY_S = 2;

export interface TimelinePlaybackApi {
  playing: boolean;
  /** 播放中素材没缓冲好(超过宽限期):调用方画转圈层。 */
  stalled: boolean;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  /** 主时钟外的手动移动播放头(拖标尺/点击)时调用,保持引擎一致。 */
  seek: (ms: number) => void;
  mutedTracks: ReadonlySet<string>;
  toggleTrackMuted: (track: string) => void;
  /** 预览 <video> 挂载点:引擎接管 currentTime/播放/音量。 */
  videoRef: (el: HTMLVideoElement | null) => void;
  /** bgm/vo 的隐藏 <audio> 挂载点(按 clip.id 归属)。 */
  audioRef: (clipId: string) => (el: HTMLAudioElement | null) => void;
}

interface EngineDeps {
  playheadMs: number;
  setPlayheadMs: (ms: number) => void;
  totalMs: number;
  /** 播放头当前所在的视频 clip(组件已派生;引擎只负责让媒体追上时钟)。 */
  videoClip: DirectorClip | null;
  audioClips: DirectorClip[];
}

export function useTimelinePlayback(deps: EngineDeps): TimelinePlaybackApi {
  const [playing, setPlaying] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [mutedTracks, setMutedTracks] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const audioElsRef = useRef(new Map<string, HTMLAudioElement>());
  const rafRef = useRef(0);
  /** 引擎自己的播放头(唯一真相;渲染态只是它的镜像)。 */
  const headRef = useRef(deps.playheadMs);
  const lastFrameRef = useRef(0);
  /** 本帧是否判定为卡(立即冻结时钟);state 只在超过宽限期后才翻。 */
  const stallSinceRef = useRef<number | null>(null);

  // 渲染态镜像进 ref:rAF 环里读最新值,不重启环。
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const mutedRef = useRef(mutedTracks);
  mutedRef.current = mutedTracks;
  const playingRef = useRef(playing);
  playingRef.current = playing;

  const trackOf = (clip: DirectorClip) => clip.trackId.split(':').pop() ?? '';

  /** 让一个媒体元素对齐目标秒数/速率/音量/播放态;漂移小就不动它。 */
  const syncMedia = useCallback(
    (
      el: HTMLVideoElement | HTMLAudioElement,
      targetS: number,
      rate: number,
      volume: number,
      shouldPlay: boolean
    ) => {
      if (el.playbackRate !== rate) el.playbackRate = rate;
      const clamped = Math.max(0, Math.min(1, volume));
      if (el.volume !== clamped) el.volume = clamped;
      el.muted = clamped === 0;
      if (
        Number.isFinite(targetS) &&
        Math.abs(el.currentTime - targetS) > MAX_DRIFT_S
      ) {
        try {
          el.currentTime = targetS;
        } catch {
          // 元数据未就绪时赋值会抛,下一帧再追。
        }
      }
      if (shouldPlay && el.paused) void el.play().catch(() => undefined);
      if (!shouldPlay && !el.paused) el.pause();
    },
    []
  );

  /**
   * 当前视频元素能不能出画:`readyState>=2 && videoWidth>0` 是"有帧可画",
   */
  const videoStalled = useCallback(
    (el: HTMLVideoElement | null, wasStalled: boolean): boolean => {
      if (!el) return false;
      if (el.readyState < 2 || el.videoWidth === 0) return true;
      if (el.readyState >= 4) return false;
      try {
        const t = el.currentTime;
        for (let i = 0; i < el.buffered.length; i++) {
          if (el.buffered.start(i) <= t && t <= el.buffered.end(i)) {
            const ahead = el.buffered.end(i) - t;
            /* 迟滞:掉到 0.5s 以下算卡,要涨回 2s 才算好 —— 单一阈值会在*/
            return wasStalled ? ahead < BUFFER_READY_S : ahead < BUFFER_STALL_S;
          }
        }
      } catch {
        /* buffered 在个别状态下会抛,按不卡处理。 */
      }
      return false;
    },
    []
  );

  /** 每帧:让视频/音频元素追上给定时刻。pause 态也跑一次(seek 后对齐)。 */
  const syncFrame = useCallback(
    (nowMs: number) => {
      const d = depsRef.current;
      const muted = mutedRef.current;
      const isPlaying = playingRef.current;

      const video = videoElRef.current;
      const clip = d.videoClip;
      if (video && clip) {
        const withinS = directorClipSourceTimeMs(clip, nowMs) / 1000;
        syncMedia(
          video,
          withinS,
          clip.speed,
          muted.has('video') ? 0 : clip.volume,
          isPlaying
        );
      } else if (video && !video.paused) {
        video.pause();
      }

      for (const audio of d.audioClips) {
        const el = audioElsRef.current.get(audio.id);
        if (!el) continue;
        const endMs = audio.timelineStartMs + directorClipDurationMs(audio);
        const active = nowMs >= audio.timelineStartMs && nowMs < endMs;
        if (!active) {
          if (!el.paused) el.pause();
          continue;
        }
        syncMedia(
          el,
          directorClipSourceTimeMs(audio, nowMs) / 1000,
          audio.speed,
          muted.has(trackOf(audio)) ? 0 : audio.volume,
          isPlaying
        );
      }
    },
    [syncMedia]
  );

  const stopLoop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    stallSinceRef.current = null;
    setStalled(false);
  }, []);

  const pause = useCallback(() => {
    setPlaying(false);
    playingRef.current = false;
    stopLoop();
    videoElRef.current?.pause();
    for (const el of audioElsRef.current.values()) el.pause();
  }, [stopLoop]);

  const play = useCallback(() => {
    const d = depsRef.current;
    if (d.totalMs <= 0) return;
    const startMs = headRef.current >= d.totalMs - 40 ? 0 : headRef.current;
    headRef.current = startMs;
    setPlaying(true);
    playingRef.current = true;
    lastFrameRef.current = performance.now();
    stallSinceRef.current = null;
    cancelAnimationFrame(rafRef.current);

    const tick = () => {
      if (!playingRef.current) return;
      const now = performance.now();
      const delta = now - lastFrameRef.current;
      lastFrameRef.current = now;

      /* 卡顿:冻住时钟(不累加),超过宽限期才亮转圈;冻太久就放弃冻结,
         让播放头继续走 —— 素材真挂了也不能把整条片子卡死。 */
      const isStalled = videoStalled(
        videoElRef.current,
        stallSinceRef.current !== null
      );
      if (isStalled) {
        if (stallSinceRef.current === null) stallSinceRef.current = now;
        const held = now - stallSinceRef.current;
        if (held >= STALL_GRACE_MS) setStalled(true);
        if (held < STALL_GIVE_UP_MS) {
          syncFrame(headRef.current);
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
      } else if (stallSinceRef.current !== null) {
        stallSinceRef.current = null;
        setStalled(false);
      }

      const total = depsRef.current.totalMs;
      const next = headRef.current + delta;
      if (next >= total) {
        headRef.current = total;
        depsRef.current.setPlayheadMs(total);
        syncFrame(total);
        pause();
        return;
      }
      headRef.current = next;
      depsRef.current.setPlayheadMs(next);
      syncFrame(next);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [pause, syncFrame, videoStalled]);

  const seek = useCallback(
    (ms: number) => {
      // 无论播放与否都先落进引擎的播放头 —— play() 只认这一个真相源。
      headRef.current = ms;
      if (playingRef.current) {
        lastFrameRef.current = performance.now();
        stallSinceRef.current = null;
      } else {
        syncFrame(ms);
      }
    },
    [syncFrame]
  );

  const toggle = useCallback(() => {
    if (playingRef.current) pause();
    else play();
  }, [pause, play]);

  const toggleTrackMuted = useCallback((track: string) => {
    setMutedTracks((prev) => {
      const next = new Set(prev);
      if (next.has(track)) next.delete(track);
      else next.add(track);
      return next;
    });
  }, []);

  /* 外部(拖标尺/点时间线)改了播放头而没走 seek 时,引擎的播放头也要跟上:
     暂停态下这是唯一的同步点。播放中不认渲染态,避免把 rAF 拽回去。 */
  useEffect(() => {
    if (!playingRef.current) headRef.current = deps.playheadMs;
  }, [deps.playheadMs]);

  // 静音切换即时生效(不等下一次 seek/播放帧)。
  useEffect(() => {
    syncFrame(headRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mutedTracks]);

  // 切后台自动暂停:rAF 停摆但已播的音频元素不会停,主时钟冻结 + 音轨
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && playingRef.current) {
        pause();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [pause]);

  // 卸载兜底。
  useEffect(() => stopLoop, [stopLoop]);

  const videoRef = useCallback((el: HTMLVideoElement | null) => {
    videoElRef.current = el;
  }, []);

  const audioRef = useCallback(
    (clipId: string) => (el: HTMLAudioElement | null) => {
      if (el) audioElsRef.current.set(clipId, el);
      else audioElsRef.current.delete(clipId);
    },
    []
  );

  return {
    playing,
    stalled,
    play,
    pause,
    toggle,
    seek,
    mutedTracks,
    toggleTrackMuted,
    videoRef,
    audioRef,
  };
}
