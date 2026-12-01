/**
 * useJobAssets —— 任务产物读取 hook。
 *
 * 职责:任务进入终态成功后,拉一次 `/api/jobs/:id/assets` 换取带时效的
 * 预签名 URL,驱动 <video>/<img> 渲染。
 *
 * 为什么不在 useGenerationJob 里顺手做:那个 hook 订阅的是**进度通道**
 * (SSE/轮询),职责是状态机;产物读取是一次性的 HTTP GET,且只在成功态
 * 发生。混在一起会让进度通道的每一帧都可能触发签名请求。
 *
 * 状态设计:结果里**连带存 jobId**,对外视图由渲染期派生 ——
 * `loading` 与「上一个任务的产物要不要清掉」都不靠 effect 里 setState 得到。
 * 这样切换任务时旧产物立刻消失(而不是等一次额外渲染),也避开了
 * effect 内同步 setState 的级联渲染。effect 只负责发请求。
 */
'use client';

import { useEffect, useRef, useState } from 'react';

import { itemEnvelope } from '@/shared/contracts/http-envelope';
import { JobAssetsResult, type JobAsset } from '@/shared/contracts/jobs';

const AssetsEnvelope = itemEnvelope(JobAssetsResult);

export interface JobAssetsView {
  assets: JobAsset[];
  loading: boolean;
  /** 拉取失败(网络/上游 R2 未配置)。null = 没出过错。 */
  error: string | null;
}

interface FetchedResult {
  jobId: string;
  assets: JobAsset[];
  error: string | null;
}

const NO_ASSETS: JobAsset[] = [];

export function useJobAssets(
  jobId: string | null,
  status: string
): JobAssetsView {
  const [result, setResult] = useState<FetchedResult | null>(null);
  /** 已发起过请求的 jobId —— 防同一任务在 re-render 中重复请求。 */
  const requestedRef = useRef<string | null>(null);

  useEffect(() => {
    // 只在终态成功后取一次:失败态没有产物,生成中取了也是空。
    if (!jobId || status !== 'completed') return;
    if (requestedRef.current === jobId) return;

    requestedRef.current = jobId;
    let cancelled = false;

    void (async () => {
      try {
        const res = await fetch(`/api/jobs/${jobId}/assets`, {
          cache: 'no-store',
        });
        const payload: unknown = await res.json();
        if (cancelled) return;
        const ok = AssetsEnvelope.safeParse(payload);
        setResult(
          ok.success
            ? { jobId, assets: ok.data.data.assets, error: null }
            : { jobId, assets: NO_ASSETS, error: '产物读取失败' }
        );
      } catch {
        if (!cancelled) {
          setResult({ jobId, assets: NO_ASSETS, error: '产物读取失败' });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [jobId, status]);

  // 渲染期派生:结果属于当前 jobId 才作数,否则等同「还没拿到」——
  // 切任务时上一个任务的视频不会残留在新任务的界面上。
  const current = result && result.jobId === jobId ? result : null;
  return {
    assets: current?.assets ?? NO_ASSETS,
    loading: Boolean(jobId) && status === 'completed' && current === null,
    error: current?.error ?? null,
  };
}
