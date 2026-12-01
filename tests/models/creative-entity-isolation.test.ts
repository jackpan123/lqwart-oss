/**
 * 角色/世界两池隔离的 SQL 半边(PGlite,跑真实 migrations_postgres 迁移链,
 * 含 0078 的 `creative_entity.origin_story_id`)。
 *
 * 这组用例是这条改动**唯一**的机器兜底。它的失效方式是「角色库里静默少几张
 * 卡」——既不报错、也逮不到:全仓此前没有任何 creative-entity 的库读面测试,
 * 而现有 director 测试建的实体都不带出身章。反过来,谓词写过头的失效方式是
 * 「用户自己建的角色从库里消失」,那是不可逆的一侧。所以每条用例都同时钉
 * 「该排的排了」和「不该排的一条没少」。
 *
 * 加载期纪律同 director-board.test.ts:`db()` 单例 + schema 都按 postgres mock。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const { createDirectorStory, softDeleteDirectorProject } = await import(
  '@/shared/models/director'
);
const {
  attachStoryEntity,
  countCreativeEntities,
  createCreativeEntity,
  detachStoryEntity,
  getCreativeEntity,
  listCreativeEntities,
  listStoryEntities,
} = await import('@/shared/models/creative-entity');

let userId: string;
let storyId: string;
let projectId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'test brief' });
  storyId = created!.story.id;
  projectId = created!.story.projectId;
});

/** 用户自己建的实体(没有出身章)。 */
async function seedOwn(name: string, kind: 'character' | 'world' = 'character') {
  const e = await createCreativeEntity(userId, { kind, name, refs: [] });
  expect(e).not.toBeNull();
  return e!;
}

/** Director 锚点(带本 story 的出身章),照 createDirectorAnchors 的写法。 */
async function seedAnchor(name: string, kind: 'character' | 'world' = 'character') {
  const e = await createCreativeEntity(userId, {
    kind,
    name,
    refs: [],
    originStoryId: storyId,
  });
  expect(e).not.toBeNull();
  return e!;
}

const namesOf = async () =>
  (await listCreativeEntities(userId)).map((e) => e.name).sort();

/** story 维度的实体名(story 不存在/软删时该函数回 null,用例里不该发生)。 */
const storyNamesOf = async () => {
  const rows = await listStoryEntities(userId, storyId);
  expect(rows).not.toBeNull();
  return (rows ?? []).map((e) => e.name).sort();
};

describe('两池隔离:Director 锚点不进全局角色/世界库', () => {
  it('带出身章的排掉,用户自己建的一条不少', async () => {
    await seedOwn('lucy');
    await seedOwn('Misty Lake', 'world');
    await seedAnchor('Elena');
    await seedAnchor('Sunlit Bedroom', 'world');

    expect(await namesOf()).toEqual(['Misty Lake', 'lucy']);
  });

  it('story 软删之后锚点落回库(不制造够不着的孤儿)', async () => {
    await seedOwn('lucy');
    await seedAnchor('Elena');
    expect(await namesOf()).toEqual(['lucy']);

    await softDeleteDirectorProject(userId, projectId);

    expect(await namesOf()).toEqual(['Elena', 'lucy']);
  });

  it('章指向一个根本不存在的 story 时也放行(失效方向永远偏安全侧)', async () => {
    const e = await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Orphan',
      refs: [],
      originStoryId: 'dst_never_existed',
    });
    expect(e).not.toBeNull();

    expect(await namesOf()).toEqual(['Orphan']);
  });

  it('按 id 仍可达 —— attachStoryEntity 靠的就是它,接了谓词就会静默绑不上', async () => {
    const anchor = await seedAnchor('Elena');

    expect(await getCreativeEntity(userId, anchor.id)).not.toBeNull();
    expect(await attachStoryEntity(userId, storyId, anchor.id)).toBe(true);

    // 右栏(story 维度)看得见,全局库看不见 —— 两池的定义。
    expect(await storyNamesOf()).toEqual(['Elena']);
    expect(await namesOf()).toEqual([]);
  });

  it('解绑锚点会清掉出身章,它落回角色库而不是变成孤儿', async () => {
    const anchor = await seedAnchor('Elena');
    await attachStoryEntity(userId, storyId, anchor.id);
    expect(await namesOf()).toEqual([]);

    await detachStoryEntity(userId, storyId, anchor.id);

    // 既不在 story 里,也没消失 —— 回到用户自己的库里,点得到、删得掉。
    expect(await storyNamesOf()).toEqual([]);
    expect(await namesOf()).toEqual(['Elena']);
  });

  it('解绑用户自己挂进来的实体不动它的章(它本来就没有章)', async () => {
    const own = await seedOwn('lucy');
    await attachStoryEntity(userId, storyId, own.id);
    expect(await namesOf()).toEqual(['lucy']);

    await detachStoryEntity(userId, storyId, own.id);

    expect(await namesOf()).toEqual(['lucy']);
  });

  it('计数与列表同口径:锚点不吃配额,也不被配额拦住', async () => {
    await seedOwn('lucy');
    await seedAnchor('Elena');
    await seedAnchor('Sunlit Bedroom', 'world');

    // 三条行,但库里只看得见一条 —— 计数必须跟着看得见的那份走,否则会出现
    // 「库里 1 张卡却说你到上限了」。
    expect(await countCreativeEntities(userId)).toBe(1);
    expect(await namesOf()).toEqual(['lucy']);
  });
});
