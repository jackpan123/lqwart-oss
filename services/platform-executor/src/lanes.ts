/**
 * 推送执行车道(W1-E,ADR 0005 §3.1 步骤 4–7):Cloud Tasks 至少一次投递
 * 下的幂等 executor。旧 platform-worker 的 runJob/runVideoLane(常驻 await
 * 循环形态)在此重生为按请求切片的两条车道:
 *
 *   POST /tasks/dispatch-attempt → runDispatchAttempt
 *     认领租约 CAS(进入 DISPATCHING 的唯一途径,E-11)→ 补 job QUEUED →
 *     start-CAS → gates → 图像:同步生成+persist+settle;视频:提交供应商
 *     后安排首个续查 task,绝不在进程内 while/sleep 等终局(E-25)。
 *   POST /tasks/poll-attempt → runPollAttempt
 *     单次续查:问一次供应商 → 终局则 persist/settle,未终局则按退避安排
 *     下一个带 scheduleTime 的 Cloud Task;超 job deadline 停链交 adoption。
 *
 * HTTP 语义(E-20/E-21,手册 §7):2xx 当且仅当本次投递已安全接收或被
 * 幂等吸收(重复投递/迟到旧代/输 CAS 一律 2xx 终止重试);4xx 仅确定性
 * 坏载荷;5xx 仅「重投递能推进」的临时故障,且回 5xx 前先把账本回写回
 * ENQUEUED(E-10)。被吸收的路径全部带 absorbed/reason 计数与日志
 * (E-33:CAS 拒绝可观测、可与重放次数对账)。
 *
 * 保真不动的旧语义(tests/services 契约):pre-dispatch gates 顺序与
 * 「不打供应商+释放 hold」、transient=有界重试/非 transient=终局结算、
 * 视频 create 结局未知 → RECONCILING(DISPATCH_UNKNOWN_OUTCOME) 绝不盲重、
 * persist-before-settle、settleSuccess/settleFailure 恰一次。
 */
import type { KernelDb } from '@/platform/kernel/accept';
import {
  claimDispatch,
  completeDispatch,
  releaseDispatchToEnqueued,
  type ClaimedAttempt,
} from '@/platform/kernel/dispatch';
import {
  outputR2Key,
  pollTaskId,
  workflowInstanceId,
} from '@/platform/kernel/ids';
import {
  ProviderError,
  type AsyncDispatchRequest,
  type AsyncProviderAdapter,
  type ImageProviderAdapter,
} from '@/platform/kernel/provider';
import { settleFailure, settleSuccess } from '@/platform/kernel/settle';
import { transitionJob, type JobState } from '@/platform/kernel/state';
import { isExecutionProvider } from '@/platform/registry/provider-policy';
import { eq } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import { getUuid } from '@/shared/lib/hash';
import { readImageDimensions } from '@/shared/lib/image-dimensions';

import {
  pollTaskUrl,
  type DispatchTaskPayload,
  type PollTaskPayload,
} from '../../shared/dispatch';
import { log } from '../../shared/logger';
import type { MediaStore } from '../../shared/r2';
import type { TaskBus } from '../../shared/taskbus';
import { evaluateDurationGuard, mayNeedDurationGuard } from './duration-guard';
import {
  assetMetaFrom,
  consumeWebhookEvent,
  DEFAULT_TIMING,
  markAttempt,
  parseImageInput,
  parsePrompt,
  parseVideoInput,
  persistAsyncOutput,
  pollDelayMs,
  stepRetry,
  writeAssetMetaBestEffort,
  type ExecutorTiming,
} from './engine';

export interface LaneDeps {
  db: KernelDb;
  media: MediaStore;
  /** null = env 未配置:视频车道在打供应商之前 503(账本回 ENQUEUED)。 */
  taskBus: TaskBus | null;
  imageAdapters: Record<string, ImageProviderAdapter>;
  asyncAdapters: Record<string, AsyncProviderAdapter>;
  apiKeyFor(providerSlug: string): string | undefined;
  /**
   * 部署产物型 provider 的基址(如 Modal app 域名,env 注入);缺省/
   * undefined = 该 provider 不需要或未配置。经 opts.baseUrl 透传给适配器
   * (provider 中立:此处无任何 slug 分支)。
   */
  providerBaseUrlFor?(providerSlug: string): string | undefined;
  /** 本服务基址:续查 task 的推送目标(env EXECUTOR_BASE_URL)。 */
  executorBaseUrl?: string;
  /** webhook-capable provider 的 callback_url 基址(api 公网地址)。 */
  publicUrl?: string;
  timing?: Partial<ExecutorTiming>;
  /** 认领租约时长;默认 20min,覆盖图像同步车道最坏内联时长。 */
  leaseMs?: number;
  /**
   * Push-R3 crash 注入钩子(kernel.die_now,W1-G):true = claim 成功后、
   * 任何供应商副作用之前经 exit 硬退进程 —— 制造「租约在持 + 实例死亡」。
   * 租约窗内的重投递吃 503(lease_held),过期后的投递完成 E-14 接管。
   */
  dieNow?: () => boolean | Promise<boolean>;
  /** die_now 的终止原语;默认 process.exit,单测注入 throw 型 fake。 */
  exit?: (code: number) => never;
  /**
   * 按秒计价时长闸(LQW-143)唯一允许抓取的媒体域(env
   * NEXT_PUBLIC_MEDIA_BASE_URL)。
   */
  mediaBaseUrl?: string;
  /** 时长闸抓输入媒体用的 fetch;缺省全局 fetch,单测注入假的。 */
  mediaFetch?: typeof fetch;
}

export interface LaneResult {
  status: 200 | 400 | 503;
  body: Record<string, unknown>;
}

// 租约必须盖过最坏内联时长:图像车道 stepRetry 预算 =
// 300 + 10 + 300 + 10 + 300 ≈ 920s。1200s 给足持久化余量;
// 三个 deadline 一起同步:部署侧 Cloud Run --timeout=1200,
// dispatch task 的 Cloud Tasks dispatchDeadline 也是 1200s
// (services/shared/dispatch.ts —— 队列默认 600s 会在第三轮内联重试
// 走完前掐断连接)。
const DEFAULT_LEASE_MS = 1_200_000;

const absorbed = (reason: string, extra: Record<string, unknown> = {}) => ({
  status: 200 as const,
  body: { ok: true, absorbed: true, reason, ...extra },
});

