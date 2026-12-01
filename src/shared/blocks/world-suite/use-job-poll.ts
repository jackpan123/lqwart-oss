'use client';

/**
 * 轻量 job 轮询 —— Create World 弹窗与 World Cam 的追单用。
 *
 * 为什么不用 useGenerationJob:那个 hook 绑着 StatusChannel(SSE 优先)与
 * 网格追单格的生命周期;这里要的是「弹窗里等一个 pano / 一个 3D 世界」,
 * 3s 轮询 GET /api/jobs/{id} 足够,且分钟级的 3D 任务本来就不需要亚秒推送。
 * 终态后停表;jobId 换新即重置。
 */
import { useEffect, useRef, useState } from 'react';

import { mapKernelState, type JobUiStatus } from '@/shared/lib/job-status-map';

export interface PolledJob {
  status: JobUiStatus | 'idle';
  /** media_asset r2Key 列表(SUCCEEDED 后非空)。 */
  assetRefs: string[];
  errorCode: string | null;
}

const IDLE: PolledJob = { status: 'idle', assetRefs: [], errorCode: null };

export function useJobPoll(
  jobId: string | null,
  opts?: { intervalMs?: number; onSettled?: (view: PolledJob) => void }
): PolledJob {
  const [view, setView] = useState<PolledJob>(IDLE);
  const onSettledRef = useRef(opts?.onSettled);
  useEffect(() => {
    onSettledRef.current = opts?.onSettled;
  });

  useEffect(() => {
    if (!jobId) {
      setView(IDLE);
      return;
    }
    let stopped = false;
    setView({ status: 'pending', assetRefs: [], errorCode: null });

    const tick = async () => {
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
          cache: 'no-store',
        });
        const payload = (await res.json()) as {
          data?: { state?: string; assetRefs?: string[]; errorCode?: string | null };
        };
        const snap = payload?.data;
        if (!snap?.state || stopped) return;
        const status = mapKernelState(snap.state);
        const next: PolledJob = {
          status,
          assetRefs: snap.assetRefs ?? [],
          errorCode: snap.errorCode ?? null,
        };
        setView(next);
        if (status === 'completed' || status === 'failed') {
          stopped = true;
          clearInterval(timer);
          onSettledRef.current?.(next);
        }
      } catch {
        // 网络抖动:下一拍再试,不进失败态(失败只能由内核终态判定)。
      }
    };
    const timer = setInterval(tick, opts?.intervalMs ?? 3_000);
    void tick();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- interval 不热更
  }, [jobId]);

  return view;
}
