/**
 * 轨A BFF `POST /api/assets/batch` 路由测试(方案 §6 T6 验收 1–4)。
 *
 * node 环境直接 import handler(route handler 是 `(Request)=>Response` 纯函数,
 *
 * ## 为什么这一层不 mock 模型,而是真打一个 PGlite
 *
 * 验收 1–3 要证的三件事(幂等重放不退化成 404、部分失败的 applied/skipped 差集、
 * mock 掉之后,这三条断言只是在核对我自己编的返回值 —— 真正会退化的写法
 * (「rowCount=0 ⇒ 404」)照样能全绿。所以这里跑真库,只把
 *
 * 模型函数仍然被 `vi.fn(actual)` 包了一层:4xx 那几条要断言「不触下游」,
 * 而包装保留真实实现,不影响上面那条。
 *
 * ## 两条加载期纪律(与 tests/models/media-asset-query.test.ts 同款)
 *
 * 1. `asset-url.ts` 的 BASE 是**模块加载期**常量 —— 必须先 `vi.stubEnv` 再
 *    top-level `await import()`;写成静态 import 的话模块在 stubEnv 之前就求过
 *    值了。本端点今天不拼 URL,但它 import 链上挂着 media-asset,别赌。
 * 2. `db()` 是模块级单例、表对象来自 `@/config/db/schema`,两者都得按 postgres
 *    构建的 alias 语义 mock;`db: () => testDb` 必须惰性读取,否则第二条用例还
 *    在打第一条的库。
 */
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { seedLibraryMirror } from '../fixtures/library-mirror';

import * as schema from '@/config/db/schema.postgres';
import {
  ASSET_BATCH_MAX_IDS,
  AssetBatchResult,
} from '@/shared/contracts/asset-mutations';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { getSignUser } from '@/shared/models/user';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/models/user', () => ({
  getSignUser: vi.fn(async () => undefined),
  // 默认 null = route 回落 Personal(ownerId === user.id),行为与工作区之前完全相同。
  getActiveOwner: vi.fn(async () => null),
}));

/*
 * 真实实现外面包一层 vi.fn:既保留行为(上面那段头注),又能对每条 4xx 断言
 * 「一次都没进模型层」—— 校验失败却已经打了一次库,是这类 handler 最常见的
 * 退化方式,而它不报任何错。
 */
vi.mock('@/shared/models/asset-user-state', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/shared/models/asset-user-state')>();
  return {
    ...actual,
    setAssetsFavorite: vi.fn(actual.setAssetsFavorite),
    setAssetsHidden: vi.fn(actual.setAssetsHidden),
  };
});
vi.mock('@/shared/models/asset-taxonomy', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/shared/models/asset-taxonomy')>();
  return {
    ...actual,
    setAssetsLabel: vi.fn(actual.setAssetsLabel),
    setAssetsFolder: vi.fn(actual.setAssetsFolder),
  };
});

// 必须在 import 被测模块之前:见文件头注纪律 1。
vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');

const { POST } = await import('@/app/api/assets/batch/route');
const { setAssetsFavorite, setAssetsHidden } = await import(
  '@/shared/models/asset-user-state'
);
const { setAssetsFolder, setAssetsLabel } = await import(
  '@/shared/models/asset-taxonomy'
);
const { LIBRARY_OWNER_ID } = await import('@/shared/models/media-asset');

type SignUser = NonNullable<Awaited<ReturnType<typeof getSignUser>>>;
const mockGetSignUser = vi.mocked(getSignUser);

/** 四个 action 的下游入口 —— 「不触下游」断言的全量面。 */
const DOWNSTREAM = [
  vi.mocked(setAssetsFavorite),
  vi.mocked(setAssetsHidden),
  vi.mocked(setAssetsLabel),
  vi.mocked(setAssetsFolder),
];

function expectNoDownstream(): void {
  for (const spy of DOWNSTREAM) expect(spy).not.toHaveBeenCalled();
}

let userId: string;
let otherUserId: string;
let seedClock = Date.UTC(2026, 8, 1, 0, 0, 0);

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  await seedLibraryMirror(testDb);
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  mockGetSignUser.mockResolvedValue({ id: userId } as unknown as SignUser);
});

