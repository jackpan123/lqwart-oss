/**
 * 资产库状态机 —— 纯函数,零 React import,零 fetch。
 *
 * 取数 hook(use-asset-library.ts)只负责「发请求 + 把结果 dispatch 进来」,
 * 所有跨页语义都收在这一个文件里,于是这些语义能被单测直接钉死,不必渲染
 * 组件、不必桩 fetch。方案 §3.2 的四条硬规则逐条落在下面的注释里。
 *
 * ## 为什么要有一层 pending 而不是直接改 items
 *
 * `GET /api/assets` 的响应是**整页替换** items,而筛选一变就要重取。旧实现的
 * `toggleFavorite` 直接改内存里的 item:用户点亮星星 → 改一下筛选 → 重取回来
 * 的旧 payload 把星星弹回去。所以 items 永远是「服务端原样」,乐观值另存一层
 * 补丁,由 `projectAssets()` 在渲染时叠上去。补丁什么时候可以丢,由下面的
 * writeSeq 水位线判定,而不是「反正重取过了就丢」。
 *
 * ## pending 为什么是两层 Map(fe-M4)
 *
 * `Map<assetId, Map<field, cell>>` —— 按**字段**而不是按条目。同一条资产上可以
 * 同时有「收藏」和「打标」两个在飞的写,若按条目存一个 entry,打标失败回滚时
 * 会把整条 entry 删掉,顺手把已经成功的收藏也弹回去。cell 上再带 `opId`:
 * 同 id 同字段的新 op 直接覆盖旧 op,而 settle/rollback 只作用于「该字段上仍是
 * 自己 opId」的 cell —— 旧 op 的回调因此物理上改不动 state(规则 3)。
 */
import type {
  AssetLibraryItem,
  AssetLibraryPage,
} from '@/shared/contracts/asset-library';

/**
 * 搜索去抖(api-M3)。常量放这里而不是组件里:去抖时长与「骨架条件」是同一个
 * 决策的两半(连打 6 个字符只触发 1 次 fetch,且中途不闪骨架),测试也要引它。
 */
export const ASSET_SEARCH_DEBOUNCE_MS = 300;

/**
 * `Load the rest to select` 的两道闸(方案 §3.4)。
 *
 * 两个都要:只限页数,limit=60 时能拉到 600 条;只限条数,一页 0 条(全被
 * 服务端过滤掉)时会空转到天荒地老。到顶不是错误,由调用方 toast 告知用户
 * 「只选到了前 300 条」——诚实优于假装全选。
 */
export const LOAD_UNTIL_DEFAULTS = { maxPages: 10, maxItems: 300 } as const;

export interface LoadUntilOptions {
  maxPages?: number;
  maxItems?: number;
}

/**
 * 乐观补丁能落在哪些字段。
 *
 * `hidden` 不是 `AssetLibraryItem` 上的字段 —— 它只决定「渲不渲染」。UI 文案是
 * `Delete`,wire 是 `{action:'hide'}`(按用户软隐藏),两边都不真删行,所以本地
 * 也只是把它从投影里摘掉,撤销时把补丁翻回 false 即可。
 */
export type AssetPatchField = 'favorite' | 'hidden' | 'labelIds' | 'folderId';

/**
 * 一次补丁的**绝对目标态**(不是 toggle),与 asset-mutations.ts 的四个动作一一
 * 对应。判别式而非 `value: unknown`:投影时靠 `cell.field === 'favorite'` 收窄,
 * 全程零 `as`,而 `value: unknown` 会逼出四个类型断言。
 */
export type AssetPatch =
  | { readonly field: 'favorite'; readonly value: boolean }
  | { readonly field: 'hidden'; readonly value: boolean }
  | { readonly field: 'labelIds'; readonly value: readonly string[] }
  | { readonly field: 'folderId'; readonly value: string | null };

