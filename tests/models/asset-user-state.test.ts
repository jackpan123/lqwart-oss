/**
 * 收藏 / 软隐藏写面的 SQL 半边(PGlite,跑真实 migrations_postgres 迁移链)。
 *
 * `tests/platform/asset-mutations.test.ts` 钉的是 wire 上什么算合法;那一层
 * 再绿也证明不了写入在库里的行为 —— 重放会不会撞主键、鉴权判定是不是真的
 * 与 rowCount 分了家、隐藏是不是只对自己生效。只有真跑一遍 SQL 才知道。
 *
 * ## 本文件要钉死的三件事
 *
 * 1. **幂等**(方案 §6 T6 验收 1):同一条 `favorite value:true` 连发两次都
 *    回 applied。写法上的反面是「rowCount=0 ⇒ not_found」,那会让第二次收藏
 *    回 404,前端一回滚,星星当着用户的面跳回去。
 * 2. **部分失败**:18 个 id 里 1 个不可见 → applied 17 + skipped 1;全不可见
 *    → applied 空(路由据此翻 404)。
 *    探针留缝。
 *
 * ## 两条加载期纪律(与 tests/models/media-asset-query.test.ts 同款)
 *
 * 模型层用的是模块级 `db()` 单例 + `@/config/db/schema` 的表对象,两者都得按
 * postgres 构建的 alias 语义 mock:传实例进去行不通,而拿 sqlite 表对象打 PG
 * 会在 timestamp 方言上炸。`db: () => testDb` 必须是惰性读取 —— 每条用例换一
 * 个新库,工厂里直接闭包住实例的话第二条用例还在打第一条的库。
 */
import { eq, inArray } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { seedLibraryMirror } from '../fixtures/library-mirror';

import * as schema from '@/config/db/schema.postgres';
import {
  applyAssetBatch,
  setAssetsFavorite,
  setAssetsHidden,
} from '@/shared/models/asset-user-state';
import {
  LIBRARY_OWNER_ID,
  resolveVisibleAssetIds,
} from '@/shared/models/media-asset';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

let userId: string;
let otherUserId: string;
let seedClock = Date.UTC(2026, 8, 1, 0, 0, 0);

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  await seedLibraryMirror(testDb);
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
});

interface SeedOptions {
  ownerId?: string;
  /** 'STORED' 之外的行不该进任何面 —— 审核下架/已删。 */
  state?: string;
}

async function seedAsset(
  id: string,
  options: SeedOptions = {}
): Promise<string> {
  const ownerId = options.ownerId ?? userId;
  const createdAt = new Date((seedClock += 60_000));

  await testDb.insert(schema.mediaAsset).values({
    id,
    ownerType: ownerId === LIBRARY_OWNER_ID ? 'organization' : 'user',
    ownerId,
    r2Key: `gen/${id}/o0.png`,
    contentType: 'image/png',
    state: options.state ?? 'STORED',
    createdAt,
    updatedAt: createdAt,
  });

  return id;
}

/** 建 n 条自己的资产,id 形如 fx00 … fx17。 */
async function seedMany(n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) {
    ids.push(await seedAsset(`fx${String(i).padStart(2, '0')}`));
  }
  return ids;
}

async function favoriteRows(owner = userId): Promise<string[]> {
  const rows = (await testDb
    .select({ assetId: schema.mediaAssetFavorite.assetId })
    .from(schema.mediaAssetFavorite)
    .where(eq(schema.mediaAssetFavorite.userId, owner))) as {
    assetId: string;
  }[];
  return rows.map((row) => row.assetId).sort();
}

async function hiddenRows(owner = userId): Promise<string[]> {
  const rows = (await testDb
    .select({ assetId: schema.mediaAssetHidden.assetId })
    .from(schema.mediaAssetHidden)
    .where(eq(schema.mediaAssetHidden.userId, owner))) as {
    assetId: string;
  }[];
  return rows.map((row) => row.assetId).sort();
}

async function anyMirrorAssetId(): Promise<string> {
  const rows = (await testDb
    .select({ id: schema.mediaAsset.id })
    .from(schema.mediaAsset)
    .where(eq(schema.mediaAsset.ownerId, LIBRARY_OWNER_ID))
    .limit(1)) as { id: string }[];

  expect(rows).toHaveLength(1);
  return rows[0].id;
}

