import { pinyin } from 'pinyin-pro';
import { z } from 'zod';

export const ProductionAutoReview = z
  .object({
    budgetUsd: z.number().positive().max(10),
    maxReworksPerStage: z.number().int().min(0).max(2).default(2),
  })
  .strict();
export const AutoReviewCheck = z
  .object({
    result: z.enum(['pass', 'fail', 'unknown']),
    severity: z.enum(['objective', 'subjective']),
    notes: z.string().min(1).max(2000),
  })
  .strict();
export const AutoReviewReport = z
  .object({
    accessedMedia: z.boolean(),
    heardFullAudio: z.boolean(),
    observedFrameCount: z.number().int().nonnegative(),
    transcript: z.string().max(10000),
    checks: z
      .object({
        identity: AutoReviewCheck,
        wardrobe: AutoReviewCheck,
        sceneProps: AutoReviewCheck,
        action: AutoReviewCheck,
        speaker: AutoReviewCheck,
        voice: AutoReviewCheck,
        lipSync: AutoReviewCheck,
        subtitles: AutoReviewCheck,
      })
      .strict(),
    shots: z
      .array(
        z
          .object({
            clipId: z.string(),
            checks: z
              .object({
                identity: AutoReviewCheck,
                wardrobe: AutoReviewCheck,
                sceneProps: AutoReviewCheck,
                action: AutoReviewCheck,
                speaker: AutoReviewCheck,
                voice: AutoReviewCheck,
                lipSync: AutoReviewCheck,
                subtitles: AutoReviewCheck,
              })
              .strict(),
          })
          .strict()
      )
      .max(200),
  })
  .strict();
export type AutoReviewReport = z.infer<typeof AutoReviewReport>;
/** Some models repeat a single-shot verdict using a flat summary. Accept that
 * spelling only when it names this exact shot (and, if supplied, stage) and agrees with the complete
 * typed checks. Full-film clip reports remain strict. Raw responses are retained. */
export function parseStageReviewReport(
  raw: unknown,
  stage: string,
  shotId: string | null
): AutoReviewReport {
  const strict = AutoReviewReport.safeParse(raw);
  if (strict.success) return strict.data;
  if (stage === 'quality_review' || !shotId || !raw || typeof raw !== 'object')
    throw strict.error;
  let value = raw as Record<string, unknown>;
  // Some providers ignore JSON Schema and put the exact single-shot breakdown
  // inside `checks`. Relocate only this unambiguous spelling; validate every
  // original check and preserve failures. Never merge two competing reports.
  if (
    !Object.hasOwn(value, 'shots') &&
    value.checks &&
    typeof value.checks === 'object' &&
    !Array.isArray(value.checks) &&
    Object.hasOwn(value.checks, 'shots')
  ) {
    const { shots, ...checks } = value.checks as Record<string, unknown>;
    const relocated = AutoReviewReport.safeParse({ ...value, checks, shots });
    if (
      relocated.success &&
      (relocated.data.shots.length === 0 ||
        (relocated.data.shots.length === 1 &&
          relocated.data.shots[0].clipId === shotId))
    )
      return relocated.data;
    // Flat legacy summaries still pass through the exact-shot/verdict checks
    // below. Unknown fields or invalid nested checks remain errors.
    value = { ...value, checks, shots };
  }
  const summary = z
    .array(
      z
        .object({
          shotId: z.literal(shotId),
          stage: z.literal(stage).optional(),
          result: z.enum(['pass', 'fail', 'unknown']),
          notes: z.string().min(1).max(4000),
        })
        .strict()
    )
    .length(1)
    .safeParse(value.shots);
  if (!summary.success) throw strict.error;
  const report = AutoReviewReport.parse({ ...value, shots: [] });
  const checks = Object.entries(report.checks)
    .filter(([key]) => applicableReviewChecks(stage).includes(key))
    .map(([, check]) => check);
  const verdict = checks.some((check) => check.result === 'fail')
    ? 'fail'
    : checks.some((check) => check.result === 'unknown')
      ? 'unknown'
      : 'pass';
  if (summary.data[0].result !== verdict) throw strict.error;
  return { ...report, shots: [{ clipId: shotId, checks: report.checks }] };
}
export type ReviewReceipt = {
  model: string;
  requestId: string;
  receiptUrl: string;
  receiptSha256: string;
  report: AutoReviewReport;
  costUsd: number | null;
  media: {
    sourceSha256: string;
    sourceOutputKey: string;
    durationMs: number;
    frameCount: number;
    hasAudio: boolean;
  };
};
export type ReviewCall = {
  status: 'reserved' | 'complete' | 'unknown';
  stepId: string;
  phase: string;
  model: string;
  sourceHash: string;
  reservedUsd: number;
  startedAt: number;
  receipt?: ReviewReceipt;
  error?: string;
  /** A server-side recovery read confirmed the saved response is absent. */
  recoveryUnavailableAt?: number;
};
export type ReviewLedger = Record<string, ReviewCall>;
/** A completed response failed structural validation, rather than a network
 * request whose outcome is still unknown. Never infer this from free text. */
