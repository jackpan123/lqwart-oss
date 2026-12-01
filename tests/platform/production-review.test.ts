import {
  claimReviewCall,
  settleReviewCall,
} from '@/platform/production/review-ledger';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import {
  automaticReviewReworkStage,
  AutoReviewReport,
  canUseIndependentReviewRecovery,
  judgeAutoReview,
  parseStageReviewReport,
  reviewSpend,
  spokenTranscriptMatches,
} from '@/shared/contracts/director-auto-review';

import {
  decodeReviewContent,
  isReviewTransportFailure,
  maximumReviewCost,
  parseSavedReviewManifest,
  parseSavedReviewReceipt,
  prepareReviewManifest,
  reviewResponseFormat,
  runProductionReview,
  trustedReviewMedia,
} from '../../services/platform-render/src/production-review';
import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

const autoReviewDeps = vi.hoisted(() => ({
  db: null as any,
  dispatch: vi.fn(async () => true),
}));
vi.mock('@/core/db', () => ({ db: () => autoReviewDeps.db }));
vi.mock('@/shared/lib/platform-client', () => ({
  dispatchDirectorProductionReview: autoReviewDeps.dispatch,
}));
const { executeAutomaticReview } = await import(
  '@/shared/models/director-auto-review'
);

it('unwraps one complete report without discarding failed checks or accepting ambiguous arrays', () => {
  const raw = report();
  raw.checks.action.result = 'fail';
  for (const content of [[raw], JSON.stringify([raw])]) {
    expect(
      parseStageReviewReport(
        decodeReviewContent(content),
        'quality_review',
        null
      )
    ).toEqual(raw);
  }
  for (const invalid of [
    [raw, raw],
    [{ ...raw, checks: {} }],
    [{ ...raw, extra: true }],
    [[raw]],
  ]) {
    expect(() => decodeReviewContent(JSON.stringify(invalid))).toThrow();
  }
});

it('unwraps exactly one text block without dropping checks or relaxing final-film validation', () => {
  const raw = report();
  raw.checks.action.result = 'fail';
  const block = {
    type: 'text',
    text: '```json\n' + JSON.stringify(raw) + '\n```',
  };
  for (const content of [[block], JSON.stringify([block])]) {
    const parsed = parseStageReviewReport(
      decodeReviewContent(content),
      'quality_review',
      null
    );
    expect(parsed).toEqual(raw);
    expect(parsed.checks.action.result).toBe('fail');
  }
  for (const invalid of [
    [],
    [block, block],
    [{ ...block, extra: true }],
    [{ type: 'image', text: block.text }],
  ]) {
    expect(() => decodeReviewContent(JSON.stringify(invalid))).toThrow();
  }
  expect(() =>
    parseStageReviewReport(
      decodeReviewContent(
        JSON.stringify([
          { type: 'text', text: JSON.stringify({ ...raw, checks: {} }) },
        ])
      ),
      'quality_review',
      null
    )
  ).toThrow();
});

