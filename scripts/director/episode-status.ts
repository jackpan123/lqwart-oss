/** Read-only production and funding status for one owned episode. */
import { and, eq, inArray } from 'drizzle-orm';

import * as s from '../../src/config/db/schema';
import { closeDb, db } from '../../src/core/db';
import type { ReviewSettings } from '../../src/platform/production/review-ledger';
import { getProductionSnapshot } from '../../src/platform/production/runtime';
import { getCreditSummary } from '../../src/shared/models/credit';
import { getDirectorProductionSettingsForStory } from '../../src/shared/models/director-agent';
import { getEpisodePreparation } from '../../src/shared/models/director-episode-preparation';
import { remainingDirectorProductionCredits } from '../../src/shared/models/director-production-budget';

async function main() {
  const [userId, storyId] = process.argv.slice(2);
  if (!userId || !storyId)
    throw new Error('Usage: episode-status <owner-id> <story-id>');
  const preparation = await getEpisodePreparation(userId, storyId),
    snapshot = await getProductionSnapshot(db() as any, userId, storyId);
  const policy = await getDirectorProductionSettingsForStory(userId, storyId);
  const remaining = await remainingDirectorProductionCredits(
    userId,
    storyId,
    policy
  );
  const jobs =
    snapshot?.steps.flatMap((step) => (step.jobId ? [step.jobId] : [])) ?? [];
  const failures = jobs.length
    ? await db()
        .select({ id: s.job.id, state: s.job.state, code: s.job.errorCode })
        .from(s.job)
        .where(
          and(
            eq(s.job.createdByUserId, userId),
            inArray(s.job.id, jobs),
            inArray(s.job.state, ['FAILED', 'QUARANTINED', 'EXPIRED'])
          )
        )
    : [];
  const [runDetail] = snapshot
    ? await db()
        .select({ settings: s.directorProductionRun.settings })
        .from(s.directorProductionRun)
        .where(
          and(
            eq(s.directorProductionRun.id, snapshot.run.id),
            eq(s.directorProductionRun.userId, userId)
          )
        )
    : [];
  const reviews = Object.entries(
    (runDetail?.settings as ReviewSettings | undefined)?.reviewCalls ?? {}
  ).map(([key, call]) => {
    const step = snapshot?.steps.find((step) => step.id === call.stepId);
    return {
      key,
      stage: step?.stage,
      stepStatus: step?.status,
      candidateNo: step?.candidateNo,
      shotId: step?.shotId,
      status: call.status,
      phase: call.phase,
      model: call.model,
      sourceHash: call.sourceHash,
      reservedUsd: call.reservedUsd,
      costUsd: call.receipt?.costUsd,
      error: call.error,
      transcript: call.receipt?.report.transcript,
      checks: call.receipt?.report.checks,
      media: call.receipt?.media,
      receiptUrl: call.receipt?.receiptUrl,
    };
  });
  const counts: Record<string, number> = {};
  for (const step of snapshot?.steps ?? [])
    counts[`${step.stage}:${step.status}`] =
      (counts[`${step.stage}:${step.status}`] ?? 0) + 1;
  console.log(
    JSON.stringify(
      {
        at: new Date().toISOString(),
        preparation: preparation
          ? {
              id: preparation.id,
              state: preparation.state,
              runId: preparation.runId,
              error: preparation.error,
              progress: preparation.progress,
            }
          : null,
        run: snapshot?.run ?? null,
        counts,
        reviews,
        errors: snapshot?.steps
          .filter((step) => step.error)
          .map((step) => ({
            id: step.id,
            shotId: step.shotId,
            stage: step.stage,
            status: step.status,
            error: step.error,
          })),
        failures,
        episodeCreditLimit: policy?.creditLimit ?? null,
        episodeCreditsRemaining: remaining,
        balance: await getCreditSummary({ ownerType: 'user', ownerId: userId }),
      },
      null,
      2
    )
  );
}
main()
  .catch((error) => {
    console.error(
      error instanceof Error ? error.message : 'Status unavailable'
    );
    process.exitCode = 1;
  })
  .finally(closeDb);
