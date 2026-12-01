'use client';

/**
 * 故事绑定的角色 / 世界 / 物件(批④,0062):编辑器右栏 Characters & World
 * 的数据环。写后拿服务端返回的全量列表回灌(与 board 环同一套「写完整刷」
 * 哲学),不做本地拼接 —— 少一处会漂的真相。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import type { CreativeEntity } from '@/shared/contracts/creative-entities';

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

type EntityList = { entities: CreativeEntity[] };

export function notifyStoryEntitiesChanged(storyId: string) {
  window.dispatchEvent(
    new CustomEvent('director:entities-changed', { detail: { storyId } })
  );
}

export function useStoryEntities(storyId: string, enabled: boolean) {
  const [entities, setEntities] = useState<CreativeEntity[]>([]);
  const [loaded, setLoaded] = useState(false);
  const aliveRef = useRef(true);

  const apply = useCallback((payload: Envelope<EntityList>) => {
    if (!aliveRef.current) return false;
    if (!payload.success || !payload.data) return false;
    setEntities(payload.data.entities);
    return true;
  }, []);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/director/stories/${storyId}/entities`);
      apply((await res.json()) as Envelope<EntityList>);
    } catch {
      /* 读失败保持上一份 —— 右栏不该因为一次抖动清空。 */
    } finally {
      if (aliveRef.current) setLoaded(true);
    }
  }, [storyId, apply]);

  useEffect(() => {
    aliveRef.current = true;
    setEntities([]);
    setLoaded(false);
    if (enabled) void reload();
    return () => {
      aliveRef.current = false;
    };
  }, [enabled, reload]);

  useEffect(() => {
    if (!enabled) return;
    const changed = (event: Event) => {
      if (
        (event as CustomEvent<{ storyId: string }>).detail?.storyId === storyId
      )
        void reload();
    };
    window.addEventListener('director:entities-changed', changed);
    return () =>
      window.removeEventListener('director:entities-changed', changed);
  }, [enabled, storyId, reload]);

  const attach = useCallback(
    async (entityId: string) => {
      try {
        const res = await fetch(`/api/director/stories/${storyId}/entities`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ entityId }),
        });
        return apply((await res.json()) as Envelope<EntityList>);
      } catch {
        return false;
      }
    },
    [storyId, apply]
  );

  const detach = useCallback(
    async (entityId: string) => {
      try {
        const res = await fetch(
          `/api/director/stories/${storyId}/entities?entityId=${encodeURIComponent(entityId)}`,
          { method: 'DELETE' }
        );
        return apply((await res.json()) as Envelope<EntityList>);
      } catch {
        return false;
      }
    },
    [storyId, apply]
  );

  return { entities, loaded, reload, attach, detach };
}

export type StoryEntitiesApi = ReturnType<typeof useStoryEntities>;