async function seedAsset(id: string, ownerId = userId): Promise<string> {
  const createdAt = new Date((seedClock += 60_000));
  await testDb.insert(schema.mediaAsset).values({
    id,
    ownerType: 'user',
    ownerId,
    r2Key: `gen/${id}/o0.png`,
    contentType: 'image/png',
    state: 'STORED',
    createdAt,
    updatedAt: createdAt,
  });
  return id;
}

/** 建 n 条自己的资产,id 形如 fx00 … fx16。 */
async function seedMany(n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) {
    ids.push(await seedAsset(`fx${String(i).padStart(2, '0')}`));
  }
  return ids;
}

async function seedLabel(id: string, owner = userId): Promise<string> {
  await testDb
    .insert(schema.assetLabel)
    .values({ id, userId: owner, name: id, nameKey: id });
  return id;
}

async function seedFolder(id: string, owner = userId): Promise<string> {
  await testDb
    .insert(schema.assetFolder)
    .values({ id, userId: owner, name: id, nameKey: id });
  return id;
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

function batchRequest(body: unknown): Request {
  return new Request('http://bff.test/api/assets/batch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** 原样发一段文本(或干脆不发)—— 坏 JSON / 空 body 用。 */
function rawBatchRequest(body?: string): Request {
  return new Request('http://bff.test/api/assets/batch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body }),
  });
}

async function expectErrorEnvelope(
  res: Response,
  httpStatus: number,
  code: string
) {
  expect(res.status).toBe(httpStatus);
  const envelope = ErrorEnvelope.parse(await res.json());
  expect(envelope.error.code).toBe(code);
  return envelope;
}

async function okResult(res: Response): Promise<AssetBatchResult> {
  expect(res.status).toBe(200);
  return itemEnvelope(AssetBatchResult).parse(await res.json()).data;
}

describe('鉴权与契约校验', () => {
  it('未登录 → 401 unauthenticated,不触下游', async () => {
    mockGetSignUser.mockResolvedValue(undefined);
    const asset = await seedAsset('fx-auth');

    const res = await POST(
      batchRequest({ action: 'favorite', assetIds: [asset], value: true })
    );

    await expectErrorEnvelope(res, 401, 'unauthenticated');
    expectNoDownstream();
  });

  it.each([
    ['未知 action', { action: 'archive', assetIds: ['fx0'], value: true }],
    ['缺 action', { assetIds: ['fx0'], value: true }],
    ['favorite 缺 value', { action: 'favorite', assetIds: ['fx0'] }],
    // 读面的布尔是 URL 里的 'true'/'false' 字符串,写面收真布尔;
    // 两边共用一份 schema 的话 `{value:true}` 会直接校验失败。
    ['value 是字符串', { action: 'hide', assetIds: ['fx0'], value: 'true' }],
    ['assetIds 空数组', { action: 'favorite', assetIds: [], value: true }],
    ['assetIds 含空串', { action: 'favorite', assetIds: [''], value: true }],
    ['assetIds 不是数组', { action: 'favorite', assetIds: 'fx0', value: true }],
    ['label 缺 labelId', { action: 'label', assetIds: ['fx0'], value: true }],
    // `.nullable()` 不是 `.optional()`:漏写 folderId 是 400,不会被静默
    // 当成「移出文件夹」——后者会把一批资产悄悄踢出用户的文件夹。
    ['folder 缺 folderId', { action: 'folder', assetIds: ['fx0'] }],
  ])('坏 body(%s)→ 400 validation,不触下游', async (_label, body) => {
    const res = await POST(batchRequest(body));
    await expectErrorEnvelope(res, 400, 'validation');
    expectNoDownstream();
  });

  /*
   * `request.json()` 对坏 JSON / 空 body 会抛。不接住它就冒到外层 catch 变成
   * 500 —— 一个纯粹的客户端拼错不该长成服务器故障。
   */
  it.each([
    ['坏 JSON', '{"action":"favorite",'],
    ['空 body', undefined],
    ['JSON 不是对象', '"favorite"'],
  ])('%s → 400 validation 而不是 500,不触下游', async (_label, raw) => {
    const res = await POST(rawBatchRequest(raw));
    await expectErrorEnvelope(res, 400, 'validation');
    expectNoDownstream();
  });

  /** 验收 4:服务端硬上限 200,超一条就是 400。 */
  it(`${ASSET_BATCH_MAX_IDS + 1} 条 id → 400 validation,不触下游`, async () => {
    const ids = Array.from(
      { length: ASSET_BATCH_MAX_IDS + 1 },
      (_unused, index) => `fx${index}`
    );

    const res = await POST(
      batchRequest({ action: 'favorite', assetIds: ids, value: true })
    );

    await expectErrorEnvelope(res, 400, 'validation');
    expectNoDownstream();
  });

  // 边界哨兵:上面那条红了要改的是 route/契约,不是把上限调低。
  it(`${ASSET_BATCH_MAX_IDS} 条 id 正好放行`, async () => {
    const mine = await seedAsset('fx-edge');
    const ids = [
      mine,
      ...Array.from(
        { length: ASSET_BATCH_MAX_IDS - 1 },
        (_unused, index) => `fx-ghost-${index}`
      ),
    ];

    const result = await okResult(
      await POST(
        batchRequest({ action: 'favorite', assetIds: ids, value: true })
      )
    );

    expect(result.applied).toEqual([mine]);
    expect(result.skipped).toHaveLength(ASSET_BATCH_MAX_IDS - 1);
  });
});

describe('幂等(验收 1)', () => {
  it('同一条 favorite value:true 连发两次都 200 且 id 在 applied 里', async () => {
    const asset = await seedAsset('fx-fav');
    const body = { action: 'favorite', assetIds: [asset], value: true };

    const first = await POST(batchRequest(body));
    const second = await POST(batchRequest(body));

    // 第二次一行都没改(ON CONFLICT DO NOTHING)。照 rowCount 判鉴权的写法会
    // 在这里回 404,前端把乐观补丁一回滚,星星当着用户的面跳回去。
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await okResult(first)).applied).toEqual([asset]);
    expect((await okResult(second)).applied).toEqual([asset]);
  });

  it('取消收藏重放两次同样 200(DELETE 的 rowCount 也不承担语义)', async () => {
    const asset = await seedAsset('fx-fav');
    const body = { action: 'favorite', assetIds: [asset], value: false };

    expect((await okResult(await POST(batchRequest(body)))).applied).toEqual([
      asset,
    ]);
    expect((await okResult(await POST(batchRequest(body)))).applied).toEqual([
      asset,
    ]);
  });

  /*
   * 隐藏这条比收藏难:第一次成功之后资产对该用户就不可见了,按默认可见性判定
   * 的话重放必然 404 —— 而重试恰恰是最常见的重放来源,前端一回滚,明明已经
   * 删掉的卡片又冒回来。
   */
  it('hide value:true 连发两次都 200,不因「自己已看不见」退化成 404', async () => {
    const asset = await seedAsset('fx-hide');
    const body = { action: 'hide', assetIds: [asset], value: true };

    expect((await POST(batchRequest(body))).status).toBe(200);
    const second = await POST(batchRequest(body));

    expect(second.status).toBe(200);
    expect((await okResult(second)).applied).toEqual([asset]);
  });

  it('撤销删除(hide value:false)看得见已隐藏的行,回 200', async () => {
    const asset = await seedAsset('fx-hide');
    await POST(
      batchRequest({ action: 'hide', assetIds: [asset], value: true })
    );

    const restored = await POST(
      batchRequest({ action: 'hide', assetIds: [asset], value: false })
    );

    expect((await okResult(restored)).applied).toEqual([asset]);
    const rows = await testDb
      .select()
      .from(schema.mediaAssetHidden)
      .where(eq(schema.mediaAssetHidden.userId, userId));
    expect(rows).toEqual([]);
  });
});

