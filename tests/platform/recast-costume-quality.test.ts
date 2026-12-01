import {
  compileCostumeCorrections,
  recastCostumeRepairPrompt,
  recastCostumeSheetPrompt,
} from '@/platform/production/recast-guards';
import {
  parseRecastReviewReceipt,
  RecastReviewError,
  recastReviewPrompt,
} from '@/platform/production/reference-review';
import { expect, it } from 'vitest';

import {
  costumeReviewDefect,
  RecastCostumeReviewReport,
  recastReviewPasses,
  RecastReviewReport,
  type RecastReviewRecord,
  type RecastReviewRequestRecord,
} from '@/shared/contracts/director-reference-recast';

import fixture from '../fixtures/recast-costume-quality-fixture.json';

const quality = fixture as typeof fixture;
const allPassReport = (): RecastReviewReport =>
  RecastReviewReport.parse({
    accessedMedia: true,
    checks: quality.checksPass,
    score: 9,
    summary: 'all required views pass',
  });
const highScoreMissedTears = () =>
  RecastCostumeReviewReport.parse(quality.highScoreMissedTearsReport);
const missingSide = () =>
  RecastCostumeReviewReport.parse(quality.missingSideReport);
const legacyReport = () =>
  RecastReviewReport.parse(quality.legacyCostumeReport);

const request = (
  overrides: Partial<RecastReviewRequestRecord> = {}
): RecastReviewRequestRecord => ({
  phase: 'primary',
  model: 'qwen/qwen3.8-omni-flash',
  sourceHash: 'source',
  candidateUrl: 'https://media.test/candidate.png',
  referenceUrls: [
    'https://media.test/selected-face.png',
    'https://media.test/aesthetic.png',
  ],
  prompt: 'review prompt',
  maxTokens: 2400,
  reservedUsd: 0.2,
  providerTag: 'alibaba',
  responseFormat: { type: 'json_object' },
  purpose: 'costume',
  rubricVersion: 2,
  provider: {
    only: ['alibaba'],
    order: ['alibaba'],
    allow_fallbacks: false,
    require_parameters: true,
    max_price: {},
  },
  ...overrides,
});

const receipt = (report: unknown) => ({
  httpStatus: 200,
  body: {
    id: 'review-1',
    choices: [{ message: { content: JSON.stringify(report) } }],
    usage: { cost: 0.05 },
  },
  at: '2026-10-21T00:00:00.000Z',
});

const review = (report: RecastReviewReport): RecastReviewRecord => ({
  phase: 'primary',
  model: 'qwen/qwen3.8-omni-flash',
  status: 'complete',
  reservedUsd: 0.2,
  costUsd: 0.05,
  report,
  startedAt: 1,
});

it('scopes costume sheet generation to the active costume and neutral sheet', () => {
  const prompt = recastCostumeSheetPrompt({
    costumePrompt: quality.activeCostume.prompt,
    appearanceDescription: quality.activeCostume.description,
  });
  expect(prompt).toContain('active look only');
  expect(prompt).toContain('only clothing requirement in every view');
  expect(prompt).toContain(quality.activeCostume.description);
  expect(prompt).toContain('dry cheeks');
  expect(prompt).toContain('plain seamless studio background');
  expect(prompt).toContain('every view');
  expect(prompt).toContain('front face-detail');
  expect(prompt).toContain('three-quarter face-detail');
  expect(prompt).toContain('side face-detail');
  expect(prompt).toContain('one full-body view');
  expect(prompt).toContain('clothing that differs from the active costume');
  // The generic composer must not ban an active coat or uniform by category.
  expect(prompt).toContain(
    'The active costume itself is required in every view'
  );
  expect(prompt).not.toContain('full-body front');
  expect(prompt).not.toContain('no other outfit, coat or role uniform');
  // The active prompt may legitimately specify its own garment (e.g. "no
  // coat" for the dress); only the generic composer ban is forbidden here.
  // Conflicting shared identity/scene/style text is deliberately not part of
  // the costume generation input.
  for (const conflict of [
    quality.identity.description,
    quality.identity.styleBrief,
    '憔悴但坚韧',
    '系腰带驼色风衣',
    '汽车',
    '制服',
  ])
    expect(prompt).not.toContain(conflict);
});

