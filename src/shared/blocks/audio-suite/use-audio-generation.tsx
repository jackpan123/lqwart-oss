'use client';

/**
 * 音频五面共用的提交闭环 —— 受理 → 追单 → 落资产库。
 *
 * 与视频工作台(video-suite/workbench.tsx)是同一条链、同一套错误口径,抽成
 * hook 是因为音频这边是**五个各自独立的组件**(voice-over / music /
 * sound-effect / voice-clone / voice-changer),而不是一个数据驱动的通用面。
 * 五份各写一遍提交,意味着幂等键、未登录跳登录、失败格重试这三件事各有五个
 * 版本 —— 上一次「单数/数组并行插槽」的死分支就是这么来的。
 *
 * - **幂等键存活于失败之间**:网络/5xx 保留同键,下次重试幂等命中;成功即弃。
 *   否则「服务端已受理但响应丢了」的那一单会被再收一次钱。
 * - **未上架的面连 fetch 都不发**:modelSlug 为 null 时 `ready` 为 false,
 *   调用方据此把 Generate 置灰。点了必失败的代价是用户已经付过的钱。
 * - **成功即刷资产库**:落终态后把追单格收掉、refreshToken +1,新资产自然
 *   出现在网格首位;失败则原位换成可重试的失败格。
 */
import { useRef, useState, type ReactNode } from 'react';

import { creationFormId } from '@/config/tools/form-id';
import { executionErrorCopy } from '@/shared/blocks/image-suite/execution-errors';
import {
  FailedGenerationCell,
  LiveGenerationCell,
} from '@/shared/blocks/image-suite/generation-cell';
import { useAppContext } from '@/shared/contexts/app';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { JobSubmitResult } from '@/shared/contracts/jobs';
import type { GenerationJobView } from '@/shared/hooks/use-generation-job';

const SubmitEnvelope = itemEnvelope(JobSubmitResult);

export type AudioSubmitInput = {
  /** 台词 / 描述 / 试听词 —— 三种语义共用一个键(理由见 audio-forms 头注)。 */
  prompt?: string;
  /** 源音频(voice-clone 的样本 / voice-changer 的待改人声)。 */
  audioUrl?: string;
  /** 视觉参考图(create-music 的 lyria3 `image_url`,0042 接线)。 */
  imageUrl?: string;
  /** 秒。Create Sound Effects 与 create-music 的 Full Song 档用。 */
  duration?: number;
  /** 面级参数,中性语义名;端点方言由 fal 适配器翻译。 */
  toolParams?: Record<string, unknown>;
};

type TrackedJob = { jobId: string; modelName: string; failure?: string };

export function useAudioGeneration(opts: {
  /** = /suite 路由段 = formId 的工具段。 */
  tool: string;
  /** canonicalModelId;null = 这一面这一轮没上架(registry 投影查不到)。 */
  modelSlug: string | null;
  /** 追单格上显示的模型名。 */
  modelName: string;
}) {
  const { user, setIsShowSignModal } = useAppContext();
  const [trackedJobs, setTrackedJobs] = useState<TrackedJob[]>([]);
  const [libraryRefreshToken, setLibraryRefreshToken] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** 见头注第一条:键跨失败存活,成功才丢。 */
  const idempotencyKeyRef = useRef<string | null>(null);
  /** 最近一次提交的入参 —— 失败格的「重来一次」照它重发,不必回读表单。 */
  const lastInputRef = useRef<AudioSubmitInput | null>(null);

  const ready = opts.modelSlug !== null;

  const submit = async (input: AudioSubmitInput): Promise<void> => {
    if (!opts.modelSlug || submitting) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }

    lastInputRef.current = input;
    setSubmitting(true);
    setSubmitError(null);

    idempotencyKeyRef.current ??= crypto.randomUUID();
    try {
      const res = await fetch(
        `/api/forms/creations/${encodeURIComponent(
          creationFormId(opts.tool, opts.modelSlug)
        )}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyKeyRef.current,
          },
          body: JSON.stringify({
            input: {
              tool: opts.tool,
              // 服务端 schema 的 prompt 有 default(''),但显式给出更好读。
              prompt: input.prompt ?? '',
              ...(input.audioUrl ? { audioUrl: input.audioUrl } : {}),
              ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
              ...(input.duration !== undefined
                ? { duration: input.duration }
                : {}),
              ...(input.toolParams && Object.keys(input.toolParams).length > 0
                ? { toolParams: input.toolParams }
                : {}),
            },
          }),
        }
      );
      const payload: unknown = await res.json();
      const ok = SubmitEnvelope.safeParse(payload);
      if (ok.success) {
        idempotencyKeyRef.current = null;
        setTrackedJobs((prev) => [
          ...prev,
          { jobId: ok.data.data.jobId, modelName: opts.modelName },
        ]);
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      if (err.success && err.data.error.code === 'unauthenticated') {
        setIsShowSignModal(true);
      }
      /*
       * 英文 —— 整站 UI 是英文,这三句原来是中文,直接印在英文面板上。
       * 2026-08-18 生产实测 Audio 面时看到的就是这一档混排。
       */
      setSubmitError(
        err.success && err.data.error.code === 'insufficient_credits'
          ? 'Not enough credits — top up and try again.'
          : "Couldn't submit that — please try again shortly."
      );
    } catch {
      setSubmitError("Couldn't submit that — please try again shortly.");
    } finally {
      setSubmitting(false);
    }
  };

  /** 一个 job 落终态:成功刷资产库,失败原位换成失败格。 */
  const handleSettled = (jobId: string, view: GenerationJobView): void => {
    if (view.status === 'completed') {
      setTrackedJobs((prev) => prev.filter((item) => item.jobId !== jobId));
      setLibraryRefreshToken((token) => token + 1);
      return;
    }
    setTrackedJobs((prev) =>
      prev.map((item) =>
        item.jobId === jobId
          ? { ...item, failure: executionErrorCopy(view.errorCode) }
          : item
      )
    );
  };

  /**
   * 直接塞给 `<AssetLibrary leadingCells={…}>` —— 追单格永远在网格首位。
   *
   * 只有一个订阅方,且它就长在返回值里:上次 edit 面「唯一订阅方藏在条件渲染
   * 子树、切视图即断链」的坑,在这个形状下不成立。
   */
  const leadingCells: ReactNode[] = trackedJobs.map((job) =>
    job.failure ? (
      <FailedGenerationCell
        key={job.jobId}
        modelName={job.modelName}
        message={job.failure}
        onDismiss={() =>
          setTrackedJobs((prev) =>
            prev.filter((item) => item.jobId !== job.jobId)
          )
        }
        onRetry={() => {
          setTrackedJobs((prev) =>
            prev.filter((item) => item.jobId !== job.jobId)
          );
          const last = lastInputRef.current;
          if (last) void submit(last);
        }}
      />
    ) : (
      <LiveGenerationCell
        key={job.jobId}
        jobId={job.jobId}
        modelName={job.modelName}
        // 典型耗时(秒),超 1.75 倍出「Taking longer」提示(LQW-173 默认值表)。
        estimatedSeconds={60}
        onSettled={handleSettled}
      />
    )
  );

  return {
    submit,
    submitting,
    submitError,
    /** false = 这一面未上架,调用方必须把 Generate 置灰。 */
    ready,
    leadingCells,
    libraryRefreshToken,
  };
}
