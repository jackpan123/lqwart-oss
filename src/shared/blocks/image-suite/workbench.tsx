'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAppContext } from '@/shared/contexts/app';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { ActiveJobList } from '@/shared/contracts/job-progress';
import { JobSubmitResult } from '@/shared/contracts/jobs';
import type { GenerationJobView } from '@/shared/hooks/use-generation-job';
import { runPacedSubmissions } from '@/shared/lib/submit-pacing';

import { AssetLibrary } from './asset-library';
import {
  CreationFormPanel,
  type CreationFormPanelHandle,
  type CreationFormSubmission,
} from './creation-form-panel';
import { executionErrorCopy } from './execution-errors';
import { FailedGenerationCell, LiveGenerationCell } from './generation-cell';
import { SuiteShell } from './suite-shell';
import { getTemplateFilters } from './template-filters';
import type { ImageModel, ImageToolConfig } from './types';

/*
 * 是中文,英文页面上弹中文红字(2026-09-01 批④ i3 清）。
 */
const SUBMIT_ERROR_COPY: Record<string, string> = {
  unauthenticated: 'Sign in to generate.',
  insufficient_credits: 'Not enough credits — top up and try again.',
  accepts_disabled: 'Under maintenance — please try again later.',
  rate_limited: 'Too many requests — please try again later.',
  model_unavailable: 'This model is unavailable right now — try another.',
  conflict: 'This submission conflicted with a previous one — please retry.',
};
const SUBMIT_ERROR_FALLBACK = 'Generation request failed — please try again later.';

const SubmitEnvelope = itemEnvelope(JobSubmitResult);
const ActiveJobsEnvelope = itemEnvelope(ActiveJobList);

/**
 * 在途/失败的生成 job(网格首格一格一个)。completed 的不在这里 —— 完成即
 * 的等效实现)。失败的留格显示人话错误,由用户手动关闭。
 */
interface TrackedJob {
  jobId: string;
  modelName: string;
  failure?: string;
}

/** 工作台模式下面板的 onClose 无落点:返回钮是 header 里的 Link,不走这条。 */
const noop = () => {};

/**
 * Image Suite 通用工作台(9 面中的 8 面;Edit Image 是画布编辑器,单独实现)。
 *
 * 左面板 = `CreationFormPanel`(声明式 field schema 渲染 + 底部提交条 + 域 dock,
 * 2026-09-02 批⑦从这里抽出去,聊天列的「Change settings」复用同一块);
 * 右面板 = 资产库,模型选择器/History 等浮层由面板 portal 进来占据。
 * 提交总线、幂等键、在途占位卡、资产库刷新这些「页面的账」留在这里。
 */
