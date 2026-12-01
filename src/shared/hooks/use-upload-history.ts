/**
 * useUploadHistory —— 上传历史取数 hook(Image History 弹层「Uploads」页签)。
 *
 * 与 useAssetLibrary 同一套家法(手写 fetch、AbortSignal 超时、信封校验、
 * 不引 SWR/react-query),但刻意小一个数量级:这里没有筛选维、没有乐观补丁、
 * 没有跨页水位线,一个 reducer 状态机是杀鸡用牛刀。
 *
 * `enabled` 门:弹层打开且切到 Uploads 页签才发第一次请求 —— 三个页签共存
 * 于一个弹层,Creations 用户占绝大多数,不该为他们白拉一份上传历史。
 * `markStale()` 给上传动作用:已加载过的列表被标脏后,下次 enabled 时重拉
 * (正在 Uploads 页签上传则立即重拉)。
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  UploadHistoryPage,
  type UploadHistoryItem,
} from '@/shared/contracts/upload-history';
import { itemEnvelope } from '@/shared/contracts/http-envelope';

const PageEnvelope = itemEnvelope(UploadHistoryPage);

/** 与 useAssetLibrary 同值:后端挂掉时前端要收敛到错误态,不是永远转圈。 */
const REQUEST_TIMEOUT_MS = 15_000;

/** 与资产库读面同一句,两个页签的失败长同一张脸。 */
const FETCH_ERROR_MESSAGE = '资产读取失败';

export interface UploadHistoryView {
  items: UploadHistoryItem[];
  /** 首次加载中(还没有任何可渲染数据)。 */
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  unauthenticated: boolean;
  hasMore: boolean;
  loadMore: () => Promise<void>;
  refresh: () => Promise<void>;
  /** 上传成功后调用:已加载的列表下次 enabled 时重拉(当前正 enabled 则立即)。 */
  markStale: () => void;
}

interface FetchOutcome {
  page: UploadHistoryPage | null;
  unauthenticated: boolean;
}

async function fetchPage(cursor: string | null): Promise<FetchOutcome> {
  try {
    const search = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const response = await fetch(`/api/assets/uploads${search}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 401) return { page: null, unauthenticated: true };
    const payload: unknown = await response.json();
    const parsed = PageEnvelope.safeParse(payload);
    return { page: parsed.success ? parsed.data.data : null, unauthenticated: false };
  } catch {
    return { page: null, unauthenticated: false };
  }
}

export function useUploadHistory(enabled: boolean): UploadHistoryView {
  const [items, setItems] = useState<UploadHistoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [stale, setStale] = useState(false);

  /*
   * 竞态防护:递增序号,只有「最后发出的那次」允许落地写 state。
   * 场景真实存在 —— 上传后的 markStale 重拉与用户手速翻页可以同时在飞。
   */
  const requestSeqRef = useRef(0);

  const loadFirstPage = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    const { page, unauthenticated: unauth } = await fetchPage(null);
    if (seq !== requestSeqRef.current) return;
    setLoading(false);
    setUnauthenticated(unauth);
    if (unauth) return;
    if (!page) {
      setError(FETCH_ERROR_MESSAGE);
      return;
    }
    setItems(page.items);
    setNextCursor(page.nextCursor);
    setLoaded(true);
    setStale(false);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (loaded && !stale) return;
    void loadFirstPage();
  }, [enabled, loaded, stale, loadFirstPage]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading || loadingMore) return;
    const seq = ++requestSeqRef.current;
    setLoadingMore(true);
    const { page } = await fetchPage(nextCursor);
    if (seq !== requestSeqRef.current) return;
    setLoadingMore(false);
    if (!page) {
      setError(FETCH_ERROR_MESSAGE);
      return;
    }
    /*
     * 翻页边界的 id 去重:markStale 重拉把新上传插到首页后,老游标指向的行
     * 可能已经出现在手上,直接 append 会渲染两个同 key 的格子。
     */
    setItems((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      return [...prev, ...page.items.filter((item) => !seen.has(item.id))];
    });
    setNextCursor(page.nextCursor);
  }, [nextCursor, loading, loadingMore]);

  const markStale = useCallback(() => setStale(true), []);

  return {
    items,
    loading: loading && !loaded,
    loadingMore,
    error,
    unauthenticated,
    hasMore: nextCursor !== null,
    loadMore,
    refresh: loadFirstPage,
    markStale,
  };
}
