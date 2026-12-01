/**
 * 轨A BFF 标签 / 文件夹路由测试(方案 §6 T6 验收 5–6)。
 *
 * node 环境直接 import handler(route handler 是 `(Request)=>Response` 纯函数,
 * 按 Next 15 的形状传 `{ params: Promise.resolve({ id }) }`。
 *
 * ## 一、两族跑同一张 `describe.each`
 *
 * 头注一:抽公共 handler 就是授权步骤将来会消失的地方)。重复的代价由这张表
 * 兜:两族共用同一批用例,folders 一旦与 labels 分叉就当场红。文案那一维也钉
 * 住了 —— 每条业务错误都断言 message 里出现自己那个名词,免得 folders 复制
 * 过去忘了改 `label name already exists`(状态码全对,用户看到的却是另一族)。
 *
 * ## 二、为什么真打 PGlite 而不是 mock 模型层
 *
 * 验收 5–6 要证的全是**库里的事实**:重名判定走的是 TS 算好的 `name_key`
 * (不是 SQL 的 `lower()`)、200 上限拦在应用层、删定义行靠复合外键的
 * `ON DELETE CASCADE` 带走关联行而资产一行不动。把模型 mock 掉之后这些断言
 *
 * 模型函数仍然被 `vi.fn(actual)` 包了一层(保留真实行为):每条 4xx 要补一条
 * 「不触下游」断言 —— 校验失败却已经打了一次库是这类 handler 最常见的退化,
 * 而它不报任何错。
 *
 * ## 三、两条加载期纪律(与 tests/models/media-asset-query.test.ts 同款)
 *
 * 1. `asset-url.ts` 的 BASE 是**模块加载期**常量,而验收 5 要调
 *    `listLibraryAssets`(它开头就 `assertMediaBaseConfigured()`)—— 必须先
 *    `vi.stubEnv` 再 top-level `await import()`;写成静态 import 的话模块在
 *    stubEnv 之前就求过值了,用例必抛。
 * 2. `db()` 是模块级单例、表对象来自 `@/config/db/schema`,两者都得按 postgres
 *    构建的 alias 语义 mock;`db: () => testDb` 必须惰性读取,否则第二条用例还
 *    在打第一条的库。
 */
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import {
  ASSET_TAXON_MAX_PER_USER,
  ASSET_TAXON_NAME_MAX,
  Taxon,
  TaxonDeleted,
  TaxonWithCount,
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

/* 真实实现外面包一层 vi.fn:既保留行为,又能对每条 4xx 断言「一次都没进模型层」。 */
vi.mock('@/shared/models/asset-taxonomy', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/shared/models/asset-taxonomy')>();
  return {
    ...actual,
    listAssetTaxa: vi.fn(actual.listAssetTaxa),
    createAssetTaxon: vi.fn(actual.createAssetTaxon),
    renameAssetTaxon: vi.fn(actual.renameAssetTaxon),
    deleteAssetTaxon: vi.fn(actual.deleteAssetTaxon),
  };
});

// 必须在 import 被测模块之前:见文件头注纪律 1。
vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');

const labelsRoute = await import('@/app/api/assets/labels/route');
const labelRoute = await import('@/app/api/assets/labels/[id]/route');
const foldersRoute = await import('@/app/api/assets/folders/route');
const folderRoute = await import('@/app/api/assets/folders/[id]/route');
const taxonomy = await import('@/shared/models/asset-taxonomy');
const { LIBRARY_OWNER_ID, listLibraryAssets } = await import(
  '@/shared/models/media-asset'
);

type SignUser = NonNullable<Awaited<ReturnType<typeof getSignUser>>>;
const mockGetSignUser = vi.mocked(getSignUser);

/** 四个 handler 的下游入口 —— 「不触下游」断言的全量面。 */
const DOWNSTREAM = [
  vi.mocked(taxonomy.listAssetTaxa),
  vi.mocked(taxonomy.createAssetTaxon),
  vi.mocked(taxonomy.renameAssetTaxon),
  vi.mocked(taxonomy.deleteAssetTaxon),
];

function expectNoDownstream(): void {
  for (const spy of DOWNSTREAM) expect(spy).not.toHaveBeenCalled();
}

type TaxonKind = 'label' | 'folder';
type IdHandler = (
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) => Promise<Response>;

