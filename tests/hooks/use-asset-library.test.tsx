// @vitest-environment jsdom
/**
 * useAssetLibrary 行为测试 —— 资产库取数 hook(右面板 / Image History / `/media`)。
 *
 * 跨页语义(乐观补丁、裁剪水位线、骨架条件、翻页闸门)已经在
 * `asset-library-reducer.test.ts` 里以纯函数钉死,这里**不重复**它们,只钉
 * hook 独有的四件事 —— 每一条都对应一个「改坏了用户会看到什么」:
 *
 *   ① 查询串只由契约的 `assetLibraryQueryString()` 产出。手拼 URLSearchParams
 *      漏一维**不报错**,只是那一维静默失效:前端筛了,后端当没看见。
 *   ② 打字只发一次请求,且中途不闪骨架、不清空旧网格(api-M3)。
 *   ③ `loadMore()` 的返回值来自状态机的 `lastAddedIds`,不是在 items 上 diff
 *      —— 后者与补丁裁剪竞态,偶发少几个 id 无从复现(fe-M5)。
 *   ④ 写面三段式:乐观值在**同步段**就上屏,服务端 `skipped` 的那部分单独回滚,
 *      成功的那部分留住(否则一次部分失败会把已经成功的也弹回去)。
 *
 * 传输一律用全局 fetch 桩驱动,不 mock hook 内部实现。
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AssetLibraryItem } from '@/shared/contracts/asset-library';
import { ASSET_SEARCH_DEBOUNCE_MS } from '@/shared/hooks/asset-library-reducer';
import { useAssetLibrary } from '@/shared/hooks/use-asset-library';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// ---------------------------------------------------------------------------
// 桩件
// ---------------------------------------------------------------------------

interface StubCall {
  url: string;
  method: string;
  body: unknown;
}

type StubReply = { status?: number; body?: unknown } | Error;

/**
 * 按「请求 → 应答」函数驱动的 fetch 桩。返回 Error 即模拟网络异常。
 *
 * 断言的是 `calls[i].url` 而不是 mock 的调用参数:这个 hook 的第一等公民就是
 * 那个字符串 —— 查询串错了页面照样能渲染,只是筛选静默失效。
 */
function stubFetch(reply: (call: StubCall, index: number) => StubReply) {
  const calls: StubCall[] = [];
  const mock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const call: StubCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const result = reply(call, calls.length - 1);
    if (result instanceof Error) throw result;
    const status = result.status ?? 200;
    return {
      ok: status < 400,
      status,
      json: async () => result.body,
    } as unknown as Response;
  });
  vi.stubGlobal('fetch', mock);
  return calls;
}

function makeItem(
  id: string,
  overrides: Partial<AssetLibraryItem> = {}
): AssetLibraryItem {
  return {
    id,
    createdAt: 1_754_000_000_000,
    groupKey: '2026-08',
    kind: 'image',
    contentType: 'image/png',
    url: `https://media.example.com/${id}.png`,
    thumbUrl: null,
    width: 1024,
    height: 1024,
    durationMs: null,
    resolutionLabel: '1K',
    prompt: null,
    title: null,
    modelSlug: null,
    toolSlug: null,
    favorite: false,
    labelIds: [],
    folderId: null,
    jobId: null,
    source: 'kernel',
    ...overrides,
  };
}

const pageBody = (ids: string[], nextCursor: string | null = null) => ({
  success: true,
  data: { items: ids.map((id) => makeItem(id)), nextCursor },
});

const batchBody = (
  action: string,
  applied: string[],
  skipped: string[] = []
) => ({
  success: true,
  data: {
    action,
    applied,
    skipped: skipped.map((id) => ({ id, reason: 'not_found' })),
  },
});

/**
 * 启动一个「同步段要进 act、兑现要等 React 提交」的调用。
 *
 * `loadMore` 的 promise 由 `fetch-ok` 提交之后的 effect 兑现,所以**不能**写成
 * `await act(async () => loadMore())`:async act 会先等回调的 promise resolve
 * 再刷 effect,而那个 promise 恰恰在等 effect —— 互相等就是死锁。
 * 正解是同步段进 act(落 `fetch-start`,顺带消掉 act 告警),等待段交给
 * `waitFor`(它会临时关掉 act 环境,让真实调度器把 effect 刷出来)。
 */
