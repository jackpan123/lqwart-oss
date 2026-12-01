/**
 * 暗发布开关(运维用)—— 把新运行时对**一个人**打开、或者一键关回去。
 *
 * 这是唯一能改灰度队列的入口,所以它按「只允许一件事」设计:
 *
 * - **一次恰好一个动作**。`--enable-workbench` / `--disable-workbench` /
 *   `--pricing-shadow=on|off`,多一个、少一个、不认识的参数全部拒,而且在**碰库
 *   之前**就拒。
 * - **没有「对全网打开」的入口**。三档里的 `on` 这个脚本根本不写:暗发布期把
 *   flag 置 `on` 只可能是误操作(而且纯判定层在 `phase:'dark'` 下也会拒绝它,
 *   见 feature-flags.ts)。真要公开是一次代码改动,过 review。
 * - **写序固定**,而且一个事务写完:开的时候先写名单再开 flag,关的时候先关
 *   工具面再关定义面。任何一刻被读到,库态都不会是「flag 开了、名单还没写」
 *   那种半态 —— 那一瞬间的读者会拿到 `malformed`(判定层兜住了,但没必要制造)。
 * - **只打印行名**,不打印用户 id、不打印写进去的值。运维会把输出整段贴进
 *   工单;canary 的用户 id 不该从那里外流。
 *
 * ## 用法
 *
 *   # 把 RUNTIME_CANARY_USER_ID 放进灰度名单并开两面 flag
 *   RUNTIME_CANARY_USER_ID=<uuid> npx tsx scripts/runtime/configure-dark-runtime.ts --enable-workbench
 *
 *   # 出事就关(名单行不动,下次开不用重填)
 *   npx tsx scripts/runtime/configure-dark-runtime.ts --disable-workbench
 *
 *   # 影子计价开关
 *   npx tsx scripts/runtime/configure-dark-runtime.ts --pricing-shadow=on
 *
 * ⚠️ 读 `DATABASE_URL`。`tsx scripts/with-env.ts` 默认加载 `.env`,那是**生产
 * Supabase**。
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  runtimeToolWorkbenchFlag,
  RUNTIME_ALLOWLIST_CONFIG_NAME,
} from '@/platform/runtime/feature-flags';

export type RuntimeConfigWrite = { name: string; value: string };

/** 一期暗发布只有这一个面。 */
const WORKBENCH_TOOL_ID = 'create-video';
const DEFINITION_FLAG = 'definition_runtime_v2';
const PRICING_SHADOW_FLAG = 'kernel.pricing_shadow_v2';
const CANARY_ENV_NAME = 'RUNTIME_CANARY_USER_ID';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 错误消息里只出现参数名与开关名 —— 任何来自 argv/env 的值都不回显。 */
const USAGE = [
  '用法(一次恰好一个动作):',
  `  --enable-workbench       读 ${CANARY_ENV_NAME},放进灰度名单并把两面 flag 置 allowlist`,
  '  --disable-workbench      两面 flag 置 off(名单行保留)',
  '  --pricing-shadow=on|off  影子计价开关',
].join('\n');

type RuntimeConfigAction =
  | { kind: 'enable-workbench' }
  | { kind: 'disable-workbench' }
  | { kind: 'pricing-shadow'; value: 'on' | 'off' };

function fail(reason: string): never {
  throw new Error(`${reason}\n\n${USAGE}`);
}

function parseAction(argv: readonly string[]): RuntimeConfigAction {
  const actions: RuntimeConfigAction[] = [];

  for (const argument of argv) {
    if (argument === '--enable-workbench') {
      actions.push({ kind: 'enable-workbench' });
      continue;
    }
    if (argument === '--disable-workbench') {
      actions.push({ kind: 'disable-workbench' });
      continue;
    }
    if (argument === '--pricing-shadow' || argument.startsWith('--pricing-shadow=')) {
      const value = argument.slice('--pricing-shadow='.length);
      if (value !== 'on' && value !== 'off') {
        fail('--pricing-shadow 只收 on 或 off。');
      }
      actions.push({ kind: 'pricing-shadow', value });
      continue;
    }
    /*
     * 不回显这个参数的内容:运维可能把用户 id 直接敲进命令行,而报错会被整段
     * 转贴。认不出就是认不出,USAGE 已经把合法形态列全了。
     */
    fail('有不认识的参数(注意:动作参数不接受 =value 形式)。');
  }

  if (actions.length === 0) fail('没有指定动作。');
  if (actions.length > 1) fail('一次只能执行一个动作。');
  return actions[0];
}

