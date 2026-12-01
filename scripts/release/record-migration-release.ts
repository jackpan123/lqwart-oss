/**
 * 迁移之后把「这批迁移是哪一版」写进库(cloudbuild.yaml 的 migrate 步骤内)。
 *
 * 迁移与代码是两条独立的部署线,错位时不报错(见 src/platform/runtime/
 * release-status.ts 的头注)。这个脚本是那条对版链上的**写端**:migrate 跑完,
 * 紧接着把本次发布的 SHA 与已登记迁移链的指纹各写一行 `config`,运维面
 * (/health/deep)才有东西可对。
 *
 * 三条纪律:
 *
 * ① **两个值都必须是真值**,空串与字面量 `unknown` 一律拒 —— 而且是在**碰库
 *   之前**就拒。写一行 `ops.migration_journal_hash = unknown` 比不写更坏:
 *   不写时读面报 null(「不知道」),写了之后它看起来像一个答案。
 * ② **一个事务写两行**。分两次写会有一个「SHA 已更新、journal 还是上一批」的
 *   窗口,那一瞬间被读到的结论恰好是「已同步」——最不该出现的那种假绿。
 * ③ **只打印行名**,不打印值。这两个值本身无害,但这里沿用 configure-dark-
 *   runtime.ts 的同款输出纪律:运维会把输出整段贴进工单,这条链上不建立
 *   「顺手把值也打出来」的先例。
 *
 * ## 用法
 *
 *   RELEASE_SHA=… MIGRATION_JOURNAL_HASH=… pnpm tsx scripts/release/record-migration-release.ts
 *
 * 两个值由 `node scripts/release/fingerprint.mjs --shell` 产出并 source 进来
 * (Cloud Build 里就是这么接的)。读 `DATABASE_URL` —— 在流水线里它是 migrate
 * 步骤的 secretEnv,本地跑请自己确认那是哪个库。
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MIGRATION_JOURNAL_HASH_CONFIG_NAME,
  MIGRATION_RELEASE_SHA_CONFIG_NAME,
} from '@/platform/runtime/release-status';

export type ReleaseMarkerWrite = { name: string; value: string };

/**
 * 事务句柄上**这个脚本用得着的那一小块**。
 *
 * `db()` 在本仓库里恒返回 `any`(src/core/db/index.ts 有说明:收窄它要整仓改
 * `key`、把 `set` 写成 `values`,编译期一声不吭,只有在生产迁移那一步才炸。
 * 所以这里按结构声明一个最小接口:字段名与形状被钉住,而不必去拼 drizzle 那
 * 一串驱动/schema 泛型。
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

/** 拿不到真值时的说明;不回显收到的东西。 */
const USAGE =
  'RELEASE_SHA 与 MIGRATION_JOURNAL_HASH 都必须是非空且不等于 unknown 的值\n' +
  '(来源:node scripts/release/fingerprint.mjs --shell)。';

function required(
  env: Readonly<Record<string, string | undefined>>,
  name: string
): string {
  const value = (env[name] ?? '').trim();
  if (!value || value === 'unknown') {
    throw new Error(`${name} 缺失或是 unknown。\n\n${USAGE}`);
  }
  return value;
}

/**
 * 纯解析:env → 要 upsert 的两行(**已按写入顺序排好**)。
 * 不碰库、不读 process,便于逐条测边界。
 */
export function buildReleaseMarkerWrites(
  env: Readonly<Record<string, string | undefined>>
): ReleaseMarkerWrite[] {
  return [
    {
      name: MIGRATION_RELEASE_SHA_CONFIG_NAME,
      value: required(env, 'RELEASE_SHA'),
    },
    {
      name: MIGRATION_JOURNAL_HASH_CONFIG_NAME,
      value: required(env, 'MIGRATION_JOURNAL_HASH'),
    },
  ];
}

async function main(): Promise<number> {
  let writes: ReleaseMarkerWrite[];
  try {
    writes = buildReleaseMarkerWrites(process.env);
  } catch (error) {
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  if (!process.env.DATABASE_URL) {
    console.error(
      '❌ DATABASE_URL missing — 这一步必须在能连到刚迁移完的那个库的环境里跑。'
    );
    return 1;
  }

  // 动态 import:两个值与 DATABASE_URL 都过了才把驱动拉进来,
  // 也让测试 import 这个模块时不碰数据库层(configure-dark-runtime.ts 同款)。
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

  console.log('✅ 已写入 config 行:');
  for (const write of writes) console.log(`   ${write.name}`);
  return 0;
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      // 只打 message:驱动的报错对象上挂着这次查询的参数与连接信息。
      console.error(
        `\n❌ 写入失败:${error instanceof Error ? error.message : String(error)}`
      );
      process.exit(1);
    });
}
