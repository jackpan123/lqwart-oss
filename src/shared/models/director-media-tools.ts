import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';

import { getDirectorProductionSettingsForStory } from './director-agent';
import { hasActiveDirectorProduction } from './director-production-run';
/**
 * Director agent 的「手」—— 服务端生成提交、产物落地、读盘(GAP-1 P1)。
 *
 * P2 的 agent 工具(generate_image / generate_video / generate_voiceover /
 * generate_music / get_project_state)只准从这里调,不许自己拼 SQL、不许
 * 自己 fetch 我们的 HTTP。
 *
 * ## 三条不可让步的纪律
 *
 * 1. **绝不 loopback fetch 自己的 BFF。** wrangler 开着
 *    `global_fetch_strictly_public`,按 URL 自调会出公网再进来一次,既没有
 *    会话 cookie 也白烧一次 invocation。所有链路都是进程内直调
 *    server-only 函数(resolveCreationForm → submitJob),与
 *    `/api/forms/creations/[formId]` 那条总线同源同序。
 * 2. **绝不 throw。** 调用方是 agent 工具的 `execute`;它抛出去整个回合会
 *    走 catch 路径 —— 而回合计费只在成功路径上,于是失败=白送一轮 LLM。
 *    所有失败一律返回结构化的 `DirectorSubmitOutcome`,让模型自己决定重试
 *    还是换条路。
 * 3. **按秒计价的模型必须带 duration。** 内核 `billableSeconds`
 *    (src/platform/kernel/accept.ts)在 `unit='second'` 且 input 缺
 *    duration 时**按 30 秒 fail-closed 计费** —— 一支 5 秒片按 30 秒收钱。
 *    这里在下单之前拦死:价目 unit 为 second 而 durationSec 缺失 → 直接
 *    `invalid_input`,一分钱都不花。
 * 4. **幂等键按内容派生,不摇 UUID。** 上游 10s 超时后作业与 HELD 预留其实
 *    已经落地,而工具把超时报成可重试错误 —— 现摇 UUID 的重试必然受理成
 *    第二单(见 `idempotencyKeyFor`)。
 * 5. **下单必须给本回合留出 token 钱。** 回合扣费夹到可用额(余额 − HELD),
 *    而下单的与收费的是同一个回合;不留就是「自己把自己的账单冻死」的白送
 *    回合(见 `reserveCredits`)。
 * 6. **参考图只能放进表单自己声明的键。** 键名逐表单不同,而所有表单都是
 *    `z.looseObject` —— 未知键**不会**被 safeParse 拦下,会一路透传到供应
 *    端点,那里是 422 终态而钱已经扣了。所以键从 `form.inputSchema` 的
 *    **形状**里推(`referenceImageSlotOf`),推不出来就不放并如实回报。
 *
 * ## 两条数据完整性硬约束
 *
 * - `shotId` 与 `track` **互斥**。reconcile 判产物类型靠
 *   `contentType.startsWith('image/') ? 'image' : 'video'`,音频挂上
 *   `directorShotId` 会被落成一个「视频版本」,板上多出一条播不了的镜头版本
 *   —— 静默的数据腐坏。落版口(landShotVersionFromJob)再兜一道:
 *   `audio/*` 一律拒绝落版。
 * - 落版幂等靠 `uq_director_shot_version_job`(0056,job_id 部分唯一索引):
 *   `onConflictDoNothing().returning()` 回 0 行 = 已落过,此时**不动**
 *   activeVersionId(用户可能已经手动切回了旧版本)。
 */
import 'server-only';

import { stableStringify } from '@/platform/kernel/ids';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  canonicalModel,
  directorProject,
  directorShot,
  directorShotVersion,
  directorStory,
  job,
  modelPrice,
} from '@/config/db/schema';
import { creationFormId, resolveCreationForm } from '@/config/tools';
import {
  DIRECTOR_TRACK_NAMES,
  DirectorClipCreateInput,
  directorTrackId,
  type DirectorResourceMetadata,
  type DirectorTrackName,
} from '@/shared/contracts/director';
import type { DirectorResultPlacement } from '@/shared/contracts/director-result-placement';
import type {
  DirectorScenePlan,
  DirectorStoryboardPlan,
} from '@/shared/contracts/director-scene-plan';
import type { DirectorSceneReviewSummary } from '@/shared/contracts/director-scene-review';
import { directorShotOfJobInput } from '@/shared/lib/director-shot-input';
import { getUuid, md5 } from '@/shared/lib/hash';
import { submitJob } from '@/shared/lib/platform-client';

import {
  fetchAudioToolModel,
  fetchAudioToolModels,
  type AudioToolModel,
} from './audio-catalog';
import { getCreditSummary } from './credit';
import { AGENT_TURN_MIN_CREDITS } from './director-agent-billing';
import { getDirectorBoard } from './director-board';
import { createDirectorClip, listDirectorClips } from './director-clip';
import { remainingDirectorProductionCredits } from './director-production-budget';
import { getDirectorStoryReviewState } from './director-scene-review';
import {
  prepareDirectorShotGeneration,
  ShotSpecError,
} from './director-shot-spec';
import type { TurnJobSnapshot } from './director-turn-jobs';
import {
  activateDirectorResult,
  prepareDirectorResultActivation,
  readDirectorResultPlacement,
} from './director-version-activation';
import { fetchImageModelCatalog } from './model-catalog';
import { fetchLipSyncCatalog, fetchVideoModelCatalog } from './video-catalog';

/* ------------------------------------------------------------------ */
/* 提交                                                                */
/* ------------------------------------------------------------------ */

export interface DirectorSubmitOutcome {
  ok: boolean;
  jobId?: string;
  /** 结构化失败原因,直接喂给模型;绝不 throw。 */
  error?:
    | 'budget_limit'
    | 'insufficient_credits'
    | 'unavailable'
    | 'invalid_input'
    | 'upstream'
    | 'not_found';
  message?: string;
  /**
   * 预估积分(`form.estimateCredits`)。P2 拿它做回合终点的 Credits Used
   * 逐条明细—— 权威扣费仍在内核,这里只是展示预估。
   */
  credits?: number;
  /** 模型显示名(registry display_name)。media 事件与积分明细的标签。 */
  modelName?: string;
  /**
   * 参考图(锚点图)这一次到底放进去没有。**恒有值**(哪怕调用方没给参考
   * 图,那时 `applied:0` + `key:null`)—— 调用方要把它如实转述给模型:
   * 「锚点没带上」和「锚点带上了」对成片是两个结局,不能靠猜。
   */
  referenceImages?: DirectorReferenceReport;
  /**
   * 这一次受理是内核侧的 **duplicate**(同幂等键同请求哈希,零新预留、
   * 一分钱没花)而不是新单。记账口据此决定要不要记一条花费明细:
   * 幂等键跨回合的提交口(锚点)重发时,钱是上一回合花的,再记一条就是
   * 把一笔钱在两个回合的 Credits Used 浮层里各报一次。
   */
  duplicate?: boolean;
}

