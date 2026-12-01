'use client';

/**
 * Video Suite 工作台 —— 14 个工具面共用的**唯一**页面壳。
 *
 * 2026-09-02(批⑩)起本文件只剩**宿主**职责:左栏那张表单整体抽进了
 * `video-form-panel.tsx`(`VideoFormPanel`),Ori 聊天列的「Change settings」
 * 挂的是同一块面板(mode 'chat');这里以 mode 'workbench' 挂它,并把抽取前
 * 住在本文件里的三件事原样留下:
 *
 * 1. **提交总线**:面板拼好的提交批逐单打 `POST /api/forms/creations/{formId}`
 *    (body `{input}`,幂等键逐槽复用 / 成功即删),受理的进网格首格的在途
 *    占位卡,失败的映射成人话交回面板的提交条;Smart Shot 的 sheet 预览图那
 *    一单走同一条线(`submitSheet`)。面板自己**不打网络提交**。
 * 2. **在途格**:trackedJobs + 挂载补账(`/api/jobs/active?media=video`)+
 *    终态处理(完成刷资产库、失败原位换失败格;失败格的 Recreate = 让面板再
 *    走一遍 generate,表单还原样摆在左边)。
 * 3. **右栏**:AssetLibrary(Templates 胶囊 / Recreate 直灌面板 / handoff 要求
 *    的视图),以及面板浮层(模型选择器 / History / 参考图 picker / 录音录像 /
 *    裁剪 / Brand Kit)的 portal 落点 —— 那个 relative 容器,DOM 位置与抽取前
 *
 * 渲染纪律(不按 slug 分叉 / 提交闸 / 复用图像域共用件 / 色板不发明)与三种
 * 主输入的说明搬去了面板文件头注,这里不再重复。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { executionErrorCopy } from '@/shared/blocks/image-suite/execution-errors';
import {
  FailedGenerationCell,
  LiveGenerationCell,
} from '@/shared/blocks/image-suite/generation-cell';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';
import { getTemplateFilters } from '@/shared/blocks/image-suite/template-filters';
import type { AnimateVideoModel } from '@/shared/blocks/image-suite/video-decor';
import { useAppContext } from '@/shared/contexts/app';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { ActiveJobList } from '@/shared/contracts/job-progress';
import { JobSubmitResult } from '@/shared/contracts/jobs';
import type { GenerationJobView } from '@/shared/hooks/use-generation-job';
import { useIsMobile } from '@/shared/hooks/use-mobile';
import {
  runPacedSubmissions,
  type PacedSendOutcome,
} from '@/shared/lib/submit-pacing';

import type { VideoToolConfig } from './types';
import {
  VideoFormPanel,
  type VideoFormBatchResult,
  type VideoFormPanelHandle,
  type VideoFormSubmission,
  type VideoPoolModel,
} from './video-form-panel';

/** 页面 RSC 注入的模型池形状与图生视频面同源,直接复用它的类型。 */
export type { AnimateVideoModel };

const SubmitEnvelope = itemEnvelope(JobSubmitResult);
const ActiveJobsEnvelope = itemEnvelope(ActiveJobList);

/** 工作台没有 ✕(它是一个页面);面板契约要求 onClose,给个空函数。 */
const noop = () => {};

/** 在途/失败的生成 job(资产库网格首格一格一个)。 */
interface TrackedJob {
  jobId: string;
  modelName: string;
  failure?: string;
}

