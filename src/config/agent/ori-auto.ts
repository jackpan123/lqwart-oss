/**
 * Agent Ori 的 Auto 模式(「Run to the end」)常量与钱闸(批⑤)。
 *
 * 下单那一刻扣。我们把下单放在**服务端回合内**(关标签页也不丢单),代价是
 * 「下单的与收费的是同一个回合」—— 于是在下单前必须多两道闸,否则会重演
 * director-media-tools 头注第 5 条那个「白送回合」:单下了、余额清零、
 * 回合自己的 token 费被夹成 0。
 *
 * 本文件不 import `server-only`:`autoGate` 是纯函数,要能直接进单测。
 */
import type { OriGenerationMediaType } from '@/shared/contracts/ori';

/**
 * 单次自动下单的上限(积分)。
 *
 * 取值:视频面每秒 160–266 分(Seedance 2.0 Normal 200/秒、LTX 2.5 ≈ 195/秒),
 * 一支 20s 的 LTX 2.5 ≈ 3,900 —— 4000 刚好放得下「一支长视频」,而一次
 * 8 张 4K 出图(≈ 1,000)远在线内。超过它的单不是不能做,是**不该在没人
 * 看一眼的情况下做**:退回普通确认卡,由人点。
 */
export const ORI_AUTO_MAX_CREDITS_PER_RUN = 4000;

/**
 * 一条用户消息下 Auto 收尾最多接力几棒。
 *
 * 必须 < AGENT_MAX_AUTO_HOPS(24,契约层的总闸):Ori 的接力只干一件事
 * (等一单出图 → 收尾),一支 5 分钟的视频 ≈ 30s × 10 棒,16 已经是余量;
 * 到顶就放弃收尾(砖自己会出图),不能让一单卡住的作业把接力烧到总闸。
 */
export const ORI_AUTO_MAX_HOPS = 16;

/**
 * 接力棒内等作业的预算。CF Workers 流式响应 ~65s 被掐是生产实锤(#409),
 * 一棒只等 40s,再加回合尾巴的保留时间(收尾 LLM + 计费)仍在安全线内。
 */
export const ORI_AUTO_FOLLOW_UP_WAIT_MS = 40_000;

/**
 * 首棒的接力间隔:下单那一回合结束后,客户端睡够这么久再发第一棒。
 *
 * 按媒体类型分:图片 15s 内多半已经出了;视频/世界动辄两三分钟,贴着发
 * 只会让那一棒空等 40s 再挂一次 —— 白占一次 invocation。
 */
export const ORI_AUTO_RESUME_MS: Record<OriGenerationMediaType, number> = {
  image: 15_000,
  audio: 20_000,
  video: 45_000,
  world: 45_000,
};

export type OriAutoGateResult =
  | { ok: true }
  | { ok: false; reason: 'insufficient_credits' | 'over_limit' };

/**
 * 自动下单前的两道钱闸(纯函数)。
 *
 * 1. `availableCredits − credits ≥ reserve`:可用额(余额 − HELD)扣掉这一单
 *    后还得剩下回合自己的 token 费头寸(AGENT_TURN_MIN_CREDITS);
 * 2. `credits ≤ limit`:单次自动下单上限。
 *
 * 两道都 fail-closed:任何一个入参不是有限数就按**对应那一道拦下** ——
 * 算不出余额等于不知道够不够(insufficient_credits),算不出价等于不知道
 * 超不超限(over_limit)。顺序先余额后上限:两道都不过时,「余额不够」才是
 * 用户真正要处理的那件事(超限只要点一下确认就能跑)。
 */
export function autoGate(input: {
  /** 这一单的价(积分)。 */
  credits: number;
  /** 可用额 = 余额 − HELD。 */
  availableCredits: number;
  /** 下单后必须留下的头寸(回合 token 费)。 */
  reserve: number;
  /** 单次自动下单上限。 */
  limit: number;
}): OriAutoGateResult {
  const { credits, availableCredits, reserve, limit } = input;
  const priceValid = Number.isFinite(credits) && credits >= 0;
  const balanceValid = Number.isFinite(availableCredits);
  const reserveValid = Number.isFinite(reserve) && reserve >= 0;
  const limitValid = Number.isFinite(limit) && limit >= 0;

  /* 价都不成形就没法比余额,先按「超限」拦(见头注的 fail-closed 归属)。 */
  if (!priceValid) return { ok: false, reason: 'over_limit' };
  if (!balanceValid || !reserveValid) {
    return { ok: false, reason: 'insufficient_credits' };
  }
  if (availableCredits - credits < reserve) {
    return { ok: false, reason: 'insufficient_credits' };
  }
  if (!limitValid || credits > limit) {
    return { ok: false, reason: 'over_limit' };
  }
  return { ok: true };
}