interface Family {
  noun: TaxonKind;
  path: string;
  list: () => Promise<Response>;
  create: (request: Request) => Promise<Response>;
  rename: IdHandler;
  remove: IdHandler;
}

const FAMILIES: Family[] = [
  {
    noun: 'label',
    path: '/api/assets/labels',
    list: labelsRoute.GET,
    create: labelsRoute.POST,
    rename: labelRoute.PATCH,
    remove: labelRoute.DELETE,
  },
  {
    noun: 'folder',
    path: '/api/assets/folders',
    list: foldersRoute.GET,
    create: foldersRoute.POST,
    rename: folderRoute.PATCH,
    remove: folderRoute.DELETE,
  },
];

/**
 * `taxonTable()` 同款,drizzle 的表类型带表名字面量,不收成一个类型的话每条
 * 断言都得为两族各写一遍。
 */
function taxonTable(kind: TaxonKind): typeof schema.assetLabel {
  return (
    kind === 'label' ? schema.assetLabel : schema.assetFolder
  ) as typeof schema.assetLabel;
}

const otherKind = (kind: TaxonKind): TaxonKind =>
  kind === 'label' ? 'folder' : 'label';

/**
 * 清掉限流窗。
 *
 * `rate-limit.ts` 的进程内 Map 挂在 `globalThis` 上,key 含
 * (method, pathname, ip, cookie, userId);create 的窗是 1s、改名/删除 500ms。
 * 于是「同一条用例里连发两条 create」会撞窗回 429,而我们要验的是 409。清窗
 * 等价于「过了一秒」——`tests/lib/rate-limit.test.ts:49` 同款写法。限流本身
 * 由下面那条**不清窗**的用例单独钉住。
 */
function reopenRateLimitWindows(): void {
  globalThis.__minIntervalRateLimitStore = undefined;
}

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(`http://bff.test${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** 原样发一段文本(或干脆不发)—— 坏 JSON / 空 body 用。 */
function rawRequest(url: string, method: string, body?: string): Request {
  return new Request(`http://bff.test${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body }),
  });
}

const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

function postTaxon(family: Family, body: unknown): Promise<Response> {
  reopenRateLimitWindows();
  return family.create(jsonRequest(family.path, 'POST', body));
}

function patchTaxon(
  family: Family,
  id: string,
  body: unknown
): Promise<Response> {
  reopenRateLimitWindows();
  return family.rename(
    jsonRequest(`${family.path}/${id}`, 'PATCH', body),
    idCtx(id)
  );
}

function deleteTaxon(family: Family, id: string): Promise<Response> {
  reopenRateLimitWindows();
  return family.remove(rawRequest(`${family.path}/${id}`, 'DELETE'), idCtx(id));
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

async function okTaxon(res: Response): Promise<Taxon> {
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  return itemEnvelope(Taxon).parse(await res.json()).data;
}

let userId: string;
let otherUserId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  mockGetSignUser.mockResolvedValue({ id: userId } as unknown as SignUser);
  reopenRateLimitWindows();
});

interface SeedTaxon {
  id: string;
  name: string;
  owner?: string;
  /** epoch ms;不给就吃列默认(同一批插入会是同一毫秒)。 */
  createdAt?: number;
}

async function seedTaxa(kind: TaxonKind, rows: SeedTaxon[]): Promise<void> {
  await testDb.insert(taxonTable(kind)).values(
    rows.map((row) => ({
      id: row.id,
      userId: row.owner ?? userId,
      name: row.name,
      nameKey: row.name.trim().toLowerCase(),
      ...(row.createdAt === undefined
        ? {}
        : { createdAt: new Date(row.createdAt) }),
    }))
  );
}

async function taxonRows(kind: TaxonKind, owner = userId) {
  const table = taxonTable(kind);
  return (await testDb
    .select({ id: table.id, name: table.name, nameKey: table.nameKey })
    .from(table)
    .where(eq(table.userId, owner))
    .orderBy(asc(table.id))) as { id: string; name: string; nameKey: string }[];
}

