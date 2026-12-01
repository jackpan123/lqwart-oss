/**
 * 定义编译 CLI —— 把签入的试点 bundle 编成**签入的**三份产物。
 *
 * 用法(二选一,给多了/给少了都是用法错):
 *   pnpm definitions:compile   # = --write,重新生成三份 JSON
 *
 * 为什么产物要签入仓库、而不是构建期现编:
 *  ① **diff 可读**。定义改一行,产物里到底动了什么(某个档位没了?某条绑定
 *     从影子名单里掉出去了?)必须在 PR 上一眼看见 —— 构建期现编的话,这些
 *     变化只在部署之后才被人发现,而那时它已经上线了;
 *  ② **RSC 零编译器**。客户端那一半是一份纯 JSON,前端 import 的是数据,
 *     不是 `src/platform/**` 的编译器(那条链上有 node:crypto);
 *  ③ `--check` 进 `typecheck`,于是「改了定义忘了重新生成」在合并前就是红的,
 *     而不是上线后表现为「面板还是旧的」。
 *
 * 名录快照走**签入的 fixture 文件**,不连库:连库就有了时序,同一份定义在两个
 * 时刻会编出两份产物,`--check` 也就再也不能当门禁使。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  canonicalStringify,
  compileDefinitionBundle,
} from '@/platform/definitions/compiler';
import type {
  CompiledDefinitionArtifact,
  DefinitionCompileIssue,
  DefinitionCompileResult,
  RegistryPreflightSnapshot,
} from '@/platform/definitions/compiler';
import type { CompiledClientArtifact } from '@/shared/contracts/tool-definition';
import { DEFINITION_RUNTIME_TARGET } from '@/platform/definitions/runtime-target';

import {
  PILOT_BUNDLE,
  PILOT_MANIFEST_VERSION,
} from '@/config/definitions/pilot';

const SCRIPT_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = resolve(SCRIPT_DIRECTORY, '..', '..');

export const REGISTRY_FIXTURE_PATH = join(
  REPOSITORY_ROOT,
  'content',
  'definitions',
  'pilot',
  'registry-preflight.fixture.json'
);

export const GENERATED_DIRECTORY = join(
  REPOSITORY_ROOT,
  'src',
  'config',
  'definitions',
  'generated'
);

const artifactPath = (face: string): string =>
  join(GENERATED_DIRECTORY, `${PILOT_MANIFEST_VERSION}.${face}.json`);

export const CLIENT_ARTIFACT_PATH = artifactPath('client');
export const SERVER_ARTIFACT_PATH = artifactPath('server');
export const COMPATIBILITY_ARTIFACT_PATH = artifactPath('compatibility');

/**
 * 客户端产物 = 整份产物**减去 `server` 那一面**,版本头原样留着。
 *
 * 形状本身(`CompiledClientArtifact`)定义在 `@/shared/contracts/tool-definition`
 * ——读它的是 RSC 与浏览器代码,不能让它们从一个 **CLI 模块**里取类型。这里只
 * 负责把整份产物投影成那个形状。
 */
export const clientFaceOf = (
  artifact: CompiledDefinitionArtifact
): CompiledClientArtifact => ({
  compilerVersion: artifact.compilerVersion,
  runtimeVersion: artifact.runtimeVersion,
  definitionVersion: artifact.definitionVersion,
  sourceHash: artifact.sourceHash,
  artifactHash: artifact.artifactHash,
  client: artifact.client,
});

/** 签入的名录快照。形状由编译器自己再校一遍,这里只负责读字节。 */
export function loadRegistryPreflight(): RegistryPreflightSnapshot {
  const raw = readFileSync(REGISTRY_FIXTURE_PATH, 'utf8');
  return JSON.parse(raw) as RegistryPreflightSnapshot;
}

export function compilePilot(): DefinitionCompileResult {
  return compileDefinitionBundle(PILOT_BUNDLE, {
    target: DEFINITION_RUNTIME_TARGET,
    registry: loadRegistryPreflight(),
  });
}

/**
 * 落盘用的字节。
 *
 * 先 `canonicalStringify`(递归排键)再 2 空格缩进重排一遍:缩进是给人读 diff
 * 用的,排键是给机器比字节用的 —— 少了排键,同一份定义在两台机器上会编出两串
 * 不同的字节(`JSON.stringify` 保留插入序),于是「什么都没改却显示改了」。
 */
const render = (value: unknown): string =>
  `${JSON.stringify(JSON.parse(canonicalStringify(value)) as unknown, null, 2)}\n`;

export interface RenderedArtifact {
  path: string;
  contents: string;
}

export function renderPilotArtifacts(
  result: DefinitionCompileResult
): RenderedArtifact[] {
  if (!result.ok || !result.artifact) {
    throw new Error('cannot render artifacts for a failed compile');
  }
  return [
    {
      path: CLIENT_ARTIFACT_PATH,
      contents: render(clientFaceOf(result.artifact)),
    },
    { path: SERVER_ARTIFACT_PATH, contents: render(result.artifact) },
    { path: COMPATIBILITY_ARTIFACT_PATH, contents: render(result.report) },
  ];
}

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */

const USAGE = `usage: tsx scripts/definitions/compile.ts (--write | --check)

  --write   regenerate the checked-in definition artifacts
  --check   fail if the checked-in artifacts differ from a fresh compile`;

const describeIssue = (issue: DefinitionCompileIssue): string =>
  `  ${issue.severity} ${issue.code} [${issue.phase}] ${issue.path || '/'} — ${issue.message}`;

const short = (path: string): string => relative(REPOSITORY_ROOT, path);

function main(argv: readonly string[]): number {
  const write = argv.includes('--write');
  const check = argv.includes('--check');
  // 恰好一个开关:两个都给、都不给、或者带了别的参数,一律是用法错(退 2),
  // 不猜意图 —— 猜错的那一次会静默覆盖签入的产物。
  if (argv.length !== 1 || write === check) {
    console.error(USAGE);
    return 2;
  }

  const result = compilePilot();
  if (!result.ok) {
    console.error(
      `definition compile failed (${result.report.issues.length} issues):`
    );
    for (const issue of result.report.issues) console.error(describeIssue(issue));
    return 1;
  }

  const rendered = renderPilotArtifacts(result);

  if (write) {
    mkdirSync(GENERATED_DIRECTORY, { recursive: true });
    for (const artifact of rendered) {
      writeFileSync(artifact.path, artifact.contents, 'utf8');
    }
    console.log(`source hash ${result.sourceHash ?? ''}`);
    for (const artifact of rendered) console.log(`  wrote ${short(artifact.path)}`);
    return 0;
  }

  const changed = rendered.filter((artifact) => {
    let current: string;
    try {
      current = readFileSync(artifact.path, 'utf8');
    } catch {
      return true; // 文件不在 = 变了(而且是最该报出来的那种变化)
    }
    return current !== artifact.contents;
  });

  if (changed.length > 0) {
    console.error(
      'definition artifacts are stale — run `pnpm definitions:compile`:'
    );
    for (const artifact of changed) console.error(`  ${short(artifact.path)}`);
    return 1;
  }

  console.log(`source hash ${result.sourceHash ?? ''}`);
  for (const artifact of rendered) {
    console.log(`  unchanged ${short(artifact.path)}`);
  }
  return 0;
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) process.exitCode = main(process.argv.slice(2));
