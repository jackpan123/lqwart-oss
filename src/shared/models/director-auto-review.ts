import 'server-only';

import type { ReviewSettings } from '@/platform/production/review-ledger';
import { ProductionError } from '@/platform/production/runtime';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import * as s from '@/config/db/schema.postgres';
import {
  applicableReviewChecks,
  automaticReviewReworkStage,
  canUseIndependentReviewRecovery,
  judgeAutoReview,
  type AutoReviewReport,
  type ReviewReceipt,
} from '@/shared/contracts/director-auto-review';
import type { ProductionOutput } from '@/shared/contracts/director-production-run';
import { dispatchDirectorProductionReview } from '@/shared/lib/platform-client';

import {
  getDirectorQualityState,
  saveDirectorQualityReview,
} from './director-quality';
import { reworkDirectorProduction } from './director-rework';

type Run = typeof s.directorProductionRun.$inferSelect;
type Step = typeof s.directorProductionStep.$inferSelect;
type Outcome = {
  status: 'ready' | 'succeeded' | 'failed';
  output?: ProductionOutput;
  error?: string;
};
export const AUTOMATIC_REVIEW_STAGES = [
  'frame_review',
  'video_review',
  'dialogue_review',
  'lipsync_review',
  'quality_review',
];

/** The executor only reads receipts and dispatches references. Model calls and
 * decoding run on the renderer; no long request can outlive the pump lease. */
