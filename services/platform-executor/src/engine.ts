/**
 * 执行引擎共用件(W1-E):自 services/platform-worker/src/executor.ts 迁入
 * ——常驻轮询外壳(poller/ExecutorPool/await 循环)随 ADR 0005 退役,这些
 * 与形态无关的构件由推送执行车道(lanes.ts)与 reconciler 继续使用,语义
 * 原样(ADR 0002 §2.2 验证过的实现,PG-R 系列测试线):
 * - stepRetry:step.do retry/timeout 语义的进程内复刻,超时 abort 被抛弃
 *   body(PR #36 review 契约);
 * - persistVideoOutput:persist-before-settle 的共享修复路径(确定性 R2
 *   键 + onConflictDoNothing 幂等重放);
 * - markAttempt / consumeWebhookEvent / parse 工具;
 * - upsertAssetMeta / readJobMeta:产品面元信息(prompt / 工具 / 模型 /
 *   参考图)的唯一写入口,两条持久化路径共用(资产库补全 §4.3)。
 */
import type { KernelDb } from '@/platform/kernel/accept';
import { outputR2Key } from '@/platform/kernel/ids';
import type {
  AsyncJobSnapshot,
  AsyncProviderAdapter,
} from '@/platform/kernel/provider';
import { and, eq, isNull } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import { SubmitResolutionTier } from '@/shared/contracts/asset-library';
import {
  parseInputRefs,
  parseToolSlug,
  sanitizeText,
} from '@/shared/lib/asset-meta';
import { getUuid } from '@/shared/lib/hash';
import { readAudioDurationMs } from '@/shared/lib/audio-duration';
import { readImageDimensions } from '@/shared/lib/image-dimensions';
import { parseMp4Dimensions } from '@/shared/lib/mp4-dimensions';

import { log } from '../../shared/logger';
import type { MediaStore } from '../../shared/r2';

export interface ExecutorTiming {
  /** 图像 dispatch-and-persist:现网 retries {limit:1, delay:'10 seconds'}。 */
  imageRetryDelayMs: number;
  /** 图像 dispatch-and-persist step timeout:现网 '5 minutes'。 */
  imageTimeoutMs: number;
  /** 视频 dispatch-video step timeout:现网 '2 minutes'。 */
  videoDispatchTimeoutMs: number;
  /** persist-video:现网 retries {limit:2, delay:'15 seconds', exponential}。 */
  persistRetryDelaysMs: number[];
  /** persist-video step timeout:现网 '5 minutes'。 */
  persistTimeoutMs: number;
  /** poll-only 供应商首次续查延迟(E-25 定时任务链;旧 20s 节拍的继任)。 */
  pollInitialDelayMs: number;
  /** webhook-capable 供应商的续查延迟(webhook 先到则续查即收敛)。 */
  pollWebhookDelayMs: number;
  /** 续查退避上限。 */
  pollMaxDelayMs: number;
  /**
   * 截止后续查的硬上限(LQW-172):过了 deadline_at 仍未终结的单停在
   * RECONCILING(AWAIT_BUDGET_EXHAUSTED),续查链按 pollMaxDelayMs 继续问供应商,
   * 直到 deadline_at + 本值;之后只交补偿扫描。
   */
  pollPastDeadlineCapMs: number;
}

/** 截止后续查硬上限:deadline_at 之后 60 分钟(按 30 秒封顶节拍约 120 次续查)。 */
export const POLL_PAST_DEADLINE_CAP_MS = 60 * 60_000;

export const DEFAULT_TIMING: ExecutorTiming = {
  imageRetryDelayMs: 10_000,
  imageTimeoutMs: 300_000,
  videoDispatchTimeoutMs: 120_000,
  persistRetryDelaysMs: [15_000, 30_000],
  persistTimeoutMs: 300_000,
  pollInitialDelayMs: 10_000,
  /** 45s 基数高于 pollMaxDelayMs,被封顶后实际等于 30s(LQW-149)。 */
  pollWebhookDelayMs: 45_000,
  pollMaxDelayMs: 30_000,
  pollPastDeadlineCapMs: POLL_PAST_DEADLINE_CAP_MS,
};

/** 续查延迟的逐次增长系数(LQW-149:1.5 → 1.25)。 */
export const POLL_BACKOFF_FACTOR = 1.25;

/**
 * 第 poll 次续查的延迟:基础节拍 ×POLL_BACKOFF_FACTOR 递增,封顶 pollMaxDelayMs。
 *
 * poll-only 派发后的续查时刻(LQW-149):10 / 22.5 / 38.1 / 57.7 / 82.1 / 112.1 秒,
 * 之后每 30 秒一次;成片落地后最多滞后 30 秒。十分钟的单约续查 22 次,30 分钟
 * deadline 约 62 次(旧节拍 20s ×1.5 封顶 120s:20 / 50 / 95 / 162.5 / 263.75 /
 * 383.75 秒后每 120 秒一次,分别约 7 / 17 次)。每次续查 = 一个 Cloud Task +
 * 一次执行器请求 + 一次供应商状态查询。
 */
