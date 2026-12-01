/**
 * workerd 专属全局类型的**最小手写垫片**(批⑨,车道 R)。
 *
 * 为什么不装 @cloudflare/workers-types、也不提交 `pnpm cf:typegen` 的产物:
 * 那套运行时类型会重定义全局 Request / Response / WebSocket,与本仓 tsconfig
 * `lib: ["dom"]` 的 Next 应用类型宇宙打架(tsconfig `exclude` 注释里的旧伤);
 * `src/shared/types/cloudflare.d.ts` 是 typegen 的输出路径、在 .gitignore 里,
 * CI 从不生成它。于是这里只声明 lib.dom **没有**的那几个名字(以及 lib.dom
 * 的 WebSocket / ResponseInit 少掉的两个成员),而且名字、形状与真
 * 即可,业务代码一行不用改。
 *
 * 只给 src/worker.ts + src/platform/relay/* 用;app 侧代码继续按
 * postgres.ts / agent-relay-publish.ts 的做法结构化地 cast env。
 * 这里刻意**不**扩 OpenNext 的全局 `CloudflareEnv`:app 侧对 binding 的
 * 读取都是 cast,一旦这里再declare一份,两边形状漂移就是「谁对」的争论。
 */

/** OpenNext 生成的入口(.open-next/worker.js);wrangler.jsonc `alias` 指过去。 */
declare module '#open-next-worker' {
  const handler: {
    fetch(
      request: Request,
      env: unknown,
      ctx: ExecutionContext
    ): Promise<Response>;
  };
  export default handler;
  /* OpenNext 缓存用的三个 DO 类(本仓未启用,但入口必须转出)。 */
  export class DOQueueHandler {}
  export class DOShardedTagCache {}
  export class BucketCachePurge {}
}

declare module 'cloudflare:workers' {
  /**
   * DO 基类(workerd 运行时提供;wrangler 打包时把 `cloudflare:*` 留作外部
   * 模块)。生命周期方法全是可选的,Hibernation WebSocket API 就靠 webSocket*
   * 三个钩子。
   */
  export abstract class DurableObject<Env = unknown> {
    constructor(ctx: DurableObjectState, env: Env);
    protected readonly ctx: DurableObjectState;
    protected readonly env: Env;
    fetch?(request: Request): Response | Promise<Response>;
    alarm?(): void | Promise<void>;
    webSocketMessage?(
      ws: WebSocket,
      message: string | ArrayBuffer
    ): void | Promise<void>;
    webSocketClose?(
      ws: WebSocket,
      code: number,
      reason: string,
      wasClean: boolean
    ): void | Promise<void>;
    webSocketError?(ws: WebSocket, error: unknown): void | Promise<void>;
  }
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface DurableObjectId {
  toString(): string;
  equals(other: DurableObjectId): boolean;
  /** 只有 `idFromName` 造出来的 id 才带 name。 */
  readonly name?: string;
}

/* 泛型参数与 workers-types 同形(那边是 DO 类,用来推 RPC 方法);这里不用它。 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
interface DurableObjectStub<T = undefined> {
  readonly id: DurableObjectId;
  readonly name?: string;
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface DurableObjectNamespace<T = undefined> {
  idFromName(name: string): DurableObjectId;
  idFromString(id: string): DurableObjectId;
  newUniqueId(): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub<T>;
}

interface DurableObjectStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteAll(): Promise<void>;
}

interface DurableObjectState {
  readonly id: DurableObjectId;
  readonly storage: DurableObjectStorage;
  waitUntil(promise: Promise<unknown>): void;
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
  /* Hibernation WebSocket API */
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WebSocket[];
  setWebSocketAutoResponse(pair?: WebSocketRequestResponsePair): void;
  getWebSocketAutoResponse(): WebSocketRequestResponsePair | null;
}

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
}

declare class WebSocketRequestResponsePair {
  constructor(request: string, response: string);
  readonly request: string;
  readonly response: string;
}

/*
 * lib.dom 的 WebSocket / ResponseInit 各少一个 workerd 成员(与 workers-types
 * 同形,接口合并):worker 侧(非 DO)收下 WebSocketPair 的 server 端要先
 * `accept()` 才能 send / close(rejectUpgrade 走这条);101 应答要带 `webSocket`。
 */
interface WebSocket {
  accept(): void;
}

interface ResponseInit {
  webSocket?: WebSocket | null;
}
