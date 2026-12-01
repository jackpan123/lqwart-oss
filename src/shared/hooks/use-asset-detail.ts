/**
 * useAssetDetail —— 资产详情弹层供数(端点 3:`GET /api/assets/[id]`)。
 *
 * ## 一、这一跳不是弹层的开屏依赖
 *
 * 弹层打开与 `‹ ›` 翻页都用手上的 `AssetLibraryItem` 整屏渲染 —— **媒体区永不
 * 出现 spinner**。detail 回来之后只补 REFERENCES / SETTINGS 这些列表项里压根
 * 没有的东西。端点仍然必须存在:深链、刷新进来时列表项不在手上,那时才整条
 * 取,也只有那时 `skeleton` 为真。
 *
 * 反过来的一条同样是硬规则:**detail 回来后不许拿 `detail.item` 盖掉列表项**。
 * 传进来的 items 是 `projectAssets()` 的投影,身上带着还没落库的乐观补丁(刚
 * 点亮的星星、刚打上的标签);用一份慢一跳的服务端快照覆盖它,就是
 * `asset-library-reducer.ts` 头注里那个「星星弹回」的第二个入口 —— 而且这次
 * 连重取都不用,光是打开弹层就能复现。所以 `detail.item` 只在列表项缺席
 * (深链)时才上屏。
 *
 * ## 二、REFERENCES 是四态,不是两态(`references` × `detailLoaded`)
 *
 * | detailLoaded | references | 含义 | UI |
 * |---|---|---|---|
 * | false | `null` | 这一跳还没回来 | 整块隐藏 |
 * | true  | `null` | **无从得知**(`input_refs` 是 NULL,老数据) | 整块隐藏 |
 * | true  | `[]`   | **已知这次生成没用参考图** | 整块隐藏 |
 * | true  | 非空   | 按序渲染 | 渲染 |
 *
 * 中间两行在今天的 UI 上表现完全一样,所以「合并成一个 `hasReferences` 布尔」
 * 看起来永远是对的 —— 直到将来想给「无从得知」补一句「这条产物早于参考图
 * 留档」,那时两者已经再也分不出来了。合并是不可逆的,留着是零成本的,于是
 * 这里原样透传 wire 三态,再用 `detailLoaded` 把「还没回来」分出去
 * (契约侧的同一条纪律见 contracts/asset-mutations.ts 的 `AssetDetail`)。
 *
 * ## 三、翻页受控:hook 只算「下一条是谁」,不持有「开在哪一条」
 *
 * 方案 §3.2 把「详情开在哪个 id」划归视图态,留在调用方的 `useState` 里。
 * 这里不抢:深链要从 URL 灌初值、Radix 的 `onOpenChange` 要能关掉它、删除
 * 成功后要能推进到邻居 —— 三条路都得写回同一个 id,两个持有者之间没有任何
 * 东西能保证它们同步。于是 hook 收 `assetId` + `onNavigate`,只负责把边界
 * 判定(`canPrev` / `canNext`)和续页(`loadingNext`)算对。
 *
 * ## 四、连续翻页的竞态
 *
 * 快速点三次 `›`,最后落地的必须是第三条的详情。两道独立的闸:
 * ① 每次 `assetId` 变化都在 effect 清理里 `abort()` 上一跳并置 `cancelled`
 *    —— 慢响应物理上写不进 state;
 * ② 落盘的快照**连带记下它属于哪条资产**,渲染期只认 `snapshot.assetId ===
 *    时上一条的 references 立刻消失」成为渲染期派生的结果,而不是又一个要在
 *    effect 里 setState 清理的状态 —— 后者会先渲染一帧张冠李戴的参考图。
 *
 * 单靠 ② 是不够的:两跳都成功、旧的后到时,它会把快照的 assetId 改回旧值,
 * 于是新到的那份数据被自己盖掉。所以 ① 不是冗余。
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { AssetLibraryItem } from '@/shared/contracts/asset-library';
import {
  AssetDetail,
  type AssetReference,
  type AssetSettings,
} from '@/shared/contracts/asset-mutations';
import { itemEnvelope } from '@/shared/contracts/http-envelope';

const DetailEnvelope = itemEnvelope(AssetDetail);

/**
 * 没有超时的话,后端一挂前端会永远停在「参考图马上就来」的状态 —— 而它永远
 * 不来,且不报错。取值与 use-asset-library.ts 对齐。
 */