export function pollDelayMs(
  timing: ExecutorTiming,
  poll: number,
  webhookCapable: boolean
): number {
  const base = webhookCapable
    ? timing.pollWebhookDelayMs
    : timing.pollInitialDelayMs;
  return Math.min(
    timing.pollMaxDelayMs,
    Math.round(base * POLL_BACKOFF_FACTOR ** Math.max(0, poll - 1))
  );
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 引擎 step 超时的进程内替身:超时抛哨兵错,行为=step 失败。 */
export class StepTimeoutError extends Error {
  constructor(step: string, ms: number) {
    super(`step ${step} timed out after ${ms}ms`);
    this.name = 'StepTimeoutError';
  }
}

/**
 * step.do retry/timeout 语义的进程内复刻:整个 step body 重放(与引擎一致
 * —— body 内的 onConflictDoNothing / CAS 吸收重放);delaysMs 用尽后原样
 * 抛出(= 调用方决定 stranded/5xx)。
 *
 * 超时同时 abort 本轮 body 的 AbortSignal(PR #36 review):否则被抛弃的
 * 旧调用在后台继续跑,重试会与它并发打同一个 provider 请求。取消深度以
 * adapter 为准:openrouter 图像 fetch 已透传 signal;fal/stub 暂不消费
 * (W3 供应商联调时收口)—— 框架侧从此就位。
 */
export async function stepRetry<T>(
  step: string,
  opts: { delaysMs: number[]; timeoutMs: number },
  body: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  for (let i = 0; ; i++) {
    const controller = new AbortController();
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const cause = new StepTimeoutError(step, opts.timeoutMs);
          controller.abort(cause);
          reject(cause);
        }, opts.timeoutMs);
      });
      try {
        const attempt = body(controller.signal);
        // race 抛弃的分支若事后 reject 不能变成 unhandledRejection:
        // 挂一个吞错侦听(不影响 race 对同一 promise 的正常传播)。
        attempt.catch(() => undefined);
        return await Promise.race([attempt, timeout]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (error) {
      // body 自身抛错时同样终止其遗留异步分支(重试前无并发残留)。
      if (!controller.signal.aborted) controller.abort(error);
      if (i >= opts.delaysMs.length) throw error;
      log.warn('executor step retry', {
        step,
        attempt: i + 1,
        error: String(error).slice(0, 200),
      });
      await sleep(opts.delaysMs[i]);
    }
  }
}

/**
 * webhook_inbox 消费:取本 job 一行未处理事件,打 processedAt 戳。
 * true = 消费到了(poll 车道拿它当「立即问一次供应商」的信号)。
 */
export async function consumeWebhookEvent(
  db: KernelDb,
  jobId: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.webhookInbox.id })
    .from(schema.webhookInbox)
    .where(
      and(
        eq(schema.webhookInbox.jobId, jobId),
        isNull(schema.webhookInbox.processedAt)
      )
    )
    .limit(1);
  if (!row) return false;
  await db
    .update(schema.webhookInbox)
    .set({ processedAt: new Date() })
    .where(eq(schema.webhookInbox.id, row.id));
  return true;
}

// ---------------------------------------------------------------------------
// 产品面元信息(media_asset_meta)—— 资产库补全 §4.3
//
// 铁律一条:**元信息绝不配让内核 persist 失败**。这条路径跑在「字节已在
// R2、钱已经花掉」之后,一次抛错回滚的是整个 persist 事务(连带
// job_attempt 的 SUCCEEDED),而 Cloud Tasks 每次重投都会以同样方式失败 ——
// 一个 job 永远结不了账。所以这一段的每个失败面都有兜底:内容层用
// sanitizeText,结构层用 savepoint(见 persistVideoOutput / lanes.ts 调用处)。
// ---------------------------------------------------------------------------

/**
 * drizzle 事务句柄。从 KernelDb 的 transaction 签名反推而不是从
 * drizzle 内部路径 import 具体类:后者会把 PgTransaction 的四个泛型参数
 * 抄一遍,和 KernelDb 的实参一旦漂移就是一串看不懂的赋值错误。
 */
export type KernelTx = Parameters<Parameters<KernelDb['transaction']>[0]>[0];

/** 一条 kernel 产物的产品面元信息。四项全 null 时不写行(见 assetMetaFrom)。 */
export interface AssetMetaFields {
  prompt: string | null;
  modelSlug: string | null;
  toolSlug: string | null;
  /**
   * 参考图三态,**不许在这里合并**:null = 无从得知;[] = 已知无参考图;
   * 非空 = 按序渲染。落库前 JSON.stringify 成一列文本。
   */
  inputRefs: string[] | null;
  /**
   * 形态覆盖(0044):content_type 推不出形态的产物才给('3d' = 世界文件)。
   * 无脑 set 会互相抹)。
   */
  kind?: '3d';
}

/**
 * job 行 → 元信息。四项全空返回 null = 「这一行不值得写」。
 *
 * 为什么必须有这个「全空即跳过」的闸:upsertAssetMeta 用的是 DO UPDATE
 * (异步线的读是 fail-soft 的,第一次可能没读到,DO NOTHING 会把「第一次
 * 没写成」变成永久状态)。而 DO UPDATE 的代价是——只要放一行全 NULL 的
 * 进来,它就会把上一次写对的好值整片抹掉。两条纪律必须成对出现。
 */
export function assetMetaFrom(
  inputJson: string,
  canonicalModelId: string | null
): AssetMetaFields | null {
  const fields: AssetMetaFields = {
    prompt: sanitizeText(parsePrompt(inputJson)),
    modelSlug: sanitizeText(canonicalModelId, 128),
    toolSlug: parseToolSlug(inputJson),
    inputRefs: parseInputRefs(inputJson),
  };
  const empty =
    fields.prompt === null &&
    fields.modelSlug === null &&
    fields.toolSlug === null &&
    fields.inputRefs === null;
  return empty ? null : fields;
}

