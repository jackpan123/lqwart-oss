import { ProductionError } from './runtime';

/**
 * Review-call classification is evidence based, never age based.
 *
 * Only an explicit receipt/recovery marker, a terminal step, or a permanent
 * run fence (cancelled/succeeded/stale) may turn a paid call into a terminal
 * historical unknown. Paused runs, live leases and malformed/pending entries
 * stay `live` so no unresolved work is bypassed.
 */
export interface ReviewCallLike {
  status?: string;
  startedAt?: number;
  reservedUsd?: number;
  receipt?: unknown;
  recoveryUnavailableAt?: number;
  /** Explicit read-only owner reconciliation for this exact call. */
  terminal?: boolean;
}

export interface ReviewCallContext {
  /** Run owning the call. Cancelled/succeeded/stale runs can never resume it. */
  runStatus?: string | null;
  /** Run lease is still valid: paid work may be in flight. */
  hasLiveLease?: boolean;
  /** Step status for run-owned calls. */
  stepStatus?: string | null;
  /** Explicit read-only reconciliation recorded by the owner action. */
  reconciled?: boolean;
}

const TERMINAL_RUN = new Set(['cancelled', 'succeeded', 'stale']);
const TERMINAL_STEP = new Set([
  'succeeded',
  'failed',
  'cancelled',
  'superseded',
]);

export function reviewCallState(
  call: ReviewCallLike,
  context: ReviewCallContext = {}
): 'live' | 'terminalUnknown' | 'settled' {
  if (call.status === 'complete' || call.status === 'failed') return 'settled';
  if (context.reconciled || call.terminal) return 'terminalUnknown';
  if (call.recoveryUnavailableAt) return 'terminalUnknown';
  if (call.receipt) return 'terminalUnknown';
  if (context.hasLiveLease) return 'live';
  if (context.runStatus && TERMINAL_RUN.has(context.runStatus))
    return 'terminalUnknown';
  if (context.stepStatus && TERMINAL_STEP.has(context.stepStatus))
    return 'terminalUnknown';
  // reserved/unknown/malformed: fail closed.
  return 'live';
}

export function splitReviewCalls(
  settings: unknown,
  context: {
    runStatus?: string | null;
    hasLiveLease?: boolean;
    stepStatuses?: Map<string, string>;
    reconciledKeys?: Set<string>;
  } = {}
): {
  live: Array<[string, ReviewCallLike]>;
  terminalUnknown: Array<[string, ReviewCallLike]>;
} {
  const calls =
    (settings as { reviewCalls?: Record<string, ReviewCallLike> } | null)
      ?.reviewCalls ?? {};
  const live: Array<[string, ReviewCallLike]> = [],
    terminalUnknown: Array<[string, ReviewCallLike]> = [];
  for (const [key, call] of Object.entries(calls)) {
    const stepId = key.slice(0, Math.max(0, key.lastIndexOf(':')));
    const state = reviewCallState(call, {
      runStatus: context.runStatus,
      hasLiveLease: context.hasLiveLease,
      stepStatus: context.stepStatuses?.get(stepId),
      reconciled: context.reconciledKeys?.has(key) ?? false,
    });
    if (state === 'live') live.push([key, call]);
    else if (state === 'terminalUnknown') terminalUnknown.push([key, call]);
  }
  return { live, terminalUnknown };
}

/**
 * Compatibility helper: throws when any call is live, returns the terminal
 * historical unknowns that keep their reservations in the inherited budget.
 */
export function checkReviewCallsDrained(
  settings: unknown,
  context: {
    runStatus?: string | null;
    hasLiveLease?: boolean;
    stepStatuses?: Map<string, string>;
    reconciledKeys?: Set<string>;
  } = {}
): Array<[string, ReviewCallLike]> {
  const { live, terminalUnknown } = splitReviewCalls(settings, context);
  if (live.length)
    throw new ProductionError(
      `A model review (${live[0][0]}) may still be in flight. Wait for it to end before recasting.`
    );
  return terminalUnknown;
}

export function remainingReviewBudgetUsd(
  authorizedUsd: number,
  spentUsd: number
): number {
  return Math.max(
    0,
    Math.round((authorizedUsd - Math.max(0, spentUsd)) * 10000) / 10000
  );
}

/** Candidate prompt: a multi-view design sheet the reviewers can actually
 * judge for cross-view identity consistency, not a single flattering portrait. */
export function recastCandidatePrompt(input: {
  name: string;
  description: string;
  appearanceDescription: string;
  styleBrief: string;
}): string {
  return [
    `Character design sheet for ${input.name}.`,
    `Script identity and age constraints: ${input.description}`,
    `Required look/wardrobe: ${input.appearanceDescription}`,
    `Owner visual direction (must be honoured): ${input.styleBrief}`,
    'Create one image containing front, three-quarter and side views of the same adult person, with consistent facial features and a neutral studio background. Photorealistic, cinematic short-drama casting portrait, no text, no logos, no collage borders.',
  ].join('\n');
}

/**
 * Costume sheets are scoped to one active look. The approved selected-face
 * reference carries identity and legitimate aesthetics; shared narrative,
 * emotion, scene and other-wardrobe text is deliberately not included here.
 */
