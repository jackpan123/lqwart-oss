/**
 * canActAndCharge as single-batch acceptance (ADR 0002 §2.2, stages S4+S8).
 *
 * ONE db.transaction() atomically inserts: job (ACCEPTED) + step + attempt
 * (dispatch_state='PENDING') + credit reservation + reserve entry (ADR 0005
 * §3.2/E-01: the attempt row IS the dispatch ledger — the ADR 0003 outbox
 * row is gone, migration 0007 dropped the table). The unit is all-INSERT, so
 * atomicity comes from the transaction itself plus the money-abort trigger
 * (PG migration 0002): insufficient funds RAISEs and rolls back everything —
 * money, job and dispatch ledger cannot diverge.
 *
 * Dispatch decoupling (E-03/E-04): the Cloud Task is created by the CALLER
 * strictly AFTER this transaction commits (services/shared/dispatch.ts);
 * a failed CreateTask leaves the attempt PENDING for the compensating scan
 * and never rolls back or 5xxes the acceptance.
 *
 * S8: pricing and routing are REGISTRY DATA (canonical_model /
 * model_provider_route / model_price, seeded by migration 0005). Accept
 * resolves the model, pins the newest effective price version and the
 * highest-priority enabled route onto the job — the hardcoded costCredits
 * era ends here. The accept path never talks to a provider and never waits.
 */
import {
  buildShadowPricingObservation,
  type ShadowPricingObservation,
} from '@/platform/definitions/shadow-pricing';
import { resolveCapabilityRoute } from '@/platform/registry/capability-routes';
import { EXECUTION_PROVIDER_SLUGS } from '@/platform/registry/provider-policy';
import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';

import * as schema from '@/config/db/schema.postgres';
import type { AcceptJobParams } from '@/shared/contracts/jobs';
import { getUuid } from '@/shared/lib/hash';
import {
  billingVariantOf,
  pickVariantPrice,
} from '@/shared/models/price-variant';

import { notifyKernelCommit } from './commit-listener';
import { getFlag } from './flags';
import { dispatchTaskId, requestHash } from './ids';
import { pinTierParams } from './tier-pins';

/**
 * Structural seam (ADR 0003 §2.2): the dialect-neutral drizzle pg type.
 * The SAME kernel source runs over PGlite (unit tests), node-postgres
 * (Cloud Run) and Neon — each driver's database class extends
 * PgDatabase<its QueryResultHKT, schema>, and PgTransaction extends
 * PgDatabase too, so transaction callbacks can reuse every helper here.
 */
export type KernelDb = PgDatabase<PgQueryResultHKT, typeof schema>;

// W2 契约冻结:参数类型的唯一源收敛到 zod 契约（z.infer,字段注释随迁）。
// type-only import —— acceptJob 运行时零 zod 依赖,L1 单测直调不变。
export type { AcceptJobParams } from '@/shared/contracts/jobs';

/** 受理事务内预建的派发账本行(调用方提交后据此入队,E-05)。 */
export interface AcceptedAttempt {
  id: string;
  attemptNo: number;
  /** 初代恒 0;task name = dispatchTaskId(id, generation)。 */
  dispatchGeneration: number;
}

export type AcceptJobResult =
  | {
      outcome: 'accepted';
      job: typeof schema.job.$inferSelect;
      attempt: AcceptedAttempt;
    }
  // duplicate 返回既有 job 但绝不携带/触发再入队:旧 attempt 可能已在任意
  // 派发阶段,盲目重建会撞 tombstone 或掩盖状态(卡住的 PENDING 由补偿
  // 扫描负责,不由客户端重试驱动)。
  | { outcome: 'duplicate'; job: typeof schema.job.$inferSelect }
  | { outcome: 'conflict' }
  | { outcome: 'insufficient_credits' }
  | { outcome: 'accepts_disabled' }
  | {
      outcome: 'model_unavailable';
      reason:
        | 'MODEL_NOT_FOUND'
        | 'MODEL_NOT_LIVE'
        | 'NO_ACTIVE_PRICE'
        | 'NO_ENABLED_ROUTE'
        | 'AMBIGUOUS_ENABLED_ROUTES'
        | 'CAPABILITY_UNSUPPORTED';
    };

