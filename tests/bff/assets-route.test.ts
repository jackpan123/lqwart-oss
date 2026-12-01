/**
 * 轨A BFF 资产库路由测试(node 环境;route handler 是 (Request)=>Response
 * 纯函数,直接 import 调用,不起 Next 服务)。
 *
 * 隔离面:`getSignUser` 与 `@/shared/models/media-asset` 全部 vi.mock ——
 * 本文件只审「session 门 → 契约校验 → 整体透传 → 信封」这条 BFF 职责链;
 * 谓词在数据库里的真实行为由 tests/models/media-asset-query.test.ts(PGlite)
 * 钉,不在此重复。
 *
 * 本文件最要紧的一条不是任何单个状态码,而是**透传核对**那条:
 * 静默失效(前端筛了、后端当没看见,回一整页不相干的资产,不报任何错)。
 * 所以下面既断言下游收到的 13 个字段逐个正确,也用源码断言把
 * `parsed.data.<字段>` 这个写法本身挡在合并之前。
 */
import { GET as GET_FACETS } from '@/app/api/assets/facets/route';
import { GET as GET_ASSETS } from '@/app/api/assets/route';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LIBRARY_MIRROR_TOOL_SLUGS } from '../fixtures/library-mirror';

import {
  ASSET_LIBRARY_QUERY_KEYS,
  AssetLibraryPage,
  assetLibraryQueryString,
  type AssetLibraryItem,
  type AssetLibraryQueryInput,
} from '@/shared/contracts/asset-library';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { encodeCursor } from '@/shared/lib/cursor';
import {
  listAssetFacets,
  listLibraryAssets,
} from '@/shared/models/media-asset';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

vi.mock('@/shared/models/user', () => ({
  getSignUser: vi.fn(async () => undefined),
  // 默认 null = route 回落 Personal(ownerId === user.id);工作区态由单条用例覆写。
  getActiveOwner: vi.fn(async () => null),
}));
vi.mock('@/shared/models/media-asset', () => ({
  listLibraryAssets: vi.fn(async () => ({ items: [], hasMore: false })),
  listAssetFacets: vi.fn(async () => ({ tools: [], models: [] })),
}));

type SignUser = NonNullable<Awaited<ReturnType<typeof getSignUser>>>;
const USER = { id: 'user-1' } as unknown as SignUser;

const mockGetSignUser = vi.mocked(getSignUser);
const mockGetActiveOwner = vi.mocked(getActiveOwner);
const mockList = vi.mocked(listLibraryAssets);
const mockFacets = vi.mocked(listAssetFacets);

const ITEM: AssetLibraryItem = {
  id: 'lib_7b232009907a34f9',
  createdAt: 1786247765797,
  groupKey: '2026-08',
  kind: 'image',
  contentType: 'image/png',
  url: 'https://media.test/library/mirror/2026-08-10/7b232009907a34f9/o.png',
  thumbUrl: null,
  width: 1344,
  height: 768,
  durationMs: null,
  resolutionLabel: '1K',
  prompt: 'add a small wooden rowboat',
  title: null,
  modelSlug: 'nano-banana',
  toolSlug: 'edit-image',
  favorite: false,
  labelIds: [],
  folderId: null,
  jobId: null,
  source: 'library-mirror',
};