const REQUEST_TIMEOUT_MS = 15_000;

/** 读面失败文案。三条失败路径(网络异常 / 非预期状态码 / 信封漂形)共用一句。 */
const FETCH_ERROR_MESSAGE = '资产详情读取失败';

/**
 * 一次详情请求的落盘结果。
 *
 * 四个互斥结局压在一个对象里(而不是四个 useState):它们必须**同时**翻转,
 * 拆开就会有一帧「既 notFound 又拿着上一条的 detail」的撕裂态。
 */
interface DetailSnapshot {
  /** 这份数据属于哪条资产。渲染期据此判它还作不作数,见头注 §四。 */
  readonly assetId: string;
  readonly detail: AssetDetail | null;
  readonly error: string | null;
  /** 404:这条资产对当前用户不可见(已软删 / 不是他的 / 压根不存在)。 */
  readonly notFound: boolean;
  readonly unauthenticated: boolean;
}

/** 翻页要读的一切。镜像进 ref,好让 `goPrev` / `goNext` 的依赖数组为空。 */
interface AssetDetailNav {
  assetId: string | null;
  items: readonly AssetLibraryItem[];
  onNavigate: (assetId: string) => void;
  hasMore: boolean;
  loadMore?: () => Promise<string[]>;
}

export interface UseAssetDetailOptions {
  /** 当前开在哪条资产。`null` = 弹层关着:不发请求,也不占任何在飞状态。 */
  assetId: string | null;
  /**
   * 当前列表(`useAssetLibrary().items`,已投影)。三件事靠它:整屏预渲染、
   * `‹ ›` 的顺序、`Asset 4 of 19` 的计数。深链首屏它可能还是空的,那时
   * `index` 为 -1,翻页按钮如实置灰 —— 不假装能翻。
   */
  items: readonly AssetLibraryItem[];
  /** 翻页落点。hook 只算「下一条是谁」,真正改 id 的是调用方(见头注 §三)。 */
  onNavigate: (assetId: string) => void;
  /** 列表还有下一页(`useAssetLibrary().hasMore`)。 */
  hasMore?: boolean;
  /**
   * 续页(`useAssetLibrary().loadMore`)。翻到最后一张且 `hasMore` 时自动
   * await 它。**不传 = 最后一张就是到底**:`canNext` 不会为真,免得按钮亮着
   * 却点不动。
   */
  loadMore?: () => Promise<string[]>;
}

export interface AssetDetailView {
  /**
   * 整屏渲染用的条目。优先列表项(带乐观补丁),深链时退回 `detail.item`。
   * `null` = 弹层没开,或深链还没取回来。
   */
  item: AssetLibraryItem | null;
  /** SETTINGS 区块。只有端点给得出,所以 detail 回来之前恒为 null。 */
  settings: AssetSettings | null;
  /** REFERENCES。三态原样透传,配 `detailLoaded` 读,见头注 §二的真值表。 */
  references: AssetReference[] | null;
  /** 这一跳回来了(不论 references 是 null 还是 `[]`)。失败/404 时为 false。 */
  detailLoaded: boolean;
  /**
   * 该不该出骨架 = **手上连列表项都没有**且请求在飞(只有深链/刷新会为真)。
   * 媒体区的加载态只准看它,不准看 `loading` —— 后者在弹层已经整屏渲染时
   * 照样为真,盖上去就是把用户已经看到的图闪掉一次。
   */
  skeleton: boolean;
  /** 详情请求在飞。给 REFERENCES 区块的占位用,不驱动媒体区。 */
  loading: boolean;
  error: string | null;
  /** 资产不可见。与 error 分开:UI 该关掉弹层,而不是让用户重试一个 404。 */
  notFound: boolean;
  unauthenticated: boolean;
  /** 当前项在列表中的下标;`-1` = 不在手上(深链未命中 / 已被软删移出投影)。 */
  index: number;
  /** 列表长度。`Asset ${index + 1} of ${total}` 的分母,index < 0 时不该渲染。 */
  total: number;
  canPrev: boolean;
  /** 已含「续页在飞时不许再点」,所以 UI 直接 `disabled={!canNext}` 即可。 */
  canNext: boolean;
  /** 正在为翻到下一条而续页:`›` 挂 `aria-busy`(此时 `canNext` 已为 false)。 */
  loadingNext: boolean;
  /** 到边界即空转 —— 调用方不必先判 `canPrev`,两处判据不会漂移。 */
  goPrev: () => void;
  goNext: () => void;
}

