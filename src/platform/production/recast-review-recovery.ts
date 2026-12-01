import {
  recastReviewAttemptNumber,
  recastReviewEntries,
  recastReviewOverspent,
  type RecastProgress,
  type RecastReviewRecord,
} from '@/shared/contracts/director-reference-recast';

import { reviewCallState, type ReviewCallLike } from './recast-guards';
import {
  parseRecastReviewReceipt,
  RecastReviewError,
  recastReviewReceiptCostUsd,
} from './reference-review';

/**
 * Bounded native recovery for paid reviews that ended with an HTTP-success
 * provider response but no usable report.
 *
 * The only recoverable failure is `unusable_report` (a real paid receipt whose
 * content is a schema echo or otherwise not a strict report). It may be retried
 * exactly once as a separate durable attempt with the corrected JSON-object
 * request mode. Transport-unknown calls, provider errors, inaccessible media,
 * active reservations, overspend and unrelated visual failures are never
 * cleared or resent.
 */

/**
 * Find paid reviews whose outcome is still live anywhere in the cast lineage:
 * current characters, archived costume images and every superseded cast
 * revision. A receipt, an explicit terminal/reconciliation marker or a settled
 * status is terminal historical evidence and is preserved (its reservation
 * stays in spend) rather than turned into a permanent block.
 */
export interface RecastUnresolvedReview {
  revision: number;
  label: string;
  archived: boolean;
  candidateIndex?: number;
  attempt?: number;
  record: ReviewCallLike;
}

export function findUnresolvedRecastReviews(
  revisions: RecastProgress[]
): RecastUnresolvedReview[] {
  const unresolved: RecastUnresolvedReview[] = [];
  for (const revision of revisions) {
    for (const entry of recastReviewEntries(revision.characters)) {
      if (reviewCallState(entry.record) === 'live')
        unresolved.push({
          revision: revision.revision,
          label: entry.label,
          archived: Boolean(entry.archived),
          candidateIndex: entry.candidateIndex,
          record: entry.record,
        });
      // A preserved attempt can still be the only evidence of an unresolved
      // paid call even when the current report settled.
      for (const attempt of entry.record.attempts ?? []) {
        if (reviewCallState(attempt) !== 'live') continue;
        unresolved.push({
          revision: revision.revision,
          label: `${entry.label}:attempt${attempt.attempt}`,
          archived: Boolean(entry.archived),
          candidateIndex: entry.candidateIndex,
          attempt: attempt.attempt,
          record: attempt,
        });
      }
    }
  }
  return unresolved;
}

/** Which review the deterministic stop reason came from. New records persist
 * `failedReviewKey`; legacy paused records are inferred from the model name in
 * the saved message so the existing production pause can be recovered. */
export function inferRecastFailedReviewKey(
  reason: string,
  reviews: Record<string, RecastReviewRecord>
): string | undefined {
  // Match the model named in the saved pause across every review, including a
  // receipt that was just settled for free: the pause predates that settlement.
  const matchingModel = Object.entries(reviews).filter(
    ([, review]) => review.model && reason.includes(review.model)
  );
  if (matchingModel.length === 1) return matchingModel[0][0];
  const unresolved = Object.entries(reviews).filter(
    ([, review]) =>
      review.status !== 'complete' && Boolean(review.request || review.receipt)
  );
  if (unresolved.length === 1 && /visual review/i.test(reason))
    return unresolved[0][0];
  return undefined;
}

/**
 * Parse every saved receipt that has no settlement yet. A valid report settles
 * for free (no inference); an unusable one keeps its known provider cost and is
 * marked for the explicit retry planning below. This function never authorizes
 * or sends a paid call.
 */
