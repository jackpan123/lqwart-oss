/**
 * 发布指纹 —— 「线上这一坨是哪一版代码、哪一批迁移」的唯一计算处。
 *
 * ## 为什么要有它
 *
 * 这个仓库有**四条各自独立的部署线**:Cloudflare Workers Builds(前端)、
 * Cloud Build 里的两个 Cloud Run 镜像(platform-api / platform-executor),外加
 * Supabase 的迁移。它们错位的时候**没有任何报错**:新代码读一张还没建的列,
 * 表现是某条路由偶发 500;旧镜像遇上新迁移,表现是某个字段永远是空的。排障
 * 的第一个问题永远是「你们三个面现在各是哪一版」,而在有这两个值之前,这个
 * 问题只能靠猜。
 *
 * 于是:每条面把 `RELEASE_SHA` 与 `MIGRATION_JOURNAL_HASH` 报在自己的探针上,
 * 迁移那一步把这两个值写进库(scripts/release/record-migration-release.ts),
 * 对不上就是对不上 —— 一句布尔,不用再猜。
 *
 * ## 迁移指纹怎么算
 *
 * 读 `meta/_journal.json`,**按它的登记顺序**,把
 *
 *     journal 全文字节 | 每条的 tag | 每条对应的 .sql 全文字节
 *
 * 拼成一条流再 sha256。三个细节都不是装饰:
 *
 * ① **长度前缀**(`addPart`)。不带它的话 `ab|c` 与 `a|bc` 会撞成同一个哈希 ——
 *   两批完全不同的迁移报出同一个指纹,而这正是这东西唯一要防的事。
 * ② **只认 journal 里登记过的**。drizzle-kit migrate 也只读 journal,不扫目录
 *   (见 scripts/check-migration-journal.mjs 的头注:漏登记的迁移永远不会被执行
 *   且不报错)。指纹必须跟 drizzle 看同一份名单,否则一条没登记的 .sql 会让
 *   指纹变化,而库其实一动没动。
 * ③ **只读 root 相对路径**。CI 的工作目录是 /workspace,本地是 ~/…;指纹跟着
 *   路径走的话,「生产和本地是不是同一批迁移」就永远答不了。
 *
 * ## releaseSha 的优先级链
 *
 *   RELEASE_SHA → WORKERS_CI_COMMIT_SHA(CF Workers Builds)
 *               → COMMIT_SHA(Cloud Build)→ git rev-parse HEAD → 'unknown'
 *
 * **它绝不抛**。构建机上没有 .git(或者 git 不在 PATH 上)是很常见的事;
 * 一个诊断字段把整条构建弄挂,是这类代码最典型的自伤。
 *
 * ## 为什么是 .mjs 而不是 .ts
 *
 * `next.config.mjs` 要 import 它(构建期把值内联进 Worker),而 next.config
 * 在 TS 编译之前就要能跑。零依赖纯 node 也让它能在 Cloud Build 的 node:22
 * 步骤里直接 `node scripts/release/fingerprint.mjs --shell`,不用先装 tsx。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 往哈希里追加一段「有边界的」内容:`<label 字节数>:<label><内容字节数>:<内容>`。
 * 长度前缀就是那道边界 —— 见头注 ①。
 */
function addPart(hash, label, bytes) {
  const labelBytes = Buffer.from(label, 'utf8');
  hash.update(Buffer.from(`${labelBytes.length}:`, 'utf8'));
  hash.update(labelBytes);
  hash.update(Buffer.from(`${bytes.length}:`, 'utf8'));
  hash.update(bytes);
}

/**
 * 两个导出的入参形状。写成 JSDoc 而不是靠推断:`env` 的默认值是
 * `process.env`,推断出来会是 `NodeJS.ProcessEnv`(这个仓库里它要求
 * `NODE_ENV` 必填),于是 TS 侧的调用方传一个普通字典就红 —— 而这个参数存在
 * 的全部意义就是「传一个假的 env 进来」。
 *
 * @typedef {Object} FingerprintOptions
 * @property {string} [root] 仓库根;缺省是进程工作目录。
 * @property {Record<string, string | undefined>} [env] 环境变量来源。
 */