const DEFAULT_DEADLINE_MS = 10 * 60_000;

/**
 * 单 job 计费张数上限。与 executor 的 parseImageInput 夹取（engine.ts
 * `image_count ?? imageCount ?? n` → 1..8）同一常数:计费与执行读同一
 * 语义,否则会出现「按 1 张收费、按 8 张下发」的赠送面。
 *
 * `num_images` 上限低于 8 是常态(fal nano-banana-2 的 OpenAPI 实证为 4),
 * 那是**适配器**分批兑现的事;这里只管「按几张收钱」,与端点一次能吐几张无关。
 */
const MAX_BILLABLE_IMAGE_COUNT = 8;

/** input 里的请求张数（imageCount/image_count/n 同 executor 词表）,非法回 1。 */
function billableImageCount(input: unknown): number {
  if (typeof input !== 'object' || input === null) return 1;
  const record = input as Record<string, unknown>;
  const raw = record.image_count ?? record.imageCount ?? record.n;
  const parsed = Math.trunc(Number(raw));
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(parsed, MAX_BILLABLE_IMAGE_COUNT);
}

/**
 * 单 job 计费秒数上限(unit='second',迁移 0049)。目录里最长的时长档是
 * 30s(seedance-2.5),与表单层 CreateVideoInput/AnimateVideoInput 的
 * `duration ≤ 30` 同一天花板。
 */
const MAX_BILLABLE_SECONDS = 30;

/**
 * 按能力放开的秒数上限。lip-sync 池自 0086 起
 * 其余能力维持 30(目录里最长的时长档),fail-closed 的语义不变:缺失/非法/
 * 越界一律取**该能力的**上限。
 */
const MAX_BILLABLE_SECONDS_BY_CAPABILITY: Record<string, number> = {
  'video.lipsync': 300,
  // 按输出秒收费,成片时长 = 源片时长。与 video-forms.ts / video-form-panel.tsx 同表。
  'video.dub': 180,
  // 档同值),fal 按输出秒收费、成片时长 = 源片时长。沿用 30 会把 60 s 的片按 30 s 收。
  'video.upscale': 60,
  // 按**输入音频**秒数计费(1 分/秒,成本 ≈$0.00111/计算秒,毛利 >92%)。
  // 沿用 30 会把一段 600 s 的素材按 30 s 收 —— 与 audio-forms.ts 的
  // durationRange {1,600}、duration-guard 的 GUARDED_CAPABILITIES 同表。
  'audio.transcribe': 600,
};

// 导出给执行器的按秒计价时长闸(LQW-143)复用,语义不变。
export function maxBillableSeconds(capability: string | undefined): number {
  return (
    (capability && MAX_BILLABLE_SECONDS_BY_CAPABILITY[capability]) ||
    MAX_BILLABLE_SECONDS
  );
}

/**
 * unit='second' 的计费秒数。表单层 resolve()(cappedParams)保证 UI 提交的
 * input.duration 恒为该模型的合法档 —— 正常链路上这里读到的就是要下发的
 * 秒数,账实一致。缺失/非法时**取上限而不是回 1**(与张数的「非法回 1」
 * 相反):张数回 1 是全价,秒数回 1 是把一支 5–8 秒的视频按 1 秒收 ——
 * 绕过表单直打 /rpc 的请求会拿到适配器默认时长的视频却只付零头。
 * 资金面 fail-closed:宁可对畸形请求多收,不可少收。
 */
