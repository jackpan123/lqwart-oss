/**
 * 资产库读面的 SQL 半边(PGlite,跑真实 migrations_postgres 迁移链)。
 *
 * `tests/platform/asset-library.test.ts` 钉的是契约与纯函数(escapeLikePattern
 * 的字符串变换、往返一致、QueryBool 语义);那一层再绿也证明不了谓词在数据库
 * 里的行为 —— 转义得对不对、EXISTS 有没有复制行、日界切在哪一毫秒,只有真跑
 * 一遍 SQL 才知道。本文件补的就是这半边。
 *
 * ## 两条加载期纪律(踩过才知道)
 *
 * 1. `asset-url.ts` 的 BASE 是**模块加载期**常量,而 `listLibraryAssets`
 *    开头就 `assertMediaBaseConfigured()`。所以必须先 `vi.stubEnv` 再
 *    top-level `await import()`;写成静态 import 的话模块在 stubEnv 之前就
 *    求过值了,每条用例都会抛「NEXT_PUBLIC_MEDIA_BASE_URL is not configured」。
 * 2. 模型层用的是模块级 `db()` 单例 + `@/config/db/schema` 的表对象,两者都得
 *    按 postgres 构建的 alias 语义 mock(与 tests/services/credit-summary.test.ts
 *    同款):传实例进去行不通,而拿 sqlite 表对象打 PG 会在 timestamp 方言上炸。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LIBRARY_MIRROR_TOOL_SLUGS, seedLibraryMirror } from '../fixtures/library-mirror';

import * as schema from '@/config/db/schema.postgres';
import { encodeCursor } from '@/shared/lib/cursor';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

// 必须在 import 模型层之前:见文件头注纪律 1。
vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');

const {
  LIBRARY_OWNER_ID,
  getLibraryAsset,
  listAssetFacets,
  listLibraryAssets,
} = await import('@/shared/models/media-asset');


let userId: string;
let otherUserId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  await seedLibraryMirror(testDb);
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
});

/**
 * 迁移 0014 的 19 条镜像资产对**每个**登录用户可见,所以除 facets 那组之外
 * 而那批数据的存在理由跟本文件要证的东西无关。
 */
async function clearMirrorBatch(): Promise<void> {
  await testDb
    .delete(schema.mediaAsset)
    .where(eq(schema.mediaAsset.ownerId, LIBRARY_OWNER_ID));
}

interface SeedAsset {
  id: string;
  /** ISO 串;不给就按 id 顺序拉开一天,免得每条用例都写一遍时间。 */
  createdAt?: string;
  ownerId?: string;
  contentType?: string;
  state?: string;
  prompt?: string | null;
  title?: string | null;
  toolSlug?: string | null;
  modelSlug?: string | null;
  metaKind?: string | null;
  /** false = 只建 media_asset 不建 meta 行(验证 leftJoin 不吞行)。 */
  withMeta?: boolean;
  /** 本站产物回溯到的作业;Current chat 作用域按它反查归属。 */
  jobId?: string | null;
}

let seedClock = Date.UTC(2026, 8, 1, 0, 0, 0);

async function seedAsset(asset: SeedAsset): Promise<string> {
  const createdAt = asset.createdAt
    ? new Date(asset.createdAt)
    : new Date((seedClock += 86_400_000));

  await testDb.insert(schema.mediaAsset).values({
    id: asset.id,
    jobId: asset.jobId ?? null,
    ownerType: 'user',
    ownerId: asset.ownerId ?? userId,
    r2Key: `gen/${asset.id}/o0.png`,
    contentType: asset.contentType ?? 'image/png',
    width: 1024,
    height: 1024,
    state: asset.state ?? 'STORED',
    createdAt,
    updatedAt: createdAt,
  });

  if (asset.withMeta !== false) {
    await testDb.insert(schema.mediaAssetMeta).values({
      assetId: asset.id,
      source: 'kernel',
      kind: asset.metaKind ?? null,
      title: asset.title ?? null,
      prompt: asset.prompt ?? null,
      modelSlug: asset.modelSlug ?? null,
      toolSlug: asset.toolSlug ?? null,
    });
  }

  return asset.id;
}

async function seedLabel(name: string, owner = userId): Promise<string> {
  const id = `lbl_${name}_${owner}`;
  await testDb.insert(schema.assetLabel).values({
    id,
    userId: owner,
    name,
    nameKey: name.toLowerCase(),
  });
  return id;
}

