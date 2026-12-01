'use client';

/**
 * 故事级资源库的数据环(第三批)—— `GET /api/director/stories/[id]/resources`。
 *
 * 增量推;我们没有那条资源事件流,所以**只在还有在途条目时轮询**:
 * 全都终态就停,面板不会在空闲时一直打后端。
 *
 * 新文件(本簇独有,无人共用)。放在 blocks/director 下与其它 `use-*`
 * 并列 —— 取数不该塞进 UI 组件文件里。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import type {
  DirectorResourceKind,
  DirectorStoryResource,
} from '@/shared/contracts/director';
import {
  isUserSignalLive,
  onUserSignal,
} from '@/shared/lib/user-signal-socket';

interface Envelope<T> {
  success: boolean;
  data?: T;
}

async function call<T = unknown>(
  url: string,
  init?: RequestInit
): Promise<T | null> {
  try {
    const res = await fetch(url, init);
    const payload = (await res.json()) as Envelope<T>;
    if (!payload.success) return null;
    return (payload.data ?? ({} as T)) as T;
  } catch {
    return null;
  }
}

/** 还在跑的条目多久探一次(与追单格 LiveGenerationCell 同量级)。 */
const POLL_MS = 4_000;
/**
 * 用户信号通道开着时(user-signal-socket.ts),在途条目的终态由 `jobs` 信号
 * 立刻送达,轮询只剩兜底:距上次重拉不到这么久就跳过这一拍。
 */
const LIVE_FALLBACK_MS = 30_000;
/** 一串信号(一棒结好几单)合并成一次重拉。 */
const SIGNAL_DEBOUNCE_MS = 400;

/**
 * 「故事的产出可能变了,重拉」。编辑器壳(`director-editor-shell.tsx`)在它
 * 那只 `reloadAll` 里派发 —— agent 回合中每 6s、回合收尾、以及终态事件落地
 * 时各一次。
 *
 * 为什么要广播而不是把 `reload` 逐层传上去:这只 hook 挂在右面板与资产抽屉
 * 里,两处都随 tab 挂载/卸载,钻上去的回调会反复失效;而下面那只 4s 轮询
 * **只在列表里已经有在途条目时**才转,agent 新起的第一单在列表里还不存在,
 * 光靠它看不见(J-3 的同一种「数据落库了、前端不重拉」)。
 */
export const DIRECTOR_RESOURCES_INVALIDATED = 'director:resources-invalidated';

export interface DirectorResourcesApi {
  resources: DirectorStoryResource[];
  isLoading: boolean;
  reload: () => Promise<void>;
  /** 失败行的 Retry:成功返回新 jobId(并已整刷一次)。 */
  retry: (jobId: string) => Promise<string | null>;
}

export function useDirectorStoryResources(
  storyId: string | null,
  kinds: readonly DirectorResourceKind[],
  enabled = true
): DirectorResourcesApi {
  const [resources, setResources] = useState<DirectorStoryResource[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(storyId) && enabled);
  const aliveRef = useRef(true);
  const lastReloadRef = useRef(0);
  /* 依赖里放数组会每帧新引用 → useCallback 恒失效 → 轮询变成死循环。 */
  const kindsKey = kinds.join(',');

  const reload = useCallback(async () => {
    if (!storyId) {
      setResources([]);
      setIsLoading(false);
      return;
    }
    lastReloadRef.current = Date.now();
    const query = kindsKey
      ? `?resourceType=${encodeURIComponent(kindsKey)}`
      : '';
    const data = await call<{ items: DirectorStoryResource[] }>(
      `/api/director/stories/${storyId}/resources${query}`
    );
    if (!aliveRef.current) return;
    /* 拉失败不清屏:编辑器不为一次网络抖动把素材池抹空。 */
    if (data?.items) setResources(data.items);
    setIsLoading(false);
  }, [storyId, kindsKey]);

  useEffect(() => {
    aliveRef.current = true;
    if (enabled) {
      /* 面板是按 tab 开关的:开的那一刻要进骨架态,不能先闪一下空态。 */
      setIsLoading(true);
      void reload();
    }
    return () => {
      aliveRef.current = false;
    };
  }, [enabled, reload]);

  /*
   * 有在途条目才轮询;全终态就把定时器撤掉 —— 这一条查询在服务端要打
   * 五六次库,空闲时每四秒来一发是白烧。后台标签页也不打(浏览器会把
   * 定时器压到秒级以上,醒来还会补一串积压的请求)。
   */
  const hasPending = resources.some(
    (item) => item.status === 'pending' || item.status === 'processing'
  );
  useEffect(() => {
    if (!enabled || !storyId || !hasPending) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (
        isUserSignalLive() &&
        Date.now() - lastReloadRef.current < LIVE_FALLBACK_MS
      ) {
        return;
      }
      void reload();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, storyId, hasPending, reload]);

  /* 受理 / 结算信号:新起的单与在途单的终态都立刻可见(含列表里还没有的
     第一单 —— 这正是 4s 轮询覆盖不到的那一类)。 */
  useEffect(() => {
    if (!enabled || !storyId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = onUserSignal(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void reload();
      }, SIGNAL_DEBOUNCE_MS);
    }, ['jobs']);
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [enabled, storyId, reload]);

  /* 壳广播「产出变了」时立刻重拉(见 DIRECTOR_RESOURCES_INVALIDATED)。 */
  useEffect(() => {
    if (!enabled || !storyId) return;
    const onInvalidate = () => void reload();
    window.addEventListener(DIRECTOR_RESOURCES_INVALIDATED, onInvalidate);
    return () =>
      window.removeEventListener(DIRECTOR_RESOURCES_INVALIDATED, onInvalidate);
  }, [enabled, storyId, reload]);

  const retry = useCallback(
    async (jobId: string) => {
      if (!storyId) return null;
      const data = await call<{ jobId: string }>(
        `/api/director/stories/${storyId}/resources`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'retry', jobId }),
        }
      );
      if (data?.jobId) await reload();
      return data?.jobId ?? null;
    },
    [storyId, reload]
  );

  return { resources, isLoading, reload, retry };
}
