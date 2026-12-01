#!/usr/bin/env node
/**
 * W1 B 轨:Cloud Run 服务打包(ADR 0003 §2.1/§2.6;ADR 0005 追加 executor)。
 * 由 `pnpm services:build` 调用:
 *   services/platform-api/src/index.ts      -> dist/services/platform-api/index.mjs
 *   services/platform-executor/src/index.ts -> dist/services/platform-executor/index.mjs
 * (platform-worker 常驻轮询形态已随 W1-E 退役:执行引擎迁入
 *  platform-executor,outbox poller 无继任 —— Cloud Tasks 推送替代。)
 *
 * 要点:
 * - `@/*` 路径别名读 tsconfig.json 的 paths 解析(W1-D 起服务代码引用
 *   src/platform 内核时零构建改动);
 * - pg 纯 JS 直接 bundle;其可选原生依赖 pg-native 标 external(esbuild 遇
 *   动态 require 会报错;pg 只在访问 `.native` 时才惰性 require 它);
 * - ESM bundle 里 CJS 依赖(如 pg)的 require 调用经 banner 的
 *   createRequire shim 兜底,避免运行时 "Dynamic require ... is not supported"。
 */
import { statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
);

/**
 * tsconfig 允许 JSONC:字符串感知地剥掉 // 与 块注释后再 JSON.parse。
 * (不能用裸正则 —— paths 里的 "@/*" 会被块注释正则误吃。)
 * 覆盖本仓 tsconfig 形态即可,不处理尾逗号。
 */
function stripJsonComments(input) {
  let out = '';
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];
    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '/' && next === '/') {
      inLineComment = true;
    } else if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
    } else {
      out += ch;
    }
  }
  return out;
}

function readTsconfigPaths(tsconfigFile) {
  const raw = readFileSync(tsconfigFile, 'utf8');
  const { compilerOptions = {} } = JSON.parse(stripJsonComments(raw));
  return { baseUrl: compilerOptions.baseUrl ?? '.', paths: compilerOptions.paths ?? {} };
}

/**
 * tsconfig paths → esbuild onResolve 插件(仅覆盖本仓形态:每个 pattern
 * 取第一个 target)。命中后把别名替换为 baseUrl 相对路径,交回
 * build.resolve() 复用 esbuild 的扩展名/目录解析。
 */
function tsconfigPathsPlugin(tsconfigFile) {
  const { baseUrl, paths } = readTsconfigPaths(tsconfigFile);
  const resolveDir = path.resolve(path.dirname(tsconfigFile), baseUrl);
  const entries = Object.entries(paths).map(([pattern, targets]) => ({
    prefix: pattern.replace(/\*$/, ''),
    wildcard: pattern.endsWith('*'),
    target: targets[0].replace(/\*$/, ''),
  }));
  return {
    name: 'tsconfig-paths',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^@\// }, async (args) => {
        for (const entry of entries) {
          const hit = entry.wildcard
            ? args.path.startsWith(entry.prefix)
            : args.path === entry.prefix;
          if (!hit) continue;
          const rest = entry.wildcard ? args.path.slice(entry.prefix.length) : '';
          // 映射结果以 ./ 开头,不会再命中本插件的 filter(无死循环)
          return pluginBuild.resolve(`./${path.posix.join(entry.target, rest)}`, {
            kind: args.kind,
            resolveDir,
          });
        }
        return null;
      });
    },
  };
}

const SERVICES = ['platform-api', 'platform-executor', 'platform-render'];

/**
 * Next.js 专属模块在服务进程里的替身(2026-09-06,Director agent 回合搬到
 * 执行器上跑之后,`@/shared/models/*` 这一层进了服务 bundle):
 *   - `server-only`:Next 的构建期标记,这里是空模块;
 *   - `next/cache`:unstable_cache 退化为直调,revalidate* 空操作;
 *   - `next/headers`:调用即抛(服务进程没有请求作用域,静默放行会让属主
 *     校验失效)。
 * 只在服务 bundle 生效,Next 自己的构建不经这里。
 */
const NEXT_STUBS = {
  'server-only': path.join(repoRoot, 'scripts/platform/stubs/server-only.mjs'),
  'next/cache': path.join(repoRoot, 'scripts/platform/stubs/next-cache.mjs'),
  'next/headers': path.join(repoRoot, 'scripts/platform/stubs/next-headers.mjs'),
};

for (const service of SERVICES) {
  await build({
    alias: NEXT_STUBS,
    entryPoints: [path.join(repoRoot, 'services', service, 'src', 'index.ts')],
    outfile: path.join(repoRoot, 'dist', 'services', service, 'index.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: true,
    // pg 的可选原生加速器,动态 require、运行时缺席时 pg 自动走纯 JS 路径
    external: ['pg-native'],
    banner: {
      js: [
        "import { createRequire as __createRequire } from 'node:module';",
        'const require = __createRequire(import.meta.url);',
      ].join('\n'),
    },
    plugins: [tsconfigPathsPlugin(path.join(repoRoot, 'tsconfig.json'))],
    logLevel: 'warning',
  });
}

for (const service of SERVICES) {
  const outfile = path.join(repoRoot, 'dist', 'services', service, 'index.mjs');
  const kb = (statSync(outfile).size / 1024).toFixed(1);
  console.log(`[services:build] ${path.relative(repoRoot, outfile)}  ${kb} KiB`);
}
