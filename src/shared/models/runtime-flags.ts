/**
 * 暗发布闸的**服务端取数** —— 把 config 表里的三行 + 当前会话的用户 id 喂给纯
 * 判定(`@/platform/runtime/feature-flags`),回一个 `{enabled, decisions}`。
 *
 * 这个文件刻意只做「取数 + 转交」,一条判定规则都不写:判据在两处各写一遍,
 * 两处就会各自漂,而漂出来的差异表现为「页面按新运行时渲染、提交时按旧的
 * 校验」——没有报错。
 *
 * ## 三条纪律
 *
 * - **不缓存。** 不走 `getConfigs()`(那是 1 小时 `unstable_cache`)。灰度闸的
 *   意义在于「关掉之后立刻关掉」:出事时运维执行 `--disable-workbench`,不能
 *   再等一小时缓存过期,更不能因为闸的判定被 per-user 的请求共享缓存而把
 *   某个人的开态发给别人。一条 `where name in (…)` 的查询,三行,值得。
 * - **一条查询。** 三个行名一次要齐 —— 分三次读会读到不同瞬间的库态,
 *   「定义面开了、工具面刚被关」这种半开组合最难复现。
 * - **失败一律关。** 库炸、会话查询炸,一律回 `{enabled:false, decisions:[]}`
 *   而不是往上抛:Task 10 的页面拿它决定「新面还是 legacy 面」,抛上去会把
 *   一个本来能用 legacy 渲染的页面变成 500。这里也**不打印用户 id** ——
 *   日志会进第三方 sink。
 **/
import 'server-only';

import { inArray } from 'drizzle-orm';
import {
  resolveRuntimeFlags,
  runtimeToolWorkbenchFlag,
  type RuntimeFlagConfigReader,
  type RuntimeFlagDecision,
  type RuntimeFlagName,
} from '@/platform/runtime/feature-flags';

import { db } from '@/core/db';
import { config } from '@/config/db/schema';
import { getUserInfo } from '@/shared/models/user';

/** 一期暗发布只有这一个面;字面量类型 = 拼错工具名在编译期就红。 */
export type RuntimeWorkbenchToolId = 'create-video';

export interface RuntimeWorkbenchGate {
  enabled: boolean;
  /** 逐 flag 的判定与理由;失败兜底时为空数组。 */
  decisions: RuntimeFlagDecision[];
}

const CLOSED: RuntimeWorkbenchGate = { enabled: false, decisions: [] };

/** 注入给纯判定的取数口:一次 select,行名由判定层给全。 */
const readConfigs: RuntimeFlagConfigReader = async (names) => {
  const rows: { name: string; value: string | null }[] = await db()
    .select({ name: config.name, value: config.value })
    .from(config)
    .where(inArray(config.name, [...names]));

  const found = new Map<string, string>();
  for (const row of rows) {
    // value 可空(建表时就没 NOT NULL)。NULL 等同于「没登记」——
    // 当成空串会被判成 unknown_mode,理由对不上真实原因。
    if (row.value !== null) found.set(row.name, row.value);
  }
  return found;
};

/**
 * 当前请求能不能看新运行时工作台。**两面 flag 都 enabled 才算开**:
 * `definition_runtime_v2` 是「新定义链路总闸」,`tool_workbench_v2:{tool}` 是
 * 「这一个面」。少了总闸,单个面的开关就会在别的面还没准备好时把整条链带出来。
 */
export async function getCurrentRuntimeWorkbenchGate(
  toolId: RuntimeWorkbenchToolId
): Promise<RuntimeWorkbenchGate> {
  const names: RuntimeFlagName[] = [
    'definition_runtime_v2',
    runtimeToolWorkbenchFlag(toolId),
  ];

  try {
    const user = await getUserInfo();
    /*
     * 空串/纯空白的 id 一律当「没有用户」。判定层拿到它会去名单里比对,而
     * 名单是运维手填的 JSON —— 一条 `""` 或 `" "` 混进去,就会把「会话里没有
     * 可用身份」的人当成名单内的人放行,理由还写着 `allowlisted`。判定层不认
     * 识「空身份」这个概念,所以在这里就归一掉。
     */
    const userId = user?.id?.trim() || null;
    const resolved = await resolveRuntimeFlags(readConfigs, names, {
      userId,
      phase: 'dark',
    });
    const decisions = [...resolved.values()];
    return {
      /*
       * `every` 在空数组上回 true —— 少了 `length > 0` 这一条,哪天有人把
       * names 改成动态拼的、拼空了,闸就会安静地全开。
       */
      enabled:
        decisions.length > 0 &&
        decisions.length === names.length &&
        decisions.every((decision) => decision.enabled),
      decisions,
    };
  } catch (error) {
    // 只记错误摘要:这条链路上唯一的敏感物是用户 id,而它不在任何一层的
    // 错误消息里(查询参数是三个行名)。仍然只取 message,不整个 error 转储。
    console.error(
      '[runtime-flags] gate lookup failed, falling back to closed:',
      error instanceof Error ? error.message : 'unknown error'
    );
    return CLOSED;
  }
}