async function seedFolder(name: string, owner = userId): Promise<string> {
  const id = `fld_${name}_${owner}`;
  await testDb.insert(schema.assetFolder).values({
    id,
    userId: owner,
    name,
    nameKey: name.toLowerCase(),
  });
  return id;
}

async function tag(
  assetId: string,
  labelId: string,
  owner = userId
): Promise<void> {
  await testDb
    .insert(schema.assetLabelLink)
    .values({ userId: owner, assetId, labelId });
}

async function fileInto(
  assetId: string,
  folderId: string,
  owner = userId
): Promise<void> {
  await testDb
    .insert(schema.assetFolderItem)
    .values({ userId: owner, assetId, folderId });
}

/** media_asset.job_id 有外键,Current chat 那组用例得先有真作业行。 */
async function seedJob(owner = userId): Promise<string> {
  const values = jobValues(owner, { state: 'SUCCEEDED' });
  await testDb.insert(schema.job).values(values);
  return values.id!;
}

async function seedOriSession(owner = userId): Promise<string> {
  const id = `ses_${Math.random().toString(36).slice(2, 10)}`;
  await testDb.insert(schema.oriSession).values({
    id,
    userId: owner,
    agentModel: 'test/model',
  });
  return id;
}

/** 归属行:「这条会话产出了这个作业」。jobId=null 模拟出了卡还没下单的提案。 */
async function claimGeneration(
  sessionId: string,
  jobId: string | null,
  owner = userId
): Promise<void> {
  await testDb.insert(schema.oriGeneration).values({
    id: `gen_${Math.random().toString(36).slice(2, 10)}`,
    userId: owner,
    sessionId,
    proposalId: `prop_${Math.random().toString(36).slice(2, 10)}`,
    jobId,
    formId: 'create-image:reference:test',
  });
}

async function hide(assetId: string, owner = userId): Promise<void> {
  await testDb
    .insert(schema.mediaAssetHidden)
    .values({ userId: owner, assetId });
}

/** 断言用的短形:只关心出了哪些 id、什么顺序。 */
async function idsOf(
  params: Parameters<typeof listLibraryAssets>[0]
): Promise<string[]> {
  const { items } = await listLibraryAssets(params);
  return items.map((item) => item.id);
}

describe('可见性:属主并集 + 软隐藏', () => {
  beforeEach(clearMirrorBatch);

  it('自己的资产与镜像批一起出,别人的一条都不出', async () => {
    await seedAsset({ id: 'fx0001' });
    await seedAsset({ id: 'fx0002', ownerId: otherUserId });
    await seedAsset({ id: 'fx0003', ownerId: LIBRARY_OWNER_ID });

    expect((await idsOf({ userId })).sort()).toEqual(['fx0001', 'fx0003']);
  });

  it('非 STORED 的行不进读面(审核下架/已删)', async () => {
    await seedAsset({ id: 'fx0001' });
    await seedAsset({ id: 'fx0002', state: 'MODERATED' });
    await seedAsset({ id: 'fx0003', state: 'DELETED' });

    expect(await idsOf({ userId })).toEqual(['fx0001']);
  });

  it('没有 meta 行的资产照样出(leftJoin 不许吞行)', async () => {
    await seedAsset({ id: 'fx0001', withMeta: false });

    const { items } = await listLibraryAssets({ userId });
    expect(items).toHaveLength(1);
    // meta 缺席时 source 退回 'kernel',而不是变成 null 让契约解析失败。
    expect(items[0]).toMatchObject({ source: 'kernel', toolSlug: null });
  });

  it('软隐藏按用户生效:我隐藏的我看不见,别人隐藏的不影响我', async () => {
    await seedAsset({ id: 'fx0001' });
    await seedAsset({ id: 'fx0002' });
    await hide('fx0001');
    await hide('fx0002', otherUserId);

    expect(await idsOf({ userId })).toEqual(['fx0002']);
  });

  /*
   * includeHidden 的唯一消费者是「撤销删除」:要撤销一条已隐藏的资产,当然
   * 得先看得见它。默认路径下它必须与「不存在」一样返回 null。
   */
  it('getLibraryAsset 默认看不到隐藏行,includeHidden 才看得到', async () => {
    await seedAsset({ id: 'fx0001' });
    await hide('fx0001');

    expect(await getLibraryAsset(userId, 'fx0001')).toBeNull();
    expect(
      await getLibraryAsset(userId, 'fx0001', { includeHidden: true })
    ).toMatchObject({ id: 'fx0001' });
    // 别人的资产即使带 includeHidden 也拿不到。
    await seedAsset({ id: 'fx0002', ownerId: otherUserId });
    expect(
      await getLibraryAsset(userId, 'fx0002', { includeHidden: true })
    ).toBeNull();
  });
});