it('compiles positive per-view corrections without injecting raw reviewer prose', () => {
  const corrections = compileCostumeCorrections([
    {
      key: 'threeQuarter.dryCheeks',
      notes: quality.rawDefectNotes.referenceStyle,
    },
    { key: 'side.activeWardrobe', notes: quality.rawDefectNotes.wardrobe },
    { key: 'fullBody.plainBackground', notes: 'car background' },
  ]);
  expect(corrections.join('\n')).toContain('dry cheeks');
  expect(corrections.join('\n')).toContain('active costume');
  expect(corrections.join('\n')).toContain('plain seamless neutral studio');
  const prompt = recastCostumeRepairPrompt({
    costumePrompt: quality.activeCostume.prompt,
    appearanceDescription: quality.activeCostume.description,
    failedChecks: [
      {
        key: 'threeQuarter.dryCheeks',
        notes: quality.rawDefectNotes.referenceStyle,
      },
      { key: 'side.activeWardrobe', notes: quality.rawDefectNotes.wardrobe },
      { key: 'multiView', notes: quality.rawDefectNotes.multiView },
    ],
  });
  for (const raw of Object.values(quality.rawDefectNotes))
    expect(prompt).not.toContain(raw);
  expect(prompt).not.toContain('referenceStyle:');
  expect(prompt).not.toContain('multiView:');
  expect(prompt).toContain('POSITIVE CORRECTION TARGETS');
  expect(prompt).toContain(quality.activeCostume.description);
});

it('preserves active dress, trench-coat and uniform detail without category bans', () => {
  for (const active of [
    '奶油白不透明连衣裙，圆领及膝',
    '系腰带驼色风衣',
    '深色正式制服',
  ]) {
    const sheet = recastCostumeSheetPrompt({
      costumePrompt: `The exact ${active}`,
      appearanceDescription: active,
    });
    expect(sheet).toContain(active);
    expect(sheet).toContain('clothing that differs from the active costume');
    expect(sheet).toContain('The active costume itself is required');
    expect(sheet).not.toContain('no other outfit, coat or role uniform');
    expect(sheet).not.toMatch(/no (coat|uniform)/i);

    const repair = recastCostumeRepairPrompt({
      costumePrompt: `The exact ${active}`,
      appearanceDescription: active,
      failedChecks: [{ key: 'wardrobe' }],
    });
    expect(repair).toContain(active);
    expect(repair).toContain('wear the exact active costume described above');
    expect(repair).toContain(
      'do not add clothing that is not part of that active costume'
    );
    expect(repair).not.toMatch(/no (coat|uniform)/i);
    expect(repair).not.toContain('role uniform');
  }
});

it('tells both reviewers that only the last image is the candidate and requires per-view evidence', () => {
  const prompt = recastReviewPrompt({
    phase: 'secondary',
    candidateUrl: 'https://media.test/candidate.png',
    referenceUrls: [
      'https://media.test/selected-face.png',
      'https://media.test/aesthetic.png',
    ],
    styleBrief: quality.identity.styleBrief,
    character: {
      name: 'Gu',
      description: quality.identity.description,
      appearanceDescription: quality.activeCostume.description,
    },
    purpose: 'costume',
  });
  expect(prompt).toContain('LAST image is the only candidate');
  expect(prompt).toContain('NOT candidate evidence');
  expect(prompt).toContain('threeQuarter');
  expect(prompt).toContain('dryCheeks');
  expect(prompt).toContain('activeWardrobe');
  expect(prompt).toContain('plainBackground');
  expect(prompt).toContain('visible:false');
  expect(prompt).toContain('unknown');
  expect(prompt).toContain('face-detail views');
  expect(prompt).toContain('fullBody is a full-figure view');
  expect(prompt).toContain('23 checks');
  expect(prompt).toContain('one short sentence');
  expect(prompt).toContain('existing output budget');
  expect(prompt).not.toContain('full-body front');
  expect(prompt).not.toContain('no other outfit, coat or role uniform');
  // Reference wardrobe/scene/emotion is not presented as a requirement.
  expect(prompt).not.toContain('憔悴但坚韧');
  expect(prompt).not.toContain('系腰带驼色风衣');
  expect(prompt).not.toContain('汽车');
});