/**
 * 一条资产上的一次补丁。
 *
 * `settledAt` 是**落库时的 writeSeq 水位**,不是时间戳:裁剪要比的是「这次写
 * 有没有被本次响应包含进去」,时间戳在客户端时钟上不可靠,而 writeSeq 是本地
 * 单调计数,恰好能表达这个偏序。
 */
export type PendingCell = AssetPatch & {
  readonly opId: number;
  /** null = 还没落库。未落库的补丁**永远不裁**(规则 2)。 */
  readonly settledAt: number | null;
};

export type AssetPendingCells = ReadonlyMap<AssetPatchField, PendingCell>;
export type AssetPendingMap = ReadonlyMap<string, AssetPendingCells>;

/** 一次写里某条资产的目标态。labelIds 逐条不同,所以按条给值,见 write-begin。 */
export interface AssetPatchEntry {
  readonly assetId: string;
  readonly patch: AssetPatch;
}

export interface AssetLibraryState {
  /** 服务端原样。乐观补丁**从不**写进这里。 */
  readonly items: readonly AssetLibraryItem[];
  readonly pending: AssetPendingMap;
  /** 每次写落库成功 +1。裁剪水位线的唯一刻度。 */
  readonly writeSeq: number;
  /**
   * 上一次 `fetch-ok` 真正新加入 items 的 id(到达序)。
   *
   * fe-M5 的 `loadMore(): Promise<string[]>` 靠它拿返回值 —— 方案 §3.2 明确
   * 禁止「在 items 上挂 effect 再算新增」,那条路会与裁剪竞态。只在紧接着一次
   * `fetch-ok` 之后有意义。
   */
  readonly lastAddedIds: readonly string[];
  readonly cursor: string | null;
  readonly hasMore: boolean;
  /** 首页取数在飞(含筛选变化后的重取)。**骨架不要直接用它**,见下面的选择器。 */
  readonly loading: boolean;
  /** 筛选变了但旧数据还在:保留旧网格 + 半透明,不闪骨架(规则 4)。 */
  readonly refreshing: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  /** 未登录。与 error 分开:匿名访客该看到「登录后查看」,不是「读取失败」。 */
  readonly unauthenticated: boolean;
}

export type AssetLibraryAction =
  | { type: 'fetch-start'; append: boolean }
  | {
      type: 'fetch-ok';
      append: boolean;
      page: AssetLibraryPage;
      /**
       * **发请求那一刻**记下的 `state.writeSeq`,不是响应到达时的。
       * 这是整个裁剪判据的锚:晚于它落库的写,服务端这份 payload 不可能包含。
       */
      observedWriteSeq: number;
    }
  | { type: 'fetch-error'; append: boolean; message: string }
  | { type: 'fetch-unauthenticated' }
  /**
   * 乐观写开始。`entries` 逐条给目标态:批量打标时每条资产的新 labelIds 都
   * 不一样(各自原有标签 + 这一个),「一个 patch 配一串 id」表达不了。
   * 同一个 opId 的 entries 必须同字段 —— settle/rollback 是按 field 收口的。
   */
  | { type: 'write-begin'; opId: number; entries: readonly AssetPatchEntry[] }
  /** 落库成功。`assetIds` 传服务端回的 `applied`(可能只是入参的一部分)。 */
  | {
      type: 'write-settle';
      opId: number;
      field: AssetPatchField;
      assetIds: readonly string[];
    }
  /** 失败/被 skip。`assetIds` 传 `skipped` 那部分,或整批(整体失败时)。 */
  | {
      type: 'write-rollback';
      opId: number;
      field: AssetPatchField;
      assetIds: readonly string[];
    };

const NO_ITEMS: readonly AssetLibraryItem[] = Object.freeze([]);
const NO_IDS: readonly string[] = Object.freeze([]);
const EMPTY_CELLS: AssetPendingCells = new Map();
const EMPTY_PENDING: AssetPendingMap = new Map();