describe('集合视图 scope 三态', () => {
  beforeEach(clearMirrorBatch);

  it('all / unsorted / folder 各切各的集合', async () => {
    await seedAsset({ id: 'fx0001' });
    await seedAsset({ id: 'fx0002' });
    await seedAsset({ id: 'fx0003' });
    const folder = await seedFolder('keep');
    await fileInto('fx0001', folder);

    expect((await idsOf({ userId, scope: 'all' })).sort()).toEqual([
      'fx0001',
      'fx0002',
      'fx0003',
    ]);
    expect((await idsOf({ userId, scope: 'unsorted' })).sort()).toEqual([
      'fx0002',
      'fx0003',
    ]);
    expect(await idsOf({ userId, scope: 'folder', folderId: folder })).toEqual([
      'fx0001',
    ]);
  });

  /*
   * folder 谓词不校验文件夹属主 —— 不需要:asset_folder_item 的行本身带
   * user_id,别人的 folderId 在这个用户的行里根本不存在,结果自然为空。
   * 这条断言就是钉那个「自然为空」,免得日后有人以为漏了属主判定去补一份。
   */
  it('别人的 folderId 拿不到任何东西', async () => {
    await seedAsset({ id: 'fx0001' });
    const foreign = await seedFolder('theirs', otherUserId);
    await fileInto('fx0001', foreign, otherUserId);

    expect(await idsOf({ userId, scope: 'folder', folderId: foreign })).toEqual(
      []
    );
    // 而对我来说它仍然是 Unsorted:别人的归档不该改变我的集合视图。
    expect(await idsOf({ userId, scope: 'unsorted' })).toEqual(['fx0001']);
  });

  it('scope=folder 少了 folderId 直接抛(不许退化成全库或空集)', async () => {
    await seedAsset({ id: 'fx0001' });
    await expect(
      listLibraryAssets({ userId, scope: 'folder' })
    ).rejects.toThrow(/requires folderId/);
  });
});

/*
 * 「Current chat」= 只看某条 Ori 会话产出的作业落下来的资产。归属走
 * ori_generation(session_id → job_id)反查 media_asset.job_id —— 0066 迁移
 * 头注写好的路径,不给 meta 加列。这组用例钉的是:① 同一作业多张产物全出、
 * 别的会话/无归属的一张不出;② 归属行 job_id 为空(出了卡还没下单)不会
 * 靠 NULL = NULL 吞进任何行;③ 属主收口在子查询里:别人的会话 id 查到空集
 * 而不是报错;④ 缺 sessionId 抛而不是退化。
 */
