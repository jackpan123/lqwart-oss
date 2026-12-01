import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import type { DirectorShotSpecRevision } from '@/shared/contracts/director-shot-spec';

const state = vi.hoisted(() => ({
  dbRef: { current: null as unknown },
  routes: [] as Array<Record<string, unknown>>,
  shotSpec: null as unknown,
  lines: [] as Array<Record<string, unknown>>,
  videoModels: [] as Array<Record<string, unknown>>,
  dialogueStep: null as Record<string, unknown> | null,
  dialogueRevision: 1,
  formsAvailable: true,
  priceAvailable: true,
}));

vi.mock('@/core/db', () => ({ db: () => state.dbRef.current }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/models/video-catalog', () => ({
  fetchVideoModelCatalog: async () => state.videoModels,
  fetchLipSyncCatalog: async () => [],
}));
vi.mock('@/shared/models/director-shot-spec', () => ({
  getDirectorShotSpec: async () => state.shotSpec,
}));
vi.mock('@/shared/models/director-dialogue', () => ({
  getDirectorDialogue: async () => ({
    revision: state.dialogueRevision,
    lines: state.lines,
  }),
  compileDialogueGeneration: async () => ({
    tool: 'create-voice-over',
    canonicalModelId: 'minimax-speech-2-8-hd',
    capability: 'audio.tts',
    input: { text: 'line' },
  }),
}));
vi.mock('@/shared/models/director-production-run', () => ({
  compileProductionShot: async () => ({
    tool: 'create-image',
    canonicalModelId: 'seedream-5.0-pro',
    capability: 'image.t2i',
    input: { prompt: 'frame' },
  }),
}));
vi.mock('@/config/tools', () => ({
  creationFormId: (tool: string, model: string) => `${tool}:${model}`,
  resolveCreationForm: async () =>
    state.formsAvailable ? { estimateCredits: () => 100 } : null,
}));

const { preflightDirectorProduction } = await import(
  '@/shared/models/director-production-preflight'
);
const { ProductionStart } = await import(
  '@/shared/contracts/director-production-run'
);

const H3 = {
  slug: 'minimax-h3',
  name: 'MiniMax H3',
  credits: 114,
  unit: 'second',
  routeSlug: 'minimax-h3',
  tagline: '',
  durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  resolutions: ['768P', '2K'],
  resolutionDefault: '768P',
  t2vAspectRatios: ['16:9', '9:16'],
  audio: false,
  order: 1,
};

const spec: DirectorShotSpecRevision = {
  id: 'rev',
  shotId: 'shot',
  revision: 1,
  createdAt: 0,
  spec: {
    schemaVersion: 1,
    cast: [
      {
        entityId: 'actor',
        entityVersionId: 'actor-v1',
        appearanceId: 'look',
        referenceViewId: 'front',
      } as never,
    ],
    location: null,
    props: [],
    camera: { framing: 'close-up', angle: 'eye level', movement: 'static' },
    action: 'She turns to the window.',
    targetDurationMs: 5000,
    aspectRatio: '9:16',
    continuity: { mode: 'independent' },
  },
};