export function isInvalidReviewResponse(error: string | null | undefined) {
  try {
    const issues = JSON.parse(error ?? 'null');
    return (
      Array.isArray(issues) &&
      issues.length > 0 &&
      issues.every(
        (issue) =>
          issue &&
          typeof issue.code === 'string' &&
          Array.isArray(issue.path) &&
          typeof issue.message === 'string'
      )
    );
  } catch {
    return false;
  }
}
export function canUseIndependentReviewRecovery(
  call: ReviewCall | undefined,
  stage: string
) {
  return !!(
    call?.status === 'unknown' &&
    call.phase === 'primary' &&
    call.recoveryUnavailableAt &&
    [
      'frame_review',
      'video_review',
      'dialogue_review',
      'lipsync_review',
    ].includes(stage)
  );
}
export function reviewSpend(calls: ReviewLedger): number {
  return Object.values(calls).reduce(
    (sum, call) =>
      sum +
      (call.status === 'complete' && call.receipt?.costUsd != null
        ? Math.max(0, call.receipt.costUsd)
        : call.reservedUsd),
    0
  );
}
export function normalizeSpokenText(text: string): string {
  return (
    text
      .normalize('NFKC')
      .replace(/[\p{P}\p{Z}\p{S}\s]/gu, '')
      .toLowerCase()
      // These written pronouns are indistinguishable in Mandarin audio. This
      // normalization applies to listening only, never to rendered subtitles.
      .replace(/[她它]/g, '他')
  );
}
/** ASR spelling is not audible: Mandarin homophones may use different written
 * characters. Preserve syllable boundaries and tones; never use this for captions.
 * Non-Mandarin locales and non-Han tokens keep the exact-text comparison. */
export function spokenTranscriptMatches(
  heard: string,
  expected: string,
  locale?: string
): boolean {
  const actual = normalizeSpokenText(heard);
  const target = normalizeSpokenText(expected);
  if (actual === target) return true;
  if (!/^zh(?:-(?:cn|sg|hans)(?:-|$)|$)/i.test(locale ?? '')) return false;
  const reading = (text: string) =>
    text
      .split(/(\p{Script=Han}+)/u)
      .filter(Boolean)
      .flatMap((part) =>
        /^\p{Script=Han}+$/u.test(part)
          ? pinyin(part, { type: 'array', toneType: 'num' }).map(
              (syllable) => `han:${syllable}`
            )
          : [`literal:${part}`]
      )
      .join('|');
  return reading(actual) === reading(target);
}
/** A stage cannot verify media that does not exist yet. Full-film review still
 * requires every check, including all per-clip checks. Raw reports are retained. */
export function applicableReviewChecks(stage?: string): string[] {
  if (stage === 'dialogue_review') return ['speaker', 'voice'];
  if (stage === 'frame_review' || stage === 'video_review')
    return ['identity', 'wardrobe', 'sceneProps', 'action'];
  const all = [
    'identity',
    'wardrobe',
    'sceneProps',
    'action',
    'speaker',
    'voice',
    'lipSync',
    'subtitles',
  ];
  return stage === 'lipsync_review'
    ? all.filter((key) => key !== 'subtitles')
    : all;
}

/** Objective defects and inaccessible inputs cannot be voted away. */
/** Visual identity/wardrobe/scene defects need a corrected source frame first. */
export function automaticReviewReworkStage(
  stage: string,
  report: AutoReviewReport
) {
  if (
    ['video_review', 'lipsync_review'].includes(stage) &&
    (['identity', 'wardrobe', 'sceneProps'] as const).some(
      (key) => report.checks[key].result === 'fail'
    )
  )
    return 'frame';
  return stage.replace('_review', '');
}

export function judgeAutoReview(
  report: AutoReviewReport,
  expected: {
    stage?: string;
    audio: boolean;
    frames: number;
    transcript?: string;
    locale?: string;
    clipIds?: string[];
  }
): 'pass' | 'fail' | 'arbitrate' | 'unknown' {
  if (
    !report.accessedMedia ||
    (expected.audio && !report.heardFullAudio) ||
    report.observedFrameCount !== expected.frames
  )
    return 'unknown';
  if (
    expected.transcript !== undefined &&
    !spokenTranscriptMatches(
      report.transcript,
      expected.transcript,
      expected.locale
    )
  )
    return 'fail';
  if (
    expected.clipIds &&
    (new Set(report.shots.map((s) => s.clipId)).size !==
      expected.clipIds.length ||
      expected.clipIds.some((id) => !report.shots.some((s) => s.clipId === id)))
  )
    return 'unknown';
  const applicable = applicableReviewChecks(expected.stage);
  const checks = [
    ...Object.entries(report.checks)
      .filter(([key]) => applicable.includes(key))
      .map(([, check]) => check),
    ...report.shots.flatMap((s) =>
      Object.entries(s.checks)
        .filter(([key]) => applicable.includes(key))
        .map(([, check]) => check)
    ),
  ];
  if (checks.some((c) => c.result === 'fail' && c.severity === 'objective'))
    return 'fail';
  if (checks.some((c) => c.result === 'unknown')) {
    // A complete still-image review can be uncertain about its interpretation
    // (for example, asking a first frame to prove subsequent motion). Send that
    // uncertainty to the independent reviewer, never convert it into approval.
    // Missing media, objective uncertainty and final-film checks stay blocking.
    if (
      expected.stage === 'frame_review' &&
      checks
        .filter((c) => c.result === 'unknown')
        .every((c) => c.severity === 'subjective')
    )
      return 'arbitrate';
    return 'unknown';
  }
  return checks.some((c) => c.result === 'fail') ? 'arbitrate' : 'pass';
}