const badRequest = (error: string) => ({
  status: 400 as const,
  body: { error },
});

function definedRecord<T extends Record<string, unknown>>(
  record: T
): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined)
  ) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

/**
 * 车道形状选择(蓝图 05-13 B.4① 的机器可执行表述):video 一律异步;
 * 只注册了异步形适配器(asyncAdapters 有、imageAdapters 无)的 provider,
 * 任意 mediaType 都走异步线 —— GPU 冷启型供应商(Modal ComfyUI)的图像
 * 工作流也不做同步 HTTP 等待。fal/openrouter/stub 双形注册,行为零变化。
 * 形状驱动、零 provider 字面量分支(AC1:lane=priority 无分支)。
 */
const usesAsyncMediaLane = (
  deps: LaneDeps,
  mediaType: string,
  providerSlug: string | undefined
): boolean =>
  mediaType === 'video' ||
  // 音频与视频同理:fal 的 audio 端点走的也是 queue API(提交拿票 → 轮询 →
  // 取结果),没有同步 HTTP 形。2026-08-17 音频五面上架时加。
  mediaType === 'audio' ||
  // world = 可漫游 3D 世界文件(0044,create-3d-world):分钟级 GPU 任务,
  // 同步 HTTP 等待没有意义。
  mediaType === 'world' ||
  (providerSlug !== undefined &&
    providerSlug in deps.asyncAdapters &&
    !(providerSlug in deps.imageAdapters));

// ---------------------------------------------------------------------------
// dispatch-attempt 车道
// ---------------------------------------------------------------------------