describe.each(FAMILIES)('$noun 的四个 handler', (family) => {
  const kind = family.noun;
  const other = otherKind(kind);

  describe('鉴权', () => {
    it('未登录 → 四个 handler 全 401 unauthenticated,不触下游', async () => {
      mockGetSignUser.mockResolvedValue(undefined);

      await expectErrorEnvelope(await family.list(), 401, 'unauthenticated');
      await expectErrorEnvelope(
        await postTaxon(family, { name: 'Studio' }),
        401,
        'unauthenticated'
      );
      await expectErrorEnvelope(
        await patchTaxon(family, 'tx1', { name: 'Studio' }),
        401,
        'unauthenticated'
      );
      await expectErrorEnvelope(
        await deleteTaxon(family, 'tx1'),
        401,
        'unauthenticated'
      );
      expectNoDownstream();
    });
  });

  describe('GET 列表', () => {
    /*
     * 序是 (created_at, id) 升序:**建了就不再挪位**。按名字排会让一次重命名
     * 把条目甩到列表另一头,而这两个列表是给人建肌肉记忆用的。
     */
    it('只出自己的,按 (created_at, id) 升序,同毫秒用 id 兜底', async () => {
      const base = Date.UTC(2026, 7, 10, 0, 0, 0);
      await seedTaxa(kind, [
        { id: 'tx3', name: 'gamma', createdAt: base + 2000 },
        { id: 'tx1', name: 'alpha', createdAt: base },
        { id: 'tx2b', name: 'beta-2', createdAt: base + 1000 },
        { id: 'tx2a', name: 'beta-1', createdAt: base + 1000 },
        { id: 'tx-theirs', name: 'foreign', owner: otherUserId },
      ]);

      const res = await family.list();
      expect(res.status).toBe(200);
      const items = itemEnvelope(Taxon.array()).parse(await res.json()).data;

      expect(items.map((item) => item.id)).toEqual([
        'tx1',
        'tx2a',
        'tx2b',
        'tx3',
      ]);
      // createdAt 是 epoch ms(与 AssetLibraryItem 同口径),不是 ISO 串。
      expect(items[0].createdAt).toBe(base);
    });

    /*
     * 刻意不退化成空数组:空列表与「你还没建过任何标签」长得一模一样,故障会
     * 被伪装成一个合理的空态 —— 用户接下来会在一个其实塞满标签的库上重建一遍。
     */
    it('模型抛错 → 500 internal,不退化成空数组', async () => {
      vi.mocked(taxonomy.listAssetTaxa).mockRejectedValueOnce(
        new Error('connection refused')
      );

      const res = await family.list();
      const body = await res.clone().text();

      await expectErrorEnvelope(res, 500, 'internal');
      expect(body).not.toContain('"data"');
    });
  });

  describe('POST 建', () => {
    it('建成功 → 200 Taxon,name 落库前已 trim,另一族一行不动', async () => {
      const created = await okTaxon(
        await postTaxon(family, { name: ' Studio ' })
      );

      // 两边都修剪,`" Studio "` 与 `"Studio"` 落库后才是同一个字节串 ——
      // 否则列表里会并排出现两个看起来一模一样的条目。
      expect(created.name).toBe('Studio');
      expect(await taxonRows(kind)).toEqual([
        { id: created.id, name: 'Studio', nameKey: 'studio' },
      ]);
      // kind 串族的话这一行会冒出来:标签建到了文件夹表里,两个列表都错。
      expect(await taxonRows(other)).toEqual([]);
    });

    /** 验收 6:重名 409;**仅大小写不同也算重名**(判重只认 name_key)。 */
    it.each([
      ['逐字重名', 'Studio'],
      ['仅大小写不同', 'STUDIO'],
      ['仅首尾空白不同', '  studio  '],
    ])('%s → 409 conflict,库里仍只有一行', async (_label, second) => {
      await postTaxon(family, { name: 'Studio' });

      const res = await postTaxon(family, { name: second });
      const envelope = await expectErrorEnvelope(res, 409, 'conflict');

      // 文案带自己那个名词:两族复制粘贴忘改 kind 时状态码全对,只有这里红。
      expect(envelope.error.message).toContain(family.noun);
      /*
       * 判别子码必须在 details 里。重名与超上限同为 409,前端要据此给出
       * 完全相反的两句话(「换个名字」vs「先删几个」)。
       * 早先前端只能拿正则去匹配上面那句英文 message —— 那等于把给人看的
       * 文案变成了协议,改一个词就把调用方悄悄弄坏。这条断言守的就是别退回去。
       */
      expect(envelope.error.details).toEqual({ reason: 'duplicate_name' });
      expect(await taxonRows(kind)).toHaveLength(1);
    });

    it('别人占了这个名字不算重名(判重带 user_id)', async () => {
      await seedTaxa(kind, [
        { id: 'tx-theirs', name: 'Studio', owner: otherUserId },
      ]);

      const created = await okTaxon(
        await postTaxon(family, { name: 'Studio' })
      );
      expect(created.name).toBe('Studio');
    });

    /** 验收 6:101 字 → 400。zod 恒比库里的 CHECK 更严,所以拿到的是 400 不是 500。 */
    it(`名字 ${ASSET_TAXON_NAME_MAX + 1} 字 → 400 validation,不触下游`, async () => {
      const res = await postTaxon(family, {
        name: 'x'.repeat(ASSET_TAXON_NAME_MAX + 1),
      });

      await expectErrorEnvelope(res, 400, 'validation');
      expectNoDownstream();
    });

    // 边界哨兵:上面那条红了要改的是契约,不是把上限调低。
    it(`名字正好 ${ASSET_TAXON_NAME_MAX} 字放行`, async () => {
      const name = 'x'.repeat(ASSET_TAXON_NAME_MAX);
      expect((await okTaxon(await postTaxon(family, { name }))).name).toBe(
        name
      );
    });

    it.each([
      ['缺 name', {}],
      ['name 不是字符串', { name: 123 }],
      ['name 是 null', { name: null }],
      // trim 在 min(1) 之前,所以纯空白是 400 而不是一条无名条目。
      ['name 纯空白', { name: '   ' }],
      ['body 不是对象', 'Studio'],
    ])('坏 body(%s)→ 400 validation,不触下游', async (_label, body) => {
      await expectErrorEnvelope(
        await postTaxon(family, body),
        400,
        'validation'
      );
      expectNoDownstream();
    });

    it.each([
      ['坏 JSON', '{"name":'],
      ['空 body', undefined],
    ])('%s → 400 validation 而不是 500,不触下游', async (_label, raw) => {
      reopenRateLimitWindows();
      const res = await family.create(rawRequest(family.path, 'POST', raw));

      await expectErrorEnvelope(res, 400, 'validation');
      expectNoDownstream();
    });

    /** 验收 6:每用户 200 个,第 201 个 409。上限拦在应用层(库里没有触发器)。 */
    it(`已有 ${ASSET_TAXON_MAX_PER_USER} 个时第 ${ASSET_TAXON_MAX_PER_USER + 1} 个 → 409 conflict`, async () => {
      await seedTaxa(
        kind,
        Array.from({ length: ASSET_TAXON_MAX_PER_USER }, (_unused, index) => ({
          id: `bulk-${index}`,
          name: `bulk-${index}`,
        }))
      );

      const res = await postTaxon(family, { name: 'one too many' });
      const envelope = await expectErrorEnvelope(res, 409, 'conflict');

      expect(envelope.error.message).toContain(family.noun);
      // 与重名同为 409,靠子码区分 —— 前端据此说「先删几个」而不是「换个名字」。
      expect(envelope.error.details).toEqual({ reason: 'limit_reached' });
      expect(await taxonRows(kind)).toHaveLength(ASSET_TAXON_MAX_PER_USER);
    });

    // 哨兵:上限是 200 而不是 199,而且计数只数自己的(别人的 200 个不占我的额)。
    it(`已有 ${ASSET_TAXON_MAX_PER_USER - 1} 个时下一个仍放行`, async () => {
      await seedTaxa(kind, [
        ...Array.from(
          { length: ASSET_TAXON_MAX_PER_USER - 1 },
          (_unused, index) => ({ id: `bulk-${index}`, name: `bulk-${index}` })
        ),
        { id: 'theirs-0', name: 'theirs-0', owner: otherUserId },
      ]);

      expect((await postTaxon(family, { name: 'the last one' })).status).toBe(
        200
      );
    });

    /*
     * create **真的会建行**,一个循环就能给自己灌满 200 个 —— 所以这条端点与
     * batch 相反,限流开着(1s)。这条用例是全文件唯一不清窗的一条。
     */
    it('连发两条 create → 第二条 429 rate_limited 且可重试', async () => {
      reopenRateLimitWindows();
      const first = await family.create(
        jsonRequest(family.path, 'POST', { name: 'first' })
      );
      const second = await family.create(
        jsonRequest(family.path, 'POST', { name: 'second' })
      );

      expect(first.status).toBe(200);
      const envelope = await expectErrorEnvelope(second, 429, 'rate_limited');
      expect(envelope.error.retryable).toBe(true);
      // 第二条一行都没建成:限流在模型层之前。
      expect(await taxonRows(kind)).toHaveLength(1);
    });

    it('模型抛错 → 500 internal', async () => {
      vi.mocked(taxonomy.createAssetTaxon).mockRejectedValueOnce(
        new Error('connection refused')
      );

      await expectErrorEnvelope(
        await postTaxon(family, { name: 'Studio' }),
        500,
        'internal'
      );
    });
  });

  describe('PATCH 改名', () => {
    it('改名只动 name/name_key,createdAt 一动不动(列表不重排)', async () => {
      const created = await okTaxon(
        await postTaxon(family, { name: 'Studio' })
      );

      const renamed = await okTaxon(
        await patchTaxon(family, created.id, { name: '  Draft  ' })
      );

      expect(renamed).toEqual({
        id: created.id,
        name: 'Draft',
        createdAt: created.createdAt,
      });
      expect(await taxonRows(kind)).toEqual([
        { id: created.id, name: 'Draft', nameKey: 'draft' },
      ]);
    });

    /*
     * `Studio → studio` 的 name_key 没变,模型层据此跳过判重 —— 否则用户会被
     * 告知「名字已存在」,而那个名字正是他要改的这一个。
     */
    it('纯大小写改名不算重名', async () => {
      const created = await okTaxon(
        await postTaxon(family, { name: 'Studio' })
      );

      const renamed = await okTaxon(
        await patchTaxon(family, created.id, { name: 'studio' })
      );

      expect(renamed.name).toBe('studio');
      expect(await taxonRows(kind)).toEqual([
        { id: created.id, name: 'studio', nameKey: 'studio' },
      ]);
    });

    it.each([
      ['逐字重名', 'Studio'],
      ['仅大小写不同', 'sTUDIO'],
    ])('改成别人已占的名字(%s)→ 409,原名不变', async (_label, target) => {
      await seedTaxa(kind, [
        { id: 'tx-taken', name: 'Studio' },
        { id: 'tx-mine', name: 'Draft' },
      ]);

      const envelope = await expectErrorEnvelope(
        await patchTaxon(family, 'tx-mine', { name: target }),
        409,
        'conflict'
      );

      expect(envelope.error.message).toContain(family.noun);
      expect(await taxonRows(kind)).toEqual([
        { id: 'tx-mine', name: 'Draft', nameKey: 'draft' },
        { id: 'tx-taken', name: 'Studio', nameKey: 'studio' },
      ]);
    });

    it(`改名到 ${ASSET_TAXON_NAME_MAX + 1} 字 → 400 validation,不触下游`, async () => {
      await seedTaxa(kind, [{ id: 'tx-mine', name: 'Draft' }]);

      const res = await patchTaxon(family, 'tx-mine', {
        name: 'x'.repeat(ASSET_TAXON_NAME_MAX + 1),
      });

      await expectErrorEnvelope(res, 400, 'validation');
      expectNoDownstream();
    });
  });

  describe('DELETE', () => {
    it('删自己的 → 200 只回 id,库里那行没了', async () => {
      await seedTaxa(kind, [
        { id: 'tx-mine', name: 'Draft' },
        { id: 'tx-keep', name: 'Studio' },
      ]);

      const res = await deleteTaxon(family, 'tx-mine');
      expect(res.status).toBe(200);
      expect(itemEnvelope(TaxonDeleted).parse(await res.json()).data).toEqual({
        id: 'tx-mine',
      });

      expect((await taxonRows(kind)).map((row) => row.id)).toEqual(['tx-keep']);
    });

    it('删别人的 → 那一行原封不动', async () => {
      await seedTaxa(kind, [
        { id: 'tx-theirs', name: 'Studio', owner: otherUserId },
      ]);

      expect((await deleteTaxon(family, 'tx-theirs')).status).toBe(404);
      expect(await taxonRows(kind, otherUserId)).toHaveLength(1);
    });

    it('改别人的名字 → 那一行原封不动', async () => {
      await seedTaxa(kind, [
        { id: 'tx-theirs', name: 'Studio', owner: otherUserId },
      ]);

      expect(
        (await patchTaxon(family, 'tx-theirs', { name: 'hijacked' })).status
      ).toBe(404);
      expect(await taxonRows(kind, otherUserId)).toEqual([
        { id: 'tx-theirs', name: 'Studio', nameKey: 'studio' },
      ]);
    });
  });

  /*
   * 「都是 404 就算过」。
   */
  describe('越权 404 与不存在 404 逐字节同形', () => {
    it('PATCH / DELETE 的四种 404 状态码、content-type 与 body 原文完全一致', async () => {
      await seedTaxa(kind, [
        { id: 'tx-theirs', name: 'Studio', owner: otherUserId },
      ]);

      const responses = [
        ['PATCH 越权', await patchTaxon(family, 'tx-theirs', { name: 'x' })],
        ['PATCH 不存在', await patchTaxon(family, 'tx-ghost', { name: 'x' })],
        ['DELETE 越权', await deleteTaxon(family, 'tx-theirs')],
        ['DELETE 不存在', await deleteTaxon(family, 'tx-ghost')],
      ] as const;

      const shapes = [];
      for (const [label, res] of responses) {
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
        expect(shape.body).not.toContain('tx-');
      }
    });
  });
});