/**
 * 重查 job 行取元信息。**放在事务外**:job.input / canonical_model_id 受理
 * 时写死、accept.ts 之后全仓零 UPDATE,不需要和资产行同一快照;而 persist
 * 事务越短越好。
 *
 * 为什么要重查而不是把字段塞进 ctx(方案 B):persistVideoOutput 有两个
 * 调用点,reconciler 修复路径传的 OverdueJob 连 input 都没有
 * (kernel/reconcile.ts 的 select 里没这两列),poll 车道自己的 select 也
 * 没有 canonical_model_id。扩 ctx 要动三处、其中两处是内核查询且有测试
 * 吃它,还会造出「poll 车道的产物有 prompt、reconciler 修好的没有」这种
 * 永久数据不一致。重查一行是「改一处覆盖两条路径」的唯一位置。
 *
 * 读失败一律降级为 null(fail-soft):元信息不配让 persist 失败。
 */
export async function readJobMeta(
  db: KernelDb,
  jobId: string
): Promise<AssetMetaFields | null> {
  try {
    const [row] = await db
      .select({
        input: schema.job.input,
        canonicalModelId: schema.job.canonicalModelId,
      })
      .from(schema.job)
      .where(eq(schema.job.id, jobId));
    if (!row) return null;
    return assetMetaFrom(row.input, row.canonicalModelId);
  } catch (error) {
    log.warn('readJobMeta failed; asset meta degrades to none', {
      jobId,
      error: String(error).slice(0, 200),
    });
    return null;
  }
}

/**
 * 写 media_asset_meta。调用方必须把它包进 savepoint(见两处调用点)。
 *
 * ⚠️ assetId 缺省时按 r2_key 回查,这是本轮最高危的坑的解:
 * media_asset 的 onConflictDoNothing 冲突在 `uq_media_asset_r2_key` 上,
 * **不是主键** —— 重放时 getUuid() 生成的是全新 uuid,插入被整条吞掉,
 * RETURNING 回 0 行,代码根本不知道库里那条既存资产行的 id。拿新 uuid 去
 * 写 meta 会撞 media_asset_meta 的外键 ⇒ 整个 persist 事务回滚 ⇒ 503 ⇒
 * Cloud Tasks 每次以同样方式失败。而重放是现网常态(图像 stepRetry
 * limit 1、persist-video limit 2、reconciler 再走一次)。
 * r2_key 的唯一索引是唯一能定位那一行的键。
 *
 * 并发正确性:两个执行体同时重放时,后者的 INSERT … ON CONFLICT DO
 * NOTHING 会阻塞等前者提交后再 DO NOTHING;紧接着的 SELECT id WHERE
 * r2_key=… 在 READ COMMITTED(PG 默认)下取新语句快照,看得到前者已提交
 * 的那一行。
 */
export async function upsertAssetMeta(
  tx: KernelTx,
  row: { assetId?: string; r2Key: string } & AssetMetaFields
): Promise<void> {
  let assetId = row.assetId;
  if (!assetId) {
    const [existing] = await tx
      .select({ id: schema.mediaAsset.id })
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.r2Key, row.r2Key));
    assetId = existing?.id;
  }
  // 理论不可达(资产行刚在同一事务里插过/查过);真到了这里也只是少一份
  // 装饰性元信息,绝不能让它把 persist 拖下水。
  if (!assetId) return;

  /*
   * 再净化一次。上游 assetMetaFrom 已经净化过,这里是**最后一道**:
   * PG 的 text 列拒收 0x00(22021),而语句报错后整个事务进入 aborted 态,
   * 外面的 try/catch 救不回来。多跑一次 trim 的代价可以忽略,少跑一次的
   * 代价是一次已付费产物的持久化整条失败。
   * inputRefs 不需要:JSON.stringify 把 NUL 转义成六个字符的转义序列,
   * 落库文本里没有真 NUL 字节。
   */
  const patch = {
    prompt: sanitizeText(row.prompt),
    modelSlug: sanitizeText(row.modelSlug, 128),
    toolSlug: sanitizeText(row.toolSlug, 128),
    inputRefs: row.inputRefs === null ? null : JSON.stringify(row.inputRefs),
    // kind 只在有值时并入(0044 世界文件 '3d'):undefined = 整列不碰,
    ...(row.kind ? { kind: row.kind } : {}),
  };

  await tx
    .insert(schema.mediaAssetMeta)
    .values({ assetId, source: 'kernel', ...patch })
    .onConflictDoUpdate({
      target: schema.mediaAssetMeta.assetId,
      // 只 set 本写入方拥有的四列。**绝不 set 整个 values** ——
      // thumb_r2_key / batch / source_ref / kind / title 属于别的写入方,
      // 被 NULL 覆盖就是静默数据丢失。
      set: { ...patch, updatedAt: new Date() },
      setWhere: eq(schema.mediaAssetMeta.source, 'kernel'),
    });
}

/**
 * 把 meta 写包进 savepoint 并吞掉任何错误。
 *
 * 这是 ex-B1 的**结构性**解:sanitizeText 只挡住了我们枚举得到的那一种
 * 错误(NUL),而这层让「产品面元信息绝不拖垮内核 persist」对**所有**错误
 * 类成立 —— 包括将来加列、加约束时我们还没想到的那些。
 * drizzle 的嵌套事务实现就是 savepoint / rollback to savepoint
 * 这一段,外层的 job_attempt 与资产行原样保留。
 */
