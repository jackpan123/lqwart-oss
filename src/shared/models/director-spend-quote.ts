/**
 * 扣费报价快照(ADR 0010 §5,设计文档 §7):LangGraph 规划层的扣费确认门先把
 * 「确认后会立刻执行」的报价冻结成 director_spend_quote 业务行;用户确认后
 * 才由命令层走既有 acceptJob / createProductionRun 闸门付费。本模块不扣费、
 * 不建 job —— 只负责报价行的生命周期。
 *
 * 资金纪律:
 *   evidence.md 盒饭流水)。kind='spend' 的每一项都调 accept.ts 的
 *   quoteAcceptanceCharge(与 acceptJob 同一只 resolveModel、同一条计费
 *   公式),在事务内算价并随插入冻结,不接受调用方自报金额;受理实扣
 *   由 acceptJob 按同一函数**实计**,可以低于报价(会员价/降价),不得高于。
 * - kind='production_run' 的报价是**整批预算授权**:totalCredits = 冻结的
 *   budgetLimit(调用方先按 remainingDirectorProductionCredits 口径夹取),
 *   制作启动规格冻结在 payload;实际扣费仍由 run 内逐步 acceptJob 发生。
 * - checkpoint/图状态只引用 quote.id 与 askId;本表的行才是闸门的业务真相。
 * - 过期谓词:status='pending' AND expires_at > now() AND deleted_at IS NULL
 *   之外的报价一律不可确认;过期转移是懒式的(读/确认时顺带落 'expired'),
 *   另有 expireDueDirectorSpendQuotes 给清扫任务用。
 * - 确认前的漂移检查(verifyDirectorSpendQuotePrices):用冻结时随行的
 *   capability/input 重算受理价,**只有实扣将高于报价才报错**作废报价;
 *   低于报价放行(用户确认的是上限,少收不走作废)。绝不静默改价
 *   (设计文档风险 5)。
 * - 失败退还:付费一旦发生,非成功终态的预留由 kernel settle 走
 *   「生成失败自动退还盒饭」语义已被既有内核覆盖,本层不另做)。
 */
import 'server-only';

import { quoteAcceptanceCharge, type KernelDb } from '@/platform/kernel/accept';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { directorStory } from '@/config/db/schema';
import { ProductionStart } from '@/shared/contracts/director-production-run';
import type { ModelUnavailableReason } from '@/shared/contracts/jobs';
import { getUuid } from '@/shared/lib/hash';

export const DIRECTOR_SPEND_QUOTE_KINDS = ['spend', 'production_run'] as const;
export type DirectorSpendQuoteKind =
  (typeof DIRECTOR_SPEND_QUOTE_KINDS)[number];

export const DIRECTOR_SPEND_QUOTE_STATUSES = [
  'pending',
  'confirmed',
  'dismissed',
  'expired',
] as const;
export type DirectorSpendQuoteStatus =
  (typeof DIRECTOR_SPEND_QUOTE_STATUSES)[number];

/** 报价卡默认 30 分钟有效 —— 过期后必须重新报价,不按旧快照价受理。 */
export const DIRECTOR_SPEND_QUOTE_TTL_MS = 30 * 60_000;

/**
 * 按项目管理图片/音频/视频生成的二次确认规则。行缺失 = 全部缺省值。
 */
export interface DirectorSpendConfirmSettings {
  /** 「不再提醒的项目」:开 = 该类普通生成免二次确认。 */
  skipImage: boolean;
  skipAudio: boolean;
  skipVideo: boolean;
  /** 「自动确认前等待 10 秒」:免确认任务先等,期间可点停止中止。 */
  cooldownEnabled: boolean;
  /** 「高积分强制确认阈值」:单次预估超过此值仍要求确认。 */
  thresholdCredits: number;
}

export const DEFAULT_DIRECTOR_SPEND_CONFIRM_SETTINGS: DirectorSpendConfirmSettings =
  {
    skipImage: false,
    skipAudio: false,
    skipVideo: false,
    cooldownEnabled: true,
    thresholdCredits: 300,
  };

export const DIRECTOR_SPEND_AUTO_CONFIRM_COOLDOWN_MS = 10_000;

/** 二次确认按类型分开记住;只有这三类能免确认(world 等一律出卡)。 */
export type DirectorSpendMediaType = 'image' | 'audio' | 'video';