describe('集合视图 scope=chat(Current chat)', () => {
  beforeEach(clearMirrorBatch);

  it('只出这条会话归属作业的产物,同作业多张全出', async () => {
    const mine = await seedOriSession();
    const other = await seedOriSession();
    const jobA = await seedJob();
    const jobB = await seedJob();
    const jobC = await seedJob();
    await claimGeneration(mine, jobA);
    await claimGeneration(other, jobB);
    // 出了卡但还没下单的提案:job_id 为空,不能匹配任何 job_id 为空的资产。
    await claimGeneration(mine, null);

    await seedAsset({ id: 'fx0001', jobId: jobA });
    await seedAsset({ id: 'fx0002', jobId: jobA });
    await seedAsset({ id: 'fx0003', jobId: jobB });
    await seedAsset({ id: 'fx0004', jobId: jobC });
    await seedAsset({ id: 'fx0005', jobId: null });

    expect(
      (await idsOf({ userId, scope: 'chat', sessionId: mine })).sort()
    ).toEqual(['fx0001', 'fx0002']);
    expect(await idsOf({ userId, scope: 'chat', sessionId: other })).toEqual([
      'fx0003',
    ]);
    // 切回 all 一张都不少:chat 只是视图,不改变库的集合。
    expect((await idsOf({ userId, scope: 'all' })).sort()).toEqual([
      'fx0001',
      'fx0002',
      'fx0003',
      'fx0004',
      'fx0005',
    ]);
  });

  it('别人的 sessionId 拿不到任何东西(属主收口在子查询里)', async () => {
    const theirs = await seedOriSession(otherUserId);
    const theirJob = await seedJob(otherUserId);
    await claimGeneration(theirs, theirJob, otherUserId);
    await seedAsset({ id: 'fx0001', jobId: theirJob, ownerId: otherUserId });
    // 就算我自己的资产误挂在别人的作业上,归属行 user_id 不是我,也查不到。
    await seedAsset({ id: 'fx0002', jobId: theirJob });

    expect(await idsOf({ userId, scope: 'chat', sessionId: theirs })).toEqual(
      []
    );
    // 不存在的会话同样是空集,不报错。
    expect(
      await idsOf({ userId, scope: 'chat', sessionId: 'ses_nope' })
    ).toEqual([]);
  });

  it('chat 作用域叠其它筛选:kind / 隐藏照常生效', async () => {
    const mine = await seedOriSession();
    const jobA = await seedJob();
    const jobB = await seedJob();
    await claimGeneration(mine, jobA);
    await claimGeneration(mine, jobB);
    await seedAsset({ id: 'fx0001', jobId: jobA });
    await seedAsset({ id: 'fx0002', jobId: jobB, contentType: 'video/mp4' });
    await seedAsset({ id: 'fx0003', jobId: jobB });
    await hide('fx0003');

    expect(
      await idsOf({ userId, scope: 'chat', sessionId: mine, kind: 'video' })
    ).toEqual(['fx0002']);
    expect(
      (await idsOf({ userId, scope: 'chat', sessionId: mine })).sort()
    ).toEqual(['fx0001', 'fx0002']);
  });

  it('scope=chat 少了 sessionId 直接抛(不许退化成全库或空集)', async () => {
    await seedAsset({ id: 'fx0001' });
    await expect(
      listLibraryAssets({ userId, scope: 'chat' })
    ).rejects.toThrow(/requires sessionId/);
  });
});

describe('标签:筛选走 EXISTS,展示走分页后的水合', () => {
  beforeEach(clearMirrorBatch);

  it('多标签资产只出现一次,labelIds 按打标先后填齐', async () => {
    await seedAsset({ id: 'fx0001' });
    const a = await seedLabel('alpha');
    const b = await seedLabel('beta');
    const c = await seedLabel('gamma');
    await tag('fx0001', a);
    await tag('fx0001', b);
    await tag('fx0001', c);
    // 别人给同一条资产打的标签不能出现在我的 labelIds 里。
    const theirs = await seedLabel('theirs', otherUserId);
    await tag('fx0001', theirs, otherUserId);

    const { items } = await listLibraryAssets({ userId });
    expect(items).toHaveLength(1);
    expect(items[0].labelIds).toEqual([a, b, c]);
  });

  it('folderId 也由同一次水合填,未归档为 null', async () => {
    await seedAsset({ id: 'fx0001' });
    await seedAsset({ id: 'fx0002' });
    const folder = await seedFolder('keep');
    await fileInto('fx0001', folder);

    const { items } = await listLibraryAssets({ userId });
    const byId = new Map(items.map((item) => [item.id, item]));
    expect(byId.get('fx0001')?.folderId).toBe(folder);
    expect(byId.get('fx0002')?.folderId).toBeNull();
  });

  /*
   * fe-M7 / T5 验收 5。asset_label_link 是 M:N,leftJoin 进主查询会让一条
   * 带 3 个标签的资产复制成 3 行 —— `limit + 1` 的 hasMore 探测立刻从
   * 「数资产」变成「数标签」,一页 3 条会只剩 1 条真资产,而 nextCursor 也
   * 跟着挪到错误的位置(下一页从中间接续,中间那几条永远看不到)。
   */
  it('每条都带 3 个标签时,分页边界与不带标签逐字节一致', async () => {
    const label = await seedLabel('alpha');
    const noise = await seedLabel('beta');
    for (const id of ['fx0001', 'fx0002', 'fx0003', 'fx0004', 'fx0005']) {
      await seedAsset({ id });
      await tag(id, label);
      await tag(id, noise);
    }

    const plain = await listLibraryAssets({ userId, limit: 3 });
    const filtered = await listLibraryAssets({
      userId,
      limit: 3,
      labelId: label,
    });

    expect(plain.items).toHaveLength(3);
    expect(plain.hasMore).toBe(true);
    expect(filtered.items.map((item) => item.id)).toEqual(
      plain.items.map((item) => item.id)
    );
    expect(filtered.hasMore).toBe(plain.hasMore);

    // 路由就是这么算 nextCursor 的:同一份数据必须给出同一个 token。
    const cursorOf = (page: typeof plain) => {
      const last = page.items.at(-1)!;
      return encodeCursor({ createdAt: last.createdAt, id: last.id });
    };
    expect(cursorOf(filtered)).toBe(cursorOf(plain));

    // 翻到第二页:两条,不多不少,与第一页无交集。
    const second = await listLibraryAssets({
      userId,
      limit: 3,
      labelId: label,
      cursor: {
        createdAt: filtered.items.at(-1)!.createdAt,
        id: filtered.items.at(-1)!.id,
      },
    });
    expect(second.items.map((item) => item.id)).toEqual(['fx0002', 'fx0001']);
    expect(second.hasMore).toBe(false);
  });

  it('labelId 只筛我自己的打标关系', async () => {
    await seedAsset({ id: 'fx0001' });
    await seedAsset({ id: 'fx0002' });
    const mine = await seedLabel('alpha');
    await tag('fx0001', mine);
    const theirs = await seedLabel('alpha', otherUserId);
    await tag('fx0002', theirs, otherUserId);

    expect(await idsOf({ userId, labelId: mine })).toEqual(['fx0001']);
    expect(await idsOf({ userId, labelId: theirs })).toEqual([]);
  });
});

