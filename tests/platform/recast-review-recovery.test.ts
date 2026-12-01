import {
  clearRecoveredRecastReviewFailures,
  findUnresolvedRecastReviews,
  planUnusableRecastReviewRecovery,
  recoverSavedRecastReviewReceipts,
} from '@/platform/production/recast-review-recovery';
import { expect, it } from 'vitest';

import {
  RecastReviewReport,
  type RecastCharacterState,
  type RecastProgress,
  type RecastReviewReceiptRecord,
  type RecastReviewRecord,
  type RecastReviewRequestRecord,
} from '@/shared/contracts/director-reference-recast';

import echoReceipt from '../fixtures/recast-schema-echo-receipt.json';

const MODEL = 'qwen/qwen3.8-omni-flash';
const input: RecastReviewReport = {
  accessedMedia: true,
  checks: {
    age: { result: 'pass', notes: 'adult' },
    referenceStyle: { result: 'pass', notes: 'matches' },
    presence: { result: 'pass', notes: 'strong' },
    identity: { result: 'pass', notes: 'coherent' },
    multiView: { result: 'pass', notes: 'consistent' },
    physique: { result: 'pass', notes: 'natural' },
    wardrobe: { result: 'pass', notes: 'correct' },
  },
  score: 9,
  summary: 'matches',
};

const request = (): RecastReviewRequestRecord => ({
  phase: 'primary',
  model: MODEL,
  sourceHash: 'source',
  candidateUrl: 'https://media.test/candidate-0.png',
  referenceUrls: ['https://media.test/face.png'],
  prompt: 'review prompt',
  maxTokens: 2400,
  reservedUsd: 0.151128,
  providerTag: 'alibaba',
  responseFormat: { type: 'json_schema' },
  provider: {
    only: ['alibaba'],
    order: ['alibaba'],
    allow_fallbacks: false,
    require_parameters: true,
    max_price: {},
  },
});

const receipt = (body: unknown): RecastReviewReceiptRecord => ({
  httpStatus: 200,
  body,
  at: '2026-10-20T13:15:07.678Z',
});

const validReceipt = () =>
  receipt({
    id: 'gen-valid',
    choices: [{ message: { content: JSON.stringify(input) } }],
    usage: { cost: 0.002 },
  });

const echo = () => receipt(echoReceipt.body);

const review = (
  overrides: Partial<RecastReviewRecord> = {}
): RecastReviewRecord => ({
  phase: 'primary',
  model: MODEL,
  status: 'unknown',
  reservedUsd: 0.151128,
  startedAt: 1,
  request: request(),
  receipt: echo(),
  ...overrides,
});

const progress = (
  reviewValue: RecastReviewRecord,
  failedReason?: string
): RecastProgress => {
  const character: RecastCharacterState = {
    referenceUrls: ['https://media.test/face.png'],
    styleBrief: 'adult, cinematic',
    candidateCount: 1,
    candidates: [
      {
        index: 0,
        jobId: 'candidate-job',
        url: 'https://media.test/candidate-0.png',
      },
    ],
    reviews: { '0:primary': reviewValue },
    ...(failedReason ? { failedReason } : {}),
  };
  return {
    revision: 2,
    hash: 'recast-hash',
    requestedAt: '2026-10-20T13:00:00.000Z',
    characters: { gu: character },
  };
};

const failedReason = `Visual review (${MODEL}) is unknown: Visual review returned an unusable report: schema echo. The saved receipt will be reused instead of resending inference.`;

it('authorizes exactly one corrected retry for the real sanitized schema echo', () => {
  const value = progress(review(), failedReason);
  const plan = planUnusableRecastReviewRecovery(value, 1234);
  expect(plan.status).toBe('retry_authorized');
  expect(plan.authorized).toEqual(['gu:0:primary']);
  expect(plan.recovered).toEqual([]);
  expect(plan.blocked).toEqual([]);
  const settled = value.characters.gu;
  expect(settled.failedReason).toBeUndefined();
  expect(settled.reviews['0:primary']).toMatchObject({
    status: 'unknown',
    attempt: 1,
    failureKind: 'unusable_report',
    costUsd: 0.00139125,
    retryAuthorizedAt: 1234,
  });
});

