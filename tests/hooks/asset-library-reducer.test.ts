/**
 * 资产库状态机单测 —— 纯函数,不渲染组件、不桩 fetch。
 *
 * 这里钉的每一条都对应一次真实的对抗审查裁决(fe-M3 / fe-M4 / fe-M5 /
 * api-M3),而不是「把 reducer 的 case 抄一遍」。判据是:改坏了它,用户看到的
 * 是什么 —— 注释里逐条写了那个症状,因为症状才是这些测试的存在理由。
 */
import { describe, expect, it } from 'vitest';

import type {
  AssetLibraryItem,
  AssetLibraryPage,
} from '@/shared/contracts/asset-library';
import {
  assetLibraryReducer,
  canLoadMore,
  createAssetLibraryState,
  isAssetSkeletonVisible,
  projectAssets,
  shouldContinueLoadUntil,
  type AssetLibraryAction,
  type AssetLibraryState,
  type AssetPatchField,
} from '@/shared/hooks/asset-library-reducer';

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

function makePage(
  items: AssetLibraryItem[],
  nextCursor: string | null = null
): AssetLibraryPage {
  return { items, nextCursor };
}

/** 折叠若干 action —— 每个用例都是「一串真实交互」而不是单步。 */
function reduce(
  state: AssetLibraryState,
  ...actions: AssetLibraryAction[]
): AssetLibraryState {
  return actions.reduce(assetLibraryReducer, state);
}

function cellOf(state: AssetLibraryState, id: string, field: AssetPatchField) {
  return state.pending.get(id)?.get(field);
}

/** 已装好一页(a1/a2)且还有下一页的常见起点。 */
function loadedState(): AssetLibraryState {
  return reduce(createAssetLibraryState(), {
    type: 'fetch-ok',
    append: false,
    page: makePage([makeItem('a1'), makeItem('a2')], 'cursor-1'),
    observedWriteSeq: 0,
  });
}

describe('分页合并:去重保序(fe-M5 的 lastAddedIds 同源)', () => {
  it('append 保留旧序、只接新 id,重复行不进列表', () => {
    // keyset 分页下两页之间新写入一行,就会让某条资产在两页里各出现一次:
    // 不去重 = React 撞 key + 同一张图在网格里排两遍。
    const state = reduce(loadedState(), {
      type: 'fetch-ok',
      append: true,
      page: makePage([makeItem('a2'), makeItem('a3')], null),
      observedWriteSeq: 0,
    });

    expect(state.items.map((item) => item.id)).toEqual(['a1', 'a2', 'a3']);
    // loadMore() 的返回值就是它:只报**本次真的新到**的 id,重复的不算。
    expect(state.lastAddedIds).toEqual(['a3']);
    expect(state.hasMore).toBe(false);
  });

  it('整页替换时页内自重复也去掉,lastAddedIds 等于整页', () => {
    const state = reduce(createAssetLibraryState(), {
      type: 'fetch-ok',
      append: false,
      page: makePage([makeItem('a1'), makeItem('a1'), makeItem('a2')], null),
      observedWriteSeq: 0,
    });

    expect(state.items.map((item) => item.id)).toEqual(['a1', 'a2']);
    expect(state.lastAddedIds).toEqual(['a1', 'a2']);
  });

  it('append 一页全是重复时数组引用不变(不白重渲整屏)', () => {
    const before = loadedState();
    const after = reduce(before, {
      type: 'fetch-ok',
      append: true,
      page: makePage([makeItem('a1')], null),
      observedWriteSeq: 0,
    });

    expect(after.items).toBe(before.items);
    expect(after.lastAddedIds).toEqual([]);
  });
});

