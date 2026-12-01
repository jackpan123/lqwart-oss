/**
 * 执行引擎共用件单测(W1-E):tests/services/executor.test.ts 的移植。
 *
 * 旧文件经已退役的 platform-worker executeJob(常驻 await 循环形态)驱动;
 * ADR 0005 推送化后,车道级用例明确放弃,由 executor-service.test.ts 的
 * 推送车道用例继任:
 * - 「video async lane: create → 20s-cadence poll → persist → SUCCEEDED +
 *   CAPTURED」全链 → 『video lane: dispatch submits + schedules the first
 *   poll task; poll converges to SUCCEEDED (E-25)』;
 * - 「pre-dispatch gate: PROVIDER_KEY_MISSING → FAILED + hold 释放」→
 *   『pre-dispatch gate: missing key settles FAILED + releases the hold』;
 * - 「start-cas lost (job not QUEUED) 退出 skipped」→ 租约/旧代/终态吸收族
 *   (E-13/E-17,claimDispatch 成为唯一入口后 start-CAS 由派发台账承担);
 * - 「video terminal failure → FAILED + hold 释放」→ 『provider refusal is
 *   terminal』及 poll-attempt 终局分支;
 * - 「webhook-capable lane 唤醒 await 循环」的循环半边 → 推送形态下由
 *   poll-attempt 消费 inbox 信号后立即问供应商(executeJob 双 lane /
 *   ExecutorPool 常驻壳随 platform-worker 一并退役,无继任必要)。
 *
 * 本文件保留仍存活的构件契约,载体从 executeJob 换成
 * services/platform-executor/src/engine.ts 的导出直测,判定强度不放松:
 * - stepRetry:超时 abort 被抛弃 body、每轮新 signal、重放语义
 *   (PR #36 review #1 契约);
 * - consumeWebhookEvent:消费一行未处理事件并打 processedAt 戳
 *   (PR #36 review #3 的 inbox 半边);
 * - persistVideoOutput:确定性 R2 键 + onConflictDoNothing 幂等重放,
 *   外加产品面元信息(资产库补全 §4.3:重放后 meta 恰一行,不撞外键);
 * - markAttempt:定位键 (stepId, attemptNo),与派发账本列正交;
 * - parse 工具与 pollDelayMs 节拍(E-25 继任;LQW-149 改 10s ×1.25 封顶 30s)。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import {
  ProviderError,
  type VideoJobSnapshot,
  type VideoProviderAdapter,
} from '@/platform/kernel/provider';

import {
  consumeWebhookEvent,
  DEFAULT_TIMING,
  extForVideo,
  markAttempt,
  parseImageInput,
  parsePrompt,
  parseVideoInput,
  persistVideoOutput,
  pollDelayMs,
  stepRetry,
  StepTimeoutError,
} from '../../services/platform-executor/src/engine';
import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';
import { acceptStubJob, fakeMediaStore, seedGrant } from './helpers';

describe('executor engine 共用件 (W1-E)', () => {

  describe('stepRetry', () => {
    // PR #36 review #1:超时必须 abort 被抛弃的 body,重试不得与旧调用并发。
    // 挂起 body 直至 signal abort —— 断言每轮拿到新 signal 且超时后均被
    // abort;delaysMs 用尽后错误原样抛给调用方(旧形态下即 stranded)。
    it('超时 abort 被抛弃的 body:每轮新 signal,全部被 abort,预算用尽后抛出', async () => {
      const signals: AbortSignal[] = [];
      const hangingBody = (signal: AbortSignal) => {
        signals.push(signal);
        return new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () =>
            reject(new ProviderError('transient', 'aborted by step timeout'))
          );
        });
      };

      await expect(
        // 现网图像 step retries {limit:1} → delaysMs 长度 1;超时压到 30ms。
        stepRetry(
          'dispatch-and-persist',
          { delaysMs: [0], timeoutMs: 30 },
          hangingBody
        )
      ).rejects.toThrow();

      expect(signals).toHaveLength(2); // 初始 + 1 次重试,每轮新 signal
      expect(signals[0]).not.toBe(signals[1]);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
    });

    it('超时抛 StepTimeoutError 哨兵(body 不消费 signal 也不影响判定)', async () => {
      let calls = 0;
      await expect(
        stepRetry('persist-video', { delaysMs: [], timeoutMs: 20 }, () => {
          calls += 1;
          return new Promise<never>(() => {}); // 永不 settle 的挂起 body
        })
      ).rejects.toThrow(StepTimeoutError);
      expect(calls).toBe(1); // delaysMs 为空 → 无重放
    });

    it('整个 step body 重放:首轮抛错被吸收且其 signal 被 abort,次轮成功返回', async () => {
      const signals: AbortSignal[] = [];
      let round = 0;
      const value = await stepRetry(
        'dispatch-video',
        { delaysMs: [0], timeoutMs: 1_000 },
        async (signal) => {
          signals.push(signal);
          if (round++ === 0) {
            throw new ProviderError('transient', 'first round hiccup');
          }
          return 'ok';
        }
      );
      expect(value).toBe('ok');
      expect(round).toBe(2);
      // body 自身抛错时同样终止遗留异步分支(重试前无并发残留)。
      expect(signals[0].aborted).toBe(true);
      expect(signals[1].aborted).toBe(false); // 成功轮不 abort
    });
  });

  // ── db 支撑的共用件:PGlite 真迁移链 + stub 注册表种子 ──

  describe('db-backed helpers', () => {
    let db: KernelTestDb;
    let userId: string;

    beforeEach(async () => {
      ({ db } = await createKernelTestDb());
      userId = await seedUser(db);
      await seedGrant(db, userId);
    });

    const readAttempt = async (jobId: string) => {
      const [row] = await db
        .select()
        .from(schema.jobAttempt)
        .where(eq(schema.jobAttempt.jobId, jobId));
      return row;
    };

    // PR #36 review #3 的 inbox 半边:消费打 processedAt 戳;「事件驱动
    // 即时 poll」的车道行为由 executor-service.test.ts 的 poll-attempt 继任。
    it('consumeWebhookEvent:每次消费一行未处理事件并打 processedAt 戳', async () => {
      const job = await acceptStubJob(db, userId, {
        mediaType: 'video',
        prompt: 'webhook wake',
      });
      // 模拟 ingress 已落库的 provider 事件(processedAt NULL = 未消费)。
      await db.insert(schema.webhookInbox).values([
        {
          id: 'wh-evt-1',
          provider: 'stub',
          providerEventId: 'evt-1',
          jobId: job.id,
          eventType: 'task.completed',
          payload: '{}',
        },
        {
          id: 'wh-evt-2',
          provider: 'stub',
          providerEventId: 'evt-2',
          jobId: job.id,
          eventType: 'task.completed',
          payload: '{}',
        },
      ]);

      // 无事件的 job:false,不误耗别家的信号。
      expect(await consumeWebhookEvent(db, 'job-without-events')).toBe(false);

      // 一次一行:首次消费后恰有 1 行带戳,其余保持未处理。
      expect(await consumeWebhookEvent(db, job.id)).toBe(true);
      const afterFirst = await db
        .select()
        .from(schema.webhookInbox)
        .where(eq(schema.webhookInbox.jobId, job.id));
      expect(
        afterFirst.filter((row) => row.processedAt !== null)
      ).toHaveLength(1);

      expect(await consumeWebhookEvent(db, job.id)).toBe(true);
      expect(await consumeWebhookEvent(db, job.id)).toBe(false); // 全部消费完
      const rows = await db
        .select()
        .from(schema.webhookInbox)
        .where(eq(schema.webhookInbox.jobId, job.id));
      expect(rows.every((row) => row.processedAt !== null)).toBe(true);
    });

    it('persistVideoOutput:确定性 R2 键 + onConflictDoNothing,重放幂等(恰一份资产)', async () => {
      const media = fakeMediaStore();
      const job = await acceptStubJob(db, userId, {
        mediaType: 'video',
        prompt: 'tiny clip',
      });
      const attempt = await readAttempt(job.id); // 受理事务内建的 attemptNo=1 行

      let downloads = 0;
      const adapter: VideoProviderAdapter = {
        slug: 'stub',
        webhookCapable: false,
        async create() {
          throw new Error('persist 路径不该调 create');
        },
        async get() {
          throw new Error('persist 路径不该调 get');
        },
        async downloadContent() {
          downloads += 1;
          return new Response(new Uint8Array([1, 2, 3]), {
            headers: { 'content-type': 'video/mp4' },
          });
        },
      };
      const snapshot: VideoJobSnapshot = {
        providerTaskId: 'stub::persist-1',
        status: 'completed',
        unsignedUrls: ['stub://clip'],
        costUsd: 0.01,
        errorMessage: null,
      };
      const ctx = {
        jobId: job.id,
        attempt: attempt.attemptNo,
        stepId: attempt.stepId,
        ownerId: userId,
        snapshot,
        adapter,
        apiKey: 'k',
        durationSeconds: 4,
      };

      const first = await persistVideoOutput(media.store, db, ctx);
      expect(first).toEqual({ key: `gen/${job.id}/a1/o0.mp4`, bytes: 3 });
      expect(media.objects.get(first.key)?.contentType).toBe('video/mp4');

      const marked = await readAttempt(job.id);
      expect(marked.state).toBe('SUCCEEDED');
      expect(marked.providerCostUsd).toBe(0.01);
      expect(marked.costUnit).toBe('second');
      expect(marked.costQuantity).toBe(4);

      // 重放(poll 车道 persist step 与 reconciler 修复线共用同一入口):
      // 同键覆盖 R2,资产行不双写。
      const replay = await persistVideoOutput(media.store, db, ctx);
      expect(replay.key).toBe(first.key);
      expect(downloads).toBe(2);
      const assets = await db
        .select()
        .from(schema.mediaAsset)
        .where(eq(schema.mediaAsset.jobId, job.id));
      expect(assets).toHaveLength(1);
      expect(assets[0].contentType).toBe('video/mp4');
      expect(assets[0].bytes).toBe(3);
      expect(assets[0].durationMs).toBe(4_000);
      expect(assets[0].state).toBe('STORED');
      // 三个字节的假视频 —— readImageDimensions 认不出任何图片魔数,回 null。
      // 真视频的 moov 解析本轮不做,宽高留 NULL 是有意的(§4.4)。
      expect(assets[0].width).toBeNull();
      expect(assets[0].height).toBeNull();

      /*
       * 元信息的重放判定(dm-B1 的机器判据)。
       *
       * 第二次 persist 时 media_asset 的插入被 uq_media_asset_r2_key 吞掉,
       * RETURNING 是 0 行 —— 那一轮新 getUuid() 出来的 id 从没落过库。
       * 若拿它去写 meta 就会撞 media_asset_meta 的外键并回滚整个事务,
       * 上面 `replay` 那一行会直接抛错。所以「第二次不抛 + meta 恰一行」
       * 就是这条坑的判据。
       *
       * count 必须**按 assetId scope**:PGlite 跑的是完整迁移链,0014 已经
       */
      const meta = await db
        .select()
        .from(schema.mediaAssetMeta)
        .where(eq(schema.mediaAssetMeta.assetId, assets[0].id));
      expect(meta).toHaveLength(1);
      expect(meta[0].source).toBe('kernel');
      expect(meta[0].prompt).toBe('tiny clip'); // = acceptStubJob 传的 prompt
      expect(meta[0].modelSlug).toBe('stub-clip'); // = job.canonical_model_id
      // input 里没有 tool 字段,也没有任何源图 —— 而这是个 t2v 工具,
      // 「没看到参考图」不等于「没用参考图」,只能回 null(不是 '[]')。
      expect(meta[0].toolSlug).toBeNull();
      expect(meta[0].inputRefs).toBeNull();

      /*
       * r2_key 回查的**独立**判据。
       *
       * 上面那两次重放证明不了回查本身:第一次已经写好了 meta,第二次哪怕
       * 拿着一个不存在的 uuid 去撞外键,也会被 savepoint 悄悄吞掉,行还在。
       * 这里先把 meta 行删掉 —— 模拟异步线 readJobMeta 那条 fail-soft 分支
       * 「第一次没读到、没写成」的现网形态 —— 再重放一次:此时 media_asset
       * 的插入必然被唯一索引吞掉、RETURNING 0 行,唯一能定位那条既存资产行
       * 的键就只剩 r2_key。回查若坏了,这一行永远补不回来。
       */
      await db
        .delete(schema.mediaAssetMeta)
        .where(eq(schema.mediaAssetMeta.assetId, assets[0].id));
      await persistVideoOutput(media.store, db, ctx);
      const healed = await db
        .select()
        .from(schema.mediaAssetMeta)
        .where(eq(schema.mediaAssetMeta.assetId, assets[0].id));
      expect(healed).toHaveLength(1);
      expect(healed[0].prompt).toBe('tiny clip');
      expect(healed[0].source).toBe('kernel');
    });

    /*
     * §4.4 方案 A 的另一半:ctx 里根本没有 prompt/tool/model,元信息全靠
     * persistVideoOutput 内部重查 job 行。这条用例把「重查确实发生了」钉住
     * —— 传进去的 ctx 只有 jobId/attempt/stepId/ownerId,一个业务字段都没有。
     */
    it('persistVideoOutput:元信息由内部重查 job 行得来(ctx 不带 prompt/tool/model)', async () => {
      const media = fakeMediaStore();
      const job = await acceptStubJob(db, userId, {
        mediaType: 'video',
        prompt: 'a lighthouse at dusk',
        input: {
          tool: 'image-to-video',
          imageUrls: ['https://cdn.test/src-a.png', 'https://cdn.test/src-a.png'],
          visualReferences: ['https://cdn.test/ref-b.png'],
        },
      });
      const attempt = await readAttempt(job.id);
      const adapter: VideoProviderAdapter = {
        slug: 'stub',
        webhookCapable: false,
        async create() {
          throw new Error('persist 路径不该调 create');
        },
        async get() {
          throw new Error('persist 路径不该调 get');
        },
        async downloadContent() {
          return new Response(new Uint8Array([7, 7, 7]), {
            headers: { 'content-type': 'video/mp4' },
          });
        },
      };

      await persistVideoOutput(media.store, db, {
        jobId: job.id,
        attempt: attempt.attemptNo,
        stepId: attempt.stepId,
        ownerId: userId,
        snapshot: {
          providerTaskId: 'stub::meta-1',
          status: 'completed',
          unsignedUrls: ['stub://clip'],
          costUsd: 0.02,
          errorMessage: null,
        },
        adapter,
        apiKey: 'k',
      });

      const [asset] = await db
        .select()
        .from(schema.mediaAsset)
        .where(eq(schema.mediaAsset.jobId, job.id));
      const [meta] = await db
        .select()
        .from(schema.mediaAssetMeta)
        .where(eq(schema.mediaAssetMeta.assetId, asset.id));
      expect(meta.prompt).toBe('a lighthouse at dusk');
      expect(meta.toolSlug).toBe('image-to-video');
      expect(meta.modelSlug).toBe('stub-clip');
      // 保序去重:同一张源图给了两次只留一条,visualReferences 追加在后。
      expect(JSON.parse(meta.inputRefs!)).toEqual([
        'https://cdn.test/src-a.png',
        'https://cdn.test/ref-b.png',
      ]);
    });

    it('markAttempt:按 (stepId, attemptNo) 定位,只动执行生命周期列,不碰派发账本', async () => {
      const job = await acceptStubJob(db, userId);
      const attempt = await readAttempt(job.id);

      // attemptNo 不匹配 → 0 行 no-op(定位键是 (stepId, attemptNo) 对)。
      await markAttempt(db, attempt.stepId, 2, {
        state: 'FAILED',
        errorCode: 'WRONG_ROW',
      });
      expect((await readAttempt(job.id)).state).toBe('DISPATCHING');

      await markAttempt(db, attempt.stepId, attempt.attemptNo, {
        state: 'FAILED',
        errorCode: 'PROVIDER_KEY_MISSING',
        errorMessage: 'no key configured',
      });
      const marked = await readAttempt(job.id);
      expect(marked.state).toBe('FAILED');
      expect(marked.errorCode).toBe('PROVIDER_KEY_MISSING');
      expect(marked.errorMessage).toBe('no key configured');
      // state 列(供应商执行生命周期)与派发正交:dispatch_* 列原样。
      expect(marked.dispatchState).toBe('PENDING');
      expect(marked.dispatchGeneration).toBe(0);
    });
  });

  // ── 纯函数工具 ──

  describe('parse 工具', () => {
    it('parsePrompt:非空字符串才算 prompt,坏 JSON/缺失/空串/非字符串一律 null', () => {
      expect(parsePrompt('{"prompt":"a tiny clip"}')).toBe('a tiny clip');
      expect(parsePrompt('{"prompt":""}')).toBeNull();
      expect(parsePrompt('{"prompt":42}')).toBeNull();
      expect(parsePrompt('{}')).toBeNull();
      expect(parsePrompt('not json')).toBeNull();
    });

    it('parseVideoInput:类型不符的字段丢弃,坏 JSON 返回空对象', () => {
      expect(
        parseVideoInput(
          JSON.stringify({
            duration: 8,
            resolution: '720p',
            generate_audio: false,
          })
        )
      ).toEqual({ durationSeconds: 8, resolution: '720p', generateAudio: false });
      const loose = parseVideoInput('{"duration":"8","generate_audio":1}');
      expect(loose.durationSeconds).toBeUndefined();
      expect(loose.generateAudio).toBeUndefined();
      expect(parseVideoInput('garbage')).toEqual({});
    });

    it('parseVideoInput:尾帧 endImageUrl / end_image_url 两种写法都认', () => {
      expect(
        parseVideoInput(
          JSON.stringify({
            imageUrl: 'https://m/a.png',
            endImageUrl: 'https://m/b.png',
          })
        )
      ).toMatchObject({
        imageUrl: 'https://m/a.png',
        endImageUrl: 'https://m/b.png',
      });
      expect(
        parseVideoInput(JSON.stringify({ end_image_url: 'https://m/b.png' }))
          .endImageUrl
      ).toBe('https://m/b.png');
      expect(
        parseVideoInput(JSON.stringify({ imageUrl: 'https://m/a.png' }))
          .endImageUrl
      ).toBeUndefined();
    });

    it('extForVideo:webm/quicktime 特判,其余回落 mp4', () => {
      expect(extForVideo('video/webm')).toBe('webm');
      expect(extForVideo('video/quicktime')).toBe('mov');
      expect(extForVideo('video/mp4')).toBe('mp4');
      expect(extForVideo('application/octet-stream')).toBe('mp4');
    });

    it('parseImageInput · upscale 新键(LQW-58):合法值保留,越界/非整数丢', () => {
      const parse = (upscale: Record<string, unknown>) =>
        parseImageInput(JSON.stringify({ prompt: 'x', upscale })).upscale;
      expect(
        parse({
          mode: 'generative',
          preset: 'Redefine',
          creativity: 5,
          texture: 4,
          autoPrompt: true,
          faceEnhancement: true,
          faceEnhancementStrength: 0.7,
          faceEnhancementCreativity: 0.3,
        })
      ).toEqual({
        mode: 'generative',
        preset: 'Redefine',
        creativity: 5,
        texture: 4,
        autoPrompt: true,
        faceEnhancement: true,
        faceEnhancementStrength: 0.7,
        faceEnhancementCreativity: 0.3,
      });
      expect(parse({ mode: 'creative', enhancementLevel: 0.8 })).toEqual({
        mode: 'creative',
        enhancementLevel: 0.8,
      });
      // 端点值:creativity 1 / 6、texture 1 / 5、enhancementLevel 0 / 1 都收。
      expect(parse({ creativity: 1, texture: 5, enhancementLevel: 0 })).toEqual(
        { creativity: 1, texture: 5, enhancementLevel: 0 }
      );
      expect(parse({ creativity: 6, texture: 1, enhancementLevel: 1 })).toEqual(
        { creativity: 6, texture: 1, enhancementLevel: 1 }
      );
      for (const creativity of [0, 7, 2.5]) {
        expect(parse({ mode: 'generative', creativity })).toEqual({
          mode: 'generative',
        });
      }
      expect(parse({ mode: 'generative', texture: 6 })).toEqual({
        mode: 'generative',
      });
      expect(parse({ mode: 'generative', texture: 2.5 })).toEqual({
        mode: 'generative',
      });
      expect(parse({ mode: 'refined', enhancementLevel: 1.2 })).toEqual({
        mode: 'refined',
      });
      expect(
        parse({
          mode: 'generative',
          autoPrompt: 'yes',
          faceEnhancementStrength: 1.5,
          faceEnhancementCreativity: -0.1,
        })
      ).toEqual({ mode: 'generative' });
    });

    it('extForVideo:异步线图像产物映射(usesAsyncLane 改造,Modal PoC)', () => {
      expect(extForVideo('image/png')).toBe('png');
      expect(extForVideo('image/jpeg')).toBe('jpg');
      expect(extForVideo('image/webp')).toBe('webp');
    });
  });

  describe('pollDelayMs(旧 20s 轮询节拍的继任,E-25)', () => {
    it('poll-only 基础节拍 10s,×1.25 递增封顶 30s(LQW-149)', () => {
      const seq = [1, 2, 3, 4, 5, 6, 7, 8].map((n) =>
        pollDelayMs(DEFAULT_TIMING, n, false)
      );
      expect(seq).toEqual([
        10_000, 12_500, 15_625, 19_531, 24_414, 30_000, 30_000, 30_000,
      ]);
      expect(pollDelayMs(DEFAULT_TIMING, 20, false)).toBe(30_000); // 封顶
    });

    it('webhook-capable 的 45s 基数被封顶为 30s', () => {
      expect(pollDelayMs(DEFAULT_TIMING, 1, true)).toBe(30_000);
    });
  });
});
