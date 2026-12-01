import { describe, expect, it } from 'vitest';

import {
  costumeReviewDefect,
  judgeRecastCandidates,
  recastReviewAttemptNumber,
  recastReviewOverspent,
  recastReviewSpendUsd,
  ReferenceRecastRequest,
  savedCostumeReworkAllowance,
  selectRecastCandidate,
  type RecastCharacterState,
  type RecastCheck,
  type RecastReviewRecord,
  type RecastReviewReport,
} from '@/shared/contracts/director-reference-recast';

const pass: RecastCheck = { result: 'pass', notes: 'visible evidence' };
const report = (
  score: number,
  overrides: Partial<
    Record<keyof RecastReviewReport['checks'], RecastCheck>
  > = {},
  accessedMedia = true
): RecastReviewReport => ({
  accessedMedia,
  checks: {
    age: pass,
    referenceStyle: pass,
    presence: pass,
    identity: pass,
    multiView: pass,
    physique: pass,
    wardrobe: pass,
    ...overrides,
  },
  score,
  summary: 'candidate summary',
});
const review = (
  phase: 'primary' | 'secondary',
  status: RecastReviewRecord['status'],
  value?: RecastReviewReport,
  costUsd?: number
): RecastReviewRecord => ({
  phase,
  model:
    phase === 'primary' ? 'qwen/qwen3.8-omni-flash' : 'google/gemini-4-argon',
  status,
  reservedUsd: 0.2,
  ...(value ? { report: value } : {}),
  ...(costUsd != null ? { costUsd } : {}),
  startedAt: 1,
});
const candidates = [
  { index: 0, jobId: 'job-0', url: 'https://media.test/0.png' },
  { index: 1, jobId: 'job-1', url: 'https://media.test/1.png' },
];

describe('reference recast selection', () => {
  it('requires both independent reviews to pass every check', () => {
    const reviews = {
      '0:primary': review('primary', 'complete', report(9)),
      '0:secondary': review(
        'secondary',
        'complete',
        report(9, { identity: { result: 'fail', notes: 'different person' } })
      ),
      '1:primary': review('primary', 'complete', report(7)),
      '1:secondary': review('secondary', 'complete', report(7)),
    };
    const judgement = judgeRecastCandidates(candidates, reviews);
    expect(judgement[0].qualified).toBe(false);
    expect(judgement[1].qualified).toBe(true);
    const selected = selectRecastCandidate(candidates, reviews);
    expect(selected?.candidateIndex).toBe(1);
    expect(selected?.score).toBe(7);
  });

  it('never turns unknown or unread media into a pass', () => {
    const reviews = {
      '0:primary': review('primary', 'complete', report(9, {}, false)),
      '0:secondary': review('secondary', 'complete', report(9)),
      '1:primary': review(
        'primary',
        'complete',
        report(9, { multiView: { result: 'unknown', notes: 'not visible' } })
      ),
      '1:secondary': review('secondary', 'complete', report(9)),
    };
    expect(selectRecastCandidate(candidates, reviews)).toBeNull();
  });

  it('rejects a reserved or failed review and chooses deterministically', () => {
    const reserved = {
      '0:primary': review('primary', 'reserved'),
      '0:secondary': review('secondary', 'complete', report(9)),
      '1:primary': review('primary', 'complete', report(8)),
      '1:secondary': review('secondary', 'complete', report(8)),
    };
    expect(selectRecastCandidate(candidates, reserved)?.candidateIndex).toBe(1);

    const tied = {
      '0:primary': review('primary', 'complete', report(8)),
      '0:secondary': review('secondary', 'complete', report(9)),
      '1:primary': review('primary', 'complete', report(7)),
      '1:secondary': review('secondary', 'complete', report(9)),
    };
    const selected = selectRecastCandidate(candidates, tied, 42);
    expect(selected).toMatchObject({
      candidateIndex: 0,
      score: 8,
      selectedAt: 42,
    });
  });

  it('does not score errored candidates', () => {
    const selected = selectRecastCandidate(
      [{ index: 0, jobId: 'job-0', error: 'provider refused' }],
      {
        '0:primary': review('primary', 'complete', report(10)),
        '0:secondary': review('secondary', 'complete', report(10)),
      }
    );
    expect(selected).toBeNull();
  });
});