describe('水位线四分支(fe-M3 + 规则 2)', () => {
  /** 装一页 + 起一次 favorite 乐观写,opId=1。 */
  function withPendingFavorite(): AssetLibraryState {
    return reduce(loadedState(), {
      type: 'write-begin',
      opId: 1,
      entries: [{ assetId: 'a1', patch: { field: 'favorite', value: true } }],
    });
  }

  it('① 未落库的补丁永不裁 —— 服务端还不知道这次写', () => {
    const state = reduce(withPendingFavorite(), {
      type: 'fetch-ok',
      append: false,
      page: makePage([makeItem('a1')], null),
      observedWriteSeq: 0,
    });

    expect(cellOf(state, 'a1', 'favorite')?.value).toBe(true);
  });

  it('② 落库水位 ≤ 请求发起水位:裁掉(payload 已经含这次写)', () => {
    const settled = reduce(withPendingFavorite(), {
      type: 'write-settle',
      opId: 1,
      field: 'favorite',
      assetIds: ['a1'],
    });
    expect(settled.writeSeq).toBe(1);
    expect(cellOf(settled, 'a1', 'favorite')?.settledAt).toBe(1);

    const state = reduce(settled, {
      type: 'fetch-ok',
      append: false,
      page: makePage([makeItem('a1', { favorite: true })], null),
      observedWriteSeq: settled.writeSeq,
    });

    expect(cellOf(state, 'a1', 'favorite')).toBeUndefined();
    // 空壳 Map 也要摘干净,否则长会话里 pending 只增不减。
    expect(state.pending.has('a1')).toBe(false);
  });

  it('③ 落库水位 > 请求发起水位:留着 —— 这份 payload 早于那次写', () => {
    // 时序:先发请求(观测到 writeSeq=0)→ 写落库(涨到 1)→ 响应才到。
    const settled = reduce(withPendingFavorite(), {
      type: 'write-settle',
      opId: 1,
      field: 'favorite',
      assetIds: ['a1'],
    });

    const state = reduce(settled, {
      type: 'fetch-ok',
      append: false,
      page: makePage([makeItem('a1', { favorite: false })], null),
      observedWriteSeq: 0,
    });

    // 裁了的话:用户点亮的星星会自己弹回去。
    expect(cellOf(state, 'a1', 'favorite')?.value).toBe(true);
    expect(projectAssets(state)[0]?.favorite).toBe(true);
  });

  it('同字段的新一次写把水位清回 null —— 旧水位裁不到它', () => {
    // 真实时序:点亮星星 → 落库(writeSeq=1)→ 立刻再点灭(新 op)。此时若
    // 新 cell 还顶着旧的 settledAt=1,一次 observedWriteSeq=1 的重取就会把
    // 「点灭」裁掉 —— 用户看到星星自己又亮回去。
    const settled = reduce(withPendingFavorite(), {
      type: 'write-settle',
      opId: 1,
      field: 'favorite',
      assetIds: ['a1'],
    });
    const rewritten = reduce(settled, {
      type: 'write-begin',
      opId: 2,
      entries: [{ assetId: 'a1', patch: { field: 'favorite', value: false } }],
    });
    expect(cellOf(rewritten, 'a1', 'favorite')?.settledAt).toBeNull();

    const state = reduce(rewritten, {
      type: 'fetch-ok',
      append: false,
      page: makePage([makeItem('a1', { favorite: true })], null),
      observedWriteSeq: settled.writeSeq,
    });

    expect(cellOf(state, 'a1', 'favorite')?.value).toBe(false);
    expect(projectAssets(state)[0]?.favorite).toBe(false);
  });

  it('④ append 一律不裁,哪怕水位判据成立(fe-M3)', () => {
    const settled = reduce(withPendingFavorite(), {
      type: 'write-settle',
      opId: 1,
      field: 'favorite',
      assetIds: ['a1'],
    });

    const state = reduce(settled, {
      type: 'fetch-ok',
      append: true,
      page: makePage([makeItem('a9')], null),
      observedWriteSeq: settled.writeSeq,
    });

    // 翻页响应里根本没有 a1 那一行;拿它当「服务端已经知道了」的证据去裁,
    // 下一次整页重取时旧 payload 就会把星星弹回来。
    expect(cellOf(state, 'a1', 'favorite')?.value).toBe(true);
  });
});

