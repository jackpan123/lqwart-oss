'use client';

/**
 * 灵感墙的数据与滚动编排（0075）。
 *
 * 三件事：
 *  1. `useVisibleCategories` —— 品类清单来自 `/api/community/categories`，
 *     不再是前端常量：品类改名/停用/清空都不用改代码重新部署，且零帖的品类
 *     直接不出现（`publishedPostCount > 0` 是硬闸）。
 *  2. `useCommunityFeed` —— 单品类的游标翻页；`enabled` 是懒加载闸，段没进
 *     视口就一条请求都不发（九段一次拉完 = 九条并发请求 + 九段媒体齐抢带宽）。
 *  3. `useCategoryFeed` —— 胶囊行的行为：**胶囊是锚点跳转，不是筛选器**。
 *     点第 k 个胶囊 = 滚到第 k 段；哪个胶囊高亮由 IntersectionObserver 反推。
 *     跳转期间上一道闸屏蔽观察器回写，否则平滑滚动经过的每一段都会抢高亮，
 *     胶囊会一路闪到目的地。
 *
 * 滚动容器（观察器的 root）在运行时从段元素往上找第一个真正会滚的祖先，
 * 而不是写死某个组件的 ref —— 首页外壳到底谁持有滚动条，这一簇说了不算。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';

import type {
  CommunityCategory,
  CommunityFeedPage,
  CommunityPost,
  CommunitySurface,
} from '@/shared/contracts/community';

export const CATEGORY_SECTION_ID_PREFIX = 'category-';

export function categorySectionId(categoryId: string): string {
  return `${CATEGORY_SECTION_ID_PREFIX}${categoryId}`;
}

/* ── 品类清单 ─────────────────────────────────────────────────────────── */

/**
 * 进程内缓存：同一次会话里九段 + 胶囊行共用一份清单，别各拉各的。
 * 60s 过期与服务端的 s-maxage 同档。
 */
const CATEGORY_CACHE = new Map<
  string,
  { at: number; data: CommunityCategory[] }
>();
const CATEGORY_TTL_MS = 60_000;

export interface VisibleCategoriesState {
  categories: CommunityCategory[];
  isPending: boolean;
  isError: boolean;
}

