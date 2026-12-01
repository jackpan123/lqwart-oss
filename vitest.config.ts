import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      /*
       * `server-only` 在 node 下解析不到(它靠 client/server 条件导出干活)。
       * 指向一个空 stub,而不是把 import 从被测模块里删掉 —— 后者等于为了
       * 能测而拆掉生产的构建期保护。见 tests/stubs/server-only.ts。
       */
      'server-only': fileURLToPath(
        new URL('./tests/stubs/server-only.ts', import.meta.url)
      ),
    },
  },
  test: {
    environment: 'node',
    // Media URLs in fixtures use this host; production reads it from the environment too.
    env: { NEXT_PUBLIC_MEDIA_BASE_URL: 'https://media.example.com' },
    /*
     * next-intl 的 dist 里写的是裸 `import 'next/server'`,而 next 包没有
     * exports 映射 —— 被 vitest 外部化(交给 Node 原生 ESM)时解析器不会替
     * 你补 `.js`,于是任何 import 到 next-intl middleware 的测试在**收集
     * 阶段**就死于「Cannot find module .../next/server」,报错指向 next-intl
     * 的文件、跟被测代码毫无关系。inline 让 vite 自己解析这个包即可。
     */
    server: { deps: { inline: ['next-intl'] } },
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    exclude: ['tests/e2e/**'],
    clearMocks: true,
    restoreMocks: true,
    /*
     * 默认 10s 对本仓库的 PGlite 基座不够 —— 但不是「测试慢」,是**每个 worker
     * 进程的第一次**要在内存里跑完整迁移链把模板建出来
     * (`tests/kernel/helpers.ts` 之后 clone datadir,快 10 倍)。
     * 于是这笔一次性开销由「该 worker 里最先跑的那个文件的第一个 beforeEach」
     * 承担,谁摊上是随机的 —— 表现就是「本地全绿,CI 上随机某个文件的
     * beforeEach 报 Hook timed out」,而报错的文件与真正的原因毫无关系。
     *
     * 迁移链每加一条就更接近这条线:0015(资产库 5 张侧表)之后 CI 上首次撞线。
     * 提到 60s 是给建模板留余量,不是给单个用例放水 —— 单个用例真跑 60s
     * 说明它有别的问题,那时该查的是那个用例。
     */
    hookTimeout: 60_000,
    /*
     * 给每个 fork 开 --expose-gc(2026-08-21):PGlite 每个用例一份 WASM 线性
     * 内存,`tests/kernel/helpers.ts` 在用例结束时 close() 并催一次 gc ——
     * 没有这一刀,一个 35 用例的文件峰值 RSS 5.2 GB(实测),8 GB 的 Cloud
     * Build 机上 fork 被 cgroup 打死,vitest 只报「Channel closed」。开了之后
     * 同一文件峰值 1.4 GB。只影响 fork 进程的 node 参数,不影响被测代码。
     */
    pool: 'forks',
    poolOptions: {
      forks: {
        execArgv: ['--expose-gc'],
      },
    },
  },
});