describe('部分失败与零命中(验收 2)', () => {
  it('18 个 id 里 1 个不可见 → 200 + applied 17 + skipped 1', async () => {
    const mine = await seedMany(17);
    const stranger = await seedAsset('fx-stranger', otherUserId);

    const result = await okResult(
      await POST(
        batchRequest({
          action: 'favorite',
          assetIds: [...mine, stranger],
          value: true,
        })
      )
    );

    expect(result.action).toBe('favorite');
    expect(result.applied).toEqual(mine);
    expect(result.skipped).toEqual([{ id: stranger, reason: 'not_found' }]);
  });

  it('全不可见 → 404 not_found', async () => {
    const stranger = await seedAsset('fx-stranger', otherUserId);

    const res = await POST(
      batchRequest({
        action: 'favorite',
        assetIds: [stranger, 'fx-ghost-a', 'fx-ghost-b'],
        value: true,
      })
    );

    await expectErrorEnvelope(res, 404, 'not_found');
  });

  it('applied 去重且保持入参顺序,skipped 覆盖剩下的全部', async () => {
    const [a, b] = await seedMany(2);

    const result = await okResult(
      await POST(
        batchRequest({
          action: 'favorite',
          assetIds: [b, a, b, 'fx-ghost'],
          value: true,
        })
      )
    );

    expect(result.applied).toEqual([b, a]);
    expect(result.skipped).toEqual([{ id: 'fx-ghost', reason: 'not_found' }]);
  });
});

