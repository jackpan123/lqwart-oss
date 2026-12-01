/**
 * 发布指纹的闸 —— 「线上这一坨到底是哪一版代码、哪一批迁移」必须能被机器回答。
 *
 * 三条面(CF Worker / platform-api / platform-executor)各自独立部署,而迁移是
 * 第四条线。它们不同步的时候**没有任何报错**:新代码读一张还没建的列,表现是
 * 某个面偶发 500;旧代码遇上新迁移,表现是某个字段永远是空的。所以这一层的
 * 全部价值在「两个值必须是可复算的」:
 *
 * ① **迁移指纹只由已登记的那批迁移决定**。它读 `_journal.json` 的顺序,把
 *   「journal 字节 + 每条 tag + 每条 .sql 字节」按**长度前缀**拼成一条流再哈希。
 *   长度前缀不是装饰:不带它的话,`ab|c` 与 `a|bc` 会撞成同一个哈希 —— 两批
 *   完全不同的迁移报出同一个指纹,而这正是这东西唯一要防的事。
 * ② **同一份仓库在任何路径下算出同一个值**。CI 的工作目录是 /workspace,本地
 *   是 ~/…;指纹要是跟着路径走,「生产和本地是不是同一批迁移」就永远答不了。
 * ③ **没登记的 .sql 不参与**。drizzle 只读 journal(见 scripts/check-migration-
 *   journal.mjs 的头注:漏登记的迁移永远不会被执行且不报错),指纹必须跟
 *   drizzle 看同一份名单 —— 否则一条漏登记的迁移会让指纹变化,而库其实没变。
 *
 * `releaseSha` 那一半则是**优先级链**:显式给的赢,其次是两家 CI 各自注入的
 * 变量,最后才问 git,问不到就 `unknown` —— 它**绝不抛**。一个诊断字段把构建
 * 弄挂,是这类代码最典型的自伤。
 *
 * CLI 那一半只测一件事:`--shell` 的输出会被 `source` 进 Cloud Build 的 bash。
 * 所以值必须先过白名单再打印,认不出的形态宁可整个失败,也不能打印出去。
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import {
  migrationJournalHash,
  releaseSha,
} from '../../scripts/release/fingerprint.mjs';
import { buildReleaseMarkerWrites } from '../../scripts/release/record-migration-release';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CLI = join(REPO_ROOT, 'scripts/release/fingerprint.mjs');

/* ------------------------------------------------------------------ *
 * 夹具:一份「两条已登记迁移」的最小仓库
 * ------------------------------------------------------------------ */

const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

interface FixtureEntry {
  idx: number;
  tag: string;
  sql: string;
  when?: number;
}

const DEFAULT_ENTRIES: FixtureEntry[] = [
  { idx: 0, tag: '0000_first', sql: 'create table a (id text);\n' },
  { idx: 1, tag: '0001_second', sql: 'create table b (id text);\n' },
];

/** 造一个只有迁移目录的假仓库根;返回它的绝对路径。 */
function fixture(
  entries: FixtureEntry[] = DEFAULT_ENTRIES,
  options: { extraSql?: { name: string; sql: string }[] } = {}
): string {
  const root = mkdtempSync(join(tmpdir(), 'release-fingerprint-'));
  scratch.push(root);
  const migrations = join(root, 'src/config/db/migrations_postgres');
  mkdirSync(join(migrations, 'meta'), { recursive: true });

  writeFileSync(
    join(migrations, 'meta/_journal.json'),
    JSON.stringify(
      {
        version: '7',
        dialect: 'postgresql',
        entries: entries.map((entry) => ({
          idx: entry.idx,
          version: '7',
          when: entry.when ?? 1_700_000_000_000 + entry.idx,
          tag: entry.tag,
          breakpoints: true,
        })),
      },
      null,
      2
    )
  );

  for (const entry of entries) {
    writeFileSync(join(migrations, `${entry.tag}.sql`), entry.sql);
  }
  for (const extra of options.extraSql ?? []) {
    writeFileSync(join(migrations, `${extra.name}.sql`), extra.sql);
  }

  return root;
}

