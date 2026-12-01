/**
 * useAssetSelection —— 资产库的多选态(卡片复选框 / 月份组头「全选本组」/ 批量条)。
 *
 * 单独成 hook 而不是在组件里放一个 `useState<Set<string>>`,只为把一条不变量
 * 收在一处:**选中集合永远只属于当前这一份筛选**。今天 `asset-library.tsx:62`
 * 那个 Set 压根不知道筛选的存在 —— 切一下 kind,批量条继续用旧 id 计数,而
 * 那些资产已经不在屏幕上了;此时点「删除」,`POST /api/assets/batch` 收到的是
 * 用户根本看不见的 id,而端点是照单执行的(它只认显式 id,不做任何可见性推断)。
 * 所以这不是计数不准的小事,是会真删错东西。
 *
 * 不进 `AssetLibraryContext`(方案 §3.5):它是整个资产库里变得最频繁的一份
 * 状态,进 context 等于每勾一下就把全部卡片重渲一遍。卡片仍收原始
 * `selected: boolean`,组头自己拿 `selected` 这个 Set 现算 all/indeterminate。
 *
 * ## 「全选」的真实语义:只选**已加载**的条目(loaded-only,方案 §3.4)
 *
 * 跨页全选是假的 —— 本 hook 手上只有已经拉下来的那些 id,再无第二个来源。
 * 服务端谓词全选被否掉(一个拼错的谓词就能清空用户整个库,且谓词与用户所见
 * 三条诚实性要求,T8 写可访问名/文案时按这一段对齐:
 *
 * 1. 组头复选框的可访问名是 `Select ${n} loaded in ${label}`(可见文案仍是
 *    `July`,几何零变化);半选态要补 `indeterminate`。
 *    相等。端点只收显式 id,绝不隐式扩展成「符合当前筛选的全部」。
 * 3. `hasMore` 时批量条多一条出口 `Load the rest to select`:
 *    `setMany(await loadUntil(), true)` —— 翻页返回的 id 一次性加进来,到顶
 *    (10 页 / 300 条)由调用方 toast 说明「只选到了前 300 条」。诚实优于假装
 *    全选。同时删掉今天那句 `Hold shift or drag a box to pick several at once`:
 *    shift 连选本轮不接(见下面的 `selectRange`),留着就是宣传不存在的能力。
 *
 * ## 为什么把 filterKey 存进 state,而不是拿 effect 去清
 *
 * effect 清空要晚一次提交。就在那一帧里,批量条显示的是旧计数、按钮点下去发的
 * 是旧 id —— 正是上面那条「删错东西」的窗口,只是窄一点。这里改成**渲染期按 key
 * 派生**:key 对不上直接读成空集,于是「不可见的 id 参与计数」在物理上连一帧都
 * 不存在。派生之后再顺手把 state 归一化一次(见下面那句渲染期 setState),否则
 * 来回切筛选(A→B→A)会把 A 那批旧选择原样复活 —— 用户明明看着它被清空过,
 * 而且这期间在 B 下删掉的资产也可能还在那个集合里。
 *
 * `filterKey` 传 `useAssetLibrary().filterKey`(= 查询串),它带的是**去抖后**的
 * `q`,所以搜索框打字中途不会反复清空选择。
 */
'use client';

import { useCallback, useMemo, useState } from 'react';

/**
 * 空集合。模块级共享引用 —— 安全的前提是**本文件从不原地改 Set**:每条写路径
 * 都先 `new Set(current)` 复制(与 asset-library-reducer.ts 里两个空 Map 同一条
 * 不变量)。这条一破,一个资产库实例的选中项会串到另一个实例上。
 */
const EMPTY_IDS: ReadonlySet<string> = new Set();
const NO_IDS: readonly string[] = Object.freeze([]);

interface SelectionState {
  /** 这份选择属于哪一份筛选。与当前 filterKey 不等 ⇒ 整份作废。 */
  readonly key: string;
  readonly ids: ReadonlySet<string>;
}