/** 计价入参:与 acceptJob 读同一份提交体(resolution/duration/张数)。 */
export interface DirectorSpendQuoteItemInput {
  label: string;
  canonicalModelId: string;
  capability?: string;
  tool?: string;
  input?: unknown;
}

/**
 * 冻结进快照的报价行:credits = units × 受理单价,快照时算死。
 * capability/input 随行冻结 —— 确认前的漂移重算要用同一份提交体复算
 * (duration/张数/分辨率变体都影响受理价),没有它们重算口径就漂。
 */
export interface DirectorSpendQuoteItem {
  label: string;
  tool: string | null;
  canonicalModelId: string;
  units: number;
  credits: number;
  /** canonical_model.media_type(image/video/audio/world),决定走哪个免确认开关。 */
  mediaType?: string | null;
  capability?: string | null;
  input?: unknown;
}

/**
 * kind='production_run' 冻结的制作启动规格 = ProductionStart 去掉
 * requestKey(启动幂等键由门接线层按 quote id 派生,重放收敛到同一 run)。
 */
export const DirectorProductionRunQuotePayload = ProductionStart.omit({
  requestKey: true,
});
export type DirectorProductionRunQuotePayload = z.infer<
  typeof DirectorProductionRunQuotePayload
>;

export interface DirectorSpendQuote {
  id: string;
  userId: string;
  storyId: string;
  kind: DirectorSpendQuoteKind;
  items: DirectorSpendQuoteItem[];
  totalCredits: number;
  status: DirectorSpendQuoteStatus;
  askId: string | null;
  /** kind 专属冻结数据;production_run = 制作启动规格,spend = NULL。 */
  payload: unknown | null;
  createdAt: string;
  confirmedAt: string | null;
  expiresAt: string;
}

/**
 * 报价能否给出可信上限。未设预算上限的整批制作没有上限可报 —— 卡面走
 * 「暂时无法准确预估积分」变体,且免确认旁路一律不放行(设计稿 §7)。
 */
export function isDirectorSpendQuoteEstimable(
  quote: Pick<DirectorSpendQuote, 'kind' | 'payload'>
): boolean {
  if (quote.kind !== 'production_run') return true;
  return (
    (quote.payload as { budgetLimit?: number | null } | null)?.budgetLimit !=
    null
  );
}

export type CreateDirectorSpendQuoteResult =
  | { outcome: 'created'; quote: DirectorSpendQuote }
  | { outcome: 'empty_items' }
  | { outcome: 'invalid_input' }
  | { outcome: 'story_not_found' }
  | {
      outcome: 'model_unavailable';
      reason: ModelUnavailableReason;
      itemIndex: number;
      canonicalModelId: string;
    };

export type ConfirmDirectorSpendQuoteResult =
  // 幂等:重复确认返回同一行(同一个 confirmed_at),不产生第二次状态迁移。
  | { outcome: 'confirmed' | 'already_confirmed'; quote: DirectorSpendQuote }
  | { outcome: 'expired' | 'dismissed' | 'not_found' };

export type DismissDirectorSpendQuoteResult =
  | { outcome: 'dismissed' | 'already_dismissed'; quote: DirectorSpendQuote }
  | { outcome: 'expired' | 'confirmed' | 'not_found' };

/** 受理前漂移重算结果(确认门接线用;上限语义:只有高于报价才算漂移)。 */
export type VerifyDirectorSpendQuoteResult =
  | { outcome: 'match' }
  | {
      outcome: 'drift';
      itemIndex: number;
      canonicalModelId: string;
      quotedCredits: number;
      currentCredits: number;
    }
  | {
      outcome: 'model_unavailable';
      itemIndex: number;
      canonicalModelId: string;
      reason: ModelUnavailableReason;
    };

interface QuoteRow {
  id: string;
  user_id: string;
  story_id: string;
  kind: string;
  items: unknown;
  total_credits: number;
  status: string;
  ask_id: string | null;
  payload?: unknown;
  created_at: unknown;
  confirmed_at: unknown;
  expires_at: unknown;
}

function rowsOf(result: unknown): QuoteRow[] {
  const rows = Array.isArray(result)
    ? result
    : ((result as { rows?: unknown[] } | null)?.rows ?? []);
  return rows as QuoteRow[];
}

const iso = (value: unknown): string | null =>
  value == null
    ? null
    : value instanceof Date
      ? value.toISOString()
      : new Date(String(value)).toISOString();