export function recastCostumeSheetPrompt(input: {
  costumePrompt?: string;
  appearanceDescription: string;
}): string {
  return [
    'COSTUME REFERENCE SHEET — active look only.',
    'PRECEDENCE: the active costume below is the only clothing requirement in every view. Reference images may show different clothing (including other coats or uniforms), vehicles, scenes or dramatic expressions. They are not the active costume: never copy or require clothing that differs from the active costume below. The active costume itself is required in every view.',
    'IDENTITY: the first reference image is the approved selected face. Preserve the identical adult face, age, bone structure, hair colour/style and natural skin texture in every view; this is not a new casting.',
    `ACTIVE COSTUME (governs clothing in every view): ${input.appearanceDescription}`,
    input.costumePrompt?.trim()
      ? `ACTIVE COSTUME DETAIL (clothing for this look only): ${input.costumePrompt.trim()}`
      : '',
    'REQUIRED VIEWS in one image: front face-detail view with visible cheeks, three-quarter face-detail view with visible cheeks, side face-detail view with visible cheeks, and one full-body view of the same person, consistent face and proportions, with the exact active costume in every view.',
    'NEUTRAL SHEET in every view: dry cheeks and calm eyes, no tears, tear streaks or wet highlights; plain seamless studio background only; no scene, vehicle, interior, action or narrative; only the active costume described above.',
    'No text, logos, extra people or collage borders.',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Turn failed checks into concise positive visual targets. Raw reviewer prose
 * is history/audit data and is never injected into generation instructions.
 */
export function compileCostumeCorrections(
  failedChecks: Array<{ key: string; notes?: string }>
): string[] {
  const corrections = new Set<string>();
  for (const { key } of failedChecks) {
    const check = key.split('.').pop() ?? key;
    switch (check) {
      case 'dryCheeks':
        corrections.add(
          'In every view: dry cheeks and calm eyes; no tears, tear streaks or wet highlights.'
        );
        break;
      case 'activeWardrobe':
      case 'wardrobe':
        corrections.add(
          'In every view: wear the exact active costume described above; do not add clothing that is not part of that active costume.'
        );
        break;
      case 'plainBackground':
        corrections.add(
          'In every view: plain seamless neutral studio background; no scene, vehicle, interior or action.'
        );
        break;
      case 'identity':
        corrections.add(
          'In every view: the same selected adult face and identity, not a new person.'
        );
        break;
      case 'multiView':
        corrections.add(
          'Front, three-quarter and side face-detail views plus one full-body view must show the same person and the same active costume.'
        );
        break;
      case 'age':
        corrections.add(
          'In every view: the same adult age as the selected face.'
        );
        break;
      case 'presence':
        corrections.add(
          'In every view: calm natural screen presence; no theatrical distress.'
        );
        break;
      case 'physique':
        corrections.add('In every view: natural adult proportions.');
        break;
      case 'referenceStyle':
        corrections.add(
          "Match the selected face's approved adult aesthetic; do not copy reference tears, poses or backgrounds. Follow the active costume above for clothing."
        );
        break;
      default:
        corrections.add(
          'Keep the active costume and neutral sheet requirements in every view.'
        );
    }
  }
  return [...corrections];
}

/**
 * Correct only the observed costume defects while anchoring the selected face
 * and the exact saved wardrobe. The corrections are compiled positive targets;
 * raw notes stay in history and are never prompt authority.
 */
export function recastCostumeRepairPrompt(input: {
  costumePrompt?: string;
  appearanceDescription: string;
  failedChecks: Array<{ key: string; notes?: string }>;
}): string {
  const corrections = compileCostumeCorrections(input.failedChecks);
  return [
    'Create a replacement costume reference sheet for this same approved adult character. This is a local quality repair, not a new casting.',
    recastCostumeSheetPrompt({
      costumePrompt: input.costumePrompt,
      appearanceDescription: input.appearanceDescription,
    }),
    corrections.length
      ? `POSITIVE CORRECTION TARGETS (apply in every required view):\n- ${corrections.join('\n- ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function recastCandidateSeed(
  preparationId: string,
  revision: number,
  entityKey: string,
  candidateIndex: number
) {
  return `${preparationId}:recast:${revision}:${entityKey}:candidate:${candidateIndex}`;
}

export function recastAppearanceSeed(
  preparationId: string,
  revision: number,
  entityKey: string,
  appearanceKey: string
) {
  return `${preparationId}:recast:${revision}:${entityKey}:appearance:${appearanceKey}`;
}

/** A genuinely new costume image has its own stable identity. Redelivery of the
 * same repair reuses this seed; another permitted repair gets the next one. */
export function recastAppearanceReworkSeed(
  preparationId: string,
  revision: number,
  entityKey: string,
  appearanceKey: string,
  imageRework: number
) {
  return `${preparationId}:recast:${revision}:${entityKey}:appearance:${appearanceKey}:rework:${imageRework}`;
}

/** An explicit appearance version is a new image identity even when the
 * appearance key and cast revision are unchanged. Version 1 keeps the legacy
 * seed exactly, so existing retries and paid jobs remain idempotent. */
export function recastAppearanceVersionSeed(
  preparationId: string,
  revision: number,
  entityKey: string,
  appearanceKey: string,
  version: number
) {
  return version <= 1
    ? recastAppearanceSeed(preparationId, revision, entityKey, appearanceKey)
    : `${preparationId}:recast:${revision}:${entityKey}:appearance:${appearanceKey}:version:${version}`;
}

/** A bounded repair inside an explicit appearance version. */
export function recastAppearanceReworkVersionSeed(
  preparationId: string,
  revision: number,
  entityKey: string,
  appearanceKey: string,
  version: number,
  imageRework: number
) {
  return version <= 1
    ? recastAppearanceReworkSeed(
        preparationId,
        revision,
        entityKey,
        appearanceKey,
        imageRework
      )
    : `${preparationId}:recast:${revision}:${entityKey}:appearance:${appearanceKey}:version:${version}:rework:${imageRework}`;
}