export async function runDispatchAttempt(
  deps: LaneDeps,
  payload: DispatchTaskPayload
): Promise<LaneResult> {
  const db = deps.db;
  const timing: ExecutorTiming = { ...DEFAULT_TIMING, ...deps.timing };
  const leaseToken = getUuid();

  // 认领 CAS:唯一的 DISPATCHING 入口(E-11)。输掉即幂等吸收,零供应商
  // 调用(E-12/E-13);分类只为可观测性(E-33)。
  const claimed = await claimDispatch(db, {
    attemptId: payload.attemptId,
    generation: payload.generation,
    leaseToken,
    leaseMs: deps.leaseMs ?? DEFAULT_LEASE_MS,
  });
  if (!claimed) {
    const [row] = await db
      .select({
        jobId: schema.jobAttempt.jobId,
        dispatchState: schema.jobAttempt.dispatchState,
        dispatchGeneration: schema.jobAttempt.dispatchGeneration,
      })
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.id, payload.attemptId));
    // 受理事务先于 CreateTask 提交:真 task 的 attempt 行必然存在,查无
    // 此行=确定性坏载荷,重试无意义(E-21)。
    if (!row) return badRequest('unknown_attempt');
    if (row.jobId !== payload.jobId) return badRequest('job_attempt_mismatch');
    if (row.dispatchGeneration !== payload.generation) {
      log.info('dispatch delivery absorbed', {
        ...payload,
        reason: 'stale_generation',
      });
      return absorbed('stale_generation');
    }
    if (row.dispatchState === 'DISPATCHED' || row.dispatchState === 'FAILED') {
      log.info('dispatch delivery absorbed', {
        ...payload,
        reason: 'dispatch_terminal',
      });
      return absorbed('dispatch_terminal');
    }
    // 租约在持/刚被别人认领:不能 2xx——那会终结这个 task 的重试链,
    // 持有者若已崩溃(连接 RST 后 Cloud Tasks 秒级重试全落在租约窗内)
    // 就再没有投递来做 E-14 的过期接管(审查发现 C4)。5xx 让队列按
    // 退避继续投:持有者正常收口后,后续投递读到 dispatch_terminal 2xx
    // 自然收链;持有者死了,租约过期后的那次投递完成接管。
    const reason =
      row.dispatchState === 'DISPATCHING' ? 'lease_held' : 'lost_claim_race';
    log.info('dispatch delivery deferred (retry keeps takeover reachable)', {
      ...payload,
      reason,
    });
    return {
      status: 503,
      body: { error: reason, retryable: true },
    };
  }

  // Push-R3 crash 注入:claim 已提交(租约在持)、供应商副作用一件未发 ——
  // 正是「executor 取得租约后崩溃」(spec §10-4)要的死亡时刻。真实路径
  // process.exit 令连接 RST,Cloud Tasks 记投递失败按退避重试。
  if (await deps.dieNow?.()) {
    log.error('kernel.die_now on — hard exit after claim (Push-R3 injection)', {
      attemptId: claimed.id,
      jobId: claimed.jobId,
    });
    (deps.exit ?? process.exit)(1);
  }

  const [job] = await db
    .select({
      state: schema.job.state,
      mediaType: schema.job.mediaType,
      providerRoute: schema.job.providerRoute,
      input: schema.job.input,
      // 资产库 Filters 的 Model 维直接吃这一列(经 media_asset_meta.model_slug)。
      // 刻意**不取 capability**:它的值形如 image.t2i 是内核语义,混进
      // tool_slug 会在 Filters 的 Tool 下拉里造出第三套命名空间 ——
      canonicalModelId: schema.job.canonicalModelId,
      // 这两列只给派发前的按秒计价时长闸(LQW-143)用,不进 DispatchLaneCtx、
      // 不进资产元信息(上面「不取 capability」的理由仍然成立)。
      capability: schema.job.capability,
      priceVersion: schema.job.priceVersion,
      reservationId: schema.job.reservationId,
      ownerType: schema.job.ownerType,
      ownerId: schema.job.ownerId,
      creditsCharged: schema.job.creditsCharged,
      deadlineAt: schema.job.deadlineAt,
    })
    .from(schema.job)
    .where(eq(schema.job.id, claimed.jobId));
  if (!job) {
    // FK 保证不可能;防御:释放租约让重投递再试。
    await releaseDispatchToEnqueued(db, {
      attemptId: claimed.id,
      leaseToken,
      error: 'job row missing',
    });
    return { status: 503, body: { error: 'job_missing' } };
  }

  // ---- job 状态路由:非新鲜态的投递按其含义收敛,绝不盲目重跑 ----------
  const jobState = job.state as JobState;
  const finishDispatch = () =>
    completeDispatch(db, { attemptId: claimed.id, leaseToken });

  if (['SUCCEEDED', 'FAILED', 'CANCELED', 'EXPIRED'].includes(jobState)) {
    await finishDispatch();
    return absorbed('job_terminal', { jobState });
  }
  if (['RECONCILING', 'QUARANTINED', 'SUSPENDED'].includes(jobState)) {
    // adoption/operator 持有所有权,派发账本收口。
    await finishDispatch();
    return absorbed('job_parked', { jobState });
  }
  if (jobState === 'DISPATCHING' || jobState === 'RUNNING') {
    // 前一次执行在租约过期后被本次投递接管(E-14)。按 attempt 的持久化
    // 状态分诊,绝不盲重打供应商(ADR 0001):
    // ① attempt 已 SUCCEEDED = persist 事务已提交、只差结算(前任死在
    //    persist 与 settleSuccess 之间)→ 补结算(E-41 persist-repair,
    //    审查发现 C2:此前该形态被 park 后走 EXPIRED_NO_ATTEMPT 退款)。
    if (claimed.state === 'SUCCEEDED') {
      const settled = await settleSuccess(db, {
        jobId: claimed.jobId,
        reservationId: job.reservationId!,
        ownerType: job.ownerType === 'organization' ? 'organization' : 'user',
        ownerId: job.ownerId,
        credits: job.creditsCharged,
      });
      await finishDispatch();
      return { status: 200, body: { ok: true, repaired: true, settled } };
    }
    // ② 有 providerTaskId 的 attempt:异步线提交已成功,恢复续查链
    //    (providerTaskId 非空 ⇔ 异步 create 已落库 —— 同步图像车道从不
    //    写此列,故无需再看 mediaType;异步图像与视频同权接管)。先把
    //    job 补进 RUNNING(前任死在 create 成功与 job RUNNING 写之间时
    //    job 停在 DISPATCHING,而 poll 车道只服务 RUNNING —— 审查发现
    //    C5:不补位则续查 task 到达即被吸收,链条死亡)。
    if (claimed.providerTaskId) {
      if (jobState === 'DISPATCHING') {
        await transitionJob(db, claimed.jobId, 'DISPATCHING', 'RUNNING');
      }
      const scheduled = await schedulePoll(
        deps,
        {
          jobId: claimed.jobId,
          attemptId: claimed.id,
          generation: claimed.dispatchGeneration,
          poll: 1,
        },
        pollDelayMs(timing, 1, false)
      );
      if (!scheduled.ok) {
        await releaseDispatchToEnqueued(db, {
          attemptId: claimed.id,
          leaseToken,
          error: scheduled.error,
        });
        return { status: 503, body: { error: 'poll_schedule_failed' } };
      }
      await finishDispatch();
      return absorbed('takeover_resumed_poll', { jobState });
    }
    // ③ 其余(图像中途/视频 create 前后)结局未知 → park 给 adoption 问
    //    权威结局。
    await transitionJob(db, claimed.jobId, jobState, 'RECONCILING', {
      errorCode: 'DISPATCH_UNKNOWN_OUTCOME',
    });
    await finishDispatch();
    return absorbed('takeover_parked', { jobState });
  }

  // ---- 路由行前读(纯读,select 前移安全):静态依赖闸与车道形状都
  // 需要 providerSlug 才能判 asyncLane。route 为 null(缺行/禁用)时不
  // 走异步形判定,由 start-CAS 后的 gates 按 ROUTE_NOT_FOUND 确定性结算。
  const [routeRow] = job.providerRoute
    ? await db
        .select({
          providerSlug: schema.modelProviderRoute.providerSlug,
          providerModelId: schema.modelProviderRoute.providerModelId,
          enabled: schema.modelProviderRoute.enabled,
        })
        .from(schema.modelProviderRoute)
        .where(eq(schema.modelProviderRoute.id, job.providerRoute))
    : [];
  const route =
    routeRow?.enabled && isExecutionProvider(routeRow.providerSlug)
      ? {
          providerSlug: routeRow.providerSlug,
          providerModelId: routeRow.providerModelId,
        }
      : null;
  const asyncLane = usesAsyncMediaLane(
    deps,
    job.mediaType,
    route?.providerSlug
  );

  // ---- 新鲜执行前的静态依赖闸(审查发现 C6):异步链的生命线(续查
  // task)缺配置时必须在消耗 start-CAS 之前退回 —— 一旦 job 进了
  // DISPATCHING,重投递就走接管分支被 park,「配置修复后自然续跑」的
  // 503 承诺就成了谎言。此处退回时 job 仍在 ACCEPTED/QUEUED,重投递
  // 无限次安全。 --------------------------------------------------------
  if (asyncLane && (!deps.taskBus || !deps.executorBaseUrl)) {
    await releaseDispatchToEnqueued(db, {
      attemptId: claimed.id,
      leaseToken,
      error: 'taskbus/executorBaseUrl not configured',
    });
    return { status: 503, body: { error: 'taskbus_not_configured' } };
  }

  // ---- 新鲜执行:ACCEPTED→QUEUED 补位(顺序纪律:QUEUED 先于供应商
  // 提交落库,CF-R6 线的推送继任),再 start-CAS。 ----------------------
  if (jobState === 'ACCEPTED') {
    await transitionJob(db, claimed.jobId, 'ACCEPTED', 'QUEUED');
  }
  const startWon = await transitionJob(
    db,
    claimed.jobId,
    'QUEUED',
    'DISPATCHING',
    {
      currentInstanceId: workflowInstanceId(claimed.jobId, claimed.attemptNo),
      attemptCount: claimed.attemptNo,
    }
  );
  if (!startWon) {
    // 取消/收养赢了竞态:干净退出(旧 'skipped' 语义),投递被吸收。
    await finishDispatch();
    return absorbed('lost_start_cas');
  }

  // ---- pre-dispatch gates(§9.4 rule 1:release, no provider attempt) ----
  const adapter = route
    ? asyncLane
      ? deps.asyncAdapters[route.providerSlug]
      : deps.imageAdapters[route.providerSlug]
    : undefined;
  const apiKey = route ? deps.apiKeyFor(route.providerSlug) : undefined;
  const prompt = parsePrompt(job.input);
  /*
   * 「必须有 prompt」只对**纯生成**成立。带源图的面(Image Upscale / Face
   * Swap / Multi View / Camera Angle,以及 prompt 标着 Optional 的 Expand /
   * Change Background)本来就没有提示词输入框,提交体里 prompt 恒是空串 ——
   * 这道闸此前把它们全判 INVALID_INPUT,供应商一次都没调用过。
   * 2026-08-16 由 Image Upscale 的线上首测抓出(两条超分模型双双失败,
   * 参数与端点其实都对)。
   */
  const sourceCount =
    job.mediaType === 'image'
      ? (parseImageInput(job.input).imageUrls?.length ?? 0)
      : (() => {
          /*
           * 视频域的「源」不止是图。2026-08-17 上架的那批 video-to-video 面
           * 里,Upscale Video / Add Sound Effect 既没有图也**没有提示词框**
           * ——只有一段视频。只认 imageUrl 会把它们判 INVALID_INPUT,与上面
           * Image Upscale 那次是同一个形状的错。
           */
          const video = parseVideoInput(job.input);
          return [video.imageUrl, video.videoUrl, video.audioUrl].filter(
            Boolean
          ).length;
        })();
  const promptRequired = sourceCount === 0;
  const gateError = !route
    ? 'ROUTE_NOT_FOUND'
    : !adapter
      ? 'PROVIDER_NOT_IMPLEMENTED'
      : !apiKey
        ? 'PROVIDER_KEY_MISSING'
        : promptRequired && !prompt
          ? 'INVALID_INPUT'
          : null;
  const failBeforeDispatch = async (code: string, errorMessage?: string) => {
    await markAttempt(db, claimed.stepId, claimed.attemptNo, {
      state: 'FAILED',
      errorCode: code,
      ...(errorMessage ? { errorMessage } : {}),
    });
    await settleFailure(db, {
      jobId: claimed.jobId,
      reservationId: job.reservationId,
      from: 'DISPATCHING',
      errorCode: code,
      ...(errorMessage ? { errorMessage } : {}),
    });
    await finishDispatch();
    return {
      status: 200 as const,
      body: { ok: true, outcome: `FAILED(${code})` },
    };
  };
  if (gateError || !route || !apiKey || (promptRequired && !prompt)) {
    return failBeforeDispatch(gateError ?? 'PRE_DISPATCH');
  }

  /*
   * 按秒计价时长闸(LQW-143 / LQW-144,见 duration-guard.ts 头注):成片长度跟
   * 输入媒体走的按秒计价工具,计费秒数是客户端报的。打供应商之前量一次输入
   * 媒体的真实秒数,明显长于计费秒数、或量不出就拒派 —— 走上面同一个出口:
   * 冻结全额释放、零供应商调用。不在范围内的单(t2v / i2v / 按次计价 / retake …)连价表都不读。
   */
  if (mayNeedDurationGuard(job)) {
    const verdict = await evaluateDurationGuard(job, {
      loadPriceUnit: async () => {
        const [price] = await db
          .select({ unit: schema.modelPrice.unit })
          .from(schema.modelPrice)
          .where(eq(schema.modelPrice.id, job.priceVersion));
        return price?.unit ?? null;
      },
      mediaBaseUrl: deps.mediaBaseUrl,
      fetchImpl: deps.mediaFetch,
    });
    if (verdict.action === 'reject') {
      log.info('duration guard rejected dispatch', {
        jobId: claimed.jobId,
        canonical: job.canonicalModelId,
        capability: job.capability,
        errorCode: verdict.errorCode,
        billedSeconds: verdict.billedSeconds,
        measuredSeconds: verdict.measuredSeconds ?? null,
        reason: verdict.reason ?? null,
        extension: verdict.extension ?? null,
        format: verdict.format ?? null,
      });
      return failBeforeDispatch(verdict.errorCode, verdict.errorMessage);
    }
    if (verdict.action === 'dispatch_unmeasured') {
      // 只剩 guard_error(探针之外的内部故障,比如读价 unit 失败):不让用户的
      // 单背锅,照常派发,但按 error 记,要有人来看。
      log.error('duration guard failed internally, dispatching anyway', {
        jobId: claimed.jobId,
        canonical: job.canonicalModelId,
        capability: job.capability,
        billedSeconds: verdict.billedSeconds,
        reason: verdict.reason,
      });
    }
  }

  const laneCtx = {
    claimed,
    leaseToken,
    route,
    apiKey,
    // 带源图的面允许空 prompt(见上方闸的头注),下游按空串下发 —— 各家
    // 端点的 prompt 字段本就可空/有默认,方言层该补默认的自己补。
    prompt: prompt ?? '',
    job,
    timing,
  };
  try {
    return asyncLane
      ? await runAsyncDispatch(deps, laneCtx)
      : await runImageDispatch(deps, laneCtx);
  } catch (error) {
    // 车道未捕获异常 = 结局未知(供应商可能已产生副作用):旧 stranded
    // 语义 —— job 留在当前态交 adoption,派发账本收口,2xx 终止重投递
    // (重投递不可能安全推进它)。
    log.error('dispatch lane stranded', {
      jobId: claimed.jobId,
      attemptId: claimed.id,
      error: String(error).slice(0, 300),
    });
    await finishDispatch();
    return { status: 200, body: { ok: true, stranded: true } };
  }
}