function jsonColumn(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function toQuote(row: QuoteRow): DirectorSpendQuote {
  const items = jsonColumn(row.items) as DirectorSpendQuoteItem[];
  return {
    id: row.id,
    userId: row.user_id,
    storyId: row.story_id,
    kind: row.kind as DirectorSpendQuoteKind,
    items,
    totalCredits: Number(row.total_credits),
    status: row.status as DirectorSpendQuoteStatus,
    askId: row.ask_id,
    payload: row.payload == null ? null : jsonColumn(row.payload),
    createdAt: iso(row.created_at) as string,
    confirmedAt: iso(row.confirmed_at),
    expiresAt: iso(row.expires_at) as string,
  };
}

/** Latest proposal for this exact segment; a rejected replacement revokes old consent. */
export async function getDirectorSegmentQuote(
  userId: string,
  storyId: string,
  shotId: string
) {
  const [row] = rowsOf(
    await db().execute(sql`
    SELECT * FROM director_spend_quote
    WHERE user_id = ${userId} AND story_id = ${storyId} AND deleted_at IS NULL
      AND kind = 'spend'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(items) AS item
        WHERE item->'input'->'directorSegment'->>'shotId' = ${shotId})
    ORDER BY created_at DESC, id DESC LIMIT 1
  `)
  );
  return row ? toQuote(row) : null;
}

/** 懒式过期:把到期仍 pending 的行落成 'expired'(幂等,可与任何读写同事务)。 */
async function expireDue(tx: { execute: (q: unknown) => Promise<unknown> }) {
  await tx.execute(sql`
    UPDATE director_spend_quote
    SET status = 'expired'
    WHERE status = 'pending' AND expires_at <= now() AND deleted_at IS NULL
  `);
}

async function findOwnedQuote(
  tx: { execute: (q: unknown) => Promise<unknown> },
  userId: string,
  quoteId: string
): Promise<DirectorSpendQuote | null> {
  const [row] = rowsOf(
    await tx.execute(sql`
      SELECT * FROM director_spend_quote
      WHERE id = ${quoteId} AND user_id = ${userId} AND deleted_at IS NULL
      LIMIT 1
    `)
  );
  return row ? toQuote(row) : null;
}

async function storyOwned(
  tx: any,
  userId: string,
  storyId: string
): Promise<boolean> {
  const [story] = await tx
    .select({ id: directorStory.id })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.id, storyId),
        eq(directorStory.userId, userId),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1);
  return !!story;
}

async function insertQuote(
  tx: { execute: (q: unknown) => Promise<unknown> },
  params: {
    userId: string;
    storyId: string;
    kind: DirectorSpendQuoteKind;
    items: DirectorSpendQuoteItem[];
    askId?: string | null;
    payload?: unknown;
    ttlMs?: number;
  }
): Promise<DirectorSpendQuote> {
  const totalCredits = params.items.reduce(
    (sum, item) => sum + item.credits,
    0
  );
  const id = getUuid();
  const expiresAt = new Date(
    Date.now() + (params.ttlMs ?? DIRECTOR_SPEND_QUOTE_TTL_MS)
  );
  const [row] = rowsOf(
    await tx.execute(sql`
      INSERT INTO director_spend_quote
        (id, user_id, story_id, kind, items, total_credits, status, ask_id, payload, expires_at)
      VALUES (
        ${id}, ${params.userId}, ${params.storyId}, ${params.kind},
        ${JSON.stringify(params.items)}::jsonb, ${totalCredits}, 'pending',
        ${params.askId ?? null},
        ${params.payload == null ? null : JSON.stringify(params.payload)}::jsonb,
        ${expiresAt}
      )
      RETURNING *
    `)
  );
  return toQuote(row);
}

/**
 * 事务内算价 + 冻结快照:每一项都在本事务里用受理期计价函数报价,价表读面
 * 与快照插入同一事务,报价数字即受理价;任一项无现行价/不可用 → 整单不落。
 */
