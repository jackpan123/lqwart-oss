'use client';

/**
 * Director 生成接线的数据环(P3):提交 → 追单 → 对账落版本。
 *
 * - 提交走统一总线 `POST /api/forms/creations/{tool}:{model}`,幂等键纪律
 *   与 world-suite/submit 同款(网络失败保留同键、拿到明确回应即弃);
 *   `toolParams.directorStoryId/directorShotId` 打归属标(worldId 先例)。
 * - 产物落版本在**服务端** reconcile(POST /api/director/stories/:id/reconcile):
 *   客户端在 job 成功那刻可能已关标签页,挂载对账把账补平;追单格的
 *   settle 边沿只负责触发一次对账 + 整刷板。
 * - 追单格渲染交给调用方(一 job 一 <LiveGenerationCell>,hooks 不能循环)。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { creationFormId } from '@/config/tools/form-id';
import { executionErrorCopy } from '@/shared/blocks/image-suite/execution-errors';
import { useAppContext } from '@/shared/contexts/app';
import type { DirectorReconcileResult } from '@/shared/contracts/director';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { JobSubmitResult } from '@/shared/contracts/jobs';
import type { GenerationJobView } from '@/shared/hooks/use-generation-job';
import {
  isUserSignalLive,
  onUserSignal,
} from '@/shared/lib/user-signal-socket';

import type { DirectorBoardApi } from './use-director-board';

const SubmitEnvelope = itemEnvelope(JobSubmitResult);

export interface DirectorTrackedJob {
  jobId: string;
  shotId: string;
  modelName: string;
  /** 失败人话(executionErrorCopy);有值 = 追单格换失败格。 */
  failure?: string;
}

export interface DirectorSubmitRequest {
  /** 表单 tool 段(create-video / animate-video / modify-video / …)。 */
  tool: string;
  /** canonicalModelId —— formId 的模型段。 */
  modelSlug: string;
  /** 追单格标题用的展示名。 */
  modelName: string;
  shotId: string;
  /** 提交体(tool 与归属标由 hook 注入,别在这里带)。 */
  input: Record<string, unknown>;
}

export type DirectorSubmitResult =
  | { ok: true; jobId: string }
  | { ok: false; message: string };

function submitErrorMessage(code: string | null, message?: string): string {
  if (code === 'insufficient_credits')
    return 'Not enough credits — top up to generate.';
  if (code === 'rate_limited') return 'Too fast — try again in a second.';
  if (code === 'model_unavailable')
    return 'This model is unavailable right now.';
  if (code === 'unauthenticated') return 'Sign in to generate.';
  if ((code === 'validation' || code === 'conflict') && message) return message;
  return "Generation didn't start. Try again.";
}

/** 刚提交的 job 在这个窗口内不会被并发对账的旧快照挤掉。 */
const RECENT_SUBMIT_MS = 15_000;