it('fails a high overall score when a required per-view objective check fails', () => {
  const report = highScoreMissedTears();
  expect(report.score).toBe(10);
  expect(recastReviewPasses(review(report))).toBe(false);
  const defect = costumeReviewDefect({
    primary: review(report),
    secondary: review(report),
  });
  expect(defect.eligible).toBe(true);
  expect(defect.failedChecks.map((failed) => failed.key)).toContain(
    'threeQuarter.dryCheeks'
  );
});

it('fails closed when a required per-view evidence field is missing', () => {
  const request = qualityRequest();
  expect(() =>
    parseRecastReviewReceipt(request, receipt(legacyReport()))
  ).toThrow(RecastReviewError);
  try {
    parseRecastReviewReceipt(request, receipt(legacyReport()));
  } catch (error) {
    expect(error).toBeInstanceOf(RecastReviewError);
    expect((error as RecastReviewError).kind).toBe('unusable_report');
  }
});

it('fails closed if a new costume review record lacks views outside the parser', () => {
  const missing = review(allPassReport());
  missing.request = qualityRequest();
  expect(recastReviewPasses(missing)).toBe(false);
  expect(
    costumeReviewDefect({ primary: missing, secondary: missing })
  ).toMatchObject({ eligible: false, code: 'unknown_check' });
});

it('fails closed on an obscured required view even when sheet-level checks pass', () => {
  const report = missingSide();
  expect(recastReviewPasses(review(report))).toBe(false);
  const defect = costumeReviewDefect({
    primary: review(report),
    secondary: review(report),
  });
  expect(defect).toMatchObject({ eligible: false, code: 'unknown_check' });
});

it('requires both independent models to pass the new per-view evidence', () => {
  const passing = review(allPassReport());
  const failing = review(highScoreMissedTears());
  expect(recastReviewPasses(passing)).toBe(true);
  expect(recastReviewPasses(failing)).toBe(false);
  expect(
    costumeReviewDefect({ primary: passing, secondary: failing })
  ).toMatchObject({ eligible: true });
  expect(
    costumeReviewDefect({ primary: passing, secondary: review(missingSide()) })
  ).toMatchObject({ eligible: false, code: 'unknown_check' });
});

it('keeps legacy reports without per-view evidence compatible', () => {
  const legacyRequest = request({
    purpose: undefined,
    rubricVersion: undefined,
  });
  // A legacy all-pass report remains accepted; a legacy valid negative remains
  // a negative and is never auto-reinterpreted as a pass.
  const passing = RecastReviewReport.parse({
    accessedMedia: true,
    checks: quality.checksPass,
    score: 9,
    summary: 'legacy all pass',
  });
  expect(() =>
    parseRecastReviewReceipt(legacyRequest, receipt(passing))
  ).not.toThrow();
  expect(recastReviewPasses(review(passing))).toBe(true);
  const failed = legacyReport();
  expect(() =>
    parseRecastReviewReceipt(legacyRequest, receipt(failed))
  ).not.toThrow();
  expect(recastReviewPasses(review(failed))).toBe(false);
  const defect = costumeReviewDefect({
    primary: review(failed),
    secondary: review(failed),
  });
  expect(defect.eligible).toBe(true);
  expect(defect.failedChecks.map((entry) => entry.key)).toContain(
    'referenceStyle'
  );
});

it('requests and parses the required per-view costume schema for new reviews', () => {
  expect(RecastCostumeReviewReport.safeParse(legacyReport()).success).toBe(
    false
  );
  expect(
    RecastCostumeReviewReport.safeParse(highScoreMissedTears()).success
  ).toBe(true);
  const parsed = parseRecastReviewReceipt(
    qualityRequest('secondary'),
    receipt(highScoreMissedTears())
  );
  expect(parsed.report.views?.threeQuarter.dryCheeks.result).toBe('fail');
});

function qualityRequest(
  phase: 'primary' | 'secondary' = 'primary'
): RecastReviewRequestRecord {
  return request({ phase, purpose: 'costume', rubricVersion: 2 });
}