describe('Tool / Model / kind 三维', () => {
  beforeEach(clearMirrorBatch);

  it('tool 与 model 是 slug 等值,互不干扰', async () => {
    await seedAsset({
      id: 'fx0001',
      toolSlug: 'edit-image',
      modelSlug: 'nano-banana',
    });
    await seedAsset({
      id: 'fx0002',
      toolSlug: 'text-to-image',
      modelSlug: 'nano-banana',
    });
    await seedAsset({ id: 'fx0003', toolSlug: 'edit-image', modelSlug: null });

    expect((await idsOf({ userId, tool: 'edit-image' })).sort()).toEqual([
      'fx0001',
      'fx0003',
    ]);
    expect((await idsOf({ userId, model: 'nano-banana' })).sort()).toEqual([
      'fx0001',
      'fx0002',
    ]);
    expect(
      await idsOf({ userId, tool: 'edit-image', model: 'nano-banana' })
    ).toEqual(['fx0001']);
  });

  /*
   * 3D 的对象也是一张 webp,`content_type LIKE 'image/%'` 会把它一起捞进
   * Images 档 —— 所以 image 那档必须显式排掉 meta.kind='3d'。
   */
  it('image 档排掉 3d,3d 档只出 3d', async () => {
    await seedAsset({ id: 'fx0001', contentType: 'image/webp' });
    await seedAsset({
      id: 'fx0002',
      contentType: 'image/webp',
      metaKind: '3d',
    });
    await seedAsset({ id: 'fx0003', contentType: 'video/mp4' });
    await seedAsset({ id: 'fx0004', contentType: 'audio/mpeg' });
    // 没有 meta 行的图片同样属于 image 档(谓词里那条 IS NULL 分支)。
    await seedAsset({
      id: 'fx0005',
      contentType: 'image/png',
      withMeta: false,
    });

    expect((await idsOf({ userId, kind: 'image' })).sort()).toEqual([
      'fx0001',
      'fx0005',
    ]);
    expect(await idsOf({ userId, kind: '3d' })).toEqual(['fx0002']);
    expect(await idsOf({ userId, kind: 'video' })).toEqual(['fx0003']);
    expect(await idsOf({ userId, kind: 'audio' })).toEqual(['fx0004']);
  });
});

describe('日期区间按 UTC 日界', () => {
  beforeEach(clearMirrorBatch);

  beforeEach(async () => {
    await seedAsset({ id: 'fx0001', createdAt: '2026-09-01T00:00:00.000Z' });
    await seedAsset({ id: 'fx0002', createdAt: '2026-09-01T23:59:59.999Z' });
    await seedAsset({ id: 'fx0003', createdAt: '2026-09-02T00:00:00.000Z' });
  });

  it('dateTo 含当天:同日区间不是空集', async () => {
    expect(
      (
        await idsOf({ userId, dateFrom: '2026-09-01', dateTo: '2026-09-01' })
      ).sort()
    ).toEqual(['fx0001', 'fx0002']);
  });

  it('日界切在 UTC 零点整,不是本地零点', async () => {
    expect(await idsOf({ userId, dateFrom: '2026-09-02' })).toEqual(['fx0003']);
    expect((await idsOf({ userId, dateTo: '2026-09-01' })).sort()).toEqual([
      'fx0001',
      'fx0002',
    ]);
  });

  it('groupKey 与筛选同一套时区口径', async () => {
    const { items } = await listLibraryAssets({
      userId,
      dateFrom: '2026-09-01',
      dateTo: '2026-09-01',
    });
    expect(items.map((item) => item.groupKey)).toEqual(['2026-09', '2026-09']);
  });
});

