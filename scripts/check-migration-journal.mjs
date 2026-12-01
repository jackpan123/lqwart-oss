/**
 * 迁移登记校验 —— 磁盘上的 .sql 必须都在 meta/_journal.json 里登记过。
 *
 * ## 为什么需要这个脚本
 *
 * `drizzle-kit migrate` **只读 `_journal.json`**,不扫目录。所以一条写得完全
 * 正确的迁移,只要漏登记,就永远不会被执行 —— 而且**不报任何错**:迁移步骤照
 * 样绿,部署照样成功,只有生产库里静悄悄地少了那批数据。
 *
 * 2026-08-18 就是这么栽的:`0033_audio_tool_models.sql` 三表数据全对、PR 合了、
 * 部署绿了,但它没进 journal,于是 Audio Suite 五个面在生产上全部渲染成
 * 「This tool is not available right now — no model is live for it」,Generate
 * 按钮灰了整整一天没人发现 —— 因为没人点过。
 *
 * 而 `scripts/library-assets/seed-sql.ts` 的头注早就写明:「落盘与 _journal
 * 登记是**人做的一步**」。凡是手工登记的白名单,新增项必漏,且只在生产炸
 * (同款前科:(app) 组缓存退出名单连栽三次)。手工纪律治不了这个,只有让机器
 * 在合并前就红脸才治得住。
 *
 * ## 为什么挂在 typecheck 上
 *
 * CI 只跑 `pnpm typecheck`(见 .github/workflows/ci.yml 与 docs/development.md 的开发
 * 方针)。护栏挂在别处等于没挂 —— 那就成了另一条要靠人记得去跑的纪律。
 *
 * 零依赖、纯 node:不引 tsx / drizzle,免得校验本身成为构建负担。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'src/config/db/migrations_postgres';
const JOURNAL = join(DIR, 'meta/_journal.json');

const onDisk = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .map((f) => f.replace(/\.sql$/, ''))
  .sort();

const journal = JSON.parse(readFileSync(JOURNAL, 'utf8'));
const entries = journal.entries ?? [];
const registered = new Set(entries.map((e) => e.tag));

const unregistered = onDisk.filter((tag) => !registered.has(tag));
/* 反向也要查:登记了却没有文件 = migrate 当场抛错,比漏登记更早暴露,但一并挡住。 */
const missingFile = [...registered].filter((tag) => !onDisk.includes(tag));

/* idx 必须连续且与数组下标一致 —— drizzle 按 idx 排序决定执行顺序。 */
const badIdx = entries
  .map((e, i) => (e.idx === i ? null : `  ${e.tag}: idx=${e.idx},期望 ${i}`))
  .filter(Boolean);

const problems = [];
if (unregistered.length) {
  problems.push(
    `以下迁移在磁盘上但**没登记进 _journal.json**,drizzle 永远不会执行它们\n` +
      `(部署仍会成功,只有生产库里静悄悄地少数据):\n` +
      unregistered.map((t) => `  ${t}.sql`).join('\n') +
      `\n\n修法:往 ${JOURNAL} 的 entries 末尾追加\n` +
      unregistered
        .map((t, i) =>
          JSON.stringify(
            {
              idx: entries.length + i,
              version: '7',
              when: (entries.at(-1)?.when ?? Date.now()) + 5_000_000 * (i + 1),
              tag: t,
              breakpoints: true,
            },
            null,
            2
          )
        )
        .join(',\n')
  );
}
if (missingFile.length) {
  problems.push(
    `以下 tag 登记了却找不到 .sql 文件(migrate 会当场抛错):\n` +
      missingFile.map((t) => `  ${t}`).join('\n')
  );
}
if (badIdx.length) {
  problems.push(`_journal.json 的 idx 与数组下标不一致:\n${badIdx.join('\n')}`);
}

if (problems.length) {
  console.error(`\n✗ 迁移登记校验未通过\n\n${problems.join('\n\n')}\n`);
  process.exit(1);
}

console.log(`✓ 迁移登记校验通过(${onDisk.length} 条迁移全部登记在案)`);