/*
 * 验收 3。三种 404 —— ①一个 id 都不可见、②labelId 不是你的、③folderId 不是
 * 「都是 404 就算过」。
 */
describe('越权 404 与不存在 404 逐字节同形(验收 3)', () => {
  it('六种 404 的状态码、content-type 与 body 原文完全一致', async () => {
    const mine = await seedAsset('fx-mine');
    const strangerAsset = await seedAsset('fx-stranger', otherUserId);
    const strangerLabel = await seedLabel('lbl_theirs', otherUserId);
    const strangerFolder = await seedFolder('fld_theirs', otherUserId);

    const cases: [string, unknown][] = [
      // ① 资产:越权 vs 压根不存在
      [
        '资产越权',
        { action: 'favorite', assetIds: [strangerAsset], value: true },
      ],
      [
        '资产不存在',
        { action: 'favorite', assetIds: ['fx-ghost'], value: true },
      ],
      // ② 标签:越权 vs 压根不存在(资产是自己的,唯一差别就是 labelId)
      [
        '标签越权',
        {
          action: 'label',
          assetIds: [mine],
          labelId: strangerLabel,
          value: true,
        },
      ],
      [
        '标签不存在',
        {
          action: 'label',
          assetIds: [mine],
          labelId: 'lbl_ghost',
          value: true,
        },
      ],
      // ③ 文件夹:同上
      [
        '文件夹越权',
        { action: 'folder', assetIds: [mine], folderId: strangerFolder },
      ],
      [
        '文件夹不存在',
        { action: 'folder', assetIds: [mine], folderId: 'fld_ghost' },
      ],
    ];

    const shapes: {
      label: string;
      status: number;
      type: string;
      body: string;
    }[] = [];
    for (const [label, body] of cases) {
      const res = await POST(batchRequest(body));
      shapes.push({
        label,
        status: res.status,
        type: res.headers.get('content-type') ?? '',
        body: await res.text(),
      });
    }

    expect(shapes[0].status).toBe(404);
    expect(shapes[0].body).toContain('"not_found"');
    for (const shape of shapes) {
      expect({
        status: shape.status,
        type: shape.type,
        body: shape.body,
      }).toEqual({
        status: shapes[0].status,
        type: shapes[0].type,
        body: shapes[0].body,
      });
      // body 里不许出现被探的那个 id —— 回显本身就是一次存在性泄露。
      expect(shape.body).not.toContain('lbl_');
      expect(shape.body).not.toContain('fld_');
      expect(shape.body).not.toContain('fx-');
    }
  });

  it('越权的 label/folder 一行都没写进去', async () => {
    const mine = await seedAsset('fx-mine');
    const strangerLabel = await seedLabel('lbl_theirs', otherUserId);

    await POST(
      batchRequest({
        action: 'label',
        assetIds: [mine],
        labelId: strangerLabel,
        value: true,
      })
    );

    expect(await testDb.select().from(schema.assetLabelLink)).toEqual([]);
  });
});