export function useVisibleCategories(
  surface: CommunitySurface
): VisibleCategoriesState {
  const cached = CATEGORY_CACHE.get(surface);
  const fresh = cached && Date.now() - cached.at < CATEGORY_TTL_MS;
  const [categories, setCategories] = useState<CommunityCategory[]>(
    fresh ? cached.data : []
  );
  const [isPending, setIsPending] = useState(!fresh);
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    const hit = CATEGORY_CACHE.get(surface);
    if (hit && Date.now() - hit.at < CATEGORY_TTL_MS) {
      setCategories(hit.data);
      setIsPending(false);
      return;
    }
    let cancelled = false;
    setIsPending(true);
    (async () => {
      try {
        const res = await fetch(
          `/api/community/categories?surface=${encodeURIComponent(surface)}`
        );
        if (!res.ok) throw new Error(`categories ${res.status}`);
        const payload = (await res.json()) as { data?: CommunityCategory[] };
        const data = Array.isArray(payload.data) ? payload.data : [];
        CATEGORY_CACHE.set(surface, { at: Date.now(), data });
        if (!cancelled) {
          setCategories(data);
          setIsError(false);
        }
      } catch (err) {
        console.error('[director] community categories load failed', err);
        if (!cancelled) setIsError(true);
      } finally {
        if (!cancelled) setIsPending(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [surface]);

  return { categories, isPending, isError };
}

/* ── 单品类 feed ──────────────────────────────────────────────────────── */

export interface CommunityFeedState {
  items: CommunityPost[];
  isPending: boolean;
  isSuccess: boolean;
  isError: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => void;
}

export function useCommunityFeed({
  surface,
  categoryId,
  pageSize = 10,
  enabled = true,
}: {
  surface: CommunitySurface;
  categoryId?: string;
  pageSize?: number;
  enabled?: boolean;
}): CommunityFeedState {
  const [items, setItems] = useState<CommunityPost[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isPending, setIsPending] = useState(true);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isError, setIsError] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  /* 翻页请求在飞时不重复发（触底哨兵会连着触发好几次）。 */
  const inFlightRef = useRef(false);

  const fetchPage = useCallback(
    async (pageCursor: string | null, append: boolean) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (append) setIsLoadingMore(true);
      try {
        const params = new URLSearchParams({
          surface,
          pageSize: String(pageSize),
        });
        if (categoryId) params.set('category', categoryId);
        if (pageCursor) params.set('cursor', pageCursor);
        const res = await fetch(`/api/community/posts?${params.toString()}`);
        if (!res.ok) throw new Error(`posts ${res.status}`);
        const payload = (await res.json()) as CommunityFeedPage;
        const data = Array.isArray(payload.data) ? payload.data : [];
        setItems((prev) => (append ? [...prev, ...data] : data));
        setCursor(payload.pagination?.nextCursor ?? null);
        setHasMore(Boolean(payload.pagination?.hasMore));
        setIsSuccess(true);
        setIsError(false);
      } catch (err) {
        console.error('[director] community feed load failed', err);
        setIsError(true);
      } finally {
        inFlightRef.current = false;
        setIsPending(false);
        setIsLoadingMore(false);
      }
    },
    [surface, categoryId, pageSize]
  );

  useEffect(() => {
    if (!enabled) return;
    setIsPending(true);
    setIsSuccess(false);
    void fetchPage(null, false);
  }, [enabled, fetchPage]);

  const loadMore = useCallback(() => {
    if (!hasMore || !cursor || inFlightRef.current) return;
    void fetchPage(cursor, true);
  }, [cursor, fetchPage, hasMore]);

  return {
    items,
    isPending: enabled ? isPending : true,
    isSuccess,
    isError,
    hasMore,
    isLoadingMore,
    loadMore,
  };
}

/* ── 视口闸 ──────────────────────────────────────────────────────────── */

/**
 * 元素（曾经）进过视口。`once` 后永远为真 —— 段一旦拉过数据就不该因为滚出去
 * 又清空重拉。`rootMargin` 提前量让内容在真正露脸前就到位。
 */
export function useInViewport(
  ref: RefObject<Element | null>,
  { rootMargin = '0px', once = true }: { rootMargin?: string; once?: boolean } = {}
): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      /* 没有观察器（老浏览器 / 测试环境）就直接放行，宁可多拉也别白屏。 */
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            if (once) observer.disconnect();
          } else if (!once) {
            setVisible(false);
          }
        }
      },
      { root: findScrollRoot(node), rootMargin }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, rootMargin, once]);

  return visible;
}

/**
 * 往上找第一个真正会滚的祖先；找不到（页面滚在 window 上）返回 null，
 * IntersectionObserver 的 root 收 null 正是「视口」。
 */
