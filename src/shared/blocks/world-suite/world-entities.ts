'use client';

/**
 * World 实体(creative_entity kind='world')的客户端读写 + 断线 reconcile。
 *
 * 写入方是前端闭环(0044 迁移头注):pano job 完成 → create draft;
 * create-3d-world 提交 → patch building;scene job 完成 → patch ready。
 * 用户中途关页的兜底在 `reconcileWorlds`:读到 building 的实体就拿
 * sceneJobId 复查一次 /api/jobs/{id},终态则补 PATCH —— 库视图每次打开
 * 都会跑一遍,孤儿态活不过下一次浏览。
 */

import {
  CreativeEntity,
  CreativeEntityList,
} from '@/shared/contracts/creative-entities';
import { mapKernelState } from '@/shared/lib/job-status-map';

export type WorldEntity = CreativeEntity;

export async function listWorlds(): Promise<WorldEntity[]> {
  const res = await fetch('/api/creative-entities?kind=world', {
    cache: 'no-store',
  });
  const payload = (await res.json()) as { data?: unknown };
  const parsed = CreativeEntityList.safeParse(payload?.data);
  return parsed.success ? parsed.data.entities : [];
}

export async function createWorldDraft(input: {
  name: string;
  description?: string;
  panoUrl: string;
  panoR2Key: string;
  panoJobId: string;
}): Promise<WorldEntity | null> {
  const res = await fetch('/api/creative-entities', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: 'world',
      name: input.name,
      ...(input.description ? { description: input.description } : {}),
      refs: [input.panoUrl],
      thumbUrl: input.panoUrl,
      world: {
        status: 'draft',
        panoR2Key: input.panoR2Key,
        panoJobId: input.panoJobId,
      },
    }),
  });
  const payload = (await res.json()) as { data?: unknown };
  const parsed = CreativeEntity.safeParse(payload?.data);
  return parsed.success ? parsed.data : null;
}

export async function patchWorld(
  id: string,
  patch: {
    name?: string;
    refs?: string[];
    thumbUrl?: string;
    world?: {
      status?: 'draft' | 'building' | 'ready';
      panoR2Key?: string;
      sceneR2Key?: string;
      sceneContentType?: string;
      panoJobId?: string;
      sceneJobId?: string;
    };
  }
): Promise<WorldEntity | null> {
  const res = await fetch(`/api/creative-entities/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const payload = (await res.json()) as { data?: unknown };
  const parsed = CreativeEntity.safeParse(payload?.data);
  return parsed.success ? parsed.data : null;
}

/**
 * building 实体的断线补账。返回补完后的列表(没有 building 的原样返回)。
 * 失败的 3D job → 退回 draft(pano 还在,用户可以重来;钱由内核退款线保障)。
 */
export async function reconcileWorlds(
  worlds: WorldEntity[]
): Promise<WorldEntity[]> {
  const pending = worlds.filter(
    (w) => w.world?.status === 'building' && w.world.sceneJobId
  );
  if (pending.length === 0) return worlds;

  const updates = new Map<string, WorldEntity>();
  await Promise.all(
    pending.map(async (w) => {
      try {
        const res = await fetch(
          `/api/jobs/${encodeURIComponent(w.world!.sceneJobId!)}`,
          { cache: 'no-store' }
        );
        const payload = (await res.json()) as {
          data?: { state?: string; assetRefs?: string[] };
        };
        const state = payload?.data?.state;
        if (!state) return;
        const status = mapKernelState(state);
        if (status === 'completed') {
          const sceneKey = payload.data?.assetRefs?.[0];
          const patched = await patchWorld(w.id, {
            world: {
              status: 'ready',
              ...(sceneKey ? { sceneR2Key: sceneKey } : {}),
            },
          });
          if (patched) updates.set(w.id, patched);
        } else if (status === 'failed') {
          const patched = await patchWorld(w.id, {
            world: { status: 'draft' },
          });
          if (patched) updates.set(w.id, patched);
        }
      } catch {
        // 复查失败:保持 building,下次打开再试。
      }
    })
  );
  if (updates.size === 0) return worlds;
  return worlds.map((w) => updates.get(w.id) ?? w);
}

/**
 * Take Shot 免费档(enhance 关 + 无描述 + 仅截帧)的兑现:截帧**直接进资产库**
 * (`POST /api/assets/upload`,media_asset source='upload'),不提交 job、不扣分
 *
 * 已知取舍:免 AI 的裸截帧没有 job,也就没有 toolParams.worldId 归属标,
 * 不会出现在按世界归组的 Shots 相册接口里(那条链按 job.input 归组)——
 * 会话内的 Shots 面板照常显示它,资产库里也在。
 */
export async function saveShotToLibrary(blob: Blob): Promise<string | null> {
  const form = new FormData();
  form.append(
    'files',
    new File([blob], `world-shot-${Date.now()}.png`, { type: 'image/png' })
  );
  try {
    const res = await fetch('/api/assets/upload', {
      method: 'POST',
      body: form,
    });
    const payload = (await res.json()) as {
      data?: { items?: { url?: string }[] };
    };
    const url = payload?.data?.items?.[0]?.url;
    return typeof url === 'string' && url ? url : null;
  } catch {
    return null;
  }
}

/** 上传一张画布截帧(dataURL)→ 桶内公开 URL。 */
export async function uploadShotCapture(blob: Blob): Promise<string | null> {
  const form = new FormData();
  form.append(
    'files',
    new File([blob], `world-shot-${Date.now()}.png`, { type: 'image/png' })
  );
  try {
    const res = await fetch('/api/storage/upload-image', {
      method: 'POST',
      body: form,
    });
    const payload = (await res.json()) as {
      data?: { urls?: string[] };
    };
    return payload?.data?.urls?.[0] ?? null;
  } catch {
    return null;
  }
}