describe('reference recast contracts', () => {
  it('caps candidates and requires owned-looking media URLs', () => {
    expect(() =>
      ReferenceRecastRequest.parse({
        schemaVersion: 1,
        requestId: 'contract-request-1',
        expectedHash: 'a'.repeat(16),
        characters: [
          {
            entityKey: 'lead',
            referenceUrls: ['https://media.test/face.png'],
            styleBrief: 'adult, cinematic',
            candidateCount: 4,
          },
        ],
      })
    ).toThrow();
    expect(
      ReferenceRecastRequest.parse({
        schemaVersion: 1,
        requestId: 'contract-request-1',
        expectedHash: 'a'.repeat(16),
        characters: [
          {
            entityKey: 'lead',
            referenceUrls: ['https://media.test/face.png'],
            styleBrief: 'adult, cinematic',
          },
        ],
      }).characters[0].candidateCount
    ).toBe(3);
  });

  it('keeps an uncertain review at its full reservation', () => {
    const characters: Record<string, RecastCharacterState> = {
      lead: {
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'adult, cinematic',
        candidateCount: 1,
        candidates: candidates.slice(0, 1),
        reviews: {
          '0:primary': review('primary', 'complete', report(8), 0.05),
          '0:secondary': review('secondary', 'unknown'),
        },
      },
    };
    expect(recastReviewSpendUsd(characters)).toBeCloseTo(0.05 + 0.2);
  });
});

