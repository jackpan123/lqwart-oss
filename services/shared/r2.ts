/**
 * R2 S3-API 客户端(W1-D,ADR 0003 §2.1:R2 留任,Cloud Run 经 S3 API 写)。
 *
 * env.MEDIA binding → aws4fetch SigV4 直签(依赖面已在 repo)。接口刻意
 * 窄化为执行面所需:put(key, bytes, contentType) + head(key)。测试注入
 * 内存 fake,生产由 index 接线;构造需要 R2_ENDPOINT / R2_ACCESS_KEY_ID /
 * R2_SECRET_ACCESS_KEY / R2_BUCKET 四个 env,缺失时构造函数抛清晰错误 ——
 * 但 worker 启动**不预构造**(lazyMediaStore):无 R2 配置的冒烟/单测照跑,
 * 首次真正 put/head 时才失败(错误进 executor 既有的 stranded→reconciler
 * 收养路径,不 crash 进程)。owner 依赖:R2 API token 发放(登记在 W1 报告)。
 */
import { AwsClient } from 'aws4fetch';

export interface MediaStore {
  /** 覆盖写(幂等):R2 key 由 outputR2Key 决定,重放同键重写不重复。 */
  put(
    key: string,
    bytes: Uint8Array | ArrayBuffer,
    contentType: string
  ): Promise<void>;
  /** true = 对象存在;404 → false;其余状态抛错(网络/权限问题要暴露)。 */
  head(key: string): Promise<boolean>;
  /**
   * 预签名 GET URL(SigV4 query 签名)。
   *
   * 媒体桶可以绑定公开域名(NEXT_PUBLIC_MEDIA_BASE_URL),前端渲染产物走的是
   * 那条公开域拼接,不经本方法;本方法用于私有读取。
   *
   * Next 侧不持 R2 凭据 —— 那会变成第二份配置源,两边指向
   * 不同 bucket 时故障极隐蔽。若日后把桶改回私有,读面要么迁到 platform-api,
   * 要么才轮到给 Next 配凭据。
   *
   * ttl 上限由调用方定;R2/S3 SigV4 query 签名硬上限为 7 天。
   */
  signedUrl(key: string, ttlSeconds: number): Promise<string>;
}

const REQUIRED_ENV = [
  'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
] as const;

/** R2 四个必需 env 是否齐备(不构造 client;懒接线前的预检用)。 */
export function mediaConfiguredFromEnv(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return REQUIRED_ENV.every((name) => Boolean(env[name]));
}

export function r2StoreFromEnv(
  env: NodeJS.ProcessEnv = process.env
): MediaStore {
  const missing = REQUIRED_ENV.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(
      `R2 media store not configured: missing env ${missing.join(', ')} ` +
        '(owner dependency: R2 API token; see W1 report)'
    );
  }
  const endpoint = env.R2_ENDPOINT!.replace(/\/$/, '');
  const bucket = env.R2_BUCKET!;
  const client = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    service: 's3',
    // R2 的 SigV4 region 约定值('auto')
    region: 'auto',
  });
  const objectUrl = (key: string) =>
    `${endpoint}/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;

  return {
    async put(key, bytes, contentType) {
      // 显式 ArrayBuffer 背板:DOM lib 下 Uint8Array<ArrayBufferLike> 不可
      // 赋给 BodyInit(stub 适配器同款 S7 教训)。
      const body = toArrayBuffer(bytes);
      const response = await client.fetch(objectUrl(key), {
        method: 'PUT',
        headers: {
          'content-type': contentType,
          /*
           * 不带 cache-control 的对象,Cloudflare 边缘一律不缓存 ——
           * 生产实测 `cf-cache-status: DYNAMIC`,每张 7.7MB 的产物每次
           * 请求都回源 R2(2026-08-15)。产物是内容寻址的(key 里带
           * jobId/attempt/index,重放同键重写同内容),故 immutable 安全。
           */
          'cache-control': 'public, max-age=31536000, immutable',
        },
        body,
      });
      if (!response.ok) {
        throw new Error(
          `R2 put ${key} failed: ${response.status} ${await response
            .text()
            .then((t) => t.slice(0, 200))
            .catch(() => '')}`
        );
      }
      // 消费 body,避免 undici 连接悬挂
      await response.arrayBuffer().catch(() => undefined);
    },
    async head(key) {
      const response = await client.fetch(objectUrl(key), { method: 'HEAD' });
      await response.arrayBuffer().catch(() => undefined);
      if (response.status === 404) return false;
      if (!response.ok) {
        throw new Error(`R2 head ${key} failed: ${response.status}`);
      }
      return true;
    },
    async signedUrl(key, ttlSeconds) {
      // X-Amz-Expires 必须在**签名前**入 query —— aws4fetch 把整个 query
      // 串纳入 canonical request,签完再追加参数会让签名失效(403)。
      const url = new URL(objectUrl(key));
      url.searchParams.set('X-Amz-Expires', String(Math.floor(ttlSeconds)));
      const signed = await client.sign(url.toString(), {
        method: 'GET',
        aws: { signQuery: true },
      });
      return signed.url;
    },
  };
}

function toArrayBuffer(bytes: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) return bytes;
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

/**
 * 惰性包装:首次 put/head 才真正构造(并缓存)。worker 启动阶段绝不因
 * R2 env 缺失而 crash —— 与 db.ts 的「未配置保持稳」纪律同款。
 */
export function lazyMediaStore(
  factory: () => MediaStore = () => r2StoreFromEnv()
): MediaStore {
  let inner: MediaStore | null = null;
  const get = () => (inner ??= factory());
  return {
    put: (key, bytes, contentType) => get().put(key, bytes, contentType),
    head: (key) => get().head(key),
    signedUrl: (key, ttlSeconds) => get().signedUrl(key, ttlSeconds),
  };
}
