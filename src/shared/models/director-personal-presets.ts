import 'server-only';

import { and, desc, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorPersonalPreset } from '@/config/db/schema';
import {
  DirectorPersonalPresetInput,
  type DirectorPersonalPreset,
} from '@/shared/contracts/director-personal-presets';
import { getUuid } from '@/shared/lib/hash';

const owned = (userId: string, id?: string) =>
  and(
    eq(directorPersonalPreset.userId, userId),
    isNull(directorPersonalPreset.deletedAt),
    id ? eq(directorPersonalPreset.id, id) : undefined
  );
function view(
  row: typeof directorPersonalPreset.$inferSelect
): DirectorPersonalPreset {
  return {
    id: row.id,
    kind: row.kind as 'skill' | 'template',
    title: row.title,
    description: row.description,
    content: row.content,
  };
}
export async function listDirectorPersonalPresets(userId: string) {
  const rows = await db()
    .select()
    .from(directorPersonalPreset)
    .where(owned(userId))
    .orderBy(desc(directorPersonalPreset.updatedAt))
    .limit(200);
  return rows.map(view);
}
export async function getDirectorPersonalPreset(userId: string, id: string) {
  const [row] = await db()
    .select()
    .from(directorPersonalPreset)
    .where(owned(userId, id))
    .limit(1);
  return row ? view(row) : null;
}
export async function saveDirectorPersonalPreset(
  userId: string,
  input: DirectorPersonalPresetInput,
  id?: string
) {
  const parsed = DirectorPersonalPresetInput.parse(input);
  if (parsed.kind === 'template' && parsed.content.length > 4000)
    throw new Error('Templates must fit the 4000-character composer limit.');
  const [row] = id
    ? await db()
        .update(directorPersonalPreset)
        .set(parsed)
        .where(owned(userId, id))
        .returning()
    : await db()
        .insert(directorPersonalPreset)
        .values({ ...parsed, userId, id: `dps_${getUuid()}` })
        .returning();
  return row ? view(row) : null;
}
export async function deleteDirectorPersonalPreset(userId: string, id: string) {
  const rows = await db()
    .update(directorPersonalPreset)
    .set({ deletedAt: new Date() })
    .where(owned(userId, id))
    .returning({ id: directorPersonalPreset.id });
  return rows.length > 0;
}