export async function createDirectorSpendQuote(params: {
  userId: string;
  storyId: string;
  kind: DirectorSpendQuoteKind;
  items: DirectorSpendQuoteItemInput[];
  askId?: string | null;
  ttlMs?: number;
}): Promise<CreateDirectorSpendQuoteResult> {
  if (!params.items.length) return { outcome: 'empty_items' };
  return db().transaction(async (tx: any) => {
    if (!(await storyOwned(tx, params.userId, params.storyId))) {
      return { outcome: 'story_not_found' };
    }

    const quoted: DirectorSpendQuoteItem[] = [];
    for (const [index, item] of params.items.entries()) {
      const price = await quoteAcceptanceCharge(tx, {
        canonicalModelId: item.canonicalModelId,
        capability: item.capability,
        tool: item.tool,
        input: item.input,
      });
      if (price.outcome !== 'quoted') {
        return {
          outcome: 'model_unavailable',
          reason: price.reason,
          itemIndex: index,
          canonicalModelId: item.canonicalModelId,
        };
      }
      quoted.push({
        label: item.label,
        tool: item.tool ?? null,
        canonicalModelId: item.canonicalModelId,
        units: price.units,
        credits: price.chargedCredits,
        mediaType: price.mediaType,
        /* 提交体随行冻结:确认前的漂移重算按它复算受理价。 */
        capability: item.capability ?? null,
        input: item.input ?? null,
      });
    }
    const quote = await insertQuote(tx, {
      userId: params.userId,
      storyId: params.storyId,
      kind: params.kind,
      items: quoted,
      askId: params.askId,
      ttlMs: params.ttlMs,
    });
    return { outcome: 'created', quote };
  });
}

/**
 * 整批制作预算报价卡(kind='production_run'):冻结的是**预算授权**,不是
 * 逐项价目 —— 逐项受理价在 run 内每步 acceptJob 时按同一计价函数收,budget
 * 上限在 run 层兜底。budgetLimit 由调用方先按 remainingDirectorProductionCredits
 * 口径夹取,本函数不再改数(冻结 = 卡面数字 = 用户确认的数)。
 */
export async function createDirectorProductionRunQuote(params: {
  userId: string;
  storyId: string;
  start: DirectorProductionRunQuotePayload;
  note?: string;
  askId?: string | null;
  ttlMs?: number;
}): Promise<CreateDirectorSpendQuoteResult> {
  const parsed = DirectorProductionRunQuotePayload.safeParse(params.start);
  if (!parsed.success) return { outcome: 'invalid_input' };
  const start = parsed.data;
  return db().transaction(async (tx: any) => {
    if (!(await storyOwned(tx, params.userId, params.storyId))) {
      return { outcome: 'story_not_found' };
    }
    const quote = await insertQuote(tx, {
      userId: params.userId,
      storyId: params.storyId,
      kind: 'production_run',
      items: [
        {
          label:
            params.note ?? `整批制作 ${start.shotIds.length} 个镜头(预算上限)`,
          tool: 'production-run',
          canonicalModelId: 'batch',
          units: start.shotIds.length,
          /* 未设预算上限(#965:不要求整集预算,逐步过受理闸门)= 给不出
             可信上限:合计记 0,卡面走 estimable:false 变体且永不免确认。 */
          credits: start.budgetLimit ?? 0,
        },
      ],
      askId: params.askId,
      payload: start,
      ttlMs: params.ttlMs,
    });
    return { outcome: 'created', quote };
  });
}

/** 读面:属主谓词 + 软删谓词 + 懒式过期。 */
export async function getDirectorSpendQuote(
  userId: string,
  quoteId: string
): Promise<DirectorSpendQuote | null> {
  return db().transaction(async (tx: any) => {
    await expireDue(tx);
    return findOwnedQuote(tx, userId, quoteId);
  });
}

/** 按 askId 回查(answersAskId 续跑通道的接线读面),同样带属主/软删/过期谓词。 */
export async function getDirectorSpendQuoteByAskId(
  userId: string,
  askId: string
): Promise<DirectorSpendQuote | null> {
  return db().transaction(async (tx: any) => {
    await expireDue(tx);
    const [row] = rowsOf(
      await tx.execute(sql`
        SELECT * FROM director_spend_quote
        WHERE ask_id = ${askId} AND user_id = ${userId} AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      `)
    );
    return row ? toQuote(row) : null;
  });
}

/**
 * 受理前漂移重算(设计文档风险 5):用冻结时随行的 capability/input 逐项
 * - 现行价**高于**报价 → drift,门接线层作废报价并要求重新报价,
 *   绝不按新价静默受理(用户确认的是上限,不能多收);
 * - 现行价**低于**报价 → 放行(受理按 acceptJob 实计,少收是利好,
 *   报价卡没有承诺「恰好收这么多」);
 * - 模型下架 → model_unavailable,同样作废。
 * kind='production_run' 没有逐项价目(预算授权),漂移检查归预算余量重读
 * (门接线层),本函数只服务 'spend'。
 */
