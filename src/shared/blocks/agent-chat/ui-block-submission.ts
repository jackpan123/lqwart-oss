/**
 * ```
 * { modelPromptText, displayText, resumePayload }
 * ```
 *
 *   `Action: xxx` 那一行单列出来当动作(`"Action: approve_script"` /
 *   `"Action: Confirm"`)。
 * - `displayText`:聊天流里显示给人看的那一句(`Approve` / `Looks good!`)。
 *   不给就取「去掉 Action 行之后的正文」,正文也空就取动作本身。
 * - `resumePayload`:**结构化**答案 —— `{action, values, text}`。上行走
 *   `{type:"tool_resume", payload, display_text}`,服务端不必再从自然语言里
 *   把「他到底选了哪一项」解析回来(解析必错,而这一步后面是真要花钱的)。
 *
 * 为什么放 blocks/ 而不是 contracts/:它是**纯函数**,两端都要用(卡片在
 * 客户端造、回合引擎在服务端读),而 contracts 只放形状。zod schema
 * `AgentUiBlockSubmission` 在 contracts/agent-chat.ts。
 *
 * ⚠️ 别在这里做 trim 之外的任何"清洗":`modelPromptText` 的换行结构就是
 * 契约的一部分,压掉换行 = 服务端解析不出 action。
 */
import type {
  AgentAskAnswer,
  AgentUiBlockSubmission,
} from '@/shared/contracts/agent-chat';

/**
 * 气泡文本的上限 —— 与发消息路由的 `text`(`z.string().max(4000)`)同一个数。
 * 契约层的 `AgentUiBlockSubmission.displayText` 也是这个上限。
 */
const DISPLAY_TEXT_MAX = 4000;

export interface UiBlockResumePayload {
  action?: string;
  values?: Record<string, string>;
  text?: string;
  [key: string]: unknown;
}

/**
 * - 空行跳过;
 * - 没有冒号、或冒号在行首(`i <= 0`)的整行进 `text`;
 * - 键小写等于 `action` 的进 `action`(**只留最后一条**),其余进 `values`。
 */
function parseResumePayload(modelPromptText: string): UiBlockResumePayload {
  let action: string | undefined;
  const values: Record<string, string> = {};
  const loose: string[] = [];

  for (const rawLine of modelPromptText.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const cut = line.indexOf(':');
    if (cut <= 0) {
      loose.push(line);
      continue;
    }
    const key = line.slice(0, cut).trim();
    const value = line.slice(cut + 1).trim();
    if (!key) {
      loose.push(line);
      continue;
    }
    if (key.toLowerCase() === 'action') action = value;
    else values[key] = value;
  }

  const payload: UiBlockResumePayload = {};
  if (action !== undefined) payload.action = action;
  if (Object.keys(values).length > 0) payload.values = values;
  if (loose.length > 0) payload.text = loose.join('\n');
  return payload;
}

/**
 * 造一份 ui_block 提交。`modelPromptText` 是给模型看的原文,
 * `opts.displayText` 是给人看的那一句(不给就自动推)。
 */
export function createUiBlockSubmission(
  modelPromptText: string,
  opts?: { displayText?: string }
): AgentUiBlockSubmission {
  const resumePayload = parseResumePayload(modelPromptText);
  /* 默认回显 = 去掉 Action 行与空行之后的正文;正文也空就退回动作本身*/
  const fallback =
    modelPromptText
      .split('\n')
      .filter((line) => !/^action\s*:/i.test(line.trim()) && line.trim() !== '')
      .join('\n') || (typeof resumePayload.action === 'string' ? resumePayload.action : '');
  /* 回显要塞进发消息路由的 text(4000 上限)。推出来的兜底可以很长
     (modelPromptText 契约上限 8000),不夹就会整条提交被 400 掉,而卡上
     什么都不显示 —— 用户只看到"点了没反应"。 */
  const display = opts?.displayText ?? fallback;
  return {
    modelPromptText,
    resumePayload,
    displayText:
      display.length > DISPLAY_TEXT_MAX
        ? `${display.slice(0, DISPLAY_TEXT_MAX - 1)}…`
        : display,
  };
}

/**
 * 模型看到的与人看到的是同一段 `Q: …\nA: …`,而结构化答案在 `resumePayload.answers`。
 *
 * 传进来的数组**只包含真答过的题** —— 跳过的题在卡里记成 `{skipped:true}`
 */
export function createAskQuestionsSubmission(
  answers: readonly AgentAskAnswer[]
): AgentUiBlockSubmission {
  /*
   * 我们的发消息路由要求 text 非空,而且**一句空话对模型毫无用处** ——
   * 明确告诉它"用户跳过了,自己拿默认值往下走",比让它对着空字符串猜好。
   */
  if (answers.length === 0) {
    return {
      modelPromptText:
        'The user skipped these questions. Pick sensible defaults, say what you chose in one line, and keep going.',
      displayText: 'Skipped',
      resumePayload: { answers: [], skipped: true },
    };
  }
  const text = answers
    .map((entry) => `Q: ${entry.question}\nA: ${entry.answer}`)
    .join('\n\n');
  return {
    modelPromptText: text,
    /*
     * 气泡文本要塞进发消息路由的 `text`(4000 上限)。**模型看的那份不截**
     * —— 截了就等于丢答案,而后面每一步都要花钱。满载的一张卡(6 题 ×
     * 300 字问题 + 500 字自定义答案)真的会越线。
     */
    displayText: text.length > DISPLAY_TEXT_MAX
      ? `${text.slice(0, DISPLAY_TEXT_MAX - 1)}…`
      : text,
    resumePayload: { answers: [...answers] },
  };
}

export function isUiBlockSubmission(
  value: unknown
): value is AgentUiBlockSubmission {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.modelPromptText === 'string' &&
    typeof candidate.displayText === 'string' &&
    typeof candidate.resumePayload === 'object' &&
    candidate.resumePayload !== null
  );
}

/**
 * 调用方因此可以一路传字符串,不必每处都记得包一层。
 */
export function normalizeUiBlockSubmission(
  value: string | AgentUiBlockSubmission
): AgentUiBlockSubmission {
  return isUiBlockSubmission(value) ? value : createUiBlockSubmission(value);
}
