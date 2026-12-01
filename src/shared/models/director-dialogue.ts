import 'server-only';

import { requestHash, stableStringify } from '@/platform/kernel/ids';
import {
  ProductionError,
  type FrozenGeneration,
} from '@/platform/production/runtime';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import * as s from '@/config/db/schema.postgres';
import { creationFormId, resolveCreationForm } from '@/config/tools';
import { AUDIO_CAPABILITIES_BY_TOOL } from '@/config/tools/audio-forms';
import type {
  DialogueLine,
  DialogueSave,
  DialogueSnapshot,
  FrozenDialogueVoice,
} from '@/shared/contracts/director-dialogue';
import { getUuid } from '@/shared/lib/hash';

import { getVersionedDialogueVoice } from './creative-entity-versions';
import { getDirectorShotSpec } from './director-shot-spec';
import { ttsModelFamily } from './director-voice';

/** The same payload builder is used by the durable run and the Agent tool. */
export function dialogueGenerationInput(
  text: string,
  voice: {
    voiceId: string | null;
    entityVersionId?: string;
    locale?: string;
    languageCode?: string;
  },
  speed?: number,
  emotion?: string
) {
  return {
    prompt: text,
    toolParams: {
      ...(voice.voiceId ? { voice: voice.voiceId } : {}),
      ...(voice.entityVersionId
        ? {
            directorVoiceEntityVersionId: voice.entityVersionId,
            directorVoiceLocale: voice.locale,
          }
        : {}),
      ...(speed !== undefined ? { speed } : {}),
      ...(emotion ? { emotion } : {}),
      ...(voice.languageCode ? { languageCode: voice.languageCode } : {}),
    },
  };
}

/** Never invent or truncate a line duration to fit a window. */
export function measuredDialogueWindow(
  startMs: number,
  durationMs: number | null,
  endLimitMs?: number
) {
  if (!Number.isFinite(durationMs) || !durationMs || durationMs <= 0)
    throw new ProductionError(
      'The dialogue duration has not been measured. Wait for media metadata before continuing.'
    );
  const endMs = startMs + durationMs;
  if (endLimitMs !== undefined && endMs > endLimitMs)
    throw new ProductionError(
      `The recorded dialogue ends ${Math.ceil(endMs - endLimitMs)} ms beyond this shot. Shorten the line, choose a faster supported speaking speed, or extend the shot, then explicitly rework the affected steps. Audio was not truncated.`
    );
  return { startMs, endMs, durationMs };
}

function audioInput(
  line: Pick<
    DialogueLine,
    | 'text'
    | 'speed'
    | 'entityId'
    | 'entityVersionId'
    | 'locale'
    | 'voice'
    | 'emotion'
    | 'performance'
  >
) {
  return {
    text: line.text,
    speed: line.speed,
    ...(line.emotion ? { emotion: line.emotion } : {}),
    ...(line.performance ? { performance: line.performance } : {}),
    entityId: line.entityId,
    entityVersionId: line.entityVersionId,
    locale: line.locale,
    voice: line.voice,
  };
}

export async function getDirectorDialogue(
  userId: string,
  storyId: string
): Promise<DialogueSnapshot> {
  const [story] = await db()
    .select({ id: s.directorStory.id })
    .from(s.directorStory)
    .where(
      and(
        eq(s.directorStory.id, storyId),
        eq(s.directorStory.userId, userId),
        isNull(s.directorStory.deletedAt)
      )
    );
  if (!story) throw new ProductionError('Story not found.');
  const [row] = await db()
    .select()
    .from(s.directorDialogueDocument)
    .where(
      and(
        eq(s.directorDialogueDocument.storyId, storyId),
        eq(s.directorDialogueDocument.userId, userId)
      )
    );
  return {
    revision: row?.revision ?? 0,
    lines: (row?.lines ?? []) as DialogueLine[],
  };
}