/** 参考图落位回执(见 `referenceImageSlotOf` 的头注)。 */
export interface DirectorReferenceReport {
  /** 真正写进去的表单键;没放成是 null。 */
  key: string | null;
  /** 实际带上的张数。 */
  applied: number;
  /** 因为容量/单值键而被丢掉的张数。 */
  dropped: number;
  /** 没放成(或只放了一部分)的原因,英文,直接给模型看。 */
  note?: string;
}

/**
 * 参考图(锚点图)候选键,**按优先级**。
 *
 * 入表的判据不是「表单声明了这个键」,而是「这个键真能一路走到供应端点」:
 * - `imageUrls` —— `image-forms.ts:53`(create 面,可选)与 `:85`(edit 面,
 *   `.min(1)`)。create-image 正是靠它非空切到 image.i2i,也就是「拿定妆表
 *   当参考重画这一镜的起始帧」;executor 的 `parseImageInput` 读的就是它
 *   (`image_urls ?? imageUrls`),i2v 表单也把它的首图落成 `imageUrl`。
 * - `referenceImageUrls` —— `video-forms.ts:288` 头注记的 reference-video 面
 *   (方言翻成 `reference_image_urls`)。今天没有哪张表单把它声明在**顶层**
 *   (它活在 `toolParams` 里),留着是给将来真声明它的表单用。
 *
 * **`visualReferences` 故意不在表里。** `create-video`(t2v)确实声明了这个
 * 键,但 executor 的 `parseVideoInput` 从头到尾不读它 —— 视频派发体只带
 * duration/resolution/aspectRatio/generateAudio/seed/imageUrl/videoUrl/
 * audioUrl/toolParams。把锚点放进去是**静默空操作**:图到不了供应商,回执
 * 却会报 `applied:N`,于是模型以为脸锁住了、成片继续换人 —— 正是这一批要
 * 修的那个 bug,还外加一句假话。宁可如实回「这张表单带不了参考图」,让模型
 * 退回「先用锚点出首帧,再从那一帧起拍」那条真能锁脸的路。
 *
 * 只认**解包后是 `array<string>`** 的字段;单值 `imageUrl` 不在这里
 * (那是首帧位,由调用方显式给,不是"参考图")。
 */
const REFERENCE_IMAGE_KEYS = ['imageUrls', 'referenceImageUrls'] as const;

/** 解包 optional/nullable/default 外壳,拿到里层 def。 */
function unwrapDef(
  field: unknown
): { type?: string; element?: unknown } | null {
  let def = (field as { _zod?: { def?: Record<string, unknown> } })?._zod?.def;
  for (let hop = 0; def && hop < 8; hop += 1) {
    if (def.type === 'array')
      return def as { type?: string; element?: unknown };
    const inner = (
      def as { innerType?: { _zod?: { def?: Record<string, unknown> } } }
    ).innerType;
    def = inner?._zod?.def;
  }
  return null;
}

/**
 * 从表单**自己声明的形状**里推参考图该放哪个键。
 *
 * 为什么必须推而不是硬编码:所有表单都是 `z.looseObject`,未知键**不会**被
 * `safeParse` 拦下,会一路透传到供应端点 —— 那里是 422 终态,而钱已经扣了
 * (`create-music` 塞 duration 就这么栽过)。推不出来就不放,并在回执里
 * 如实说明,让模型知道「这一镜没带上锚点」。
 */
export function referenceImageSlotOf(inputSchema: unknown): string | null {
  const shape = (inputSchema as { shape?: Record<string, unknown> })?.shape;
  if (!shape || typeof shape !== 'object') return null;
  for (const key of REFERENCE_IMAGE_KEYS) {
    const def = unwrapDef(shape[key]);
    if (!def) continue;
    const element = (def.element as { _zod?: { def?: { type?: string } } })
      ?._zod?.def?.type;
    if (element === 'string') return key;
  }
  return null;
}

/**
 * 同一 userId 相邻两次提交的最小间隔。
 *
 * BFF 那条总线有 1s 限流(`enforceMinIntervalRateLimit`,keyPrefix
 * `jobs-submit`),而我们是进程内直调 `submitJob`,**绕开了它**。一个自主
 * 回合可能连下十几单,不设闸就是无节流扇出打上游。这里在进程内把同一用户
 * 的提交串起来,行为与 BFF 那道闸一致。
 */
const SUBMIT_MIN_INTERVAL_MS =
  Number(process.env.JOBS_SUBMIT_MIN_INTERVAL_MS) || 1000;

/** 同 userId 的提交链(module 级 = 每 isolate 一份,与目录缓存同款)。 */
const submitChain = new Map<string, Promise<unknown>>();
const lastSubmitAt = new Map<string, number>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 串行闸:同一用户的相邻提交至少间隔 SUBMIT_MIN_INTERVAL_MS。 */
async function throttledSubmit<T>(
  userId: string,
  run: () => Promise<T>
): Promise<T> {
  const previous = submitChain.get(userId) ?? Promise.resolve();
  const task = previous
    // 前一单成功与否都不影响后一单排队(catch 吞的是排队用的影子链)。
    .catch(() => undefined)
    .then(async () => {
      const gap = Date.now() - (lastSubmitAt.get(userId) ?? 0);
      if (gap < SUBMIT_MIN_INTERVAL_MS) {
        await sleep(SUBMIT_MIN_INTERVAL_MS - gap);
      }
      lastSubmitAt.set(userId, Date.now());
      return run();
    });
  /* 排队链存的是**吞掉异常的影子**:后来者只需要「前一单跑完了」这个时点,
     不该被前一单的失败连坐。清理时比对的必须是同一个影子对象。 */
  const shadow = task.catch(() => undefined);
  submitChain.set(userId, shadow);
  try {
    return await task;
  } finally {
    /* 链尾就是自己时清干净,免得 Map 随用户数无限长。
       `lastSubmitAt` **不能**跟着删:删了下一单就算不出真实间隔,
       两单会贴着发出去,限流等于没有。一个用户一个数字,留着不亏。 */
    if (submitChain.get(userId) === shadow) submitChain.delete(userId);
  }
}

/* --- registry 事实(显示名 + 现行价目单位),60s 缓存 ------------------ */

interface ModelFacts {
  displayName: string;
  /** canonical_model.media_type —— image | video | audio | world。 */
  mediaType: string;
  /** model_price.unit —— 'second' 的模型必须带 duration,否则内核按 30s 收。 */
  priceUnit: string | null;
}

const MODEL_FACTS_TTL_MS = 60_000;
let modelFactsCache: { value: Map<string, ModelFacts>; at: number } | null =
  null;

/**
 * 取「模型 → 显示名 + 现行价目单位」。
 *
 * 为什么不复用四个 fetch*Catalog:那些投影按域分家(图片/视频/音频各一
 * 套),而这里只要两个标量,且需要**跨域**按 canonicalModelId 直查。
 * 这不是第二份定价逻辑 —— 一分钱都不算,只回答「这条模型是不是按秒计价」。
 */
