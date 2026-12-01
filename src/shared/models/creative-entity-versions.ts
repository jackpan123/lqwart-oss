import 'server-only';

import { and, desc, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  creativeEntity,
  creativeEntityVersion,
  creativeEntityVersionVoice,
  userVoice,
} from '@/config/db/schema';
import { libraryVoiceById } from '@/shared/blocks/audio-suite/voice-data';
import {
  publicVoiceById,
  publicVoiceRoute,
} from '@/shared/contracts/director-public-voices';
import {
  CreativeEntityVersion,
  CreativeEntityVersionInput,
} from '@/shared/contracts/director-shot-spec';
import { getUuid, md5 } from '@/shared/lib/hash';

import {
  isCjk,
  pickChineseVoice,
  VOICE_FAMILY_MODEL,
  voiceFamilyOf,
  type SpeakerProfile,
} from './director-voice';

export class ShotSpecError extends Error {
  constructor(
    message: string,
    public code: 'validation' | 'not_found' | 'conflict' = 'validation'
  ) {
    super(message);
  }
}

/** Canonical object keys keep a retried save identical across clients. */
export function productionInputHash(value: unknown): string {
  const canonical = (v: any): any =>
    Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, canonical(v[k])])
          )
        : v;
  return md5(JSON.stringify(canonical(value)));
}
function contract(
  row: typeof creativeEntityVersion.$inferSelect
): CreativeEntityVersion {
  return CreativeEntityVersion.parse({
    ...row,
    createdAt: row.createdAt.getTime(),
  });
}
export async function listCreativeEntityVersions(
  userId: string,
  entityId: string
) {
  const [entity] = await db()
    .select({ currentRevisionId: creativeEntity.currentVersionId })
    .from(creativeEntity)
    .where(
      and(eq(creativeEntity.id, entityId), eq(creativeEntity.userId, userId))
    )
    .limit(1);
  if (!entity) throw new ShotSpecError('Entity not found', 'not_found');
  const rows = await db()
    .select()
    .from(creativeEntityVersion)
    .where(
      and(
        eq(creativeEntityVersion.entityId, entityId),
        eq(creativeEntityVersion.userId, userId)
      )
    )
    .orderBy(desc(creativeEntityVersion.revision));
  const versions: CreativeEntityVersion[] = rows.map(contract);
  return {
    currentRevisionId: entity.currentRevisionId as string | null,
    versions,
  };
}

export async function getVersionedDialogueVoice(
  userId: string,
  entityId: string,
  locale: string,
  versionId?: string
) {
  const state = await listCreativeEntityVersions(userId, entityId);
  const id = versionId ?? state.currentRevisionId;
  if (!id) return null;
  const version = state.versions.find((v) => v.id === id);
  if (!version)
    throw new ShotSpecError(
      'The selected character voice version is unavailable'
    );
  const exact = version.spec.voices.find(
    (v) => v.locale.toLowerCase() === locale.toLowerCase()
  );
  const language = version.spec.voices.filter(
    (v) =>
      v.locale.toLowerCase().split('-')[0] ===
      locale.toLowerCase().split('-')[0]
  );
  const voice = exact ?? (language.length === 1 ? language[0] : undefined);
  if (!voice?.resolved)
    throw new ShotSpecError(
      `Bind a voice for ${locale} in this character version before recording dialogue`
    );
  return {
    ...voice.resolved,
    entityVersionId: version.id,
    locale: voice.locale,
  };
}

/**
 * generate_dialogue 的「中文无音色自动指派」落到版本化角色上:当前版本缺这个
 * 语种的音色时,用实体已绑的音色(或按人设稳定取的中文音)另存一版,再取冻结
 * 音色。镜头点名的旧版本(versionId)不动 —— 被引用的版本不可变,照旧拒。
 */
export async function ensureDialogueVoiceVersion(
  userId: string,
  entity: {
    id: string;
    name: string;
    description: string | null;
    voiceId: string | null;
    voiceAssetId?: string | null;
  },
  locale: string,
  text: string,
  versionId?: string,
  speaker?: SpeakerProfile
) {
  try {
    const frozen = await getVersionedDialogueVoice(
      userId,
      entity.id,
      locale,
      versionId
    );
    // Explicit historical versions remain immutable. A newly selected catalog voice
    // must take effect on future dialogue instead of reusing an older current binding.
    if (!versionId && frozen && entity.voiceId && !entity.voiceAssetId) {
      const selected =
        publicVoiceRoute(entity.voiceId) ??
        (libraryVoiceById(entity.voiceId)
          ? {
              provider: voiceFamilyOf(entity.voiceId),
              modelSlug: VOICE_FAMILY_MODEL[voiceFamilyOf(entity.voiceId)],
              providerVoiceId: entity.voiceId,
            }
          : null);
      if (
        selected &&
        (selected.modelSlug !== frozen.modelSlug ||
          selected.providerVoiceId !== frozen.providerVoiceId)
      ) {
        throw new ShotSpecError(
          'The selected catalog voice needs a new character version'
        );
      }
    }
    return frozen;
  } catch (err) {
    if (versionId || !(err instanceof ShotSpecError)) throw err;
    const state = await listCreativeEntityVersions(userId, entity.id);
    const current = state.versions.find(
      (v) => v.id === state.currentRevisionId
    );
    const voice = entity.voiceAssetId
      ? { voiceAssetId: entity.voiceAssetId }
      : entity.voiceId &&
          (libraryVoiceById(entity.voiceId) || publicVoiceById(entity.voiceId))
        ? { voiceId: entity.voiceId }
        : isCjk(text)
          ? {
              voiceId: pickChineseVoice({
                entityId: entity.id,
                description: `${entity.name} ${entity.description ?? ''}`,
                ...(speaker ? { speaker } : {}),
              }),
            }
          : null;
    if (!current || !voice) throw err;
    const saved = await saveCreativeEntityVersion(userId, entity.id, {
      baseRevisionId: current.id,
      spec: {
        ...current.spec,
        voices: [
          ...current.spec.voices.filter(
            (v) => v.locale.toLowerCase() !== locale.toLowerCase()
          ),
          { locale, ...voice },
        ],
      },
    });
    return getVersionedDialogueVoice(userId, entity.id, locale, saved.id);
  }
}