export async function verifyDirectorSpendQuotePrices(
  quote: DirectorSpendQuote
): Promise<VerifyDirectorSpendQuoteResult> {
  for (const [index, item] of quote.items.entries()) {
    const price = await quoteAcceptanceCharge(db() as KernelDb, {
      canonicalModelId: item.canonicalModelId,
      capability: item.capability ?? undefined,
      tool: item.tool ?? undefined,
      input: item.input ?? undefined,
    });
    if (price.outcome !== 'quoted') {
      return {
        outcome: 'model_unavailable',
        itemIndex: index,
        canonicalModelId: item.canonicalModelId,
        reason: price.reason,
      };
    }
    if (price.chargedCredits > item.credits) {
      return {
        outcome: 'drift',
        itemIndex: index,
        canonicalModelId: item.canonicalModelId,
        quotedCredits: item.credits,
        currentCredits: price.chargedCredits,
      };
    }
  }
  return { outcome: 'match' };
}

/**
 * pending → confirmed。竞态安全:条件更新(属主 + 软删 + pending + 未过期)
 * 只有一笔并发确认能命中;重复确认/并发败方回读同一行报 already_confirmed,
 * 绝不产生第二次状态迁移,也绝不触碰资金 —— 付费在门接线层另行走 acceptJob。
 */
export async function confirmDirectorSpendQuote(
  userId: string,
  quoteId: string
): Promise<ConfirmDirectorSpendQuoteResult> {
  return db().transaction(async (tx: any) => {
    await expireDue(tx);
    const updated = rowsOf(
      await tx.execute(sql`
        UPDATE director_spend_quote
        SET status = 'confirmed', confirmed_at = now()
        WHERE id = ${quoteId} AND user_id = ${userId} AND deleted_at IS NULL
          AND status = 'pending' AND expires_at > now()
        RETURNING *
      `)
    );
    if (updated.length) {
      return { outcome: 'confirmed', quote: toQuote(updated[0]) };
    }
    const current = await findOwnedQuote(tx, userId, quoteId);
    if (!current) return { outcome: 'not_found' };
    if (current.status === 'confirmed') {
      return { outcome: 'already_confirmed', quote: current };
    }
    // 仍 pending = 在 expireDue 与本次更新之间刚到期(竞态窗口),按过期处理;
    // 下一次读写会把它落成 'expired'。
    if (current.status === 'pending') return { outcome: 'expired' };
    return { outcome: current.status }; // dismissed | expired
  });
}

/** pending → dismissed(用户点「稍等」)。幂等同 confirm。 */
export async function dismissDirectorSpendQuote(
  userId: string,
  quoteId: string
): Promise<DismissDirectorSpendQuoteResult> {
  return db().transaction(async (tx: any) => {
    await expireDue(tx);
    const updated = rowsOf(
      await tx.execute(sql`
        UPDATE director_spend_quote
        SET status = 'dismissed'
        WHERE id = ${quoteId} AND user_id = ${userId} AND deleted_at IS NULL
          AND status = 'pending' AND expires_at > now()
        RETURNING *
      `)
    );
    if (updated.length) {
      return { outcome: 'dismissed', quote: toQuote(updated[0]) };
    }
    const current = await findOwnedQuote(tx, userId, quoteId);
    if (!current) return { outcome: 'not_found' };
    if (current.status === 'dismissed') {
      return { outcome: 'already_dismissed', quote: current };
    }
    if (current.status === 'pending') return { outcome: 'expired' };
    return { outcome: current.status }; // confirmed | expired
  });
}

/** 清扫入口(cron/会话恢复时调用):转移到期 pending 行,返回转移数。 */
export async function expireDueDirectorSpendQuotes(): Promise<number> {
  const result = await db().execute(sql`
    UPDATE director_spend_quote
    SET status = 'expired'
    WHERE status = 'pending' AND expires_at <= now() AND deleted_at IS NULL
    RETURNING id
  `);
  return rowsOf(result).length;
}

/* ------------------------------------------------------------------ */
/* 二次确认设置(director_spend_confirm_setting,迁移 0142)               */
/* ------------------------------------------------------------------ */

function rowsOfResult(result: unknown): Record<string, unknown>[] {
  return (
    Array.isArray(result)
      ? result
      : ((result as { rows?: unknown[] } | null)?.rows ?? [])
  ) as Record<string, unknown>[];
}

async function storyProjectId(
  userId: string,
  storyId: string
): Promise<string | null> {
  const [story] = await db()
    .select({ projectId: directorStory.projectId })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.id, storyId),
        eq(directorStory.userId, userId),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1);
  return story?.projectId ?? null;
}