export async function executeAutomaticReview(
  run: Run,
  step: Step,
  parents: Step[],
  select: () => Promise<boolean>
): Promise<Outcome> {
  const [current] = await db()
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, run.id));
  const settings = current?.settings as ReviewSettings;
  if (
    !settings?.autoReview ||
    current.status !== 'running' ||
    current.generation !== run.generation
  )
    return { status: 'ready' };
  const expected = (receipt: ReviewReceipt) => ({
    stage: step.stage,
    audio: ['dialogue_review', 'lipsync_review', 'quality_review'].includes(
      step.stage
    ),
    frames: receipt.media.frameCount,
    ...(step.stage === 'dialogue_review'
      ? {
          locale: (step.input as any).line.locale,
          transcript:
            (step.input as any).line.captionText ??
            (step.input as any).line.text,
        }
      : {}),
  });
  const getReceipt = async (phase: 'primary' | 'secondary' | 'arbitration') => {
    const call = settings.reviewCalls?.[`${step.id}:${phase}`];
    if (!call) {
      if (
        !(await dispatchDirectorProductionReview(
          step.id,
          phase,
          settings.reviewDispatchEpoch ?? 0
        ))
      )
        throw new Error('Review dispatch is temporarily unavailable');
      return null;
    }
    if (call.status === 'reserved' && Date.now() - call.startedAt > 20 * 60_000)
      throw new ProductionError(
        'A review request has an uncertain outcome. Its full cost remains reserved; it will not be submitted again automatically.'
      );
    if (call.status === 'unknown') {
      if (call.recoveryUnavailableAt)
        throw new ProductionError(
          'The saved review response cannot be recovered. No further call is authorized for this review phase; its full cost remains reserved.'
        );
      // The renderer only re-reads this call's saved response; it cannot claim or
      // submit another provider request for an unknown ledger entry.
      if (
        !(await dispatchDirectorProductionReview(
          step.id,
          phase,
          settings.reviewDispatchEpoch ?? 0
        ))
      )
        throw new Error('Saved review recovery is temporarily unavailable');
      return null;
    }
    return call.status === 'complete' ? (call.receipt ?? null) : null;
  };
  const independentRecovery = canUseIndependentReviewRecovery(
    settings.reviewCalls?.[`${step.id}:primary`],
    step.stage
  );
  const primary = await getReceipt(
    independentRecovery ? 'secondary' : 'primary'
  );
  if (!primary) return { status: 'ready' };
  let decision = judgeAutoReview(primary.report, expected(primary));
  const receipts = [primary];
  if (decision === 'unknown')
    return {
      status: 'failed',
      error:
        'The model could not verify every required media input. Review evidence was retained without treating it as approval.',
    };
  if (decision === 'arbitrate' && step.stage !== 'quality_review') {
    if (independentRecovery)
      return {
        status: 'failed',
        error:
          'The independent recovery review remains uncertain. No extra arbitration or media generation was approved.',
      };
    const arbitration = await getReceipt('arbitration');
    if (!arbitration) return { status: 'ready' };
    receipts.push(arbitration);
    decision = judgeAutoReview(arbitration.report, expected(arbitration));
    if (decision === 'unknown' || decision === 'arbitrate')
      return {
        status: 'failed',
        error:
          'Independent review did not resolve the uncertain judgment. Both reviews remain saved; no further model call or media generation was approved.',
      };
  }
  // A first-frame false positive otherwise buys an expensive video before the
  // complete-film gate can catch it. Verify primary passes independently first.
  if (
    (step.stage === 'frame_review' ||
      (step.stage === 'video_review' &&
        Number((step.input as any).reviewWindowMs) > 0)) &&
    decision === 'pass' &&
    receipts.length === 1 &&
    !independentRecovery
  ) {
    const secondary = await getReceipt('secondary');
    if (!secondary) return { status: 'ready' };
    receipts.push(secondary);
    if (JSON.stringify(secondary.media) !== JSON.stringify(primary.media))
      throw new ProductionError(
        'Independent frame reviewers did not inspect the same media'
      );
    decision = judgeAutoReview(secondary.report, expected(secondary));
    if (decision === 'unknown' || decision === 'arbitrate')
      return {
        status: 'failed',
        error:
          'Independent frame review remains uncertain. No video generation was approved.',
      };
  }
  if (step.stage === 'quality_review') {
    const preview = parents
      .map((p) => p.output as ProductionOutput)
      .find((o) => o?.type === 'export');
    if (preview?.type !== 'export')
      throw new ProductionError('The final review has no completed preview');
    const state = await getDirectorQualityState(
      run.userId,
      run.storyId,
      preview.exportId
    );
    if (!state?.fingerprint || !state.current)
      throw new ProductionError(
        'The cut changed after rendering. Re-render before review.'
      );
    if (state.finalGate.allowed)
      return {
        status: 'succeeded',
        output: {
          type: 'quality',
          fingerprint: state.fingerprint,
          reviewIds: state.review ? [state.review.id] : [],
        },
      };
    decision = judgeAutoReview(primary.report, {
      ...expected(primary),
      clipIds: state.shots.map((s) => s.clipId),
    });
    if (decision === 'pass') {
      const secondary = await getReceipt('secondary');
      if (!secondary) return { status: 'ready' };
      receipts.push(secondary);
      if (JSON.stringify(secondary.media) !== JSON.stringify(primary.media))
        throw new ProductionError(
          'Independent reviewers did not inspect the same complete media'
        );
      decision = judgeAutoReview(secondary.report, {
        ...expected(secondary),
        clipIds: state.shots.map((s) => s.clipId),
      });
    }
    if (decision !== 'pass') {
      const report = receipts.at(-1)!.report;
      const defective = report.shots.find((shot) =>
        Object.values(shot.checks).some((c) => c.result === 'fail')
      );
      const window = state.shots.find((s) => s.clipId === defective?.clipId);
      if (window?.shotId && defective) {
        const scope = Object.entries(defective.checks).find(
          ([, c]) => c.result === 'fail'
        )?.[0];
        const stage = ['identity', 'wardrobe', 'sceneProps'].includes(
          scope ?? ''
        )
          ? 'frame'
          : scope === 'voice' || scope === 'speaker'
            ? 'dialogue'
            : scope === 'lipSync'
              ? 'lipsync'
              : scope === 'subtitles'
                ? 'dialogue_placement'
                : 'video';
        const [target] = await db()
          .select()
          .from(s.directorProductionStep)
          .where(
            and(
              eq(s.directorProductionStep.runId, run.id),
              eq(s.directorProductionStep.shotId, window.shotId),
              eq(s.directorProductionStep.stage, stage),
              eq(s.directorProductionStep.status, 'succeeded')
            )
          )
          .orderBy(s.directorProductionStep.createdAt)
          .limit(1);
        if (target) return automaticRework(current, target, report, step.id);
      }
      return {
        status: 'failed',
        error:
          'The complete-film review has unresolved defects or missing evidence; no final delivery was approved.',
      };
    }
    const media = primary.media;
    const saved = await saveDirectorQualityReview(run.userId, run.storyId, {
      exportId: preview.exportId,
      expectedFingerprint: state.fingerprint,
      playbackConfirmed: false,
      reviewMethod: 'model_audio_video',
      modelEvidence: {
        sourceOutputKey: media.sourceOutputKey,
        sourceSha256: media.sourceSha256,
        durationMs: media.durationMs,
        videoFrameCount: media.frameCount,
        reviewedFrameCount: media.frameCount,
        fullAudioReviewed: true,
        reports: receipts.map((r) => ({
          model: r.model,
          requestId: r.requestId,
          receiptUrl: r.receiptUrl,
          receiptSha256: r.receiptSha256,
          verdict: 'pass',
        })),
      },
      shots: state.shots.map((window) => ({
        clipId: window.clipId,
        shotId: window.shotId,
        versionId: window.versionId,
        fullPlaybackConfirmed: false,
        checkpointsMs: [0.16, 0.5, 0.84].map((f) =>
          Math.floor(window.startMs + (window.endMs - window.startMs) * f)
        ),
        checks: Object.fromEntries(
          Object.keys(primary.report.checks).map((key) => [
            key,
            {
              result: 'pass',
              notes: receipts
                .map(
                  (r) =>
                    `${r.model}: ${r.report.shots.find((s) => s.clipId === window.clipId)!.checks[key as keyof AutoReviewReport['checks']].notes}`
                )
                .join('\n')
                .slice(0, 2000),
            },
          ])
        ),
      })),
    });
    if (!saved.ok) throw new ProductionError(saved.message);
    if (!saved.state.finalGate.allowed)
      return {
        status: 'failed',
        error: saved.state.finalGate.reasons.join('; '),
      };
    return {
      status: 'succeeded',
      output: {
        type: 'quality',
        fingerprint: state.fingerprint,
        reviewIds: saved.state.review ? [saved.state.review.id] : [],
      },
    };
  }
  if (decision !== 'pass' && (step.input as any).reviewWindowMs)
    return {
      status: 'failed',
      error:
        'The complete planned cut did not pass review. Its source and reports remain saved; this review-only action does not generate another video.',
    };
  if (decision !== 'pass')
    return automaticRework(current, step, receipts.at(-1)!.report, step.id);
  const source = parents
    .map((p) => p.output as ProductionOutput)
    .find((o) => o && ['audio', 'shot_version'].includes(o.type));
  if (!source) throw new ProductionError('The reviewed source was removed');
  if (!(await select())) return { status: 'ready' };
  return { status: 'succeeded', output: source };
}