interface DispatchLaneCtx {
  claimed: ClaimedAttempt;
  leaseToken: string;
  route: { providerSlug: string; providerModelId: string };
  apiKey: string;
  prompt: string;
  job: {
    mediaType: string;
    input: string;
    /**
     * 这个接口是**显式声明**的,不是从 select 推出来的:只给上面的 select
     * 加一列,车道里照样看不见它 —— tsc 全绿、字段静默缺席。加列必须两处
     * 同步改。
     */
    canonicalModelId: string;
    reservationId: string | null;
    ownerType: string;
    ownerId: string;
    creditsCharged: number;
    deadlineAt: Date;
  };
  timing: ExecutorTiming;
}

/**
 * 图像同步车道:dispatch + persist 折叠为一个有界 step(retry limit 1,
 * 与现网数值一致 —— OpenRouter 同步图像 API 无客户端幂等键,重复是有界
 * 平台 COGS,永不双扣用户:结算 CAS 恰一次)。
 */
async function runImageDispatch(
  deps: LaneDeps,
  ctx: DispatchLaneCtx
): Promise<LaneResult> {
  const db = deps.db;
  const { claimed, leaseToken, route, apiKey, prompt, job, timing } = ctx;

  await transitionJob(db, claimed.jobId, 'DISPATCHING', 'RUNNING');

  /*
   * 产品面元信息在事务外先算好(纯函数,零 IO)。job.input 与
   * canonical_model_id 都是受理时写死、之后全仓零 UPDATE 的,step 重放时
   * null = 一项都读不出,那就整条不写(绝不写全 NULL 的 meta 行)。
   */
  const assetMeta = assetMetaFrom(job.input, job.canonicalModelId);

  let dispatched: Awaited<ReturnType<typeof imageStep>>;
  try {
    dispatched = await imageStep();
  } catch (error) {
    // transient 重试预算耗尽:结局未知(供应商可能已生成并计费)——
    // 旧 stranded 语义,job 留 RUNNING 交 adoption,不自动重投递。
    log.error('image dispatch exhausted', {
      jobId: claimed.jobId,
      error: String(error).slice(0, 300),
    });
    await completeDispatch(db, { attemptId: claimed.id, leaseToken });
    return { status: 200, body: { ok: true, stranded: true } };
  }

  async function imageStep() {
    return stepRetry(
      'dispatch-and-persist',
      {
        delaysMs: [timing.imageRetryDelayMs, timing.imageRetryDelayMs],
        timeoutMs: timing.imageTimeoutMs, // '5 minutes'
      },
      async (signal) => {
        let result;
        try {
          // job.input 的结构化字段必须真正抵达适配器。此前这里写死
          // `{prompt, n: 1}`,imageUrls 等一律丢弃 —— 图生图工具会退化成
          // 按 prompt 另画一张(看似成功、实则与用户的输入图无关)。
          const image = parseImageInput(job.input);
          // 部署产物型 provider(manifest 声明 baseUrlEnv,如 seedream 的
          // SEEDREAM_BASE_URL)经 opts.baseUrl 透传;fal/google 等硬编码
          // 公网基址的 provider 恒 undefined,行为与加此行之前一致。
          const baseUrl = deps.providerBaseUrlFor?.(route.providerSlug);
          result = await deps.imageAdapters[route.providerSlug].generate(
            {
              providerModelId: route.providerModelId,
              prompt,
              n: image.n ?? 1,
              ...(image.imageUrls ? { imageUrls: image.imageUrls } : {}),
              // 输出参数四件:白名单已在 parseImageInput 收口,方言翻译在
              // 适配器层(不认识这些参数的端点由适配器决定不下发)。
              ...(image.aspectRatio ? { aspectRatio: image.aspectRatio } : {}),
              ...(image.resolutionTier
                ? { resolutionTier: image.resolutionTier }
                : {}),
              ...(image.quality ? { quality: image.quality } : {}),
              ...(image.outputFormat
                ? { outputFormat: image.outputFormat }
                : {}),
              // 2026-08-23 补两件(qwen/wan/z-image 的负向提示词与提示词扩写)。
              ...(image.negativePrompt
                ? { negativePrompt: image.negativePrompt }
                : {}),
              ...(image.promptExtend !== undefined
                ? { promptExtend: image.promptExtend }
                : {}),
              // 超分面控件同款:白名单在 parseImageInput,方言在适配器层。
              ...(image.upscale ? { upscale: image.upscale } : {}),
            },
            { apiKey, signal, ...(baseUrl ? { baseUrl } : {}) }
          );
        } catch (error) {
          // 被抛弃的执行体(step 超时已 abort)绝不做结算写:直接上抛,
          // stepRetry 的吞错侦听收尸(审查发现 C1:此前 abort 引发的
          // AbortError 被判终局 'invalid',与重试成功路径并发出现
          // 「job FAILED + 退款 + 资产已交付」的账实分裂)。
          if (signal.aborted) throw error;
          // 非 ProviderError(网络 TypeError 等)= 结局未知,不是权威
          // 终局:交 stepRetry 重放,预算耗尽走 stranded→adoption
          // (E-10:FAILED 只属于供应商的确定性裁决)。transient 同路。
          if (!(error instanceof ProviderError) || error.kind === 'transient') {
            throw error;
          }
          const kind = error.kind;
          await markAttempt(db, claimed.stepId, claimed.attemptNo, {
            state: 'FAILED',
            errorCode: `PROVIDER_${kind.toUpperCase()}`,
            errorMessage: String(error).slice(0, 500),
          });
          // Content-policy refusals and invalid params are TERMINAL — no
          // route-hopping (§2.4); authoritative failure -> release the hold.
          await settleFailure(db, {
            jobId: claimed.jobId,
            reservationId: job.reservationId,
            from: 'RUNNING',
            errorCode: `PROVIDER_${kind.toUpperCase()}`,
            errorMessage: String(error).slice(0, 300),
          });
          return { failed: true as const, kind };
        }
        // abort 落在 generate 返回之后:立即停止被抛弃的后续工作
        // (persist 幂等,但没必要与重试轮并发双写)。
        if (signal.aborted) throw new Error('step aborted after generate');

        const persisted: {
          key: string;
          contentType: string;
          bytes: number;
          width: number | null;
          height: number | null;
        }[] = [];
        for (let i = 0; i < result.images.length; i++) {
          const image = result.images[i];
          const key = outputR2Key(
            claimed.jobId,
            claimed.attemptNo,
            i,
            image.ext
          );
          await deps.media.put(key, image.bytes, image.contentType);
          /*
           * 宽高从字节头嗅探,不看供应商回的 content_type:各适配器的 zod
           * 里它都是 optional,extForVideo() 对未知类型一律回落 mp4,按它
           * 分支会误判。readImageDimensions 永不抛、拿不到一律 null。
           * 这一列此前全库为 NULL,前端按 1:1 排 —— 补上真值会改变已上线
           * 的装箱排版,这是有意的(§4.6:数据单调只从 NULL 变真值,要停
           * 只需停止写入)。
           */
          const size = readImageDimensions(image.bytes);
          persisted.push({
            key,
            contentType: image.contentType,
            bytes: image.bytes.length,
            width: size?.width ?? null,
            height: size?.height ?? null,
          });
        }

        // 受理预建的 attempt 行(stepId+attemptNo 定位)推进 SUCCEEDED,
        // 与资产行同一事务(persist-before-settle,§9.1.7)。
        await db.transaction(async (tx) => {
          await tx
            .update(schema.jobAttempt)
            .set({
              state: 'SUCCEEDED',
              providerCostUsd: result.costUsd,
              costUnit: 'image',
              costQuantity: persisted.length,
              responseSnapshot: JSON.stringify(result.responseMeta),
              updatedAt: new Date(),
            })
            .where(eq(schema.jobAttempt.id, claimed.id));
          for (const item of persisted) {
            // RETURNING 只在真插进去时回一行。冲突键是
            // uq_media_asset_r2_key 而不是主键 —— 重放时这里是 0 行,
            // 上面那个 getUuid() 从没落过库,拿它去写 meta 会撞外键并
            // 回滚整个 persist 事务。r2Key 一并交给下游回查。
            const [inserted] = await tx
              .insert(schema.mediaAsset)
              .values({
                id: getUuid(),
                jobId: claimed.jobId,
                ownerType:
                  job.ownerType === 'organization' ? 'organization' : 'user',
                ownerId: job.ownerId,
                r2Key: item.key,
                contentType: item.contentType,
                bytes: item.bytes,
                width: item.width,
                height: item.height,
                state: 'STORED',
              })
              .onConflictDoNothing()
              .returning({ id: schema.mediaAsset.id });
            if (assetMeta) {
              await writeAssetMetaBestEffort(tx, claimed.jobId, {
                assetId: inserted?.id,
                r2Key: item.key,
                ...assetMeta,
              });
            }
          }
        });
        return {
          failed: false as const,
          r2Keys: persisted.map((item) => item.key),
          costUsd: result.costUsd,
        };
      }
    );
  }

  if (dispatched.failed) {
    await completeDispatch(db, { attemptId: claimed.id, leaseToken });
    return {
      status: 200,
      body: { ok: true, outcome: `FAILED(PROVIDER_${dispatched.kind})` },
    };
  }

  const settled = await settleSuccess(db, {
    jobId: claimed.jobId,
    reservationId: job.reservationId!,
    ownerType: job.ownerType === 'organization' ? 'organization' : 'user',
    ownerId: job.ownerId,
    credits: job.creditsCharged,
  });
  await completeDispatch(db, { attemptId: claimed.id, leaseToken });
  return {
    status: 200,
    body: {
      ok: true,
      outcome: 'SUCCEEDED',
      settled,
      outputs: dispatched.r2Keys,
    },
  };
}

