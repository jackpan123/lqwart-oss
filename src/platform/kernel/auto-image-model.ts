export type AutoImageCandidate = {
  id: string;
  live: boolean;
  uniquelyRoutable: boolean;
  /**
   * 每张现行价(积分)。只在给了 `budgetCredits` 时参与决策;没标价的候选
   * 视同「买得起」,与引入前行为一致。
   */
  credits?: number;
};

export type AutoImageSelectOptions = {
  /**
   * 每张的预算(积分)。所选模型超预算时,在「买得起」的子集上重跑同一套
   * 规则;子集为空则保留原选择,让内核诚实地回 insufficient_credits。
   * 2026-09-15 上线就绪度实测:见面礼 40 分,而 Auto 与默认落地模型都是
   * 89 分的 nano-banana-2,新用户首单必被拒 —— 这层回落让「Auto」在余额
   * 有限时仍然出得了图。非有限数 / 负数视同不给预算。
   */
  budgetCredits?: number;
};

const RULES = [
  {
    // 开源权重版 Qwen Image(fal 托管;qwen-image-plus 商用档的名录替代位)
    // ——中文/书法场景仍是 qwen 系的强项。
    id: 'qwen-image',
    words: /[㐀-鿿]|\b(calligraphy|chinese)\b/i,
    score: 45,
  },
  {
    id: 'gpt-image-2',
    words: /\b(text|headline|logo|typography|label|poster|infographic)\b/i,
    score: 40,
  },
  {
    id: 'gemini-3.1-flash-image',
    words: /\b(photo|photograph|cinematic|landscape|portrait)\b/i,
    score: 30,
  },
] as const;

const DEFAULT_ORDER = [
  'gemini-3.1-flash-image',
  'gpt-image-2',
  'qwen-image',
] as const;

export class AutoModelUnavailableError extends Error {
  constructor() {
    super('no eligible image model is available for Auto');
    this.name = 'AutoModelUnavailableError';
  }
}

const isEligible = (candidate: AutoImageCandidate) =>
  candidate.live && candidate.uniquelyRoutable;

/** 规则词表 → 默认顺序 → 候选池首位;池空回 undefined。 */
function pickByRules(
  prompt: string,
  candidates: readonly AutoImageCandidate[]
): string | undefined {
  const available = new Set(
    candidates.filter(isEligible).map((candidate) => candidate.id)
  );
  const scored = RULES.filter(
    (rule) => available.has(rule.id) && rule.words.test(prompt)
  ).sort((a, b) => b.score - a.score);
  return (
    scored[0]?.id ??
    DEFAULT_ORDER.find((id) => available.has(id)) ??
    candidates.find(isEligible)?.id
  );
}

export function selectAutoImageModel(
  prompt: string,
  candidates: readonly AutoImageCandidate[],
  options: AutoImageSelectOptions = {}
): string {
  const selected = pickByRules(prompt, candidates);
  if (!selected) throw new AutoModelUnavailableError();

  const budget = options.budgetCredits;
  if (typeof budget !== 'number' || !Number.isFinite(budget) || budget < 0) {
    return selected;
  }
  const selectedCredits = candidates.find(
    (candidate) => candidate.id === selected
  )?.credits;
  if (typeof selectedCredits !== 'number' || selectedCredits <= budget) {
    return selected;
  }
  // 超预算:在买得起的子集上重跑同一套规则(子集保持目录顺序)。
  const affordable = candidates.filter(
    (candidate) =>
      isEligible(candidate) &&
      typeof candidate.credits === 'number' &&
      candidate.credits <= budget
  );
  return pickByRules(prompt, affordable) ?? selected;
}