describe('reference recast review accounting', () => {
  it('accounts a known cost for an unknown report and keeps absent costs reserved', () => {
    const characters: Record<string, RecastCharacterState> = {
      lead: {
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'adult, cinematic',
        candidateCount: 1,
        candidates: candidates.slice(0, 1),
        reviews: {
          '0:primary': {
            ...review('primary', 'unknown'),
            costUsd: 0.00139125,
            failureKind: 'unusable_report',
            request: {
              phase: 'primary',
              model: 'qwen/qwen3.8-omni-flash',
              sourceHash: 'hash',
              candidateUrl: 'https://media.test/0.png',
              referenceUrls: ['https://media.test/face.png'],
              prompt: 'prompt',
              maxTokens: 2400,
              reservedUsd: 0.151128,
              providerTag: 'alibaba',
              responseFormat: { type: 'json_object' },
              provider: {
                only: ['alibaba'],
                order: ['alibaba'],
                allow_fallbacks: false,
                require_parameters: true,
                max_price: {},
              },
            },
            receipt: { httpStatus: 200, body: { id: 'echo' }, at: 'now' },
          },
          '0:secondary': review('secondary', 'unknown'),
        },
      },
    };
    // Known actual cost replaces its own reservation; the record with no cost
    // keeps the full reservation.
    expect(recastReviewSpendUsd(characters)).toBeCloseTo(0.00139125 + 0.2);
  });

  it('keeps every preserved failed attempt in the cumulative spend', () => {
    const characters: Record<string, RecastCharacterState> = {
      lead: {
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'adult, cinematic',
        candidateCount: 1,
        candidates: candidates.slice(0, 1),
        reviews: {
          '0:primary': {
            ...review('primary', 'complete', report(9), 0.002),
            attempt: 2,
            attempts: [
              {
                attempt: 1,
                status: 'unknown',
                request: {
                  phase: 'primary',
                  model: 'qwen/qwen3.8-omni-flash',
                  sourceHash: 'hash',
                  candidateUrl: 'https://media.test/0.png',
                  referenceUrls: ['https://media.test/face.png'],
                  prompt: 'prompt',
                  maxTokens: 2400,
                  reservedUsd: 0.151,
                  providerTag: 'alibaba',
                  responseFormat: { type: 'json_schema' },
                  provider: {
                    only: ['alibaba'],
                    order: ['alibaba'],
                    allow_fallbacks: false,
                    require_parameters: true,
                    max_price: {},
                  },
                },
                reservedUsd: 0.151,
                costUsd: 0.0014,
                failureKind: 'unusable_report',
                startedAt: 1,
                settledAt: 2,
              },
            ],
          },
        },
      },
    };
    expect(recastReviewSpendUsd(characters)).toBeCloseTo(0.0014 + 0.002);
    expect(
      recastReviewAttemptNumber(characters.lead.reviews['0:primary'])
    ).toBe(2);
    expect(recastReviewAttemptNumber(review('primary', 'unknown'))).toBe(1);
  });

  it('keeps archived costume image reviews and their attempts in cumulative spend', () => {
    const characters: Record<string, RecastCharacterState> = {
      lead: {
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'adult, cinematic',
        candidateCount: 1,
        candidates: candidates.slice(0, 1),
        reviews: {},
        appearances: {
          dress: {
            key: 'dress',
            url: 'https://media.test/dress-new.png',
            reviews: {},
            imageReworks: 1,
            candidateIndex: 1,
            history: [
              {
                index: 0,
                jobId: 'dress-old-job',
                url: 'https://media.test/dress-old.png',
                archivedAt: 1,
                reviews: {
                  primary: review('primary', 'complete', report(5), 0.05),
                  secondary: {
                    ...review('secondary', 'complete', report(4), 0.04),
                    attempts: [
                      {
                        attempt: 1,
                        status: 'unknown',
                        request: {
                          phase: 'secondary',
                          model: 'google/gemini-4-argon',
                          sourceHash: 'hash',
                          candidateUrl: 'https://media.test/dress-old.png',
                          referenceUrls: ['https://media.test/selected.png'],
                          prompt: 'prompt',
                          maxTokens: 2400,
                          reservedUsd: 0.151,
                          providerTag: 'google',
                          responseFormat: { type: 'json_object' },
                          provider: {
                            only: ['google'],
                            order: ['google'],
                            allow_fallbacks: false,
                            require_parameters: true,
                            max_price: {},
                          },
                        },
                        reservedUsd: 0.151,
                        costUsd: 0.0014,
                        failureKind: 'unusable_report',
                        startedAt: 1,
                        settledAt: 2,
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      },
    };
    // Archived current costs are counted, and a preserved attempt is counted
    // once more; the previous image's reviews can never approve a new image.
    expect(recastReviewSpendUsd(characters)).toBeCloseTo(0.05 + 0.04 + 0.0014);
  });

  it('classifies only a complete objective negative as costume-repairable', () => {
    const failing = {
      primary: review('primary', 'complete', report(9)),
      secondary: review(
        'secondary',
        'complete',
        report(5, {
          referenceStyle: {
            result: 'fail',
            notes: 'visible tear streaks on the cheek',
          },
        })
      ),
    };
    const defect = costumeReviewDefect(failing);
    expect(defect.eligible).toBe(true);
    expect(defect.failedChecks).toEqual([
      { key: 'referenceStyle', notes: 'visible tear streaks on the cheek' },
    ]);

    const passing = {
      primary: review('primary', 'complete', report(9)),
      secondary: review('secondary', 'complete', report(9)),
    };
    expect(costumeReviewDefect(passing)).toMatchObject({
      eligible: false,
      code: 'not_negative',
    });
    expect(
      costumeReviewDefect({
        ...failing,
        secondary: review(
          'secondary',
          'complete',
          report(5, {
            wardrobe: { result: 'unknown', notes: 'not visible' },
          })
        ),
      })
    ).toMatchObject({ eligible: false, code: 'unknown_check' });
    expect(
      costumeReviewDefect({
        ...failing,
        primary: review('primary', 'reserved'),
      })
    ).toMatchObject({ eligible: false, code: 'not_complete' });
    expect(
      costumeReviewDefect({
        ...failing,
        secondary: {
          ...failing.secondary,
          costExceeded: true,
        },
      })
    ).toMatchObject({ eligible: false, code: 'overspend' });
  });

  it('fails closed when the saved rework allowance is missing, zero or invalid', () => {
    expect(savedCostumeReworkAllowance(undefined)).toBe(0);
    expect(savedCostumeReworkAllowance({})).toBe(0);
    expect(
      savedCostumeReworkAllowance({
        production: { autoReview: { budgetUsd: 10 } },
      })
    ).toBe(0);
    expect(
      savedCostumeReworkAllowance({
        production: { autoReview: { maxReworksPerStage: 0 } },
      })
    ).toBe(0);
    expect(
      savedCostumeReworkAllowance({
        production: { autoReview: { maxReworksPerStage: 1.5 } },
      })
    ).toBe(0);
    expect(
      savedCostumeReworkAllowance({
        production: { autoReview: { maxReworksPerStage: 3 } },
      })
    ).toBe(0);
    expect(
      savedCostumeReworkAllowance({
        production: { autoReview: { maxReworksPerStage: 2 } },
      })
    ).toBe(2);
  });

  it('treats any preserved attempt over its own reservation as overspend', () => {
    expect(
      recastReviewOverspent({
        ...review('primary', 'complete', report(9), 0.05),
        attempts: [
          {
            attempt: 1,
            status: 'unknown',
            request: {
              phase: 'primary',
              model: 'qwen/qwen3.8-omni-flash',
              sourceHash: 'hash',
              candidateUrl: 'https://media.test/0.png',
              referenceUrls: ['https://media.test/face.png'],
              prompt: 'prompt',
              maxTokens: 2400,
              reservedUsd: 0.15,
              providerTag: 'alibaba',
              responseFormat: { type: 'json_object' },
              provider: {
                only: ['alibaba'],
                order: ['alibaba'],
                allow_fallbacks: false,
                require_parameters: true,
                max_price: {},
              },
            },
            reservedUsd: 0.15,
            costUsd: 0.2,
            startedAt: 1,
            settledAt: 2,
          },
        ],
      })
    ).toBe(true);
    expect(
      recastReviewOverspent(review('primary', 'complete', report(9), 0.05))
    ).toBe(false);
  });
});