export function recoverSavedRecastReviewReceipts(recast: RecastProgress): {
  recovered: string[];
  unusable: string[];
  changed: boolean;
} {
  const recovered: string[] = [];
  const unusable: string[] = [];
  let changed = false;
  for (const entry of recastReviewEntries(recast.characters)) {
    // Archived costume images are audit/spend history. They are never settled,
    // retried or allowed to clear a pause; their unresolved reservation stays
    // counted by the spend helper.
    if (entry.archived) continue;
    const review = entry.record;
    if (review.status === 'complete') continue;
    if (!review.request || !review.receipt) continue;
    try {
      const result = parseRecastReviewReceipt(review.request, review.receipt);
      Object.assign(review, {
        status: 'complete',
        requestId: result.requestId,
        report: result.report,
        costUsd: result.costUsd,
        costExceeded: result.costExceeded,
        error: undefined,
        failureKind: undefined,
        recoveredAt: Date.now(),
      });
      recovered.push(entry.label);
      changed = true;
    } catch (error) {
      const kind =
        error instanceof RecastReviewError ? error.kind : 'provider_error';
      // Any receipt-bearing failure consumed a paid call. A valid known cost is
      // accounted; an absent/invalid one keeps the original reservation through
      // the spend helper. Only an unusable report may be retried.
      const costUsd =
        review.costUsd ?? recastReviewReceiptCostUsd(review.receipt);
      const failureKind = review.failureKind ?? kind;
      const costExceeded =
        costUsd != null
          ? costUsd > (review.request?.reservedUsd ?? review.reservedUsd) + 1e-9
          : false;
      if (
        costUsd !== review.costUsd ||
        failureKind !== review.failureKind ||
        (costExceeded && !review.costExceeded)
      )
        changed = true;
      review.costUsd = costUsd;
      review.failureKind = failureKind;
      if (costExceeded) review.costExceeded = true;
      if (kind === 'unusable_report') {
        const attempt = recastReviewAttemptNumber(review);
        if (review.attempt !== attempt) changed = true;
        review.attempt = attempt;
        unusable.push(entry.label);
      }
    }
  }
  return { recovered, unusable, changed };
}

/**
 * Clear only a review-derived stop reason whose own review is now settled or
 * authorized. Candidate-generation failures, budget stops, visual failures and
 * any other unrelated reason are left untouched.
 */
export function clearRecoveredRecastReviewFailures(
  recast: RecastProgress,
  settledOrAuthorized: Iterable<string>
): boolean {
  const settled = new Set(settledOrAuthorized);
  let changed = false;
  for (const [entityKey, character] of Object.entries(recast.characters)) {
    const clearedCostumeReasons = new Set<string>();
    for (const [appearanceKey, appearance] of Object.entries(
      character.appearances ?? {}
    )) {
      if (!appearance.failedReason) continue;
      const prefix = `${entityKey}:${appearanceKey}:`;
      const settledForAppearance = [...settled].filter((label) =>
        label.startsWith(prefix)
      );
      const key =
        appearance.failedReviewKey ??
        inferRecastFailedReviewKey(
          appearance.failedReason,
          appearance.reviews ?? {}
        ) ??
        (settledForAppearance.length === 1 &&
        /visual review/i.test(appearance.failedReason)
          ? settledForAppearance[0].slice(prefix.length)
          : undefined);
      if (key && settled.has(`${prefix}${key}`)) {
        clearedCostumeReasons.add(appearance.failedReason);
        delete appearance.failedReason;
        delete appearance.failedReviewKey;
        changed = true;
      }
    }
    if (!character.failedReason) continue;
    const key =
      character.failedReviewKey ??
      inferRecastFailedReviewKey(
        character.failedReason,
        character.reviews ?? {}
      );
    if (
      (key && settled.has(`${entityKey}:${key}`)) ||
      clearedCostumeReasons.has(character.failedReason)
    ) {
      delete character.failedReason;
      delete character.failedReviewKey;
      changed = true;
    }
  }
  return changed;
}

function overspendDetails(review: RecastReviewRecord): string[] {
  if (!recastReviewOverspent(review)) return [];
  const details: string[] = [];
  const reserved = review.request?.reservedUsd ?? review.reservedUsd;
  if (
    review.costExceeded ||
    (review.costUsd != null && review.costUsd > reserved + 1e-9)
  )
    details.push('the paid review cost exceeded its validated reservation');
  for (const attempt of review.attempts ?? []) {
    const attemptReserved = attempt.request?.reservedUsd ?? attempt.reservedUsd;
    if (attempt.costUsd != null && attempt.costUsd > attemptReserved + 1e-9)
      details.push(
        `preserved attempt ${attempt.attempt} cost exceeded its validated reservation`
      );
  }
  return details.length
    ? details
    : ['a paid review exceeded its validated reservation'];
}