async function loadModelFacts(): Promise<Map<string, ModelFacts>> {
  const now = Date.now();
  if (modelFactsCache && now - modelFactsCache.at < MODEL_FACTS_TTL_MS) {
    return modelFactsCache.value;
  }
  const [models, prices] = await Promise.all([
    db()
      .select({
        id: canonicalModel.id,
        displayName: canonicalModel.displayName,
        mediaType: canonicalModel.mediaType,
      })
      .from(canonicalModel) as Promise<
      { id: string; displayName: string; mediaType: string }[]
    >,
    db()
      .select({
        canonicalModelId: modelPrice.canonicalModelId,
        unit: modelPrice.unit,
        effectiveAt: modelPrice.effectiveAt,
      })
      .from(modelPrice) as Promise<
      { canonicalModelId: string; unit: string; effectiveAt: Date }[]
    >,
  ]);

  /* 现行价 = effective_at <= now 里最新的一条(与四个目录投影同口径:
     未来生效的价目不算数 —— 写到未来会让模型静默下架,0033 的旧伤)。 */
  const unitByModel = new Map<string, { unit: string; at: number }>();
  for (const price of prices) {
    const at = price.effectiveAt.getTime();
    if (at > now) continue;
    const prev = unitByModel.get(price.canonicalModelId);
    if (!prev || at > prev.at) {
      unitByModel.set(price.canonicalModelId, { unit: price.unit, at });
    }
  }

  const facts = new Map<string, ModelFacts>();
  for (const model of models) {
    facts.set(model.id, {
      displayName: model.displayName,
      mediaType: model.mediaType,
      priceUnit: unitByModel.get(model.id)?.unit ?? null,
    });
  }
  modelFactsCache = { value: facts, at: now };
  return facts;
}

function issueMessage(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): string {
  const issue = error.issues[0];
  if (!issue) return 'invalid input';
  const path = issue.path.join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}

/**
 * 幂等键。**不是**一次性 UUID —— 这里是资金面的要害。
 *
 * 内核唯一的「不重复付款」防线就是幂等键(accept.ts:同键同 requestHash 回
 * `duplicate`,零新预留)。BFF 那条总线靠客户端带 `Idempotency-Key` 头拿到
 * 这个保护;我们进程内直调,键得自己派生。
 *
 * 失败形态很实在:`submitJob` 的上游超时是 10s,而 platform-api 是
 * `min=0` 的 Cloud Run —— 冷启动就可能让响应超时,**而内核那边作业与
 * HELD 预留已经提交**。工具把超时报成可重试错误(设计如此),模型再发
 * 一次同样的调用;每次现摇一个 UUID 就必然受理成第二单 —— 一支 30 秒的
 * 片子按 700 分/秒算就是白扣两万多分,还在同一个镜头上落两个版本。
 *
 * 作用域取**本回合**(seed = 回合的 messageId)而不是全局:同一回合内的
 * 重试收敛成 duplicate;下一回合/下一次真想重拍时 seed 变了,照常出新单。
 * shotId/track 显式进键 —— 它们未必出现在 route.input 里,不进键的话
 * 「同一个提示词分别落到两个镜头」会被误判成重复。
 */
function idempotencyKeyFor(
  seed: string,
  material: Record<string, unknown>
): string {
  return `dir_${md5(stableStringify({ seed, ...material }))}`;
}

/**
 * 本 isolate 内已经发出去过的幂等键(有界,先进先出)。
 *
 * 只服务一件事:同一个键的**重发**在内核侧是 duplicate —— 不建新作业、
 * 不建新预留、一分钱不花,所以它不该被下面那道「给回合留出 token 钱」的
 * 余额闸拦住。不这么写就会栽在两条修复互相打架上:超时重试恰恰发生在
 * 「上一单已经把余额冻住」之后,余额闸一拦,唯一一次能把 jobId 取回来的
 * 机会就没了 —— 钱照扣,agent 却以为这条片子没拍成。
 *
 * 纯优化,不承担正确性:isolate 回收后退化成「照常过闸」。
 */
const SEEN_KEYS_MAX = 200;
const seenIdempotencyKeys = new Set<string>();

function isKeyResubmit(key: string): boolean {
  if (seenIdempotencyKeys.has(key)) return true;
  seenIdempotencyKeys.add(key);
  if (seenIdempotencyKeys.size > SEEN_KEYS_MAX) {
    const oldest = seenIdempotencyKeys.values().next().value;
    if (oldest !== undefined) seenIdempotencyKeys.delete(oldest);
  }
  return false;
}

/** 已下单的镜头必须真属于本 story(模型给的 shotId 不可信)。 */
async function liveShotStoryId(
  userId: string,
  shotId: string
): Promise<string | null> {
  const rows = (await db()
    .select({ storyId: directorShot.storyId })
    .from(directorShot)
    .where(
      and(
        eq(directorShot.id, shotId),
        eq(directorShot.userId, userId),
        isNull(directorShot.deletedAt)
      )
    )
    .limit(1)) as { storyId: string }[];
  return rows[0]?.storyId ?? null;
}

/**
 * 通用提交:resolveCreationForm → safeParse → resolve → submitJob。
 *
 * 与 `POST /api/forms/creations/{formId}` 逐步同序,只是把 HTTP 那一层
 * (session 门、Idempotency-Key 头、限流中间件)换成进程内等价物。
 */