/**
 * 读本项目的二次确认设置:缺行 = 缺省值;读面故障一律 fail-closed 回缺省
 * (缺省 = 全部出卡),绝不因读不到设置就免确认。
 */
export async function getDirectorSpendConfirmSettings(
  userId: string,
  storyId: string
): Promise<DirectorSpendConfirmSettings> {
  try {
    const projectId = await storyProjectId(userId, storyId);
    if (!projectId) return DEFAULT_DIRECTOR_SPEND_CONFIRM_SETTINGS;
    const [row] = rowsOfResult(
      await db().execute(sql`
        SELECT skip_image, skip_audio, skip_video, cooldown_enabled, threshold_credits
        FROM director_spend_confirm_setting
        WHERE user_id = ${userId} AND project_id = ${projectId}
        LIMIT 1
      `)
    );
    if (!row) return DEFAULT_DIRECTOR_SPEND_CONFIRM_SETTINGS;
    return {
      skipImage: row.skip_image === true,
      skipAudio: row.skip_audio === true,
      skipVideo: row.skip_video === true,
      cooldownEnabled: row.cooldown_enabled !== false,
      thresholdCredits: Number(row.threshold_credits) || 0,
    };
  } catch {
    return DEFAULT_DIRECTOR_SPEND_CONFIRM_SETTINGS;
  }
}

/** 写本项目的二次确认设置(弹窗保存 / 确认卡上勾「不要再提醒我」)。 */
export async function updateDirectorSpendConfirmSettings(
  userId: string,
  storyId: string,
  patch: Partial<DirectorSpendConfirmSettings>
): Promise<DirectorSpendConfirmSettings | null> {
  const projectId = await storyProjectId(userId, storyId);
  if (!projectId) return null;
  const next = {
    ...(await getDirectorSpendConfirmSettings(userId, storyId)),
    ...patch,
  };
  await db().execute(sql`
    INSERT INTO director_spend_confirm_setting
      (user_id, project_id, skip_image, skip_audio, skip_video, cooldown_enabled, threshold_credits, updated_at)
    VALUES (
      ${userId}, ${projectId}, ${next.skipImage}, ${next.skipAudio}, ${next.skipVideo},
      ${next.cooldownEnabled}, ${Math.max(0, Math.round(next.thresholdCredits))}, now()
    )
    ON CONFLICT (user_id, project_id) DO UPDATE SET
      skip_image = EXCLUDED.skip_image,
      skip_audio = EXCLUDED.skip_audio,
      skip_video = EXCLUDED.skip_video,
      cooldown_enabled = EXCLUDED.cooldown_enabled,
      threshold_credits = EXCLUDED.threshold_credits,
      updated_at = now()
  `);
  return next;
}

/** 报价里出现的媒体类型(按项去重,保持出现顺序)。 */
export function directorSpendQuoteMediaTypes(
  quote: Pick<DirectorSpendQuote, 'items'>
): string[] {
  return [...new Set(quote.items.map((item) => item.mediaType ?? 'unknown'))];
}

/** 勾选「不要再提醒我」时要打开的开关(只认 image/audio/video)。 */
export function skipPatchForMediaTypes(
  mediaTypes: readonly string[]
): Partial<DirectorSpendConfirmSettings> {
  const patch: Partial<DirectorSpendConfirmSettings> = {};
  for (const type of mediaTypes) {
    if (type === 'image') patch.skipImage = true;
    if (type === 'audio') patch.skipAudio = true;
    if (type === 'video') patch.skipVideo = true;
  }
  return patch;
}

/**
 * + 合计不超过高积分强制确认阈值。任一不满足 → 出确认卡。
 */
export function shouldAutoConfirmDirectorSpendQuote(
  quote: Pick<
    DirectorSpendQuote,
    'items' | 'totalCredits' | 'kind' | 'payload'
  >,
  settings: DirectorSpendConfirmSettings
): boolean {
  if (quote.kind !== 'spend') return false;
  if (!isDirectorSpendQuoteEstimable(quote)) return false;
  if (quote.totalCredits > settings.thresholdCredits) return false;
  const types = directorSpendQuoteMediaTypes(quote);
  return (
    types.length > 0 &&
    types.every(
      (type) =>
        (type === 'image' && settings.skipImage) ||
        (type === 'audio' && settings.skipAudio) ||
        (type === 'video' && settings.skipVideo)
    )
  );
}
