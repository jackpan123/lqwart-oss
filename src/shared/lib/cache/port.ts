/**
 * CachePort 端口 + Upstash Redis REST adapter(W2 轨B1,ADR 0005 §2.1)。
 *
 * 架构硬线(设计 spec / ADR 0005):Redis 只承载瞬态数据 —— 缓存、限流
 * 计数、短期进度事件(Streams);**永不为业务权威**,任何疑点回退
 * Postgres。因此本端口刻意只暴露瞬态原语(SET NX PX / INCR / PEXPIRE /
 * XADD / XRANGE),不提供通用 get/del —— 没有"从 Redis 读业务真相"的面。
 * 调用方(services/shared/progress.ts 等)必须自带吞错:Redis 任何故障
 * 不得阻断生成主链路(Push-R6 判定线)。
 *
 * adapter 用 @upstash/redis 官方 REST 客户端(HTTP 单发,无连接池,
 * min=0 冷启零负担 —— taskbus.ts 轻依赖纪律的同族选择);fetchImpl 注入
 * 时换成自带的极简 Requester(单测不碰网络,taskbus fetchImpl 同款测缝)。
 *
 * Push-R6 注入点:failOps 钩子返回 true 时所有操作直接抛错(照 taskbus
 * failCreate 范式);另一条注入路径是凭据置换(无效 token → 每个操作在
 * HTTP 层失败),两条都由调用方的吞错消化。
 */
import { Redis, type Requester } from '@upstash/redis';

export interface CachePort {
  /** SET key value NX PX ttlMs;true = 本次写入成功(键此前不存在)。 */
  setNxPx(key: string, value: string, ttlMs: number): Promise<boolean>;
  /** 剩余 TTL(ms);-1 = 无过期,-2 = 键不存在(Redis 原语义)。 */
  pttl(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  pexpire(key: string, ttlMs: number): Promise<void>;
  /** XADD key * field value ...;返回自动分配的 stream id。 */
  xadd(key: string, fields: Record<string, string>): Promise<string>;
  /**
   * XRANGE:严格在 afterId **之后**的条目(开区间,"(" 前缀 + 防御性
   * 过滤双保险);afterId=null 从头('-')读起。SSE 断点续读
   * (Last-Event-ID)的读原语。
   */
  xrangeAfter(
    key: string,
    afterId: string | null,
    count?: number
  ): Promise<{ id: string; fields: Record<string, string> }[]>;
}

export interface UpstashCacheOptions {
  url: string;
  token: string;
  /** 注入 = 走自带极简 Requester(单测不碰网络);缺省走官方 HTTP 栈。 */
  fetchImpl?: typeof fetch;
  /** Push-R6 注入点(照 taskbus failCreate 范式):返回 true 时所有操作直接抛错。 */
  failOps?: () => boolean | Promise<boolean>;
}

/**
 * stream id("<ms>-<seq>")数值序比较;字符串字典序在位数变化处会错序,
 * 必须按两段数值比。SSE 读端与 fake 同用此序。
 */
export function compareStreamIds(a: string, b: string): number {
  const [aMs, aSeq] = splitStreamId(a);
  const [bMs, bSeq] = splitStreamId(b);
  if (aMs !== bMs) return aMs < bMs ? -1 : 1;
  if (aSeq !== bSeq) return aSeq < bSeq ? -1 : 1;
  return 0;
}

function splitStreamId(id: string): [number, number] {
  const dash = id.indexOf('-');
  if (dash === -1) return [Number(id), 0];
  return [Number(id.slice(0, dash)), Number(id.slice(dash + 1))];
}

export function createUpstashCache(opts: UpstashCacheOptions): CachePort {
  const redis = opts.fetchImpl
    ? new Redis(fetchRequester(opts.url, opts.token, opts.fetchImpl))
    : new Redis({ url: opts.url, token: opts.token });

  const guard = async (): Promise<void> => {
    if (await opts.failOps?.()) {
      throw new Error('cache: operation failed by validation-flag injection (Push-R6)');
    }
  };

  return {
    async setNxPx(key, value, ttlMs) {
      await guard();
      const result = await redis.set(key, value, { nx: true, px: ttlMs });
      return result === 'OK';
    },
    async pttl(key) {
      await guard();
      return redis.pttl(key);
    },
    async incr(key) {
      await guard();
      return redis.incr(key);
    },
    async pexpire(key, ttlMs) {
      await guard();
      await redis.pexpire(key, ttlMs);
    },
    async xadd(key, fields) {
      await guard();
      return redis.xadd(key, '*', fields);
    },
    async xrangeAfter(key, afterId, count) {
      await guard();
      // "(" 前缀 = 开区间(Redis ≥6.2,Upstash 支持);再叠一层显式比较
      // 过滤,把「严格在 afterId 之后」钉死成本端口语义而非服务端行为。
      const start = afterId === null ? '-' : `(${afterId}`;
      const raw =
        count === undefined
          ? await redis.xrange<Record<string, unknown>>(key, start, '+')
          : await redis.xrange<Record<string, unknown>>(key, start, '+', count);
      return Object.entries(raw)
        .filter(([id]) => afterId === null || compareStreamIds(id, afterId) > 0)
        .sort(([a], [b]) => compareStreamIds(a, b))
        .map(([id, fields]) => ({ id, fields: stringifyFields(fields) }));
    },
  };
}

/**
 * @upstash/redis 的 XRANGE 反序列化会对 field 值尝试 JSON.parse(SDK
 * deserialize 行为);端口契约是 Record<string,string>,这里把非字符串
 * 值重新 stringify —— 对本仓约定(单 `json` 字段存 JSON 对象)是无损
 * 往返。
 */
function stringifyFields(fields: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, value] of Object.entries(fields)) {
    out[field] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  return out;
}

/**
 * 极简 Upstash REST Requester:POST <url> body=JSON 命令数组,
 * `{result}` / `{error}` 回包(官方 REST 协议)。仅 fetchImpl 注入时
 * 使用 —— 生产走 SDK 自带 HTTP 栈(重试 + base64 编码)。
 */
function fetchRequester(
  url: string,
  token: string,
  fetchImpl: typeof fetch
): Requester {
  const base = url.replace(/\/$/, '');
  return {
    request: async <TResult = unknown>(req: {
      path?: string[];
      body?: unknown;
    }) => {
      const response = await fetchImpl([base, ...(req.path ?? [])].join('/'), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(req.body),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        result?: TResult;
        error?: string;
      };
      if (!response.ok && payload.error === undefined) {
        throw new Error(`upstash cache: HTTP ${response.status}`);
      }
      return payload;
    },
  };
}

/**
 * env 齐备才构造;缺任一 → null,调用方 fail-open(进度通道静默关闭,
 * 生成主链路照常 —— 「未配置进程要稳」的既定姿态,taskbus/DSN 同款)。
 * overrides 供 index.ts 接注入钩(failOps ← kernel.cache_ops_fail flag)。
 */
export function cacheFromEnv(
  env: {
    UPSTASH_REDIS_REST_URL?: string;
    UPSTASH_REDIS_REST_TOKEN?: string;
    /** 允许直接传 process.env(其余键忽略)。 */
    [key: string]: string | undefined;
  },
  overrides: Partial<UpstashCacheOptions> = {}
): CachePort | null {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return createUpstashCache({ url, token, ...overrides });
}