export async function compileDialogueGeneration(
  line: DialogueLine
): Promise<FrozenGeneration> {
  const voice = line.voice;
  if (
    !voice.providerVoiceId ||
    ttsModelFamily(voice.modelSlug) !== voice.provider
  )
    throw new ProductionError(
      'The frozen voice and model are incompatible. Select a compatible immutable character voice version.'
    );
  const form = await resolveCreationForm(
    creationFormId('create-voice-over', voice.modelSlug)
  );
  if (!form)
    throw new ProductionError(
      'The frozen voice model is unavailable. Choose a new voice version explicitly; it will not be replaced automatically.'
    );
  if (line.emotion && voice.provider !== 'minimax')
    throw new ProductionError(
      'Explicit emotion presets currently require a MiniMax voice.'
    );
  const raw = dialogueGenerationInput(
    line.text,
    {
      voiceId: voice.providerVoiceId,
      entityVersionId: voice.entityVersionId,
      locale: line.locale,
      languageCode: line.locale.split('-')[0],
    },
    line.speed,
    line.emotion
  );
  const parsed = form.inputSchema.safeParse({
    ...raw,
    tool: 'create-voice-over',
  });
  if (!parsed.success)
    throw new ProductionError(
      parsed.error.issues.map((i) => i.message).join('; ')
    );
  const route = form.resolve(parsed.data as Record<string, unknown>);
  if (
    !AUDIO_CAPABILITIES_BY_TOOL['create-voice-over'].includes(
      route.capability
    ) ||
    route.canonicalModelId !== voice.modelSlug
  )
    throw new ProductionError(
      'The frozen voice model no longer resolves to the expected TTS route.'
    );
  return {
    tool: 'create-voice-over',
    canonicalModelId: route.canonicalModelId,
    capability: route.capability,
    input: route.input as Record<string, unknown>,
    ...(form.deadlineMs ? { deadlineMs: form.deadlineMs } : {}),
  };
}