function result(rows: unknown[]) {
  return {
    then: (resolve: (value: unknown[]) => unknown, reject: (error: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve, reject),
    orderBy: () => ({
      then: (
        resolve: (value: unknown[]) => unknown,
        reject: (error: unknown) => unknown
      ) => Promise.resolve(rows).then(resolve, reject),
      limit: () => Promise.resolve(rows.slice(0, 1)),
    }),
    limit: () => Promise.resolve(rows.slice(0, 1)),
  };
}

function rowsFor(table: unknown) {
  if (table === s.canonicalModel)
    return [{ status: 'live', capabilities: '{"t2v":true,"i2v":true}' }];
  if (table === s.modelProviderRoute) return state.routes;
  if (table === s.modelPrice)
    return state.priceAvailable
      ? [
          {
            id: 'pv-768',
            credits: 114,
            unit: 'second',
            variant: '768p',
            effectiveAt: new Date(0),
          },
        ]
      : [];
  if (table === s.directorProductionStep)
    return state.dialogueStep
      ? [{ output: { type: 'audio', durationMs: 4000, ...state.dialogueStep } }]
      : [];
  return [];
}

beforeEach(() => {
  state.routes = [
    {
      id: 'minimax:MiniMax-H3',
      providerSlug: 'minimax',
      providerModelId: 'MiniMax-H3',
      constraints: '["t2v","i2v"]',
      priority: 40,
    },
    {
      id: 'kling-lipsync',
      providerSlug: 'kling',
      providerModelId: 'v1/videos/lip-sync',
      constraints: '["lipsync"]',
      priority: 50,
    },
  ];
  state.shotSpec = spec;
  state.lines = [
    {
      id: 'line',
      shotId: 'shot',
      entityId: 'actor',
      entityVersionId: 'actor-v1',
      locale: 'en-US',
      text: 'I remember.',
      offsetMs: 0,
      lipsync: true,
      revisionId: 'dl',
      audioRevisionId: 'al',
      revision: 1,
      voice: {
        provider: 'minimax',
        modelSlug: 'minimax-speech-2-8-hd',
        providerVoiceId: 'voice-1',
        entityVersionId: 'actor-v1',
        locale: 'en-US',
      },
    },
  ];
  state.videoModels = [H3];
  state.dialogueStep = null;
  state.dialogueRevision = 1;
  state.formsAvailable = true;
  state.priceAvailable = true;
  state.dbRef.current = {
    select: () => ({ from: (table: unknown) => ({ where: () => result(rowsFor(table)) }) }),
  };
});

const input = (
  shotIds: string[] = ['shot'],
  options: { media?: boolean; dialogueRevision?: number } = {}
) =>
  ProductionStart.parse({
    requestKey: 'preflight-request',
    shotIds,
    imageModelSlug: 'seedream-5.0-pro',
    videoModelSlug: 'minimax-h3',
    resolution: '768P',
    autoReview: { budgetUsd: 10, maxReworksPerStage: 2 },
    ...(options.media === false
      ? {}
      : {
          media: {
            dialogueRevision: options.dialogueRevision ?? 1,
            lipsyncModelSlug: 'kling-lipsync-v1',
            subtitles: true,
          },
        }),
  });

describe('native production preflight', () => {
  it('reports the native H3 route, 768 dimensions and known costs without accepting a job', async () => {
    const report = await preflightDirectorProduction('u', 's', input());
    expect(report.ok).toBe(true);
    expect(report.model?.slug).toBe('minimax-h3');
    expect(report.resolution).toBe('768P');
    expect(report.route).toMatchObject({
      providerSlug: 'minimax',
      providerModelId: 'MiniMax-H3',
    });
    expect(report.nativeMinimaxH3).toBe(true);
    expect(report.dimensions).toEqual({ width: 768, height: 1366 });
    expect(report.costs.imageCredits).toBe(100);
    expect(report.costs.videoCredits).toBe(100);
    expect(report.costs.dialogueCredits).toBe(100);
    expect(report.costs.reviewBudgetUsd).toBe(10);
    expect(report.costs.lipsyncCredits).toBeNull();
    expect(report.costs.complete).toBe(false);
    expect(report.costs.totalKnownCredits).toBe(300);
    expect(report.lipsyncNative768).toBe('unverified');
  });

  it('fails closed when H3 would route to fal or H3-Max', async () => {
    state.routes = [
      {
        id: 'fal',
        providerSlug: 'fal',
        providerModelId: 'minimax/h3/image-to-video',
        constraints: '["i2v"]',
        priority: 40,
      },
    ];
    const report = await preflightDirectorProduction('u', 's', input());
    expect(report.ok).toBe(false);
    expect(report.nativeMinimaxH3).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain(
      'ROUTE_NOT_NATIVE_MINIMAX_H3'
    );
  });

  it('reports an unready shot spec and an unsupported multi-character lip-sync before billing', async () => {
    state.shotSpec = null;
    const missing = await preflightDirectorProduction('u', 's', input());
    expect(missing.ok).toBe(false);
    expect(missing.issues.map((issue) => issue.code)).toContain(
      'SHOT_SPEC_MISSING'
    );

    state.shotSpec = {
      ...spec,
      spec: {
        ...spec.spec,
        cast: [
          ...spec.spec.cast,
          {
            entityId: 'actor-2',
            entityVersionId: 'actor-2-v1',
            appearanceId: 'look-2',
            referenceViewId: 'front',
          } as never,
        ],
      },
    };
    const multi = await preflightDirectorProduction('u', 's', input());
    expect(multi.ok).toBe(false);
    expect(multi.issues.map((issue) => issue.code)).toContain(
      'LIPSYNC_MULTI_CHARACTER_UNSUPPORTED'
    );
  });

  it('prices each I2V shot as its own request (6 and 10 shots)', async () => {
    const six = ['s1', 's2', 's3', 's4', 's5', 's6'];
    const sixReport = await preflightDirectorProduction(
      'u',
      's',
      input(six, { media: false })
    );
    expect(sixReport.ok).toBe(true);
    expect(sixReport.costs.complete).toBe(true);
    expect(sixReport.costs.imageCredits).toBe(600);
    expect(sixReport.costs.videoCredits).toBe(600);
    expect(sixReport.costs.upstream?.totalUsd).toBeCloseTo(2.4, 6);
    expect(sixReport.costs.upstream?.extraImageUsd).toBe(0);

    const ten = Array.from({ length: 10 }, (_, index) => `s${index + 1}`);
    const tenReport = await preflightDirectorProduction(
      'u',
      's',
      input(ten, { media: false })
    );
    expect(tenReport.costs.complete).toBe(true);
    expect(tenReport.costs.upstream?.totalUsd).toBeCloseTo(4.0, 6);
    expect(tenReport.costs.upstream?.extraImageUsd).toBe(0);
  });

  it('rejects a stale dialogue revision consistently with start', async () => {
    state.dialogueRevision = 2;
    const report = await preflightDirectorProduction(
      'u',
      's',
      input(['shot'], { dialogueRevision: 1 })
    );
    expect(report.ok).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain(
      'DIALOGUE_REVISION_STALE'
    );
    expect(report.costs.complete).toBe(false);
  });

  it('does not silently quote zero when forms or prices are missing', async () => {
    state.formsAvailable = false;
    const missingForms = await preflightDirectorProduction('u', 's', input());
    expect(missingForms.ok).toBe(false);
    expect(missingForms.costs.complete).toBe(false);
    expect(missingForms.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        'IMAGE_COST_UNAVAILABLE',
        'VIDEO_COST_UNAVAILABLE',
        'DIALOGUE_COST_UNAVAILABLE',
        'LIPSYNC_COST_UNAVAILABLE',
      ])
    );

    state.formsAvailable = true;
    state.priceAvailable = false;
    const missingPrice = await preflightDirectorProduction('u', 's', input());
    expect(missingPrice.ok).toBe(false);
    expect(missingPrice.costs.complete).toBe(false);
    expect(missingPrice.issues.map((issue) => issue.code)).toContain(
      'PRICE_UNAVAILABLE'
    );
  });

  it('reports invalid H3 duration and resolution instead of clamping', async () => {
    state.shotSpec = {
      ...spec,
      spec: { ...spec.spec, targetDurationMs: 16000 },
    };
    const tooLong = await preflightDirectorProduction('u', 's', input());
    expect(tooLong.issues.map((issue) => issue.code)).toContain(
      'DURATION_UNSUPPORTED'
    );

    state.shotSpec = spec;
    const badResolution = await preflightDirectorProduction('u', 's', {
      ...input(),
      resolution: '720p',
    });
    expect(badResolution.issues.map((issue) => issue.code)).toContain(
      'RESOLUTION_UNSUPPORTED'
    );
  });
});
