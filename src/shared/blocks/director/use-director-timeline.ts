'use client';

/**
 * Director 时间线数据环(P5b):clips 一次取全 + 写后整刷(board 环同款
 * 策略;单 story clip 量小,增量补丁不值得对账)。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import type {
  DirectorClip,
  DirectorClipCreateInput,
  DirectorClipPatchInput,
  DirectorTimelineTrackPatchInput,
  DirectorTimelineTrackState,
} from '@/shared/contracts/director';
import {
  clipEditState,
  sameClipEditState,
  type DirectorClipEdit,
} from '@/shared/contracts/director-clip-edit';

interface Envelope<T> {
  success: boolean;
  data?: T;
}

async function call<T = unknown>(
  url: string,
  init?: RequestInit
): Promise<T | null> {
  try {
    const res = await fetch(url, init);
    const payload = (await res.json()) as Envelope<T>;
    if (!payload.success) return null;
    return (payload.data ?? ({} as T)) as T;
  } catch {
    return null;
  }
}

const json = (body: unknown, method = 'POST'): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 冷启瞬时 5xx 抖动下首载别一枪判死(报错≠终局),退避重试再收口。 */
const READ_RETRIES = 2;
const RETRY_BASE_MS = 500;

export function useDirectorTimeline(storyId: string, enabled: boolean) {
  const [loaded, setLoaded] = useState(false);
  const [clips, setClips] = useState<DirectorClip[]>([]);
  /**
   * 轨道开关(0077)。与 clips 分开一条请求:它的写面是**乐观的**
   * (拨一下要立刻听见静音),整刷会把刚拨的那一下闪回去。
   */
  const [tracks, setTracks] = useState<DirectorTimelineTrackState[]>([]);
  /** 乐观写要拿"拨之前"的那份做回滚锚 —— 不能等 setState 的 updater 跑。 */
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const aliveRef = useRef(true);

  const reload = useCallback(async () => {
    // Read retries also cover a failed refresh after a successful edit.
    const retries = READ_RETRIES;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(RETRY_BASE_MS * 2 ** (attempt - 1));
      if (!aliveRef.current) return;
      const data = await call<{ clips: DirectorClip[] }>(
        `/api/director/stories/${storyId}/clips`
      );
      if (!aliveRef.current) return;
      if (data) {
        setLoaded(true);
        setClips(data.clips);
        return data.clips;
      }
    }
  }, [storyId]);

  const reloadTracks = useCallback(async () => {
    const data = await call<{ tracks: DirectorTimelineTrackState[] }>(
      `/api/director/stories/${storyId}/tracks`
    );
    if (!aliveRef.current || !data) return;
    setTracks(data.tracks);
  }, [storyId]);

  useEffect(() => {
    aliveRef.current = true;
    if (enabled) {
      void reload();
      void reloadTracks();
    }
    return () => {
      aliveRef.current = false;
    };
  }, [enabled, reload, reloadTracks]);

  /**
   * 拨轨道开关。**先落本地再发请求**:静音是即时反馈的动作,等一个往返
   * 才闭嘴会被当成"点了没反应";请求失败就把这一位翻回去(不静默吞)。
   */
  const patchTrack = useCallback(
    async (trackId: string, patch: DirectorTimelineTrackPatchInput) => {
      const rollback = tracksRef.current;
      setTracks((prev) =>
        prev.map((t) => (t.trackId === trackId ? { ...t, ...patch } : t))
      );
      const res = await call<{ track: DirectorTimelineTrackState }>(
        `/api/director/tracks/${encodeURIComponent(trackId)}`,
        json(patch, 'PATCH')
      );
      if (!aliveRef.current) return false;
      if (!res?.track) {
        setTracks(rollback);
        return false;
      }
      const landed = res.track;
      setTracks((prev) =>
        prev.map((t) => (t.trackId === landed.trackId ? landed : t))
      );
      return true;
    },
    []
  );

  const createClip = useCallback(
    async (input: DirectorClipCreateInput) => {
      const created = await call<{ clipId: string }>(
        `/api/director/stories/${storyId}/clips`,
        json(input)
      );
      if (created) await reload();
      return created?.clipId ?? null;
    },
    [storyId, reload]
  );

  const patchClip = useCallback(
    async (clipId: string, patch: DirectorClipPatchInput) => {
      const ok = await call(
        `/api/director/clips/${clipId}`,
        json(patch, 'PATCH')
      );
      if (ok) await reload();
      return ok != null;
    },
    [reload]
  );

  /**
   * 批量补丁(涟漪编辑:视频轨改一条,后面所有 clip 跟移)。
   *
   * 没有批量端点,但**整刷只做一次** —— 每条各自 reload 会让时间轴在一次
   * 拖拽后闪 N 遍,且中途的快照互相矛盾(前一条已移、后一条没移)。
   * 单条失败不回滚:时间轴是可撤销的编辑面,半成功比整批丢弃更好修。
   */
  const patchClips = useCallback(
    async (
      patches: { clipId: string; patch: DirectorClipPatchInput }[]
    ): Promise<boolean> => {
      if (patches.length === 0) return true;
      let allOk = true;
      for (const { clipId, patch } of patches) {
        const ok = await call(
          `/api/director/clips/${clipId}`,
          json(patch, 'PATCH')
        );
        if (ok == null) allOk = false;
      }
      await reload();
      return allOk;
    },
    [reload]
  );

  /** 在 atMs 处切开一条 clip;返回右半的 clipId。 */
  const splitClip = useCallback(
    async (clipId: string, atMs: number) => {
      const res = await call<{ clipId: string; shotId?: string }>(
        `/api/director/clips/${clipId}/split`,
        json({ atMs })
      );
      if (res) await reload();
      return res?.clipId ?? null;
    },
    [reload]
  );

  const editClips = useCallback(
    async (edit: DirectorClipEdit) => {
      const result = await call(
        `/api/director/stories/${storyId}/clips/edit`,
        json(edit)
      );
      const refreshed = await reload();
      // The write may commit before its HTTP response is lost. Reconcile the
      // exact requested state so the successful operation still enters history;
      // never replay a mutation merely because its response failed.
      if (result !== null) return true;
      return Boolean(
        refreshed &&
          edit.changes.every((change) => {
            const clip = refreshed.find((c) => c.id === change.id);
            return sameClipEditState(
              clip ? clipEditState(clip) : null,
              change.next
            );
          })
      );
    },
    [storyId, reload]
  );

  const deleteClip = useCallback(
    async (clipId: string) => {
      const ok = await call(`/api/director/clips/${clipId}`, {
        method: 'DELETE',
      });
      if (ok) await reload();
      return ok != null;
    },
    [reload]
  );

  return {
    loaded,
    clips,
    tracks,
    reload,
    createClip,
    patchClip,
    patchClips,
    patchTrack,
    splitClip,
    editClips,
    deleteClip,
  };
}

type FullTimelineApi = ReturnType<typeof useDirectorTimeline>;

/**
 * 消费方契约。`patchClips`(涟漪批量)、`splitClip`(切分)与
 * `tracks`/`patchTrack`(轨道开关)按**可选**暴露:只读示例壳
 * (director-example-shell)手写的 stub 只实现基础动作,把这些做成必选会
 * 逼着别人的文件跟着改 —— 消费方自己判空降级即可(示例是只读的,轨道
 * 开关在那里本来也只该活在内存里)。
 */
export type DirectorTimelineApi = Omit<
  FullTimelineApi,
  'patchClips' | 'splitClip' | 'tracks' | 'patchTrack' | 'loaded' | 'editClips'
> &
  Partial<
    Pick<
      FullTimelineApi,
      | 'patchClips'
      | 'splitClip'
      | 'tracks'
      | 'patchTrack'
      | 'loaded'
      | 'editClips'
    >
  >;