describe('四个动作落到各自的侧表', () => {
  it('label value:true / false 写的是自己的 asset_label_link', async () => {
    const asset = await seedAsset('fx-mine');
    const label = await seedLabel('lbl_mine');

    const tagged = await POST(
      batchRequest({
        action: 'label',
        assetIds: [asset],
        labelId: label,
        value: true,
      })
    );
    expect(tagged.headers.get('cache-control')).toBe('no-store');
    expect((await okResult(tagged)).action).toBe('label');

    const links = (await testDb
      .select({ assetId: schema.assetLabelLink.assetId })
      .from(schema.assetLabelLink)
      .where(
        and(
          eq(schema.assetLabelLink.userId, userId),
          eq(schema.assetLabelLink.labelId, label)
        )
      )) as { assetId: string }[];
    expect(links).toEqual([{ assetId: asset }]);

    await POST(
      batchRequest({
        action: 'label',
        assetIds: [asset],
        labelId: label,
        value: false,
      })
    );
    expect(await testDb.select().from(schema.assetLabelLink)).toEqual([]);
  });

  it('folder 归档是单属,folderId:null 是移出', async () => {
    const asset = await seedAsset('fx-mine');
    const first = await seedFolder('fld_a');
    const second = await seedFolder('fld_b');

    await POST(
      batchRequest({ action: 'folder', assetIds: [asset], folderId: first })
    );
    await POST(
      batchRequest({ action: 'folder', assetIds: [asset], folderId: second })
    );

    // 单属:主键 (user_id, asset_id) 不含 folder_id,「移动」只能剩一行。
    const filed = (await testDb
      .select({ folderId: schema.assetFolderItem.folderId })
      .from(schema.assetFolderItem)
      .where(eq(schema.assetFolderItem.userId, userId))) as {
      folderId: string;
    }[];
    expect(filed).toEqual([{ folderId: second }]);

    const removed = await POST(
      batchRequest({ action: 'folder', assetIds: [asset], folderId: null })
    );
    expect((await okResult(removed)).applied).toEqual([asset]);
    expect(await testDb.select().from(schema.assetFolderItem)).toEqual([]);
  });

  /*
   * (user_id, asset_id) 侧表 —— 于是「镜像资产能不能被删/打标」这个问题结构性
   * 不存在,route 里一个 `if (ownerId === LIBRARY_OWNER_ID)` 都不该有。
   */
  it('镜像批资产照样能收藏,且 media_asset 一行不动', async () => {
    const mirrorId = await anyMirrorAssetId();
    const before = await testDb
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.id, mirrorId));

    const result = await okResult(
      await POST(
        batchRequest({
          action: 'favorite',
          assetIds: [mirrorId],
          value: true,
        })
      )
    );

    expect(result.applied).toEqual([mirrorId]);
    expect(
      await testDb
        .select()
        .from(schema.mediaAsset)
        .where(eq(schema.mediaAsset.id, mirrorId))
    ).toEqual(before);
  });
});

describe('故障与限流', () => {
  it('模型抛错 → 500 internal,不伪装成 404 或空 applied', async () => {
    const asset = await seedAsset('fx-mine');
    vi.mocked(setAssetsFavorite).mockRejectedValueOnce(
      new Error('connection refused')
    );

    const res = await POST(
      batchRequest({ action: 'favorite', assetIds: [asset], value: true })
    );
    const body = await res.clone().text();

    await expectErrorEnvelope(res, 500, 'internal');
    expect(body).not.toContain('applied');
  });

  /*
   * api-M5:batch 默认不限流(`ASSETS_BATCH_MIN_INTERVAL_MS` 默认 0)。
   * rate-limit 的 key 含 pathname 但不含 body —— 一开窗,收藏一张图就会把接
   * 下来一秒里的删除也挡掉。这条钉的就是「默认那个 0 别被人顺手改成 1000」。
   */
  it('连发五条不 429(四个动作共用一个窗,所以默认不开)', async () => {
    const asset = await seedAsset('fx-mine');

    for (let i = 0; i < 5; i += 1) {
      const res = await POST(
        batchRequest({ action: 'favorite', assetIds: [asset], value: true })
      );
      expect(res.status).toBe(200);
    }
  });
});