describe('关键词搜索只命中字面匹配', () => {
  beforeEach(clearMirrorBatch);

  /*
   * api-M6 / T5 验收 4。每组一条「真该命中的」+ 一条「不转义就会被误伤的」:
   *   %  不转义 → LIKE '%100%%' 匹配任何含 100 的串;
   *   _  不转义 → '_' 是单字符通配,a_b 会连 axb 一起命中;
   *   \  不转义 → '\x' 在 ESCAPE '\' 下退化成字面 x,C:x 会被误命中。
   *
   * ⚠️ 这组用例在 PGlite 上**证不了 ESCAPE 子句本身**:PG 的 LIKE 默认转义
   * 字符就是反斜杠,删掉子句这里照样绿。真正会分叉的是 SQLite(它没有默认
   * 转义字符),而那条车道只在 e2e 上跑。所以子句的存在由下面那条源码断言钉。
   */
  const FIXTURES: [
    keyword: string,
    hit: string,
    decoy: string,
    /** 两条都该命中的普通子串 —— 见下面「哨兵」那段。 */
    shared: string,
  ][] = [
    ['100%', '100% cotton canvas', '1000 cranes on a desk', '100'],
    ['a_b', 'a_b tuning fork', 'axb tuning fork', 'tuning fork'],
    ['C:\\x', 'C:\\x drive dump', 'C:x drive dump', 'drive dump'],
  ];

  it.each(FIXTURES)(
    '搜 %j 只命中字面那条',
    async (keyword, hit, decoy, shared) => {
      await seedAsset({ id: 'fx0001', prompt: hit });
      await seedAsset({ id: 'fx0002', prompt: decoy });

      expect(await idsOf({ userId, q: keyword })).toEqual(['fx0001']);

      /*
       * 哨兵:上面那条「只命中一条」如果是因为诱饵行压根没进库、或者搜索
       * 整个不工作,同样会绿。用一个不含通配符的普通子串把两条都捞回来,
       * 这条用例才不会是空的。
       */
      expect((await idsOf({ userId, q: shared })).sort()).toEqual([
        'fx0001',
        'fx0002',
      ]);
    }
  );

  it('大小写不敏感,prompt 与 title 都搜', async () => {
    await seedAsset({ id: 'fx0001', prompt: 'A Wooden ROWBOAT' });
    await seedAsset({ id: 'fx0002', title: 'rowboat sketch', prompt: null });
    await seedAsset({ id: 'fx0003', prompt: 'a paper plane' });

    expect((await idsOf({ userId, q: 'rowboat' })).sort()).toEqual([
      'fx0001',
      'fx0002',
    ]);
  });
});

describe('游标分页 (created_at, id) 复合', () => {
  beforeEach(clearMirrorBatch);

  /*
   * 同毫秒并列是真会发生的:一次生成 4 张图的 persist 在同一个事务里写完,
   */
  it('同毫秒并列时翻页不丢行不重行', async () => {
    const sameMs = '2026-09-05T00:00:00.000Z';
    await seedAsset({ id: 'fx0001', createdAt: sameMs });
    await seedAsset({ id: 'fx0002', createdAt: sameMs });
    await seedAsset({ id: 'fx0003', createdAt: sameMs });
    await seedAsset({ id: 'fx0004', createdAt: '2026-09-04T00:00:00.000Z' });

    const first = await listLibraryAssets({ userId, limit: 2 });
    expect(first.items.map((item) => item.id)).toEqual(['fx0003', 'fx0002']);
    expect(first.hasMore).toBe(true);

    const last = first.items.at(-1)!;
    const second = await listLibraryAssets({
      userId,
      limit: 2,
      cursor: { createdAt: last.createdAt, id: last.id },
    });
    expect(second.items.map((item) => item.id)).toEqual(['fx0001', 'fx0004']);
    expect(second.hasMore).toBe(false);
  });

  it('hasMore 只由 limit+1 探测决定,末页为 false', async () => {
    await seedAsset({ id: 'fx0001' });
    await seedAsset({ id: 'fx0002' });

    expect((await listLibraryAssets({ userId, limit: 2 })).hasMore).toBe(false);
    expect((await listLibraryAssets({ userId, limit: 1 })).hasMore).toBe(true);
  });
});