/**
 * 工厂而不是导出一个 `INITIAL_STATE` 常量:配
 * `useReducer(reducer, undefined, createAssetLibraryState)` 的惰性初始化,
 * 每个 hook 实例拿到自己那份 state 对象,测试也能随手要一个干净起点。
 *
 * 里面的两个空 Map 确实是跨实例共享的引用 —— 安全的前提是**本文件的 reducer
 * 从不原地改 Map**:每条写路径都先 `new Map(...)` 复制。这条不变量一旦破,
 * 一个实例的乐观补丁会串到另一个实例上,所以改动这个文件时先看这句。
 */
export function createAssetLibraryState(): AssetLibraryState {
  return {
    items: NO_ITEMS,
    pending: EMPTY_PENDING,
    writeSeq: 0,
    lastAddedIds: NO_IDS,
    cursor: null,
    hasMore: false,
    // 首屏挂载即取数,起手就是 loading,省掉一帧「空库」误报。
    loading: true,
    refreshing: false,
    loadingMore: false,
    error: null,
    unauthenticated: false,
  };
}

/**
 * 合并新到的一页,**去重保序**。
 *
 * 去重不是防御性洁癖:keyset 分页下两页之间新写入一行,就会让某条资产在两页
 * 里各出现一次 —— React 撞 key、justified 装箱把同一张图排两遍。保序则是因为
 * 列表序由服务端定((created_at, id) 倒序),客户端不许重排。
 */
function mergeAssetPages(
  previous: readonly AssetLibraryItem[],
  incoming: readonly AssetLibraryItem[],
  append: boolean
): { items: readonly AssetLibraryItem[]; addedIds: readonly string[] } {
  const items: AssetLibraryItem[] = [];
  const seen = new Set<string>();
  if (append) {
    for (const item of previous) {
      items.push(item);
      seen.add(item.id);
    }
  }
  const addedIds: string[] = [];
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
    addedIds.push(item.id);
  }
  // 追加了个寂寞(整页都是重复)时保持数组引用不变,免得全网格白重渲一次。
  if (append && addedIds.length === 0) {
    return { items: previous, addedIds: NO_IDS };
  }
  return { items, addedIds: addedIds.length === 0 ? NO_IDS : addedIds };
}

/**
 * 裁剪已被服务端 payload 吸收的补丁(规则 2)。
 *
 * 判据 `settledAt !== null && settledAt <= observedWriteSeq`:
 * - 没落库的(`null`)一律留 —— 服务端根本还不知道这次写;
 * - 落库晚于本次请求发起的(`>`)也留 —— 这份 payload 早于那次写,丢了补丁
 *   就等于让旧值反弹(星星弹回、已删卡片复活)。
 */
function prunePending(
  pending: AssetPendingMap,
  observedWriteSeq: number
): AssetPendingMap {
  let pruned = false;
  const next = new Map<string, AssetPendingCells>();
  for (const [assetId, cells] of pending) {
    const kept = new Map<AssetPatchField, PendingCell>();
    for (const [field, cell] of cells) {
      if (cell.settledAt !== null && cell.settledAt <= observedWriteSeq) {
        pruned = true;
        continue;
      }
      kept.set(field, cell);
    }
    // 空壳 Map 也要摘掉,否则 pending 只增不减,长会话里就是一处慢性泄漏。
    if (kept.size > 0) next.set(assetId, kept);
  }
  return pruned ? next : pending;
}

/**
 * 只改「该字段上仍是自己 opId」的 cell(规则 3)。
 *
 * `revise` 返回 null = 摘掉这个 cell(rollback);返回新 cell = 就地替换
 * (settle)。opId 对不上就整条跳过 —— 那说明这个字段已经被更新的一次写接管,
 * 旧 op 无论成败都不该再动它。
 */