/**
 * 验收 5(PGlite 级)。删定义行**不删资产**:关联行靠复合外键
 * `(folder_id,user_id) → asset_folder(id,user_id)` 的 `ON DELETE CASCADE` 一起
 * 消失,于是里面的资产回落 Unsorted。这条只有真跑一遍 SQL 才算数 —— 级联不是
 * handler 写的,folders/[id]/route.ts 里连一个 drizzle 表对象都没有。
 */
describe('删定义行不删资产(验收 5)', () => {
  let seedClock = Date.UTC(2026, 8, 1, 0, 0, 0);

  /*
   * 迁移 0014 的 19 条镜像资产对**每个**登录用户可见,而且全都是 Unsorted ——
   * 不清掉的话下面「scope=unsorted 恰好是这一条」的断言会被它们污染。
   */
  beforeEach(async () => {
    await testDb
      .delete(schema.mediaAsset)
      .where(eq(schema.mediaAsset.ownerId, LIBRARY_OWNER_ID));
  });

  async function seedAsset(id: string): Promise<string> {
    const createdAt = new Date((seedClock += 60_000));
    await testDb.insert(schema.mediaAsset).values({
      id,
      ownerType: 'user',
      ownerId: userId,
      r2Key: `gen/${id}/o0.png`,
      contentType: 'image/png',
      width: 1024,
      height: 1024,
      state: 'STORED',
      createdAt,
      updatedAt: createdAt,
    });
    return id;
  }

  const [labels, folders] = FAMILIES;

  it('删文件夹后,里面的资产回落 scope=unsorted,media_asset 一行不动', async () => {
    const asset = await seedAsset('fx-filed');
    const folder = await okTaxon(await postTaxon(folders, { name: 'Keep' }));
    await testDb
      .insert(schema.assetFolderItem)
      .values({ userId, assetId: asset, folderId: folder.id });

    // 前置事实:归档之后它不在 Unsorted 里,而在那个文件夹里。
    const beforeUnsorted = await listLibraryAssets({
      userId,
      scope: 'unsorted',
    });
    expect(beforeUnsorted.items).toEqual([]);
    const beforeAsset = await testDb
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.id, asset));

    expect((await deleteTaxon(folders, folder.id)).status).toBe(200);

    const afterUnsorted = await listLibraryAssets({
      userId,
      scope: 'unsorted',
    });
    expect(afterUnsorted.items.map((item) => item.id)).toEqual([asset]);
    expect(await testDb.select().from(schema.assetFolderItem)).toEqual([]);
    expect(
      await testDb
        .select()
        .from(schema.mediaAsset)
        .where(eq(schema.mediaAsset.id, asset))
    ).toEqual(beforeAsset);
  });

  it('删标签后,资产还在,只是少一个标签', async () => {
    const asset = await seedAsset('fx-tagged');
    const label = await okTaxon(await postTaxon(labels, { name: 'Keep' }));
    await testDb
      .insert(schema.assetLabelLink)
      .values({ userId, assetId: asset, labelId: label.id });

    const before = await listLibraryAssets({ userId });
    expect(before.items[0].labelIds).toEqual([label.id]);

    expect((await deleteTaxon(labels, label.id)).status).toBe(200);

    const after = await listLibraryAssets({ userId });
    expect(after.items.map((item) => item.id)).toEqual([asset]);
    expect(after.items[0].labelIds).toEqual([]);
    expect(await testDb.select().from(schema.assetLabelLink)).toEqual([]);
  });

  /*
   * 删掉的是**我的**同名文件夹,别人那个同名文件夹与它里面的归档一行不动 ——
   * 复合外键把关联行的 user_id 钉死在定义行的属主上,级联因此不会串到别人头上。
   */
  it('级联只砍自己的归属行,别人的同名文件夹不受影响', async () => {
    const mine = await seedAsset('fx-mine');
    await seedTaxa('folder', [
      { id: 'fld_theirs', name: 'Keep', owner: otherUserId },
    ]);
    const folder = await okTaxon(await postTaxon(folders, { name: 'Keep' }));
    await testDb.insert(schema.assetFolderItem).values([
      { userId, assetId: mine, folderId: folder.id },
      { userId: otherUserId, assetId: mine, folderId: 'fld_theirs' },
    ]);

    expect((await deleteTaxon(folders, folder.id)).status).toBe(200);

    expect(await testDb.select().from(schema.assetFolderItem)).toEqual([
      expect.objectContaining({
        userId: otherUserId,
        assetId: mine,
        folderId: 'fld_theirs',
      }),
    ]);
  });
});