function report() {
  const check = { result: 'pass', severity: 'objective', notes: 'observed' };
  return AutoReviewReport.parse({
    accessedMedia: true,
    heardFullAudio: true,
    observedFrameCount: 150,
    transcript: '我爸是被冤枉的。',
    checks: Object.fromEntries(
      [
        'identity',
        'wardrobe',
        'sceneProps',
        'action',
        'speaker',
        'voice',
        'lipSync',
        'subtitles',
      ].map((k) => [k, check])
    ),
    shots: [],
  });
}
describe('media review verdicts and conservative reservations', () => {
  it('preserves the original named media context for independent review and rejects substituted inputs', () => {
    const expected = { model: 'qwen/test', sourceHash: 'a'.repeat(64) };
    const saved = {
      ...expected,
      phase: 'primary',
      manifest: {
        sourceHash: expected.sourceHash,
        sourceSha256: 'b'.repeat(64),
        sourceOutputKey: 'original.png',
        url: 'https://media.test/owned.png',
        kind: 'image',
        durationMs: 0,
        frameCount: 1,
        hasAudio: false,
        sheets: [],
        references: ['https://media.test/ref.png'],
        context: {
          stage: 'frame_review',
          entities: [
            { name: '顾潇渊', identity: { description: '25岁成年女性' } },
          ],
        },
      },
    };
    const read = () =>
      parseSavedReviewManifest(
        Buffer.from(JSON.stringify(saved)),
        expected,
        'frame_review',
        'https://media.test'
      );
    expect(read().context).toEqual(saved.manifest.context);
    expect(read().sourceHash).toBe(expected.sourceHash);
    saved.manifest.references[0] = 'https://untrusted.test/ref.png';
    expect(read).toThrow('owned original request');
    saved.manifest.references[0] = 'https://media.test/ref.png';
    saved.manifest.sourceHash = 'c'.repeat(64);
    expect(read).toThrow();
    saved.manifest.sourceHash = expected.sourceHash;
    saved.phase = 'secondary';
    expect(read).toThrow('owned original request');
  });

  it('normalizes a matching single-shot summary while retaining objective failures and strict final-film coverage', () => {
    const raw: any = report();
    raw.checks.wardrobe = {
      result: 'fail',
      severity: 'objective',
      notes: 'Sheer fabric instead of opaque dress.',
    };
    raw.shots = [
      {
        shotId: 'shot-a',
        stage: 'frame_review',
        result: 'fail',
        notes: 'Wardrobe mismatch.',
      },
    ];
    const parsed = parseStageReviewReport(raw, 'frame_review', 'shot-a');
    expect(parsed.shots[0].checks.wardrobe.result).toBe('fail');
    expect(
      judgeAutoReview(parsed, {
        stage: 'frame_review',
        audio: false,
        frames: 150,
      })
    ).toBe('fail');
    expect(() =>
      parseStageReviewReport(raw, 'quality_review', 'shot-a')
    ).toThrow();
    expect(() =>
      parseStageReviewReport(raw, 'frame_review', 'other-shot')
    ).toThrow();
    raw.shots[0].result = 'pass';
    expect(() =>
      parseStageReviewReport(raw, 'frame_review', 'shot-a')
    ).toThrow();
    raw.shots[0].result = 'fail';
    delete raw.checks.identity;
    expect(() =>
      parseStageReviewReport(raw, 'frame_review', 'shot-a')
    ).toThrow();
  });
  it('accepts a redundant single-shot summary without its optional stage, preserving all typed defects', () => {
    const raw: any = report();
    raw.checks.action = {
      result: 'fail',
      severity: 'objective',
      notes: 'Wrong camera direction',
    };
    raw.shots = [
      { shotId: 'shot-a', result: 'fail', notes: 'Wrong direction' },
    ];
    expect(
      parseStageReviewReport(raw, 'frame_review', 'shot-a').checks.action.result
    ).toBe('fail');
    raw.shots[0].stage = 'video_review';
    expect(() =>
      parseStageReviewReport(raw, 'frame_review', 'shot-a')
    ).toThrow();
    delete raw.shots[0].stage;
    expect(() =>
      parseStageReviewReport(raw, 'quality_review', 'shot-a')
    ).toThrow();
    expect(() =>
      parseStageReviewReport(raw, 'frame_review', 'other')
    ).toThrow();
    raw.shots[0].result = 'pass';
    expect(() =>
      parseStageReviewReport(raw, 'frame_review', 'shot-a')
    ).toThrow();
  });
  it('recovers misplaced single-shot checks without losing a nested objective failure', () => {
    const raw: any = report();
    const shotChecks = structuredClone(raw.checks);
    shotChecks.sceneProps = {
      result: 'fail',
      severity: 'objective',
      notes: 'Waist and belt visible in a required close-up.',
    };
    delete raw.shots;
    raw.checks.shots = [{ clipId: 'shot-a', checks: shotChecks }];
    const original = structuredClone(raw);
    const parsed = parseStageReviewReport(raw, 'frame_review', 'shot-a');
    expect(parsed.checks.sceneProps.result).toBe('pass');
    expect(parsed.shots[0].checks.sceneProps).toEqual(shotChecks.sceneProps);
    expect(
      judgeAutoReview(parsed, {
        stage: 'frame_review',
        audio: false,
        frames: 150,
      })
    ).toBe('fail');
    expect(raw).toEqual(original);
    expect(() =>
      parseStageReviewReport(raw, 'quality_review', 'shot-a')
    ).toThrow();
    expect(() =>
      parseStageReviewReport(raw, 'frame_review', 'other-shot')
    ).toThrow();
    raw.shots = [];
    expect(() =>
      parseStageReviewReport(raw, 'frame_review', 'shot-a')
    ).toThrow();
    delete raw.shots;
    delete raw.checks.identity;
    expect(() =>
      parseStageReviewReport(raw, 'frame_review', 'shot-a')
    ).toThrow();
  });
  it('rejects malformed, ambiguous and foreign nested shot reports', () => {
    const base: any = report();
    delete base.shots;
    for (const shots of [
      null,
      {},
      [{ clipId: 'other', checks: report().checks }],
      [
        { clipId: 'shot-a', checks: report().checks },
        { clipId: 'shot-a', checks: report().checks },
      ],
      [{ clipId: 'shot-a', checks: {} }],
    ]) {
      const raw = { ...base, checks: { ...base.checks, shots } };
      expect(() =>
        parseStageReviewReport(raw, 'frame_review', 'shot-a')
      ).toThrow();
    }
    expect(() =>
      parseStageReviewReport(
        { ...base, checks: { ...base.checks, shots: [], unexpected: true } },
        'frame_review',
        'shot-a'
      )
    ).toThrow();
  });
  it('requests a strict typed schema only from an endpoint advertising native structured outputs', () => {
    expect(() =>
      reviewResponseFormat({ supported_parameters: ['response_format'] })
    ).toThrow('structured output support');
    const response = reviewResponseFormat({
      supported_parameters: ['response_format', 'structured_outputs'],
    });
    expect(response.type).toBe('json_schema');
    if (response.type !== 'json_schema') throw new Error('Expected schema');
    expect(response.json_schema.strict).toBe(true);
    const schema: any = response.json_schema.schema;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toContain('shots');
    expect(schema.properties.checks.required).toHaveLength(8);
    expect(schema.properties.shots.items.required).toEqual([
      'clipId',
      'checks',
    ]);
    expect(
      schema.properties.checks.properties.action.properties.result.enum
    ).toEqual(['pass', 'fail', 'unknown']);
  });
  it('uses JSON mode for the pinned AI Studio endpoint while retaining strict report validation', () => {
    expect(
      reviewResponseFormat({
        tag: 'google-ai-studio',
        supported_parameters: ['response_format', 'structured_outputs'],
      })
    ).toEqual({ type: 'json_object' });
    expect(() =>
      reviewResponseFormat({
        tag: 'google-ai-studio',
        supported_parameters: [],
      })
    ).toThrow('JSON output support');
    expect(() =>
      reviewResponseFormat({
        tag: 'other-provider',
        supported_parameters: ['response_format'],
      })
    ).toThrow('structured output support');
    expect(() =>
      parseStageReviewReport(
        { ...report(), checks: {} },
        'frame_review',
        'shot-a'
      )
    ).toThrow();
  });
  it('compares Mandarin ASR homophones with tones without changing approved captions', () => {
    expect(
      spokenTranscriptMatches(
        '顾霄渊，这是办公室，你疯了？',
        '顾潇渊，这是办公室，你疯了？',
        'zh-CN'
      )
    ).toBe(true);
    for (const [heard, expected] of [
      ['我吧是被冤枉的', '我爸是被冤枉的'],
      ['哈', '啊'],
      ['顾小渊', '顾潇渊'],
      ['我爸是被冤枉的', '我爸不是被冤枉的'],
      ['A12', 'A13'],
      ['xiao1', '潇'],
    ])
      expect(spokenTranscriptMatches(heard, expected, 'zh-CN')).toBe(false);
    expect(spokenTranscriptMatches('顾霄渊', '顾潇渊', 'ja-JP')).toBe(false);
    expect(spokenTranscriptMatches('顾霄渊', '顾潇渊')).toBe(false);
    const r = report();
    r.transcript = '顾霄渊，这是办公室，你疯了？';
    const expected = {
      stage: 'dialogue_review',
      audio: true,
      frames: 150,
      locale: 'zh-CN',
      transcript: '顾潇渊，这是办公室，你疯了？',
    };
    expect(judgeAutoReview(r, expected)).toBe('pass');
    expect(expected.transcript).toContain('顾潇渊');
    expect(r.transcript).toContain('顾霄渊');
    r.checks.voice = {
      result: 'fail',
      severity: 'objective',
      notes: 'Missing final syllable.',
    };
    expect(judgeAutoReview(r, expected)).toBe('fail');
  });
  it('does not let subjective arbitration override objective errors or inaccessible media', () => {
    const r = report();
    expect(
      judgeAutoReview(r, {
        audio: true,
        frames: 150,
        transcript: '我爸是被冤枉的',
      })
    ).toBe('pass');
    r.checks.voice = {
      result: 'fail',
      severity: 'subjective',
      notes: 'too restrained',
    };
    expect(judgeAutoReview(r, { audio: true, frames: 150 })).toBe('arbitrate');
    r.checks.lipSync = {
      result: 'fail',
      severity: 'objective',
      notes: 'rhythmic mouth movement after speech',
    };
    expect(judgeAutoReview(r, { audio: true, frames: 150 })).toBe('fail');
    r.heardFullAudio = false;
    expect(judgeAutoReview(r, { audio: true, frames: 150 })).toBe('unknown');
  });
  it('repairs a video identity defect at its source frame while preserving a lip-only rework scope', () => {
    const r = report();
    r.checks.identity = {
      result: 'fail',
      severity: 'objective',
      notes: 'The clean-shaven actor has a goatee from the initial frame.',
    };
    expect(automaticReviewReworkStage('video_review', r)).toBe('frame');
    expect(automaticReviewReworkStage('lipsync_review', r)).toBe('frame');
    r.checks.identity.result = 'pass';
    r.checks.lipSync = {
      result: 'fail',
      severity: 'objective',
      notes: 'Mouth continues moving after the line ends.',
    };
    expect(automaticReviewReworkStage('lipsync_review', r)).toBe('lipsync');
    expect(automaticReviewReworkStage('dialogue_review', r)).toBe('dialogue');
    r.checks.wardrobe = {
      result: 'fail',
      severity: 'objective',
      notes: 'Transparent dress contradicts the opaque starting wardrobe.',
    };
    expect(automaticReviewReworkStage('video_review', r)).toBe('frame');
  });
  it('requests independent judgment for subjective still-frame uncertainty without approving it', () => {
    const r = report();
    r.observedFrameCount = 1;
    r.checks.action = {
      result: 'unknown',
      severity: 'subjective',
      notes:
        'Static starting pose is visible; later pupil motion is not observable in a still.',
    };
    const frame = { stage: 'frame_review', audio: false, frames: 1 };
    expect(judgeAutoReview(r, frame)).toBe('arbitrate');
    expect(judgeAutoReview(r, { ...frame, stage: 'quality_review' })).toBe(
      'unknown'
    );
    r.accessedMedia = false;
    expect(judgeAutoReview(r, frame)).toBe('unknown');
    r.accessedMedia = true;
    expect(judgeAutoReview(r, { ...frame, frames: 2 })).toBe('unknown');
    r.checks.action.severity = 'objective';
    expect(judgeAutoReview(r, frame)).toBe('unknown');
    r.checks.identity = {
      result: 'fail',
      severity: 'objective',
      notes: 'Wrong person.',
    };
    expect(judgeAutoReview(r, frame)).toBe('fail');
  });
  it('rejects wrong blind transcription, omitted frames and missing timeline clips', () => {
    const r = report();
    expect(
      judgeAutoReview(r, {
        audio: true,
        frames: 150,
        transcript: '我怕是被冤枉的',
      })
    ).toBe('fail');
    expect(judgeAutoReview(r, { audio: true, frames: 151 })).toBe('unknown');
    expect(
      judgeAutoReview(r, { audio: true, frames: 150, clipIds: ['clip-a'] })
    ).toBe('unknown');
  });
  it('judges dialogue by heard speech and voice, retaining visual unknowns for the final film', () => {
    const r = report();
    r.observedFrameCount = 0;
    r.transcript = '放开他。';
    for (const key of ['identity', 'wardrobe', 'sceneProps'] as const)
      r.checks[key] = {
        result: 'unknown',
        severity: 'subjective',
        notes: 'No output video exists in this audio stage.',
      };
    expect(
      judgeAutoReview(r, {
        stage: 'dialogue_review',
        audio: true,
        frames: 0,
        transcript: '放开她。',
      })
    ).toBe('pass');
    expect(r.checks.identity.result).toBe('unknown');
    expect(
      judgeAutoReview(r, { stage: 'quality_review', audio: true, frames: 0 })
    ).toBe('unknown');
    r.checks.voice = {
      result: 'fail',
      severity: 'objective',
      notes: 'Childlike voice instead of adult.',
    };
    expect(
      judgeAutoReview(r, {
        stage: 'dialogue_review',
        audio: true,
        frames: 0,
        transcript: '放开她。',
      })
    ).toBe('fail');
    r.checks.voice.result = 'pass';
    r.transcript = '我吧是被冤枉的';
    expect(
      judgeAutoReview(r, {
        stage: 'dialogue_review',
        audio: true,
        frames: 0,
        transcript: '我爸是被冤枉的',
      })
    ).toBe('fail');
    r.transcript = '放开他';
    r.heardFullAudio = false;
    expect(
      judgeAutoReview(r, {
        stage: 'dialogue_review',
        audio: true,
        frames: 0,
        transcript: '放开她',
      })
    ).toBe('unknown');
  });
  it('reserves worst-case context and fails on unknown prices', () => {
    expect(
      maximumReviewCost(
        {
          context_length: 1000000,
          pricing: { prompt: '0.00000015', completion: '0.00000047' },
        },
        6000
      )
    ).toBe(0.15282);
    expect(() =>
      maximumReviewCost(
        {
          context_length: 1000,
          pricing: { prompt: '0.1', completion: '0.2', new_fee: '3' },
        },
        100
      )
    ).toThrow('Unsupported');
  });
});
it('accepts owned-origin image/audio/video inputs and rejects hostile URLs', () => {
  for (const ext of ['png', 'jpg', 'webp', 'mp3', 'wav', 'mp4'])
    expect(
      trustedReviewMedia(
        `https://media.test/gen/input.${ext}`,
        'https://media.test'
      )
    ).toBe(true);
  for (const url of [
    'https://evil.test/a.mp4',
    'https://media.test@evil.test/a.mp4',
    'file:///tmp/a.mp4',
    'https://media.test/a.mp4?token=x',
  ])
    expect(trustedReviewMedia(url, 'https://media.test')).toBe(false);
});
describe('durable review cost ledger on real Postgres', () => {
  let db: KernelTestDb, runId: string, stepId: string, userId: string;
  const call = {
    stepId: '',
    phase: 'primary',
    model: 'test-native-av',
    sourceHash: 'frozen-source',
    reservedUsd: 0.6,
  };
  beforeEach(async () => {
    vi.restoreAllMocks();
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    const projectId = testId('project'),
      storyId = testId('story');
    runId = testId('run');
    stepId = testId('step');
    await db.insert(s.directorProject).values({ id: projectId, userId });
    await db.insert(s.directorStory).values({ id: storyId, projectId, userId });
    await db.insert(s.directorProductionRun).values({
      id: runId,
      userId,
      storyId,
      billingOwnerType: 'user',
      billingOwnerId: userId,
      requestKey: testId('request'),
      requestHash: 'hash',
      budgetLimit: 44000,
      settings: { autoReview: { budgetUsd: 1, maxReworksPerStage: 2 } },
    });
    await db.insert(s.directorProductionStep).values({
      id: stepId,
      runId,
      subjectType: 'story',
      subjectId: storyId,
      subjectRevision: 'rev',
      stage: 'quality_review',
      status: 'ready',
      input: {},
      inputHash: 'input',
    });
  });
  it.each(['running', 'paused'] as const)(
    'recovers a saved response while %s without another provider call or duplicate settlement',
    async (status) => {
      const key = `${stepId}:primary`;
      await claimReviewCall(db, runId, stepId, key, { ...call, stepId });
      await settleReviewCall(db, runId, key, call.sourceHash, {
        error: 'Schema parsing failed after saving response',
      });
      if (status === 'paused') {
        await db
          .update(s.directorProductionRun)
          .set({ status: 'paused' })
          .where(eq(s.directorProductionRun.id, runId));
        await db
          .update(s.directorProductionStep)
          .set({ status: 'failed', error: 'Schema mismatch' })
          .where(eq(s.directorProductionStep.id, stepId));
      }
      const bytes = Buffer.from(
        JSON.stringify({
          model: call.model,
          phase: 'primary',
          sourceHash: call.sourceHash,
          httpStatus: 200,
          manifest: {
            sourceHash: call.sourceHash,
            sourceSha256: 'b'.repeat(64),
            sourceOutputKey: 'gen/owned/audio.mp3',
            durationMs: 5000,
            frameCount: 150,
            hasAudio: true,
          },
          response: {
            id: 'saved-response',
            choices: [{ message: { content: JSON.stringify(report()) } }],
            usage: { cost: 0.03 },
          },
        })
      );
      const expected = {
        model: call.model,
        phase: 'primary',
        sourceHash: call.sourceHash,
        stage: 'quality_review',
        shotId: null,
      };
      expect(() =>
        parseSavedReviewReceipt(
          bytes,
          { ...expected, sourceHash: 'another-source' },
          'https://media.test/receipt'
        )
      ).toThrow('reserved request');
      const receipt = parseSavedReviewReceipt(
        bytes,
        expected,
        'https://media.test/receipt'
      );
      expect(
        await settleReviewCall(db, runId, key, call.sourceHash, { receipt })
      ).toBe(false);
      const fetcher = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response(bytes));
      const deps = {
        db,
        media: {
          signedUrl: async () => 'https://media.test/owned-receipt.json',
        },
      } as any;
      expect(
        await runProductionReview(deps, stepId, 'primary', 'unused')
      ).toEqual({ outcome: 'complete' });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher.mock.calls[0][0]).toBe(
        'https://media.test/owned-receipt.json'
      );
      const [run] = await db
        .select()
        .from(s.directorProductionRun)
        .where(eq(s.directorProductionRun.id, runId));
      expect(run.status).toBe(status);
      const [unchangedStep] = await db
        .select()
        .from(s.directorProductionStep)
        .where(eq(s.directorProductionStep.id, stepId));
      expect(unchangedStep.status).toBe(
        status === 'paused' ? 'failed' : 'ready'
      );
      expect((run.settings as any).reviewCalls[key].status).toBe('complete');
      expect(reviewSpend((run.settings as any).reviewCalls)).toBe(0.03);
      expect(
        await runProductionReview(deps, stepId, 'primary', 'unused')
      ).toEqual({ outcome: 'absorbed' });
      expect(fetcher).toHaveBeenCalledTimes(1);
      vi.restoreAllMocks();
    }
  );
  it('retries only the recovery read after a transport error, without repeating inference', async () => {
    expect(isReviewTransportFailure(new TypeError('terminated'))).toBe(true);
    expect(isReviewTransportFailure(new Error('Invalid review schema'))).toBe(
      false
    );
    const key = `${stepId}:primary`;
    await claimReviewCall(db, runId, stepId, key, { ...call, stepId });
    await settleReviewCall(db, runId, key, call.sourceHash, {
      error: 'terminated',
    });
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('fetch failed'));
    expect(
      await runProductionReview(
        {
          db,
          media: { signedUrl: async () => 'https://media.test/recovery' },
        } as any,
        stepId,
        'primary',
        'unused'
      )
    ).toEqual({ outcome: 'retry' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe('https://media.test/recovery');
    const [step] = await db
      .select()
      .from(s.directorProductionStep)
      .where(eq(s.directorProductionStep.id, stepId));
    expect(step.status).toBe('ready');
    const [run] = await db
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId));
    expect(reviewSpend((run.settings as any).reviewCalls)).toBe(0.6);
    vi.restoreAllMocks();
  });
  it('keeps unknown cost reserved when the saved response is missing', async () => {
    const key = `${stepId}:primary`;
    await claimReviewCall(db, runId, stepId, key, { ...call, stepId });
    await settleReviewCall(db, runId, key, call.sourceHash, {
      error: 'Network result unknown',
    });
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 404 }));
    const result = await runProductionReview(
      {
        db,
        media: { signedUrl: async () => 'https://media.test/missing' },
      } as any,
      stepId,
      'primary',
      'unused'
    );
    expect(result.outcome).toBe('failed');
    const [run] = await db
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId));
    expect((run.settings as any).reviewCalls[key].status).toBe('unknown');
    expect(reviewSpend((run.settings as any).reviewCalls)).toBe(0.6);
    expect(
      canUseIndependentReviewRecovery(
        (run.settings as any).reviewCalls[key],
        'quality_review'
      )
    ).toBe(false);
    expect(
      (
        await claimReviewCall(db, runId, stepId, `${stepId}:secondary`, {
          ...call,
          stepId,
          phase: 'secondary',
          model: 'independent-model',
          reservedUsd: 0.3,
        })
      ).outcome
    ).toBe('inactive');
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
  it('permits one independent non-final review only after failed recovery and keeps both costs inside the cap', async () => {
    await db
      .update(s.directorProductionStep)
      .set({ stage: 'frame_review' })
      .where(eq(s.directorProductionStep.id, stepId));
    const key = `${stepId}:primary`,
      secondaryKey = `${stepId}:secondary`;
    const secondary = {
      ...call,
      stepId,
      phase: 'secondary',
      model: 'independent-model',
      reservedUsd: 0.3,
    };
    await claimReviewCall(db, runId, stepId, key, { ...call, stepId });
    await settleReviewCall(db, runId, key, call.sourceHash, {
      error: 'terminated',
    });
    expect(
      (await claimReviewCall(db, runId, stepId, secondaryKey, secondary))
        .outcome
    ).toBe('inactive');
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 404 }));
    const deps = {
      db,
      media: { signedUrl: async () => 'https://media.test/missing' },
    } as any;
    expect(
      await runProductionReview(deps, stepId, 'primary', 'unused')
    ).toEqual({ outcome: 'recovery_unavailable' });
    expect(
      await runProductionReview(deps, stepId, 'primary', 'unused')
    ).toEqual({ outcome: 'absorbed' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(
      (
        await claimReviewCall(db, runId, stepId, secondaryKey, {
          ...secondary,
          reservedUsd: 0.5,
        })
      ).outcome
    ).toBe('budget');
    await expect(
      claimReviewCall(db, runId, stepId, secondaryKey, {
        ...secondary,
        sourceHash: 'different',
      })
    ).rejects.toThrow('same source');
    await expect(
      claimReviewCall(db, runId, stepId, secondaryKey, {
        ...secondary,
        model: call.model,
      })
    ).rejects.toThrow('different model');
    expect(
      (await claimReviewCall(db, runId, stepId, secondaryKey, secondary))
        .outcome
    ).toBe('claimed');
    expect(
      (await claimReviewCall(db, runId, stepId, secondaryKey, secondary))
        .outcome
    ).toBe('existing');
    await settleReviewCall(db, runId, secondaryKey, call.sourceHash, {
      receipt: {
        model: secondary.model,
        requestId: 'independent',
        receiptUrl: 'https://media.test/receipt',
        receiptSha256: 'a'.repeat(64),
        report: report(),
        costUsd: 0.1,
        media: {
          sourceSha256: 'b'.repeat(64),
          sourceOutputKey: 'gen/frame.png',
          durationMs: 0,
          frameCount: 1,
          hasAudio: false,
        },
      },
    });
    const [run] = await db
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId));
    expect((run.settings as any).reviewCalls[key].status).toBe('unknown');
    expect(reviewSpend((run.settings as any).reviewCalls)).toBeCloseTo(0.7);
    vi.restoreAllMocks();
  });
  it.each(['frame_review', 'video_review'])(
    'withholds %s selection until an independent same-media review passes',
    async (stage) => {
      autoReviewDeps.db = db;
      autoReviewDeps.dispatch.mockClear();
      const [run] = await db
        .select()
        .from(s.directorProductionRun)
        .where(eq(s.directorProductionRun.id, runId));
      const [step] = await db
        .update(s.directorProductionStep)
        .set({
          stage,
          input: stage === 'video_review' ? { reviewWindowMs: 2000 } : {},
        })
        .where(eq(s.directorProductionStep.id, stepId))
        .returning();
      const receipt = {
        model: 'primary',
        requestId: 'p',
        receiptUrl: 'https://media.test/p.json',
        receiptSha256: 'a'.repeat(64),
        costUsd: 0.01,
        report: { ...report(), observedFrameCount: 1 },
        media: {
          sourceSha256: 'b'.repeat(64),
          sourceOutputKey: 'frame.png',
          durationMs: 0,
          frameCount: 1,
          hasAudio: false,
        },
      };
      const calls: any = {
        [`${stepId}:primary`]: { ...call, stepId, status: 'complete', receipt },
      };
      const save = () =>
        db
          .update(s.directorProductionRun)
          .set({
            settings: { ...(run.settings as object), reviewCalls: calls },
          })
          .where(eq(s.directorProductionRun.id, runId));
      await save();
      const select = vi.fn(async () => true);
      const parents = [
        {
          output: {
            type: 'shot_version',
            versionId: 'frame-version',
            url: 'https://media.test/frame.png',
          },
        },
      ] as any;
      expect(await executeAutomaticReview(run, step, parents, select)).toEqual({
        status: 'ready',
      });
      expect(autoReviewDeps.dispatch).toHaveBeenCalledWith(
        stepId,
        'secondary',
        0
      );
      expect(select).not.toHaveBeenCalled();
      calls[`${stepId}:secondary`] = {
        ...calls[`${stepId}:primary`],
        phase: 'secondary',
        model: 'secondary',
        receipt: {
          ...receipt,
          model: 'secondary',
          requestId: 's',
          media: { ...receipt.media, sourceSha256: 'c'.repeat(64) },
        },
      };
      await save();
      await expect(
        executeAutomaticReview(run, step, parents, select)
      ).rejects.toThrow('same media');
      expect(select).not.toHaveBeenCalled();
      calls[`${stepId}:secondary`].receipt.media = receipt.media;
      await save();
      expect(
        (await executeAutomaticReview(run, step, parents, select)).status
      ).toBe('succeeded');
      expect(select).toHaveBeenCalledTimes(1);
      if (stage === 'video_review') {
        calls[`${stepId}:secondary`].receipt = {
          ...calls[`${stepId}:secondary`].receipt,
          report: {
            ...receipt.report,
            checks: {
              ...receipt.report.checks,
              action: {
                result: 'fail',
                severity: 'objective',
                notes:
                  'The required action is incomplete even in the selected cut.',
              },
            },
          },
        };
        await save();
        expect(
          await executeAutomaticReview(run, step, parents, select)
        ).toMatchObject({
          status: 'failed',
          error: expect.stringContaining('does not generate another video'),
        });
        expect(select).toHaveBeenCalledTimes(1);
        expect(await db.select().from(s.job)).toHaveLength(0);
      }
    }
  );
  it('decodes the exact planned cut and sends only its owned bytes and all selected frames to review', async () => {
    const [run] = await db
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId));
    const sceneId = testId('scene'),
      shotId = testId('shot'),
      revisionId = testId('spec'),
      versionId = testId('video'),
      videoStepId = testId('video-step');
    await db
      .insert(s.directorScene)
      .values({ id: sceneId, userId, storyId: run.storyId, sortOrder: 'a0' });
    await db.insert(s.directorShot).values({
      id: shotId,
      userId,
      storyId: run.storyId,
      sceneId,
      sortOrder: 'a0',
      currentSpecRevisionId: revisionId,
    });
    await db.insert(s.directorShotSpecRevision).values({
      id: revisionId,
      userId,
      storyId: run.storyId,
      shotId,
      revision: 1,
      inputHash: 'spec',
      spec: {
        schemaVersion: 1,
        cast: [],
        location: null,
        props: [],
        camera: { framing: 'close', angle: 'eye level', movement: 'static' },
        action: 'A short complete action',
        initialState: 'Still',
        targetDurationMs: 5000,
        aspectRatio: '9:16',
        continuity: { mode: 'independent' },
      },
    });
    await db.insert(s.directorShotVersion).values({
      id: versionId,
      userId,
      storyId: run.storyId,
      shotId,
      shotSpecRevisionId: revisionId,
      type: 'video',
      source: 'generated',
      resourceUrl: 'https://media.test/gen/source.mp4',
      resourceMetadata: { duration: 5 },
    });
    await db.insert(s.directorProductionStep).values({
      id: videoStepId,
      runId,
      shotId,
      shotSpecRevisionId: revisionId,
      subjectType: 'shot',
      subjectId: shotId,
      stage: 'video',
      status: 'succeeded',
      input: {},
      inputHash: 'video',
      output: {
        type: 'shot_version',
        versionId,
        url: 'https://media.test/gen/source.mp4',
      },
    });
    await db.insert(s.directorProductionStep).values({
      id: testId('schedule'),
      runId,
      stage: 'schedule',
      status: 'succeeded',
      input: {},
      inputHash: 'schedule',
      output: {
        type: 'schedule',
        shots: [{ shotId, startMs: 5000, endMs: 7000 }],
      },
    });
    const [step] = await db
      .update(s.directorProductionStep)
      .set({
        stage: 'video_review',
        shotId,
        shotSpecRevisionId: revisionId,
        subjectType: 'shot',
        subjectId: shotId,
        input: { reviewWindowMs: 2000 },
      })
      .where(eq(s.directorProductionStep.id, stepId))
      .returning();
    await db.insert(s.directorProductionDependency).values({
      upstreamId: videoStepId,
      downstreamId: stepId,
      outputSlot: 'source',
    });
    const puts: any[] = [],
      commands: any[] = [];
    const deps = {
      db,
      tmpDir: '/tmp',
      media: {
        signedUrl: async (key: string) => `https://media.test/${key}`,
        put: async (key: string, bytes: Uint8Array) => {
          puts.push({ key, bytes: Array.from(bytes) });
        },
      },
      run: async (command: string, args: string[]) => {
        commands.push({ command, args });
        return {
          code: 0,
          stdout:
            command === 'ffprobe'
              ? JSON.stringify({
                  format: { duration: '2.0' },
                  streams: [{ codec_type: 'video', nb_read_frames: '50' }],
                })
              : '',
          stderr: '',
        };
      },
      readFile: async (path: string) =>
        new Uint8Array(path.endsWith('planned-cut.mp4') ? [3, 4, 5] : [9]),
      removeFile: vi.fn(async () => {}),
    } as any;
    const old = process.env.NEXT_PUBLIC_MEDIA_BASE_URL;
    process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(new Uint8Array([1, 2]), {
            headers: { 'content-type': 'video/mp4' },
          })
      )
    );
    try {
      const result = await prepareReviewManifest(deps, run, step);
      expect(result).toMatchObject({
        kind: 'video',
        durationMs: 2000,
        frameCount: 50,
        hasAudio: false,
        context: {
          plannedCut: {
            startMs: 0,
            endMs: 2000,
            originalSourceOutputKey: 'gen/source.mp4',
          },
        },
      });
      expect(result.sourceOutputKey).toContain('/source.mp4');
      expect(result.sourceOutputKey).not.toBe('gen/source.mp4');
      expect(puts.find((p) => p.key === result.sourceOutputKey).bytes).toEqual([
        3, 4, 5,
      ]);
      expect(result.sheets).toHaveLength(5);
      expect(commands[0].args).toContain('-t');
      expect(commands[0].args).toContain('2');
      expect(commands.find((c) => c.command === 'ffprobe').args.at(-1)).toBe(
        result.url
      );
      expect(commands.at(-1).args).toContain(result.url);
      expect(deps.removeFile).toHaveBeenCalledWith(
        `/tmp/${step.id}-planned-cut.mp4`
      );
      await expect(
        prepareReviewManifest(deps, run, {
          ...step,
          input: { reviewWindowMs: 3000 },
        })
      ).rejects.toThrow('saved episode schedule');
    } finally {
      process.env.NEXT_PUBLIC_MEDIA_BASE_URL = old;
      vi.unstubAllGlobals();
    }
  });
  it('absorbs duplicate delivery and prevents concurrent reservations exceeding the cap', async () => {
    const result = await Promise.all([
      claimReviewCall(db, runId, stepId, 'one', { ...call, stepId }),
      claimReviewCall(db, runId, stepId, 'two', { ...call, stepId }),
    ]);
    expect(result.map((r) => r.outcome).sort()).toEqual(['busy', 'claimed']);
    const key = result[0].outcome === 'claimed' ? 'one' : 'two';
    expect(
      (await claimReviewCall(db, runId, stepId, key, { ...call, stepId }))
        .outcome
    ).toBe('existing');
    await expect(
      claimReviewCall(db, runId, stepId, key, {
        ...call,
        stepId,
        sourceHash: 'changed',
      })
    ).rejects.toThrow('identity');
  });
  it('keeps an unclaimed review retryable while paused, without reserving model fees', async () => {
    await db
      .update(s.directorProductionRun)
      .set({ status: 'paused' })
      .where(eq(s.directorProductionRun.id, runId));
    expect(
      await runProductionReview(
        { db } as any,
        stepId,
        'primary',
        'unused-test-key'
      )
    ).toEqual({ outcome: 'retry' });
    const [paused] = await db
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId));
    expect((paused.settings as any).reviewCalls).toBeUndefined();
    await db
      .update(s.directorProductionRun)
      .set({ status: 'cancelled' })
      .where(eq(s.directorProductionRun.id, runId));
    expect(
      await runProductionReview(
        { db } as any,
        stepId,
        'primary',
        'unused-test-key'
      )
    ).toEqual({ outcome: 'absorbed' });
  });
  it('unknown outcomes keep their reservation and cannot be charged again', async () => {
    await claimReviewCall(db, runId, stepId, 'one', { ...call, stepId });
    await settleReviewCall(db, runId, 'one', call.sourceHash, {
      error: 'connection lost after send',
    });
    const again = await claimReviewCall(db, runId, stepId, 'one', {
      ...call,
      stepId,
    });
    expect(again.outcome).toBe('existing');
    expect(
      (await claimReviewCall(db, runId, stepId, 'two', { ...call, stepId }))
        .outcome
    ).toBe('budget');
  });
  it('settles only the reserved source and releases unused cost once', async () => {
    await claimReviewCall(db, runId, stepId, 'one', { ...call, stepId });
    const receipt = {
      model: call.model,
      requestId: 'response1',
      receiptUrl: 'https://media.example.com/review.json',
      receiptSha256: 'a'.repeat(64),
      report: report(),
      costUsd: 0.03,
      media: {
        sourceSha256: 'b'.repeat(64),
        sourceOutputKey: 'export/test',
        durationMs: 5000,
        frameCount: 150,
        hasAudio: true,
      },
    };
    expect(await settleReviewCall(db, runId, 'one', 'wrong', { receipt })).toBe(
      false
    );
    expect(
      await settleReviewCall(db, runId, 'one', call.sourceHash, { receipt })
    ).toBe(true);
    expect(
      await settleReviewCall(db, runId, 'one', call.sourceHash, { receipt })
    ).toBe(false);
    const [run] = await db
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, runId));
    expect(reviewSpend((run.settings as any).reviewCalls)).toBe(0.03);
    expect(
      (await claimReviewCall(db, runId, stepId, 'two', { ...call, stepId }))
        .outcome
    ).toBe('claimed');
  });
  it('cancellation and superseded steps cannot start model calls', async () => {
    await db
      .update(s.directorProductionStep)
      .set({ status: 'superseded' })
      .where(eq(s.directorProductionStep.id, stepId));
    expect(
      (await claimReviewCall(db, runId, stepId, 'one', { ...call, stepId }))
        .outcome
    ).toBe('inactive');
    await db
      .update(s.directorProductionStep)
      .set({ status: 'ready' })
      .where(eq(s.directorProductionStep.id, stepId));
    await db
      .update(s.directorProductionRun)
      .set({ status: 'cancelled' })
      .where(eq(s.directorProductionRun.id, runId));
    expect(
      (await claimReviewCall(db, runId, stepId, 'one', { ...call, stepId }))
        .outcome
    ).toBe('inactive');
  });
});