describe('幂等(T6 验收 1)', () => {
  it('同一条 favorite value:true 连发两次都在 applied 里,不退化成 404', async () => {
    const asset = await seedAsset('fx-fav');

    const first = await setAssetsFavorite(userId, [asset], true);
    const second = await setAssetsFavorite(userId, [asset], true);

    expect(first).toEqual({ applied: [asset], skipped: [] });
    // 第二次一行都没改(ON CONFLICT DO NOTHING),但它照样是 applied ——
    // 「已处于目标态」而不是「本次改了一行」。
    expect(second).toEqual({ applied: [asset], skipped: [] });
    expect(await favoriteRows()).toEqual([asset]);
  });

  it('取消收藏重放两次同样都是 applied(DELETE 的 rowCount 也不承担语义)', async () => {
    const asset = await seedAsset('fx-fav');
    await setAssetsFavorite(userId, [asset], true);

    const first = await setAssetsFavorite(userId, [asset], false);
    const second = await setAssetsFavorite(userId, [asset], false);

    expect(first.applied).toEqual([asset]);
    expect(second.applied).toEqual([asset]);
    expect(await favoriteRows()).toEqual([]);
  });

  /*
   * 隐藏这条的幂等比收藏难:第一次成功之后资产对该用户就不可见了,按默认
   * 可见性判定的话重放必然 404 —— 而重试恰恰是最常见的重放来源,前端一回滚,
   * 明明已经删掉的卡片又冒回来。解法是 hide 两个方向都带 includeHidden。
   */
  it('hide value:true 连发两次都在 applied 里,库里仍是一行', async () => {
    const asset = await seedAsset('fx-hide');

    const first = await setAssetsHidden(userId, [asset], true);
    const second = await setAssetsHidden(userId, [asset], true);

    expect(first.applied).toEqual([asset]);
    expect(second.applied).toEqual([asset]);
    expect(await hiddenRows()).toEqual([asset]);
    // 支点:此刻它在默认可见性下已经查不到了,重放却仍然成功。
    expect(await resolveVisibleAssetIds(userId, [asset])).toEqual([]);
  });

  it('撤销删除把行删掉,资产重新可见', async () => {
    const asset = await seedAsset('fx-hide');
    await setAssetsHidden(userId, [asset], true);

    const restored = await setAssetsHidden(userId, [asset], false);

    expect(restored.applied).toEqual([asset]);
    expect(await hiddenRows()).toEqual([]);
    expect(await resolveVisibleAssetIds(userId, [asset])).toEqual([asset]);
  });
});

describe('部分失败与零命中(T6 验收 2)', () => {
  it('18 个 id 里 1 个不是自己的 → applied 17 + skipped 1', async () => {
    const mine = await seedMany(17);
    const stranger = await seedAsset('fx-stranger', { ownerId: otherUserId });

    const outcome = await setAssetsFavorite(
      userId,
      [...mine, stranger].sort(),
      true
    );

    expect(outcome.applied).toHaveLength(17);
    expect(outcome.skipped).toEqual([{ id: stranger, reason: 'not_found' }]);
    expect(await favoriteRows()).toEqual([...mine].sort());
  });

  it('全不可见 → applied 空、skipped 全量(路由据此翻 404),且不打写入语句', async () => {
    const stranger = await seedAsset('fx-stranger', { ownerId: otherUserId });
    const write = vi.fn(async () => {});

    const outcome = await applyAssetBatch({
      userId,
      assetIds: [stranger, 'fx-ghost'],
      write,
    });

    expect(outcome.applied).toEqual([]);
    expect(outcome.skipped).toEqual([
      { id: stranger, reason: 'not_found' },
      { id: 'fx-ghost', reason: 'not_found' },
    ]);
    // 零命中时连语句都不该发:drizzle 的 .values([]) 会直接抛,而这本该是 404。
    expect(write).not.toHaveBeenCalled();
  });

  it('write 只收到已鉴权、已去重、非空的 id 数组', async () => {
    const mine = await seedAsset('fx-mine');
    const stranger = await seedAsset('fx-stranger', { ownerId: otherUserId });
    const write = vi.fn(async () => {});

    await applyAssetBatch({
      userId,
      assetIds: [mine, stranger, mine],
      write,
    });

    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith([mine]);
  });

  it('applied 去重且保持入参顺序', async () => {
    const [a, b] = await seedMany(2);

    const outcome = await setAssetsFavorite(userId, [b, a, b], true);

    expect(outcome.applied).toEqual([b, a]);
    expect(outcome.skipped).toEqual([]);
  });

  /*
   * 非 STORED 的行(审核下架/已删)与「别人的」「不存在的」走同一条路:
   * 不可见就是不可见,写面不为它们分出第二种理由。
   */
  it('非 STORED 的行同样进 skipped', async () => {
    const moderated = await seedAsset('fx-mod', { state: 'MODERATED' });

    const outcome = await setAssetsFavorite(userId, [moderated], true);

    expect(outcome.applied).toEqual([]);
    expect(outcome.skipped).toEqual([{ id: moderated, reason: 'not_found' }]);
  });
});