function reviseCells(
  pending: AssetPendingMap,
  assetIds: readonly string[],
  field: AssetPatchField,
  opId: number,
  revise: (cell: PendingCell) => PendingCell | null
): AssetPendingMap {
  let next: Map<string, AssetPendingCells> | null = null;
  for (const assetId of assetIds) {
    // 从已改的那份读,而不是从入参读:assetIds 里出现重复 id 时才不会拿到
    // 已经被摘掉的旧 cell 再复活一遍。
    const source = next ?? pending;
    const cell = source.get(assetId)?.get(field);
    if (cell === undefined || cell.opId !== opId) continue;
    next ??= new Map(pending);
    const cells = new Map(source.get(assetId) ?? EMPTY_CELLS);
    const revised = revise(cell);
    if (revised === null) cells.delete(field);
    else cells.set(field, revised);
    if (cells.size > 0) next.set(assetId, cells);
    else next.delete(assetId);
  }
  return next ?? pending;
}

export function assetLibraryReducer(
  state: AssetLibraryState,
  action: AssetLibraryAction
): AssetLibraryState {
  switch (action.type) {
    case 'fetch-start':
      return action.append
        ? { ...state, loadingMore: true, error: null }
        : {
            ...state,
            loading: true,
            // 有旧数据就走 refreshing 态:骨架只在真的无内容可显示时出(规则 4)。
            refreshing: state.items.length > 0,
            error: null,
          };

    case 'fetch-ok': {
      const merged = mergeAssetPages(
        state.items,
        action.page.items,
        action.append
      );
      return {
        ...state,
        items: merged.items,
        lastAddedIds: merged.addedIds,
        /*
         * 裁剪只在整页替换时做(fe-M3)。append 的响应里根本不含已加载页的行,
         * 拿它当「服务端已经知道了」的证据去裁补丁,下一次整页重取时旧
         * payload 就会把补丁的效果反弹掉。要在 append 时也裁,只能对
         * `action.page.items` 里真出现过的 id 定向裁 —— 收益极小,不做。
         */
        pending: action.append
          ? state.pending
          : prunePending(state.pending, action.observedWriteSeq),
        cursor: action.page.nextCursor,
        hasMore: action.page.nextCursor !== null,
        // 整页替换顺带作废在飞的翻页(筛选已经变了,那页数据也没意义了);
        // append 落地则不许碰 loading/refreshing,那是另一条请求的旗子。
        loading: action.append ? state.loading : false,
        refreshing: action.append ? state.refreshing : false,
        loadingMore: false,
        error: null,
        unauthenticated: false,
      };
    }

    case 'fetch-error':
      return action.append
        ? { ...state, loadingMore: false, error: action.message }
        : {
            ...state,
            loading: false,
            refreshing: false,
            error: action.message,
          };

    case 'fetch-unauthenticated':
      // 没有用户就没有「这个用户的乐观态」:pending 一起清,否则登录后第一页
      // 会顶着上一个匿名会话的补丁。
      return {
        ...state,
        items: NO_ITEMS,
        pending: EMPTY_PENDING,
        lastAddedIds: NO_IDS,
        cursor: null,
        hasMore: false,
        loading: false,
        refreshing: false,
        loadingMore: false,
        error: null,
        unauthenticated: true,
      };

    case 'write-begin': {
      if (action.entries.length === 0) return state;
      const pending = new Map(state.pending);
      for (const entry of action.entries) {
        const cells = new Map(pending.get(entry.assetId) ?? EMPTY_CELLS);
        // 直接覆盖同字段的旧 cell —— 这就是「旧 op 被取消」的实现:它的
        // settle/rollback 回来时 opId 已经对不上,自然改不动 state。
        cells.set(entry.patch.field, {
          ...entry.patch,
          opId: action.opId,
          settledAt: null,
        });
        pending.set(entry.assetId, cells);
      }
      return { ...state, pending };
    }

    case 'write-settle': {
      // 水位先涨再盖章:cell 记下的是「涨到几了」,于是任何在此之后发出的请求
      // (observedWriteSeq >= 它)回来时都能安全地裁掉这条补丁。
      const writeSeq = state.writeSeq + 1;
      return {
        ...state,
        writeSeq,
        pending: reviseCells(
          state.pending,
          action.assetIds,
          action.field,
          action.opId,
          (cell) => ({ ...cell, settledAt: writeSeq })
        ),
      };
    }

    case 'write-rollback': {
      const pending = reviseCells(
        state.pending,
        action.assetIds,
        action.field,
        action.opId,
        () => null
      );
      // 一条都没命中(整批都被新 op 接管了)就原样返回,不制造无效重渲染。
      return pending === state.pending ? state : { ...state, pending };
    }
  }
}

