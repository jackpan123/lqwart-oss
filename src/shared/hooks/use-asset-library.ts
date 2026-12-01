/**
 * useAssetLibrary —— 资产库取数 hook(工作台右面板 / Image History / `/media`)。
 *
 * 本文件只做三件事:**拼 URL、发请求、把结果 dispatch 进状态机**。
 * 所有跨页语义(乐观补丁、裁剪水位线、骨架条件、翻页闸门)都住在
 * `asset-library-reducer.ts`,那边是纯函数、能被单测直接钉死。这里一行
 * `useState` 都不留资产态 —— 旧实现的七个 useState 之间没有任何东西保证它们
 * 同时更新,「星星弹回」「筛选一变批量条还在数旧 id」都是那种撕裂的产物。
 *
 * 不引 SWR / react-query(方案 §3.2):仓库已有四个手写 fetch hook 的统一家法;
 * 真正难的部分(跨页乐观覆盖层、扛得住重取的多选态)react-query 一样要手写
 * `setQueryData`;而它送来的缓存我们**主动不想要** —— 缓存里留一个已删资产比
 * 慢一点更糟。翻案条件:右面板 + `ImageHistoryDialog` + `/media` 需要同时挂载
 * 并共享同一份缓存时再引。
 *
 * ## 三个「只此一处」的收口点
 *
 * ① **查询串只由 `assetLibraryQueryString()` 产出**(fe-M8)。这里绝不出现
 *    `new URLSearchParams`:手拼就是又开一个同步点,契约加一维筛选而这里漏拼,
 *    **不报错**,只是那一维静默失效 —— 前端筛了,后端当没看见。连 cursor 那半段
 *    也走同一个序列化器(它本就是 `ASSET_LIBRARY_QUERY_KEYS` 的第一个 key)。
 * ② **依赖只有一个 key**。整份 filter 先在渲染期压成一个字符串,`fetchPage`
 *    的依赖数组因此长度为 1(验收要求 ≤ 2)。顺带把「调用方传的是内联对象字面量,
 *    每帧新引用 → 无限重取」这一整类 bug 消掉:字符串比较不看引用。
 * ③ **新到的 id 由状态机给,不在 items 上挂 effect**(fe-M5)。`loadMore()` 返回
 *    的是 reducer 算好的 `lastAddedIds`;靠 effect 里 diff items 去算新增会与
 *    补丁裁剪竞态(裁剪也会改 items 的投影),那条路上偶发少几个 id 无从复现。
 *    实现手段是一个「等下一次提交」的解析器队列,见 `waitersRef`。
 *
 * ## 搜索去抖为什么在 hook 里而不在输入框里
 *
 * 去抖时长与骨架条件是同一个决策的两半(api-M3):连打 6 个字符只发 1 次请求,
 * 且中途**不闪骨架**(`refreshing` 态保留旧网格)。放在组件里的话,每个用到
 * 资产库的地方都要自己再实现一遍,而漏实现的那处只会表现为「打字很卡」。
 * 只有 `q` 这一维走去抖,切类型/切集合仍然立刻重取 —— 那是点击,不是打字。
 */
'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';

import {
  AssetLibraryPage,
  assetLibraryQueryString,
  EMPTY_FILTER,
  type AssetLibraryFilter,
  type AssetLibraryItem,
  type AssetLibraryQueryInput,
} from '@/shared/contracts/asset-library';
import {
  AssetBatchResult,
  chunkAssetIds,
  type AssetBatchRequest,
} from '@/shared/contracts/asset-mutations';
import { itemEnvelope } from '@/shared/contracts/http-envelope';
import {
  ASSET_SEARCH_DEBOUNCE_MS,
  assetLibraryReducer,
  canLoadMore,
  createAssetLibraryState,
  isAssetSkeletonVisible,
  projectAssets,
  shouldContinueLoadUntil,
  type AssetPatch,
  type AssetPatchField,
  type LoadUntilOptions,
} from '@/shared/hooks/asset-library-reducer';

const PageEnvelope = itemEnvelope(AssetLibraryPage);
const BatchEnvelope = itemEnvelope(AssetBatchResult);

/**
 * 没有超时的话,后端一挂(实测:session 校验卡在数据库连接上)前端会永远停在
 * 骨架态 —— 用户看到的是「一直在加载」,而不是「出错了」。服务端调上游本就有
 * 10s 超时(platform-client),这里取稍宽的值。
 */
const REQUEST_TIMEOUT_MS = 15_000;

/** 读面失败文案。三条失败路径(网络异常 / 非 200 / 信封漂形)共用一句。 */
const FETCH_ERROR_MESSAGE = '资产读取失败';

