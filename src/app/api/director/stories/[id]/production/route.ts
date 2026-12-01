import type { KernelDb } from '@/platform/kernel/accept';
import type { ReviewSettings } from '@/platform/production/review-ledger';
import {
  controlProduction,
  getProductionSnapshot,
  ProductionError,
} from '@/platform/production/runtime';
import { z } from 'zod';

import { db } from '@/core/db';
import { ProductionStart } from '@/shared/contracts/director-production-run';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { dispatchDirectorProductionReview } from '@/shared/lib/platform-client';
import { LIPSYNC_CONSTRAINTS } from '@/shared/models/director-lipsync';
import {
  startDirectorProduction,
  wakeDirectorProduction,
} from '@/shared/models/director-production-run';
import { ShotSpecError } from '@/shared/models/director-shot-spec';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';
import { getActiveOwner, getSignUser } from '@/shared/models/user';
import { fetchLipSyncCatalog } from '@/shared/models/video-catalog';

type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const { id } = await params;
  if (new URL(request.url).searchParams.get('catalog') === 'media') {
    const models = await fetchLipSyncCatalog();
    return itemJson({
      lipsyncModels: models
        .filter(
          (model) => LIPSYNC_CONSTRAINTS[model.slug]?.lane === 'video+audio'
        )
        .map((model) => ({ slug: model.slug, name: model.name })),
    });
  }
  if (new URL(request.url).searchParams.has('catalog')) {
    const catalog = await fetchImageModelCatalog();
    return itemJson(
      catalog.createModels
        .filter((model) => model.refImagesMax > 0)
        .map((model) => ({ slug: model.slug, name: model.name }))
    );
  }
  return itemJson(
    await getProductionSnapshot(
      db() as KernelDb,
      user.id,
      id,
      Math.max(0, Number(new URL(request.url).searchParams.get('after')) || 0)
    )
  );
}
export async function POST(request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const { id } = await params;
  const parsed = ProductionStart.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return errorJson(
      'validation',
      'Choose shots and production models.'
    );
  try {
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };
    await startDirectorProduction(user.id, id, parsed.data, owner);
    return itemJson(await getProductionSnapshot(db() as KernelDb, user.id, id));
  } catch (error) {
    if (
      !(error instanceof ProductionError) &&
      !(error instanceof ShotSpecError)
    ) {
      console.error('[director production] start failed', error);
      return errorJson(
        'internal',
        'Unable to start production. Your saved plan is unchanged.'
      );
    }
    return errorJson(
      error instanceof ProductionError ? 'conflict' : 'validation',
      error instanceof Error ? error.message : 'Unable to start production.'
    );
  }
}
const Control = z
  .object({
    runId: z.string().min(1),
    action: z.enum([
      'cancel',
      'resume',
      'select',
      'reassess',
      'recover_receipts',
      'pause_reworks',
    ]),
    stepId: z.string().optional(),
  })
  .strict();
export async function PATCH(request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const { id } = await params;
  const parsed = Control.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return errorJson('validation', 'Invalid production action.');
  const snapshot = await getProductionSnapshot(db() as KernelDb, user.id, id);
  if (snapshot?.run.id !== parsed.data.runId)
    return errorJson('validation', 'Production not found.');
  try {
    const run = await controlProduction(
      db() as KernelDb,
      user.id,
      parsed.data.runId,
      parsed.data.action,
      parsed.data.stepId
    );
    if (parsed.data.action === 'recover_receipts') {
      const settings = run.settings as ReviewSettings;
      for (const call of Object.values(settings.reviewCalls ?? {})) {
        if (
          call.status !== 'unknown' ||
          call.recoveryUnavailableAt ||
          !['primary', 'secondary', 'arbitration'].includes(call.phase)
        )
          continue;
        if (
          !(await dispatchDirectorProductionReview(
            call.stepId,
            call.phase as 'primary' | 'secondary' | 'arbitration',
            settings.reviewDispatchEpoch ?? 0
          ))
        )
          throw new ProductionError(
            'Saved receipt recovery could not be dispatched. Production remains paused; retry this recovery action.'
          );
      }
    }
    if (run.status === 'running')
      await wakeDirectorProduction(run.id, run.generation);
    return itemJson(await getProductionSnapshot(db() as KernelDb, user.id, id));
  } catch (error) {
    if (!(error instanceof ProductionError)) {
      console.error('[director production] control failed', error);
      return errorJson(
        'internal',
        'Unable to update production. Reload its saved status before trying again.'
      );
    }
    return errorJson(
      'conflict',
      error instanceof Error ? error.message : 'Unable to update production.'
    );
  }
}