export async function saveDirectorDialogue(
  userId: string,
  storyId: string,
  input: DialogueSave
): Promise<DialogueSnapshot> {
  if (new Set(input.lines.map((line) => line.id)).size !== input.lines.length)
    throw new ProductionError('Every dialogue line needs a unique stable ID.');
  const previousSnapshot = await getDirectorDialogue(userId, storyId);
  const prepared: Array<{
    snapshot: Omit<DialogueLine, 'revisionId' | 'audioRevisionId' | 'revision'>;
    specRevision: string;
  }> = [];
  for (const line of input.lines) {
    const spec = await getDirectorShotSpec(userId, storyId, line.shotId);
    if (
      !spec ||
      !spec.spec.cast.some((binding) => binding.entityId === line.entityId)
    )
      throw new ProductionError(
        'The speaking character must be in the saved shot cast. Choose an owned immutable voice version for that character.'
      );
    const voice = await getVersionedDialogueVoice(
      userId,
      line.entityId,
      line.locale,
      line.entityVersionId
    );
    if (!voice)
      throw new ProductionError(
        'Save an explicit voice for this language in the selected character version before recording dialogue.'
      );
    const frozenVoice: FrozenDialogueVoice = {
      provider: voice.provider,
      modelSlug: voice.modelSlug,
      providerVoiceId: voice.providerVoiceId,
      entityVersionId: voice.entityVersionId,
      locale: voice.locale,
    };
    const snapshot = {
      ...line,
      captionText: line.captionText ?? line.text,
      voice: frozenVoice,
    };
    const previous = previousSnapshot.lines.find((item) => item.id === line.id);
    if (
      !previous ||
      (await requestHash(audioInput(previous))) !==
        (await requestHash(audioInput(snapshot)))
    )
      await compileDialogueGeneration({
        ...snapshot,
        revisionId: '',
        audioRevisionId: '',
        revision: 0,
      });
    prepared.push({ snapshot, specRevision: spec.id });
  }
  return db().transaction(async (tx: any) => {
    const [story] = await tx
      .select({ id: s.directorStory.id })
      .from(s.directorStory)
      .where(
        and(
          eq(s.directorStory.id, storyId),
          eq(s.directorStory.userId, userId),
          isNull(s.directorStory.deletedAt)
        )
      )
      .for('update');
    if (!story) throw new ProductionError('Story not found.');
    const [document] = await tx
      .select()
      .from(s.directorDialogueDocument)
      .where(eq(s.directorDialogueDocument.storyId, storyId))
      .for('update');
    if ((document?.revision ?? 0) !== input.expectedRevision)
      throw new ProductionError(
        'The dialogue changed in another window. Reload before saving.'
      );
    const previous = (document?.lines ?? []) as DialogueLine[];
    const lines: DialogueLine[] = [];
    for (const { snapshot, specRevision } of prepared) {
      const [shot] = await tx
        .select({ revision: s.directorShot.currentSpecRevisionId })
        .from(s.directorShot)
        .where(
          and(
            eq(s.directorShot.id, snapshot.shotId),
            eq(s.directorShot.userId, userId),
            eq(s.directorShot.storyId, storyId),
            isNull(s.directorShot.deletedAt)
          )
        )
        .for('share');
      if (shot?.revision !== specRevision)
        throw new ProductionError(
          'A shot changed while dialogue was being saved. Reload before applying the voice.'
        );
      const old = previous.find((line) => line.id === snapshot.id);
      const content = old && {
        ...old,
        revisionId: undefined,
        audioRevisionId: undefined,
        revision: undefined,
      };
      if (content && stableStringify(content) === stableStringify(snapshot)) {
        lines.push(old!);
        continue;
      }
      const [latest] = await tx
        .select({ revision: s.directorDialogueRevision.revision })
        .from(s.directorDialogueRevision)
        .where(
          and(
            eq(s.directorDialogueRevision.storyId, storyId),
            eq(s.directorDialogueRevision.lineId, snapshot.id)
          )
        )
        .orderBy(desc(s.directorDialogueRevision.revision))
        .limit(1);
      const revisionId = `dlr_${getUuid()}`;
      const unchangedAudio =
        old &&
        (await requestHash(audioInput(old))) ===
          (await requestHash(audioInput(snapshot)));
      const line: DialogueLine = {
        ...snapshot,
        revisionId,
        revision: (old?.revision ?? latest?.revision ?? 0) + 1,
        audioRevisionId: unchangedAudio ? old.audioRevisionId : revisionId,
      };
      await tx.insert(s.directorDialogueRevision).values({
        id: revisionId,
        userId,
        storyId,
        lineId: line.id,
        revision: line.revision,
        snapshot: line,
      });
      lines.push(line);
    }
    if (stableStringify(previous) === stableStringify(lines))
      return { revision: document?.revision ?? 0, lines };
    const revision = input.expectedRevision + 1;
    await tx
      .insert(s.directorDialogueDocument)
      .values({ storyId, userId, revision, lines })
      .onConflictDoUpdate({
        target: s.directorDialogueDocument.storyId,
        set: { revision, lines },
      });
    // Subtitle-only edits flow into the active timeline caption clip so the next
    // export renders the new wording. A caption clip whose text already diverged
    // from the line (manual timeline edit) always wins.
    for (const line of lines) {
      const old = previous.find((item) => item.id === line.id);
      const oldCaption = old?.captionText ?? old?.text;
      const nextCaption = line.captionText ?? line.text;
      if (!old || !oldCaption || oldCaption === nextCaption) continue;
      const placementSteps = await tx
        .select({ id: s.directorProductionStep.id })
        .from(s.directorProductionStep)
        .innerJoin(
          s.directorProductionRun,
          eq(s.directorProductionStep.runId, s.directorProductionRun.id)
        )
        .where(
          and(
            eq(s.directorProductionRun.storyId, storyId),
            eq(s.directorProductionStep.stage, 'dialogue_placement'),
            eq(s.directorProductionStep.subjectId, line.id)
          )
        );
      const captionIds = placementSteps.map(
        (step: { id: string }) => `dcl_${step.id}_caption`
      );
      if (!captionIds.length) continue;
      await tx
        .update(s.directorClip)
        .set({ text: nextCaption })
        .where(
          and(
            eq(s.directorClip.storyId, storyId),
            inArray(s.directorClip.id, captionIds),
            eq(s.directorClip.kind, 'text'),
            eq(s.directorClip.text, oldCaption),
            isNull(s.directorClip.deletedAt)
          )
        );
    }
    const affected = [
      ...new Set([
        ...previous.map((line) => line.id),
        ...lines.map((line) => line.id),
      ]),
    ].flatMap((lineId) => {
      const old = previous.find((line) => line.id === lineId),
        current = lines.find((line) => line.id === lineId);
      if (old?.revisionId === current?.revisionId) return [];
      const audioChanged = old?.audioRevisionId !== current?.audioRevisionId;
      const alignmentChanged =
        old?.offsetMs !== current?.offsetMs ||
        old?.shotId !== current?.shotId ||
        old?.lipsync !== current?.lipsync;
      return [
        {
          lineId,
          stages: [
            ...(audioChanged ? ['dialogue'] : []),
            'dialogue_placement',
            ...((audioChanged || alignmentChanged) &&
            (old?.lipsync || current?.lipsync)
              ? ['lipsync', 'lipsync_review']
              : []),
            'composition',
            'preview',
            'quality_review',
            'final_export',
          ],
        },
      ];
    });
    return { revision, lines, affected };
  });
}