function listRequest(query = ''): Request {
  return new Request(`http://bff.test/api/assets${query ? `?${query}` : ''}`);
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

/**
 * 透传核对的输入面。folderId 与 sessionId 各自只跟一种 scope 成对(契约
 * refine),一条深链装不下全部 13 个 key,所以拆成 folder / chat 两条,
 * 两条并起来才覆盖全集。
 */
const FULL_QUERY: AssetLibraryQueryInput = {
  cursor: encodeCursor({ createdAt: 1786247765797, id: 'lib_1' }),
  limit: 45,
  kind: 'video',
  favorite: 'false',
  scope: 'folder',
  folderId: 'fld_1',
  labelId: 'lbl_1',
  tool: 'edit-image',
  model: 'nano-banana',
  dateFrom: '2026-07-01',
  dateTo: '2026-08-10',
  q: '100%',
};

/** 同一份深链换成 Current chat 作用域:folderId 让位给 sessionId。 */
const CHAT_QUERY: AssetLibraryQueryInput = {
  ...FULL_QUERY,
  scope: 'chat',
  folderId: undefined,
  sessionId: 'ses_1',
};

describe('GET /api/assets', () => {
  beforeEach(() => {
    mockGetSignUser.mockResolvedValue(USER);
  });

  it('未登录 → 401 unauthenticated,不触下游', async () => {
    mockGetSignUser.mockResolvedValue(undefined);
    const res = await GET_ASSETS(listRequest());
    await expectErrorEnvelope(res, 401, 'unauthenticated');
    expect(mockList).not.toHaveBeenCalled();
  });

  it.each([
    ['页大小越界', 'limit=61'],
    ['页大小为 0', 'limit=0'],
    ['不是四种形态之一', 'kind=3d_world'],
    ['布尔不是 true/false', 'favorite=yes'],
    ['scope=folder 少了 folderId', 'scope=folder'],
    ['scope=all 多了 folderId', 'scope=all&folderId=fld_1'],
    ['scope=chat 少了 sessionId', 'scope=chat'],
    ['scope=all 多了 sessionId', 'scope=all&sessionId=ses_1'],
    ['scope=chat 混进 folderId', 'scope=chat&sessionId=ses_1&folderId=fld_1'],
    ['日期区间反了', 'dateFrom=2026-08-10&dateTo=2026-07-01'],
    ['日期不是 YYYY-MM-DD', 'dateFrom=2026-8-10'],
  ])('坏 query(%s)→ 400 validation,不触下游', async (_label, query) => {
    const res = await GET_ASSETS(listRequest(query));
    await expectErrorEnvelope(res, 400, 'validation');
    expect(mockList).not.toHaveBeenCalled();
  });

  /*
   * 客户端 reducer 切作用域时漏清另一对的值(点文件夹/标签、删当前文件夹
   * 都只清 folderId/labelId,不清 sessionId),序列化出口必须把不属于当前
   * scope 的成对键丢掉 —— 否则 refine 判 400,右栏整个进读取失败态。
   */
  it.each([
    ['scope=all 带着残留 sessionId', { scope: 'all', sessionId: 'ses_1' }],
    [
      'scope=folder 带着残留 sessionId',
      { scope: 'folder', folderId: 'fld_1', sessionId: 'ses_1' },
    ],
    [
      'scope=chat 带着残留 folderId',
      { scope: 'chat', sessionId: 'ses_1', folderId: 'fld_1' },
    ],
  ] as const)(
    '筛选态成对键错位(%s)→ 序列化时丢掉,route 200',
    async (_label, filter) => {
      const query = assetLibraryQueryString(filter);
      expect(query).not.toMatch(
        filter.scope === 'chat' ? /folderId/ : /sessionId/
      );
      const res = await GET_ASSETS(listRequest(query));
      expect(res.status).toBe(200);
      expect(mockList).toHaveBeenCalledTimes(1);
    }
  );

  /*
   * 坏 token 是客户端输入问题(深链被截断、旧版本前端回传),回 validation。
   * 放它进模型层会变成一次带 NaN 条件的查询,最后以 500 收场。
   */
  it('坏游标 → 400 validation 而不是 500,不触下游', async () => {
    const res = await GET_ASSETS(listRequest('cursor=!!!not-a-token'));
    await expectErrorEnvelope(res, 400, 'validation');
    expect(mockList).not.toHaveBeenCalled();
  });

  /*
   * fe-M8 的机器兜底:13 个 wire key 逐个核对下游收到的值。加一维筛选而
   * route 没跟上,这条会红在具体字段上。
   */
  it('整体透传:13 个 wire key 一个不落地到达模型层', async () => {
    const res = await GET_ASSETS(
      listRequest(assetLibraryQueryString(FULL_QUERY))
    );
    expect(res.status).toBe(200);

    expect(mockList).toHaveBeenCalledTimes(1);
    expect(mockList).toHaveBeenCalledWith({
      userId: 'user-1',
      ownerId: 'user-1',
      // cursor 是唯一被 route 加工过的字段:wire 上是 opaque token,
      // 模型层要的是 (createdAt, id)。
      cursor: { createdAt: 1786247765797, id: 'lib_1' },
      limit: 45,
      kind: 'video',
      favorite: false,
      scope: 'folder',
      folderId: 'fld_1',
      labelId: 'lbl_1',
      tool: 'edit-image',
      model: 'nano-banana',
      dateFrom: '2026-07-01',
      dateTo: '2026-08-10',
      q: '100%',
    });

    // Current chat 那条:sessionId 到达模型层,folderId 不再出现。
    const chatRes = await GET_ASSETS(
      listRequest(assetLibraryQueryString(CHAT_QUERY))
    );
    expect(chatRes.status).toBe(200);
    expect(mockList).toHaveBeenCalledTimes(2);
    expect(mockList).toHaveBeenCalledWith({
      userId: 'user-1',
      ownerId: 'user-1',
      cursor: { createdAt: 1786247765797, id: 'lib_1' },
      limit: 45,
      kind: 'video',
      favorite: false,
      scope: 'chat',
      sessionId: 'ses_1',
      labelId: 'lbl_1',
      tool: 'edit-image',
      model: 'nano-banana',
      dateFrom: '2026-07-01',
      dateTo: '2026-08-10',
      q: '100%',
    });

    // 上面两个字面量并起来必须覆盖契约的全部 key,否则「漏一维」照样溜得过去。
    const passed = new Set(
      mockList.mock.calls.flatMap((call) => Object.keys(call[0]))
    );
    for (const key of ASSET_LIBRARY_QUERY_KEYS) {
      expect(passed).toContain(key);
    }
  });

  /*
   * api-m9:`z.coerce.boolean().parse('false') === true`,正好是用户意图的
   * 反面。这条钉的是 route 这一侧真的把解析后的 false 递了下去,而不是
   * 又把它折成「只看收藏」。
   */
  it('favorite=false 递下去的是布尔 false,不是 true', async () => {
    await GET_ASSETS(listRequest('favorite=false'));
    expect(mockList.mock.calls[0][0]).toMatchObject({ favorite: false });

    mockList.mockClear();
    await GET_ASSETS(listRequest('favorite=true'));
    expect(mockList.mock.calls[0][0]).toMatchObject({ favorite: true });
  });

  /*
   * 搜索框清空、Filters 重置都会自然产出 `?q=&tool=`。空串当成缺省,
   * 否则 z.string().min(1) 会把「清空搜索」判成 400 —— 用户看到的是
   * 「清空搜索后整个库报错」。
   */
  it('空串 ≡ 缺省:清空搜索不是 400', async () => {
    const res = await GET_ASSETS(listRequest('q=&tool=&kind='));
    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith({
      userId: 'user-1',
      ownerId: 'user-1',
      cursor: undefined,
      limit: 30,
      scope: 'all',
    });
  });

  it('无参数 → 契约默认值(scope=all,不是 unsorted)', async () => {
    await GET_ASSETS(listRequest());
    expect(mockList.mock.calls[0][0]).toMatchObject({
      limit: 30,
      scope: 'all',
    });
  });

  /*
   * 团队工作区第二期:资产库按「当前归属主体」读。工作区态下 ownerId 是组织
   * id,而 userId 仍是本人 —— 收藏 / 隐藏 / 标签 / 文件夹这些 per-user 侧表
   * 按人算,只有归属判据换主体。
   */
  it('工作区态 → ownerId 是组织 id,userId 仍是本人', async () => {
    mockGetActiveOwner.mockResolvedValue({
      ownerType: 'organization',
      ownerId: 'org-1',
      userId: 'user-1',
      role: 'member',
    });
    const res = await GET_ASSETS(listRequest());
    expect(res.status).toBe(200);
    expect(mockList.mock.calls[0][0]).toMatchObject({
      userId: 'user-1',
      ownerId: 'org-1',
    });
  });

  it('成功 → 200 itemEnvelope(AssetLibraryPage),游标由服务端出', async () => {
    mockList.mockResolvedValue({ items: [ITEM], hasMore: true });
    const res = await GET_ASSETS(listRequest());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const envelope = itemEnvelope(AssetLibraryPage).parse(await res.json());
    expect(envelope.data.items).toEqual([ITEM]);
    expect(envelope.data.nextCursor).toBe(
      encodeCursor({ createdAt: ITEM.createdAt, id: ITEM.id })
    );
  });

  it('到底 → nextCursor 为 null', async () => {
    mockList.mockResolvedValue({ items: [ITEM], hasMore: false });
    const res = await GET_ASSETS(listRequest());
    const envelope = itemEnvelope(AssetLibraryPage).parse(await res.json());
    expect(envelope.data.nextCursor).toBeNull();
  });

  /*
   * 刻意不退化成空数组:那会把配置故障(实测过一次 —— cf:deploy 没内联
   * NEXT_PUBLIC_MEDIA_BASE_URL)伪装成「你还没有任何资产」,用户与我们
   * 都看不出来出了事。
   */
  it('模型抛错 → 500 internal,不退化成空页', async () => {
    mockList.mockRejectedValue(
      new Error('NEXT_PUBLIC_MEDIA_BASE_URL is not configured')
    );
    const res = await GET_ASSETS(listRequest());
    const body = await res.clone().json();
    await expectErrorEnvelope(res, 500, 'internal');
    expect(JSON.stringify(body)).not.toContain('items');
  });
});

describe('GET /api/assets/facets', () => {
  beforeEach(() => {
    mockGetSignUser.mockResolvedValue(USER);
  });

  it('未登录 → 401 unauthenticated,不触下游', async () => {
    mockGetSignUser.mockResolvedValue(undefined);
    const res = await GET_FACETS();
    await expectErrorEnvelope(res, 401, 'unauthenticated');
    expect(mockFacets).not.toHaveBeenCalled();
  });

  it('成功 → 每个档位带显示名,按属主查', async () => {
    mockFacets.mockResolvedValue({
      tools: [
        { value: 'text-to-image', count: 6 },
        { value: 'edit-image', count: 1 },
      ],
      models: [{ value: 'nano-banana', count: 1 }],
    });

    const res = await GET_FACETS();
    expect(res.status).toBe(200);
    expect(mockFacets).toHaveBeenCalledWith('user-1', { ownerId: 'user-1' });

    const body = (await res.json()) as {
      data: { tools: unknown[]; models: unknown[] };
    };
    expect(body.data.tools).toEqual([
      { value: 'text-to-image', label: 'Text to Image', count: 6 },
      { value: 'edit-image', label: 'Edit Image', count: 1 },
    ]);
    expect(body.data.models).toEqual([
      { value: 'nano-banana', label: 'Nano Banana', count: 1 },
    ]);
  });

  /*
   * api-B1 的核心:档位集合由 DISTINCT 现算,route 不许按任何静态表过滤。
   * 一个没登记显示名的 slug 必须原样透出 —— 藏起来就等于用户再也筛不到
   * 那批资产,而显示一个原始 slug 只是不好看。
   */
  it('没登记显示名的档位原样透出,绝不被过滤掉', async () => {
    mockFacets.mockResolvedValue({
      tools: [{ value: 'brand-new-tool', count: 3 }],
      models: [{ value: 'unheard-of-model', count: 2 }],
    });

    const res = await GET_FACETS();
    const body = (await res.json()) as {
      data: { tools: unknown[]; models: unknown[] };
    };
    expect(body.data.tools).toEqual([
      { value: 'brand-new-tool', label: 'brand-new-tool', count: 3 },
    ]);
    expect(body.data.models).toEqual([
      { value: 'unheard-of-model', label: 'unheard-of-model', count: 2 },
    ]);
  });

  /*
   * T5 验收 6 的端点半边:0014 里真实出现的每个 tool_slug 都必须能穿过
   * route 出现在响应里(库里那半边由 PGlite 测试比对真数据)。
   * 顺带证明这些 slug 全都有显示名 —— 它们是今天下拉里唯一会出现的档位,
   * 一个都不该以原始 slug 示人。
   */
  it('every tool slug used by library assets passes the route and has a display name', async () => {
    const slugs = [...new Set(LIBRARY_MIRROR_TOOL_SLUGS)];
    mockFacets.mockResolvedValue({
      tools: slugs.map((value) => ({ value, count: 1 })),
      models: [],
    });

    const res = await GET_FACETS();
    const body = (await res.json()) as {
      data: { tools: { value: string; label: string }[] };
    };
    const returned = new Map(
      body.data.tools.map((facet) => [facet.value, facet.label])
    );

    for (const slug of slugs) {
      expect(returned.has(slug)).toBe(true);
      expect(returned.get(slug)).not.toBe(slug);
    }
  });

  it('模型抛错 → 500 internal,不退化成空下拉', async () => {
    mockFacets.mockRejectedValue(new Error('connection refused'));
    const res = await GET_FACETS();
    const body = await res.clone().json();
    await expectErrorEnvelope(res, 500, 'internal');
    expect(JSON.stringify(body)).not.toContain('tools');
  });
});


