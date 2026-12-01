/**
 * 库 → story 的导入通路(0080)的 SQL 半边(PGlite,跑真实迁移链)。
 *
 * 这组用例钉的是三件只有真跑一遍 SQL 才知道的事:
 *   1. **部分唯一索引真能来回** —— `uq_director_story_resource_live` 只对
 *      `deleted_at IS NULL` 的行生效,所以「移出池子再加回来」是一条全新的
 *      INSERT。写成全量唯一的话,第二次导入会被那条死行永久 DO NOTHING 掉:
 *      **点了没反应还不报错**,是这条通路最容易静默坏掉的地方。
 *   2. **导入件落进 `Unused` 档** —— `usedIn` 为空数组。那一档此前恒空
 *      (前三段的素材天然都挂在某个镜头/轨上),是这张表存在的全部理由。
 *   3. **两池隔离没有把导入挡住** —— `getLibraryAsset` 只经 `visibleAssetWhere`,
 *      不带 `notDirectorStoryAssetWhere()`。这是整个方案成立的前提:库读面
 *      看不见的东西按 id 仍取得到。
 *
 * 加载期纪律同 media-asset-query.test.ts:`asset-url.ts` 的 BASE 是模块加载期
 * 常量,必须先 `vi.stubEnv` 再 top-level `await import()`。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');

const { createDirectorStory } = await import('@/shared/models/director');
const {
  importDirectorStoryResources,
  listDirectorStoryResources,
  removeDirectorStoryResources,
} = await import('@/shared/models/director-resources');

let userId: string;
let otherUserId: string;
let storyId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'test brief' });
  storyId = created!.story.id;
});

/** 库里的一条资产(与 Director 无关 —— 它就是「用户在别处生成的」那种)。 */
async function seedAsset(
  id: string,
  opts: {
    owner?: string;
    contentType?: string;
    toolSlug?: string;
    /** 给了就按上传件落(source=upload + 文件名当标题),不给按生成件。 */
    uploadTitle?: string;
  } = {}
): Promise<string> {
  const owner = opts.owner ?? userId;
  const values = jobValues(owner, { state: 'SUCCEEDED' });
  await testDb.insert(schema.job).values(values);
  await testDb.insert(schema.mediaAsset).values({
    id,
    jobId: values.id!,
    ownerType: 'user',
    ownerId: owner,
    r2Key: `gen/${id}/o0.png`,
    contentType: opts.contentType ?? 'image/png',
    width: 1024,
    height: 1024,
    state: 'STORED',
  });
  await testDb.insert(schema.mediaAssetMeta).values(
    opts.uploadTitle !== undefined
      ? { assetId: id, source: 'upload', title: opts.uploadTitle }
      : {
          assetId: id,
          source: 'kernel',
          toolSlug: opts.toolSlug ?? 'create-image',
        }
  );
  return id;
}

const poolIds = async () => {
  const items = await listDirectorStoryResources(userId, storyId);
  return (items ?? []).map((i) => i.id).sort();
};

/** 池子里还活着几行(绕开读面直接数表,验软删真落库)。 */
const liveRows = async () =>
  (
    await testDb
      .select({ id: schema.directorStoryResource.id })
      .from(schema.directorStoryResource)
      .where(eq(schema.directorStoryResource.storyId, storyId))
  ).length;

describe('库 → story 导入通路(0080)', () => {
  it('导入之后素材进池,usedIn 为空(落进 Unused 档)', async () => {
    await seedAsset('as0001');
    const out = await importDirectorStoryResources(userId, storyId, ['as0001']);

    expect(out).toEqual({ imported: ['as0001'], skipped: [] });
    const items = (await listDirectorStoryResources(userId, storyId)) ?? [];
    expect(items).toHaveLength(1);
    expect(items[0].id.startsWith('import:')).toBe(true);
    expect(items[0].source).toBe('uploaded');
    expect(items[0].status).toBe('completed');
    // 这一条是 Unused 档有货的判据 —— 别给导入件补一个假的 usedIn。
    expect(items[0].usedIn).toEqual([]);
  });

  it('重复导入幂等:不出第二行,但仍算 imported(用户意图是「让它在」)', async () => {
    await seedAsset('as0001');
    await importDirectorStoryResources(userId, storyId, ['as0001']);
    const again = await importDirectorStoryResources(userId, storyId, [
      'as0001',
    ]);

    expect(again).toEqual({ imported: ['as0001'], skipped: [] });
    expect(await liveRows()).toBe(1);
  });

  it('移出再加回来能成功 —— 部分唯一索引就是为这条来回建的', async () => {
    await seedAsset('as0001');
    await importDirectorStoryResources(userId, storyId, ['as0001']);
    const [resourceId] = await poolIds();

    const removed = await removeDirectorStoryResources(userId, storyId, [
      resourceId,
    ]);
    expect(removed).toHaveLength(1);
    expect(await poolIds()).toEqual([]);

    // 全量唯一索引会让这一步被那条死行永久 DO NOTHING 掉(点了没反应)。
    const back = await importDirectorStoryResources(userId, storyId, [
      'as0001',
    ]);
    expect(back).toEqual({ imported: ['as0001'], skipped: [] });
    expect(await poolIds()).toHaveLength(1);
    // 死行留着(软删不是硬删),活行只有新的那一条。
    expect(await liveRows()).toBe(2);
  });

  it('移出是幂等的:重放影响 0 行,回空数组而不是报错', async () => {
    await seedAsset('as0001');
    await importDirectorStoryResources(userId, storyId, ['as0001']);
    const [resourceId] = await poolIds();

    expect(
      await removeDirectorStoryResources(userId, storyId, [resourceId])
    ).toHaveLength(1);
    expect(
      await removeDirectorStoryResources(userId, storyId, [resourceId])
    ).toEqual([]);
  });

  it('别人的资产导不进来(取不到 = 不可见,进 skipped 不是 500)', async () => {
    await seedAsset('as0001');
    await seedAsset('as0002', { owner: otherUserId });

    const out = await importDirectorStoryResources(userId, storyId, [
      'as0001',
      'as0002',
      'as_nope',
    ]);

    expect(out).toEqual({
      imported: ['as0001'],
      skipped: ['as0002', 'as_nope'],
    });
    expect(await liveRows()).toBe(1);
  });

  it('别人的 story 导不进去,也移不出来(两道属主闸都回 null)', async () => {
    await seedAsset('as0001');
    const theirs = await createDirectorStory(otherUserId, { brief: 'theirs' });
    const theirStoryId = theirs!.story.id;

    expect(
      await importDirectorStoryResources(userId, theirStoryId, ['as0001'])
    ).toBeNull();
    expect(
      await removeDirectorStoryResources(userId, theirStoryId, ['dsr_x'])
    ).toBeNull();
  });

  it('移出只认导入件:传一条别的段的资源 id 不会误删任何行', async () => {
    await seedAsset('as0001');
    await importDirectorStoryResources(userId, storyId, ['as0001']);

    // 第 1 段的 id 形状(`asset:<mediaAssetId>`),不该命中这张表。
    const removed = await removeDirectorStoryResources(userId, storyId, [
      'asset:as0001',
    ]);

    expect(removed).toEqual([]);
    expect(await liveRows()).toBe(1);
  });
});

