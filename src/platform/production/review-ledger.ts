import type { KernelDb } from '@/platform/kernel/accept';
import { and, eq, isNull, sql } from 'drizzle-orm';

import * as s from '@/config/db/schema.postgres';
import {
  canUseIndependentReviewRecovery,
  reviewSpend,
  type ReviewCall,
  type ReviewLedger,
  type ReviewReceipt,
} from '@/shared/contracts/director-auto-review';
import type { ProductionStart } from '@/shared/contracts/director-production-run';

export type ReviewSettings = ProductionStart & {
  reviewCalls?: ReviewLedger;
  /** Transport recovery only. Paid review identity remains step + phase. */
  reviewDispatchEpoch?: number;
};
/** Serialized with cancellation and rework. Unknown network outcomes retain their
 * entire reservation; Cloud Tasks redelivery never repeats the provider call. */
export async function claimReviewCall(
  db: KernelDb,
  runId: string,
  stepId: string,
  key: string,
  call: Omit<ReviewCall, 'status' | 'startedAt'>
) {
  return db.transaction(async (tx) => {
    const [hint] = await tx
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId));
    if (!hint) return { outcome: 'inactive' as const };
    await tx
      .select({ id: s.directorStory.id })
      .from(s.directorStory)
      .where(
        and(
          eq(s.directorStory.id, hint.storyId),
          eq(s.directorStory.userId, hint.userId),
          isNull(s.directorStory.deletedAt)
        )
      )
      .for('update');
    const [run] = await tx
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId))
      .for('update');
    const settings = run.settings as ReviewSettings;
    const existing = settings.reviewCalls?.[key];
    if (existing) {
      if (
        existing.sourceHash !== call.sourceHash ||
        existing.stepId !== stepId ||
        existing.model !== call.model
      )
        throw new Error('Review request identity conflict');
      return { outcome: 'existing' as const, call: existing };
    }
    const [step] = await tx
      .select()
      .from(s.directorProductionStep)
      .where(
        and(
          eq(s.directorProductionStep.id, stepId),
          eq(s.directorProductionStep.runId, runId)
        )
      );
    if (
      !settings.autoReview ||
      run.status !== 'running' ||
      run.cancelRequestedAt ||
      step?.status !== 'ready'
    )
      return { outcome: 'inactive' as const };
    if (call.phase !== 'primary') {
      const primary = settings.reviewCalls?.[`${stepId}:primary`];
      const independentRecovery =
        call.phase === 'secondary' &&
        canUseIndependentReviewRecovery(primary, step.stage);
      if (primary?.status !== 'complete' && !independentRecovery)
        return { outcome: 'inactive' as const };
      if (
        primary?.sourceHash !== call.sourceHash ||
        (independentRecovery && primary.model === call.model)
      )
        throw new Error(
          'Independent review must use the same source and a different model'
        );
    }
    if (
      !(call.reservedUsd > 0) ||
      !Number.isFinite(call.reservedUsd) ||
      reviewSpend(settings.reviewCalls ?? {}) + call.reservedUsd >
        settings.autoReview.budgetUsd + 1e-9
    ) {
      const inFlight = Object.values(settings.reviewCalls ?? {}).some(
        (c) => c.status === 'reserved' && Date.now() - c.startedAt < 20 * 60_000
      );
      return { outcome: inFlight ? ('busy' as const) : ('budget' as const) };
    }
    const reserved: ReviewCall = {
      ...call,
      stepId,
      status: 'reserved',
      startedAt: Date.now(),
    };
    await tx
      .update(s.directorProductionRun)
      .set({
        settings: {
          ...settings,
          reviewCalls: { ...settings.reviewCalls, [key]: reserved },
        },
        updatedAt: new Date(),
      })
      .where(eq(s.directorProductionRun.id, runId));
    return { outcome: 'claimed' as const, call: reserved };
  });
}

/** Records a 404 recovery read without settling/refunding an uncertain call. */
export async function markReviewResponseUnavailable(
  db: KernelDb,
  runId: string,
  stepId: string,
  key: string,
  sourceHash: string
) {
  return db.transaction(async (tx) => {
    const [run] = await tx
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId))
      .for('update');
    if (!run || run.status !== 'running' || run.cancelRequestedAt) return false;
    const settings = run.settings as ReviewSettings;
    const prior = settings.reviewCalls?.[key];
    const [step] = await tx
      .select()
      .from(s.directorProductionStep)
      .where(
        and(
          eq(s.directorProductionStep.id, stepId),
          eq(s.directorProductionStep.runId, runId)
        )
      );
    if (
      !prior ||
      prior.stepId !== stepId ||
      prior.sourceHash !== sourceHash ||
      prior.status !== 'unknown' ||
      step?.status !== 'ready'
    )
      return false;
    if (prior.recoveryUnavailableAt) return true;
    const value = { ...prior, recoveryUnavailableAt: Date.now() };
    const [updated] = await tx
      .update(s.directorProductionRun)
      .set({
        settings: {
          ...settings,
          reviewCalls: { ...settings.reviewCalls, [key]: value },
        },
        lastSeq: sql`${s.directorProductionRun.lastSeq}+1`,
        updatedAt: new Date(),
      })
      .where(eq(s.directorProductionRun.id, runId))
      .returning({ seq: s.directorProductionRun.lastSeq });
    await tx.insert(s.directorProductionEvent).values({
      runId,
      seq: updated.seq,
      kind: 'model_review_recovery_unavailable',
      payload: { key, sourceHash, reservedUsd: prior.reservedUsd },
    });
    return true;
  });
}
export async function settleReviewCall(
  db: KernelDb,
  runId: string,
  key: string,
  sourceHash: string,
  result:
    | { receipt: ReviewReceipt; recoveredSavedResponse?: true }
    | { error: string }
) {
  return db.transaction(async (tx) => {
    const [run] = await tx
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId))
      .for('update');
    if (!run) return false;
    const settings = run.settings as ReviewSettings;
    const prior = settings.reviewCalls?.[key];
    if (
      !prior ||
      prior.sourceHash !== sourceHash ||
      (prior.status !== 'reserved' &&
        !(
          prior.status === 'unknown' &&
          'receipt' in result &&
          result.recoveredSavedResponse
        ))
    )
      return false;
    const value: ReviewCall =
      'receipt' in result
        ? {
            ...prior,
            status: 'complete',
            receipt: result.receipt,
            error: undefined,
          }
        : { ...prior, status: 'unknown', error: result.error };
    const over =
      'receipt' in result &&
      result.receipt.costUsd != null &&
      result.receipt.costUsd > prior.reservedUsd + 1e-9;
    const [updated] = await tx
      .update(s.directorProductionRun)
      .set({
        settings: {
          ...settings,
          reviewCalls: { ...settings.reviewCalls, [key]: value },
        },
        lastSeq: sql`${s.directorProductionRun.lastSeq}+1`,
        updatedAt: new Date(),
        ...(over && run.status === 'running'
          ? {
              status: 'paused',
              error:
                'Review provider cost exceeded its validated reservation. Further paid work stopped.',
            }
          : {}),
      })
      .where(eq(s.directorProductionRun.id, runId))
      .returning({ seq: s.directorProductionRun.lastSeq });
    await tx.insert(s.directorProductionEvent).values({
      runId,
      seq: updated.seq,
      kind: 'model_review_receipt',
      payload: { key, ...value },
    });
    return true;
  });
}