// 导出给执行器的按秒计价时长闸(LQW-143):派发前按同一口径重算计费秒数。
export function billableSeconds(input: unknown, capability?: string): number {
  const cap = maxBillableSeconds(capability);
  if (typeof input !== 'object' || input === null) return cap;
  const raw = (input as Record<string, unknown>).duration;
  const parsed = Math.round(Number(raw));
  if (!Number.isFinite(parsed) || parsed < 1) return cap;
  return Math.min(parsed, cap);
}

/**
 * 计价档位(0074)= 请求里的 `resolution`(图像面是 `resolutionTier`)+ 音轨
 * (0082)+ 帧率(LQW-45)+ quality(LQW-220)。
 *
 * 拼键交给 shared/models/price-variant 的 `billingVariantOf` —— 图像面的估价与
 * 价签调的是同一只,读同一份提交体的同几个字段,不在这里另写一份。
 *
 * 只读不改:表单层 resolve 保证 UI 提交的值恒为该模型的合法档,所以正常链路上
 * 这里读到的就是要下发的那一档,账实一致。缺失/非法回 `null`(或拼出的键命不中),
 * 由 `resolveModel` 按 fail-closed 规则处理(见那里的注释)。价表没有帧率 /
 */
function billingVariant(input: unknown): string | null {
  return billingVariantOf(input);
}

interface ResolvedModel {
  mediaType: string;
  priceVersion: string;
  credits: number;
  /** model_price.unit:'second' 按秒乘,其余按张数乘(unit='job' 常态)。 */
  unit: string;
  /**
   * 选中的价行的 `variant`(0074)。null = 用的是不分档的那一行。
   * 只作观测/排障用 —— 扣费金额已经在 credits 里。
   */
  priceVariant: string | null;
  routeId: string;
  /** attempt 行的 NOT NULL 双列(W1-E):route 上现成的裸供应商坐标。 */
  providerSlug: string;
  providerModelId: string;
}

async function resolveModel(
  db: KernelDb,
  canonicalModelId: string,
  capability?: string,
  tool?: string,
  variant?: string | null
): Promise<
  ResolvedModel | Extract<AcceptJobResult, { outcome: 'model_unavailable' }>
