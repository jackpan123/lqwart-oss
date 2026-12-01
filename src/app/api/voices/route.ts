/**
 * /api/voices —— 用户音色库(My Voice)的读写面。迁移 0042。
 *
 * 形状与纪律照 /api/pinned-tools:handler 自己鉴权,WHERE owner_id 即越权闸
 * (没有跨用户资源 id 面)。行的**产生**不在这里 —— voice-clone / design-voice
 * 的 job 成功时由 platform-executor 写入(engine.ts),这里只有四个用户动作:
 *
 *   GET    ?jobIds=a,b,c   列音色(缺省只列 saved;带 jobIds 时反查那批 job
 *                          的行,含 preview —— Design a voice 弹窗轮询用)
 *   PATCH  {id,name,save?} save=true: preview→saved+命名;否则纯改名
 *   DELETE {id}            删行(不回收供应商侧音色)
 */
import { z } from 'zod';

import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getSignUser } from '@/shared/models/user';
import {
  deleteUserVoice,
  listUserVoices,
  renameUserVoice,
  saveUserVoice,
  UserVoiceInUseError,
} from '@/shared/models/user-voices';

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const url = new URL(request.url);
    const jobIdsParam = url.searchParams.get('jobIds');
    const jobIds = jobIdsParam
      ? jobIdsParam.split(',').filter(Boolean).slice(0, 20)
      : undefined;
    return itemJson(
      await listUserVoices(user.id, jobIds?.length ? { jobIds } : undefined)
    );
  } catch (err) {
    console.error('[api/voices] read failed', err);
    return errorJson('internal', 'voices read failed');
  }
}

const PatchBody = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  save: z.boolean().optional(),
});

export async function PATCH(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = PatchBody.safeParse(raw);
    if (!parsed.success) return errorJson('validation', 'invalid voice patch');
    const { id, name, save } = parsed.data;
    const row = save
      ? await saveUserVoice(user.id, id, name)
      : await renameUserVoice(user.id, id, name);
    if (!row) return errorJson('validation', 'voice not found');
    return itemJson(row);
  } catch (err) {
    console.error('[api/voices] patch failed', err);
    return errorJson('internal', 'voice update failed');
  }
}

const DeleteBody = z.object({ id: z.string().min(1) });

export async function DELETE(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = DeleteBody.safeParse(raw);
    if (!parsed.success) return errorJson('validation', 'invalid voice delete');
    return itemJson({
      deleted: await deleteUserVoice(user.id, parsed.data.id),
    });
  } catch (err) {
    if (
      err instanceof UserVoiceInUseError ||
      (err as { cause?: { code?: string } })?.cause?.code === '23503'
    ) {
      return errorJson('conflict', new UserVoiceInUseError().message);
    }
    console.error('[api/voices] delete failed', err);
    return errorJson('internal', 'voice delete failed');
  }
}