/**
 * 媒体异步车道(推送形态):create 提交供应商 → attempt 记 providerTaskId
 * → job RUNNING → 安排首个续查 task → 派发完成。终局收敛全在 poll 车道。
 * create 无客户端幂等键:结局未知 → RECONCILING,绝不盲重(ADR 0001)。
 */
async function runAsyncDispatch(
  deps: LaneDeps,
  ctx: DispatchLaneCtx
): Promise<LaneResult> {
  const db = deps.db;
  const { claimed, leaseToken, route, apiKey, prompt, job, timing } = ctx;
  const adapter = deps.asyncAdapters[route.providerSlug];
  // (TaskBus/executorBaseUrl 的静态依赖闸在 start-CAS 之前,见
  // runDispatchAttempt —— 到这里续查链必然可用。)

  const image = parseImageInput(job.input);
  const video = parseVideoInput(job.input);
  const request: AsyncDispatchRequest = {
    mediaType: job.mediaType as AsyncDispatchRequest['mediaType'],
    providerModelId: route.providerModelId,
    prompt,
    ...definedRecord(
      job.mediaType === 'image'
        ? {
            n: image.n ?? 1,
            imageUrls: image.imageUrls,
            imageUrl: image.imageUrls?.[0],
            aspectRatio: image.aspectRatio,
            resolutionTier: image.resolutionTier,
            quality: image.quality,
            outputFormat: image.outputFormat,
            negativePrompt: image.negativePrompt,
            promptExtend: image.promptExtend,
          }
        : {
            durationSeconds: video.durationSeconds,
            resolution: video.resolution,
            // t2v 的宽高比(2026-08-18);表单层已按模型枚举收口。
            aspectRatio: video.aspectRatio,
            generateAudio: video.generateAudio,
            seed: video.seed,
            imageUrl: video.imageUrl,
            // 尾帧(2026-09-08):方言与「端点收不收」都在适配器里判。
            endImageUrl: video.endImageUrl,
            // video-to-video 那批面的主输入(2026-08-17 上架);
            // toolParams 是面级可选参数,方言翻译在适配器里。
            videoUrl: video.videoUrl,
            audioUrl: video.audioUrl,
            toolParams: video.toolParams,
          }
    ),
    ...definedRecord({
      callbackUrl:
        adapter.webhookCapable && deps.publicUrl
          ? `${deps.publicUrl}/hooks/${adapter.slug}`
          : undefined,
    }),
  };
  let created: { providerTaskId: string } | { parked: boolean };
  try {
    created = await stepRetry(
      'dispatch-async',
      { delaysMs: [], timeoutMs: timing.videoDispatchTimeoutMs }, // retries limit 0(现网)
      async (signal) => {
        try {
          const snapshot = await adapter.create(request, {
            apiKey,
            baseUrl: deps.providerBaseUrlFor?.(route.providerSlug),
            signal,
          });
          await db
            .update(schema.jobAttempt)
            .set({
              providerTaskId: snapshot.providerTaskId,
              state: 'RUNNING',
              updatedAt: new Date(),
            })
            .where(eq(schema.jobAttempt.id, claimed.id));
          await transitionJob(db, claimed.jobId, 'DISPATCHING', 'RUNNING');
          return { providerTaskId: snapshot.providerTaskId };
        } catch (error) {
          // 被抛弃的执行体(step 超时已 abort)绝不写结算:上抛收尸,
          // 外层 catch 统一按结局未知 park(审查发现 C1 的异步面)。
          if (signal.aborted) throw error;
          if (!(error instanceof ProviderError) || error.kind === 'transient') {
            // Outcome unknown (the provider may or may not have created the
            // task;非 ProviderError 的网络层爆炸同属未知)— park for the
            // reconciler; never blind re-dispatch, never refund on unknown.
            await transitionJob(
              db,
              claimed.jobId,
              'DISPATCHING',
              'RECONCILING',
              {
                errorCode: 'DISPATCH_UNKNOWN_OUTCOME',
              }
            );
            return { parked: true };
          }
          const kind = error.kind;
          await markAttempt(db, claimed.stepId, claimed.attemptNo, {
            state: 'FAILED',
            errorCode: `PROVIDER_${kind.toUpperCase()}`,
            errorMessage: String(error).slice(0, 500),
          });
          await settleFailure(db, {
            jobId: claimed.jobId,
            reservationId: job.reservationId,
            from: 'DISPATCHING',
            errorCode: `PROVIDER_${kind.toUpperCase()}`,
            errorMessage: String(error).slice(0, 300),
          });
          return { parked: false };
        }
      }
    );
  } catch (error) {
    // step timeout:结局未知,park 交 adoption(与 create transient 同型)。
    log.error('async dispatch step timed out', {
      jobId: claimed.jobId,
      error: String(error).slice(0, 200),
    });
    await transitionJob(db, claimed.jobId, 'DISPATCHING', 'RECONCILING', {
      errorCode: 'DISPATCH_UNKNOWN_OUTCOME',
    });
    await completeDispatch(db, { attemptId: claimed.id, leaseToken });
    return { status: 200, body: { ok: true, parked: true } };
  }

  if (!('providerTaskId' in created)) {
    await completeDispatch(db, { attemptId: claimed.id, leaseToken });
    return {
      status: 200,
      body: created.parked
        ? {
            ok: true,
            parked: true,
            outcome: 'RECONCILING(DISPATCH_UNKNOWN_OUTCOME)',
          }
        : { ok: true, outcome: 'FAILED(pre-run)' },
    };
  }

  const scheduled = await schedulePoll(
    deps,
    {
      jobId: claimed.jobId,
      attemptId: claimed.id,
      generation: claimed.dispatchGeneration,
      poll: 1,
    },
    pollDelayMs(timing, 1, adapter.webhookCapable)
  );
  if (!scheduled.ok) {
    // 供应商任务已在跑:释放回 ENQUEUED + 503 —— 重投递走 RUNNING 接管
    // 分支重新安排续查(providerTaskId 已落库,不会再打 create)。
    await releaseDispatchToEnqueued(db, {
      attemptId: claimed.id,
      leaseToken,
      error: scheduled.error,
    });
    return { status: 503, body: { error: 'poll_schedule_failed' } };
  }

  await completeDispatch(db, { attemptId: claimed.id, leaseToken });
  return {
    status: 200,
    body: {
      ok: true,
      outcome: 'RUNNING',
      providerTaskId: created.providerTaskId,
      pollScheduled: true,
    },
  };
}