function startInAct<T>(start: () => Promise<T>): Promise<T> {
  let pending!: Promise<T>;
  act(() => {
    pending = start();
  });
  return waitFor(() => pending, { timeout: 3000 });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// ① 查询串:只有契约那一个出口
// ---------------------------------------------------------------------------

describe('useAssetLibrary 查询串', () => {
  it('首屏走契约序列化器,键序与默认值都由 EMPTY_FILTER 定', async () => {
    const calls = stubFetch(() => ({ body: pageBody(['a1', 'a2']) }));
    const { result } = renderHook(() => useAssetLibrary());

    expect(result.current.skeleton).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(calls[0].url).toBe('/api/assets?limit=30&scope=all');
    expect(result.current.items.map((item) => item.id)).toEqual(['a1', 'a2']);
    expect(result.current.skeleton).toBe(false);
  });

  it('九维筛选拼进同一个串:kind/favorite/tool/日期区间一个都不漏', async () => {
    const calls = stubFetch(() => ({ body: pageBody([]) }));
    const { result } = renderHook(() =>
      useAssetLibrary({
        limit: 60,
        kind: 'video',
        favorite: true,
        scope: 'folder',
        folderId: 'f1',
        labelId: 'l1',
        tool: 'edit-image',
        model: 'flux',
        dateFrom: '2026-08-01',
        dateTo: '2026-08-10',
        q: 'cat',
      })
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(calls[0].url).toBe(
      '/api/assets?limit=60&kind=video&favorite=true&scope=folder' +
        '&folderId=f1&labelId=l1&tool=edit-image&model=flux' +
        '&dateFrom=2026-08-01&dateTo=2026-08-10&q=cat'
    );
    // filterKey = 查询串本身:useAssetSelection 拿它当清空判据。
    expect(result.current.filterKey).toBe(
      calls[0].url.slice('/api/assets?'.length)
    );
  });

  it('收藏筛选关掉时给 undefined,绝不产出 favorite=false', async () => {
    // 两个消费方(工具条的 ☆ / ImageHistoryDialog 的页签)关掉这一维时传的
    // 就是 undefined —— 传 false 会变成「只看**没**收藏的」,用户意图的反面。
    const calls = stubFetch(() => ({ body: pageBody([]) }));
    const { result, rerender } = renderHook(
      ({ on }: { on: boolean }) =>
        useAssetLibrary({ limit: 60, favorite: on ? true : undefined }),
      { initialProps: { on: false } }
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    // 关掉 ⇒ 这一维根本不出现在查询串里,而不是出现且为 false。
    expect(calls[0].url).toBe('/api/assets?limit=60&scope=all');

    rerender({ on: true });
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].url).toBe('/api/assets?limit=60&favorite=true&scope=all');
  });

  it('调用方每帧新建的 options 字面量不触发重取', async () => {
    // 依赖是压出来的查询串而不是 options 引用 —— 否则内联字面量 = 无限重取。
    const calls = stubFetch(() => ({ body: pageBody(['a1']) }));
    const { result, rerender } = renderHook(() =>
      useAssetLibrary({ kind: 'image', favorite: undefined })
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender();
    rerender();
    rerender();
    expect(calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// ② 去抖与骨架
// ---------------------------------------------------------------------------

describe('useAssetLibrary 搜索去抖', () => {
  it('连打 6 个字符只多发 1 次请求,中途不闪骨架也不清空旧网格', async () => {
    const calls = stubFetch(() => ({ body: pageBody(['a1', 'a2']) }));
    const { result, rerender } = renderHook(
      ({ q }: { q: string }) => useAssetLibrary({ q }),
      { initialProps: { q: '' } }
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(calls).toHaveLength(1);

    for (const q of ['l', 'lq', 'lqw', 'lqwa', 'lqwar', 'lqwart']) {
      rerender({ q });
      // 打字期间查询串不动:旧网格原样留着,骨架一次都不出。
      expect(result.current.filterKey).toBe('limit=30&scope=all');
      expect(result.current.skeleton).toBe(false);
      expect(result.current.items).toHaveLength(2);
    }

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].url).toBe('/api/assets?limit=30&scope=all&q=lqwart');

    // 再等一个去抖窗:六次输入总共就这一次请求,没有拖尾的第二发。
    await new Promise((resolve) =>
      setTimeout(resolve, ASSET_SEARCH_DEBOUNCE_MS + 80)
    );
    expect(calls).toHaveLength(2);
  });

  it('已有数据时切筛选走 refreshing,不出骨架', async () => {
    const calls = stubFetch((call) =>
      call.url.includes('kind=video')
        ? { body: pageBody(['v1']) }
        : { body: pageBody(['a1', 'a2']) }
    );
    const { result, rerender } = renderHook(
      ({ kind }: { kind: 'image' | 'video' }) => useAssetLibrary({ kind }),
      { initialProps: { kind: 'image' } }
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender({ kind: 'video' });

    // 重取在飞:旧网格必须还在,盖一层骨架等于把用户已看到的东西闪掉一次。
    expect(result.current.refreshing).toBe(true);
    expect(result.current.skeleton).toBe(false);
    expect(result.current.items).toHaveLength(2);

    await waitFor(() => expect(result.current.refreshing).toBe(false));
    expect(result.current.items.map((item) => item.id)).toEqual(['v1']);
    expect(calls).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// ③ 翻页:返回值来自状态机
// ---------------------------------------------------------------------------

describe('useAssetLibrary 翻页', () => {
  it('loadMore 带游标续拉,返回值恰是本次新到的 id(跨页重复行不计)', async () => {
    const calls = stubFetch((call) =>
      call.url.includes('cursor=c1')
        ? // 第二页故意含一条第一页已有的 a2:keyset 分页下两页之间新写入一行
          // 就会这样,重复行既不该进网格也不该混进 loadMore 的返回值。
          { body: pageBody(['a2', 'a3', 'a4'], null) }
        : { body: pageBody(['a1', 'a2'], 'c1') }
    );
    const { result } = renderHook(() => useAssetLibrary());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.hasMore).toBe(true);
    expect(result.current.canLoadMore).toBe(true);

    const added = await startInAct(() => result.current.loadMore());

    expect(added).toEqual(['a3', 'a4']);
    expect(calls[1].url).toBe('/api/assets?cursor=c1&limit=30&scope=all');
    expect(result.current.items.map((item) => item.id)).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
    ]);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.canLoadMore).toBe(false);
  });

  it('已到底时 loadMore 不发请求,返回空数组', async () => {
    const calls = stubFetch(() => ({ body: pageBody(['a1'], null) }));
    const { result } = renderHook(() => useAssetLibrary());

    await waitFor(() => expect(result.current.loading).toBe(false));
    const added = await startInAct(() => result.current.loadMore());

    expect(added).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('loadUntil 到 maxPages 就停,返回这期间新到的全部 id', async () => {
    // maxPages 数的是**本次循环拉了几页**,不含已经在手上的首页。
    const calls = stubFetch((call) => {
      if (call.url.includes('cursor=c2'))
        return { body: pageBody(['a5', 'a6'], 'c3') };
      if (call.url.includes('cursor=c1'))
        return { body: pageBody(['a3', 'a4'], 'c2') };
      return { body: pageBody(['a1', 'a2'], 'c1') };
    });
    const { result } = renderHook(() => useAssetLibrary());

    await waitFor(() => expect(result.current.loading).toBe(false));
    const added = await startInAct(() =>
      result.current.loadUntil({ maxPages: 2 })
    );

    expect(added).toEqual(['a3', 'a4', 'a5', 'a6']);
    expect(calls).toHaveLength(3);
    // 到顶不是错误:后面还有页,由调用方 toast「只选到了前 N 条」。
    expect(result.current.canLoadMore).toBe(true);
  });

  it('loadUntil 的 maxItems 闸独立生效', async () => {
    stubFetch((call) =>
      call.url.includes('cursor=c1')
        ? { body: pageBody(['a3', 'a4'], 'c2') }
        : { body: pageBody(['a1', 'a2'], 'c1') }
    );
    const { result } = renderHook(() => useAssetLibrary());

    await waitFor(() => expect(result.current.loading).toBe(false));
    const added = await startInAct(() =>
      result.current.loadUntil({ maxItems: 3 })
    );

    expect(added).toEqual(['a3', 'a4']);
    expect(result.current.items).toHaveLength(4);
  });

  it('refresh 丢掉游标从头整页替换', async () => {
    const calls = stubFetch((_call, index) =>
      index === 0
        ? { body: pageBody(['a1', 'a2'], 'c1') }
        : { body: pageBody(['a9'], null) }
    );
    const { result } = renderHook(() => useAssetLibrary());

    await waitFor(() => expect(result.current.loading).toBe(false));
    await startInAct(() => result.current.refresh());

    expect(calls[1].url).toBe('/api/assets?limit=30&scope=all');
    expect(result.current.items.map((item) => item.id)).toEqual(['a9']);
  });
});

// ---------------------------------------------------------------------------
// ④ 失败面
// ---------------------------------------------------------------------------

describe('useAssetLibrary 失败面', () => {
  it('401 是未登录不是故障,且不留骨架', async () => {
    stubFetch(() => ({
      status: 401,
      body: { success: false, error: { code: 'unauthenticated' } },
    }));
    const { result } = renderHook(() => useAssetLibrary());

    await waitFor(() => expect(result.current.unauthenticated).toBe(true));
    // 匿名访客该看到「登录后查看」的 CTA,而不是一个永远等不到结果的假加载。
    expect(result.current.skeleton).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.items).toHaveLength(0);
  });

  it('信封漂形与网络异常都转成可见错误', async () => {
    stubFetch(() => ({ body: { success: true, data: { items: 'nope' } } }));
    const { result } = renderHook(() => useAssetLibrary());
    await waitFor(() => expect(result.current.error).toBe('资产读取失败'));
    expect(result.current.loading).toBe(false);

    cleanup();
    stubFetch(() => new Error('network down'));
    const second = renderHook(() => useAssetLibrary());
    await waitFor(() =>
      expect(second.result.current.error).toBe('资产读取失败')
    );
    expect(second.result.current.skeleton).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// ⑤ 写面:三段式
// ---------------------------------------------------------------------------

describe('useAssetLibrary 写面', () => {
  it('setFavorite 同步段就乐观上屏,落库后不回弹', async () => {
    const calls = stubFetch((call) =>
      call.method === 'POST'
        ? { body: batchBody('favorite', ['a1']) }
        : { body: pageBody(['a1', 'a2']) }
    );
    const { result } = renderHook(() => useAssetLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let pending!: Promise<{ ok: boolean; applied: string[] }>;
    act(() => {
      pending = result.current.mutations.setFavorite(['a1'], true);
    });
    // 星星必须在这一帧就亮:等一个网络往返才变色,用户会以为点空了。
    expect(result.current.items[0].favorite).toBe(true);

    const outcome = await waitFor(() => pending);
    expect(outcome).toEqual({ ok: true, applied: ['a1'], skipped: [] });
    expect(result.current.items[0].favorite).toBe(true);
    expect(calls[1].method).toBe('POST');
    expect(calls[1].url).toBe('/api/assets/batch');
    // 收的是绝对目标态不是 toggle:重放 N 次 ≡ 1 次,网络重试不会把状态翻回去。
    expect(calls[1].body).toEqual({
      action: 'favorite',
      assetIds: ['a1'],
      value: true,
    });
  });

  it('部分 skipped 只回滚那一部分,成功的那部分留住', async () => {
    stubFetch((call) =>
      call.method === 'POST'
        ? { body: batchBody('favorite', ['a1'], ['a2']) }
        : { body: pageBody(['a1', 'a2']) }
    );
    const { result } = renderHook(() => useAssetLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const outcome = await startInAct(() =>
      result.current.mutations.setFavorite(['a1', 'a2'], true)
    );

    expect(outcome).toEqual({ ok: false, applied: ['a1'], skipped: ['a2'] });
    // 回滚是 promise 兑现之后的又一次提交,所以这里等的是提交而不是网络。
    await waitFor(() => expect(result.current.items[1].favorite).toBe(false));
    // 同一次提交里 a1 仍然亮着:一次部分失败不该把已经成功的那半也弹回去。
    expect(result.current.items[0].favorite).toBe(true);
  });

  it('整片请求失败时全量回滚,并如实回 ok:false', async () => {
    stubFetch((call) =>
      call.method === 'POST'
        ? new Error('network down')
        : { body: pageBody(['a1', 'a2']) }
    );
    const { result } = renderHook(() => useAssetLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const outcome = await startInAct(() =>
      result.current.mutations.setFavorite(['a1', 'a2'], true)
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.skipped).toEqual(['a1', 'a2']);
    await waitFor(() =>
      expect(result.current.items.every((item) => !item.favorite)).toBe(true)
    );
  });

  it('setHidden 立刻把卡片从投影里摘掉,wire 名是 hide', async () => {
    const calls = stubFetch((call) =>
      call.method === 'POST'
        ? { body: batchBody('hide', ['a1']) }
        : { body: pageBody(['a1', 'a2']) }
    );
    const { result } = renderHook(() => useAssetLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await startInAct(() => result.current.mutations.setHidden(['a1'], true));

    expect(result.current.items.map((item) => item.id)).toEqual(['a2']);
    // UI 文案是 Delete,但它真实做的是按用户软隐藏 —— 两边都不真删行。
    expect(calls[1].body).toEqual({
      action: 'hide',
      assetIds: ['a1'],
      value: true,
    });
  });

  it('setLabel 的目标态逐条算:各自原有标签 ± 这一个', async () => {
    const calls = stubFetch((call) =>
      call.method === 'POST'
        ? { body: batchBody('label', ['a1', 'a2']) }
        : {
            body: {
              success: true,
              data: {
                items: [
                  makeItem('a1', { labelIds: ['l0'] }),
                  makeItem('a2', { labelIds: [] }),
                ],
                nextCursor: null,
              },
            },
          }
    );
    const { result } = renderHook(() => useAssetLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await startInAct(() =>
      result.current.mutations.setLabel(['a1', 'a2'], 'l1', true)
    );

    expect(result.current.items[0].labelIds).toEqual(['l0', 'l1']);
    expect(result.current.items[1].labelIds).toEqual(['l1']);
    expect(calls[1].body).toEqual({
      action: 'label',
      assetIds: ['a1', 'a2'],
      labelId: 'l1',
      value: true,
    });
  });

  it('setFolder 收的是目标而非开关,null = 移出到 Unsorted', async () => {
    const calls = stubFetch((call) =>
      call.method === 'POST'
        ? { body: batchBody('folder', ['a1']) }
        : {
            body: {
              success: true,
              data: {
                items: [makeItem('a1', { folderId: 'f1' })],
                nextCursor: null,
              },
            },
          }
    );
    const { result } = renderHook(() => useAssetLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await startInAct(() => result.current.mutations.setFolder(['a1'], null));

    expect(result.current.items[0].folderId).toBeNull();
    expect(calls[1].body).toEqual({
      action: 'folder',
      assetIds: ['a1'],
      folderId: null,
    });
  });

  it('空 id 数组不发请求(空批在服务端是 400,不是「什么都不做」)', async () => {
    const calls = stubFetch(() => ({ body: pageBody(['a1']) }));
    const { result } = renderHook(() => useAssetLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const outcome = await startInAct(() =>
      result.current.mutations.setFavorite([], true)
    );

    expect(outcome).toEqual({ ok: false, applied: [], skipped: [] });
    expect(calls).toHaveLength(1);
  });

  it('取消收藏同样是绝对目标态:value:false,不是「再点一次」', async () => {
    // 卡片上那颗 ☆ 传的是装配层按 `!item.favorite` 算好的目标态(卡片不自取数),
    // 所以这条从一条**服务端就是已收藏**的资产出发,走的是关灯那一侧。
    const calls = stubFetch((call) =>
      call.method === 'POST'
        ? { body: batchBody('favorite', ['a1']) }
        : {
            body: {
              success: true,
              data: {
                items: [makeItem('a1', { favorite: true })],
                nextCursor: null,
              },
            },
          }
    );
    const { result } = renderHook(() => useAssetLibrary());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      void result.current.mutations.setFavorite(['a1'], false);
    });
    expect(result.current.items[0].favorite).toBe(false);

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body).toEqual({
      action: 'favorite',
      assetIds: ['a1'],
      value: false,
    });
  });
});
