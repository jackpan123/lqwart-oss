/**
 * POST /api/director/scripts/parse —— 长剧本结构化(micro-drama Quick Start
 * 的导入路径,0108/S3)。
 *
 * 职责链:session 门 → zod → 每用户每日次数闸 → 模型层(快模型 + 50s,
 * 跑在路由里不上 executor —— Worker 墙钟约 65s)。**不落库**:解析产物随
 * stories POST 的 series 载荷落 series doc;这里是纯函数面,重复提交同一份
 * 剧本只是多付一次解析费(次数闸挡的就是这个)。模型层回 null(未配 key /
 * 超时 / 形状不过 zod)→ 422,前端留「保留原文直接建剧」的活路。
 */
import {
  ScriptParseInput,
  ScriptParseOutput,
} from '@/shared/contracts/director-script';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { cacheFromEnv, type CachePort } from '@/shared/lib/cache/port';
import { parseDirectorScript } from '@/shared/models/director-script-parse';
import { getSignUser } from '@/shared/models/user';

/*
 * 每用户每日次数闸(20 次/日)。仓里现成的限流设施是 rate-limit.ts 的
 * **最小间隔**闸,语义不合;CachePort 的 incr/pexpire 正好是日窗计数
 * 原语 —— 同 rate-limit.ts 的双后端纪律:env 有 Upstash 凭据 → Redis
 * 计数(跨 isolate / 跨重启),env 不齐或 Redis 故障 → 进程内 Map 兜底
 * (per-isolate,软上限;限流是保护性功能,Redis 故障不放大故障)。
 */
const SCRIPT_PARSE_DAILY_LIMIT =
  Number(process.env.DIRECTOR_SCRIPT_PARSE_DAILY_LIMIT) || 20;
/** 键活到后天:跨日边界前几分钟建的键,次日还要续着计。 */
const QUOTA_KEY_TTL_MS = 48 * 3_600_000;
/** 进程内兜底的上界:满了就把非当日的键全清掉(一日一用户一键)。 */
const MEMORY_STORE_MAX = 5_000;

let sharedCache: CachePort | null | undefined;

function getSharedCache(): CachePort | null {
  if (sharedCache === undefined) {
    sharedCache = cacheFromEnv(process.env);
  }
  return sharedCache;
}

declare global {
  var __directorScriptParseQuotaStore: Map<string, number> | undefined;
}

function getMemoryStore(): Map<string, number> {
  if (!globalThis.__directorScriptParseQuotaStore) {
    globalThis.__directorScriptParseQuotaStore = new Map();
  }
  return globalThis.__directorScriptParseQuotaStore;
}

/** 当日计数 +1 后是否超限(UTC 日界)。 */
async function hitDailyQuota(userId: string): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const key = `director-script-parse:${userId}:${day}`;

  const cache = getSharedCache();
  if (cache) {
    try {
      const count = await cache.incr(`rl:${key}`);
      if (count === 1) await cache.pexpire(`rl:${key}`, QUOTA_KEY_TTL_MS);
      return count > SCRIPT_PARSE_DAILY_LIMIT;
    } catch (err) {
      console.warn(
        '[api/director/scripts/parse] redis quota failed; falling back to in-process store',
        err
      );
      // fall through:进程内路径兜底。
    }
  }

  const store = getMemoryStore();
  if (store.size >= MEMORY_STORE_MAX) {
    for (const k of store.keys()) {
      if (!k.endsWith(day)) store.delete(k);
    }
  }
  const count = (store.get(key) ?? 0) + 1;
  store.set(key, count);
  return count > SCRIPT_PARSE_DAILY_LIMIT;
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = ScriptParseInput.safeParse(
      await request.json().catch(() => undefined)
    );
    if (!parsed.success) {
      return errorJson('validation', 'invalid request body', {
        details: parsed.error.issues,
      });
    }

    /* 闸在调用之前:zod 不过的请求不烧配额,烧配额的一定会打一次模型。 */
    if (await hitDailyQuota(user.id)) {
      return errorJson(
        'rate_limited',
        `daily script parse limit reached (${SCRIPT_PARSE_DAILY_LIMIT}/day)`,
        { retryable: true }
      );
    }

    const output = await parseDirectorScript(user.id, parsed.data);
    if (!output) {
      // ErrorCode 是冻结词表(http-envelope.ts):422 只有 model_unavailable
      // 一个码,details.reason 区分「解析没出来」与「模型不可用」。
      return errorJson(
        'model_unavailable',
        'script could not be parsed — try a shorter or clearer script',
        { retryable: true, details: { reason: 'parse_failed' } }
      );
    }
    return itemJson(ScriptParseOutput.parse(output));
  } catch (err) {
    console.error('[api/director/scripts/parse] failed', err);
    return errorJson('internal', 'script parse failed');
  }
}
