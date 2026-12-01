/**
 * user_voice 读写(Audio Suite 的 My Voice,迁移 0042)。
 *
 * 行由 platform-executor 在 job 成功时写入(engine.ts:voice-clone 直接
 * 'saved',design-voice 先 'preview'),这里只做用户侧的四个动作:列出已
 * 保存的、把预览转正(Save to Library)、改名、删除。全部 WHERE owner_id
 * 即鉴权(同 pinned-tools:没有跨用户资源 id 面)。
 *
 * previewUrl 读时拼(媒体域稳定 + key 含全路径,与资产库同一前提),不落库。
 */
import 'server-only';

import { and, desc, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  creativeEntity,
  creativeEntityVersion,
  creativeEntityVersionVoice,
  userVoice,
} from '@/config/db/schema';

export class UserVoiceAssetError extends Error {
  constructor() {
    super('voice asset is unavailable — select a saved voice from My Voice');
  }
}
export class UserVoiceInUseError extends Error {
  constructor() {
    super(
      'This voice is used by a character or saved character version and cannot be deleted while that reference remains.'
    );
  }
}

export async function getSavedUserVoice(
  ownerId: string,
  id: string
): Promise<UserVoiceItem | null> {
  const [row] = await db()
    .select()
    .from(userVoice)
    .where(
      and(
        eq(userVoice.ownerId, ownerId),
        eq(userVoice.id, id),
        eq(userVoice.status, 'saved')
      )
    )
    .limit(1);
  return row ? toItem(row) : null;
}

export interface UserVoiceItem {
  id: string;
  name: string;
  provider: string;
  providerVoiceId: string;
  sourceTool: string;
  status: 'preview' | 'saved';
  previewUrl: string | null;
  createdAt: string;
}

function mediaBase(): string {
  return (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(/\/$/, '');
}

function toItem(row: typeof userVoice.$inferSelect): UserVoiceItem {
  const base = mediaBase();
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    providerVoiceId: row.providerVoiceId,
    sourceTool: row.sourceTool,
    status: row.status === 'preview' ? 'preview' : 'saved',
    previewUrl: row.previewR2Key && base ? `${base}/${row.previewR2Key}` : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * 列音色。缺省只列 'saved'(My Voice 面板);Design a voice 弹窗用
 * jobIds 反查自己刚扇出的那批预览(含 'preview')。
 */
export async function listUserVoices(
  ownerId: string,
  opts?: { jobIds?: readonly string[] }
): Promise<UserVoiceItem[]> {
  const database = db();
  const where = opts?.jobIds?.length
    ? and(
        eq(userVoice.ownerId, ownerId),
        inArray(userVoice.jobId, [...opts.jobIds])
      )
    : and(eq(userVoice.ownerId, ownerId), eq(userVoice.status, 'saved'));
  const rows = await database
    .select()
    .from(userVoice)
    .where(where)
    .orderBy(desc(userVoice.createdAt));
  return rows.map(toItem);
}

/**
 * Save to Library:preview → saved,顺带命名。重放 N 次 ≡ 1 次(目标态
 * 写法);行不属于该用户或不存在时静默返回 null,不当错误面。
 */
export async function saveUserVoice(
  ownerId: string,
  id: string,
  name: string
): Promise<UserVoiceItem | null> {
  const database = db();
  const [row] = await database
    .update(userVoice)
    .set({ status: 'saved', name })
    .where(and(eq(userVoice.id, id), eq(userVoice.ownerId, ownerId)))
    .returning();
  return row ? toItem(row) : null;
}

/** 改名(已保存的行)。 */
export async function renameUserVoice(
  ownerId: string,
  id: string,
  name: string
): Promise<UserVoiceItem | null> {
  const database = db();
  const [row] = await database
    .update(userVoice)
    .set({ name })
    .where(and(eq(userVoice.id, id), eq(userVoice.ownerId, ownerId)))
    .returning();
  return row ? toItem(row) : null;
}

/**
 * 删除 = 硬删本行。供应商侧的音色 id 不去回收(MiniMax 未被引用的音色
 * 自己会过期),这里删的只是「出现在 My Voice 里」这件事。
 */
export async function deleteUserVoice(
  ownerId: string,
  id: string
): Promise<boolean> {
  const database = db();
  const bound = await database
    .select({ id: creativeEntity.id })
    .from(creativeEntity)
    .where(
      and(
        eq(creativeEntity.userId, ownerId),
        eq(creativeEntity.voiceAssetId, id)
      )
    )
    .limit(1);
  if (bound.length) throw new UserVoiceInUseError();
  const frozen = await database
    .select({ id: creativeEntityVersion.id })
    .from(creativeEntityVersionVoice)
    .innerJoin(
      creativeEntityVersion,
      eq(creativeEntityVersion.id, creativeEntityVersionVoice.versionId)
    )
    .where(
      and(
        eq(creativeEntityVersion.userId, ownerId),
        eq(creativeEntityVersionVoice.voiceAssetId, id)
      )
    )
    .limit(1);
  if (frozen.length) throw new UserVoiceInUseError();
  const rows = await database
    .delete(userVoice)
    .where(and(eq(userVoice.id, id), eq(userVoice.ownerId, ownerId)))
    .returning({ id: userVoice.id });
  return rows.length > 0;
}
