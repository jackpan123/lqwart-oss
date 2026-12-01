import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorEpisodePreparation } from '@/config/db/schema';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import {
  DiscardCostumeVersionRequest,
  SaveCostumeVersionRequest,
  StartCostumeVersionRequest,
} from '@/shared/contracts/director-reference-recast';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { dispatchEpisodePreparation } from '@/shared/lib/platform-client';
import {
  getEpisodePreparation,
  prepareDirectorEpisode,
  repairEpisodeReference,
} from '@/shared/models/director-episode-preparation';
import {
  authorizeEpisodeCostumeRework,
  discardEpisodeCostumeVersion,
  reconcileEpisodeReviews,
  recoverEpisodeReferenceReviews,
  requestEpisodeReferenceRecast,
  saveEpisodeCostumeVersion,
  startEpisodeCostumeVersion,
} from '@/shared/models/director-reference-recast';
import { getSignUser } from '@/shared/models/user';

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  return itemJson(await getEpisodePreparation(user.id, (await params).id));
}
export async function POST(request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const parsed = EpisodePreparationInput.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return errorJson(
      'validation',
      parsed.error.issues[0]?.message ?? 'Invalid episode plan.'
    );
  try {
    return itemJson(
      await prepareDirectorEpisode(user.id, (await params).id, parsed.data)
    );
  } catch (error) {
    return errorJson(
      'conflict',
      error instanceof Error
        ? error.message
        : 'Could not save episode production.'
    );
  }
}
export async function PATCH(request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const body = await request.json().catch(() => null);
  if (body?.action === 'recast_character') {
    try {
      return itemJson(
        await requestEpisodeReferenceRecast(user.id, (await params).id, {
          schemaVersion: body.schemaVersion,
          requestId: body.requestId,
          expectedHash: body.expectedHash,
          characters: body.characters,
          ...(body.production === undefined
            ? {}
            : { production: body.production }),
        })
      );
    } catch (error) {
      return errorJson(
        'conflict',
        error instanceof Error
          ? error.message
          : 'Could not recast the character.'
      );
    }
  }
  if (body?.action === 'recover_reviews') {
    try {
      if (
        typeof body.expectedHash !== 'string' ||
        typeof body.expectedRevision !== 'number' ||
        !Number.isInteger(body.expectedRevision) ||
        body.expectedRevision < 1
      )
        return errorJson('validation', 'Reload the saved recast first.');
      const result = await recoverEpisodeReferenceReviews(
        user.id,
        (await params).id,
        body.expectedHash,
        body.expectedRevision
      );
      return itemJson({ ...result.row, recovery: result.recovery });
    } catch (error) {
      return errorJson(
        'conflict',
        error instanceof Error
          ? error.message
          : 'Could not recover visual reviews.'
      );
    }
  }
  if (body?.action === 'repair_costume') {
    try {
      if (
        ![body.expectedHash, body.entityKey, body.appearanceKey].every(
          (value) => typeof value === 'string'
        ) ||
        typeof body.expectedRevision !== 'number' ||
        !Number.isInteger(body.expectedRevision) ||
        body.expectedRevision < 1
      )
        return errorJson('validation', 'Reload the saved episode first.');
      const result = await authorizeEpisodeCostumeRework(
        user.id,
        (await params).id,
        {
          expectedHash: body.expectedHash,
          expectedRevision: body.expectedRevision,
          entityKey: body.entityKey,
          appearanceKey: body.appearanceKey,
        }
      );
      return itemJson({ ...result.row, costumeRework: result.repair });
    } catch (error) {
      return errorJson(
        'conflict',
        error instanceof Error ? error.message : 'Could not repair this look.'
      );
    }
  }
  if (body?.action === 'save_costume_version') {
    const parsed = SaveCostumeVersionRequest.safeParse({
      requestId: body.requestId,
      expectedHash: body.expectedHash,
      expectedRevision: body.expectedRevision,
      expectedVersion: body.expectedVersion,
      entityKey: body.entityKey,
      appearanceKey: body.appearanceKey,
      brief: body.brief,
      identity: body.identity,
    });
    if (!parsed.success)
      return errorJson(
        'validation',
        parsed.error.issues[0]?.message ??
          'Describe the new costume brief and reload the saved episode first.'
      );
    try {
      const result = await saveEpisodeCostumeVersion(
        user.id,
        (await params).id,
        parsed.data
      );
      return itemJson({
        ...result.row,
        costumeVersion: result.costumeVersion,
      });
    } catch (error) {
      return errorJson(
        'conflict',
        error instanceof Error
          ? error.message
          : 'Could not save the costume version draft.'
      );
    }
  }
  if (body?.action === 'start_costume_version') {
    const parsed = StartCostumeVersionRequest.safeParse({
      requestId: body.requestId,
      expectedHash: body.expectedHash,
      expectedRevision: body.expectedRevision,
      entityKey: body.entityKey,
      appearanceKey: body.appearanceKey,
      version: body.version,
      draftRequestId: body.draftRequestId,
      identity: body.identity,
    });
    if (!parsed.success)
      return errorJson(
        'validation',
        parsed.error.issues[0]?.message ??
          'Reload the saved episode and the costume version draft first.'
      );
    try {
      const result = await startEpisodeCostumeVersion(
        user.id,
        (await params).id,
        parsed.data
      );
      return itemJson({
        ...result.row,
        costumeVersion: result.costumeVersion,
      });
    } catch (error) {
      return errorJson(
        'conflict',
        error instanceof Error
          ? error.message
          : 'Could not start the costume version.'
      );
    }
  }
  if (body?.action === 'discard_costume_version') {
    const parsed = DiscardCostumeVersionRequest.safeParse({
      expectedHash: body.expectedHash,
      expectedRevision: body.expectedRevision,
      entityKey: body.entityKey,
      appearanceKey: body.appearanceKey,
      version: body.version,
      draftRequestId: body.draftRequestId,
    });
    if (!parsed.success)
      return errorJson(
        'validation',
        parsed.error.issues[0]?.message ??
          'Reload the saved episode and the costume version draft first.'
      );
    try {
      const result = await discardEpisodeCostumeVersion(
        user.id,
        (await params).id,
        parsed.data
      );
      return itemJson({
        ...result.row,
        costumeVersion: result.costumeVersion,
      });
    } catch (error) {
      return errorJson(
        'conflict',
        error instanceof Error
          ? error.message
          : 'Could not discard the costume version draft.'
      );
    }
  }
  if (body?.action === 'reconcile_reviews') {
    try {
      if (typeof body.expectedHash !== 'string')
        return errorJson('validation', 'Reload the saved episode first.');
      const result = await reconcileEpisodeReviews(
        user.id,
        (await params).id,
        body.expectedHash
      );
      return itemJson({ ...result.row, reconciled: result.reconciled });
    } catch (error) {
      return errorJson(
        'conflict',
        error instanceof Error ? error.message : 'Could not reconcile reviews.'
      );
    }
  }
  if (body?.action === 'repair_reference') {
    try {
      if (
        ![
          body.expectedHash,
          body.entityKey,
          body.appearanceKey,
          body.prompt,
        ].every((v) => typeof v === 'string')
      )
        return errorJson(
          'validation',
          'Choose a reference and describe its correction.'
        );
      return itemJson(
        await repairEpisodeReference(user.id, (await params).id, body)
      );
    } catch (error) {
      return errorJson(
        'conflict',
        error instanceof Error ? error.message : 'Could not correct reference.'
      );
    }
  }
  if (body?.action !== 'resume')
    return errorJson('validation', 'Choose resume.');
  const [row] = await db()
    .update(directorEpisodePreparation)
    .set({ state: 'preparing', error: null })
    .where(
      and(
        eq(directorEpisodePreparation.userId, user.id),
        eq(directorEpisodePreparation.storyId, (await params).id),
        eq(directorEpisodePreparation.state, 'failed')
      )
    )
    .returning();
  if (!row) return errorJson('conflict', 'No failed preparation to resume.');
  await dispatchEpisodePreparation(row.id);
  return itemJson(row);
}