export function findScrollRoot(node: Element | null): Element | null {
  let current = node?.parentElement ?? null;
  while (current && current !== document.body) {
    const { overflowY } = getComputedStyle(current);
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      current.scrollHeight > current.clientHeight
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

/* ── 胶囊 = 锚点跳转 ─────────────────────────────────────────────────── */

/** 观察器上边界的补偿：吸顶的标题+胶囊行大约这么高。 */
const STICKY_TOP_OFFSET_PX = 80;
/** 平滑滚动停下多久算「到了」；上限兜底（有些浏览器不发最后一个 scroll）。 */
const SETTLE_MS = 120;
const JUMP_TIMEOUT_MS = 700;

export interface CategoryFeedState {
  categories: CommunityCategory[];
  activeCategoryId: string;
  scrollToCategory: (categoryId: string) => void;
  isPending: boolean;
  isError: boolean;
}

export function useCategoryFeed(surface: CommunitySurface): CategoryFeedState {
  const { categories: all, isPending, isError } = useVisibleCategories(surface);
  /* 零帖的品类整条不出现 —— 胶囊点过去是一段空白比少一个胶囊更糟。 */
  const categories = useMemo(
    () => all.filter((category) => category.publishedPostCount > 0),
    [all]
  );

  const [active, setActive] = useState<string | null>(null);
  /* 跳转中的目标：不为 null 时观察器不回写高亮。 */
  const jumpTargetRef = useRef<string | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const scrollToCategory = useCallback((categoryId: string) => {
    cleanupRef.current?.();
    setActive(categoryId);
    jumpTargetRef.current = categoryId;

    const target = document.getElementById(categorySectionId(categoryId));
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });

    /* 类型取 EventTarget:Element 与 Window 的 addEventListener 是同一形状,
       但 TS 不给联合类型直接调用,取共同基类就没这问题。 */
    const scroller: EventTarget = findScrollRoot(target) ?? window;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    let hardTimer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      if (settleTimer) clearTimeout(settleTimer);
      if (hardTimer) clearTimeout(hardTimer);
      scroller.removeEventListener('scroll', onScroll);
      if (jumpTargetRef.current === categoryId) jumpTargetRef.current = null;
      cleanupRef.current = null;
    };
    const onScroll = () => {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(done, SETTLE_MS);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    hardTimer = setTimeout(done, JUMP_TIMEOUT_MS);
    cleanupRef.current = done;
  }, []);

  useEffect(() => () => cleanupRef.current?.(), []);

  const categoryKey = categories.map((category) => category.id).join(',');
  useEffect(() => {
    if (!categoryKey) return;
    const nodes = categoryKey
      .split(',')
      .map((id) => document.getElementById(categorySectionId(id)))
      .filter((node): node is HTMLElement => node !== null);
    if (nodes.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (jumpTargetRef.current !== null) return;
        const intersecting = entries.filter((entry) => entry.isIntersecting);
        if (intersecting.length === 0) return;
        /* 相交的里取最靠上那段 —— 屏幕上第一眼看到的就是它。 */
        const topmost = intersecting.reduce((a, b) =>
          a.boundingClientRect.top < b.boundingClientRect.top ? a : b
        );
        setActive(
          topmost.target.id.slice(CATEGORY_SECTION_ID_PREFIX.length)
        );
      },
      {
        root: findScrollRoot(nodes[0]),
        rootMargin: `-${STICKY_TOP_OFFSET_PX}px 0px -60% 0px`,
      }
    );
    for (const node of nodes) observer.observe(node);
    return () => observer.disconnect();
  }, [categoryKey]);

  const activeCategoryId =
    active && categories.some((category) => category.id === active)
      ? active
      : (categories[0]?.id ?? '');

  return { categories, activeCategoryId, scrollToCategory, isPending, isError };
}

/* ── 「Direct this」的跨页交接 ───────────────────────────────────────── */

/**
 * feed 页 / 帖子详情页上点「Direct this」时，首页 composer 不在同一棵树里，
 * 只能把种子放进 sessionStorage 再跳过去（与 director-kickoff.ts 同款理由：
 * 提示词太长，塞 URL 会被截断/乱码）。首页取走即删；5 分钟过期，免得陈年
 * 残留突然预填进一次无关的访问。
 *
 * 首页自身的卡不走这条路 —— 那里直接给回调（`onDirect`），零往返。
 */
export const DIRECTOR_FEED_SEED_KEY = 'lqwart:director:feed-seed';
const SEED_MAX_AGE_MS = 5 * 60_000;

export interface DirectorFeedSeed {
  prompt: string;
  references: string[];
}

export function stashDirectorFeedSeed(seed: DirectorFeedSeed): boolean {
  try {
    sessionStorage.setItem(
      DIRECTOR_FEED_SEED_KEY,
      JSON.stringify({ ...seed, at: Date.now() })
    );
    return true;
  } catch {
    return false;
  }
}

/** 取即删；坏掉/过期的顺手清理。 */
export function takeDirectorFeedSeed(): DirectorFeedSeed | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(DIRECTOR_FEED_SEED_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(DIRECTOR_FEED_SEED_KEY);
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<DirectorFeedSeed> & {
      at?: number;
    };
    if (typeof parsed.at === 'number' && Date.now() - parsed.at > SEED_MAX_AGE_MS) {
      return null;
    }
    if (typeof parsed.prompt !== 'string') return null;
    return {
      prompt: parsed.prompt,
      references: Array.isArray(parsed.references) ? parsed.references : [],
    };
  } catch {
    return null;
  }
}