/** 续查 task:确定性命名(同名重排幂等,ALREADY_EXISTS 按已安排)。 */
async function schedulePoll(
  deps: LaneDeps,
  ref: PollTaskPayload,
  delayMs: number
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!deps.taskBus || !deps.executorBaseUrl) {
    return { ok: false, error: 'taskbus/executorBaseUrl not configured' };
  }
  try {
    await deps.taskBus.createTask({
      taskId: pollTaskId(ref.attemptId, ref.generation, ref.poll),
      url: pollTaskUrl(deps.executorBaseUrl),
      payload: { ...ref },
      scheduleAtMs: Date.now() + delayMs,
    });
    return { ok: true };
  } catch (error) {
    log.warn('poll schedule failed', {
      ...ref,
      error: String(error).slice(0, 200),
    });
    return { ok: false, error: String(error).slice(0, 200) };
  }
}

// ---------------------------------------------------------------------------
// poll-attempt 车道(E-25:一次请求 = 一次续查,无进程内循环)
// ---------------------------------------------------------------------------

export async function runPollAttempt(
  deps: LaneDeps,
  payload: PollTaskPayload
): Promise<LaneResult> {
  const db = deps.db;
  const timing: ExecutorTiming = { ...DEFAULT_TIMING, ...deps.timing };

  const [attempt] = await db
    .select({
      id: schema.jobAttempt.id,
      jobId: schema.jobAttempt.jobId,
      stepId: schema.jobAttempt.stepId,
      attemptNo: schema.jobAttempt.attemptNo,
      providerSlug: schema.jobAttempt.providerSlug,
      providerTaskId: schema.jobAttempt.providerTaskId,
      state: schema.jobAttempt.state,
      dispatchGeneration: schema.jobAttempt.dispatchGeneration,
    })
    .from(schema.jobAttempt)
    .where(eq(schema.jobAttempt.id, payload.attemptId));
  if (!attempt) return badRequest('unknown_attempt');
  if (attempt.jobId !== payload.jobId)
    return badRequest('job_attempt_mismatch');
  if (attempt.dispatchGeneration !== payload.generation) {
    return absorbed('stale_generation');
  }

  const [job] = await db
    .select({
      state: schema.job.state,
      mediaType: schema.job.mediaType,
      reservationId: schema.job.reservationId,
      ownerType: schema.job.ownerType,
      ownerId: schema.job.ownerId,
      creditsCharged: schema.job.creditsCharged,
      deadlineAt: schema.job.deadlineAt,
      input: schema.job.input,
      errorCode: schema.job.errorCode,
    })
    .from(schema.job)
    .where(eq(schema.job.id, attempt.jobId));
  if (!job) return badRequest('unknown_job');

  const jobState = job.state as JobState;
  // 截止后续查(LQW-172):到截止仍未终结的单停在
  // RECONCILING(AWAIT_BUDGET_EXHAUSTED),续查链照常问供应商,直到硬上限。
  // 其它原因进 RECONCILING 的单(POLL_PROVIDER_ERROR / RECONCILER_ADOPTED …)
  // 照旧吸收,交补偿扫描。
  const pastDeadline =
    jobState === 'RECONCILING' && job.errorCode === 'AWAIT_BUDGET_EXHAUSTED';
  if (jobState !== 'RUNNING' && !pastDeadline) {
    // 终态/收养中/未起步:续查链终止,交各自的所有者。
    return absorbed('job_not_running', { jobState });
  }
  const from: 'RUNNING' | 'RECONCILING' = pastDeadline
    ? 'RECONCILING'
    : 'RUNNING';
  const capAt = job.deadlineAt.getTime() + timing.pollPastDeadlineCapMs;
  if (pastDeadline && Date.now() >= capAt) {
    return absorbed('past_deadline_cap', { jobState });
  }

  /** RUNNING 时转 RECONCILING 交补偿扫描;已在 RECONCILING 则原样交出。 */
  const parkForAdoption = async (errorCode: string) => {
    if (from === 'RUNNING') {
      await transitionJob(db, attempt.jobId, 'RUNNING', 'RECONCILING', {
        errorCode,
      });
    }
  };

  // crash 缝合:attempt 已 SUCCEEDED 但 job 还没终结(persist 与 settle
  // 之间死过一次)→ 只补结算(settleSuccess 幂等 CAS)。
  if (attempt.state === 'SUCCEEDED') {
    const settled = await settleSuccess(db, {
      jobId: attempt.jobId,
      reservationId: job.reservationId!,
      ownerType: job.ownerType === 'organization' ? 'organization' : 'user',
      ownerId: job.ownerId,
      credits: job.creditsCharged,
      from,
    });
    return { status: 200, body: { ok: true, settled, repaired: true } };
  }

  if (!attempt.providerTaskId) {
    // RUNNING 却无供应商任务号:结局未知,park 交 adoption。
    await parkForAdoption('DISPATCH_UNKNOWN_OUTCOME');
    return absorbed('no_provider_task');
  }

  const adapter = deps.asyncAdapters[attempt.providerSlug];
  const apiKey = deps.apiKeyFor(attempt.providerSlug);
  const baseUrl = deps.providerBaseUrlFor?.(attempt.providerSlug);
  if (!adapter || !apiKey) {
    await parkForAdoption(
      !adapter ? 'PROVIDER_NOT_IMPLEMENTED' : 'PROVIDER_KEY_MISSING'
    );
    return absorbed('adapter_unavailable');
  }

  // webhook 事件只是「有信儿了」的信号:消费掉审计戳,权威结局仍问供应商
  // (与旧 await 循环「醒来后 poll」的次序一致)。
  await consumeWebhookEvent(db, attempt.jobId);

  let snapshot;
  try {
    snapshot = await adapter.get(attempt.providerTaskId, { apiKey, baseUrl });
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'transient') {
      // 供应商抖动:按「仍在跑」处理,链条自我延续(旧循环同款吸收)。
      return continueOrPark(null);
    }
    await parkForAdoption('POLL_PROVIDER_ERROR');
    return absorbed('provider_query_failed', {
      error: String(error).slice(0, 200),
    });
  }

  if (snapshot.status === 'completed') {
    const finalSnapshot = snapshot;
    try {
      await stepRetry(
        'persist-video',
        {
          delaysMs: timing.persistRetryDelaysMs, // limit 2, 15s exponential(现网)
          timeoutMs: timing.persistTimeoutMs,
        },
        () =>
          persistAsyncOutput(deps.media, db, {
            jobId: attempt.jobId,
            attempt: attempt.attemptNo,
            stepId: attempt.stepId,
            ownerType:
              job.ownerType === 'organization' ? 'organization' : 'user',
            ownerId: job.ownerId,
            snapshot: finalSnapshot,
            adapter,
            apiKey,
            baseUrl,
            durationSeconds: parseVideoInput(job.input).durationSeconds,
            // 异步线经此收敛的图像 job 按张计量(默认 'second'/时长是视频
            // 语义;图像 costQuantity=1,估算回退 unit_cost_usd_est×1)。
            ...(job.mediaType === 'video'
              ? {}
              : { costUnit: 'image', costQuantity: 1 }),
          })
      );
    } catch (error) {
      // persist 是幂等的(确定性 R2 键 + onConflictDoNothing):5xx 让
      // Cloud Tasks 重试本次续查,E-10 型临时故障。
      log.warn('persist-video failed; letting Cloud Tasks retry the poll', {
        jobId: attempt.jobId,
        error: String(error).slice(0, 200),
      });
      return { status: 503, body: { error: 'persist_failed' } };
    }
    const settled = await settleSuccess(db, {
      jobId: attempt.jobId,
      reservationId: job.reservationId!,
      ownerType: job.ownerType === 'organization' ? 'organization' : 'user',
      ownerId: job.ownerId,
      credits: job.creditsCharged,
      from,
    });
    return { status: 200, body: { ok: true, outcome: 'SUCCEEDED', settled } };
  }

  if (['failed', 'cancelled', 'expired'].includes(snapshot.status)) {
    const outcome = snapshot.status === 'expired' ? 'EXPIRED' : 'FAILED';
    await markAttempt(db, attempt.stepId, attempt.attemptNo, {
      state: outcome,
      errorCode: `PROVIDER_${snapshot.status.toUpperCase()}`,
      errorMessage: snapshot.errorMessage ?? undefined,
    });
    await settleFailure(db, {
      jobId: attempt.jobId,
      reservationId: job.reservationId,
      from,
      errorCode: `PROVIDER_${snapshot.status.toUpperCase()}`,
      errorMessage: snapshot.errorMessage ?? undefined,
    });
    return {
      status: 200,
      body: { ok: true, outcome: `FAILED(${snapshot.status})` },
    };
  }

  return continueOrPark(snapshot.status);

  async function continueOrPark(
    providerStatus: string | null
  ): Promise<LaneResult> {
    const now = Date.now();
    const overdue = now >= job.deadlineAt.getTime();
    if (overdue && from === 'RUNNING') {
      // 到截止仍未终结:转 RECONCILING 留可观测信号,但续查链不断(LQW-172)。
      const parked = await transitionJob(
        db,
        attempt.jobId,
        'RUNNING',
        'RECONCILING',
        { errorCode: 'AWAIT_BUDGET_EXHAUSTED' }
      );
      if (!parked) {
        // CAS 输了(取消 / 补偿扫描已收养):交当前所有者。
        return absorbed('job_not_running', { jobState: 'RUNNING' });
      }
    }
    if (overdue && now >= capAt) {
      // 过了硬上限:不再续查,只交补偿扫描。
      return {
        status: 200,
        body: {
          ok: true,
          outcome: 'RECONCILING(AWAIT_BUDGET_EXHAUSTED)',
          providerStatus,
          nextPoll: null,
        },
      };
    }
    const next = await schedulePoll(
      deps,
      { ...payload, poll: payload.poll + 1 },
      overdue
        ? timing.pollMaxDelayMs
        : pollDelayMs(timing, payload.poll + 1, adapter.webhookCapable)
    );
    if (!next.ok) {
      // 续查改排失败:5xx 让 Cloud Tasks 重试本次续查(幂等读)。
      return { status: 503, body: { error: 'poll_schedule_failed' } };
    }
    return {
      status: 200,
      body: {
        ok: true,
        outcome: overdue
          ? 'RECONCILING(AWAIT_BUDGET_EXHAUSTED)'
          : 'still_running',
        providerStatus,
        nextPoll: payload.poll + 1,
      },
    };
  }
}