/**
 * 已登记迁移链的 sha256(十六进制)。
 * `root` 缺省是进程工作目录;测试与 next.config 都显式传。
 *
 * @param {FingerprintOptions} [options]
 * @returns {string}
 */
export function migrationJournalHash({ root = process.cwd() } = {}) {
  const migrationRoot = join(root, 'src/config/db/migrations_postgres');
  const journalPath = join(migrationRoot, 'meta/_journal.json');
  const journalBytes = readFileSync(journalPath);
  const journal = JSON.parse(journalBytes.toString('utf8'));
  const hash = createHash('sha256');
  addPart(hash, 'journal', journalBytes);
  for (const entry of journal.entries) {
    const tag = String(entry.tag);
    addPart(hash, `tag:${entry.idx}`, Buffer.from(tag, 'utf8'));
    addPart(hash, `sql:${tag}`, readFileSync(join(migrationRoot, `${tag}.sql`)));
  }
  return hash.digest('hex');
}

/** 空白串一律当「没给」;给了一堆空格不该被当成一个版本号。 */
function trimmed(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length > 0 ? text : null;
}

/**
 * 本次发布的 commit SHA。优先级链见头注;**任何情况下都不抛**。
 *
 * @param {FingerprintOptions} [options]
 * @returns {string}
 */
export function releaseSha({ root = process.cwd(), env = process.env } = {}) {
  const supplied =
    trimmed(env.RELEASE_SHA) ??
    // Cloudflare Workers Builds 注入的那一个(前端面)。
    trimmed(env.WORKERS_CI_COMMIT_SHA) ??
    // Cloud Build 注入的那一个(两个后端镜像 + 迁移)。
    trimmed(env.COMMIT_SHA);
  if (supplied) return supplied;

  try {
    return (
      trimmed(
        execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        })
      ) ?? 'unknown'
    );
  } catch {
    // 不是 git 仓库、没有 git、目录不存在 —— 全都只是「问不出来」。
    return 'unknown';
  }
}

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */

const USAGE = [
  '用法(一次恰好一个模式):',
  '  --migration   打印已登记迁移链的 sha256',
  '  --release     打印本次发布的 commit SHA',
  '  --shell       打印两行可直接 source 的 shell 赋值',
].join('\n');

/**
 * `--shell` 的输出会被 `source` 进 Cloud Build 的 bash。所以每个值都先过这道
 * 白名单再打印:认不出的形态宁可整个失败,也不能把它送进一个待执行的 shell。
 */
const SAFE_VALUE = /^(?:[0-9a-f]{1,64}|unknown)$/;

function parseMode(argv) {
  const modes = [];
  for (const argument of argv) {
    if (
      argument === '--migration' ||
      argument === '--release' ||
      argument === '--shell'
    ) {
      modes.push(argument);
      continue;
    }
    return null;
  }
  return modes.length === 1 ? modes[0] : null;
}

function main(argv) {
  const mode = parseMode(argv);
  if (!mode) {
    console.error(USAGE);
    return 2;
  }

  if (mode === '--migration') {
    console.log(migrationJournalHash());
    return 0;
  }
  if (mode === '--release') {
    console.log(releaseSha());
    return 0;
  }

  const values = {
    RELEASE_SHA: releaseSha(),
    MIGRATION_JOURNAL_HASH: migrationJournalHash(),
  };
  for (const [name, value] of Object.entries(values)) {
    if (!SAFE_VALUE.test(value)) {
      // 不回显那个值:这条报错会被整段贴进工单,而值本身正是可疑的东西。
      console.error(
        `${name} 不是可以写进 shell 的形态(要求 ^[0-9a-f]{1,64}$ 或 unknown)。`
      );
      return 1;
    }
  }
  // 单引号包裹 + 上面那道白名单 = 这两行 source 进去只可能是两次赋值。
  for (const [name, value] of Object.entries(values)) {
    console.log(`${name}='${value}'`);
  }
  return 0;
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) process.exit(main(process.argv.slice(2)));