/*
 * 音频导入的归类(2026-09-08)。
 *
 * 这一组钉的是一条**只会静默坏**的链:导入件落进 Music 还是 Voiceover,此前由
 * 服务端拿原件的 tool slug 猜(含 music / 含 voice|speech),猜错就归错 tab、
 * 猜不出来两个 tab 都不显示 —— 用户点了、扣了池子、哪儿都找不到。现在由
 * **用户当时站的那个 tab** 直接给,读面优先读它、读不到才退回猜。
 *
 * 两条都要钉:给了要压过 tool 的猜测(否则「从 Voiceover 导一条 create-music」
 * 会被送去 Music);没给要还能猜(2026-09-08 之前落的行没有这一项)。
 */
describe('导入音频的 audioCategory', () => {
  const audio = (id: string, toolSlug: string) =>
    seedAsset(id, { contentType: 'audio/mpeg', toolSlug });

  const categoryOf = async (): Promise<(string | null)[]> => {
    const items = (await listDirectorStoryResources(userId, storyId)) ?? [];
    return items
      .filter((i) => i.kind === 'audio')
      .map((i) => i.audioCategory ?? null);
  };

  it('给了 audioCategory 就压过 tool slug 的猜测', async () => {
    // 原件是 create-music,但用户站在 Voiceover tab 上导的。
    await audio('as0001', 'create-music');
    await importDirectorStoryResources(
      userId,
      storyId,
      ['as0001'],
      'voiceover'
    );

    expect(await categoryOf()).toEqual(['voiceover']);
  });

  it('没给就退回按 tool 猜(老行没有这一项,不能因此消失)', async () => {
    await audio('as0001', 'create-voice-over');
    await importDirectorStoryResources(userId, storyId, ['as0001']);

    expect(await categoryOf()).toEqual(['voiceover']);
  });

  it('tool 猜不出来、又没给 —— 只有这种才是 null(已知缺口,别让它悄悄扩大)', async () => {
    await audio('as0001', 'create-sound-effect');
    await importDirectorStoryResources(userId, storyId, ['as0001']);

    expect(await categoryOf()).toEqual([null]);
  });

  it('非音频不写这一项(图/视频上它没有意义)', async () => {
    await seedAsset('as0001');
    await importDirectorStoryResources(userId, storyId, ['as0001'], 'music');

    const items = (await listDirectorStoryResources(userId, storyId)) ?? [];
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe('image');
    expect(items[0].audioCategory).toBeNull();
  });
});

describe('导入件的标题(上传件 = 文件名)', () => {
  it('上传的音频导进来,行上带标题,取名不再退成 Audio xxxxxx', async () => {
    const { audioResourceName } = await import(
      '@/shared/blocks/director/shot-media'
    );
    await seedAsset('as0001', {
      contentType: 'audio/wav',
      uploadTitle: 'lqwart-verify-tone.wav',
    });
    await importDirectorStoryResources(
      userId,
      storyId,
      ['as0001'],
      'voiceover'
    );

    const items = (await listDirectorStoryResources(userId, storyId)) ?? [];
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('lqwart-verify-tone.wav');
    expect(items[0].prompt).toBeNull();
    expect(items[0].tool).toBeNull();
    expect(audioResourceName(items[0])).toBe('lqwart-verify-tone.wav');
  });

  it('生成件的标题恒 null,取名仍按 prompt 走(设计稿规则不动)', async () => {
    const { audioResourceName } = await import(
      '@/shared/blocks/director/shot-media'
    );
    await seedAsset('as0002', {
      contentType: 'audio/mpeg',
      toolSlug: 'create-music',
    });
    await importDirectorStoryResources(userId, storyId, ['as0002'], 'music');

    const items = (await listDirectorStoryResources(userId, storyId)) ?? [];
    expect(items[0].title).toBeNull();
    expect(audioResourceName(items[0])).toBe('create-music');
  });
});