export async function writeAssetMetaBestEffort(
  tx: KernelTx,
  jobId: string,
  row: { assetId?: string; r2Key: string } & AssetMetaFields
): Promise<void> {
  await tx
    .transaction((sp) => upsertAssetMeta(sp, row))
    .catch((error: unknown) => {
      log.warn('asset meta skipped', {
        jobId,
        r2Key: row.r2Key,
        error: String(error).slice(0, 200),
      });
    });
}

/**
 * Shared persist-before-settle for asynchronous outputs: used by the poll lane's
 * persist step AND the reconciler's repair path. Deterministic per-attempt
 * R2 keys + ON CONFLICT DO NOTHING keep replays idempotent.
 */
/**
 * Cost-ledger quantity for an async result.
 *
 * MiniMax H3 meters input reference-video seconds plus output seconds in
 * `usage.total_seconds`. Only the native H3 768P tier has a known input-video
 * rate ($0.08/s, same as output), so only that combination may use the
 * metered total. H3-Max and 2K keep the known output duration; a missing or
 * non-numeric total_seconds is never coerced to 0. Explicit caller quantities
 * and image jobs are unchanged.
 */
export function asyncCostQuantity(params: {
  costQuantity?: number | null;
  adapterSlug: string;
  canonicalModelId: string | null | undefined;
  responseMeta: Record<string, unknown> | undefined;
  durationSeconds?: number;
}): number | null {
  if (params.costQuantity !== undefined) return params.costQuantity;
  const usage = params.responseMeta?.usage as
    | Record<string, unknown>
    | undefined;
  const raw = usage?.total_seconds;
  const metered =
    typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
  const nativeH3_768 =
    params.adapterSlug === 'minimax' &&
    params.canonicalModelId === 'minimax-h3' &&
    String(params.responseMeta?.resolution ?? '')
      .trim()
      .toUpperCase() === '768P';
  if (nativeH3_768 && metered !== null) return metered;
  return params.durationSeconds ?? null;
}