/** 把一个假仓库整份复制到另一个路径(用来证明指纹与路径无关)。 */
function copyTo(root: string): string {
  const clone = mkdtempSync(join(tmpdir(), 'release-fingerprint-clone-'));
  scratch.push(clone);
  cpSync(root, clone, { recursive: true });
  return clone;
}

/**
 * 一个**自带 .git** 的临时仓库(一条空提交),外加它的 HEAD。
 *
 * ⚠️ 这个夹具存在的唯一理由:git 回落那两条断言**绝不能依赖「跑测试的这个目录
 * 恰好是个 git 检出」**。这套门现在跑在 Cloud Build 的 preflight 里,而那里的
 * /workspace 可能只是一份**没有 .git 的源码快照**(见 cloudbuild.yaml 里那条
 * 注释)。真按 REPO_ROOT 去断言 40 位 SHA 的话,`releaseSha` 会如实返回
 * `'unknown'` —— 于是 gates:phase1 非零退出,**每一次 push dev 都会死在
 * preflight**:不迁移、不构建、不部署,而报错指着一条测试,跟真正的原因
 * (那台机器没有 .git)毫无关系。
 *
 * 自己造一个仓库,这条语义就在任何机器上都成立。
 */
function gitFixture(): { root: string; head: string } {
  const root = mkdtempSync(join(tmpdir(), 'release-fingerprint-git-'));
  scratch.push(root);
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  git('init', '-q');
  // 身份走 -c:不碰(也不依赖)这台机器的 git 全局配置。
  git(
    '-c',
    'user.email=gate@example.com',
    '-c',
    'user.name=gate',
    'commit',
    '--allow-empty',
    '-q',
    '-m',
    'fixture'
  );
  return { root, head: git('rev-parse', 'HEAD') };
}

/* ------------------------------------------------------------------ *
 * migrationJournalHash
 * ------------------------------------------------------------------ */

