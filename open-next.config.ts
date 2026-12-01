import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import r2IncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache';
import { withRegionalCache } from '@opennextjs/cloudflare/overrides/incremental-cache/regional-cache';
import doQueue from '@opennextjs/cloudflare/overrides/queue/do-queue';
import doShardedTagCache from '@opennextjs/cloudflare/overrides/tag-cache/do-sharded-tag-cache';

import { traceCache } from './src/platform/performance/response-timing';

/**
 * 页面缓存(2026-09-18 线上实测后补上):此前这里是空配置,等于没有增量缓存 ——
 * 带 `revalidate = 3600` 的公共页(首页 / 定价 / 博客 / 工具页)每一次请求都完整
 * 重渲染,`unstable_cache` 的 config 读取也每次打库。实测任何页面首字节 3~5 秒:
 * Worker 冷启动(33 MB handler.mjs 求值)2~3 秒 + 跨美国的十来次 Hyperdrive
 * 往返 1.5~4 秒;中间件写的 `s-maxage=3600` 对 Worker 直出的响应不生效,CDN
 * 从不缓存 HTML。
 *
 * - incrementalCache:R2(`NEXT_INC_CACHE_R2_BUCKET`,桶名见 wrangler.jsonc),
 *   存 ISR 页面 / fetch 缓存 / unstable_cache 条目。
 * - tagCache:分片 Durable Object(`NEXT_TAG_CACHE_DO_SHARDED`),让后台保存配置时
 *   的 `revalidateTag('configs')` 真能失效缓存,而不是等一小时。
 * - queue:Durable Object(`NEXT_CACHE_DO_QUEUE`)承接 ISR 后台重验证。
 * - enableCacheInterception:命中缓存的公共页在路由层直接回,不再 `import()`
 *   那个 33 MB 的服务端包 —— 这是冷启动从秒级降到毫秒级的关键(见
 *   .open-next/worker.js 的按需 import)。
 *
 * 哪些页会被缓存由 Next 自己判定:读了 cookies()/headers() 的页面是动态的,永远
 * 不进缓存(#114 就是 ISR 页撞 cookies() 炸出来的);(app) 组的个性化工作台段没有
 * `revalidate`,本来就是动态渲染。三个 DO 类由 src/worker.ts 原样转出。
 */
const config = defineCloudflareConfig({
  incrementalCache: traceCache(
    withRegionalCache(traceCache(r2IncrementalCache, 'r2'), {
      mode: 'short-lived',
      // Keep Next 16 SWR tag validation; refresh R2 data outside the response path.
      bypassTagCacheOnCacheHit: false,
      shouldLazilyUpdateOnCacheHit: true,
    }),
    'regional'
  ),
  tagCache: traceCache(
    doShardedTagCache({ baseShardSize: 12, regionalCache: true }),
    'tag'
  ),
  queue: doQueue,
  enableCacheInterception: true,
});

// Webpack shares server dependencies across routes. Turbopack duplicated the
// MDX source and other server chunks in the single Worker bundle.
config.buildCommand = 'pnpm exec next build --webpack';

export default config;
