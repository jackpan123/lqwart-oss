/**
 * Cloudflare Worker 自定义入口(批⑨,车道 R):在 OpenNext 生成的 fetch
 * handler 前面加一层 —— `/api/agent/ws` 的 WebSocket 升级走 Durable Object
 * 中枢(AgentRelay),其余请求原样交给 OpenNext(整个 Next.js 应用)。
 *
 * `#open-next-worker` 是 wrangler.jsonc `alias` 指向 `.open-next/worker.js`
 * 的别名(`pnpm cf:build` 之后才存在)。**不用相对路径**的原因:tsconfig
 * `allowJs` 会让 tsc 顺着相对 import 把 33 MB 的
 * `.open-next/server-functions/default/handler.mjs` 整个拉进类型检查;而
 * `.open-next` 不存在时(CI 只跑 typecheck)相对 import 又直接报错。别名 +
 * src/shared/types/cloudflare-workers.d.ts 里的 `declare module` 让两种状态
 * 下 typecheck 都稳定,wrangler(esbuild)打包时再把别名换成真文件。
 *
 * OpenNext 生成物导出的三个 DO 类(DOQueueHandler / DOShardedTagCache /
 * BucketCachePurge,`grep ^export .open-next/worker.js` 实查)照原样转出:
 * 本仓 open-next.config 没启用它们,但 wrangler 只认入口模块的导出,少转
 * 一个就是哪天启用缓存 DO 时的静默失联。
 */
import handler from '#open-next-worker';
import { measureResponse } from './platform/performance/response-timing';

import {
  AGENT_WS_PATH,
  handleAgentWs,
  isWebSocketUpgrade,
  rejectUpgrade,
  type AgentRelayWorkerEnv,
} from './platform/relay/agent-relay';
import { WS_CLOSE } from './platform/relay/ws-token';

export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
} from '#open-next-worker';
export { AgentRelay } from './platform/relay/agent-relay';

const worker = {
  async fetch(
    request: Request,
    env: AgentRelayWorkerEnv,
    ctx: ExecutionContext
  ): Promise<Response> {
    if (new URL(request.url).pathname === AGENT_WS_PATH) {
      try {
        return await handleAgentWs(request, env);
      } catch (err) {
        /* 中枢这条路怎么坏都只坏它自己,绝不碰 Next。handleAgentWs 自己已把
           能预见的失败翻成关闭码,这里是最后一道网。浏览器**看不到**握手失败
           的 HTTP 状态码(只有 onclose(1006)),所以是升级请求就同样先升级、
           再用 4503 关掉(客户端退避重连);不是升级请求才回 503。 */
        console.warn('[worker] agent websocket upgrade failed', err);
        if (isWebSocketUpgrade(request)) {
          try {
            return rejectUpgrade(
              WS_CLOSE.RELAY_ERROR,
              'agent relay unavailable'
            );
          } catch {
            // 连 WebSocketPair 都造不出来:退回 HTTP,客户端按 1006 退避。
          }
        }
        return new Response('agent relay unavailable', { status: 503 });
      }
    }
    return measureResponse(request, () => handler.fetch(request, env, ctx));
  },
};

export default worker;