describe('migrationJournalHash:已登记的那批迁移的可复算指纹', () => {
  it('同一份内容在不同路径下算出同一个值', () => {
    const a = fixture();
    const b = copyTo(a);

    expect(a).not.toBe(b);
    expect(migrationJournalHash({ root: b })).toBe(
      migrationJournalHash({ root: a })
    );
    // sha256 的十六进制形态 —— 下游 `--shell` 的白名单按这个形状放行。
    expect(migrationJournalHash({ root: a })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('journal 的元数据变一个字节,指纹就变(登记本身也是被签的东西)', () => {
    const base = fixture();
    const moved = fixture(
      DEFAULT_ENTRIES.map((entry) =>
        entry.idx === 1 ? { ...entry, when: 1_888_888_888_888 } : entry
      )
    );

    expect(migrationJournalHash({ root: moved })).not.toBe(
      migrationJournalHash({ root: base })
    );
  });

  it('登记顺序变了,指纹就变(执行序不同 = 不是同一批迁移)', () => {
    const base = fixture();
    const swapped = fixture([
      { idx: 0, tag: '0001_second', sql: DEFAULT_ENTRIES[1].sql },
      { idx: 1, tag: '0000_first', sql: DEFAULT_ENTRIES[0].sql },
    ]);

    expect(migrationJournalHash({ root: swapped })).not.toBe(
      migrationJournalHash({ root: base })
    );
  });

  it('任意一条 .sql 的字节变了,指纹就变', () => {
    const base = migrationJournalHash({ root: fixture() });

    for (const index of [0, 1]) {
      const mutated = fixture(
        DEFAULT_ENTRIES.map((entry, position) =>
          position === index
            ? { ...entry, sql: `${entry.sql}-- one more comment\n` }
            : entry
        )
      );
      expect(migrationJournalHash({ root: mutated })).not.toBe(base);
    }
  });

  it('长度前缀:把字节从一条挪到另一条,指纹仍然变(拼接不许有歧义)', () => {
    const left = fixture([
      { idx: 0, tag: '0000_first', sql: 'ab' },
      { idx: 1, tag: '0001_second', sql: 'c' },
    ]);
    const right = fixture([
      { idx: 0, tag: '0000_first', sql: 'a' },
      { idx: 1, tag: '0001_second', sql: 'bc' },
    ]);

    expect(migrationJournalHash({ root: right })).not.toBe(
      migrationJournalHash({ root: left })
    );
  });

  it('没登记进 journal 的 .sql 不参与(drizzle 也不会执行它)', () => {
    const base = fixture();
    const withStray = fixture(DEFAULT_ENTRIES, {
      extraSql: [{ name: '0002_never_registered', sql: 'drop table a;\n' }],
    });

    expect(migrationJournalHash({ root: withStray })).toBe(
      migrationJournalHash({ root: base })
    );
  });

  it('本仓库真实的迁移链算得出一个 sha256', () => {
    expect(migrationJournalHash({ root: REPO_ROOT })).toMatch(
      /^[0-9a-f]{64}$/
    );
  });
});

/* ------------------------------------------------------------------ *
 * releaseSha —— 优先级链,且永不抛
 * ------------------------------------------------------------------ */

describe('releaseSha:显式 env 优先,问不到就 unknown', () => {
  it('RELEASE_SHA 赢过两家 CI 的变量,并被 trim', () => {
    expect(
      releaseSha({
        root: REPO_ROOT,
        env: {
          RELEASE_SHA: '  deadbeef \n',
          WORKERS_CI_COMMIT_SHA: 'cf-sha',
          COMMIT_SHA: 'gcb-sha',
        },
      })
    ).toBe('deadbeef');
  });

  it('RELEASE_SHA 为空串时接着往下问(空 = 没给,不是「给了空」)', () => {
    expect(
      releaseSha({
        root: REPO_ROOT,
        env: {
          RELEASE_SHA: '   ',
          WORKERS_CI_COMMIT_SHA: 'cf-sha',
          COMMIT_SHA: 'gcb-sha',
        },
      })
    ).toBe('cf-sha');
  });

  it('Cloudflare Workers Builds 的变量赢过 Cloud Build 的', () => {
    expect(
      releaseSha({
        root: REPO_ROOT,
        env: { WORKERS_CI_COMMIT_SHA: 'cf-sha', COMMIT_SHA: 'gcb-sha' },
      })
    ).toBe('cf-sha');
  });

  it('只有 Cloud Build 的变量时用它', () => {
    expect(releaseSha({ root: REPO_ROOT, env: { COMMIT_SHA: 'gcb-sha' } })).toBe(
      'gcb-sha'
    );
  });

  it('一个 env 都没有时回落到 git —— 回落到的是 root 那个仓库的 HEAD', () => {
    // 自带 .git 的临时仓库(见 gitFixture 头注:这条**不许**依赖跑测试的目录
    // 恰好是个 git 检出,否则整条门会死在 Cloud Build 的 preflight 上)。
    const repo = gitFixture();

    expect(repo.head).toMatch(/^[0-9a-f]{40}$/);
    expect(releaseSha({ root: repo.root, env: {} })).toBe(repo.head);
  });

  it('不是 git 仓库且没有 env → unknown,而不是抛异常', () => {
    const outside = mkdtempSync(join(tmpdir(), 'release-fingerprint-nogit-'));
    scratch.push(outside);

    expect(releaseSha({ root: outside, env: {} })).toBe('unknown');
  });
});

/* ------------------------------------------------------------------ *
 * CLI —— `--shell` 的输出会被 source 进 Cloud Build 的 bash
 * ------------------------------------------------------------------ */

interface CliResult {
  status: number;
  stdout: string;
  stderr: string;
}

function runCli(
  args: string[],
  env: Record<string, string> = {},
  // 缺省 REPO_ROOT:读迁移的那两个模式要在本仓库里跑。git 回落那条用例传
  // 自己造的临时仓库(见 gitFixture 头注)。
  cwd: string = REPO_ROOT
): CliResult {
  try {
    const stdout = execFileSync('node', [CLI, ...args], {
      cwd,
      encoding: 'utf8',
      // 干净的 env:父进程如果自己带着 RELEASE_SHA,用例就在测别的东西了。
      // HOME 留着 —— 它不是发布标识,而 git 少了它会多嘴。
      // (强转是因为 NodeJS.ProcessEnv 在这个仓库里要求 NODE_ENV 必填,而这
      // 里要的恰恰是一份**只有这几个键**的 env。)
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        ...env,
      } as unknown as NodeJS.ProcessEnv,
      // stderr 必须**捕获**而不是继承:execFileSync 默认把子进程的 stderr
      // 直接透到父进程上,几条「预期会失败」的用例就会把 usage 刷进测试输出,
      // 让一次全绿的运行看起来像出了事。
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as {
      status?: number;
      stdout?: string;
      stderr?: string;
    };
    return {
      status: failure.status ?? -1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
    };
  }
}

describe('fingerprint.mjs CLI', () => {
  it('--migration 打印迁移指纹本身(与库内函数同值)', () => {
    const result = runCli(['--migration']);

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(
      migrationJournalHash({ root: REPO_ROOT })
    );
  });

  it('--release 打印发布 SHA(env 优先;没有就问 cwd 那个仓库)', () => {
    expect(runCli(['--release'], { RELEASE_SHA: 'abc123' }).stdout.trim()).toBe(
      'abc123'
    );

    // 同样不依赖「跑测试的目录是个 git 检出」—— 见 gitFixture 头注。
    const repo = gitFixture();
    expect(runCli(['--release'], {}, repo.root).stdout.trim()).toBe(repo.head);
  });

  it('--shell 只打印两行可以直接 source 的赋值', () => {
    const result = runCli(['--shell'], { RELEASE_SHA: 'abc123' });

    expect(result.status).toBe(0);
    const lines = result.stdout.trim().split('\n');
    expect(lines).toEqual([
      "RELEASE_SHA='abc123'",
      `MIGRATION_JOURNAL_HASH='${migrationJournalHash({ root: REPO_ROOT })}'`,
    ]);
  });

  it('值不在白名单形态里时整个失败,绝不打印出去', () => {
    const result = runCli(['--shell'], {
      RELEASE_SHA: "a'; rm -rf / #",
    });

    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('RELEASE_SHA');
    // 报错里不回显那个值 —— 它会被整段贴进工单。
    expect(result.stderr).not.toContain('rm -rf');
  });

  it.each([[[]], [['--migration', '--release']], [['--nope']]])(
    '模式不是恰好一个 → usage 进 stderr、退出码 2(%j)',
    (args) => {
      const result = runCli(args as string[]);

      expect(result.status).toBe(2);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('--migration');
      expect(result.stderr).toContain('--shell');
    }
  );
});

/* ------------------------------------------------------------------ *
 * record-migration-release 的纯解析层
 * ------------------------------------------------------------------ */

describe('buildReleaseMarkerWrites:两个值都必须是真值', () => {
  it('两条 config 行,名字固定', () => {
    expect(
      buildReleaseMarkerWrites({
        RELEASE_SHA: 'abc123',
        MIGRATION_JOURNAL_HASH: 'journal-sha256',
      })
    ).toEqual([
      { name: 'ops.migration_release_sha', value: 'abc123' },
      { name: 'ops.migration_journal_hash', value: 'journal-sha256' },
    ]);
  });

  it('两个值都被 trim', () => {
    expect(
      buildReleaseMarkerWrites({
        RELEASE_SHA: ' abc123\n',
        MIGRATION_JOURNAL_HASH: ' journal-sha256 ',
      })
    ).toEqual([
      { name: 'ops.migration_release_sha', value: 'abc123' },
      { name: 'ops.migration_journal_hash', value: 'journal-sha256' },
    ]);
  });

  it.each([
    ['缺 RELEASE_SHA', { MIGRATION_JOURNAL_HASH: 'j' }],
    ['缺 MIGRATION_JOURNAL_HASH', { RELEASE_SHA: 'r' }],
    ['空串', { RELEASE_SHA: '  ', MIGRATION_JOURNAL_HASH: 'j' }],
    ['unknown 的 sha', { RELEASE_SHA: 'unknown', MIGRATION_JOURNAL_HASH: 'j' }],
    [
      'unknown 的 journal',
      { RELEASE_SHA: 'r', MIGRATION_JOURNAL_HASH: 'unknown' },
    ],
  ])('%s → 抛(写一条 unknown 标记比不写更坏)', (_label, env) => {
    expect(() =>
      buildReleaseMarkerWrites(env as Record<string, string | undefined>)
    ).toThrow();
  });
});