describe('facets 取真实 DISTINCT(api-B1)', () => {
  it('哨兵:迁移解析器真的抠出了 19 行、10 个 distinct slug', () => {
    const slugs = LIBRARY_MIRROR_TOOL_SLUGS;
    expect(slugs).toHaveLength(19);
    expect(new Set(slugs).size).toBe(10);
    // 解析歪了最可能的形状是抠到时间戳或 R2 key,这两条把它挡住。
    expect(slugs).toContain('text-to-image');
    expect(slugs.every((slug) => /^[a-z][a-z0-9-]*$/.test(slug))).toBe(true);
  });

  /*
   * 0 结果」的假档位 —— 反过来,凡是库里真实存在的 tool_slug,一个都不许漏。
   */
  it('tools ⊇ 0014 里每一个 distinct tool_slug', async () => {
    const { tools } = await listAssetFacets(userId);
    const returned = new Set(tools.map((facet) => facet.value));

    for (const slug of new Set(LIBRARY_MIRROR_TOOL_SLUGS)) {
      expect(returned).toContain(slug);
    }
  });

  it('计数按可见集合算,并按「计数降序、slug 升序」稳定排列', async () => {
    const { tools, models } = await listAssetFacets(userId);

    const counts = tools.map((facet) => facet.count);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    // text-to-image 在 0014 里出现 6 次,是最多的那档。
    expect(tools[0]).toEqual({ value: 'text-to-image', count: 6 });
    // model 侧库里只有这两个 —— 正是「静态全量表会造假档位」的实证。
    expect(models.map((facet) => facet.value).sort()).toEqual([
      'lyria-3-clip-preview',
      'nano-banana',
    ]);
  });

  it('隐藏掉的资产不再给档位供数,归零的档位整条消失', async () => {
    // 留一个 count=0 的档位就是留一个「选了就 0 结果」的假档位。
    const { tools: before } = await listAssetFacets(userId);
    const music = before.find((facet) => facet.value === 'create-music');
    expect(music).toEqual({ value: 'create-music', count: 1 });

    const [row] = (await testDb
      .select({ assetId: schema.mediaAssetMeta.assetId })
      .from(schema.mediaAssetMeta)
      .where(eq(schema.mediaAssetMeta.toolSlug, 'create-music'))) as {
      assetId: string;
    }[];
    await hide(row.assetId);

    const { tools: after } = await listAssetFacets(userId);
    expect(after.map((facet) => facet.value)).not.toContain('create-music');
    // 别的用户没隐藏,他那边照旧。
    const { tools: theirs } = await listAssetFacets(otherUserId);
    expect(theirs).toContainEqual({ value: 'create-music', count: 1 });
  });
});

/*
 * 两池隔离(2026-09-07):Director story 里生成的资产不进资产库读面。
 *
 * 这组用例是这条改动**唯一**的机器兜底 —— 它的失效方式是「列表里静默少几行」,
 * 既不报错、也不会被任何既有断言逮到(现有 fixture 的 job.input 一律不带
 * directorStoryId,seedAsset 的 jobId 默认为 null)。反过来,谓词写错方向的失效
 * 方式是「库里凭空少一大片」,所以每条用例都同时钉「该排的排了」与「不该排的
 * 一条没少」两侧。
 *
 * 隔离键是 `job.input.toolParams.directorStoryId`,SQL 侧走 substring 正则;
 * 库端的谓词还多一条 `director_story.deleted_at IS NULL` —— story 被软删之后
 * 产物要落回资产库,否则「删项目」= 让那批图从全站每个浏览面永久消失。
 */