export async function persistAsyncOutput(
  media: MediaStore,
  db: KernelDb,
  ctx: {
    jobId: string;
    attempt: number;
    stepId: string;
    /** 记账 / 归属主体(团队工作区第二期):缺省 user。 */
    ownerType?: 'user' | 'organization';
    ownerId: string;
    snapshot: AsyncJobSnapshot;
    adapter: AsyncProviderAdapter;
    apiKey: string;
    /** 部署产物型 provider 的基址(Modal);缺省 = 适配器不需要。 */
    baseUrl?: string;
    durationSeconds?: number;
    /** 计量语义:缺省保持视频现行为('second'/durationSeconds);异步线
     *  收敛的图像 job 由调用方传 'image'/1(估算回退 unit_cost_usd_est×
     *  costQuantity,蓝图 05-13 B.4)。 */
    costUnit?: string;
    costQuantity?: number | null;
  }
): Promise<{ key: string; bytes: number }> {
  const response = await ctx.adapter.downloadContent(ctx.snapshot, {
    apiKey: ctx.apiKey,
    baseUrl: ctx.baseUrl,
  });
  /*
   * 供应商 CDN 给的 content-type 不一定可信。
   *
   * 2026-08-17 线上实测:`mirelo-ai/sfx1.6`(Add Sound Effect 那面)的产物回的是
   * `application/octet-stream`。原来这里只在 header **缺失**时回落 video/mp4,
   * 一个存在但无意义的通用类型会被原样存进 asset.content_type —— 前端按它判
   * 资产类型,于是一段视频被当成非视频:详情页给出的是图像域的动作菜单
   * (Edit Image / Expand image …),播放器一片空白。
   *
   * 通用类型视同「没给」,改按**产物 URL 的扩展名**推定 —— 那是这一层手上
   * 唯一还带类型信息的东西(ctx 里没有 mediaType,而这条路径同时服务视频与
   * Modal 的图像工作流,不能无脑当视频)。认不出时仍回落 video/mp4,与引入
   * 这段之前的行为一致。
   */
  const rawContentType = (response.headers.get('content-type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const contentType = isOpaqueContentType(rawContentType)
    ? contentTypeFromUrl(ctx.snapshot.unsignedUrls[0] ?? '')
    : rawContentType;
  const buffer = await response.arrayBuffer();
  /*
   * 3D 世界文件(0044)比视频大得多:HunyuanWorld 场景 zip 实拍 286MB
   * (三层未压缩 PLY,export_drc 被端点无视,见 fal/videos.ts 方言注),
   * 给它 400MB —— 配套 Cloud Run --memory=2Gi(cloudbuild.yaml),512Mi
   * 默认档整体缓冲必 OOM。其余产物维持 50MB 试点闸不动。
   */
  const sizeGuard =
    contentType.startsWith('model/') || contentType.includes('zip')
      ? 400 * 1024 * 1024
      : 50 * 1024 * 1024;
  if (buffer.byteLength > sizeGuard) {
    throw new Error(`output exceeds the ${sizeGuard / 1024 / 1024}MB guard`);
  }
  const key = outputR2Key(ctx.jobId, ctx.attempt, 0, extForVideo(contentType));
  await media.put(key, buffer, contentType);

  /*
   * 元信息与宽高都在事务外先算好(§4.4 方案 A):
   * - readJobMeta 重查一行 job,让 poll 车道与 reconciler 修复路径**同一
   *   处代码**都拿得到 prompt/tool/model —— ctx 里没有这些,而 reconciler
   *   传进来的 OverdueJob 连 input 都没有;
   * - 异步线也承载 Modal 的图像工作流,所以这里照样嗅一次尺寸;图片嗅不出
   *   再按 mp4 的 moov→trak→tkhd 解一次(2026-08-20 起) —— 缺宽高的视频在
   *   资产网格里只能按 16:9 兜底排,竖版视频会被当横版。两个解析器都对
   *   非己方字节快速回 null 且永不抛,所以串联而不按 contentType 分派
   *   (供应商的 content-type 本就不可信,见上)。webm(EBML)不解析,
   *   照旧留 NULL 走展示层兜底 —— 现役供应商产物全是 mp4。
   */
  const meta = await readJobMeta(db, ctx.jobId);
  const size = readImageDimensions(buffer) ?? parseMp4Dimensions(buffer);

  const costQuantity = asyncCostQuantity({
    costQuantity: ctx.costQuantity,
    adapterSlug: ctx.adapter.slug,
    canonicalModelId: meta?.modelSlug,
    responseMeta: ctx.snapshot.responseMeta,
    durationSeconds: ctx.durationSeconds,
  });

  // D1 batch -> PG transaction(ADR 0003 §2.2):同一语句对,一个原子单元。
  await db.transaction(async (tx) => {
    await tx
      .update(schema.jobAttempt)
      .set({
        state: 'SUCCEEDED',
        providerCostUsd: ctx.snapshot.costUsd,
        costUnit: ctx.costUnit ?? 'second',
        costQuantity,
        responseSnapshot: JSON.stringify({
          ...(ctx.snapshot.responseMeta ?? {}),
          status: ctx.snapshot.status,
          costUsd: ctx.snapshot.costUsd,
        }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.jobAttempt.stepId, ctx.stepId),
          eq(schema.jobAttempt.attemptNo, ctx.attempt)
        )
      );
    // RETURNING 只在**真插进去**时回一行:冲突键是 uq_media_asset_r2_key,
    // 重放时这里是 0 行,新生成的那个 uuid 从没落过库。所以下面把 r2Key 一并
    // 交给 upsertAssetMeta,由它回查真正落库的那一行 id(详见其头注)。
    const [inserted] = await tx
      .insert(schema.mediaAsset)
      .values({
        id: getUuid(),
        jobId: ctx.jobId,
        ownerType: ctx.ownerType ?? 'user',
        ownerId: ctx.ownerId,
        r2Key: key,
        contentType,
        bytes: buffer.byteLength,
        width: size?.width ?? null,
        height: size?.height ?? null,
        /*
         * 音频先从**产物字节**里读真实时长,读不出才回落到提交时填的秒数。
         *
         * ctx.durationSeconds 是用户点 Generate 时那个控件的值 —— 音频五面里
         * 只有 Sound Effects 有它,而且默认 Auto(不下发)。只信它的结果是:
         * 写的是真实的 `0:05`。时长取决于台词多少字、语速多少,只有产物知道。
         */
        durationMs:
          (contentType.startsWith('audio/')
            ? readAudioDurationMs(buffer, contentType)
            : null) ??
          (ctx.durationSeconds ? ctx.durationSeconds * 1000 : null),
        state: 'STORED',
      })
      .onConflictDoNothing()
      .returning({ id: schema.mediaAsset.id });

    // 读不出任何一项时整个跳过:绝不写一行全 NULL 的 meta(会被下一次
    // DO UPDATE 当成好值,把此前写对的抹掉)。
    if (meta) {
      await writeAssetMetaBestEffort(tx, ctx.jobId, {
        assetId: inserted?.id,
        r2Key: key,
        ...meta,
        // 世界文件按 '3d' 归档(0044):content_type 是 model/*(或 zip 包),
        // kindOf 推不出来,资产库的 3D 筛选档靠这一位。
        ...(contentType.startsWith('model/') || contentType.includes('zip')
          ? { kind: '3d' as const }
          : {}),
      });
    }
  });

  /*
   * 音色落库(0042)—— voice-clone / design-voice 的真正产物是
   * custom_voice_id(fal 适配器经 responseMeta 带回),预览 mp3 只是搭头。
   *
   * 放在事务外且 fail-soft:音色登记失败不配让 persist 整体失败(资产与
   * SUCCEEDED 已经落定,重试整个 persist 反而会走到「资产已存在」的分支)。
   * job_id 唯一键吃掉 poll/reconciler 双路径的重放。
   *
   * 初始 status 按面分:voice-clone 一次 12 分买的就是音色,直接 'saved';
   * design-voice 是 1 分一条的候选预览,'preview' 等用户在弹窗里勾选保存
   * (/api/voices PATCH 转 'saved')。未知面(未来新接的带音色端点)按
   * 'preview' 处理 —— 宁可多让用户点一次保存,不污染 My Voice。
   */
  const customVoiceId = ctx.snapshot.responseMeta?.customVoiceId;
  if (typeof customVoiceId === 'string' && customVoiceId.length > 0) {
    try {
      const tool = meta?.toolSlug ?? null;
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      await db
        .insert(schema.userVoice)
        .values({
          id: getUuid(),
          ownerId: ctx.ownerId,
          name:
            tool === 'voice-clone'
              ? `Cloned Voice ${stamp}`
              : `Voice ${stamp}`,
          provider: 'minimax',
          providerVoiceId: customVoiceId,
          sourceTool: tool ?? 'unknown',
          status: tool === 'voice-clone' ? 'saved' : 'preview',
          jobId: ctx.jobId,
          previewR2Key: key,
        })
        .onConflictDoNothing();
    } catch (error) {
      log.warn('user_voice insert failed; voice id kept in responseSnapshot', {
        jobId: ctx.jobId,
        error: String(error).slice(0, 200),
      });
    }
  }
  return { key, bytes: buffer.byteLength };
}

/** @deprecated Use persistAsyncOutput. */
export const persistVideoOutput = persistAsyncOutput;

export async function markAttempt(
  db: KernelDb,
  stepId: string,
  attemptNo: number,
  patch: {
    state: 'SUCCEEDED' | 'FAILED' | 'EXPIRED';
    errorCode?: string;
    errorMessage?: string;
  }
) {
  await db
    .update(schema.jobAttempt)
    .set({ ...patch, updatedAt: new Date() })
    .where(
      and(
        eq(schema.jobAttempt.stepId, stepId),
        eq(schema.jobAttempt.attemptNo, attemptNo)
      )
    );
}

export function parsePrompt(inputJson: string): string | null {
  try {
    const parsed = JSON.parse(inputJson) as { prompt?: unknown };
    return typeof parsed.prompt === 'string' && parsed.prompt.length > 0
      ? parsed.prompt
      : null;
  } catch {
    return null;
  }
}

/**
 * 同步图像车道的结构化入参(W4 Edit Image 起)。
 *
 * 此前图像车道只取 prompt、并把张数写死 n=1,job.input 里其余字段被整体
 * 丢弃 —— 图生图工具因此拿不到待编辑的图。本函数与 parseVideoInput 同形:
 * snake/camel 双认(前者对齐供应商契约,后者对齐前端提交面),单数
 * `image_url`/`imageUrl` 折叠成单元素数组。
 */
/** 输出参数白名单——非法值一律丢弃(不下发、不报错),绝不把畸形入参转给供应商。 */
/*
 * 允许一位小数:Grok Imagine 的枚举里有 19.5:9 / 9:19.5(2026-08-23 端点
 * OpenAPI 实证)。此前 `\d{1,2}` 把它们判成畸形入参丢掉 —— 面板选了那两档
 * 等于没选,悄悄落回端点默认。
 */
const ASPECT_RATIO_RE = /^\d{1,2}(?:\.\d)?:\d{1,2}(?:\.\d)?$/;
// 从共享枚举派生,不再手抄:此前 UI 档位(data.ts)/类型(types.ts)/契约
// (asset-library)/本白名单四处无联动,漏改一处 = 新档在派发口被静默剥掉。
// 派生源是**提交档位**(含 MP 档),不是产物标签 ResolutionLabel。
const RESOLUTION_TIERS = new Set(
  SubmitResolutionTier.options.map((tier) => tier.toLowerCase())
);
const QUALITIES = new Set(['auto', 'low', 'medium', 'high']);
const OUTPUT_FORMATS = new Set(['png', 'jpeg', 'webp']);

export interface UpscaleParams {
  mode?: string;
  factor?: number;
  preset?: string;
  sharpen?: number;
  denoise?: number;
  fixCompression?: number;
  strength?: number;
  subjectDetection?: 'All' | 'Foreground' | 'Background';
  faceEnhancement?: boolean;
  version?: string;
  creativity?: number;
  texture?: number;
  autoPrompt?: boolean;
  faceEnhancementStrength?: number;
  faceEnhancementCreativity?: number;
  enhancementLevel?: number;
}

const UPSCALE_MODES = new Set([
  'precise',
  'generative',
  'refined',
  'creative',
]);
const UPSCALE_VERSIONS = new Set(['fast', 'ultra']);
const SUBJECT_DETECTIONS = new Set(['All', 'Foreground', 'Background']);
/** Topaz 端点 `model` 枚举(2026-08-16 fal OpenAPI 实证)。 */
const UPSCALE_PRESETS = new Set([
  'Standard V2',
  'High Fidelity V2',
  'Low Resolution V2',
  'CGI',
  'Text Refine',
  'Wonder 3',
  'Wonder',
  'Standard MAX',
  'Redefine',
  'Recovery V2',
  'Recovery',
]);

/**
 * `upscale` 节的值域闸。畸形值一律丢弃(不下发、不报错),与四件输出参数
 * 同一纪律 —— 端点收到台面外的值会 422,整单白扣一次分。
 */
function parseUpscale(raw: unknown): UpscaleParams | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: UpscaleParams = {};
  const num = (v: unknown, min: number, max: number): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
      ? v
      : undefined;
  const str = (v: unknown, ok: Set<string>): string | undefined =>
    typeof v === 'string' && ok.has(v) ? v : undefined;

  const mode = str(src.mode, UPSCALE_MODES);
  if (mode) out.mode = mode;
  const factor = num(src.factor ?? src.upscale_factor, 1, 16);
  if (factor !== undefined) out.factor = factor;
  const preset = str(src.preset, UPSCALE_PRESETS);
  if (preset) out.preset = preset;
  const sharpen = num(src.sharpen, 0, 1);
  if (sharpen !== undefined) out.sharpen = sharpen;
  const denoise = num(src.denoise, 0, 1);
  if (denoise !== undefined) out.denoise = denoise;
  const fixCompression = num(src.fixCompression ?? src.fix_compression, 0, 1);
  if (fixCompression !== undefined) out.fixCompression = fixCompression;
  const strength = num(src.strength, 0.01, 1);
  if (strength !== undefined) out.strength = strength;
  const subject = str(
    src.subjectDetection ?? src.subject_detection,
    SUBJECT_DETECTIONS
  );
  if (subject) {
    out.subjectDetection = subject as 'All' | 'Foreground' | 'Background';
  }
  const face = src.faceEnhancement ?? src.face_enhancement;
  if (typeof face === 'boolean') out.faceEnhancement = face;
  const version = str(src.version, UPSCALE_VERSIONS);
  if (version) out.version = version;
  // level。整数杆非整数即丢,越界即丢,与上面同一纪律。
  const int = (v: unknown, min: number, max: number): number | undefined =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
      ? v
      : undefined;
  const creativity = int(src.creativity, 1, 6);
  if (creativity !== undefined) out.creativity = creativity;
  const texture = int(src.texture, 1, 5);
  if (texture !== undefined) out.texture = texture;
  if (typeof src.autoPrompt === 'boolean') out.autoPrompt = src.autoPrompt;
  const faceStrength = num(src.faceEnhancementStrength, 0, 1);
  if (faceStrength !== undefined) out.faceEnhancementStrength = faceStrength;
  const faceCreativity = num(src.faceEnhancementCreativity, 0, 1);
  if (faceCreativity !== undefined) {
    out.faceEnhancementCreativity = faceCreativity;
  }
  const enhancementLevel = num(src.enhancementLevel, 0, 1);
  if (enhancementLevel !== undefined) out.enhancementLevel = enhancementLevel;

  return Object.keys(out).length > 0 ? out : undefined;
}

export function parseImageInput(inputJson: string): {
  imageUrls?: string[];
  n?: number;
  aspectRatio?: string;
  resolutionTier?: string;
  quality?: string;
  outputFormat?: string;
  negativePrompt?: string;
  promptExtend?: boolean;
  upscale?: UpscaleParams;
} {
  try {
    const parsed = JSON.parse(inputJson) as Record<string, unknown>;
    const isUrl = (v: unknown): v is string =>
      typeof v === 'string' && v.length > 0;
    const list = parsed.image_urls ?? parsed.imageUrls;
    const single = parsed.image_url ?? parsed.imageUrl;
    const imageUrls = Array.isArray(list)
      ? list.filter(isUrl)
      : isUrl(single)
        ? [single]
        : [];
    // 同时兜住畸形入参放大扣费。必须与 accept.ts 的 MAX_BILLABLE_IMAGE_COUNT
    // 同值 —— 两边分叉就是「按 A 张收钱、按 B 张下发」。
    const rawCount = parsed.image_count ?? parsed.imageCount ?? parsed.n;
    const n =
      typeof rawCount === 'number' && Number.isInteger(rawCount)
        ? Math.min(Math.max(rawCount, 1), 8)
        : undefined;
    // 输出参数四件:白名单内才透传(方言翻译在适配器层,这里只做值域闸)。
    // resolutionTier/quality/outputFormat 统一小写归一;aspectRatio 保持原形。
    const pick = (
      raw: unknown,
      ok: (v: string) => boolean
    ): string | undefined => {
      if (typeof raw !== 'string') return undefined;
      const v = raw.trim();
      return v && ok(v) ? v : undefined;
    };
    const aspectRatio = pick(parsed.aspect_ratio ?? parsed.aspectRatio, (v) =>
      ASPECT_RATIO_RE.test(v)
    );
    const lower = (raw: unknown) =>
      typeof raw === 'string' ? raw.toLowerCase() : raw;
    const resolutionTier = pick(
      lower(parsed.resolution_tier ?? parsed.resolutionTier),
      (v) => RESOLUTION_TIERS.has(v)
    );
    const quality = pick(lower(parsed.quality), (v) => QUALITIES.has(v));
    const outputFormat = pick(
      lower(parsed.output_format ?? parsed.outputFormat),
      (v) => OUTPUT_FORMATS.has(v)
    );
    // 2026-08-23 补两件:负向提示词是自由文本(只做长度闸,值域交给端点),
    // prompt_extend 是布尔开关。与四件同款:白名单外一律不透传。
    const rawNeg = parsed.negative_prompt ?? parsed.negativePrompt;
    const negativePrompt =
      typeof rawNeg === 'string' && rawNeg.trim()
        ? rawNeg.trim().slice(0, 2000)
        : undefined;
    const rawExtend = parsed.prompt_extend ?? parsed.promptExtend;
    const promptExtend =
      typeof rawExtend === 'boolean' ? rawExtend : undefined;
    const upscale = parseUpscale(parsed.upscale);
    return {
      ...(imageUrls.length > 0 ? { imageUrls } : {}),
      ...(n !== undefined ? { n } : {}),
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(resolutionTier ? { resolutionTier } : {}),
      ...(quality ? { quality } : {}),
      ...(outputFormat ? { outputFormat } : {}),
      ...(negativePrompt ? { negativePrompt } : {}),
      ...(promptExtend !== undefined ? { promptExtend } : {}),
      ...(upscale ? { upscale } : {}),
    };
  } catch {
    return {};
  }
}

export function parseVideoInput(inputJson: string): {
  durationSeconds?: number;
  resolution?: string;
  /** t2v 的宽高比(2026-08-18);i2v 表单在注册层就剥掉了这个键。 */
  aspectRatio?: string;
  generateAudio?: boolean;
  seed?: number;
  imageUrl?: string;
  /** 尾帧(与 imageUrl 同一取法:`end_image_url` / `endImageUrl` 单值)。 */
  endImageUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
  toolParams?: Record<string, unknown>;
} {
  try {
    const parsed = JSON.parse(inputJson) as Record<string, unknown>;
    /*
     * 三条主输入一律 snake(modal app 契约同名)与 camel(提交面惯用)双认。
     * video/audio 是 2026-08-17 视频工具面上架时加的:那批 video-to-video
     * 端点的主输入是一段视频,不是一张图。
     */
    const pickUrl = (snake: string, camel: string): string | undefined =>
      typeof parsed[snake] === 'string'
        ? (parsed[snake] as string)
        : typeof parsed[camel] === 'string'
          ? (parsed[camel] as string)
          : undefined;

    const toolParams =
      parsed.toolParams && typeof parsed.toolParams === 'object'
        ? (parsed.toolParams as Record<string, unknown>)
        : undefined;

    return {
      durationSeconds:
        typeof parsed.duration === 'number' ? parsed.duration : undefined,
      resolution:
        typeof parsed.resolution === 'string' ? parsed.resolution : undefined,
      /*
       * 与图像分支同一形状闸(W:H);形状外的串不下发。多认一个字面值
       * `auto`:seedance 2.0 家族 / FLUX 3 的画幅枚举里它是真档(端点默认
       * 也是它),2026-08-31 i2v 面通电后表单会真送这个值 —— 只认 W:H 会
       * 把它当畸形入参丢掉,面上选了 Auto 等于没选。
       */
      aspectRatio:
        typeof parsed.aspectRatio === 'string' &&
        (parsed.aspectRatio === 'auto' ||
          ASPECT_RATIO_RE.test(parsed.aspectRatio))
          ? parsed.aspectRatio
          : undefined,
      generateAudio:
        typeof parsed.generate_audio === 'boolean'
          ? parsed.generate_audio
          : undefined,
      seed: typeof parsed.seed === 'number' ? parsed.seed : undefined,
      imageUrl: pickUrl('image_url', 'imageUrl'),
      endImageUrl: pickUrl('end_image_url', 'endImageUrl'),
      videoUrl: pickUrl('video_url', 'videoUrl'),
      audioUrl: pickUrl('audio_url', 'audioUrl'),
      toolParams,
    };
  } catch {
    return {};
  }
}

/**
 * 异步线产物的 content-type → 扩展名(名字沿用视频时代;异步图像随
 * usesAsyncLane 改造经此落盘)。未知类型回落 mp4 的现行为保持不变。
 */
/** 存在但不带类型信息的 content-type —— 与「没给」同等对待。 */
const isOpaqueContentType = (value: string): boolean =>
  value === '' ||
  value === 'application/octet-stream' ||
  value === 'binary/octet-stream' ||
  value === 'application/binary';

/**
 * 从产物 URL 的扩展名推 content-type。查询串先剥掉(fal 的 CDN 链接常带签名
 * 参数)。认不出回落 `video/mp4` —— 异步线的绝大多数产物是视频,且那是这段
 * 引入之前的行为。
 */
const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  /*
   * 3D 世界文件五种(0044,create-3d-world 的 world_file):fal 的 CDN
   * content-type 常是 octet-stream(视同没给),这张表按 URL 扩展名兜住。
   * 前三种是 HunyuanWorld 的候选容器(zip 包 / PLY 网格 / Draco 压缩),
   * glb/spz 是世界域生态的通行格式,一并登记。
   */
  zip: 'application/zip',
  ply: 'model/ply',
  drc: 'model/draco',
  glb: 'model/gltf-binary',
  spz: 'model/splat',
  /*
   * 转写字幕文件(0109,whisper 的 .srt 产物)。data: URL 没有扩展名可推,
   * 这张表服务的是**反向**那一程:按 R2 键 / 下载 URL 的 .srt 后缀推回
   * content-type(与落库时存的值同一个,见 extForVideo)。
   */
  srt: 'text/plain',
};

