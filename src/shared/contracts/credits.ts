/**
 * 积分读面契约（W2 契约冻结 PR；积分 reservation UI 轨与 BFF 共用）。
 *
 * 三口径:
 *   balance   = ACTIVE grant 总和（既有 getRemainingCredits 口径）
 *   held      = state='HELD' 的 credit_reservation 总和（生成中冻结）
 *   available = balance − held（用户可花的数,余额 UI 展示这个）
 *
 * reservation 三态 HELD/CAPTURED/RELEASED 由 kernel money trigger 保守恒;
 * 本契约只描述读面,永不做扣减语义。
 */
import { z } from 'zod';

export const CreditSummary = z.object({
  balanceCredits: z.number().int(),
  heldCredits: z.number().int().nonnegative(),
  availableCredits: z.number().int(),
});
export type CreditSummary = z.infer<typeof CreditSummary>;

export const ReservationView = z.object({
  id: z.string(),
  jobId: z.string().nullable(),
  credits: z.number().int(),
  state: z.string(), // HELD | CAPTURED | RELEASED（权威值域在 kernel schema）
  createdAt: z.union([z.string(), z.number(), z.date()]),
});
export type ReservationView = z.infer<typeof ReservationView>;

// 流水弹窗行。
// spent/refunded 源自 credit_reservation(CAPTURED/REVERSED)+job 归因;
// granted 源自 credit grant 行。credits 恒为正,方向由 kind 表达。
export const CreditLedgerEntry = z.object({
  id: z.string(),
  kind: z.enum(['spent', 'granted', 'refunded']),
  credits: z.number().int(),
  createdAt: z.union([z.string(), z.number(), z.date()]),
  capability: z.string().nullable(), // e.g. image.t2i — 行图标按前缀映射
  modelId: z.string().nullable(), // canonical model id — 行标题兜底
  // canonical_model.display_name(如「Kling 2.6」)— 行标题优先用它;
  // grant / 直扣行与老数据为 null。
  modelName: z.string().nullable().default(null),
  scene: z.string().nullable(), // grant 场景: payment/subscription/renewal/gift/reward
  description: z.string().nullable(), // grant 描述兜底
});
export type CreditLedgerEntry = z.infer<typeof CreditLedgerEntry>;

export const CreditLedgerPage = z.object({
  items: z.array(CreditLedgerEntry),
  nextCursor: z.string().nullable(), // ISO createdAt 游标;null=到底
});
export type CreditLedgerPage = z.infer<typeof CreditLedgerPage>;