it('blocks a second unusable response and leaves the pause in place', () => {
  const value = progress(
    review({ attempt: 2, failureKind: 'unusable_report' }),
    failedReason
  );
  const plan = planUnusableRecastReviewRecovery(value);
  expect(plan.status).toBe('blocked');
  expect(plan.blocked.join(' ')).toContain(
    'one corrected retry was already used'
  );
  expect(plan.authorized).toEqual([]);
  expect(value.characters.gu.failedReason).toBe(failedReason);
  expect(
    value.characters.gu.reviews['0:primary'].retryAuthorizedAt
  ).toBeUndefined();
});

it('settles a valid saved receipt for free and never authorizes a call', () => {
  const value = progress(
    review({ receipt: validReceipt() }),
    `Saved visual review (${MODEL}) could not be recovered: crash. No new inference was sent.`
  );
  const plan = planUnusableRecastReviewRecovery(value);
  expect(plan.status).toBe('recovered');
  expect(plan.recovered).toEqual(['gu:0:primary']);
  expect(plan.authorized).toEqual([]);
  expect(value.characters.gu.failedReason).toBeUndefined();
  expect(value.characters.gu.reviews['0:primary']).toMatchObject({
    status: 'complete',
    report: { score: 9 },
    costUsd: 0.002,
  });
  expect(
    value.characters.gu.reviews['0:primary'].retryAuthorizedAt
  ).toBeUndefined();
});

it('accounts a known cost for an inaccessible-media receipt without making it retryable', () => {
  const value = progress(
    review({
      receipt: receipt({
        id: 'gen-no-media',
        choices: [
          {
            message: {
              content: JSON.stringify({ ...input, accessedMedia: false }),
            },
          },
        ],
        usage: { cost: 0.004 },
      }),
    })
  );
  const scanned = recoverSavedRecastReviewReceipts(value);
  expect(scanned.recovered).toEqual([]);
  expect(scanned.unusable).toEqual([]);
  expect(scanned.changed).toBe(true);
  expect(value.characters.gu.reviews['0:primary']).toMatchObject({
    status: 'unknown',
    failureKind: 'media_inaccessible',
    costUsd: 0.004,
  });
  const plan = planUnusableRecastReviewRecovery(
    progress(value.characters.gu.reviews['0:primary'])
  );
  expect(plan.status).toBe('blocked');
});

it('does not clear an unrelated stop reason even when a retry is authorized', () => {
  const reason =
    'Every recast candidate for Gu failed; no paid retry was sent.';
  const value = progress(review(), reason);
  const plan = planUnusableRecastReviewRecovery(value);
  expect(plan.status).toBe('blocked');
  expect(plan.blocked.join(' ')).toContain(
    'not caused by a recoverable review'
  );
  expect(value.characters.gu.failedReason).toBe(reason);
});

it('keeps an objective visual failure out of review recovery', () => {
  const value = progress(
    review({
      status: 'complete',
      report: {
        ...input,
        checks: {
          ...input.checks,
          identity: { result: 'fail', notes: 'different person' },
        },
      },
    }),
    'No candidate for Gu passed every check in both independent visual reviews.'
  );
  const plan = planUnusableRecastReviewRecovery(value);
  expect(plan.status).toBe('blocked');
  expect(value.characters.gu.failedReason).toBe(
    'No candidate for Gu passed every check in both independent visual reviews.'
  );
});

it('clears a costume review pause only through the costume review key', () => {
  const value = progress(review());
  const costumeReview = review({
    receipt: validReceipt(),
    status: 'unknown',
  });
  value.characters.gu.appearances = {
    coat: {
      key: 'coat',
      url: 'https://media.test/coat.png',
      reviews: { primary: costumeReview },
      failedReason:
        'Costume “coat” for Gu did not pass: Saved visual review could not be recovered.',
    },
  };
  value.characters.gu.failedReason =
    value.characters.gu.appearances.coat.failedReason;
  const recovered = recoverSavedRecastReviewReceipts(value).recovered;
  expect(recovered).toContain('gu:coat:primary');
  expect(clearRecoveredRecastReviewFailures(value, recovered)).toBe(true);
  expect(value.characters.gu.failedReason).toBeUndefined();
  expect(value.characters.gu.appearances.coat.failedReason).toBeUndefined();
});

const overspendReceipt = () =>
  receipt({
    ...(echoReceipt.body as Record<string, unknown>),
    usage: { cost: 0.2 },
  });