export interface AssetSelection {
  /**
   * 选中集合。卡片用 `selected.has(id)`,组头用它算 all / indeterminate ——
   * O(1) 命中,而不是每张卡片都去 `ids.includes()` 扫一遍数组。
   *
   * `ReadonlySet` 是刻意的:调用方 `.add()` 一下能改到值但改不到 React,
   * 屏幕不会更新,而下一次真正的 setState 又会把这次「生效过」的勾选抹掉。
   */
  readonly selected: ReadonlySet<string>;
  /** 选中数 = 批量条那行 `N items selected`。它与 `ids.length` 恒等。 */
  readonly size: number;
  /**
   * 选中 id,喂给 `mutations.setFavorite/setHidden/setLabel/setFolder`。
   *
   * 序是**选中先后序**(Set 插入序)而不是网格序 —— 批量端点按入参序回
   * `applied`,而 UI 上没有任何东西依赖这个顺序。同一份选择返回同一个数组
   * 引用,所以放进 `useEffect`/`useMemo` 的依赖里不会每帧都变。
   */
  readonly ids: readonly string[];
  /** 单卡复选框:在选中/未选中之间翻转一个 id。 */
  toggle: (assetId: string) => void;
  /**
   * 批量置为**绝对目标态**(不是逐个翻转)。三处调用方共用:
   * 组头「全选本组」`setMany(groupIds, !allSelected)`、
   * `Load the rest to select` 的 `setMany(newIds, true)`、
   * 以及**删除成功后**把那批 id 移出 `setMany(deletedIds, false)`。
   *
   * 给目标态而不是 toggle:组头是个复选框,半选的组再逐个翻转会变成它自己的
   * 反相 —— 用户点的是「全选本组」,拿到的却是「反选本组」。
   * 只并/只减,不替换:勾一个组不会清掉别的组已选中的项。
   */
  setMany: (assetIds: readonly string[], selected: boolean) => void;
  /** 清空(批量条的 ✕)。删除/移动完成后是否要清由调用方决定,这里不自作主张。 */
  clear: () => void;
  /**
   * shift 连选的**扩展位** —— 本轮 UI 不接,形状先留好(方案 §「已知取舍」)。
   * 接的时候只需在卡片 onClick 里读 `event.shiftKey` 并自己记住 anchor,
   * 数据结构一处不改。
   *
   * `orderedIds` 是**调用时**传的当前线性顺序(网格已有:月份分组拍平后的
   * id 序),不是 hook 的入参:这个顺序每翻一页、每次乐观投影都会变,存进 ref
   * 就可能拿一份用户已经看不到的顺序去算区间。传参那一刻的顺序 = 用户按下
   * shift 时屏幕上的顺序,而且 hook 因此不必知道 grid 的存在。
   *
   * 语义:闭区间 [anchor, target] **加选**(不清空别处,与浏览器/文件管理器
   * 的 shift 一致);anchor 在 target 之后也成立(min/max 归一);anchor 已被
   * 筛掉或还没加载时退化成只选 target —— 用户按了 shift 总得有反馈。
   */
  selectRange: (
    anchorId: string,
    targetId: string,
    orderedIds: readonly string[]
  ) => void;
}

export function useAssetSelection(filterKey: string): AssetSelection {
  const [state, setState] = useState<SelectionState>(() => ({
    key: filterKey,
    ids: EMPTY_IDS,
  }));

  // 渲染期派生:key 对不上就是空集。清空因此不欠任何一帧。
  const selected = state.key === filterKey ? state.ids : EMPTY_IDS;

  if (state.key !== filterKey) {
    /*
     * 渲染期归一化(React 官方的「筛选变了就重置状态」写法)。上面那行已经
     * 保证本帧读到的是空集,这一次 setState 只是把作废的那份**真的丢掉**:
     * 否则 A→B→A 会让 A 的旧选择复活。React 会立刻用新 state 重跑这次渲染
     * 并丢弃本次输出,而条件在重跑时必为 false,不会循环。
     */
    setState({ key: filterKey, ids: EMPTY_IDS });
  }

  /**
   * 所有写路径的唯一入口。函数式更新里**再判一次 key**:上面那次归一化与本次
   * 点击可能落在同一批更新里,不重判就会拿作废的集合当基线。
   */
  const update = useCallback(
    (mutate: (current: ReadonlySet<string>) => ReadonlySet<string>) => {
      setState((previous) => {
        const sameKey = previous.key === filterKey;
        const current = sameKey ? previous.ids : EMPTY_IDS;
        const next = mutate(current);
        // 一条都没变且 key 也没错 ⇒ 原样返回,不制造无效重渲染
        // (勾一个已经勾上的组头是最常见的一次)。
        if (next === current && sameKey) return previous;
        return { key: filterKey, ids: next };
      });
    },
    [filterKey]
  );

  const toggle = useCallback(
    (assetId: string) => {
      update((current) => {
        const next = new Set(current);
        if (next.has(assetId)) next.delete(assetId);
        else next.add(assetId);
        return next;
      });
    },
    [update]
  );

  const setMany = useCallback(
    (assetIds: readonly string[], value: boolean) => {
      update((current) => {
        let next: Set<string> | null = null;
        for (const assetId of assetIds) {
          // 已经是目标态的跳过 —— 于是「全选一个本来就全选中的组」不会新建
          // Set,返回同一引用,整屏卡片零重渲。入参里的重复 id 也顺带无害。
          if (current.has(assetId) === value) continue;
          next ??= new Set(current);
          if (value) next.add(assetId);
          else next.delete(assetId);
        }
        return next ?? current;
      });
    },
    [update]
  );

  const clear = useCallback(() => {
    update(() => EMPTY_IDS);
  }, [update]);

  const selectRange = useCallback(
    (anchorId: string, targetId: string, orderedIds: readonly string[]) => {
      const target = orderedIds.indexOf(targetId);
      // 目标都不在这份顺序里 ⇒ 调用方传的顺序不是当前网格的,宁可不动。
      if (target < 0) return;
      const anchor = orderedIds.indexOf(anchorId);
      setMany(
        anchor < 0
          ? [targetId]
          : orderedIds.slice(
              Math.min(anchor, target),
              Math.max(anchor, target) + 1
            ),
        true
      );
    },
    [setMany]
  );

  const ids = useMemo(
    () => (selected.size === 0 ? NO_IDS : [...selected]),
    [selected]
  );

  /*
   * 整个返回对象也 memo 掉:调用方(批量条、`Load the rest to select` 的
   * 异步回调)常把 `selection` 整个放进依赖数组,不 memo 的话那些 effect
   * 每帧都会重跑。
   */
  return useMemo(
    () => ({
      selected,
      size: selected.size,
      ids,
      toggle,
      setMany,
      clear,
      selectRange,
    }),
    [selected, ids, toggle, setMany, clear, selectRange]
  );
}