/**
 * 渲染投影:items 叠上 pending,`hidden` 的直接不渲染。
 *
 * `AssetLibraryItem` 的键塞进条目,且补丁类型一错也没人拦。写全 20 个字段的
 * 回报是 —— 契约加了字段而这里没跟,当场 tsc 报错,而不是运行时静默丢字段。
 *
 * 未被补丁命中的条目**原样返回同一引用**:memo 过的卡片因此不会因为别处的一次
 * 收藏而整屏重渲。
 */
export function projectAssets(state: AssetLibraryState): AssetLibraryItem[] {
  if (state.pending.size === 0) return [...state.items];
  const projected: AssetLibraryItem[] = [];
  for (const item of state.items) {
    const cells = state.pending.get(item.id);
    if (cells === undefined) {
      projected.push(item);
      continue;
    }
    const hidden = cells.get('hidden');
    if (hidden?.field === 'hidden' && hidden.value) continue;
    const favorite = cells.get('favorite');
    const labelIds = cells.get('labelIds');
    const folderId = cells.get('folderId');
    projected.push({
      id: item.id,
      createdAt: item.createdAt,
      groupKey: item.groupKey,
      kind: item.kind,
      contentType: item.contentType,
      url: item.url,
      thumbUrl: item.thumbUrl,
      width: item.width,
      height: item.height,
      durationMs: item.durationMs,
      resolutionLabel: item.resolutionLabel,
      prompt: item.prompt,
      title: item.title,
      modelSlug: item.modelSlug,
      toolSlug: item.toolSlug,
      favorite: favorite?.field === 'favorite' ? favorite.value : item.favorite,
      // 复制而不是直接引用补丁里的数组:补丁值是调用方传进来的,共享出去之后
      // 对方一改就等于绕过 reducer 改了 state。
      labelIds:
        labelIds?.field === 'labelIds' ? [...labelIds.value] : item.labelIds,
      folderId: folderId?.field === 'folderId' ? folderId.value : item.folderId,
      jobId: item.jobId,
      source: item.source,
    });
  }
  return projected;
}

/**
 * 多出的那一条是有实据的:401 之后改筛选会重新进 loading 且 items 为空,光看
 * 前两项就会在「登录后查看」的 CTA 上盖一层骨架 —— 一个匿名访客永远等不到
 * 结果的假加载。
 */
export function isAssetSkeletonVisible(state: AssetLibraryState): boolean {
  return state.loading && state.items.length === 0 && !state.unauthenticated;
}

/** 还能不能再翻一页。`loadMore` 与 `loadUntil` 共用这一条闸,免得两处判漏。 */
export function canLoadMore(state: AssetLibraryState): boolean {
  return (
    state.hasMore &&
    state.cursor !== null &&
    !state.loading &&
    !state.loadingMore
  );
}

/**
 * `loadUntil` 的循环条件(fe-M5)。`pagesLoaded` 是本次循环**已经拉完**的页数。
 * 两道闸任一到顶即停,由调用方 toast 告知只覆盖了前 N 条。
 */
export function shouldContinueLoadUntil(
  state: AssetLibraryState,
  pagesLoaded: number,
  options?: LoadUntilOptions
): boolean {
  const maxPages = options?.maxPages ?? LOAD_UNTIL_DEFAULTS.maxPages;
  const maxItems = options?.maxItems ?? LOAD_UNTIL_DEFAULTS.maxItems;
  return (
    canLoadMore(state) &&
    pagesLoaded < maxPages &&
    state.items.length < maxItems
  );
}