describe('越权与不存在逐字节同形(T6 验收 3 的模型半边)', () => {
  it('别人的资产与压根不存在的 id,产出的 outcome 只差那个 id 本身', async () => {
    const stranger = await seedAsset('fx-stranger', { ownerId: otherUserId });
    const ghost = 'fx-ghost';

    const trespass = await setAssetsFavorite(userId, [stranger], true);
    const missing = await setAssetsFavorite(userId, [ghost], true);

    // 任何「更好的报错」(forbidden / not_mine)都会在这里现形,而那就是一个
    // 「这个 id 存在但不是你的」的存在性探针。
    const shape = (outcome: unknown, id: string) =>
      JSON.stringify(outcome).replaceAll(id, '<id>');
    expect(shape(trespass, stranger)).toBe(shape(missing, ghost));
  });
});

describe('镜像批不需要任何特判(方案 §2.8)', () => {
  it('共享行照样能收藏 / 隐藏,而 media_asset 一行不动', async () => {
    const mirrorId = await anyMirrorAssetId();
    const before = (await testDb
      .select({
        id: schema.mediaAsset.id,
        state: schema.mediaAsset.state,
        updatedAt: schema.mediaAsset.updatedAt,
      })
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.id, mirrorId))) as {
      id: string;
      state: string;
      updatedAt: Date;
    }[];

    expect((await setAssetsFavorite(userId, [mirrorId], true)).applied).toEqual(
      [mirrorId]
    );
    expect((await setAssetsHidden(userId, [mirrorId], true)).applied).toEqual([
      mirrorId,
    ]);

    const after = (await testDb
      .select({
        id: schema.mediaAsset.id,
        state: schema.mediaAsset.state,
        updatedAt: schema.mediaAsset.updatedAt,
      })
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.id, mirrorId))) as {
      id: string;
      state: string;
      updatedAt: Date;
    }[];

    // 写的全是 (user_id, asset_id) 侧表 —— media_asset 在 BFF 侧只读,
    // 连 updated_at 都不该被碰(它是恰一次对账与孤儿扫描的推理依据之一)。
    expect(after).toEqual(before);
  });

  it('一个人隐藏,另一个人照样看得见(共享行只能按用户隐藏)', async () => {
    const mirrorId = await anyMirrorAssetId();

    await setAssetsHidden(userId, [mirrorId], true);

    expect(await resolveVisibleAssetIds(userId, [mirrorId])).toEqual([]);
    expect(await resolveVisibleAssetIds(otherUserId, [mirrorId])).toEqual([
      mirrorId,
    ]);
  });

  it('取消收藏只删自己那一行,别人的收藏留着', async () => {
    const mirrorId = await anyMirrorAssetId();
    await setAssetsFavorite(userId, [mirrorId], true);
    await setAssetsFavorite(otherUserId, [mirrorId], true);

    await setAssetsFavorite(userId, [mirrorId], false);

    expect(await favoriteRows(userId)).toEqual([]);
    expect(await favoriteRows(otherUserId)).toEqual([mirrorId]);
  });
});

describe('隐藏与收藏的可见性口径', () => {
  /*
   * 收藏刻意**不**放宽 includeHidden:已隐藏的资产不在用户的任何一张列表里,
   * 给它加星是一次无处显示的写入。放宽只发生在 hide 自己身上(见幂等那组)。
   */
  it('已被自己隐藏的资产不能再被收藏', async () => {
    const asset = await seedAsset('fx-hide');
    await setAssetsHidden(userId, [asset], true);

    const outcome = await setAssetsFavorite(userId, [asset], true);

    expect(outcome.applied).toEqual([]);
    expect(outcome.skipped).toEqual([{ id: asset, reason: 'not_found' }]);
    expect(await favoriteRows()).toEqual([]);
  });

  it('别人的资产隐藏不了(includeHidden 放宽的只是自己那一条)', async () => {
    const stranger = await seedAsset('fx-stranger', { ownerId: otherUserId });

    const outcome = await setAssetsHidden(userId, [stranger], true);

    expect(outcome.applied).toEqual([]);
    expect(await hiddenRows()).toEqual([]);
  });

  it('批量隐藏 18 条只写自己的侧表,别人的库不受影响', async () => {
    const mine = await seedMany(18);

    await setAssetsHidden(userId, mine, true);

    expect(await hiddenRows(userId)).toEqual([...mine].sort());
    expect(await hiddenRows(otherUserId)).toEqual([]);
    expect(
      await resolveVisibleAssetIds(userId, mine, { includeHidden: true })
    ).toEqual(mine);
  });

  it('隐藏行随资产 CASCADE 消失,不留悬挂行', async () => {
    const asset = await seedAsset('fx-cascade');
    await setAssetsHidden(userId, [asset], true);
    await setAssetsFavorite(userId, [asset], true);

    await testDb
      .delete(schema.mediaAsset)
      .where(inArray(schema.mediaAsset.id, [asset]));

    expect(await hiddenRows()).toEqual([]);
    expect(await favoriteRows()).toEqual([]);
  });
});