export async function submitDirectorGeneration(params: {
  userId: string;
  storyId: string;
  shotId?: string;
  /** 落轨用;与 shotId 互斥 —— 音频落成假视频版本是已知数据腐坏陷阱。 */
  track?: 'bgm' | 'vo';
  tool: string;
  modelSlug: string;
  input: Record<string, unknown>;
  /** 按秒计价模型必填,缺失直接返回 invalid_input,不下单。 */
  durationSec?: number;
  /**
   * 幂等作用域(传本回合的 messageId)。给了就用「作用域 + 请求内容」派生
   * 幂等键 —— 详见 `idempotencyKeyFor` 的注释;不给就退回一次性 UUID。
   */
  /**
   * 锚点图 URL(角色定妆表 / 场地板)。放进表单**自己声明的**参考图键;
   * 表单无法把参考送达模型时拒绝提交,避免为丢失场景约束的结果扣费。
   */
  referenceImageUrls?: string[];
  idempotencySeed?: string;
  /**
   * 下单后必须留给「本回合自己」的可用额,默认 = 回合准入门槛。
   *
   * 为什么需要它:`chargeDirectorAgentTurn` 把 token 扣费夹到**可用额**
   * (余额 − HELD)。而现在下单的和收费的是同一个回合 —— 回合先把余额
   * 冻成 HELD,回合结束时可用额是 0,token 那一笔就被夹成 0:
   * 一个跑满 12 步的自主回合白送(资金审查实锤)。这里在下单前留出这笔
   * 钱,把「白送的回合」变成「买不起就明说」。
   */
  reserveCredits?: number;
  /** Internal frozen episode preparation identity. */
  preparationId?: string;
}): Promise<DirectorSubmitOutcome> {
  const { userId, storyId, shotId, track, tool, modelSlug } = params;
  const reserveCredits = params.reserveCredits ?? AGENT_TURN_MIN_CREDITS;
  try {
    const { getEpisodePreparation } = await import(
      './director-episode-preparation'
    );
    const preparation = await getEpisodePreparation(userId, storyId);
    if (
      preparation &&
      ['preparing', 'failed'].includes(preparation.state) &&
      preparation.id !== params.preparationId
    )
      return {
        ok: false,
        error: 'invalid_input',
        message:
          'This episode is preparing its saved production plan. Wait for that preparation before generating separately.',
      };
    if (await hasActiveDirectorProduction(userId, storyId))
      return {
        ok: false,
        error: 'invalid_input',
        message:
          'This story is being produced by the production run. Review or cancel it before generating separately.',
      };
    if (shotId && track) {
      return {
        ok: false,
        error: 'invalid_input',
        message:
          'shotId and track are mutually exclusive — a shot version is picture, a track clip is audio',
      };
    }
    if (shotId) {
      const owner = await liveShotStoryId(userId, shotId);
      if (owner !== storyId) {
        return {
          ok: false,
          error: 'not_found',
          message: `unknown shot ${shotId}`,
        };
      }
    }

    const facts = await loadModelFacts();
    const fact = facts.get(modelSlug);
    const perSecond = fact?.priceUnit === 'second';
    /*
     * duration 键往不往 input 里塞,按**媒体类型 + 计价单位**决定,不按
     * capability 硬编码:
     * - 视频域一律塞 —— 时长是画面的一部分,按次计价的视频模型
     *   (veo-3.1-lite / grok-extend-video …)不塞就会被表单的
     *   cappedParams 回落到首个默认档,用户要 10 秒拿到 5 秒;
     * - 音频/图片域一律不塞 —— 表单是 looseObject,未知键会一路透传到
     *   供应端点,而端点对未知字段是 422 终态失败,那一单钱已经扣了
     *   (create-music 不收 duration,栽过一次)。音频面自己的时长键
     *   (sfx / music_long)由调用方按表单字段放进 input,不走这里。
     */
    const takesDuration = perSecond || fact?.mediaType === 'video';
    const durationSec =
      typeof params.durationSec === 'number' &&
      Number.isFinite(params.durationSec) &&
      params.durationSec >= 1
        ? Math.round(params.durationSec)
        : null;
    if (perSecond && durationSec === null) {
      return {
        ok: false,
        error: 'invalid_input',
        message: `${modelSlug} is billed per second — durationSec is required`,
      };
    }

    const formId = creationFormId(tool, modelSlug);
    const form = await resolveCreationForm(formId);
    if (!form) {
      return {
        ok: false,
        error: 'unavailable',
        message: `${formId} not registered`,
      };
    }

    /*
     * 参考图(锚点图)落位。键从表单形状推(见 `referenceImageSlotOf`);
     * 推不出来就**不放**,并把原因如实带回 —— 调用方要转述给模型,
     * 「锚点没带上」和「带上了」对成片是两个结局,不能靠猜。
     */
    const wantedRefs = (params.referenceImageUrls ?? []).filter(
      (url) => typeof url === 'string' && /^https?:\/\//.test(url)
    );
    const refSlot =
      wantedRefs.length > 0 ? referenceImageSlotOf(form.inputSchema) : null;
    if (wantedRefs.length && !refSlot) {
      return {
        ok: false,
        error: 'invalid_input',
        message: `${formId} cannot pass the required references to the provider. Generate a starting frame with a reference-capable image model and animate it; no unanchored job was submitted.`,
      };
    }
    const referenceImages: DirectorReferenceReport = {
      key: refSlot,
      applied: wantedRefs.length,
      dropped: 0,
    };

    let merged: Record<string, unknown> = {
      ...params.input,
      tool,
      ...(refSlot
        ? {
            /* 与调用方自己放的同键值合并去重:锚点是"补上",不是"覆盖"。 */
            [refSlot]: [
              ...new Set([
                ...(Array.isArray(
                  (params.input as Record<string, unknown>)[refSlot]
                )
                  ? ((params.input as Record<string, unknown>)[
                      refSlot
                    ] as string[])
                  : []),
                ...wantedRefs,
              ]),
            ],
          }
        : {}),
      ...(takesDuration && durationSec !== null
        ? { duration: durationSec }
        : {}),
      toolParams: {
        /* 只在真是对象时展开:模型可能把 toolParams 写成一个字符串,
           `{...'ab'}` 会展开成 {0:'a',1:'b'} 一路送进 job.input。 */
        ...(params.input.toolParams &&
        typeof params.input.toolParams === 'object'
          ? (params.input.toolParams as Record<string, unknown>)
          : {}),
        directorStoryId: storyId,
        ...(shotId ? { directorShotId: shotId } : {}),
        ...(track ? { directorTrack: track } : {}),
      },
    };

    if (shotId) {
      const prepared = await prepareDirectorShotGeneration({
        userId,
        storyId,
        shotId,
        tool,
        input: merged,
        inputSchema: form.inputSchema,
        referenceImages: form.referenceImages,
      });
      merged = prepared.input;
      if (prepared.referenceManifest && tool === 'create-image') {
        referenceImages.key = form.referenceImages?.field ?? null;
        referenceImages.applied = prepared.referenceManifest.length;
      }
    }
    const parsed = form.inputSchema.safeParse(merged);
    if (!parsed.success) {
      return {
        ok: false,
        error: 'invalid_input',
        message: issueMessage(parsed.error),
      };
    }

    let route;
    try {
      route = form.resolve(parsed.data as Record<string, unknown>);
    } catch (err) {
      // AutoModelUnavailableError(Auto 候选池为空)与其余 resolve 异常
      // 对模型是同一件事:这条路现在走不通,换一个模型或换个做法。
      return {
        ok: false,
        error: 'unavailable',
        message: err instanceof Error ? err.message : 'model route unavailable',
      };
    }

    /*
     * 下单前最后一道资金闸:resolve 之后 input 里必须真有一个正数 duration。
     * cappedParams 正常情况下一定会写上,但表单是可插拔的 —— 哪天来一条
     * 按秒计价却没有时长档的模型,这里直接拒单,而不是让内核按 30s 收钱。
     */
    if (perSecond) {
      const routeInput = (route.input ?? {}) as Record<string, unknown>;
      const resolvedDuration = Number(routeInput.duration);
      if (!Number.isFinite(resolvedDuration) || resolvedDuration < 1) {
        return {
          ok: false,
          error: 'invalid_input',
          message: `${formId} dropped duration — refusing to submit a per-second job without it`,
        };
      }
    }

    let credits: number | undefined;
    try {
      credits = form.estimateCredits(parsed.data as Record<string, unknown>);
    } catch {
      // 价签只是展示预估,算不出不影响下单。
      credits = undefined;
    }
    const modelName = fact?.displayName ?? modelSlug;

    const idempotencyKey = params.idempotencySeed
      ? idempotencyKeyFor(params.idempotencySeed, {
          formId,
          shotId: shotId ?? null,
          track: track ?? null,
          input: route.input,
        })
      : getUuid();

    /*
     * 余额闸与提交同处串行段内:两条排队中的提交若各自在段外读余额,读到的
     * 都是「上一单 HELD 之前」的可用额,闸等于没设。
     */
    const policy = await getDirectorProductionSettingsForStory(userId, storyId);
    if (policy?.creditLimit != null && credits === undefined) {
      return {
        ok: false,
        error: 'invalid_input',
        message:
          'Cannot quote this action within the production limit; no generation was submitted.',
      };
    }
    const gated = await throttledSubmit(userId, async () => {
      /* 同键重发 = 内核侧的 duplicate,不产生新预留 —— 不过余额闸。 */
      const resubmit = params.idempotencySeed
        ? isKeyResubmit(idempotencyKey)
        : false;
      const summary = resubmit
        ? null
        : await getCreditSummary(userId).catch(() => null);
      const remaining = resubmit
        ? null
        : await remainingDirectorProductionCredits(userId, storyId, policy);
      if (remaining !== null && remaining - (credits ?? 0) < reserveCredits) {
        return {
          blocked: true as const,
          available: remaining,
          budgetLimited: true,
        };
      }
      if (
        summary &&
        summary.availableCredits - (credits ?? 0) < reserveCredits
      ) {
        return {
          blocked: true as const,
          available: summary.availableCredits,
          budgetLimited: false,
        };
      }
      return {
        blocked: false as const,
        upstream: await submitJob({
          ownerId: userId,
          createdByUserId: userId,
          idempotencyKey,
          capability: route.capability,
          canonicalModelId: route.canonicalModelId,
          input: route.input,
          // ADR 0006:tool 级供应商覆盖随受理透传(与 BFF 总线同一取值)。
          tool,
          ...(form.deadlineMs ? { deadlineMs: form.deadlineMs } : {}),
        }),
      };
    });
    if (gated.blocked) {
      if (gated.budgetLimited) {
        return {
          ok: false,
          error: 'budget_limit',
          credits,
          message: `This action needs ${credits ?? 0} credits plus ${reserveCredits} reserved for the director turn, but ${gated.available} remain in this episode's allowance. Existing results are saved; use an affordable compatible action or adjust production settings.`,
        };
      }
      return {
        ok: false,
        error: 'insufficient_credits',
        message:
          `not enough credits: ${gated.available} available, and this turn must keep ` +
          `${reserveCredits} back to pay for itself. Pause and recommend buying credits; ` +
          `preserve the chosen model, quality, duration and saved progress`,
        credits,
        modelName,
      };
    }
    const upstream = gated.upstream;

    /* 状态码映射照 accept-envelope.ts 的冻结表,只是终点是结构化对象。 */
    switch (upstream.status) {
      case 202:
      case 200: {
        const body = upstream.body as {
          jobId?: unknown;
          duplicate?: unknown;
        } | null;
        const jobId = typeof body?.jobId === 'string' ? body.jobId : null;
        if (!jobId) {
          return {
            ok: false,
            error: 'upstream',
            message: 'accepted without a jobId',
          };
        }
        /* 200 = 内核 duplicate(app.ts 的冻结映射:accepted 是 202),
           body.duplicate 是同一件事的显式标志,两者取或。 */
        const duplicate = upstream.status === 200 || body?.duplicate === true;
        return {
          ok: true,
          jobId,
          credits,
          modelName,
          referenceImages,
          ...(duplicate ? { duplicate: true } : {}),
        };
      }
      case 402:
        return {
          ok: false,
          error: 'insufficient_credits',
          message: 'not enough credits for this generation',
          credits,
          modelName,
        };
      case 422: {
        const body = upstream.body as { result?: { reason?: unknown } } | null;
        const reason = body?.result?.reason;
        return {
          ok: false,
          error: 'unavailable',
          message: `model unavailable${reason ? ` (${String(reason)})` : ''}`,
          modelName,
        };
      }
      case 503:
        return {
          ok: false,
          error: 'upstream',
          message: 'job submissions are temporarily paused',
        };
      case 409:
        return {
          ok: false,
          error: 'upstream',
          message: 'idempotency key collided — retry with a new request',
        };
      default:
        return {
          ok: false,
          error: 'upstream',
          message: `submission failed (${upstream.status})`,
        };
    }
  } catch (err) {
    // 兜底:本函数对调用方的承诺是「永不抛」。
    if (err instanceof ShotSpecError)
      return { ok: false, error: 'invalid_input', message: err.message };
    console.error('[director-media-tools] submit failed', err);
    return {
      ok: false,
      error: 'upstream',
      message: err instanceof Error ? err.message : 'submission failed',
    };
  }
}

