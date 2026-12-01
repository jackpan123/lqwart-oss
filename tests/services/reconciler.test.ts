/**
 * reconciler 单测(W1-D 建立;W1-E 随模块迁至 platform-executor):裁决树
 * 主线 —— 收养修复(provider 权威 completed → persist + settle)、
 * EXPIRED_NO_ATTEMPT、registry 活性豁免。W1-E 起受理事务内建 attemptNo=1
 * 的派发账本行,「有无供应商任务」由该行的 providerTaskId 是否落值承载。
 */
import { transitionJob } from '@/platform/kernel/state';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  apiKeyFor,
  VIDEO_ADAPTERS,
} from '../../services/platform-executor/src/adapters';
import {
  r2OrphanPass,
  reconcilePass,
  type ReconcilerDeps,
} from '../../services/platform-executor/src/reconciler';
import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';
import { acceptStubJob, fakeMediaStore, seedGrant } from './helpers';

describe('reconciler (reconcilePass adjudication tree; W1-E home: platform-executor)', () => {
  let db: KernelTestDb;
  let userId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    await seedGrant(db, userId);
  });

  function deps(overrides: Partial<ReconcilerDeps> = {}): ReconcilerDeps {
    return {
      db,
      media: fakeMediaStore().store,
      videoAdapters: VIDEO_ADAPTERS,
      apiKeyFor: (slug) => apiKeyFor(slug, {} as NodeJS.ProcessEnv),
      // registry 的生产实现已是 liveLeaseRegistry(未过期派发租约);
      // 单测注入 fake 直接钻裁决树的让路分支。
      registry: { has: () => false },
      ...overrides,
    };
  }

  /** 造一个「跑到 RUNNING 后进程死掉」的过期视频 job。 */
  async function strandedVideoJob(opts: {
    withProviderTask: boolean;
    /** 追加到 job.input 的结构化字段(元信息用例传 tool / 参考图)。 */
    input?: Record<string, unknown>;
  }) {
    const job = await acceptStubJob(db, userId, {
      mediaType: 'video',
      prompt: 'crash adoption clip',
      deadlineMs: -10 * 60_000, // 已过期(grace 120s 之外)
      ...(opts.input ? { input: opts.input } : {}),
    });
    await transitionJob(db, job.id, 'ACCEPTED', 'QUEUED');
    await transitionJob(db, job.id, 'QUEUED', 'DISPATCHING');
    await transitionJob(db, job.id, 'DISPATCHING', 'RUNNING');
    if (opts.withProviderTask) {
      // 受理事务已内建 attemptNo=1 的账本行(providerTaskId=null);这里
      // 镜像执行器提交成功后的写入(providerTaskId + RUNNING,派发段收口
      // DISPATCHED)。stub 任务 id 自带生命周期:createdAt 在过去、delay 0
      // → provider 的权威答案已是 completed(CF-R5 引擎丢失钻演的同款性质)。
      await db
        .update(schema.jobAttempt)
        .set({
          providerTaskId: `stub::${Date.now() - 5_000}::0::completed::${testId('n')}`,
          state: 'RUNNING',
          dispatchState: 'DISPATCHED',
        })
        .where(eq(schema.jobAttempt.jobId, job.id));
    }
    return job;
  }

  it('adopts a dead-instance RUNNING job with a provider task: repair-settles to SUCCEEDED', async () => {
    const media = fakeMediaStore();
    const job = await strandedVideoJob({ withProviderTask: true });

    const result = await reconcilePass(deps({ media: media.store }));
    expect(result.processed).toBe(1);
    expect(result.repaired).toBe(1);
    expect(result.alerts).toEqual([]);

    const [jobRow] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, job.id));
    expect(jobRow.state).toBe('SUCCEEDED');

    const [reservation] = await db
      .select()
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, job.reservationId!));
    expect(reservation.state).toBe('CAPTURED');

    const assets = await db
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.jobId, job.id));
    expect(assets).toHaveLength(1);
    expect(media.objects.has(assets[0].r2Key)).toBe(true);
  });

  /*
   * §4.4 方案 A(persistVideoOutput 内部重查 job 行)优于方案 B(扩 ctx)的
   * **唯一机器判定**。
   *
   * reconciler 走的是 findOverdueJobs 的 OverdueJob(kernel/reconcile.ts),
   * 那个 select 里既没有 input 也没有 canonical_model_id —— 方案 B 要么改
   * 内核查询,要么就造出「poll 车道修出来的产物有 prompt、reconciler 修出来
   * 的没有」这种按修复路径分叉的永久数据不一致,而两边都不会报错。
   */
  it('收养修复出来的产物同样带产品面元信息(方案 A:persist 内部重查 job 行)', async () => {
    const media = fakeMediaStore();
    const job = await strandedVideoJob({
      withProviderTask: true,
      input: {
        tool: 'image-to-video',
        imageUrls: ['https://cdn.test/keyframe.png'],
      },
    });

    const result = await reconcilePass(deps({ media: media.store }));
    expect(result.repaired).toBe(1);

    const [asset] = await db
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.jobId, job.id));
    const meta = await db
      .select()
      .from(schema.mediaAssetMeta)
      .where(eq(schema.mediaAssetMeta.assetId, asset.id));
    expect(meta).toHaveLength(1);
    expect(meta[0].source).toBe('kernel');
    expect(meta[0].prompt).toBe('crash adoption clip');
    expect(meta[0].toolSlug).toBe('image-to-video');
    expect(meta[0].modelSlug).toBe('stub-clip');
    expect(JSON.parse(meta[0].inputRefs!)).toEqual([
      'https://cdn.test/keyframe.png',
    ]);
  });

  it('expires a dead-instance job whose attempt never reached a provider: FAILED(EXPIRED_NO_ATTEMPT) + hold released', async () => {
    // 受理内建的 attempt 行 providerTaskId=null = 无可计费工作(裁决树同一分支)。
    const job = await strandedVideoJob({ withProviderTask: false });

    const result = await reconcilePass(deps());
    expect(result.repaired).toBe(1);

    const [jobRow] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, job.id));
    expect(jobRow.state).toBe('FAILED');
    expect(jobRow.errorCode).toBe('EXPIRED_NO_ATTEMPT');

    const [reservation] = await db
      .select()
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, job.reservationId!));
    expect(reservation.state).toBe('RELEASED');
  });

  it('leaves a job alone while the registry says its executor is alive', async () => {
    // registry 的生产实现已是 liveLeaseRegistry(未过期派发租约);此处
    // 继续注入 fake registry,单测 reconcilePass 的让路行为本身。
    const job = await strandedVideoJob({ withProviderTask: true });

    const result = await reconcilePass(
      deps({ registry: { has: (id) => id === job.id } })
    );
    expect(result.processed).toBe(1);
    expect(result.repaired).toBe(0);

    const [jobRow] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, job.id));
    expect(jobRow.state).toBe('RUNNING'); // ownership kept
  });

  it('never-started overdue jobs expire with EXPIRED_BEFORE_START', async () => {
    const job = await acceptStubJob(db, userId, {
      deadlineMs: -10 * 60_000,
    });
    const result = await reconcilePass(deps());
    expect(result.repaired).toBe(1);
    const [jobRow] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, job.id));
    expect(jobRow.state).toBe('EXPIRED');
    expect(jobRow.errorCode).toBe('EXPIRED_BEFORE_START');
  });

  it('r2 orphan pass: STORED asset without an R2 object lands one dlq record (deduped across passes)', async () => {
    const media = fakeMediaStore();
    const job = await acceptStubJob(db, userId);
    await db.insert(schema.mediaAsset).values({
      id: testId('asset'),
      jobId: job.id,
      ownerType: 'user',
      ownerId: userId,
      r2Key: `gen/${job.id}/a1/o0.png`,
      contentType: 'image/png',
      bytes: 42,
      state: 'STORED',
      createdAt: new Date(Date.now() - 30 * 60_000), // 出了 10min 提交宽限
    });
    const first = await r2OrphanPass(db, media.store);
    expect(first).toEqual({ scanned: 1, orphans: 1 });
    const second = await r2OrphanPass(db, media.store);
    expect(second).toEqual({ scanned: 1, orphans: 0 }); // 未 replay 不重复告警
    const dlq = await db.select().from(schema.dlqRecord);
    expect(dlq).toHaveLength(1);
    expect(dlq[0].source).toBe('r2-audit');
    expect(dlq[0].payload).toBe(`gen/${job.id}/a1/o0.png`);
  });
});
