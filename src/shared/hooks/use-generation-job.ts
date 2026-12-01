/**
 * useGenerationJob——生成任务状态 hook（轨C;手册卷2-12 签名的 W2 落地）。
 *
 * 职责:给定 jobId,经 StatusChannel（SSE 优先、自动降级轮询）订阅任务
 * 进度,输出 GenerationJobView 驱动 UI。jobId=null → idle;jobId 变化 →
 * 重置视图并重新订阅;终态边沿**恰一次**触发 onSettled（同一 job 不重复,
 * 以 ref 记录已结算 jobId);卸载清理订阅。
 *
 * phase/progress/etaSeconds/queuePosition 为手册 02-12 的字段位透传——
 * W2 kernel 不产值,恒 undefined;W3 视频域点亮后自然流经,hook 不改。
 */
'use client';

import { useEffect, useRef, useState } from 'react';

import {
  createStatusChannel,
  type StatusChannel,
  type StatusTransport,
} from './status-channel';
import { isTerminalUiStatus, mapKernelState } from '@/shared/lib/job-status-map';

export interface GenerationJobView {
  jobId: string | null;
  /** kernel 权威点形态原文（未收到首帧前为 null）。 */
  state: string | null;
  status: 'idle' | 'pending' | 'generating' | 'completed' | 'failed';
  /** 终态成功的 media_asset r2Key 列表（真实资产 URL 服务归后续工单）。 */
  assetRefs: string[];
  errorCode: string | null;
  /** 供应商原话,仅供文案分类,不直接展示。 */
  providerMessage?: string | null;
  transport: StatusTransport | null;
  // —— 手册 02-12 字段位（W2 恒 undefined 透传,W3 视频域产值）——
  phase?: string;
  progress?: number;
  etaSeconds?: number;
  queuePosition?: number;
}

export interface UseGenerationJobOptions {
  /** 终态边沿回调（completed/failed 各恰一次;积分刷新等副作用挂这里）。 */
  onSettled?(view: GenerationJobView): void;
}

function idleView(): GenerationJobView {
  return {
    jobId: null,
    state: null,
    status: 'idle',
    assetRefs: [],
    errorCode: null,
    transport: null,
  };
}

function initialViewFor(jobId: string): GenerationJobView {
  // 有 jobId 即已 accept 成功（初始态 ACCEPTED)——首帧未到前按 pending 呈现。
  return {
    jobId,
    state: null,
    status: 'pending',
    assetRefs: [],
    errorCode: null,
    transport: null,
  };
}

export function useGenerationJob(
  jobId: string | null,
  opts?: UseGenerationJobOptions,
): GenerationJobView {
  const [view, setView] = useState<GenerationJobView>(() =>
    jobId === null ? idleView() : initialViewFor(jobId),
  );

  // 最新视图镜像:通道回调在 React 渲染外到达,从 ref 同步读避免闭包陈旧。
  const viewRef = useRef(view);
  // 已触发过 onSettled 的 jobId——同一 job 跨事件/跨重订阅只结算一次。
  const settledJobRef = useRef<string | null>(null);
  // onSettled 恒走最新闭包,且其身份变化不导致重订阅(effect 内更新,渲染期不碰 ref)。
  const onSettledRef = useRef(opts?.onSettled);
  const onSettled = opts?.onSettled;
  useEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);

  // 通道惰性单例(组件生命周期内复用;订阅级状态都在 subscribe 闭包里)。
  const channelRef = useRef<StatusChannel | null>(null);

  useEffect(() => {
    if (jobId === null) {
      viewRef.current = idleView();
      setView(viewRef.current);
      return;
    }

    // jobId 变化(或首次)→ 重置视图重新订阅。
    viewRef.current = initialViewFor(jobId);
    setView(viewRef.current);

    const channel = (channelRef.current ??= createStatusChannel());

    const commit = (next: GenerationJobView) => {
      viewRef.current = next;
      setView(next);
    };

    const unsubscribe = channel.subscribe(jobId, {
      onEvent: (ev) => {
        const prev = viewRef.current;
        const status = mapKernelState(ev.state);
        const next: GenerationJobView = {
          ...prev,
          jobId,
          state: ev.state,
          status,
          assetRefs: ev.assetRefs ?? prev.assetRefs,
          // SSE 帧无 errorCode 字段(undefined)→ 保留既值;快照面显式给值(含 null)。
          errorCode: ev.errorCode === undefined ? prev.errorCode : ev.errorCode,
          providerMessage:
            ev.providerMessage === undefined
              ? prev.providerMessage
              : ev.providerMessage,
          phase: ev.phase,
          progress: ev.progress,
          etaSeconds: ev.etaSeconds,
          queuePosition: ev.queuePosition,
        };
        commit(next);
        if (isTerminalUiStatus(status) && settledJobRef.current !== jobId) {
          settledJobRef.current = jobId;
          onSettledRef.current?.(next);
        }
      },
      onTransportChange: (t) => {
        commit({ ...viewRef.current, transport: t });
      },
      onError: (e) => {
        // 传输层抖动不进视图(errorCode 属任务域);留观测痕迹即可。
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[useGenerationJob] channel error for', jobId, e);
        }
      },
    });

    return unsubscribe;
  }, [jobId]);

  return view;
}