> {
  const [model] = await db
    .select({
      status: schema.canonicalModel.status,
      mediaType: schema.canonicalModel.mediaType,
      capabilities: schema.canonicalModel.capabilities,
    })
    .from(schema.canonicalModel)
    .where(eq(schema.canonicalModel.id, canonicalModelId));
  if (!model)
    return { outcome: 'model_unavailable', reason: 'MODEL_NOT_FOUND' };
  if (model.status !== 'live') {
    return { outcome: 'model_unavailable', reason: 'MODEL_NOT_LIVE' };
  }
  /*
   * S9 capability 校验(契约注释既有承诺,此前只存不校)。真实事故形态:
   * qwen-image-edit-2511 registry 只声明 {"i2i":true},却能以 image.t2i
   * 受理并一路放行到 fal 的 image_urls 必填端点 → 执行期必败,用户已被
   * 扣费再退款。守门规则:capability 尾段(t2i/i2i/t2v/…)必须在模型
   * capabilities JSON 里为 true。声明缺失(NULL/坏 JSON)按放行处理——
   * 老 registry 行没有回填义务,本闸只拦「明确声明了不支持」的组合。
   */
  if (capability && model.capabilities) {
    const wanted = capability.split('.').pop() ?? capability;
    try {
      const flags = JSON.parse(model.capabilities) as Record<string, unknown>;
      if (wanted in flags && flags[wanted] !== true) {
        return {
          outcome: 'model_unavailable',
          reason: 'CAPABILITY_UNSUPPORTED',
        };
      }
      if (!(wanted in flags)) {
        /*
         * 音频五段(music/sfx/clone/sts)随迁移 0033 加入。作用是**声明缺失
         * 即拒单**:登记新模型时漏写 capabilities 的那一行,会在受理期被拦下,
         * 而不是一路放行到端点必失败(用户已扣费)。tts 早于音频 lane 就在这里
         * 挂着了,这次把同族另外四段补齐。
         */
        const knownLanes = [
          't2i',
          'i2i',
          't2v',
          'i2v',
          'ref2v',
          'tts',
          'music',
          'sfx',
          'clone',
          'sts',
        ];
        if (knownLanes.includes(wanted)) {
          return {
            outcome: 'model_unavailable',
            reason: 'CAPABILITY_UNSUPPORTED',
          };
        }
      }
    } catch {
      // 坏 JSON 视同未声明:不因脏数据拒单。
    }
  }

  /*
   * 现行价(0074 起分档)。
   *
   * 供应商(至少 fal)按分辨率分档收费,而我们此前一个模型一个每秒价 —— 高档
   * 会把毛利吃穿而**没有任何一层会喊**(结算只看 credits × 计费单位数,
   * 是 −19.5% 毛利。所以 model_price 长出了 `variant` 列。
   *
   * 选行规则(拉全部现行行在应用层分组 —— 候选行极少,一个模型至多每档一行 ×
   * 少数几个历史版本,与 capability 路由同一姿态):
   *   1. 每个 variant(含 NULL 这一组)各取 `effective_at` 最新的一行 ——
   *      价表是**只增不改**的历史表,同档多版本是常态;
   *   2. 请求带 resolution 且命中某档(不分大小写:端点枚举里 '2K'/'768P'
   *   3. **没命中、或请求没带 resolution → 该模型若有任何分档行,取其中
   *      credits 最高的一行**;一行分档价都没有,才回落到 NULL 那行。
   *
   * 第 3 条是 fail-closed,与 `billableSeconds`「缺失/非法取上限」同一条哲学:
   * 绕过表单直打 /rpc 的请求宁可多收,不可少收 —— 反过来会让人用一个空
   * resolution 换到最低档的价、拿到端点默认档的货。
   **/
  const priceRows = await db
    .select({
      id: schema.modelPrice.id,
      credits: schema.modelPrice.credits,
      unit: schema.modelPrice.unit,
      variant: schema.modelPrice.variant,
      effectiveAt: schema.modelPrice.effectiveAt,
    })
    .from(schema.modelPrice)
    .where(
      and(
        eq(schema.modelPrice.canonicalModelId, canonicalModelId),
        lte(schema.modelPrice.effectiveAt, new Date())
      )
    )
    .orderBy(desc(schema.modelPrice.effectiveAt));

  /*
   * 选行规则本身住在 `shared/models/price-variant.ts` —— **实扣与价签共用同一只
   * 函数**。两边各写一份的下场是「面上写 A、扣的是 B」,而且不会有任何一层报错。
   */
  const price = pickVariantPrice(priceRows, variant);

  if (!price)
    return { outcome: 'model_unavailable', reason: 'NO_ACTIVE_PRICE' };

  /*
   * 能力路由(0019):constraints 列 = 该路由服务的能力尾段 JSON 数组,
   * NULL = 不限。同一模型的 t2i/i2i 在 fal 是两个端点(nano-banana-2 与
   * nano-banana-2/edit),按请求 capability 选行 —— 此前 i2i 请求会错配到
   * t2i 端点(其 schema 无任何图片字段),参考图被供应商静默丢弃却判
   * SUCCEEDED。候选行极少(≤4/模型),拉全量在应用层过滤,坏 JSON 视同
   * 不限(与 S9 同哲学:不因脏数据拒单)。无匹配 = 该能力无供给,拒单。
   *
   * 多行匹配按 priority 取首(resolveCapabilityRoute):主路由旁常挂一条
   * 更低优先级的休眠逃生行(视频三模型 fal 50 + openrouter 100 至今双启用),
   * 且代码与迁移分两条部署链——「恰好一行才放行」会在 0022 落库前把双路由
   * 模型整批拒死。AMBIGUOUS 只留给同 priority 并列的真配置错误。
   */
  /*
   * Tool 级供应商覆盖(ADR 0006 §2.1):tool_provider_override 有行 → 只在该
   * provider_slug 的启用路由里做能力+优先级解析。钉的是 provider 而非
   * provider_model_id —— 同供应商内的 t2i/i2i 端点拆分仍按 capability 选路。
   * 覆盖供应商无可执行路由 → NO_ENABLED_ROUTE 拒单:这是显性配置错误,
   * 绝不静默回落到模型默认路由(那会吞掉管理员的切换意图,且用户看到
   * 生成走的是「没被选的供应商」比直接失败更糟)。
   */
  const overrideRow = tool
    ? await db
        .select({ providerSlug: schema.toolProviderOverride.providerSlug })
        .from(schema.toolProviderOverride)
        .where(
          and(
            eq(schema.toolProviderOverride.toolSlug, tool),
            eq(schema.toolProviderOverride.canonicalModelId, canonicalModelId)
          )
        )
        .limit(1)
    : [];
  const overrideProviderSlug = overrideRow[0]?.providerSlug;

  const routes = await db
    .select({
      id: schema.modelProviderRoute.id,
      providerSlug: schema.modelProviderRoute.providerSlug,
      providerModelId: schema.modelProviderRoute.providerModelId,
      constraints: schema.modelProviderRoute.constraints,
      priority: schema.modelProviderRoute.priority,
    })
    .from(schema.modelProviderRoute)
    .where(
      and(
        eq(schema.modelProviderRoute.canonicalModelId, canonicalModelId),
        eq(schema.modelProviderRoute.enabled, true),
        inArray(
          schema.modelProviderRoute.providerSlug,
          EXECUTION_PROVIDER_SLUGS
        ),
        ...(overrideProviderSlug
          ? [eq(schema.modelProviderRoute.providerSlug, overrideProviderSlug)]
          : [])
      )
    )
    .orderBy(schema.modelProviderRoute.priority);
  const resolvedRoute = resolveCapabilityRoute(routes, capability);
  if (resolvedRoute.outcome === 'none') {
    return { outcome: 'model_unavailable', reason: 'NO_ENABLED_ROUTE' };
  }
  if (resolvedRoute.outcome === 'ambiguous') {
    return {
      outcome: 'model_unavailable',
      reason: 'AMBIGUOUS_ENABLED_ROUTES',
    };
  }
  const route = resolvedRoute.route;

  return {
    mediaType: model.mediaType,
    priceVersion: price.id,
    credits: price.credits,
    unit: price.unit,
    priceVariant: price.variant ?? null,
    routeId: route.id,
    providerSlug: route.providerSlug,
    providerModelId: route.providerModelId,
  };
}