/**
 * Any paid attempt — current or archived — whose actual cost exceeded its own
 * validated reservation permanently blocks review recovery. An overspend is a
 * money-control pause, never something a later well-formed report may clear.
 * Marking the durable flag also keeps the retry action out of the normal UI.
 */
export function markRecastReviewOverspend(recast: RecastProgress): string[] {
  const blockers: string[] = [];
  for (const entry of recastReviewEntries(recast.characters)) {
    const details = overspendDetails(entry.record);
    if (!details.length) continue;
    entry.record.costExceeded = true;
    for (const detail of details) blockers.push(`${entry.label}: ${detail}`);
  }
  return blockers;
}

function pendingFailureReasons(recast: RecastProgress) {
  const reasons: string[] = [];
  for (const [entityKey, character] of Object.entries(recast.characters)) {
    if (character.failedReason)
      reasons.push(`${entityKey}: ${character.failedReason}`);
    for (const [appearanceKey, appearance] of Object.entries(
      character.appearances ?? {}
    ))
      if (appearance.failedReason)
        reasons.push(
          `${entityKey}:${appearanceKey}: ${appearance.failedReason}`
        );
  }
  return reasons;
}

export interface RecastReviewRecoveryPlan {
  status: 'recovered' | 'retry_authorized' | 'not_recoverable' | 'blocked';
  recovered: string[];
  authorized: string[];
  blocked: string[];
}

/**
 * Plan recovery on a draft copy of the recast progress. It mutates that copy
 * (settles valid receipts, marks at most one corrected retry per review and
 * clears only review-derived stop reasons). The caller persists it only when
 * `status` is `recovered` or `retry_authorized`; a blocked plan is discarded.
 */
export function planUnusableRecastReviewRecovery(
  recast: RecastProgress,
  now = Date.now()
): RecastReviewRecoveryPlan {
  const { recovered } = recoverSavedRecastReviewReceipts(recast);
  const recoveredSet = new Set(recovered);
  const authorized: string[] = [];
  const blocked: string[] = [...markRecastReviewOverspend(recast)];

  // Check every current and archived overspend before authorizing a retry or
  // clearing a pause: a well-formed receipt must never unlock a money pause.
  if (blocked.length)
    return { status: 'blocked', recovered: [], authorized: [], blocked };

  for (const entry of recastReviewEntries(recast.characters)) {
    if (recoveredSet.has(entry.label)) continue;
    // An archived image's receipt cannot authorize a new paid call or clear a
    // later stop; its cost/overspend is still enforced by the fence above.
    if (entry.archived) continue;
    const review = entry.record;
    if (review.status === 'complete') {
      if (review.costExceeded)
        blocked.push(`${entry.label}: settled review cost exceeded`);
      continue;
    }
    if (review.status === 'reserved' && !review.receipt) {
      blocked.push(`${entry.label}: active or unresolved reservation`);
      continue;
    }
    if (!review.request || !review.receipt) {
      blocked.push(`${entry.label}: no saved provider receipt`);
      continue;
    }
    if (review.failureKind !== 'unusable_report') {
      blocked.push(
        `${entry.label}: ${review.failureKind ?? 'not a known unusable report'}`
      );
      continue;
    }
    if (recastReviewAttemptNumber(review) >= 2) {
      blocked.push(`${entry.label}: the one corrected retry was already used`);
      continue;
    }
    if (review.retryAuthorizedAt) {
      // Already authorized durably: a repeated click must not create another
      // paid attempt, but the pending retry remains visible.
      authorized.push(entry.label);
      continue;
    }
    review.retryAuthorizedAt = now;
    review.attempt = recastReviewAttemptNumber(review);
    authorized.push(entry.label);
  }

  clearRecoveredRecastReviewFailures(recast, [...recovered, ...authorized]);

  for (const reason of pendingFailureReasons(recast))
    blocked.push(`${reason} (not caused by a recoverable review)`);

  const status: RecastReviewRecoveryPlan['status'] = blocked.length
    ? 'blocked'
    : authorized.length
      ? 'retry_authorized'
      : recovered.length
        ? 'recovered'
        : 'not_recoverable';
  return { status, recovered, authorized, blocked };
}