/** `null` 也要有个确定答案:`findIndex` 对 null 会退化成全表扫一遍再返回 -1。 */
function indexOfAsset(
  items: readonly AssetLibraryItem[],
  assetId: string | null
): number {
  if (assetId === null) return -1;
  return items.findIndex((item) => item.id === assetId);
}

export function useAssetDetail(
  options: UseAssetDetailOptions
): AssetDetailView {
  const { assetId, items, onNavigate, hasMore = false, loadMore } = options;

  const [snapshot, setSnapshot] = useState<DetailSnapshot | null>(null);
  const [loadingNext, setLoadingNext] = useState(false);

  /*
   * 翻页上下文的镜像。渲染期写 ref 会被 lint 拦(那也确实是错的 —— 渲染可能
   * 被丢弃),所以在无依赖数组的 effect 里更新:每次提交后同步一次,而事件
   * 回调总是跑在提交之后,读到的必然是最新一帧。
   */
  const navRef = useRef<AssetDetailNav>({
    assetId,
    items,
    onNavigate,
    hasMore,
    loadMore,
  });
  useEffect(() => {
    navRef.current = { assetId, items, onNavigate, hasMore, loadMore };
  });

  /*
   * `loadingNext` 的 ref 副本。`goNext` 的依赖数组是空的(它必须引用稳定 ——
   * 会被挂到 `DialogContent` 的 onKeyDown 和 memo 过的按钮上),读不到 state,
   * 而这道闸必须在**同一个 tick 内**生效:连点两下 `›` 的第二下发生在
   * `setLoadingNext(true)` 提交之前,只靠 state 判会叠出两次 loadMore。
   */
  const loadingNextRef = useRef(false);

  useEffect(() => {
    if (assetId === null) return;

    let cancelled = false;
    const controller = new AbortController();
    // 手写 timer 而不是 `AbortSignal.any([controller.signal,
    // AbortSignal.timeout(ms)])`:这里既要超时又要在切资产时主动中止,而
    // `AbortSignal.any` 在 jsdom / 老 Safari 上不一定有,为一行便利换一类
    // 「只在某些环境里挂」的故障不划算。
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    void (async () => {
      try {
        const response = await fetch(
          `/api/assets/${encodeURIComponent(assetId)}`,
          { cache: 'no-store', signal: controller.signal }
        );
        if (cancelled) return;

        // 401 / 404 都不是「读取失败」:前者该显示登录 CTA,后者说明这条资产
        if (response.status === 401) {
          setSnapshot({
            assetId,
            detail: null,
            error: null,
            notFound: false,
            unauthenticated: true,
          });
          return;
        }
        if (response.status === 404) {
          setSnapshot({
            assetId,
            detail: null,
            error: null,
            notFound: true,
            unauthenticated: false,
          });
          return;
        }

        const payload: unknown = await response.json();
        if (cancelled) return;

        const parsed = DetailEnvelope.safeParse(payload);
        setSnapshot({
          assetId,
          detail: parsed.success ? parsed.data.data : null,
          error: parsed.success ? null : FETCH_ERROR_MESSAGE,
          notFound: false,
          unauthenticated: false,
        });
      } catch {
        // abort 也会走到这里,但那时 `cancelled` 必为 true —— 中止一跳不该在
        // 界面上留下一条错误。
        if (!cancelled) {
          setSnapshot({
            assetId,
            detail: null,
            error: FETCH_ERROR_MESSAGE,
            notFound: false,
            unauthenticated: false,
          });
        }
      } finally {
        clearTimeout(timer);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [assetId]);

  const goPrev = useCallback(() => {
    const nav = navRef.current;
    const at = indexOfAsset(nav.items, nav.assetId);
    const previous: AssetLibraryItem | undefined =
      at > 0 ? nav.items[at - 1] : undefined;
    if (previous !== undefined) nav.onNavigate(previous.id);
  }, []);

  const goNext = useCallback(() => {
    const nav = navRef.current;
    const at = indexOfAsset(nav.items, nav.assetId);
    // 深链且列表还没到手(at < 0):没有序可翻,直接空转。
    const next: AssetLibraryItem | undefined =
      at >= 0 ? nav.items[at + 1] : undefined;
    if (next !== undefined) {
      nav.onNavigate(next.id);
      return;
    }
    if (at < 0 || !nav.hasMore || nav.loadMore === undefined) return;
    if (loadingNextRef.current) return;

    const from = nav.assetId;
    const load = nav.loadMore;
    loadingNextRef.current = true;
    setLoadingNext(true);

    void (async () => {
      try {
        const added = await load();
        const latest = navRef.current;
        // 续页期间用户可能按了 `‹` 或直接关掉弹层 —— 那就别把他拽到下一条去。
        if (latest.assetId !== from) return;
        /*
         * 落点从**续页之后**的列表重算,`added` 只作兜底:这期间别处的整页
         * 重取可能已经换掉了一整页,那时 `added[0]` 未必还接在当前项后面。
         */
        const settledAt = indexOfAsset(latest.items, from);
        const arrived: AssetLibraryItem | undefined =
          settledAt >= 0 ? latest.items[settledAt + 1] : undefined;
        const fallback: string | undefined =
          added.length > 0 ? added[0] : undefined;
        const targetId = arrived?.id ?? fallback;
        // 到底了(整页都是重复行、或续页失败)就停在原地:`hasMore` 会随之
        // 转 false,`›` 下一帧自然置灰。
        if (targetId !== undefined) latest.onNavigate(targetId);
      } finally {
        loadingNextRef.current = false;
        setLoadingNext(false);
      }
    })();
  }, []);

  /*
   * 以下全是渲染期派生 —— 一个 effect 里的 setState 都没有。「切资产时旧
   * references 立刻消失」「失败时 loading 立刻落下」都是同一次渲染的结果,
   * 而不是下一帧才追上的清理动作。
   */
  const current =
    snapshot !== null && snapshot.assetId === assetId ? snapshot : null;
  const detail = current?.detail ?? null;

  const index = indexOfAsset(items, assetId);
  const listItem: AssetLibraryItem | null = index >= 0 ? items[index] : null;
  // 列表项优先(带乐观补丁),detail.item 只在深链时兜底。见头注 §一。
  const item = listItem ?? detail?.item ?? null;

  return {
    item,
    settings: detail?.settings ?? null,
    // `?? null` 不会把 `[]` 变成 null(空数组不是 nullish)—— 三态在这里原样过。
    references: detail?.references ?? null,
    detailLoaded: detail !== null,
    skeleton: assetId !== null && current === null && item === null,
    loading: assetId !== null && current === null,
    error: current?.error ?? null,
    notFound: current?.notFound ?? false,
    unauthenticated: current?.unauthenticated ?? false,
    index,
    total: items.length,
    canPrev: index > 0,
    canNext:
      index >= 0 &&
      !loadingNext &&
      (index < items.length - 1 || (hasMore && loadMore !== undefined)),
    loadingNext,
    goPrev,
    goNext,
  };
}