export async function saveCreativeEntityVersion(
  userId: string,
  entityId: string,
  raw: unknown
): Promise<CreativeEntityVersion> {
  const parsed = CreativeEntityVersionInput.safeParse(raw);
  if (!parsed.success)
    throw new ShotSpecError(
      parsed.error.issues[0]?.message ?? 'Invalid character version'
    );
  const { spec, baseRevisionId } = parsed.data;
  return db().transaction(async (tx: any) => {
    const [entity] = await tx
      .select()
      .from(creativeEntity)
      .where(
        and(eq(creativeEntity.id, entityId), eq(creativeEntity.userId, userId))
      )
      .for('update')
      .limit(1);
    if (!entity) throw new ShotSpecError('Entity not found', 'not_found');
    for (const voice of spec.voices) {
      if (voice.voiceAssetId) {
        const [saved] = await tx
          .select()
          .from(userVoice)
          .where(
            and(
              eq(userVoice.id, voice.voiceAssetId),
              eq(userVoice.ownerId, userId),
              eq(userVoice.status, 'saved')
            )
          )
          .for('share')
          .limit(1);
        if (!saved)
          throw new ShotSpecError(
            'The selected saved voice is no longer available'
          );
        const provider =
          saved.provider === 'minimax'
            ? 'minimax'
            : ['eleven', 'elevenlabs'].includes(saved.provider)
              ? 'eleven'
              : null;
        if (!provider)
          throw new ShotSpecError(
            'The saved voice provider is not supported for dialogue'
          );
        voice.resolved = {
          provider,
          modelSlug: VOICE_FAMILY_MODEL[provider],
          providerVoiceId: saved.providerVoiceId,
        };
      } else {
        if (
          !voice.voiceId ||
          (!libraryVoiceById(voice.voiceId) && !publicVoiceById(voice.voiceId))
        )
          throw new ShotSpecError(
            'Choose a catalog voice or an owned saved voice'
          );
        const provider = voiceFamilyOf(voice.voiceId);
        voice.resolved = publicVoiceRoute(voice.voiceId) ?? {
          provider,
          modelSlug: VOICE_FAMILY_MODEL[provider],
          providerVoiceId: voice.voiceId,
        };
      }
    }
    const rows = await tx
      .select()
      .from(creativeEntityVersion)
      .where(
        and(
          eq(creativeEntityVersion.entityId, entityId),
          eq(creativeEntityVersion.userId, userId)
        )
      )
      .orderBy(desc(creativeEntityVersion.revision));
    // Preserve the captured role label across library renames and save retries.
    spec.identity.name ??=
      rows.find(
        (r: any) => r.id === (baseRevisionId ?? entity.currentVersionId)
      )?.spec?.identity?.name ?? entity.name;
    const inputHash = productionInputHash(spec);
    const same = rows.find((r: any) => r.inputHash === inputHash);
    // A response lost after commit must still return the same immutable version.
    if (same && entity.currentVersionId === same.id) return contract(same);
    if ((entity.currentVersionId ?? null) !== baseRevisionId)
      throw new ShotSpecError(
        'Character version changed. Reload before saving.',
        'conflict'
      );
    let refs: string[] = [];
    try {
      refs = JSON.parse(entity.refs);
    } catch {
      /* invalid legacy references are not usable */
    }
    const allowed = new Set([
      ...refs,
      ...(entity.thumbUrl ? [entity.thumbUrl] : []),
    ]);
    if (
      spec.appearances.some((a) =>
        a.referenceViews.some((v) => !allowed.has(v.url))
      )
    )
      throw new ShotSpecError(
        'Reference views must use images saved on this character or asset'
      );
    const row =
      same ??
      (
        await tx
          .insert(creativeEntityVersion)
          .values({
            id: `cev_${getUuid()}`,
            userId,
            entityId,
            revision: (rows[0]?.revision ?? 0) + 1,
            inputHash,
            spec,
          })
          .returning()
      )[0];
    const voiceIds = [
      ...new Set(
        spec.voices.flatMap((voice) =>
          voice.voiceAssetId ? [voice.voiceAssetId] : []
        )
      ),
    ];
    if (voiceIds.length)
      await tx
        .insert(creativeEntityVersionVoice)
        .values(
          voiceIds.map((voiceAssetId) => ({ versionId: row.id, voiceAssetId }))
        )
        .onConflictDoNothing();
    await tx
      .update(creativeEntity)
      .set({ currentVersionId: row.id })
      .where(eq(creativeEntity.id, entityId));
    return contract(row);
  });
}
