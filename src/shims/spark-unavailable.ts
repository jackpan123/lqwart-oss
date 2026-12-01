/**
 * Server-side stand-in for `@sparkjsdev/spark` (the Gaussian-splat renderer).
 *
 * Spark ships a 4.7 MB bundle with an inlined WASM decoder. It is imported
 * dynamically, inside a `useEffect`, from a `'use client'` component — so the
 * server never *runs* it — but Next still emits an SSR chunk for it, and
 * OpenNext packs that chunk into the Cloudflare Worker. Measured: the Worker
 * went from 8.53 MB to 10.22 MB gzipped, past Cloudflare's 10 MB ceiling, and
 * the deploy fails. `dynamic(..., { ssr: false })` does not prevent this — the
 * module still lands in the server graph.
 *
 * next.config.mjs therefore aliases this specifier here for the `node`
 * condition only; browser builds resolve the real package.
 *
 * Reaching any export means splat rendering was attempted outside the browser —
 * a real bug, so fail loudly rather than render nothing.
 */
function unavailable(): never {
  throw new Error(
    '@sparkjsdev/spark is browser-only; it was excluded from the server build (see next.config.mjs).'
  );
}

export class SparkRenderer {
  constructor() {
    unavailable();
  }
}

export class SplatMesh {
  constructor() {
    unavailable();
  }
}

export class PackedSplats {
  constructor() {
    unavailable();
  }
}

export class SplatLoader {
  constructor() {
    unavailable();
  }
}

/**
 * `dyno` 是真包里的一整个命名空间(dynoFloat / dynoBlock / Gsplat …),入场动画的
 * 着色器修改器全走它。替身没法逐个列全 —— 用 Proxy 让**任何**属性访问都炸,
 * 与其他导出同一个语义:在浏览器之外碰到它就是 bug。
 */
export const dyno: Record<string, never> = new Proxy(
  {},
  { get: () => unavailable() }
) as Record<string, never>;