it('blocks an unusable receipt whose known cost exceeded its reservation', () => {
  const value = progress(review({ receipt: overspendReceipt() }), failedReason);
  const plan = planUnusableRecastReviewRecovery(value);
  expect(plan.status).toBe('blocked');
  expect(plan.blocked.join(' ')).toContain(
    'cost exceeded its validated reservation'
  );
  expect(plan.authorized).toEqual([]);
  expect(value.characters.gu.failedReason).toBe(failedReason);
  expect(value.characters.gu.reviews['0:primary']).toMatchObject({
    costUsd: 0.2,
    costExceeded: true,
  });
  expect(
    value.characters.gu.reviews['0:primary'].retryAuthorizedAt
  ).toBeUndefined();
});

it('does not let a valid receipt clear an overspend-derived pause', () => {
  const reason =
    'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.';
  const value = progress(
    review({
      receipt: receipt({
        id: 'gen-valid-overspend',
        choices: [{ message: { content: JSON.stringify(input) } }],
        usage: { cost: 0.5 },
      }),
    }),
    reason
  );
  value.characters.gu.failedReviewKey = '0:primary';
  const plan = planUnusableRecastReviewRecovery(value);
  expect(plan.status).toBe('blocked');
  expect(plan.recovered).toEqual([]);
  expect(plan.authorized).toEqual([]);
  expect(value.characters.gu.failedReason).toBe(reason);
});

it('blocks an archived attempt that exceeded its reservation', () => {
  const value = progress(
    review({
      attempt: 2,
      status: 'complete',
      report: input,
      costUsd: 0.002,
      attempts: [
        {
          attempt: 1,
          status: 'unknown',
          request: request(),
          receipt: overspendReceipt(),
          reservedUsd: 0.151128,
          costUsd: 0.5,
          failureKind: 'unusable_report',
          startedAt: 1,
          settledAt: 2,
        },
      ],
    }),
    failedReason
  );
  const plan = planUnusableRecastReviewRecovery(value);
  expect(plan.status).toBe('blocked');
  expect(plan.blocked.join(' ')).toContain('preserved attempt 1');
  expect(value.characters.gu.failedReason).toBe(failedReason);
});

it('finds live reviews in archived images and prior revisions but preserves terminal evidence', () => {
  const live = (
    phase: 'primary' | 'secondary' = 'primary'
  ): RecastReviewRecord => ({
    phase,
    model: MODEL,
    status: 'unknown',
    reservedUsd: 0.2,
    startedAt: 1,
  });
  const character = (overrides: Partial<RecastCharacterState> = {}) => ({
    referenceUrls: ['https://media.test/face.png'],
    styleBrief: 'adult, cinematic',
    candidateCount: 1,
    candidates: [],
    reviews: {},
    ...overrides,
  });
  const archived = (record: RecastReviewRecord) => ({
    key: 'coat',
    reviews: {},
    history: [
      {
        index: 0,
        jobId: 'old-coat',
        url: 'https://media.test/old-coat.png',
        reviews: { [record.phase]: record },
        archivedAt: 1,
      },
    ],
  });
  const revision = (
    revisionNo: number,
    lead: Partial<RecastCharacterState>
  ): RecastProgress => ({
    revision: revisionNo,
    hash: `hash-${revisionNo}`,
    requestedAt: '2026-10-20T13:00:00.000Z',
    characters: { gu: character(lead) },
  });

  const unresolved = findUnresolvedRecastReviews([
    revision(2, {
      // A receipted current unknown is terminal historical evidence.
      reviews: { '0:primary': { ...live(), receipt: validReceipt() } },
      appearances: { coat: archived(live('secondary')) },
    }),
    revision(1, {
      // An explicit reconciliation marker is terminal even without a receipt.
      reviews: { '0:primary': { ...live(), terminal: true } },
      appearances: {
        coat: archived({ ...live('secondary'), receipt: validReceipt() }),
      },
    }),
  ]);
  expect(unresolved.map((entry) => `${entry.revision}:${entry.label}`)).toEqual(
    ['2:gu:coat:history0:secondary']
  );

  const attempt = {
    attempt: 1,
    status: 'unknown' as const,
    request: request(),
    reservedUsd: 0.151128,
    startedAt: 1,
  };
  expect(
    findUnresolvedRecastReviews([
      revision(2, {
        reviews: {
          '0:primary': {
            ...review({ status: 'complete', report: input }),
            attempts: [attempt],
          },
        },
      }),
    ]).map((entry) => entry.label)
  ).toEqual(['gu:0:primary:attempt1']);

  expect(
    findUnresolvedRecastReviews([
      revision(2, {
        reviews: {
          '0:primary': {
            ...review({ status: 'complete', report: input }),
            attempts: [{ ...attempt, receipt: validReceipt() }],
          },
        },
      }),
    ])
  ).toEqual([]);
});