/* ------------------------------------------------------------------ */
/* 落地                                                                */
/* ------------------------------------------------------------------ */

/**
 * 幂等落版:0056 部分唯一索引 (job_id) 兜底;已落过返回既有行。
 *
 * 不复用 `createDirectorShotVersion`:那个函数是给手工上传用的裸 INSERT,
 * 撞上 `uq_director_shot_version_job` 会直接抛(500),而且**无条件**前移
 * activeVersionId。这里要的语义是 reconcile 那一套(onConflictDoNothing +
 * 0 行即已落过 + 不动指针),所以照 `reconcileDirectorGenerations` 的事务
 * 原样写一份 —— 与其改动那条已在生产跑的对账路径的共享函数,不如让新路径
 * 自带同款事务。
 *
 * 返回 null = 没有可落的产物 / 镜头不在了 / 产物是音频(结构性拒绝)。
 */
export async function landShotVersionFromJob(
  userId: string,
  shotId: string,
  jobId: string,
  snap: TurnJobSnapshot
): Promise<
  ({ versionId: string; created: boolean } & DirectorResultPlacement) | null
> {
  const asset = snap.assets[0];
  if (!asset) return null;
  /*
   * 音频绝不落版本。reconcile 判型只有 image/video 两分支,音频会被落成
   * 一条播不出画面的「video」版本 —— 规格把它列为结构性禁止项,这里是
   * shotId/track 互斥之外的第二道闸(万一调用方绕过了提交口)。
   */
  if (asset.contentType.startsWith('audio/')) return null;

  const storyId = await liveShotStoryId(userId, shotId);
  if (!storyId) return null;

  const isImage = asset.contentType.startsWith('image/');
  const metadata: DirectorResourceMetadata = {
    mediaType: isImage ? 'image' : 'video',
    ...(asset.width ? { width: asset.width } : {}),
    ...(asset.height ? { height: asset.height } : {}),
    ...(asset.durationMs ? { duration: asset.durationMs / 1000 } : {}),
  };

  const versionId = `dsv_${getUuid()}`;
  let created = false;
  try {
    const guard = await prepareDirectorResultActivation(userId, shotId);
    await db().transaction(async (tx: any) => {
      const inserted = (await tx
        .insert(directorShotVersion)
        .values({
          id: versionId,
          userId,
          storyId,
          shotId,
          type: isImage ? 'image' : 'video',
          source: 'generated',
          resourceUrl: asset.url,
          resourceThumbnailUrl: null,
          resourceMetadata: metadata,
          jobId,
        })
        .onConflictDoNothing()
        .returning({ id: directorShotVersion.id })) as { id: string }[];
      // 0 行 = 这一单已经被别的路径(客户端 reconcile / 另一个标签页)落过了。
      if (inserted.length === 0) return;
      await activateDirectorResult(tx, userId, shotId, versionId, jobId, guard);
      created = true;
    });
  } catch (err) {
    // 调用方是 agent 工具的 execute:抛出去 = 整个回合走 catch = 白送一轮。
    console.error('[director-media-tools] land version failed', err);
    return null;
  }
  if (created) {
    const placement = await readDirectorResultPlacement(
      userId,
      shotId,
      versionId
    );
    return placement ? { versionId, created: true, ...placement } : null;
  }

  const existing = (await db()
    .select({ id: directorShotVersion.id })
    .from(directorShotVersion)
    .where(
      and(
        eq(directorShotVersion.jobId, jobId),
        eq(directorShotVersion.userId, userId)
      )
    )
    .limit(1)) as { id: string }[];
  if (!existing[0]) return null;
  const placement = await readDirectorResultPlacement(
    userId,
    shotId,
    existing[0].id
  );
  return placement
    ? { versionId: existing[0].id, created: false, ...placement }
    : null;
}