export function VideoWorkbench({
  tool,
  models = [],
  startFrameModels,
  activeSlug,
  toolModel,
  sheetModel,
  sceneRefModels,
}: {
  tool: VideoToolConfig;
  /**
   * 有模型**池**的面(Frame to Video / Text to Video / Motion Sync)才注入。
   * `pro` 是 Mode 卡的高档影子条(0047 Motion Sync 的 Video Mode;0054 起
   * 主池 wan-3.0 的 Standard|Prime 同机制):两档在 fal 侧是两个端点两个价,
   * 切到高档时提交与价签都换到这条(见 video-catalog 的 VideoModel.pro)。
   */
  models?: VideoPoolModel[];
  startFrameModels?: VideoPoolModel[];
  /** 路由段解析出来的 canonicalModelId;不在池里时回落首个。 */
  activeSlug?: string;
  /**
   * 视频工具面背后那条**唯一**模型(2026-08-17 上架的 10 条)。
   *
   * 与 `models` 是两种形状,不是一种的退化:池是「可切换 + 有时长/分辨率档」,
   * 这个是「一面一条、没有档位」。两者都缺 = 这一面这一轮没有供给,Generate
   * 恒灰。
   */
  toolModel?: {
    slug: string;
    name: string;
    credits: number;
    unit?: string;
  } | null;
  /**
   * Smart Shot 的 sheet 预览图用哪条图像模型出(2026-08-18)。只有
   * `tool.shotPlan` 的面注入;价签(左钮 ✦)与提交 formId 都从它取 ——
   * 价签与实扣同源的纪律在这一位上同样成立。
   */
  sheetModel?: { slug: string; name: string; credits: number } | null;
  /**
   * VFX 的 Create with AI 场景参考对话框可选的生图模型(LQW-105):宿主页
   * 在服务端按规范 id 从生图目录取 {slug, name, credits},价签与提交键
   * 都从它取。没传 = 对话框 Generate 灰。
   */
  sceneRefModels?: { slug: string; name: string; credits: number }[] | null;
}) {
  const { setIsShowSignModal, refreshCredits: refreshAppCredits } =
    useAppContext();
  /**
   * 顶栏积分即时刷新:受理后 held 出现、
   * 结单后 held 收掉 —— 写法同 image-suite/workbench。自吞错误,不挡主链。
   */
  const refreshCredits = useCallback(() => {
    void refreshAppCredits?.();
  }, [refreshAppCredits]);

  const panelRef = useRef<VideoFormPanelHandle>(null);
  /*
   * 右栏 relative 容器交给面板做浮层落点(portal)+ 运镜浮层的锚。用 state
   * 而不是 ref:首帧容器还没挂上,面板要在它挂上之后再渲染一次才拿得到节点。
   */
  const isMobile = useIsMobile();
  const mobileForm = Boolean(tool.toolHeader);
  const [creationsScopeNonce, setCreationsScopeNonce] = useState(0);
  const [overlayContainer, setOverlayContainer] =
    useState<HTMLDivElement | null>(null);

  const templateFilters = useMemo(
    () => getTemplateFilters('video', tool.slug),
    [tool.slug]
  );
  /** handoff 要求右栏停在的视图(Recreate 跳模型页后 Templates 保持打开)。 */
  const [requestedView, setRequestedView] = useState<'templates' | undefined>(
    undefined
  );

  /* ---------------------------------------------------------------- *
   * 在途格
   * ---------------------------------------------------------------- */

  const [trackedJobs, setTrackedJobs] = useState<TrackedJob[]>([]);
  const [libraryRefreshToken, setLibraryRefreshToken] = useState(0);

  /**
   * 挂载补账(2026-08-19,owner 实报):trackedJobs 只活在本组件内存态,
   * 切到别的工具再回来(路由卸载/重挂)占位卡就没了,而 job 还在跑 ——
   * 用户中间这几分钟以为提交丢了。挂载时从服务端还原进行中的 job
   * (真相源 = job 表,不持久化内存态),已终态的由 LiveGenerationCell
   * 自己的轮询立即收掉。失败静默:补账是增强,不挡工作台主链。
   */
  useEffect(() => {
    let cancelled = false;
    void fetch('/api/jobs/active?media=video')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: unknown) => {
        if (cancelled || !payload) return;
        const parsed = ActiveJobsEnvelope.safeParse(payload);
        if (!parsed.success) return;
        const restored = parsed.data.data.jobs;
        if (restored.length === 0) return;
        setTrackedJobs((prev) => {
          // 与本会话刚提交的条目按 jobId 去重(提交比补账响应先到的情形)。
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

  /**
   * 逐**批次槽位**一把幂等键:提交失败(网络/5xx)保留同键,下次重试幂等命中
   * —— 否则「服务端已受理但响应丢了」的那一单会被再收一次钱。成功即删,下一批
   * 拿新键。数量步进器 N 张 = N 个 job,各自独立受理/计费/退款。槽位名由面板
   * 给(批内下标),键表在这里。
   */
  const idempotencyKeysRef = useRef<Record<string, string>>({});

  /** 一个 job 落终态:成功刷资产库,失败原位换成失败格。 */
  const handleSettled = (jobId: string, view: GenerationJobView) => {
    // 结单(成片扣款 / 失败释放)后顶栏积分即时刷新。
    refreshCredits();
    if (view.status === 'completed') {
      setTrackedJobs((prev) => prev.filter((item) => item.jobId !== jobId));
      setLibraryRefreshToken((token) => token + 1);
      return;
    }
    setTrackedJobs((prev) =>
      prev.map((item) =>
        item.jobId === jobId
          ? {
              ...item,
              failure: executionErrorCopy(view.errorCode, view.providerMessage),
            }
          : item
      )
    );
  };

  /* ---------------------------------------------------------------- *
   * 提交总线
   * ---------------------------------------------------------------- */

  /**
   * 面板拼好的提交批逐单打统一提交总线:第一单最终失败即停(后面的不发),
   * 受理的进在途格;`submittedAny` 交回面板做「提交成功后的短冷却」,`error`
   * 是要贴回提交条的那句人话。
   *
   * LQW-209:多单连发(数量步进器 / Dub Video 多语言扇出)第二单偶发 Worker
   * 503(Cloudflare HTML 错误页)、或撞 1s 最小间隔的 rate_limited。改走
   * runPacedSubmissions(与图片工作台 LQW-103/177 同一条):同 formId 相邻两单
   * 留足最小间隔;5xx / 非 JSON / 网络错误 / rate_limited 退避后以**同一个**
   * Idempotency-Key 重试(最多 2 次),幂等键保证不重复扣费。
   */
  const submitBatch = useCallback(
    async (
      submissions: VideoFormSubmission[]
    ): Promise<VideoFormBatchResult> => {
      type SubmitResult = { accepted: boolean; error: string | null };
      const retryable = (error: string): PacedSendOutcome<SubmitResult> => ({
        kind: 'retryable',
        value: { accepted: false, error },
      });
      const results = await runPacedSubmissions<
        VideoFormSubmission,
        SubmitResult
      >(
        submissions,
        async (submission) => {
          const keys = idempotencyKeysRef.current;
          // 失败(含重试)不删键 —— 重试沿用同一个 Idempotency-Key。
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
            let payload: unknown;
            try {
              payload = await res.json();
            } catch {
              // Worker 超限的 503 是 Cloudflare HTML 页,不是信封。
              return retryable('Submit failed. Please try again.');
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
              return {
                kind: 'accepted',
                value: { accepted: true, error: null },
              };
            }
            const err = ErrorEnvelope.safeParse(payload);
            if (err.success && err.data.error.code === 'unauthenticated') {
              setIsShowSignModal(true);
            }
            /*
             * 把服务端说的话带出来(2026-08-17):此前无论什么原因都只回一句
             * 「提交失败，请稍后再试」—— Restyle Video 那次 UI 提交失败,面上就
             * 只有这七个字,真正的原因(prompt 必填)全靠翻服务端才看得到。
             * 这与 #234 给 PROVIDER_FAILED 做的是同一件事:别让用户和下一个排障
             * 的人去猜。
             *
             * 文案一律英文 —— 全站其余都是英文,中文串卡在里面像半成品。
             */
            const error = err.success
              ? err.data.error.code === 'insufficient_credits'
                ? 'Not enough credits — top up to keep generating.'
                : err.data.error.message ||
                  `Submit failed (${err.data.error.code}).`
              : 'Submit failed. Please try again.';
            if (err.success && err.data.error.code === 'rate_limited') {
              return {
                kind: 'rate_limited',
                retryAfterMs: err.data.error.retryAfterMs,
                value: { accepted: false, error },
              };
            }
            if (typeof res.status === 'number' && res.status >= 500) {
              return retryable(error);
            }
            return { kind: 'failed', value: { accepted: false, error } };
          } catch {
            return retryable('Submit failed. Please try again.');
          }
        },
        { stopOnFailure: true }
      );
      const submittedAny = results.some((item) => item.accepted);
      const error = results.find((item) => !item.accepted)?.error ?? null;
      // 受理后顶栏积分即时刷新;一批只刷一次。
      if (submittedAny) refreshCredits();
      return { submittedAny, error };
    },
    [setIsShowSignModal, refreshCredits]
  );

  /**
   * Smart Shot 的 sheet 预览图那一单(`create-image:{sheetModel}`):每次新拿
   * 幂等键(预约一次出一张,不是重试语义),受理进在途格,失败把服务端的话
   * 交回面板(没话就 `Sheet preview failed.`)—— 与抽取前 runShotPlan 里那段同。
   */
  const submitSheet = useCallback(
    async (submission: VideoFormSubmission): Promise<string | null> => {
      const res = await fetch(
        `/api/forms/creations/${encodeURIComponent(submission.formId)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ input: submission.input }),
        }
      );
      const payload: unknown = await res.json();
      const ok = SubmitEnvelope.safeParse(payload);
      if (ok.success) {
        setTrackedJobs((prev) => [
          ...prev,
          { jobId: ok.data.data.jobId, modelName: submission.modelName },
        ]);
        refreshCredits();
        return null;
      }
      const err = ErrorEnvelope.safeParse(payload);
      return err.success ? err.data.error.message : 'Sheet preview failed.';
    },
    [refreshCredits]
  );

  return (
    <SuiteShell
      domain="video"
      mobileForm={mobileForm}
      onCreationsOpen={() => setCreationsScopeNonce((nonce) => nonce + 1)}
      left={
        <VideoFormPanel
          mode="workbench"
          tool={tool}
          models={models}
          startFrameModels={startFrameModels}
          initialModelSlug={activeSlug}
          toolModel={toolModel}
          sheetModel={sheetModel}
          sceneRefModels={sceneRefModels}
          panelRef={panelRef}
          onSubmitBatch={submitBatch}
          // 逐单口径只是同一条总线的单单形式;工作台走上面的整批回调。
          onSubmit={async (input, meta) =>
            (
              await submitBatch([
                {
                  slug: meta.slug,
                  modelName: meta.modelName,
                  formId: meta.formId,
                  key: meta.key,
                  input,
                },
              ])
            ).submittedAny
          }
          onSubmitSheet={submitSheet}
          onRequestedView={setRequestedView}
          onClose={noop}
          overlayHost="right"
          overlayContainer={mobileForm && isMobile ? null : overlayContainer}
        />
      }
      right={
        <div ref={setOverlayContainer} className="relative flex min-w-0 flex-1">
          <AssetLibrary
            variant={mobileForm && isMobile ? 'creations' : 'panel'}
            requestedScope={
              mobileForm && isMobile
                ? { value: 'all', nonce: creationsScopeNonce }
                : undefined
            }
            refreshToken={libraryRefreshToken}
            // hero 文案/预览视频来自 intro 接口(R2),这里只给标题兜底。
            showTemplates={templateFilters.show}
            templatesHero={{ title: tool.label, subtitle: '' }}
            templatesFilters={
              templateFilters.resourceType
                ? {
                    resourceType: templateFilters.resourceType,
                    tools: templateFilters.tools,
                  }
                : undefined
            }
            templatesIntroTool={templateFilters.introTool}
            /*
             * Templates 的 Recreate(spec §5.4):跨面 stash 包裹 + 跳裸工具路由、
             * 同面原地回填 —— 两条路都在面板里(它拿着表单状态),这里靠句柄直灌。
             */
            onApplyTemplate={(preset) =>
              panelRef.current?.applyTemplate(preset)
            }
            requestedView={requestedView}
            leadingCells={trackedJobs.map((job) =>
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
                  /*
                   * Recreate = 把这一格收掉再照当前表单提交一次。表单还原样
                   * 摆在左边(失败不清空),所以「重来一次」就是让面板再走一遍
                   * generate —— 不需要把当时那份入参另存一份。
                   */
                  onRetry={() => {
                    setTrackedJobs((prev) =>
                      prev.filter((item) => item.jobId !== job.jobId)
                    );
                    panelRef.current?.generate();
                  }}
                />
              ) : (
                <LiveGenerationCell
                  key={job.jobId}
                  jobId={job.jobId}
                  modelName={job.modelName}
                  // ;挂载补账还原的格子同走这一处。
                  showModelName={false}
                  // 典型耗时(秒),超 1.75 倍出「Taking longer」提示(LQW-173 默认值表)。
                  estimatedSeconds={180}
                  onSettled={handleSettled}
                />
              )
            )}
          />
          {/* 面板的浮层(模型选择器 / History / 参考图 picker / 录音录像 / 裁剪 /
              Brand Kit)portal 到这里,DOM 位置与抽取前相同;运镜浮层也锚在
              这个容器上。 */}
        </div>
      }
    />
  );
}