describe('两池隔离:Director story 的生成件不进资产库', () => {
  beforeEach(clearMirrorBatch);

  /** 建一条真 story(director_story 对 director_project 有复合外键)。 */
  async function seedStory(
    id: string,
    opts: { deleted?: boolean; owner?: string } = {}
  ): Promise<string> {
    const owner = opts.owner ?? userId;
    const projectId = `dpr_${id}`;
    await testDb
      .insert(schema.directorProject)
      .values({ id: projectId, userId: owner, name: 'test project' });
    await testDb.insert(schema.directorStory).values({
      id,
      userId: owner,
      projectId,
      title: 'test story',
      deletedAt: opts.deleted ? new Date('2026-09-06T00:00:00.000Z') : null,
    });
    return id;
  }

  async function seedDirectorJob(
    storyId: string,
    owner = userId
  ): Promise<string> {
    const values = jobValues(owner, {
      state: 'SUCCEEDED',
      input: JSON.stringify({
        prompt: 'a shot',
        tool: 'create-image',
        toolParams: { directorStoryId: storyId, directorShotId: 'dsh_1' },
      }),
    });
    await testDb.insert(schema.job).values(values);
    return values.id!;
  }

  it('活着的 story 的产物被排掉,同批普通产物一条不少', async () => {
    const story = await seedStory('dst_alive');
    const directorJob = await seedDirectorJob(story);
    const plainJob = await seedJob();

    await seedAsset({ id: 'fx0001', jobId: directorJob });
    await seedAsset({ id: 'fx0002', jobId: plainJob });
    // 这里如果退化成 innerJoin(job),它们会被整批静默抹掉。
    await seedAsset({ id: 'fx0003', jobId: null });

    expect((await idsOf({ userId, scope: 'all' })).sort()).toEqual([
      'fx0002',
      'fx0003',
    ]);
  });

  it('story 被软删之后产物落回资产库(不制造不可见的孤儿)', async () => {
    const dead = await seedStory('dst_dead', { deleted: true });
    const deadJob = await seedDirectorJob(dead);
    await seedAsset({ id: 'fx0001', jobId: deadJob });

    expect(await idsOf({ userId, scope: 'all' })).toEqual(['fx0001']);
  });

  it('打了标但 story 行根本不存在时也放行(失效方向永远偏安全侧)', async () => {
    const orphanJob = await seedDirectorJob('dst_never_existed');
    await seedAsset({ id: 'fx0001', jobId: orphanJob });

    expect(await idsOf({ userId, scope: 'all' })).toEqual(['fx0001']);
  });

  it('每一档 scope 同口径:unsorted / folder / upload 都排掉', async () => {
    const story = await seedStory('dst_alive');
    const directorJob = await seedDirectorJob(story);
    const plainJob = await seedJob();

    await seedAsset({ id: 'fx0001', jobId: directorJob });
    await seedAsset({ id: 'fx0002', jobId: plainJob });
    // 曾经被归进文件夹的 Director 资产:文件夹档也必须排,否则会出现
    // 「卡上写 2 items、点进去 1 张」——「计数与网格同口径」那条纪律。
    const folderId = await seedFolder('Keep');
    await fileInto('fx0001', folderId);
    await fileInto('fx0002', folderId);

    expect(await idsOf({ userId, scope: 'unsorted' })).toEqual([]);
    expect(await idsOf({ userId, scope: 'folder', folderId })).toEqual([
      'fx0002',
    ]);

    // 上传件那一档一条都不该被误伤(它们 job_id 恒 NULL)。
    await seedAsset({ id: 'fx0003', jobId: null });
    await testDb
      .update(schema.mediaAssetMeta)
      .set({ source: 'upload' })
      .where(eq(schema.mediaAssetMeta.assetId, 'fx0003'));
    expect(await idsOf({ userId, scope: 'upload' })).toEqual(['fx0003']);
  });

  it('facets 与列表同口径:只有 Director 才产生的档位不留在下拉里', async () => {
    const story = await seedStory('dst_alive');
    const directorJob = await seedDirectorJob(story);
    const plainJob = await seedJob();

    await seedAsset({
      id: 'fx0001',
      jobId: directorJob,
      toolSlug: 'animate-video',
      modelSlug: 'seedance-2-5',
    });
    await seedAsset({
      id: 'fx0002',
      jobId: plainJob,
      toolSlug: 'create-image',
      modelSlug: 'nano-banana',
    });

    const { tools, models } = await listAssetFacets(userId);
    expect(tools.map((facet) => facet.value)).toEqual(['create-image']);
    expect(models.map((facet) => facet.value)).toEqual(['nano-banana']);
  });

  it('别人的 story 不影响我的库(谓词与看的人无关,只与作业打标有关)', async () => {
    const theirStory = await seedStory('dst_theirs', { owner: otherUserId });
    const theirJob = await seedDirectorJob(theirStory, otherUserId);
    // 我的资产误挂在别人的 Director 作业上:照样排 —— 「是不是 Director 产物」
    // 是作业的属性,不是看的人的属性。
    await seedAsset({ id: 'fx0001', jobId: theirJob });
    await seedAsset({ id: 'fx0002', jobId: null });

    expect(await idsOf({ userId, scope: 'all' })).toEqual(['fx0002']);
  });
});