/**
 * 首屏(整页替换)失败的有限次自动重试。生产 Worker 冷启的 DB 瞬断(已知
 * 观察项:部署后首访撞上 500,刷新即好)此前会让面板一次失败就永久躺平在
 * 错误横幅上。只重试首屏:翻页失败由用户再滚一次触发,写面自有回滚语义。
 */
const FIRST_PAGE_RETRY_DELAYS_MS = [1_500, 4_000] as const;

const NO_IDS: readonly string[] = Object.freeze([]);

/**
 * 一次批量写的结果(合并了客户端分片)。
 *
 * `applied` / `skipped` 都给出来而不是只给一个布尔:批量条要弹的 toast 有三种
 * ——全成、部分成(「3 项已删除,2 项已不存在」)、全败。只回 `ok` 的话调用方
 * 只能笼统说一句「操作失败」,而那时用户的选中项已经有一半真的没了。
 */
export interface AssetWriteOutcome {
  /** 全部 id 都落到目标态。`skipped` 非空即为 false。 */
  ok: boolean;
  applied: string[];
  /** 未生效的 id:服务端 `skipped`(不可见/不是你的)+ 整片请求失败的那批。 */
  skipped: string[];
}

/**
 * 写面入口。四个动作与 `POST /api/assets/batch` 的判别联合一一对应,收的都是
 * **绝对目标态**而不是 toggle —— 重放 N 次 ≡ 1 次,于是网络重试不会把状态翻回去。
 * 单卡操作就是「数组长度 1」,与批量走同一条码。
 */
export interface AssetLibraryMutations {
  setFavorite(
    assetIds: readonly string[],
    value: boolean
  ): Promise<AssetWriteOutcome>;
  /** UI 文案是 Delete,wire 名是 hide —— 它真实做的是按用户软隐藏。 */
  setHidden(
    assetIds: readonly string[],
    value: boolean
  ): Promise<AssetWriteOutcome>;
  setLabel(
    assetIds: readonly string[],
    labelId: string,
    value: boolean
  ): Promise<AssetWriteOutcome>;
  /** `null` = 移出文件夹(回 Unsorted)。归档是单属,所以给的是目标而非开关。 */
  setFolder(
    assetIds: readonly string[],
    folderId: string | null
  ): Promise<AssetWriteOutcome>;
}

export interface AssetLibraryView {
  /** 服务端数据叠上乐观补丁后的渲染投影(被 `hidden` 补丁命中的已剔除)。 */
  items: AssetLibraryItem[];
  /**
   * 该不该出骨架。**不要用 `loading` 代替它**:筛选变化时 `loading` 也是 true,
   * 而那时旧网格还在,盖一层骨架等于把用户已经看到的东西闪掉一次(规则 4)。
   */
  skeleton: boolean;
  /** 首页取数在飞(含筛选变化后的重取)。 */
  loading: boolean;
  /** 筛选变了但旧数据还在:保留旧网格 + 半透明 + `aria-busy`,不出骨架。 */
  refreshing: boolean;
  loadingMore: boolean;
  error: string | null;
  /** 未登录。与 error 分开:匿名访客该看到「登录后查看」,不是「读取失败」。 */
  unauthenticated: boolean;
  hasMore: boolean;
  /** 还能不能翻页(比 `hasMore` 多排掉「正在飞」)。滚动到底的判据用这个。 */
  canLoadMore: boolean;
  /**
   * 当前筛选的稳定标识(= 查询串)。`useAssetSelection(filterKey)` 拿它做清空
   * 判据:filterKey 一变,选中的 id 里就可能有不再可见的,批量条继续给它们计数
   * 就是在撒谎。带去抖后的 `q`,所以打字中途不会反复清空选择。
   */
  filterKey: string;
  /** 翻一页,返回**本次新到**的 id(已按到达序去重)。到顶/失败返回空数组。 */
  loadMore: () => Promise<string[]>;
  /**
   * 连续翻页直到两道闸任一到顶(默认 10 页 / 300 条),返回这期间新到的全部 id。
   * `Load the rest to select` 用它;到顶不是错误,由调用方 toast 告知用户
   * 「只选到了前 300 条」——诚实优于假装全选。
   */
  loadUntil: (options?: LoadUntilOptions) => Promise<string[]>;
  /** 丢掉游标从头重取(建/删标签后、软删若干条后想让服务端补齐整页时用)。 */
  refresh: () => Promise<void>;
  mutations: AssetLibraryMutations;
}