function resourceTypeOf(contentType: string): 'audio' | 'video' | 'image' {
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('image/')) return 'image';
  return 'audio';
}

/**
 * 幂等落轨:音乐/旁白产物 → bgm|vo 轨的一条 resource clip。
 *
 * 查重键是 **resourceUrl**,不是 jobId:`director_clip` 没有 job_id 列,
 * 本批也不加(R2 键全局唯一 ⇒ URL 就是天然幂等键,加一列要发迁移、要改
 * 契约、还要给一个只有这条路径会写的列想清楚回滚)。
 *
 * `endMs` 缺省 = startMs + 产物真实时长;**时长读不出来时返回 null**,
 * 由调用方报错 —— 绝不编一个时长(编出来的 clip 会在时间线上盖住/漏掉
 * 真实音频,而且导出时长直接错)。
 */
export async function landTrackClipFromJob(
  userId: string,
  storyId: string,
  track: 'bgm' | 'vo',
  jobId: string,
  snap: TurnJobSnapshot,
  placement: { startMs: number; endMs?: number }
): Promise<{ clipId: string; created: boolean } | null> {
  const asset = snap.assets[0];
  if (!asset) return null;

  const startMs = Math.max(0, Math.round(placement.startMs));
  const endMs =
    typeof placement.endMs === 'number'
      ? Math.round(placement.endMs)
      : asset.durationMs !== null
        ? startMs + asset.durationMs
        : null;
  if (endMs === null || endMs <= startMs) return null;

  const clips = await listDirectorClips(userId, storyId);
  if (!clips) return null;
  const trackId = directorTrackId(storyId, track);
  const duplicate = clips.find(
    (clip) => clip.trackId === trackId && clip.resourceUrl === asset.url
  );
  if (duplicate) {
    console.warn(
      `[director-media-tools] job ${jobId} already on ${track} as ${duplicate.id}`
    );
    return { clipId: duplicate.id, created: false };
  }

  /* 过契约的 create schema:kind↔track 配对与各种 ms 上限一次校完,
     不在这里手写一遍(defaults 也由它补齐)。 */
  const input = DirectorClipCreateInput.safeParse({
    track,
    kind: 'resource',
    resourceUrl: asset.url,
    resourceType: resourceTypeOf(asset.contentType),
    timelineStartMs: startMs,
    durationMs: endMs - startMs,
  });
  if (!input.success) return null;

  const clipId = await createDirectorClip(userId, storyId, input.data);
  return clipId ? { clipId, created: true } : null;
}

/* ------------------------------------------------------------------ */
/* 读盘                                                                */
/* ------------------------------------------------------------------ */

/** 目录条目(四个投影同一形状:提交要 slug,报价要 credits+unit)。 */
export interface DirectorCatalogModel {
  slug: string;
  name: string;
  credits: number;
  /** 'second' = 每秒积分(下单必须带 durationSec);'job' = 单次全价。 */
  unit: string;
}

/**
 * 一个镜头失败过的生成尝试(读盘给导演看)。钱已按内核结算退回,所以它是
 * **过去的事实**,不是「还要花的钱」。引擎按 canonicalModelId(slug)给,
 * 导演才能对着当前 production settings 的 videoModelSlug 判断「这一单是不
 * 是过时的引擎」。
 */
export interface DirectorFailedAttempt {
  jobId: string;
  /** 提交时的引擎 slug(canonical_model_id);查不到展示名时它就是唯一标识。 */
  modelSlug: string;
  modelName: string;
  /** 内核终局错误码(PROVIDER_REFUSED / PROVIDER_FAILED / …);无则 null。 */
  errorCode: string | null;
}

/**
 * create-voice-over 的四条 TTS capability(0042,声明序 = 档位序,主档在前)。
 * generate_voiceover / generate_dialogue 的音色家族路由在这份池上挑模型。
 */
export const DIRECTOR_TTS_CAPABILITIES = [
  'audio.tts',
  'audio.tts_eleven_v3',
  'audio.tts_minimax_hd',
  'audio.tts_minimax_turbo',
] as const;

export interface DirectorProjectState {
  story: {
    id: string;
    projectId: string;
    title: string;
    brief: string;
    aspectRatio: string | null;
    renderTier: string | null;
    dialogueLanguage: string | null;
    styleId: string | null;
    /** 分镜方案卡的答复(0148,LQW-326);null/缺省 = 未选,按逐镜处理。 */
    storyboardPlan?: DirectorStoryboardPlan | null;
  };
  /**
   * 剧集上下文(S1,0107):本 story 是一部剧的一集时给出 —— 剧名、
   * series bible、全剧各存活集的 recap/cliffhanger;单体片为 null。
   * agent-turn 据此拼 SERIES CONTEXT 块进 system。
   */
  series: {
    episodeNo: number;
    seasonNo: number | null;
    seriesName: string;
    bible: string | null;
    episodes: {
      episodeNo: number;
      title: string;
      recap: string | null;
      cliffhanger: string | null;
      /** 本集 = true(agent 据此认出哪一集是自己)。 */
      current: boolean;
    }[];
  } | null;
  credits: { available: number };
  scenes: {
    id: string;
    index: number;
    description: string | null;
    productionPlan?: DirectorScenePlan | null;
    playbackReview?: DirectorSceneReviewSummary;
    shots: {
      id: string;
      label: string;
      title: string | null;
      activeVersion: {
        id: string;
        type: string;
        url: string | null;
        durationMs: number | null;
        width: number | null;
        height: number | null;
      } | null;
      versionCount: number;
      /**
       * 本镜头**终态失败**过的尝试(最近的在前)。只带引擎 slug + 错误码:
       * 导演据此把「旧引擎的失败」和「当前 production settings 指定的引擎」
       * 分开,不被历史失败挡停。没有失败 = 空数组。
       */
      failedAttempts: DirectorFailedAttempt[];
    }[];
  }[];
  timeline: {
    totalMs: number;
    clips: {
      id: string;
      track: DirectorTrackName;
      kind: string;
      startMs: number;
      endMs: number;
      sourceInMs?: number;
      sourceOutMs?: number | null;
      speed?: number;
      shotId: string | null;
      text: string | null;
      resourceUrl: string | null;
      volume: number | null;
    }[];
  };
  catalog: {
    videoT2V: DirectorCatalogModel[];
    videoI2V: DirectorCatalogModel[];
    image: DirectorCatalogModel[];
    tts: DirectorCatalogModel | null;
    /** 四条 TTS 档位全量(DIRECTOR_TTS_CAPABILITIES 序);tts 字段是它的主档。 */
    ttsModels: DirectorCatalogModel[];
    /** lip-sync 五模型池(0086 起全按秒计价):lipsync_shot 的选型与报价源。 */
    lipsync: DirectorCatalogModel[];
    music: DirectorCatalogModel | null;
  };
}