async function automaticRework(
  run: Run,
  step: Step,
  report: AutoReviewReport,
  reviewStepId: string
): Promise<Outcome> {
  const policy = (run.settings as ReviewSettings).autoReview!;
  const paidStage = automaticReviewReworkStage(step.stage, report);
  const paid = await db()
    .select({ jobId: s.directorProductionStep.jobId })
    .from(s.directorProductionStep)
    .where(
      and(
        eq(s.directorProductionStep.runId, run.id),
        eq(s.directorProductionStep.subjectId, step.subjectId),
        eq(s.directorProductionStep.stage, paidStage)
      )
    );
  if (
    paid.filter((p: { jobId: string | null }) => p.jobId).length >=
    policy.maxReworksPerStage + 1
  )
    return {
      status: 'failed',
      error:
        'This stage reached the authorized automatic rework limit. All candidates and reviews remain saved.',
    };
  const scope = paidStage;
  if (!['frame', 'video', 'dialogue', 'lipsync'].includes(scope))
    return {
      status: 'failed',
      error:
        'The model found a defect requiring an editorial change before further generation.',
    };
  const failed = Object.entries(report.checks).filter(
    ([key, c]) =>
      applicableReviewChecks(step.stage).includes(key) && c.result !== 'pass'
  );
  if (!failed.length)
    return {
      status: 'failed',
      error:
        'The dialogue transcription differs from the approved line. Correct its pronunciation before another lip-sync generation.',
    };
  const reason = failed
    .map(([key, value]) => `${key}: ${value.notes}`)
    .join('\n')
    .slice(0, 1800);
  await reworkDirectorProduction(
    run.userId,
    run.storyId,
    {
      runId: run.id,
      stepId: step.id,
      requestKey: `auto-review:${reviewStepId}`,
      scope: scope as 'frame' | 'video' | 'dialogue' | 'lipsync',
      reason,
      budgetLimit: run.budgetLimit,
    },
    true
  );
  return { status: 'ready' };
}
