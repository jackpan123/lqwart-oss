/**
 * services 层单测公共件(W1-D):复用 tests/kernel/helpers 的 PGlite 工厂
 * (真实 PG 迁移链 + money triggers + stub 注册表种子),外加:
 * - 内存版 MediaStore(r2 客户端以接口注入,单测不碰网络/真实 R2);
 * - 内存版 TaskBus(W1-D 端口的 fake:同名幂等 + 失败注入,单测不碰
 *   Cloud Tasks);
 * - stub 模型的 accept 快捷方式(stub-pixel / stub-clip,1 credit)。
 */
import { acceptJob } from '@/platform/kernel/accept';
import { compareStreamIds, type CachePort } from '@/shared/lib/cache/port';

import * as schema from '@/config/db/schema.postgres';

import type { MediaStore } from '../../services/shared/r2';
import type { TaskBus, TaskSpec } from '../../services/shared/taskbus';
import { testId, type KernelTestDb } from '../kernel/helpers';

export interface FakeMediaObject {
  bytes: number;
  contentType: string;
}

export interface FakeMedia {
  store: MediaStore;
  objects: Map<string, FakeMediaObject>;
}

export function fakeMediaStore(): FakeMedia {
  const objects = new Map<string, FakeMediaObject>();
  return {
    objects,
    store: {
      async put(key, bytes, contentType) {
        objects.set(key, {
          bytes:
            bytes instanceof ArrayBuffer ? bytes.byteLength : bytes.byteLength,
          contentType,
        });
      },
      async head(key) {
        return objects.has(key);
      },
      async signedUrl(key, ttlSeconds) {
        return `https://fake-media.test/${key}?ttl=${ttlSeconds}`;
      },
    },
  };
}

export interface FakeTaskBusHarness {
  bus: TaskBus;
  /** taskId → spec;测试可 delete() 模拟「task 已执行/已删除」(R3 形态)。 */
  tasks: Map<string, TaskSpec>;
  /** 置 true 模拟 CreateTask 故障(Push-R1 形态);受理侧不得因此 5xx。 */
  failCreate: boolean;
}

export function fakeTaskBus(): FakeTaskBusHarness {
  const tasks = new Map<string, TaskSpec>();
  const harness: FakeTaskBusHarness = {
    tasks,
    failCreate: false,
    bus: {
      async createTask(spec) {
        if (harness.failCreate) {
          throw new Error('fake taskbus: injected CreateTask failure');
        }
        if (tasks.has(spec.taskId)) return 'already_exists';
        tasks.set(spec.taskId, spec);
        return 'created';
      },
      async taskExists(taskId) {
        return tasks.has(taskId);
      },
    },
  };
  return harness;
}

export interface FakeCacheHarness {
  cache: CachePort;
  /** 置 true 模拟 Upstash 全故障(Push-R6 形态);发布侧必须吞掉。 */
  failOps: boolean;
  /** stream key → 已 XADD 的条目(断言用,追加序)。 */
  entries(key: string): { id: string; fields: Record<string, string> }[];
  /** key → 最近一次设置的 TTL(ms);不模拟真实过期,断言"设过"即可。 */
  ttls: Map<string, number>;
}

/**
 * 内存版 CachePort(W2 轨B1):Map + 数组,语义对齐 port.ts 的 Upstash
 * adapter(xrangeAfter 严格开区间、stream id 数值序)。
 */
export function fakeCache(): FakeCacheHarness {
  const strings = new Map<string, string>();
  const streams = new Map<
    string,
    { id: string; fields: Record<string, string> }[]
  >();
  const ttls = new Map<string, number>();
  let streamClock = 0;
  const guard = () => {
    if (harness.failOps) {
      throw new Error('fake cache: injected ops failure (Push-R6)');
    }
  };
  const harness: FakeCacheHarness = {
    failOps: false,
    ttls,
    entries: (key) => streams.get(key) ?? [],
    cache: {
      async setNxPx(key, value, ttlMs) {
        guard();
        if (strings.has(key)) return false;
        strings.set(key, value);
        ttls.set(key, ttlMs);
        return true;
      },
      async pttl(key) {
        guard();
        if (ttls.has(key)) return ttls.get(key)!;
        return strings.has(key) || streams.has(key) ? -1 : -2;
      },
      async incr(key) {
        guard();
        const next = Number(strings.get(key) ?? '0') + 1;
        strings.set(key, String(next));
        return next;
      },
      async pexpire(key, ttlMs) {
        guard();
        ttls.set(key, ttlMs);
      },
      async xadd(key, fields) {
        guard();
        const id = `${++streamClock}-0`;
        const list = streams.get(key) ?? [];
        list.push({ id, fields: { ...fields } });
        streams.set(key, list);
        return id;
      },
      async xrangeAfter(key, afterId, count) {
        guard();
        const list = (streams.get(key) ?? []).filter(
          (entry) => afterId === null || compareStreamIds(entry.id, afterId) > 0
        );
        return (count === undefined ? list : list.slice(0, count)).map(
          (entry) => ({ id: entry.id, fields: { ...entry.fields } })
        );
      },
    },
  };
  return harness;
}

export async function seedGrant(
  db: KernelTestDb,
  userId: string,
  // 默认额随 0052 面额换算等比放大(旧 1,000 × 17.68);调用方绝大多数只是
  // 要「够用就行」,数额本身不参与任何断言。
  credits = 17_680
) {
  await db.insert(schema.credit).values({
    id: testId('grant'),
    userId,
    ownerType: 'user' as const,
    ownerId: userId,
    transactionNo: testId('txn'),
    transactionType: 'grant',
    status: 'active',
    credits,
    remainingCredits: credits,
  });
}

/** stub 注册表行(迁移 0005 种子)上的真实 acceptJob。 */
export async function acceptStubJob(
  db: KernelTestDb,
  userId: string,
  opts: {
    mediaType?: 'image' | 'video';
    prompt?: string;
    deadlineMs?: number;
    /** 追加到 input 的结构化字段(图生图链路用 imageUrls/imageCount)。 */
    input?: Record<string, unknown>;
  } = {}
) {
  const isVideo = opts.mediaType === 'video';
  const result = await acceptJob(db, {
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    capability: isVideo ? 'video.t2v' : 'image.t2i',
    canonicalModelId: isVideo ? 'stub-clip' : 'stub-pixel',
    input: {
      prompt: opts.prompt ?? 'a boring services test prompt',
      ...opts.input,
    },
    deadlineMs: opts.deadlineMs,
  });
  if (result.outcome !== 'accepted') {
    throw new Error(`accept failed: ${result.outcome}`);
  }
  return result.job;
}
