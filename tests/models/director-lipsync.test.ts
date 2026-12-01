import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

/**
 * Director 对口型层(director-lipsync.ts)。
 *
 * 约束闸与计费秒是纯函数;probeOwnAudioSeconds 靠 PGlite 背书:URL → R2 key
 * → media_asset.duration_ms,别人名下的产物读不出来(ownerId 收口)。
 *
 * NEXT_PUBLIC_MEDIA_BASE_URL 必须在被测模块首次 import 前设好(模块级常量
 * 在加载期读它)—— 同 director-media-tools.test.ts 的加载期纪律。
 */
process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const {
  LIPSYNC_CONSTRAINTS,
  computeLipsyncDuration,
  defaultLipSyncModel,
  isOwnMediaUrl,
  probeOwnAudioSeconds,
} = await import('@/shared/models/director-lipsync');
const { LIPSYNC_NEEDS_BY_MODEL } = await import('@/config/tools/video-forms');

let userId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
});

describe('逐模型约束表', () => {
  it('五模型齐, lane 与服务端表单闸(LIPSYNC_NEEDS_BY_MODEL)同一份事实', () => {
    expect(Object.keys(LIPSYNC_CONSTRAINTS).sort()).toEqual([
      'creatify-aurora',
      'kling-avatar',
      'kling-lipsync-v1',
      'omnihuman-1.5',
      'sync-lipsync-v3',
    ]);
    for (const [slug, constraint] of Object.entries(LIPSYNC_CONSTRAINTS)) {
      const needs = LIPSYNC_NEEDS_BY_MODEL[slug];
      const expected = constraint.lane === 'video+audio' ? 'video' : 'image';
      expect(needs?.[0], `${slug} lane drift`).toBe(expected);
      expect(needs?.[1]).toBe('audio');
    }
  });
});

describe('computeLipsyncDuration(约束闸 + 计费秒)', () => {
  it('image+audio 按音频秒(向上取整);音频包络逐模型闸住', () => {
    expect(
      computeLipsyncDuration({ slug: 'kling-avatar', audioSeconds: 5.886 })
    ).toEqual({ ok: true, durationSec: 6 });
    /* kling-avatar 收 300s(0086 内核上限同源)。 */
    expect(
      computeLipsyncDuration({ slug: 'kling-avatar', audioSeconds: 300 })
    ).toEqual({ ok: true, durationSec: 300 });
    expect(
      computeLipsyncDuration({ slug: 'kling-avatar', audioSeconds: 301 }).ok
    ).toBe(false);
    expect(
      computeLipsyncDuration({ slug: 'kling-avatar', audioSeconds: 1.9 }).ok
    ).toBe(false);
    /* aurora 1–60。 */
    expect(
      computeLipsyncDuration({ slug: 'creatify-aurora', audioSeconds: 0.9 }).ok
    ).toBe(false);
    expect(
      computeLipsyncDuration({ slug: 'creatify-aurora', audioSeconds: 60 })
    ).toEqual({ ok: true, durationSec: 60 });
  });

  it('video+audio 按源视频秒;音频长出源片 0.5s 以上拒', () => {
    expect(
      computeLipsyncDuration({
        slug: 'sync-lipsync-v3',
        audioSeconds: 5.886,
        videoSeconds: 10,
      })
    ).toEqual({ ok: true, durationSec: 10 });
    /* 容差内(音频 10.4 vs 源片 10)放行,按源片计。 */
    expect(
      computeLipsyncDuration({
        slug: 'sync-lipsync-v3',
        audioSeconds: 10.4,
        videoSeconds: 10,
      })
    ).toEqual({ ok: true, durationSec: 10 });
    expect(
      computeLipsyncDuration({
        slug: 'sync-lipsync-v3',
        audioSeconds: 10.6,
        videoSeconds: 10,
      }).ok
    ).toBe(false);
    /* 源片时长未知 / 非正:拒,不编。 */
    expect(
      computeLipsyncDuration({ slug: 'sync-lipsync-v3', audioSeconds: 5 }).ok
    ).toBe(false);
  });

  it('kling-lipsync-v1 的源片包络(端点 2–10s)闸住', () => {
    expect(
      computeLipsyncDuration({
        slug: 'kling-lipsync-v1',
        audioSeconds: 5,
        videoSeconds: 11,
      }).ok
    ).toBe(false);
    expect(
      computeLipsyncDuration({
        slug: 'kling-lipsync-v1',
        audioSeconds: 5,
        videoSeconds: 6,
      })
    ).toEqual({ ok: true, durationSec: 6 });
  });

  it('omnihuman 的 1080p 档把音频上限收窄到 30s', () => {
    expect(
      computeLipsyncDuration({ slug: 'omnihuman-1.5', audioSeconds: 45 })
    ).toEqual({ ok: true, durationSec: 45 });
    expect(
      computeLipsyncDuration({
        slug: 'omnihuman-1.5',
        audioSeconds: 45,
        resolution: '1080p',
      }).ok
    ).toBe(false);
    expect(
      computeLipsyncDuration({
        slug: 'omnihuman-1.5',
        audioSeconds: 45,
        resolution: '720p',
      }).ok
    ).toBe(true);
  });

  it('未知 slug / 零长音频一律拒(按秒计价的单不收编的秒数)', () => {
    expect(computeLipsyncDuration({ slug: 'hedra', audioSeconds: 5 }).ok).toBe(
      false
    );
    expect(
      computeLipsyncDuration({ slug: 'kling-avatar', audioSeconds: 0 }).ok
    ).toBe(false);
  });
});