export const contentTypeFromUrl = (url: string): string => {
  const path = url.split('?')[0].split('#')[0];
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return CONTENT_TYPE_BY_EXT[ext] ?? 'video/mp4';
};

export const extForVideo = (contentType: string): string =>
  contentType.includes('png')
    ? 'png'
    : contentType.includes('jpeg') || contentType.includes('jpg')
      ? 'jpg'
      : contentType.includes('webp')
        ? 'webp'
        : contentType.includes('webm')
          ? 'webm'
          : contentType.includes('quicktime')
            ? 'mov'
            : /*
               * 音频三种(2026-08-17 音频五面上架时加):ElevenLabs 那三条回
               * mp3,lyria2 回 48kHz wav,少数端点回 ogg/opus。漏了这一档不会
               * 报错 —— 一段 mp3 会被存成 `.mp4`,R2 上的键与真实内容对不上,
               * 前端 <audio> 拿到一个自称视频的文件,播不出也说不清为什么。
               */
              contentType.includes('mpeg') || contentType.includes('mp3')
              ? 'mp3'
              : contentType.includes('wav') || contentType.includes('wave')
                ? 'wav'
                : contentType.includes('ogg') || contentType.includes('opus')
                  ? 'ogg'
                  : // 3D 世界文件(0044):与 CONTENT_TYPE_BY_EXT 的五种一一对应。
                    contentType.includes('zip')
                    ? 'zip'
                    : contentType.includes('model/ply')
                      ? 'ply'
                      : contentType.includes('draco')
                        ? 'drc'
                        : contentType.includes('gltf-binary')
                          ? 'glb'
                          : contentType.includes('splat')
                            ? 'spz'
                            : /*
                               * 字幕文本(0109):whisper 的 SRT 产物经
                               * data:text/plain URL 落库,content-type 就是
                               * text/plain;x-subrip 是 .srt 的注册型,一并认。
                               * 缺这一档的代价:.srt 被存成 .mp4,资产下载
                               * 回来一个自称视频的文本文件。
                               */
                              contentType.includes('x-subrip') ||
                                contentType.includes('text/plain')
                              ? 'srt'
                              : 'mp4';
