/**
 * agent 对话计费(P4c;2026-08-31 从 director-agent-billing.ts 泛化,与
 * Agent Ori 共用):按回合 token 用量扣积分(owner 拍板纯积分、不做墙)。
 *
 * 扣账走 consumeCredits(FIFO 核销授予行)—— 与内核余额检查天然一致
 * (内核看的就是授予行的 remaining_credits)。scene 由调用方给,一个
 * agent 域一个专属词(Director: 'director_agent'),流水读面按它白名单
 * 展示,绝不与内核 reservation 行双显。
 *
 * 费率推导(2026-08-26 定口径,2026-10-23 按模型分表):
 * - 锚:1 分 = $0.0028286(迁移 0052 面额对齐);全目录 75% 毛利公约
 *   (0049)即 计价 = 成本 × 4。
 * - 每个大脑按其 OpenRouter 公开价($/M 输入、$/M 输出)单独折算:
 *   每 token 分数 = 价 × 4 ÷ 0.0028286。此前全模型共用 Sonnet 档一口价,
 *   选 Opus 时毛利被压薄、选便宜模型的用户多付。
 * - 改价 = 改 contracts/agent-chat.ts 里 AGENT_BRAIN_MODELS 的 price(仍是代码常量,不是
 *   model_price 注册表数据 —— 已知的临时态)。
 */
import 'server-only';

import {
  AGENT_BRAIN_MODELS,
  resolveAgentBrainModelId,
} from '@/shared/contracts/agent-chat';

import { consumeCredits, getCreditSummary } from './credit';

/** 1 积分的美元面额(迁移 0052)。 */
const USD_PER_CREDIT = 0.0028286;
/** 计价 = 成本 × 4(0049 的 75% 毛利公约)。 */
const PRICE_MARKUP = 4;

export interface AgentTokenRates {
  creditsPerInputToken: number;
  creditsPerOutputToken: number;
}

/**
 * 大脑 id → 每 token 积分。旧 id 先映射到同槽新模型;表里没有的 id
 * fail-closed 按全表最贵的一档收,宁可多收也不让未知模型白跑。
 */
export function agentTokenRates(agentModel: string): AgentTokenRates {
  const id = resolveAgentBrainModelId(agentModel);
  const price = (
    AGENT_BRAIN_MODELS.find((m) => m.id === id) ??
    AGENT_BRAIN_MODELS.reduce((a, b) =>
      b.price.input + b.price.output > a.price.input + a.price.output ? b : a
    )
  ).price;
  const perToken = (usdPerMillion: number) =>
    (usdPerMillion / 1_000_000) * (PRICE_MARKUP / USD_PER_CREDIT);
  return {
    creditsPerInputToken: perToken(price.input),
    creditsPerOutputToken: perToken(price.output),
  };
}

/**
 * 回合成功但 usage 缺失(上游没回)时的兜底价 —— fail-closed 收一口
 * 中档回合的价,而不是免费(billableSeconds 缺 duration 回 30s 同款哲学)。
 */
export const AGENT_TURN_FALLBACK_CREDITS = 40;

/**
 * 发消息前的余额软闸(**可用额**口径 = 余额 − HELD):低于它直接拒回合。
 *
 * 下限纪律不变:软闸**必须 ≥ 兜底价**,否则会造出「放进回合却扣不满」的
 * 常态(资金审查实锤,原 25 就是这么翻的车)。
 *
 * 取值从兜底价(40)提到 200(GAP-1):agent 装上手之后,一个自主回合起手
 * 就要下单出图/拍片,40 分进来只会在第一次 submitJob 上 402 —— 用户看到的
 * 是一串「余额不足」的工具失败,而不是一句「你的额度做不了这条片子」。
 * 门槛抬到 200 让「进得来的回合至少买得起一张图」,买不起整条片子的情形
 * 由 agent 自己读 credits.available 后如实相告(system prompt 有此纪律)。
 */
export const AGENT_TURN_MIN_CREDITS = 200;

export interface AgentUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}

/** 纯函数:usage × 该大脑的费率 → 应扣分数(向上取整,至少 1)。 */
export function creditsForAgentUsage(
  usage: AgentUsage | null,
  agentModel: string
): number {
  if (
    !usage ||
    (typeof usage.inputTokens !== 'number' &&
      typeof usage.outputTokens !== 'number')
  ) {
    return AGENT_TURN_FALLBACK_CREDITS;
  }
  const input = typeof usage.inputTokens === 'number' ? usage.inputTokens : 0;
  const output =
    typeof usage.outputTokens === 'number' ? usage.outputTokens : 0;
  const rates = agentTokenRates(agentModel);
  return Math.max(
    1,
    Math.ceil(
      input * rates.creditsPerInputToken + output * rates.creditsPerOutputToken
    )
  );
}

/**
 * 回合收尾扣账(资金审查两条实锤后的口径):
 * - 上限夹到**可用额**(余额 − HELD):在途生成的保证金不许被直扣侵蚀,
 *   否则内核 capture 核销不满记 shortfall = 平台白送;
 * - 可用额不够回合价时**部分核销清到零**(而不是整笔放弃):余额停在
 *   [软闸, 回合价) 区间的账户若分文不扣,就是可无限重复的免费回合。
 * 夹取与核销之间的窄竞态(读后又有新 hold/新消费)由 consumeCredits 的
 * 欠额校验兜底 —— 核销不满即回滚,本函数按 charged:false 记痕。
 */
export async function chargeAgentTurn(params: {
  userId: string;
  sessionId: string;
  /** 积分流水的场景词,一个 agent 域一个(Director: 'director_agent')。 */
  scene: string;
  /** 流水描述;部分核销时自动追加 ' (partial)'。 */
  description: string;
  usage: AgentUsage | null;
  /** 本回合用的大脑 id —— 决定费率,并落进流水 metadata。 */
  agentModel: string;
  /** 落进流水 metadata 的域字段(Director: {storyId})。 */
  metadata?: Record<string, unknown>;
  /** Remaining allowance for a production with an explicit spending limit. */
  maxCredits?: number;
}): Promise<{ credits: number; charged: boolean }> {
  const credits = creditsForAgentUsage(params.usage, params.agentModel);
  try {
    const summary = await getCreditSummary(params.userId);
    const available = Math.max(0, summary.availableCredits);
    const toCharge = Math.min(
      credits,
      available,
      Math.max(0, params.maxCredits ?? credits)
    );
    if (toCharge <= 0) {
      console.error('[agent-turn-billing] nothing chargeable', {
        scene: params.scene,
        userId: params.userId,
        credits,
        available,
      });
      return {
        credits: params.maxCredits !== undefined ? 0 : credits,
        charged: false,
      };
    }
    await consumeCredits({
      userId: params.userId,
      credits: toCharge,
      scene: params.scene,
      description:
        toCharge === credits
          ? params.description
          : `${params.description} (partial)`,
      metadata: JSON.stringify({
        sessionId: params.sessionId,
        ...(params.metadata ?? {}),
        agentModel: resolveAgentBrainModelId(params.agentModel),
        billedCredits: credits,
        chargedCredits: toCharge,
        inputTokens: params.usage?.inputTokens ?? null,
        outputTokens: params.usage?.outputTokens ?? null,
      }),
    });
    return {
      credits: params.maxCredits !== undefined ? toCharge : credits,
      charged: toCharge === credits,
    };
  } catch (err) {
    console.error('[agent-turn-billing] charge failed', err);
    return {
      credits: params.maxCredits !== undefined ? 0 : credits,
      charged: false,
    };
  }
}