/**
 * 报价 = 受理价(ADR 0010 §5,设计文档 §7 与风险 5):LangGraph 规划层的扣费
 * 确认门先把「确认后会立刻执行」的报价冻结成 director_spend_quote 业务行,
 * 用户确认后才真正受理。报价必须走与 acceptJob **同一只 resolveModel + 同一
 * 条计费公式**,差别只在纯读不写 —— 不建 job、不建 reservation、不读受理
 * kill switch(报价不是受理)、不跑影子计价旁路。
 *
 * 快照由调用方落库冻结;若确认时价表已漂移,由门接线层在受理前重算比对并报错
 * (设计文档风险 5),本函数不缓存、不兜底改价。
 */
export type AcceptanceQuote =
  | {
      outcome: 'quoted';
      /** model_price 现行有效行的单价(积分/单位)。 */
      unitCredits: number;
      /** 计费单位数:unit='second' 是秒数,其余是张数(与受理同口径夹取)。 */
      units: number;
      /** 受理将扣的总积分 = unitCredits × units。 */
      chargedCredits: number;
      unit: string;
      priceVersion: string;
      mediaType: string;
    }
  | Extract<AcceptJobResult, { outcome: 'model_unavailable' }>;

export async function quoteAcceptanceCharge(
  db: KernelDb,
  params: {
    canonicalModelId: string;
    capability?: string;
    tool?: string;
    input?: unknown;
  }
): Promise<AcceptanceQuote> {
  const resolved = await resolveModel(
    db,
    params.canonicalModelId,
    params.capability,
    params.tool,
    billingVariant(params.input)
  );
  if ('outcome' in resolved) return resolved;
  // 档位钉死与计费夹取同 acceptJob 的口径与顺序,报哪一档的价 = 收哪一档的钱。
  const input = pinTierParams(params.canonicalModelId, params.input);
  const units =
    resolved.unit === 'second'
      ? billableSeconds(input, params.capability)
      : billableImageCount(input);
  return {
    outcome: 'quoted',
    unitCredits: resolved.credits,
    units,
    chargedCredits: resolved.credits * units,
    unit: resolved.unit,
    priceVersion: resolved.priceVersion,
    mediaType: resolved.mediaType,
  };
}