describe('opId:字段粒度与陈旧回调(fe-M4 + 规则 3)', () => {
  /** 同一条资产上,favorite 被 op2 接管,labelIds 归 op3。 */
  function contended(): AssetLibraryState {
    return reduce(
      loadedState(),
      {
        type: 'write-begin',
        opId: 1,
        entries: [{ assetId: 'a1', patch: { field: 'favorite', value: true } }],
      },
      {
        type: 'write-begin',
        opId: 2,
        entries: [
          { assetId: 'a1', patch: { field: 'favorite', value: false } },
        ],
      },
      {
        type: 'write-begin',
        opId: 3,
        entries: [
          { assetId: 'a1', patch: { field: 'labelIds', value: ['L1'] } },
        ],
      }
    );
  }

  it('陈旧 op 的 rollback 改不动任何东西(state 引用都不变)', () => {
    const before = contended();
    const after = reduce(before, {
      type: 'write-rollback',
      opId: 1,
      field: 'favorite',
      assetIds: ['a1'],
    });

    // op1 已被 op2 覆盖 = 已取消;它失败了也不该把 op2 的乐观值撤掉。
    expect(after).toBe(before);
    expect(cellOf(after, 'a1', 'favorite')?.opId).toBe(2);
    expect(cellOf(after, 'a1', 'favorite')?.value).toBe(false);
  });

  it('陈旧 op 的 settle 不给别人盖章(cell 仍未落库)', () => {
    const state = reduce(contended(), {
      type: 'write-settle',
      opId: 1,
      field: 'favorite',
      assetIds: ['a1'],
    });

    const cell = cellOf(state, 'a1', 'favorite');
    expect(cell?.opId).toBe(2);
    // 盖章了的话,op2 还没落库就会被下一次重取裁掉 —— 乐观值凭空消失。
    expect(cell?.settledAt).toBeNull();
  });

  it('跨字段 rollback 不误伤:退标签不该把收藏一起弹回', () => {
    const state = reduce(contended(), {
      type: 'write-rollback',
      opId: 3,
      field: 'labelIds',
      assetIds: ['a1'],
    });

    expect(cellOf(state, 'a1', 'labelIds')).toBeUndefined();
    expect(cellOf(state, 'a1', 'favorite')?.opId).toBe(2);
    expect(projectAssets(state)[0]?.labelIds).toEqual([]);
  });

  it('同一次 op 可以一半 settle 一半 rollback(applied / skipped)', () => {
    // 批量端点回的就是这个形状:能写的进 applied,越权或不存在的进 skipped。
    const begun = reduce(loadedState(), {
      type: 'write-begin',
      opId: 7,
      entries: [
        { assetId: 'a1', patch: { field: 'favorite', value: true } },
        { assetId: 'a2', patch: { field: 'favorite', value: true } },
      ],
    });
    const state = reduce(
      begun,
      {
        type: 'write-settle',
        opId: 7,
        field: 'favorite',
        assetIds: ['a1'],
      },
      {
        type: 'write-rollback',
        opId: 7,
        field: 'favorite',
        assetIds: ['a2'],
      }
    );

    expect(cellOf(state, 'a1', 'favorite')?.settledAt).toBe(1);
    expect(state.pending.has('a2')).toBe(false);
  });

  it('assetIds 里的重复 id 不会把已摘掉的 cell 复活', () => {
    const begun = reduce(loadedState(), {
      type: 'write-begin',
      opId: 4,
      entries: [{ assetId: 'a1', patch: { field: 'hidden', value: true } }],
    });
    const state = reduce(begun, {
      type: 'write-rollback',
      opId: 4,
      field: 'hidden',
      assetIds: ['a1', 'a1'],
    });

    expect(state.pending.size).toBe(0);
  });
});