/**
 * 入参 = 筛选态的任意子集。**不是**受控 filter 对象:调用方大多写内联字面量,
 * 收口靠的是「整份 filter 压成查询串再比较」,不是引用相等。
 *
 * 不收「只看收藏」这类布尔开关:那一维就是 `favorite`,而它要么是 `true`
 * 要么**缺省**。传 `favorite: false` 在读面是「只看**没**收藏的」——正好是
 * 用户意图的反面,所以调用方关掉筛选时给的必须是 `undefined`。
 */
export type UseAssetLibraryOptions = Partial<AssetLibraryFilter>;

/** 单次批量请求。失败(网络/非 200/信封漂形)一律回 null,由调用方整片回滚。 */
async function postAssetBatch(
  body: AssetBatchRequest
): Promise<AssetBatchResult | null> {
  try {
    const response = await fetch('/api/assets/batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const payload: unknown = await response.json();
    const parsed = BatchEnvelope.safeParse(payload);
    // 404(一个 id 都不可见)走的是 ErrorEnvelope,safeParse 自然不过 —— 于是
    // 「越权」与「网络断了」在这里同形,前端两者都只能回滚,不需要分支。
    return parsed.success ? parsed.data.data : null;
  } catch {
    return null;
  }
}

export function useAssetLibrary(
  options?: UseAssetLibraryOptions
): AssetLibraryView {
  const [state, dispatch] = useReducer(
    assetLibraryReducer,
    undefined,
    createAssetLibraryState
  );

  const rawQ = options?.q;
  const [debouncedQ, setDebouncedQ] = useState(rawQ);

  /*
   * 只有 `q` 走 300ms 去抖。初值直接取 rawQ,所以**首屏不等去抖**(深链带
   * `?q=cat` 进来时立刻按关键词取,而不是先闪一页全库再收敛)。
   */
  useEffect(() => {
    if (debouncedQ === rawQ) return;
    const timer = setTimeout(
      () => setDebouncedQ(rawQ),
      ASSET_SEARCH_DEBOUNCE_MS
    );
    return () => clearTimeout(timer);
  }, [rawQ, debouncedQ]);

  /*
   * 渲染期把整份 filter 压成查询串。这一步刻意不 useMemo:memo 的依赖只能是
   * 那个每帧新建的 options 对象,等于没 memo;而 11 个 key 的循环本身比一次
   * 依赖比较还便宜。产物是字符串,下游依赖它就与对象引用彻底脱钩。
   */
  const filter: AssetLibraryQueryInput = {
    ...EMPTY_FILTER,
    ...options,
    q: debouncedQ,
  };
  const queryString = assetLibraryQueryString(filter);

  /*
   * 竞态防护用递增序号而不是单个 ref:同一实例生命周期里会连发多次请求
   * (首屏 + N 次翻页 + 筛选切换),必须让「最后发出的那次」才能落地写 state,
   * 否则慢请求晚到会用旧游标的结果盖掉新的。
   */
  const requestSeqRef = useRef(0);
  const opSeqRef = useRef(0);

  /*
   * 「最近一次首屏取数失败了吗」。给下面的自动重试 effect 当判据:fetchPage
   * 的返回值分不出「失败」与「未登录/被作废」(都是 null),而重试只该发生在
   * 前者。写在 fetchPage 返回前(同步),读的时候不存在提交时序问题。
   */
  const firstPageFailedRef = useRef(false);

  /*
   * 状态镜像。回调里读的必须是**已提交**的 state,而不是闭包里那一帧的:
   * `loadUntil` 的循环、写操作要用的 `writeSeq` 与当前 labelIds,都跨了好几次
   * 提交。镜像在下面的 effect 里更新(渲染期写 ref 会被 react-hooks/refs 拦,
   * 而且那也确实是错的 —— 渲染可能被丢弃)。
   */
  const stateRef = useRef(state);

  /*
   * 「等下一次提交」的解析器队列。dispatch 不同步产出新 state,而
   * `lastAddedIds` 只有提交之后才读得到 —— 队列在 `fetch-ok` 落盘那一刻入队,
   * 由下面的 effect 在提交后统一兑现。失败路径**不入队**(直接返回 null),
   * 否则会拿到上一页的 lastAddedIds,把一次失败的翻页说成有新数据。
   */
  const waitersRef = useRef<((ids: readonly string[]) => void)[]>([]);

  useEffect(() => {
    stateRef.current = state;
    const waiters = waitersRef.current;
    if (waiters.length === 0) return;
    waitersRef.current = [];
    for (const resolve of waiters) resolve(state.lastAddedIds);
  }, [state]);

  // 卸载时把还没兑现的 promise 兑成空数组:否则 `loadUntil` 的 await 会永远
  // 挂着,调用方的 finally(收起 spinner、解锁按钮)一辈子跑不到。
  useEffect(
    () => () => {
      for (const resolve of waitersRef.current) resolve(NO_IDS);
      waitersRef.current = [];
    },
    []
  );

  /**
   * 取一页。`null` = 首页(整页替换),否则 append。
   *
   * 返回值:成功 = 本次新到的 id;`null` = 失败/未登录/被更晚的请求作废。
   * 调用方靠这个 `null` 区分「翻到底了」与「翻页失败」——两者的 id 数组都是空,
   * 但后者再转一圈只是重复同一次失败。
   */
  const fetchPage = useCallback(
    async (pageCursor: string | null): Promise<readonly string[] | null> => {
      const append = pageCursor !== null;
      const seq = ++requestSeqRef.current;
      // 必须是**发请求那一刻**的水位:晚于它落库的写,服务端这份 payload 不
      // 可能包含,裁掉那些补丁就等于让旧值反弹(星星弹回、已删卡片复活)。
      const observedWriteSeq = stateRef.current.writeSeq;
      dispatch({ type: 'fetch-start', append });

      try {
        const search = append
          ? `${assetLibraryQueryString({ cursor: pageCursor })}&${queryString}`
          : queryString;
        const response = await fetch(`/api/assets?${search}`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        // 晚到的旧请求不许写 state。
        if (seq !== requestSeqRef.current) return null;

        // 匿名访客不是故障:资产库本来就要登录才有内容可看。
        if (response.status === 401) {
          if (!append) firstPageFailedRef.current = false;
          dispatch({ type: 'fetch-unauthenticated' });
          return null;
        }

        const payload: unknown = await response.json();
        if (seq !== requestSeqRef.current) return null;

        const parsed = PageEnvelope.safeParse(payload);
        if (!parsed.success) {
          if (!append) firstPageFailedRef.current = true;
          dispatch({
            type: 'fetch-error',
            append,
            message: FETCH_ERROR_MESSAGE,
          });
          return null;
        }

        if (!append) firstPageFailedRef.current = false;
        const settled = new Promise<readonly string[]>((resolve) => {
          waitersRef.current.push(resolve);
        });
        dispatch({
          type: 'fetch-ok',
          append,
          page: parsed.data.data,
          observedWriteSeq,
        });
        return await settled;
      } catch {
        if (seq === requestSeqRef.current) {
          if (!append) firstPageFailedRef.current = true;
          dispatch({
            type: 'fetch-error',
            append,
            message: FETCH_ERROR_MESSAGE,
          });
        }
        return null;
      }
    },
    [queryString]
  );

  // 筛选变了 ⇒ queryString 变 ⇒ fetchPage 换引用 ⇒ 从头重取。游标不属于筛选,
  // 所以这里天然不会因为翻了一页而重新拉首页。
  // 首屏失败(非 401、非被作废)走有限次退避自动重试:冷启瞬断一两秒内自愈,
  // 让面板自己缓过来,而不是把一次 500 定格成永久的错误横幅。筛选变化/卸载
  // 即取消整条重试链。
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = (round: number) => {
      void fetchPage(null).then(() => {
        if (cancelled || !firstPageFailedRef.current) return;
        if (round >= FIRST_PAGE_RETRY_DELAYS_MS.length) return;
        timer = setTimeout(
          () => attempt(round + 1),
          FIRST_PAGE_RETRY_DELAYS_MS[round]
        );
      });
    };
    attempt(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [fetchPage]);

  const loadMore = useCallback(async (): Promise<string[]> => {
    const { cursor } = stateRef.current;
    if (!canLoadMore(stateRef.current) || cursor === null) return [];
    const added = await fetchPage(cursor);
    // 复制一份再交出去:调用方(selection)拿到的数组不该与 state 共享引用。
    return added === null ? [] : [...added];
  }, [fetchPage]);

  const loadUntil = useCallback(
    async (untilOptions?: LoadUntilOptions): Promise<string[]> => {
      const collected: string[] = [];
      let pagesLoaded = 0;
      while (
        shouldContinueLoadUntil(stateRef.current, pagesLoaded, untilOptions)
      ) {
        const { cursor } = stateRef.current;
        if (cursor === null) break;
        const added = await fetchPage(cursor);
        // 页数无条件 +1:整页都是重复行时 addedIds 为空、items 也不长,只靠
        // maxItems 那道闸会空转到 maxPages 才停 —— 计的是「拉了几页」不是「收了几条」。
        pagesLoaded += 1;
        if (added === null) break;
        collected.push(...added);
      }
      return collected;
    },
    [fetchPage]
  );

  const refresh = useCallback(async () => {
    await fetchPage(null);
  }, [fetchPage]);

  /**
   * 写的三段式:begin(乐观上屏)→ 发请求 → settle(落库)/ rollback(退回)。
   *
   * 一次逻辑写只占**一个 opId**,哪怕被切成多片请求:opId 是「这次操作」的身份,
   * 同 id 同字段的新 op 覆盖旧 op 之后,旧 op 的回调物理上改不动 state(规则 3)。
   * 按 100 切片 + 串行(api-M7):服务端硬上限 200,而并发发出去的话,一片失败
   * 时另几片可能已经落库,回滚就只能凭猜。
   */
  const runWrite = useCallback(
    async (
      field: AssetPatchField,
      assetIds: readonly string[],
      patchFor: (assetId: string) => AssetPatch,
      bodyFor: (chunk: string[]) => AssetBatchRequest
    ): Promise<AssetWriteOutcome> => {
      // 去重在这里做:重复 id 会让乐观补丁写两遍(无害)但让 toast 的计数虚高。
      const ids = [...new Set(assetIds)];
      if (ids.length === 0) return { ok: false, applied: [], skipped: [] };

      const opId = ++opSeqRef.current;
      dispatch({
        type: 'write-begin',
        opId,
        entries: ids.map((assetId) => ({ assetId, patch: patchFor(assetId) })),
      });

      const applied: string[] = [];
      const skipped: string[] = [];
      for (const chunk of chunkAssetIds(ids)) {
        const result = await postAssetBatch(bodyFor(chunk));
        if (result === null) {
          skipped.push(...chunk);
          continue;
        }
        applied.push(...result.applied);
        for (const entry of result.skipped) skipped.push(entry.id);
      }

      if (applied.length > 0) {
        dispatch({ type: 'write-settle', opId, field, assetIds: applied });
      }
      if (skipped.length > 0) {
        dispatch({ type: 'write-rollback', opId, field, assetIds: skipped });
      }
      return { ok: skipped.length === 0, applied, skipped };
    },
    []
  );

  const setFavorite = useCallback(
    (assetIds: readonly string[], value: boolean) =>
      runWrite(
        'favorite',
        assetIds,
        () => ({ field: 'favorite', value }),
        (chunk) => ({ action: 'favorite', assetIds: chunk, value })
      ),
    [runWrite]
  );

  const setHidden = useCallback(
    (assetIds: readonly string[], value: boolean) =>
      runWrite(
        'hidden',
        assetIds,
        () => ({ field: 'hidden', value }),
        (chunk) => ({ action: 'hide', assetIds: chunk, value })
      ),
    [runWrite]
  );

  const setLabel = useCallback(
    (assetIds: readonly string[], labelId: string, value: boolean) => {
      /*
       * 打标的目标态**逐条不同**(各自原有标签 ± 这一个),所以要现查一次投影
       * 而不是给一个共用 patch。读投影而不是 `state.items`:上一次打标可能还在
       * 飞,漏掉它的话这一次会把它挤掉。
       */
      const byId = new Map(
        projectAssets(stateRef.current).map((item) => [item.id, item.labelIds])
      );
      return runWrite(
        'labelIds',
        assetIds,
        (assetId) => {
          const current = byId.get(assetId) ?? [];
          const next = value
            ? current.includes(labelId)
              ? current
              : [...current, labelId]
            : current.filter((id) => id !== labelId);
          return { field: 'labelIds', value: next };
        },
        (chunk) => ({ action: 'label', assetIds: chunk, labelId, value })
      );
    },
    [runWrite]
  );

  const setFolder = useCallback(
    (assetIds: readonly string[], folderId: string | null) =>
      runWrite(
        'folderId',
        assetIds,
        () => ({ field: 'folderId', value: folderId }),
        (chunk) => ({ action: 'folder', assetIds: chunk, folderId })
      ),
    [runWrite]
  );

  const mutations = useMemo<AssetLibraryMutations>(
    () => ({ setFavorite, setHidden, setLabel, setFolder }),
    [setFavorite, setHidden, setLabel, setFolder]
  );

  const items = useMemo(() => projectAssets(state), [state]);

  return {
    items,
    skeleton: isAssetSkeletonVisible(state),
    loading: state.loading,
    refreshing: state.refreshing,
    loadingMore: state.loadingMore,
    error: state.error,
    unauthenticated: state.unauthenticated,
    hasMore: state.hasMore,
    canLoadMore: canLoadMore(state),
    filterKey: queryString,
    loadMore,
    loadUntil,
    refresh,
    mutations,
  };
}
