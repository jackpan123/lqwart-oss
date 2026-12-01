/**
 * 暗发布队列的**纯判定** —— 「这一面新运行时,此刻对这个人开不开」。
 *
 * 三条设计约束,每一条都有对应的事故形态:
 *
 * 1. **纯函数 + 注入 reader**。判据不认 cookie、不认 query、不认 header、不认
 *    env:那些全是客户端能摆布的东西,任何一条参与判定,「暗发布」就等于
 *    「谁知道参数谁就能进」。行位只从服务端读到的 config 表来,读法由调用方注入
 *    (生产是一条 SQL,测试是一张假表),判定规则只有这一份。
 * 2. **每条岔路都往关的方向倒**,而且**理由各不相同**。行位缺失、值写错、名单是
 *    坏 JSON、名单不是字符串数组、没有登录用户、用户不在名单 —— 全部 disabled。
 *    理由字段是运维唯一的诊断面:统一回 `false` 时,「忘了写 allowlist 行」和
 *    「这个人没登录」在生产上长得一模一样,只能靠猜。
 * 3. **`on` 在暗发布阶段不是「对全网开」而是拒绝**(reason `public_on_in_dark`)。
 *    误把一行写成 `on` 是最容易发生的运维手滑,而它的后果是全网切到未验证的
 *    运行时。要真开公开档,得由调用方显式传 `phase:'public'` —— 那是一次代码
 *    改动,会过 review,不是 psql 里的一行 UPDATE。
 *
 * 放行只有两条路径:`allowlist` + 用户在名单(`allowlisted`),或
 * `phase:'public'` 下的 `on`(`on`)。
 */

/**
 * 已登记的 flag 行名。`config.name` 就是这个字符串,一字不差 —— 中间不再有
 * 「逻辑名 → 行名」的映射表,否则改一处漏一处的结果是 flag 静默失效(读不到行
 * = missing = 关),没有任何报错。
 *
 * 后四条(pricing / membership / unlimited / model_acceptance)本轮不消费,先把
 * 命名占住:这几个面陆续接线时,名字应当来自同一处而不是各自现编。
 */
export type RuntimeFlagName =
  | 'definition_runtime_v2'
  | 'pricing_engine_v2'
  | 'membership_catalog_v2'
  | 'unlimited_policy_v2'
  | `tool_workbench_v2:${string}`
  | `model_acceptance:${string}:${string}`;

export type RuntimeFlagMode = 'off' | 'allowlist' | 'on';

const MODES: readonly string[] = ['off', 'allowlist', 'on'];

/**
 * 名单行:JSON 字符串数组的用户 id。放在 config 表而不是每个 flag 各带一份
 * 名单 —— 灰度队列是一个人群概念,分散登记会漂成「定义面放了他、工具面没放」。
 */
export const RUNTIME_ALLOWLIST_CONFIG_NAME = 'runtime_v2.allow_user_ids';

export type RuntimeFlagReason =
  /* 放行 */
  | 'allowlisted'
  | 'on'
  /* 拦下 */
  | 'missing'
  | 'unknown_mode'
  | 'off'
  | 'malformed'
  | 'no_user'
  | 'not_in_allowlist'
  | 'public_on_in_dark';

export interface RuntimeFlagDecision {
  name: RuntimeFlagName;
  /** 认得出的三档之一;行位缺失或值写错时为 null(不把坏值转出去)。 */
  mode: RuntimeFlagMode | null;
  enabled: boolean;
  reason: RuntimeFlagReason;
}

export interface RuntimeFlagContext {
  /** 服务端会话里的用户 id;未登录传 null。**不接受来自请求参数的 id。** */
  userId: string | null;
  /** 本轮是暗发布(`dark`)还是已公开(`public`)。 */
  phase: 'dark' | 'public';
}

/** 一次读齐这些行名,回「表里真有的那些」。缺行 = 不在 map 里。 */
export type RuntimeFlagConfigReader = (
  names: readonly string[]
) => Promise<ReadonlyMap<string, string>>;

/** `tool_workbench_v2:{toolId}` —— 行名的唯一拼法。 */
export function runtimeToolWorkbenchFlag(toolId: string): RuntimeFlagName {
  return `tool_workbench_v2:${toolId}`;
}

type Allowlist =
  | { ok: true; ids: ReadonlySet<string> }
  | { ok: false }; // 行缺失、非 JSON、非数组、含非字符串 —— 对判定是同一件事:不可信

function parseAllowlist(raw: string | undefined): Allowlist {
  if (raw === undefined) return { ok: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false };
  }
  if (!Array.isArray(parsed)) return { ok: false };
  if (!parsed.every((entry) => typeof entry === 'string')) return { ok: false };
  return { ok: true, ids: new Set(parsed as string[]) };
}

function decide(
  name: RuntimeFlagName,
  raw: string | undefined,
  allowlist: Allowlist,
  context: RuntimeFlagContext
): RuntimeFlagDecision {
  if (raw === undefined) {
    return { name, mode: null, enabled: false, reason: 'missing' };
  }
  if (!MODES.includes(raw)) {
    return { name, mode: null, enabled: false, reason: 'unknown_mode' };
  }
  const mode = raw as RuntimeFlagMode;

  if (mode === 'off') {
    return { name, mode, enabled: false, reason: 'off' };
  }

  if (mode === 'allowlist') {
    // 名单不可信 → 谁都不放。这里若「解析失败就当空名单」,行为是一样的关;
    // 但理由会变成 not_in_allowlist,运维会去查用户而不是去查那一行坏 JSON。
    if (!allowlist.ok) {
      return { name, mode, enabled: false, reason: 'malformed' };
    }
    if (context.userId === null) {
      return { name, mode, enabled: false, reason: 'no_user' };
    }
    if (!allowlist.ids.has(context.userId)) {
      return { name, mode, enabled: false, reason: 'not_in_allowlist' };
    }
    return { name, mode, enabled: true, reason: 'allowlisted' };
  }

  // mode === 'on'
  if (context.phase === 'dark') {
    return { name, mode, enabled: false, reason: 'public_on_in_dark' };
  }
  return { name, mode, enabled: true, reason: 'on' };
}

/**
 * 解析一组 flag。**reader 只被调一次**(所有 flag 行名 + 名单行一次要齐):
 * 一个页面请求里为每个 flag 各发一条查询,既多花 RTT,又可能读到不同瞬间的
 * 库态 —— 半开半关的组合正是最难复现的那种 bug。
 *
 * 回的 Map 保持 `names` 的顺序,调用方据此拼诊断面。
 */
export async function resolveRuntimeFlags(
  readConfigs: RuntimeFlagConfigReader,
  names: readonly RuntimeFlagName[],
  context: RuntimeFlagContext
): Promise<Map<RuntimeFlagName, RuntimeFlagDecision>> {
  const wanted = [...new Set<string>(names)];
  if (!wanted.includes(RUNTIME_ALLOWLIST_CONFIG_NAME)) {
    wanted.push(RUNTIME_ALLOWLIST_CONFIG_NAME);
  }

  const rows = await readConfigs(wanted);
  const allowlist = parseAllowlist(rows.get(RUNTIME_ALLOWLIST_CONFIG_NAME));

  const decisions = new Map<RuntimeFlagName, RuntimeFlagDecision>();
  for (const name of names) {
    decisions.set(name, decide(name, rows.get(name), allowlist, context));
  }
  return decisions;
}