/** metadata.duration 是**秒**(reconcile 落库时除过 1000),这里还原成 ms。 */
function metadataDurationMs(
  metadata: DirectorResourceMetadata | null
): number | null {
  const seconds = metadata?.duration;
  return typeof seconds === 'number' && Number.isFinite(seconds)
    ? Math.round(seconds * 1000)
    : null;
}

function metadataNumber(
  metadata: DirectorResourceMetadata | null,
  key: 'width' | 'height'
): number | null {
  const value = metadata?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function trackNameOf(trackId: string): DirectorTrackName | null {
  const tail = trackId.split(':').pop();
  return (DIRECTOR_TRACK_NAMES as readonly string[]).includes(tail ?? '')
    ? (tail as DirectorTrackName)
    : null;
}

/**
 * 读盘里的失败尝试上限。`FAILED_ATTEMPT_JOB_MAX` 是**整个 story** 的一次
 * 查询上限(取最近 N 条,有 created_at 倒序索引路径);`FAILED_ATTEMPT_PER_SHOT_MAX`
 * 是单镜头进上下文的上限 —— 导演只需要知道「这台引擎试过、失败了」,不需要
 * 看这条旧账被重试过几次。两者都只是上下文体量闸,不改变「失败是事实」。
 */
const FAILED_ATTEMPT_JOB_MAX = 200;
const FAILED_ATTEMPT_PER_SHOT_MAX = 4;

/**
 * agent 读盘:board + clips + 时长 + 资源 URL + 锁 + 余额 + 可用模型目录。
 *
 * 多长、四条轨上各有什么」时能报出「旁白 2s→27.2s、9 张字幕卡」
 * ,靠的就是这个读面。我们原来的 `compactStoryState`
 * 一条 clip 数据都没有,agent 对自己刚铺的时间线是瞎的。
 *
 * 目录一律取 registry 投影,**不硬编码任何模型 slug**:上下架/改价是改
 * 数据库的事,agent 看到的名单必须与内核会受理的一致。
 */
export async function readDirectorProjectState(
  userId: string,
  storyId: string
): Promise<DirectorProjectState | null> {
  const [board, clips] = await Promise.all([
    getDirectorBoard(userId, storyId),
    listDirectorClips(userId, storyId),
  ]);
  if (!board || !clips) return null;

  const [
    summary,
    videoT2V,
    videoI2V,
    imageCatalog,
    tts,
    ttsModelsMap,
    lipsyncPool,
    music,
    facts,
  ] = await Promise.all([
    getCreditSummary(userId),
    /* 目录任一侧抖动都不该让 agent 直接瞎掉:各自降级为空,
       其余照常给(director/[storyId]/page.tsx 同款容错)。 */
    fetchVideoModelCatalog('video.t2v').catch(() => []),
    fetchVideoModelCatalog('video.i2v').catch(() => []),
    fetchImageModelCatalog().catch(() => null),
    fetchAudioToolModel('audio.tts').catch(() => null),
    fetchAudioToolModels(DIRECTOR_TTS_CAPABILITIES).catch(
      () => new Map<string, AudioToolModel>()
    ),
    fetchLipSyncCatalog().catch(() => []),
    fetchAudioToolModel('audio.music').catch(() => null),
    loadModelFacts().catch(() => new Map<string, ModelFacts>()),
  ]);

  /* AudioToolModel 的类型没有透出 unit(投影恒带,见 audio-catalog 头注),
     所以统一从 registry 事实表补 —— 也顺带兜住未来把音频改成按秒计价。 */
  const unitOf = (slug: string, fallback: string): string =>
    facts.get(slug)?.priceUnit ?? fallback;
  const audioEntry = (
    model: { slug: string; name: string; credits: number } | null
  ): DirectorCatalogModel | null =>
    model
      ? {
          slug: model.slug,
          name: model.name,
          credits: model.credits,
          unit: unitOf(model.slug, 'job'),
        }
      : null;

  const shotById = new Map(
    board.scenes.flatMap((scene) => scene.shots).map((shot) => [shot.id, shot])
  );

  /*
   * SERIES CONTEXT(S1):本 story 是一部剧的一集时,把全剧的连载状态一并
   * 读出来 —— 剧名 / series bible / 各集 recap+cliffhanger。agent 开拍前
   * 靠它接上上集钩子,收尾时靠它知道自己写的是第几集。单体片恒 null,
   * 不进上下文(省 token,也免得模型给一条单体片硬编连载)。
   */
  let series: DirectorProjectState['series'] = null;
  if (board.story.episodeNo !== null) {
    const [projectRows, siblingRows] = await Promise.all([
      db()
        .select({
          name: directorProject.name,
          seriesBible: directorProject.seriesBible,
        })
        .from(directorProject)
        .where(
          and(
            eq(directorProject.userId, userId),
            eq(directorProject.id, board.story.projectId),
            isNull(directorProject.deletedAt)
          )
        )
        .limit(1) as Promise<{ name: string; seriesBible: string | null }[]>,
      db()
        .select({
          id: directorStory.id,
          episodeNo: directorStory.episodeNo,
          title: directorStory.title,
          recapText: directorStory.recapText,
          cliffhangerText: directorStory.cliffhangerText,
        })
        .from(directorStory)
        .where(
          and(
            eq(directorStory.userId, userId),
            eq(directorStory.projectId, board.story.projectId),
            isNull(directorStory.deletedAt),
            isNotNull(directorStory.episodeNo)
          )
        )
        .orderBy(directorStory.seasonNo, directorStory.episodeNo)
        .limit(200) as Promise<
        {
          id: string;
          episodeNo: number;
          title: string;
          recapText: string | null;
          cliffhangerText: string | null;
        }[]
      >,
    ]);
    series = {
      episodeNo: board.story.episodeNo,
      seasonNo: board.story.seasonNo,
      seriesName: projectRows[0]?.name ?? board.story.title,
      bible: projectRows[0]?.seriesBible ?? null,
      episodes: siblingRows.map((row) => ({
        episodeNo: row.episodeNo,
        title: row.title,
        recap: row.recapText,
        cliffhanger: row.cliffhangerText,
        current: row.id === storyId,
      })),
    };
  }

  /*
   * 每镜头失败过的尝试。这是「旧尝试 vs 当前方案」这一维的唯一数据源:
   * 上一轮导演只看见板上的成功素材,失败的三条 Seedance 2.5 单在它视野里
   * 不存在,于是它被那条「content-policy 拒绝就停」的指令卡住,而当前
   * settings 指定的 1.5 Pro 一次都没试过。带上引擎 slug,导演才分得清。
   *
   * 失败 = 内核终态(FAILED/CANCELED/EXPIRED,与 reconcile 同一词表);
   * 钱已按内核结算退回,所以只给「哪个镜头、哪台引擎、什么错误」。取最近
   * 的在前,并把每镜头上限压到 4 条 —— 上下文里不该堆一屏旧账。
   */
  const failedByShot = new Map<string, DirectorFailedAttempt[]>();
  const shotIds = board.scenes.flatMap((scene) =>
    scene.shots.map((shot) => shot.id)
  );
  if (shotIds.length > 0) {
    const rows = (await db()
      .select({
        jobId: job.id,
        state: job.state,
        input: job.input,
        errorCode: job.errorCode,
        canonicalModelId: job.canonicalModelId,
        displayName: canonicalModel.displayName,
        createdAt: job.createdAt,
      })
      .from(job)
      .leftJoin(canonicalModel, eq(job.canonicalModelId, canonicalModel.id))
      .where(
        and(
          eq(job.ownerId, userId),
          inArray(job.state, ['FAILED', 'CANCELED', 'EXPIRED']),
          sql`substring(${job.input} from '"directorStoryId":"([^"]{1,100})"') = ${storyId}`
        )
      )
      .orderBy(desc(job.createdAt))
      .limit(FAILED_ATTEMPT_JOB_MAX)) as {
      jobId: string;
      state: string;
      input: string;
      errorCode: string | null;
      canonicalModelId: string;
      displayName: string | null;
      createdAt: Date;
    }[];
    const liveShotIds = new Set(shotIds);
    for (const row of rows) {
      const ref = directorShotOfJobInput(row.input);
      if (!ref || ref.storyId !== storyId || !liveShotIds.has(ref.shotId)) {
        continue;
      }
      const list = failedByShot.get(ref.shotId) ?? [];
      if (list.length >= FAILED_ATTEMPT_PER_SHOT_MAX) continue;
      list.push({
        jobId: row.jobId,
        modelSlug: row.canonicalModelId,
        modelName: row.displayName ?? row.canonicalModelId,
        errorCode: row.errorCode,
      });
      failedByShot.set(ref.shotId, list);
    }
  }

  const reviewState = await getDirectorStoryReviewState(userId, storyId);
  const reviewByScene = new Map(
    reviewState?.scenes.map((scene) => [scene.sceneId, scene]) ?? []
  );
  const scenes = board.scenes.map((scene, si) => ({
    id: scene.id,
    index: si + 1,
    description: scene.description || null,
    productionPlan: scene.productionPlan ?? null,
    playbackReview: reviewByScene.get(scene.id),
    shots: scene.shots.map((shot, hi) => {
      const active =
        shot.versions.find((v) => v.id === shot.activeVersionId) ?? null;
      return {
        id: shot.id,
        label: `${si + 1}.${hi + 1}`,
        title: shot.title,
        activeVersion: active
          ? {
              id: active.id,
              type: active.type,
              url: active.resourceUrl,
              durationMs: metadataDurationMs(active.resourceMetadata),
              width: metadataNumber(active.resourceMetadata, 'width'),
              height: metadataNumber(active.resourceMetadata, 'height'),
            }
          : null,
        versionCount: shot.versions.length,
        failedAttempts: failedByShot.get(shot.id) ?? [],
      };
    }),
  }));

  /*
   * clip 的 endMs 推断阶梯(honest ladder):
   *   源窗口/倍速 → 显式 durationMs → 该镜头激活版本的真实时长 → 零长。
   * 最后一档故意是**零长**而不是 UI 的 3s / 导出的 5s 兜底:推不出来就让
   * agent 看见「这条 clip 时长未知」,它会去补时长,而不是照一个编出来的
   * 数字排版(编出来的数字最后会在导出里现原形)。
   */
  const timelineClips = clips.map((clip) => {
    const shot = clip.shotId ? shotById.get(clip.shotId) : undefined;
    const activeVersion = shot?.versions.find(
      (v) => v.id === shot.activeVersionId
    );
    const durationMs = directorClipDurationMs(
      clip,
      activeVersion
        ? (metadataDurationMs(activeVersion.resourceMetadata) ?? 0)
        : 0
    );
    return {
      id: clip.id,
      // trackId 恒由 directorTrackId() 拼(四轨固定),回落只为类型收口。
      track: trackNameOf(clip.trackId) ?? 'video',
      kind: clip.kind,
      startMs: clip.timelineStartMs,
      endMs: clip.timelineStartMs + Math.max(0, durationMs ?? 0),
      sourceInMs: clip.sourceInMs ?? 0,
      sourceOutMs: clip.sourceOutMs,
      speed: clip.speed,
      shotId: clip.shotId,
      text: clip.text,
      resourceUrl: clip.resourceUrl,
      volume: clip.volume,
    };
  });

  return {
    story: {
      id: board.story.id,
      /* 片名改的是 project(标题栏与项目卡读它),所以 projectId 要透出。 */
      projectId: board.story.projectId,
      title: board.story.title,
      brief: board.story.brief,
      aspectRatio: board.story.aspectRatio,
      renderTier: board.story.renderTier,
      dialogueLanguage: board.story.dialogueLanguage ?? null,
      styleId: board.story.styleId ?? null,
      storyboardPlan: board.story.storyboardPlan ?? null,
    },
    series,
    credits: { available: summary.availableCredits },
    scenes,
    timeline: {
      totalMs: timelineClips.reduce(
        (max, clip) => Math.max(max, clip.endMs),
        0
      ),
      clips: timelineClips,
    },
    catalog: {
      videoT2V: videoT2V.map((model) => ({
        slug: model.slug,
        name: model.name,
        credits: model.credits,
        unit: model.unit,
      })),
      videoI2V: videoI2V.map((model) => ({
        slug: model.slug,
        name: model.name,
        credits: model.credits,
        unit: model.unit,
      })),
      image: (imageCatalog?.createModels ?? []).map((model) => ({
        slug: model.slug,
        name: model.name,
        credits: model.credits,
        unit: unitOf(model.slug, 'job'),
      })),
      tts: audioEntry(tts),
      /* 按 capability 声明序铺平:池首恒是主档(audio.tts),generate_voiceover
         的缺省取它与旧行为一致。 */
      ttsModels: DIRECTOR_TTS_CAPABILITIES.map((capability) =>
        ttsModelsMap.get(capability)
      )
        .filter((model): model is AudioToolModel => Boolean(model))
        .map((model) => ({
          slug: model.slug,
          name: model.name,
          credits: model.credits,
          unit: unitOf(model.slug, 'job'),
        })),
      lipsync: lipsyncPool.map((model) => ({
        slug: model.slug,
        name: model.name,
        credits: model.credits,
        unit: unitOf(model.slug, 'second'),
      })),
      music: audioEntry(music),
    },
  };
}