/**
 * 受理路径上的观测钩子(Task 11)。**只出不进**:钩子拿到的是一条已经算好的
 * 观测,它没有任何返回值能回流进受理 —— 影子计价读不到、也改不了价目版本、
 * 预留额、账本行、路由与结果。钩子缺席(两参调用)时整段影子逻辑等于不存在。
 */
export interface AcceptJobHooks {
  observePricingShadow?: (
    observation: ShadowPricingObservation
  ) => void | Promise<void>;
}
/** Trusted admission context; never populated from request input or toolParams. */
export interface ProductionAdmissionContext {
  productionStepId: string;
}

export async function acceptJob(
  db: KernelDb,
  params: AcceptJobParams,
  hooks: AcceptJobHooks = {},
  productionContext?: ProductionAdmissionContext
): Promise<AcceptJobResult> {
  // Kill switch first (S11): 'off' refuses before ANY read/write beyond this
  // one flag lookup — the intake brake an operator flips during incidents.
  if ((await getFlag(db, 'kernel.accept_new_jobs')) === 'off') {
    return { outcome: 'accepts_disabled' };
  }

  const resolved = await resolveModel(
    db,
    params.canonicalModelId,
    params.capability,
    params.tool,
    billingVariant(params.input)
  );
  if ('outcome' in resolved) return resolved;

  /*
   * 档位钉死(LQW-126):共用供应商端点、靠参数分档的 canonical,档位参数
   * 在这里按 canonical 改写(见 tier-pins.ts)。从这一行起,计费秒数、影子
   * 计价、requestHash、落库 input 一律用钉过的这一份 —— 付哪一档的钱就出
   * 哪一档的片。表外 canonical 原样返回。
   */
  const input = pinTierParams(params.canonicalModelId, params.input);

  /*
   * 计费 = 单价 × 计费单位数。unit='job':单价 × 请求张数(图像域,UI 一直
   * 按「单价 × 张数」展示);unit='second'(迁移 0049,视频时长档模型):
   * 单价是每秒积分,× resolve() 收口后的 duration —— UI 价签同一公式,
   * 账实一致。失败退款走 reservation 全额释放,天然覆盖两种乘数。
   */
  const chargedCredits =
    resolved.unit === 'second'
      ? resolved.credits * billableSeconds(input, params.capability)
      : resolved.credits * billableImageCount(input);

  /*
   * 影子计价(Task 11,默认关):在 v1 计价**旁边**把定义层的 v2 报价算一遍,
   * 交给调用方观测。这一段刻意放在事务之外、且不向 resolved/chargedCredits/
   * params 写入任何东西 —— 它对下面那笔资金事务是纯增量的旁路。
   *
   * 没传观察者的调用点(validation.ts 的批量受理循环等几十处两参调用)连 flag
   * 都不读:它们无论如何观测不到任何东西,不该为影子多付一次库往返。
   */
  if (hooks.observePricingShadow) {
    try {
      if ((await getFlag(db, 'kernel.pricing_shadow_v2', 'off')) === 'on') {
        const observation = await buildShadowPricingObservation({
          canonicalModelId: params.canonicalModelId,
          tool: params.tool,
          capability: params.capability,
          // 观测的去重键:影子在事务之前求值,重放(最终 duplicate,零扣费)
          // 也会产出观测,聚合时靠这个键把重复的那些剔掉。
          idempotencyKey: params.idempotencyKey,
          normalizedInput: input,
          v1PriceVersion: resolved.priceVersion,
          v1Credits: chargedCredits,
        });
        await hooks.observePricingShadow(observation);
      }
    } catch {
      // Shadow flag lookup, evaluation, and observation can never block
      // acceptance —— 影子那一侧的任何失败(库抖动、产物损坏、观察者自己抛)
      // 都必须在这里被吞掉:多收/少收 0 分的观测,不值得让一单正常受理失败。
    }
  }

  // 记账主体(团队工作区第二期):job / reservation / 幂等回查三处同一个值。
  const ownerType = params.ownerType ?? 'user';
  const jobId = getUuid();
  const stepId = getUuid();
  const attemptId = getUuid();
  const reservationId = getUuid();
  const hash = await requestHash(input);
  const inputJson = JSON.stringify(input);
  const deadlineAt = new Date(
    Date.now() + (params.deadlineMs ?? DEFAULT_DEADLINE_MS)
  );

  try {
    // D1 guarded batch -> PG interactive transaction (ADR 0003 §2.2 idiom
    // map). Same statements, same order, one atomic unit: any failure —
    // including the money trigger's RAISE — rolls back every row.
    await db.transaction(async (tx) => {
      // Serialize with production start. Clients cannot bypass the runtime by
      // forging toolParams: only a trusted in-process hook can admit its step.
      const toolParams = (
        input as { toolParams?: Record<string, unknown> } | null
      )?.toolParams;
      let storyId = toolParams?.directorStoryId;
      if (typeof toolParams?.directorShotId === 'string') {
        const [shot] = await tx
          .select({ storyId: schema.directorShot.storyId })
          .from(schema.directorShot)
          .where(
            and(
              eq(schema.directorShot.id, toolParams.directorShotId),
              eq(schema.directorShot.userId, params.createdByUserId)
            )
          );
        if (!shot || (typeof storyId === 'string' && storyId !== shot.storyId))
          throw new Error('DIRECTOR_PRODUCTION_ACTIVE');
        storyId = shot.storyId;
      }
      if (typeof storyId === 'string') {
        await tx
          .select({ id: schema.directorStory.id })
          .from(schema.directorStory)
          .where(
            and(
              eq(schema.directorStory.id, storyId),
              eq(schema.directorStory.userId, params.createdByUserId)
            )
          )
          .for('update');
        const [production] = await tx
          .select({ id: schema.directorProductionRun.id })
          .from(schema.directorProductionRun)
          .where(
            and(
              eq(schema.directorProductionRun.storyId, storyId),
              inArray(schema.directorProductionRun.status, [
                'running',
                'waiting_review',
                'paused',
              ])
            )
          );
        if (production) {
          const [step] = productionContext?.productionStepId
            ? await tx
                .select({ id: schema.directorProductionStep.id })
                .from(schema.directorProductionStep)
                .where(
                  and(
                    eq(
                      schema.directorProductionStep.id,
                      productionContext.productionStepId
                    ),
                    eq(schema.directorProductionStep.runId, production.id),
                    eq(schema.directorProductionStep.status, 'ready')
                  )
                )
            : [];
          if (!step) throw new Error('DIRECTOR_PRODUCTION_ACTIVE');
        }
      }
      await tx.insert(schema.job).values({
        id: jobId,
        ownerType,
        ownerId: params.ownerId,
        createdByUserId: params.createdByUserId,
        idempotencyKey: params.idempotencyKey,
        requestHash: hash,
        capability: params.capability,
        mediaType: resolved.mediaType,
        canonicalModelId: params.canonicalModelId,
        providerRoute: resolved.routeId,
        priceVersion: resolved.priceVersion,
        creditsCharged: chargedCredits,
        reservationId,
        input: inputJson,
        state: 'ACCEPTED',
        deadlineAt,
      });
      await tx.insert(schema.jobStep).values({
        id: stepId,
        jobId,
        stepNo: 1,
        stage: 'main',
        state: 'ACCEPTED',
        reservationId,
      });
      // ADR 0005 §3.2/E-01/E-02:attempt 行即派发账本,与受理同事务落地。
      // dispatch_state 必须显式 'PENDING'(DDL 默认 'DISPATCHED' 专门让
      // dispatch-unaware 写入方对补偿扫描隐身);task_name 是初代确定性名;
      // next_dispatch_at = +60s:内联入队正常时轮不到补偿,进程在提交与
      // 入队之间死掉时扫描 60 秒后接手。state 列(供应商执行生命周期)与
      // 派发正交,起点沿用 'DISPATCHING' 档位(执行未开始推进)。
      await tx.insert(schema.jobAttempt).values({
        id: attemptId,
        jobId,
        stepId,
        attemptNo: 1,
        providerSlug: resolved.providerSlug,
        providerRoute: resolved.providerModelId,
        state: 'DISPATCHING',
        dispatchState: 'PENDING',
        dispatchGeneration: 0,
        taskName: dispatchTaskId(attemptId, 0),
        nextDispatchAt: new Date(Date.now() + 60_000),
      });
      // trg_credit_reservation_funds RAISEs INSUFFICIENT_CREDITS here when
      // active unexpired grants minus open holds cannot cover the charge.
      await tx.insert(schema.creditReservation).values({
        id: reservationId,
        ownerType,
        ownerId: params.ownerId,
        jobId,
        stepId,
        credits: chargedCredits,
        state: 'HELD',
        expiresAt: new Date(deadlineAt.getTime() + 60 * 60_000),
      });
      await tx.insert(schema.creditReservationEntry).values({
        id: getUuid(),
        reservationId,
        entryType: 'reserve',
        credits: chargedCredits,
      });
    });
  } catch (error) {
    const chain = errorChain(error);
    if (/DIRECTOR_PRODUCTION_ACTIVE/.test(chain))
      return { outcome: 'conflict' };
    if (/INSUFFICIENT_CREDITS/.test(chain)) {
      return { outcome: 'insufficient_credits' };
    }
    // Duplicate Idempotency-Key: return the existing job (§9.1.3) — or 409
    // when the same key carries a different request hash.
    const existing = await db
      .select()
      .from(schema.job)
      .where(
        and(
          eq(schema.job.ownerType, ownerType),
          eq(schema.job.ownerId, params.ownerId),
          eq(schema.job.idempotencyKey, params.idempotencyKey)
        )
      )
      .limit(1);
    if (existing.length === 1) {
      return existing[0].requestHash === hash
        ? { outcome: 'duplicate', job: existing[0] }
        : { outcome: 'conflict' };
    }
    throw error;
  }

  const [row] = await db
    .select()
    .from(schema.job)
    .where(eq(schema.job.id, jobId))
    .limit(1);
  // Post-commit, fire-and-forget (commit-listener.ts): the hold just moved
  // the creator's available balance. The production runtime passes its own
  // tx here, so this fires before that outer commit; its pump publishes a
  // `production` signal after committing, which the client also treats as
  // "re-read credits".
  notifyKernelCommit({
    type: 'job.accepted',
    jobId,
    userId: row.createdByUserId,
  });
  return {
    outcome: 'accepted',
    job: row,
    attempt: { id: attemptId, attemptNo: 1, dispatchGeneration: 0 },
  };
}

function errorChain(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(' | ');
}