describe('defaultLipSyncModel(默认选型)', () => {
  const FULL_POOL = Object.keys(LIPSYNC_CONSTRAINTS).map((slug) => ({ slug }));

  it('guided production uses current per-second prices within the same input lane', () => {
    expect(
      defaultLipSyncModel(
        'video',
        [
          { slug: 'sync-lipsync-v3', credits: 213, unit: 'second' },
          { slug: 'kling-lipsync-v1', credits: 36, unit: 'second' },
          { slug: 'kling-avatar', credits: 1, unit: 'second' },
        ],
        true
      )
    ).toBe('kling-lipsync-v1');
  });

  it('激活版是视频 → sync-lipsync-v3;静帧 → kling-avatar', () => {
    expect(defaultLipSyncModel('video', FULL_POOL)).toBe('sync-lipsync-v3');
    expect(defaultLipSyncModel('image', FULL_POOL)).toBe('kling-avatar');
  });

  it('指名条缺池按 lane 回落;池空回 null', () => {
    const noWhite = FULL_POOL.filter((m) => m.slug !== 'sync-lipsync-v3');
    expect(defaultLipSyncModel('video', noWhite)).toBe('kling-lipsync-v1');
    const noAvatar = FULL_POOL.filter((m) => m.slug !== 'kling-avatar');
    expect(defaultLipSyncModel('image', noAvatar)).toBe('creatify-aurora');
    expect(defaultLipSyncModel('video', [])).toBeNull();
  });
});

describe('probeOwnAudioSeconds(PGlite)', () => {
  async function seedAudio(
    ownerId: string,
    r2Key: string,
    durationMs: number | null
  ) {
    const schema = await import('@/config/db/schema.postgres');
    await testDb.insert(schema.mediaAsset).values({
      id: testId('asset'),
      ownerType: 'user',
      ownerId,
      r2Key,
      contentType: 'audio/mpeg',
      durationMs,
    });
  }

  it('自有域 URL → 真实秒数;别人名下 / 外站 / 无时长一律 null', async () => {
    const key = `gen/${testId('j')}/o0.mp3`;
    await seedAudio(userId, key, 5886);
    expect(isOwnMediaUrl(`https://media.test/${key}`)).toBe(true);
    expect(
      await probeOwnAudioSeconds(userId, `https://media.test/${key}`)
    ).toBe(5.886);

    /* 外站 URL 与别人的产物都读不出来。 */
    expect(isOwnMediaUrl('https://evil.example.com/x.mp3')).toBe(false);
    expect(
      await probeOwnAudioSeconds(userId, 'https://evil.example.com/x.mp3')
    ).toBeNull();
    const other = await seedUser(testDb);
    expect(
      await probeOwnAudioSeconds(other, `https://media.test/${key}`)
    ).toBeNull();

    /* 没探到时长的资产:拒,不编。 */
    const noDur = `gen/${testId('j')}/o1.mp3`;
    await seedAudio(userId, noDur, null);
    expect(
      await probeOwnAudioSeconds(userId, `https://media.test/${noDur}`)
    ).toBeNull();
  });
});