export function ImageWorkbench({
  tool: initialTool,
  modelSlug,
  models,
  variationModels,
  upscaleModels,
}: {
  tool: ImageToolConfig;
  modelSlug?: string;
  /** 生图模型池 —— 页面 RSC 从 registry 投影注入(model-catalog),非硬编码 */
  models: ImageModel[];
  /** Image Variations 独立目录;缺省时为旧调用方保留 i2i 过滤回落。 */
  variationModels?: ImageModel[];
  upscaleModels?: ImageModel[];
}) {
  const appContext = useAppContext();
  const { setIsShowSignModal } = appContext;

  /*
   * 当前工具面由面板回报:mode tab 对(Create Image ↔ Image Variations)在面板
   * 内零导航切换,右栏的 Templates 胶囊 / hero 标题要跟着当前面走。
   */
  const [tool, setTool] = useState(initialTool);
  const templateFilters = getTemplateFilters('image', tool.slug);

  const panelRef = useRef<CreationFormPanelHandle>(null);
  /*
   * 右栏 relative 容器交给面板做浮层落点(portal)。用 state 而不是 ref:
   * 首帧容器还没挂上,面板要在它挂上之后再渲染一次才拿得到节点。
   */
  const [overlayContainer, setOverlayContainer] =
    useState<HTMLDivElement | null>(null);

  // —— 提交态 ——
  const [trackedJobs, setTrackedJobs] = useState<TrackedJob[]>([]);
  const [libraryRefreshToken, setLibraryRefreshToken] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /**
   * 逐模型幂等键:提交失败(网络/5xx)时保留同键,下次重试幂等命中;提交
   * 成功即删,同一模型的下一批生成拿新键。multi-model 一次点击最多 4 个
   * 模型,各自独立键 —— 每个 job 独立受理/计费/退款(内核语义不变)。
   */
  const idempotencyKeysRef = useRef<Record<string, string>>({});
  /**
   * 上一批里最终失败(重试用尽)的提交,供「Retry failed」只重发这几单
   * (LQW-177)。沿用原 CreationFormSubmission(含 key),重试走同一条
   * submitBatch,幂等键因未被 delete 而原样命中。
   */
  const [failedSubmissions, setFailedSubmissions] = useState<
    CreationFormSubmission[]
  >([]);

  /**
   * 挂载补账(2026-08-19,与 video-suite/workbench 同一处方):trackedJobs
   * 是内存态,切工具再回来占位卡就丢,而 job 还在跑。挂载时从服务端还原
   * 进行中的 job,终态由 LiveGenerationCell 轮询立即收掉;失败静默。
   * 图像域生成快、丢卡窗口小,但同一个病灶没有理由只医一个域。
   */
  useEffect(() => {
    let cancelled = false;
    void fetch('/api/jobs/active?media=image')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: unknown) => {
        if (cancelled || !payload) return;
        const parsed = ActiveJobsEnvelope.safeParse(payload);
        if (!parsed.success) return;
        const restored = parsed.data.data.jobs;
        if (restored.length === 0) return;
        setTrackedJobs((prev) => {
          const seen = new Set(prev.map((item) => item.jobId));
          const fresh = restored
            .filter((item) => !seen.has(item.jobId))
            .map((item) => ({ jobId: item.jobId, modelName: item.modelName }));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshCredits = useCallback(() => {
    (
      appContext as typeof appContext & {
        refreshCredits?: () => void | Promise<unknown>;
      }
    ).refreshCredits?.();
  }, [appContext]);

  /**
   * 单个 job 终态(由网格首格的 LiveGenerationCell 上报):
   * completed → 移除本格 + bump 资产库刷新令牌(新产物以完整资产卡出现在
   *             网格首位,取代此前「生成完成」四个字 + 裸 img 的结果卡);
   * failed    → 本格换成失败卡(人话错误码),用户手动关闭。
   */
  const handleCellSettled = useCallback(
    (jobId: string, view: GenerationJobView) => {
      if (view.status === 'completed') {
        setTrackedJobs((prev) => prev.filter((item) => item.jobId !== jobId));
        setLibraryRefreshToken((token) => token + 1);
      } else if (view.status === 'failed') {
        setTrackedJobs((prev) =>
          prev.map((item) =>
            item.jobId === jobId
              ? { ...item, failure: executionErrorCopy(view.errorCode) }
              : item
          )
        );
      }
      refreshCredits();
    },
    [refreshCredits]
  );

  const generationCells = useMemo(
    () =>
      trackedJobs.map((tracked) =>
        tracked.failure ? (
          <FailedGenerationCell
            key={tracked.jobId}
            modelName={tracked.modelName}
            message={tracked.failure}
            onDismiss={() =>
              setTrackedJobs((prev) =>
                prev.filter((item) => item.jobId !== tracked.jobId)
              )
            }
          />
        ) : (
          <LiveGenerationCell
            key={tracked.jobId}
            jobId={tracked.jobId}
            modelName={tracked.modelName}
            // 典型耗时(秒),超 1.75 倍出「Taking longer」提示(LQW-173 默认值表)。
            estimatedSeconds={45}
            onSettled={handleCellSettled}
          />
        )
      ),
    [handleCellSettled, trackedJobs]
  );

  /**
   * 面板拼好的提交批逐单打统一提交总线(`POST /api/forms/creations/{formId}`,
   * body `{input}`,幂等键按批内槽位)。受理的进在途占位卡;失败的映射成人话
   * 文案放回面板的提交条(k/N 单失败时带上比例)。返回 false = 至少一单没受理。
   *
   * 同一 formId 的多单(Create all angles 十一单)由 runPacedSubmissions 留足
   * 服务端最小间隔,被 rate_limited 的按 retryAfterMs 以同一幂等键重试;受理
   * 一单就出一格在途卡,不等整批结束(LQW-103)。
   */
  const submitBatch = useCallback(
    async (submissions: CreationFormSubmission[]) => {
      setSubmitError(null);
      type SubmitResult =
        | { submission: CreationFormSubmission; jobId: string }
        | { submission: CreationFormSubmission; errorCode: string | null };
      const results = await runPacedSubmissions<
        CreationFormSubmission,
        SubmitResult
      >(submissions, async (submission) => {
        const keys = idempotencyKeysRef.current;
        // 失败(含 rate_limited / retryable)不删键 —— 重试沿用同一个 Idempotency-Key。
        keys[submission.key] ??= crypto.randomUUID();
        try {
          const res = await fetch(
            `/api/forms/creations/${encodeURIComponent(submission.formId)}`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Idempotency-Key': keys[submission.key],
              },
              body: JSON.stringify({ input: submission.input }),
            }
          );
          // 瞬时错误(LQW-177):响应体非 JSON、或 5xx —— 不管信封长什么样都按可重试处理。
          let payload: unknown;
          try {
            payload = await res.json();
          } catch {
            return { kind: 'retryable', value: { submission, errorCode: null } };
          }
          if (res.status >= 500) {
            return { kind: 'retryable', value: { submission, errorCode: null } };
          }
          const ok = SubmitEnvelope.safeParse(payload);
          if (ok.success) {
            delete keys[submission.key];
            const jobId = ok.data.data.jobId;
            setTrackedJobs((prev) =>
              prev.some((item) => item.jobId === jobId)
                ? prev
                : [...prev, { jobId, modelName: submission.modelName }]
            );
            return { kind: 'accepted', value: { submission, jobId } };
          }
          const err = ErrorEnvelope.safeParse(payload);
          const errorCode = err.success ? err.data.error.code : null;
          if (err.success && errorCode === 'rate_limited') {
            return {
              kind: 'rate_limited',
              retryAfterMs: err.data.error.retryAfterMs,
              value: { submission, errorCode },
            };
          }
          return { kind: 'failed', value: { submission, errorCode } };
        } catch {
          // fetch 本身抛错(网络断):同样按可重试处理(LQW-177)。
          return { kind: 'retryable', value: { submission, errorCode: null } };
        }
      });

      // 受理即扣/冻结:整批受理完只刷一次页头积分(与视频面 LQW-66 同做法)。
      if (results.some((item) => 'jobId' in item)) refreshCredits();

      const failures = results.filter(
        (
          item
        ): item is {
          submission: CreationFormSubmission;
          errorCode: string | null;
        } => !('jobId' in item)
      );
      setFailedSubmissions(failures.map((item) => item.submission));
      if (failures.length > 0) {
        if (failures.some((item) => item.errorCode === 'unauthenticated')) {
          setIsShowSignModal(true);
        }
        setSubmitError(
          failures.length === submissions.length
            ? (SUBMIT_ERROR_COPY[failures[0].errorCode ?? ''] ??
                SUBMIT_ERROR_FALLBACK)
            : `${failures.length}/${submissions.length} submissions failed. Retry failed to resend only those.`
        );
      }
      return failures.length === 0;
    },
    [setIsShowSignModal, refreshCredits]
  );

  /** 只重发上一批里最终失败的那几单,沿用它们各自原有的 Idempotency-Key(LQW-177)。 */
  const handleRetryFailed = useCallback(() => {
    if (failedSubmissions.length === 0) return;
    void submitBatch(failedSubmissions);
  }, [failedSubmissions, submitBatch]);

  return (
    <SuiteShell
      domain="image"
      left={
        <CreationFormPanel
          mode="workbench"
          tool={initialTool}
          initialModelSlug={modelSlug}
          models={models}
          variationModels={variationModels}
          upscaleModels={upscaleModels}
          panelRef={panelRef}
          onToolChange={(next) => {
            // 幂等键按模型 slug 存而 formId 含工具名:跨工具复用会把重试幂等
            // 命中到另一个工具的提交上,切面即清(挂载时回报同一面,清空表无害)。
            if (next.slug !== tool.slug) idempotencyKeysRef.current = {};
            setTool(next);
          }}
          onSubmitBatch={submitBatch}
          // 逐单口径只是同一条总线的单单形式;工作台走上面的整批回调。
          onSubmit={(input, meta) =>
            submitBatch([
              {
                slug: meta.slug,
                modelName: meta.modelName,
                formId: meta.formId,
                key: meta.key,
                input,
              },
            ])
          }
          submitError={submitError}
          onRetryFailed={
            failedSubmissions.length > 0 ? handleRetryFailed : undefined
          }
          failedCount={failedSubmissions.length}
          onClose={noop}
          overlayHost="right"
          overlayContainer={overlayContainer}
        />
      }
      right={
        <div ref={setOverlayContainer} className="relative flex min-w-0 flex-1">
          {/*
            Generating,完成后原位变真资产卡)。completed 由 handleCellSettled
            移格 + bump refreshToken,新产物以完整资产卡出现 —— 取代此前
            「生成完成」四个字 + 裸 img 的结果卡,也修掉「生成完不刷新資产
            库、要手动刷页面才能看到图」的断链。
          */}
          <AssetLibrary
            refreshToken={libraryRefreshToken}
            showTemplates={templateFilters.show}
            templatesHero={{
              title: tool.label,
              subtitle: 'Describe an image and generate it',
            }}
            templatesFilters={
              templateFilters.resourceType
                ? {
                    resourceType: templateFilters.resourceType,
                    tools: templateFilters.tools,
                  }
                : undefined
            }
            templatesIntroTool={templateFilters.introTool}
            onApplyTemplate={(preset) => panelRef.current?.applyTemplate(preset)}
            leadingCells={generationCells}
          />
          {/* 面板的浮层(模型选择器 / 参考图 picker / brand kit …)portal 到这里,
              DOM 位置与抽取前相同。 */}
        </div>
      }
    />
  );
}