/**
 * 纯解析:argv + env → 要 upsert 的行(**已按写入顺序排好**)。
 * 不碰库、不读 process,便于逐条测边界。
 */
export function buildRuntimeConfigWrites(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>
): RuntimeConfigWrite[] {
  const action = parseAction(argv);
  const toolFlag = runtimeToolWorkbenchFlag(WORKBENCH_TOOL_ID);

  if (action.kind === 'enable-workbench') {
    const canary = (env[CANARY_ENV_NAME] ?? '').trim();
    if (!UUID.test(canary)) {
      // 不回显收到的值:它要么是真 id,要么是被误贴进来的别的东西。
      fail(`${CANARY_ENV_NAME} 缺失或不是 UUID。`);
    }
    return [
      // 名单在前:flag 先开、名单后到会有一瞬间判成 malformed。
      { name: RUNTIME_ALLOWLIST_CONFIG_NAME, value: JSON.stringify([canary]) },
      { name: DEFINITION_FLAG, value: 'allowlist' },
      { name: toolFlag, value: 'allowlist' },
    ];
  }

  if (action.kind === 'disable-workbench') {
    // 先关工具面(用户实际看到的那一面),再关总闸。名单行不动:
    // 下次开不用重填,而且名单本身不放行任何东西(得配 allowlist 模式)。
    return [
      { name: toolFlag, value: 'off' },
      { name: DEFINITION_FLAG, value: 'off' },
    ];
  }

  return [{ name: PRICING_SHADOW_FLAG, value: action.value }];
}

/**
 * 事务句柄上**这个脚本用得着的那一小块**(与 scripts/release/
 * record-migration-release.ts 里那份同形,两个脚本写的是同一张表)。
 *
 * `db()` 在本仓库里恒返回 `any`(src/core/db/index.ts 有说明:收窄它要整仓改
 * `key`、把 `set` 写成 `values`,编译期一声不吭,只有在真去写库那一刻才炸,
 * 而这个脚本的每一次执行都是对着生产库跑的。所以按结构声明一个最小接口:
 * 字段名与形状被钉住,又不必去拼 drizzle 那一串驱动/schema 泛型。
 */
interface ConfigUpsertTx {
  insert(table: unknown): {
    values(row: { name: string; value: string }): {
      onConflictDoUpdate(spec: {
        target: unknown;
        set: { value: string };
      }): Promise<unknown>;
    };
  };
}

async function main(argv: readonly string[]): Promise<number> {
  let writes: RuntimeConfigWrite[];
  try {
    writes = buildRuntimeConfigWrites(argv, process.env);
  } catch (error) {
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  if (!process.env.DATABASE_URL) {
    console.error(
      '❌ DATABASE_URL missing — run in a shell that exports it or via `tsx scripts/with-env.ts npx tsx scripts/runtime/configure-dark-runtime.ts …`'
    );
    return 1;
  }

  // 动态 import:参数与 DATABASE_URL 都过了才把驱动拉进来,
  // 也让测试 import 这个模块时不碰数据库层。
  const { db } = await import('@/core/db');
  const { config } = await import('@/config/db/schema');

  await db().transaction(async (tx: ConfigUpsertTx) => {
    for (const write of writes) {
      await tx
        .insert(config)
        .values({ name: write.name, value: write.value })
        .onConflictDoUpdate({
          target: config.name,
          set: { value: write.value },
        });
    }
  });

  // 只打行名:值里可能带 canary 用户 id。
  console.log('✅ 已写入 config 行:');
  for (const write of writes) console.log(`   ${write.name}`);
  return 0;
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      /*
       * 只打 message,不打整个 error:驱动的报错对象上可能挂着这次查询的
       * 参数,而参数里正是那条含 canary 用户 id 的 JSON 值。
       */
      console.error(
        `\n❌ 写入失败:${error instanceof Error ? error.message : String(error)}`
      );
      process.exit(1);
    });
}
