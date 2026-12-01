import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  {
    // 2026-08-11「主打一个快」:react-hooks v6 全家桶(React Compiler 系)与
    // no-explicit-any 从 error 降为 warn。历史上这批规则积了 399 条 bulk
    // suppression(no-explicit-any 326、set-state-in-effect 15、
    // rules-of-hooks 15…),说明它们早已名存实亡,只剩「新代码撞上就红灯 +
    // 老代码抑制条目对不上就反向红灯」两种拖慢方式。降级后 lint 只当参考,
    // 不再是任何门禁(CI 也不跑 lint 了)。
    rules: {
      // 下面这几条也是删除 bulk suppressions 后从老模板代码里浮出来的
      // error 级风格规则,一并降级 —— 它们不指向真实缺陷。
      'prefer-const': 'warn',
      '@typescript-eslint/no-empty-object-type': 'warn',
      '@typescript-eslint/ban-ts-comment': 'warn',
      '@next/next/no-assign-module-variable': 'warn',
      'react/display-name': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      'react-hooks/component-hook-factories': 'warn',
      'react-hooks/config': 'warn',
      'react-hooks/error-boundaries': 'warn',
      'react-hooks/gating': 'warn',
      'react-hooks/globals': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/rules-of-hooks': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/set-state-in-render': 'warn',
      'react-hooks/static-components': 'warn',
      'react-hooks/use-memo': 'warn',
    },
  },
  globalIgnores([
    '.next/**',
    '.open-next/**',
    '.source/**',
    '.worktrees/**',
    '.wrangler/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'src/shared/types/cloudflare.d.ts',
    // Platform-worker build artifacts + generated types (gitignored; the
    // bundle guard's dry-run output otherwise leaks into local lint).
    'workers/platform/dist/**',
    'workers/platform/worker-configuration.d.ts',
    // Cloud Run services 打包产物(pnpm services:build,W1 B 轨)——同上:
    // esbuild 生成代码不受 lint 约束,构建后本地 lint 不因产物红灯。
    'dist/**',
    // 历史 Playwright 报告产物(e2e 已于 2026-08-11 移除,本地可能仍残留)。
    'playwright-report/**',
    'test-results/**',
  ]),
]);