export function useDirectorGeneration(
  storyId: string,
  board: DirectorBoardApi,
  enabled: boolean
) {
  const { refreshCredits } = useAppContext();
  const [tracked, setTracked] = useState<DirectorTrackedJob[]>([]);
  const aliveRef = useRef(true);
  /** 幂等键槽(网络失败保留同键重试,拿到明确回应即弃)。 */
  const keysRef = useRef<Record<string, string>>({});
  /** 单飞闸 + 「刚提交」窗口:对账响应是旧快照时不把新单挤掉。 */
  const reconcilingRef = useRef<Promise<DirectorReconcileResult | null> | null>(
    null
  );
  const recentRef = useRef<Map<string, number>>(new Map());

  const reconcile =
    useCallback(async (): Promise<DirectorReconcileResult | null> => {
      if (reconcilingRef.current) return reconcilingRef.current;
      const run = (async () => {
        try {
          const res = await fetch(
            `/api/director/stories/${storyId}/reconcile`,
            { method: 'POST' }
          );
          const payload = (await res.json()) as {
            success?: boolean;
            data?: DirectorReconcileResult;
          };
          if (!payload.success || !payload.data) return null;
          const result = payload.data;
          if (aliveRef.current) {
            setTracked((prev) => {
              const serverIds = new Set(result.active.map((a) => a.jobId));
              const failedById = new Map(
                result.failed.map((f) => [f.jobId, f])
              );
              const now = Date.now();
              const keep = prev
                .filter((t) => !serverIds.has(t.jobId))
                // 服务端报了终态失败的先翻失败格,再谈去留 —— 否则追单格
                // 没挂载(切了视图/镜头)的失败单会被下面的窗口过滤静默吞掉。
                .map((t) => {
                  const failedInfo = failedById.get(t.jobId);
                  return failedInfo && t.failure === undefined
                    ? {
                        ...t,
                        failure: executionErrorCopy(failedInfo.errorCode),
                      }
                    : t;
                })
                .filter(
                  (t) =>
                    t.failure !== undefined ||
                    now - (recentRef.current.get(t.jobId) ?? 0) <
                      RECENT_SUBMIT_MS
                );
              return [...result.active, ...keep];
            });
          }
          return result;
        } catch {
          return null;
        } finally {
          reconcilingRef.current = null;
        }
      })();
      reconcilingRef.current = run;
      return run;
    }, [storyId]);

  /** 挂载对账:补落离线期间完成的产物 + 还原在途追单格。 */
  useEffect(() => {
    aliveRef.current = true;
    if (enabled) {
      void reconcile().then((result) => {
        if (result && result.landed > 0 && aliveRef.current) {
          void board.reload();
        }
      });
    }
    return () => {
      aliveRef.current = false;
    };
    // board.reload 是稳定 useCallback;这里只在 story/开关变化时重挂。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, reconcile]);

  // Agent tools and other tabs submit outside this hook. Discover their jobs
  // even when our local tracked list starts empty; no paid agent turn is needed.
  const hasLive = tracked.some((t) => t.failure === undefined);
  const lastSignalRefreshRef = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      void reconcile().then((result) => {
        if (result && result.landed > 0 && aliveRef.current) {
          void board.reload();
        }
      });
    };
    /* 用户信号通道开着时,结算即时送达(下方订阅),定时器放慢为兜底。受理
       不一定有信号(platform-api 受理的单不推),所以兜底不能撤。 */
    const timer = setInterval(
      () => {
        if (
          isUserSignalLive() &&
          Date.now() - lastSignalRefreshRef.current < 60_000
        )
          return;
        refresh();
      },
      hasLive ? 12_000 : 30_000
    );
    let signalTimer: ReturnType<typeof setTimeout> | null = null;
    const offSignal = onUserSignal(() => {
      if (signalTimer) return;
      signalTimer = setTimeout(() => {
        signalTimer = null;
        lastSignalRefreshRef.current = Date.now();
        refresh();
      }, 400);
    }, ['jobs']);
    window.addEventListener('focus', refresh);
    window.addEventListener('director:board-invalidated', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      offSignal();
      if (signalTimer) clearTimeout(signalTimer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('director:board-invalidated', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
    // board.reload is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, hasLive, reconcile]);

  const submit = useCallback(
    async (req: DirectorSubmitRequest): Promise<DirectorSubmitResult> => {
      const slot = `${req.tool}:${req.modelSlug}:${req.shotId}`;
      keysRef.current[slot] ??= crypto.randomUUID();
      const baseParams =
        req.input.toolParams && typeof req.input.toolParams === 'object'
          ? (req.input.toolParams as Record<string, unknown>)
          : {};
      try {
        const res = await fetch(
          `/api/forms/creations/${encodeURIComponent(
            creationFormId(req.tool, req.modelSlug)
          )}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': keysRef.current[slot],
            },
            body: JSON.stringify({
              input: {
                ...req.input,
                tool: req.tool,
                toolParams: {
                  ...baseParams,
                  directorStoryId: storyId,
                  directorShotId: req.shotId,
                },
              },
            }),
          }
        );
        const payload: unknown = await res.json();
        const ok = SubmitEnvelope.safeParse(payload);
        if (ok.success) {
          delete keysRef.current[slot];
          const jobId = ok.data.data.jobId;
          recentRef.current.set(jobId, Date.now());
          if (aliveRef.current) {
            setTracked((prev) => [
              ...prev.filter((t) => t.jobId !== jobId),
              { jobId, shotId: req.shotId, modelName: req.modelName },
            ]);
          }
          /* 顶栏积分芯片刷新:提交即预扣,不刷会一直显示旧余额,
             直到用户手动刷新页面才对上(生产实测的 bug)。 */
          void refreshCredits?.();
          return { ok: true, jobId };
        }
        const err = ErrorEnvelope.safeParse(payload);
        // 明确的业务失败换键(重试是新单);解析不出的响应保守保留同键。
        if (err.success) delete keysRef.current[slot];
        return {
          ok: false,
          message: submitErrorMessage(
            err.success ? err.data.error.code : null,
            err.success ? err.data.error.message : undefined
          ),
        };
      } catch {
        return { ok: false, message: submitErrorMessage(null) };
      }
    },
    [storyId, refreshCredits]
  );

  /** 追单格终态边沿(LiveGenerationCell onSettled 直连)。 */
  const handleSettled = useCallback(
    (jobId: string, view: GenerationJobView) => {
      if (view.status === 'completed') {
        recentRef.current.delete(jobId);
        setTracked((prev) => prev.filter((t) => t.jobId !== jobId));
        void reconcile().then(() => {
          if (aliveRef.current) void board.reload();
        });
        /* 结算与预扣有差额(按秒计费的真实时长),终态再对一次账。 */
        void refreshCredits?.();
      } else if (view.status === 'failed') {
        setTracked((prev) =>
          prev.map((t) =>
            t.jobId === jobId
              ? { ...t, failure: executionErrorCopy(view.errorCode) }
              : t
          )
        );
      }
    },
    // board.reload 稳定;见上。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reconcile, refreshCredits]
  );

  const dismissFailure = useCallback((jobId: string) => {
    recentRef.current.delete(jobId);
    setTracked((prev) => prev.filter((t) => t.jobId !== jobId));
  }, []);

  return { tracked, submit, handleSettled, dismissFailure };
}

export type DirectorGenerationApi = ReturnType<typeof useDirectorGeneration>;