/**
 * 列表端点的 `count`(PGlite 级):只数**可见且未软隐藏**的资产,不数裸 link
 * 行 —— 软隐藏只写 media_asset_hidden 一行、link 原样留着,裸计数会出现
 * 「卡上写 2 items、点进去只有 1 张」。口径与网格/facets 同一个
 * `visibleAssetWhere`。
 */
describe('列表 count 只数可见资产', () => {
  let seedClock = Date.UTC(2026, 8, 2, 0, 0, 0);

  async function seedAsset(id: string): Promise<string> {
    const createdAt = new Date((seedClock += 60_000));
    await testDb.insert(schema.mediaAsset).values({
      id,
      ownerType: 'user',
      ownerId: userId,
      r2Key: `gen/${id}/o0.png`,
      contentType: 'image/png',
      width: 1024,
      height: 1024,
      state: 'STORED',
      createdAt,
      updatedAt: createdAt,
    });
    return id;
  }

  const [labels, folders] = FAMILIES;

  it('标签:两张挂标、一张软隐藏 → count 1;空标签 → count 0', async () => {
    const kept = await seedAsset('cnt-kept');
    const hidden = await seedAsset('cnt-hidden');
    const label = await okTaxon(await postTaxon(labels, { name: 'Counted' }));
    const empty = await okTaxon(await postTaxon(labels, { name: 'Empty' }));
    await testDb.insert(schema.assetLabelLink).values([
      { userId, assetId: kept, labelId: label.id },
      { userId, assetId: hidden, labelId: label.id },
    ]);
    await testDb
      .insert(schema.mediaAssetHidden)
      .values({ userId, assetId: hidden });

    const res = await labels.list();
    expect(res.status).toBe(200);
    const items = itemEnvelope(TaxonWithCount.array()).parse(await res.json())
      .data;

    expect(items.find((item) => item.id === label.id)?.count).toBe(1);
    expect(items.find((item) => item.id === empty.id)?.count).toBe(0);
  });

  it('文件夹:同口径,软隐藏的不计入', async () => {
    const kept = await seedAsset('cnt-fld-kept');
    const hidden = await seedAsset('cnt-fld-hidden');
    const folder = await okTaxon(await postTaxon(folders, { name: 'Boxed' }));
    await testDb.insert(schema.assetFolderItem).values([
      { userId, assetId: kept, folderId: folder.id },
      { userId, assetId: hidden, folderId: folder.id },
    ]);
    await testDb
      .insert(schema.mediaAssetHidden)
      .values({ userId, assetId: hidden });

    const res = await folders.list();
    const items = itemEnvelope(TaxonWithCount.array()).parse(await res.json())
      .data;
    expect(items.find((item) => item.id === folder.id)?.count).toBe(1);
  });
});