describe('projectAssets:渲染投影', () => {
  it('hidden 补丁直接不渲染,撤销后原样回来', () => {
    const hiddenState = reduce(loadedState(), {
      type: 'write-begin',
      opId: 1,
      entries: [{ assetId: 'a1', patch: { field: 'hidden', value: true } }],
    });
    expect(projectAssets(hiddenState).map((item) => item.id)).toEqual(['a2']);

    // Undo 走的是同一条 wire(hide + value:false),本地也只是把补丁翻回去。
    const undone = reduce(hiddenState, {
      type: 'write-begin',
      opId: 2,
      entries: [{ assetId: 'a1', patch: { field: 'hidden', value: false } }],
    });
    expect(projectAssets(undone).map((item) => item.id)).toEqual(['a1', 'a2']);
  });

  it('未被补丁命中的条目保持同一引用(memo 卡片不整屏重渲)', () => {
    const state = reduce(loadedState(), {
      type: 'write-begin',
      opId: 1,
      entries: [{ assetId: 'a1', patch: { field: 'favorite', value: true } }],
    });
    const projected = projectAssets(state);

    expect(projected[1]).toBe(state.items[1]);
    expect(projected[0]).not.toBe(state.items[0]);
    expect(state.items[0]?.favorite).toBe(false); // items 永远是服务端原样
  });

  it('显式装配:键集与契约逐字相同,hidden 不泄漏进条目', () => {
    const state = reduce(loadedState(), {
      type: 'write-begin',
      opId: 1,
      entries: [
        { assetId: 'a1', patch: { field: 'hidden', value: false } },
        { assetId: 'a1', patch: { field: 'folderId', value: 'f1' } },
      ],
    });
    const projected = projectAssets(state)[0];

    expect(Object.keys(projected ?? {}).sort()).toEqual(
      Object.keys(makeItem('a1')).sort()
    );
    expect(projected?.folderId).toBe('f1');
  });

  it('labelIds 是拷贝:改投影结果动不到 state', () => {
    const state = reduce(loadedState(), {
      type: 'write-begin',
      opId: 1,
      entries: [{ assetId: 'a1', patch: { field: 'labelIds', value: ['L1'] } }],
    });
    const projected = projectAssets(state)[0];
    projected?.labelIds.push('L2');

    expect(projectAssets(state)[0]?.labelIds).toEqual(['L1']);
  });
});

describe('取数态:骨架 / refreshing(api-M3)', () => {
  it('首屏无数据时出骨架', () => {
    expect(isAssetSkeletonVisible(createAssetLibraryState())).toBe(true);
  });

  it('已有条目时筛选变化走 refreshing,不闪骨架', () => {
    const state = reduce(loadedState(), { type: 'fetch-start', append: false });

    expect(state.refreshing).toBe(true);
    expect(state.loading).toBe(true);
    expect(isAssetSkeletonVisible(state)).toBe(false);
  });

  it('未登录态不盖骨架(匿名访客等不到的假加载)', () => {
    const state = reduce(
      createAssetLibraryState(),
      { type: 'fetch-unauthenticated' },
      { type: 'fetch-start', append: false }
    );

    expect(state.unauthenticated).toBe(true);
    expect(isAssetSkeletonVisible(state)).toBe(false);
  });

  it('401 清空 items 与 pending(登录后不顶着上个会话的补丁)', () => {
    const state = reduce(
      loadedState(),
      {
        type: 'write-begin',
        opId: 1,
        entries: [{ assetId: 'a1', patch: { field: 'favorite', value: true } }],
      },
      { type: 'fetch-unauthenticated' }
    );

    expect(state.items).toEqual([]);
    expect(state.pending.size).toBe(0);
    expect(state.hasMore).toBe(false);
  });

  it('翻页失败只灭 loadingMore,首屏数据与 loading 不受牵连', () => {
    const state = reduce(
      loadedState(),
      { type: 'fetch-start', append: true },
      { type: 'fetch-error', append: true, message: '资产读取失败' }
    );

    expect(state.loadingMore).toBe(false);
    expect(state.error).toBe('资产读取失败');
    expect(state.items).toHaveLength(2);
  });
});

describe('翻页闸门(fe-M5)', () => {
  it('canLoadMore:到底 / 取数中一律不放行', () => {
    const state = loadedState();
    expect(canLoadMore(state)).toBe(true);
    expect(canLoadMore({ ...state, hasMore: false })).toBe(false);
    expect(canLoadMore({ ...state, cursor: null })).toBe(false);
    expect(canLoadMore({ ...state, loadingMore: true })).toBe(false);
    expect(canLoadMore({ ...state, loading: true })).toBe(false);
  });

  it('shouldContinueLoadUntil:页数与条数任一到顶即停', () => {
    const state = loadedState();
    expect(shouldContinueLoadUntil(state, 0)).toBe(true);
    expect(shouldContinueLoadUntil(state, 2, { maxPages: 2 })).toBe(false);
    expect(shouldContinueLoadUntil(state, 0, { maxItems: 2 })).toBe(false);
  });
});
