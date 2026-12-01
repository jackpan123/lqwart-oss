import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
const mocks = vi.hoisted(() => ({
  append: vi.fn(),
  readState: vi.fn(),
  stop: vi.fn(),
  charge: vi.fn(),
  stream: vi.fn(),
  catalog: vi.fn(),
  submit: vi.fn(),
  listClips: vi.fn(),
  patchClip: vi.fn(),
  createExport: vi.fn(),
  validatePlan: vi.fn(),
  savePlan: vi.fn(),
  reviewState: vi.fn(),
  getBoard: vi.fn(),
  source: vi.fn(),
  probeAudio: vi.fn(),
  prepareAudio: vi.fn(),
  prepareVideo: vi.fn(),
  waitJob: vi.fn(),
  landShot: vi.fn(),
  dispatchExport: vi.fn(),
  getExport: vi.fn(),
  exportOutput: vi.fn(),
}));
vi.mock('ai', () => ({
  tool: (value: unknown) => value,
  stepCountIs: vi.fn(),
  streamText: mocks.stream,
}));
vi.mock('@/shared/models/director-agent', () => ({
  appendDirectorAgentEvents: mocks.append,
  listDirectorAgentEvents: vi.fn(async () => []),
  readDirectorAgentTurnStop: mocks.stop,
  touchDirectorAgentTurn: vi.fn(async () => true),
  clearDirectorAgentPendingResume: vi.fn(async () => true),
  writeDirectorAgentPendingResume: vi.fn(async () => undefined),
}));
vi.mock('@/platform/planning/graph-state-store', () => ({
  readPlanningGraphState: vi.fn(async () => ({ outcome: 'missing' })),
  writePlanningGraphState: vi.fn(async () => undefined),
}));
vi.mock('@/shared/models/director-agent-billing', () => ({
  AGENT_TURN_MIN_CREDITS: 10,
  chargeDirectorAgentTurn: mocks.charge,
}));
vi.mock('@/shared/models/director-media-tools', () => ({
  readDirectorProjectState: mocks.readState,
  submitDirectorGeneration: mocks.submit,
  landShotVersionFromJob: mocks.landShot,
  landTrackClipFromJob: vi.fn(),
}));
vi.mock('@/shared/models/video-catalog', () => ({
  fetchVideoModelCatalog: mocks.catalog,
}));
vi.mock('@/shared/models/director-scene-plan', () => ({
  validateDirectorPlannedShot: mocks.validatePlan,
  saveDirectorScenePlan: mocks.savePlan,
}));
vi.mock('@/shared/models/director-scene-review', () => ({
  getDirectorStoryReviewState: mocks.reviewState,
}));
vi.mock('@/shared/models/director-board', () => ({
  getDirectorBoard: mocks.getBoard,
  reconcileDirectorGenerations: vi.fn(async () => null),
}));
vi.mock('@/shared/models/director-lipsync-source', () => ({
  resolveDirectorLipSyncSource: mocks.source,
}));
vi.mock('@/shared/models/director-lipsync', async () => ({
  ...(await vi.importActual('@/shared/models/director-lipsync')),
  probeOwnAudioSeconds: mocks.probeAudio,
  prepareDirectorLipSyncAudio: mocks.prepareAudio,
  prepareDirectorLipSyncVideo: mocks.prepareVideo,
}));
vi.mock('@/shared/models/director-turn-jobs', () => ({
  createTurnJobWaiter: () => ({
    wait: mocks.waitJob,
    peek: vi.fn(async () => []),
    ticks: () => 0,
  }),
}));
vi.mock('@/shared/lib/platform-client', async () => ({
  ...(await vi.importActual('@/shared/lib/platform-client')),
  dispatchDirectorExport: mocks.dispatchExport,
}));
vi.mock('@/shared/models/director-production-budget', () => ({
  remainingDirectorProductionCredits: vi.fn(async () => null),
}));
vi.mock('@/shared/models/director-clip', async () => ({
  ...(await vi.importActual('@/shared/models/director-clip')),
  listDirectorClips: mocks.listClips,
  patchDirectorClip: mocks.patchClip,
}));
vi.mock('@/shared/models/director-export', async () => ({
  ...(await vi.importActual('@/shared/models/director-export')),
  createDirectorExport: mocks.createExport,
  getDirectorExport: mocks.getExport,
  getDirectorExportOutput: mocks.exportOutput,
}));

const { runDirectorPlanningTurn } = await import('@/platform/planning/runner');
const { SPECIALIST_TOOL_GRANTS } = await import(
  '@/platform/planning/coordination-tools'
);
const { searchDirectorModels } = await import(
  '@/shared/lib/director-model-search'
);
const model = (slug: string, name: string) => ({
  slug,
  name,
  credits: 36,
  unit: 'second',
  durations: [5, 10],
  resolutions: ['480p', '720p'],
  t2vAspectRatios: ['9:16'],
  i2vAspectRatios: ['9:16'],
  audio: true,
});
const requested = model('seedance-1.5-pro', 'Seedance 1.5 Pro');
const pool = [
  ...Array.from({ length: 8 }, (_, index) =>
    model(`featured-${index}`, `Featured ${index}`)
  ),
  requested,
];
const progress = { title: 'Find the requested engine' };
let events: { kind: string; payload: any }[];

beforeEach(() => {
  vi.clearAllMocks();
  events = [];
  mocks.stop.mockResolvedValue({ stopRequestedAt: 0, turnStartedAt: 0 });
  mocks.charge.mockResolvedValue({ credits: 0, charged: false });
  mocks.createExport.mockResolvedValue(null);
  mocks.reviewState.mockResolvedValue({ status: 'pending', scenes: [] });
  mocks.getBoard.mockResolvedValue(null);
  mocks.probeAudio.mockResolvedValue(2);
  mocks.prepareAudio.mockResolvedValue({
    ok: true,
    url: 'https://media.test/prepared.mp3',
    durationSeconds: 10,
  });
  mocks.prepareVideo.mockResolvedValue({
    ok: true,
    url: 'https://media.test/prepared.mp4',
  });
  mocks.landShot.mockResolvedValue(null);
  mocks.dispatchExport.mockResolvedValue(true);
  mocks.getExport.mockResolvedValue({ status: 'done' });
  mocks.exportOutput.mockResolvedValue({
    outputKey: 'director/exports/test.mp4',
  });
  mocks.waitJob.mockResolvedValue({
    jobId: '00000000-0000-0000-0000-000000000001',
    status: 'SUCCEEDED',
    terminal: true,
    assets: [
      {
        url: 'https://media.test/result.mp4',
        contentType: 'video/mp4',
        durationMs: 10000,
        width: 480,
        height: 854,
      },
    ],
    error: null,
  });
  // These catalogue tests represent legacy scenes until a test supplies a plan.
  mocks.validatePlan.mockResolvedValue({ ok: true, planned: false });
  mocks.savePlan.mockResolvedValue({ ok: true, plan: { version: 1 } });
  mocks.listClips.mockResolvedValue([
    { id: 'seed-clip', timelineStartMs: 0, trackId: 'ep1:video' },
  ]);
  mocks.patchClip.mockResolvedValue(true);
  mocks.append.mockImplementation(async (_user, _session, batch) => {
    events.push(...batch);
    return { lastSeq: events.length + 1 };
  });
  mocks.catalog.mockImplementation(async (capability) =>
    capability === 'video.i2v' ? pool : [model('text-only', 'Text only')]
  );
  mocks.readState.mockResolvedValue({
    story: {
      id: 'ep1',
      projectId: 'p1',
      title: 'EP1',
      brief: 'Use Seedance 1.5 Pro',
      aspectRatio: '9:16',
      renderTier: '480p',
    },
    series: null,
    credits: { available: 10000 },
    scenes: [],
    timeline: { totalMs: 0, clips: [] },
    catalog: { image: [], ttsModels: [], lipsync: [], music: null },
  });
  // Stop at the real submission boundary: no supplier or billing calls in this test.
  mocks.submit.mockResolvedValue({
    ok: false,
    error: 'unavailable',
    message: 'test submission boundary',
  });
});

/*
 * 回合 harness(2026-10-22 起回合引擎 = LangGraph 规划层):supervisor 依次把
 * 任务派给持有这些用例所需工具的三个 specialist,每个 specialist 的真实工具
 * 收进同一张表;最后一个 specialist 在自己的工具环里跑用例体 —— 工具、事件
 * 落库与终点事件都走真实 runner 链路,只有 LLM 被替换。
 */
const ROUTE = ['art_director', 'storyboard_artist', 'sound_designer'] as const;

async function run(
  action: (tools: any, system: string) => Promise<void>,
  productionSettings?: unknown
) {
  const tools: Record<string, any> = {};
  let routed = 0;
  mocks.stream.mockImplementation((options) => ({
    fullStream: (async function* () {
      if (options.system.startsWith('ROLE: supervisor')) {
        if (routed < ROUTE.length) {
          await options.tools.route_to_specialist.execute(
            {
              agent: ROUTE[routed++],
              stage: 'storyboard',
              task: 'Carry out the requested production step.',
              progress,
            },
            { toolCallId: `route-${routed}` }
          );
        } else {
          await options.tools.finish_turn.execute(
            { summary: 'done', progress },
            { toolCallId: 'finish' }
          );
        }
      } else {
        Object.assign(tools, options.tools);
        if (options.system.startsWith(`ROLE: ${ROUTE.at(-1)}`)) {
          await action(tools, options.system);
        }
      }
      yield { type: 'finish-step', finishReason: 'stop' };
    })(),
  }));
  await runDirectorPlanningTurn(
    {
      userId: 'u1',
      storyId: 'ep1',
      sessionId: 's1',
      sessionLastSeq: 1,
      agentModel: 'test-model',
      apiKey: 'test-key',
      text: 'Use Seedance 1.5 Pro',
      preAppended: { lastSeq: 1 },
      productionSettings,
    },
    { chatModel: () => ({}) as never }
  );
  expect(events.some((event) => event.kind === 'error')).toBe(false);
}

describe('director full catalogue discovery and execution', () => {
  it('grants production tools by role and carries the production playbook without submitting jobs', async () => {
    await run(async (tools, system) => {
      expect(SPECIALIST_TOOL_GRANTS.art_director).not.toContain(
        'generate_video'
      );
      expect(SPECIALIST_TOOL_GRANTS.storyboard_artist).toEqual(
        expect.arrayContaining([
          'generate_video',
          'timeline_commands',
          'export_video',
          'get_project_state',
        ])
      );
      expect(SPECIALIST_TOOL_GRANTS.sound_designer).toEqual(
        expect.arrayContaining([
          'list_anchors',
          'get_project_state',
          'lipsync_shot',
          'timeline_commands',
        ])
      );
      expect(Object.keys(tools)).not.toContain('enable_tools');
      expect(Object.keys(tools)).not.toContain('continue_working');
      expect(system).toContain('PROJECT OVERVIEW');
      expect(system).toContain('Use Seedance 1.5 Pro');
      expect(system).toContain('duplicate_shot with versionId');
      expect(system).toContain(
        'An exported file is not proof of visual quality'
      );
      expect(mocks.submit).not.toHaveBeenCalled();
      expect(mocks.charge).not.toHaveBeenCalled();
    });
  });

  it('can extend the seed source window and exports the planned episode without an implicit end card', async () => {
    await run(
      async (tools) => {
        await tools.timeline_commands.execute(
          {
            commands: JSON.stringify([
              {
                op: 'update_clip',
                clipId: 'seed-clip',
                startMs: 0,
                endMs: 10000,
                sourceInMs: 0,
                sourceOutMs: 10000,
              },
            ]),
            progress,
          },
          { toolCallId: 'trim' }
        );
        await tools.export_video.execute(
          { resolution: '480p', progress },
          { toolCallId: 'export' }
        );
      },
      { videoModelSlug: requested.slug, budgetStartedAt: null }
    );
    expect(mocks.patchClip).toHaveBeenCalledWith(
      'u1',
      'seed-clip',
      expect.objectContaining({
        durationMs: 10000,
        sourceInMs: 0,
        sourceOutMs: 10000,
      })
    );
    expect(mocks.createExport).toHaveBeenCalledWith(
      'u1',
      'ep1',
      expect.objectContaining({ endCard: false })
    );
  });
  it('uses saved production preferences for media and stops without auto relay when the spending gate blocks', async () => {
    const { DirectorProductionSettings } = await import(
      '@/shared/contracts/director-production'
    );
    const settings = DirectorProductionSettings.parse({
      videoModelSlug: requested.slug,
      creditLimit: 3000,
      budgetStartedAt: new Date().toISOString(),
    });
    mocks.submit.mockResolvedValue({
      ok: false,
      error: 'budget_limit',
      message: 'limit reached',
    });
    await run(async (tools, system) => {
      expect(system).toContain('complete, playable episode');
      /* 恢复缺口回归守卫:历史失败不得挡停当前方案。指令必须分开
         「旧引擎的失败尝试」与「当前设置指定的引擎」,并且只在**同一台
         引擎、同一分辨率**被拒时才停 —— 旧文案里那句无条件的
         「content-policy 拒绝就停」正是在生产上把导演卡住的那条。 */
      expect(system).toContain('STALE ATTEMPTS vs THE CURRENT PLAN');
      expect(system).toContain('failedAttempts');
      expect(system).toContain('A failed attempt on a DIFFERENT engine');
      expect(system).not.toContain(
        'On supplier content-policy refusal, report and stop rather than automatically retry.'
      );
      const base = {
        prompt: 'A fictional bookstore',
        shotId: 'shot1',
        durationSec: 10,
        imageUrl: 'https://media.test/frame.png',
        resolution: '720p',
        generateAudio: true,
        progress,
      };
      expect(
        await tools.generate_video.execute(
          { ...base, modelSlug: 'featured-1' },
          { toolCallId: 'wrong' }
        )
      ).toMatchObject({ ok: false, error: 'invalid_input' });
      expect(mocks.submit).not.toHaveBeenCalled();
      expect(
        await tools.generate_video.execute(base, { toolCallId: 'right' })
      ).toMatchObject({ ok: false, error: 'budget_limit' });
      expect(mocks.submit).toHaveBeenCalledWith(
        expect.objectContaining({
          modelSlug: requested.slug,
          input: expect.objectContaining({
            resolution: '720p',
            generateAudio: false,
          }),
        })
      );
    }, settings);
    const final = events.find((event) => event.kind === 'stopped');
    expect(final).toBeTruthy();
    expect(final!.payload.autoContinue).toBeUndefined();
    expect(
      events.some(
        (event) =>
          event.kind === 'status' && event.payload.title?.includes('制作已暂停')
      )
    ).toBe(true);
  });
  it('finds and submits a requested engine beyond the eight-model shortlist without expanding the system prompt', async () => {
    await run(async (tools, system) => {
      expect(system).not.toContain('"slug":"seedance-1.5-pro"');
      const found = await tools.find_models.execute({
        capability: 'videoImageToVideo',
        query: 'Seedance 1.5 Pro',
        offset: 0,
        progress,
      });
      expect(found).toMatchObject({
        ok: true,
        total: 1,
        nextOffset: null,
        items: [
          {
            slug: requested.slug,
            credits: 36,
            unit: 'second',
            durations: [5, 10],
          },
        ],
      });
      expect(mocks.submit).not.toHaveBeenCalled();
      await tools.generate_video.execute(
        {
          prompt: 'A fictional bookstore',
          shotId: 'shot1',
          durationSec: 10,
          imageUrl: 'https://media.test/frame.png',
          modelSlug: found.items[0].slug,
          resolution: '480p',
          generateAudio: false,
          progress,
        },
        { toolCallId: 'call1' }
      );
      expect(mocks.submit).toHaveBeenCalledWith(
        expect.objectContaining({
          modelSlug: 'seedance-1.5-pro',
          durationSec: 10,
          tool: 'animate-video',
          input: expect.objectContaining({
            generateAudio: false,
            aspectRatio: '9:16',
          }),
        })
      );
    });
  });

  it('keeps capability lanes separate and never submits an unavailable or unsupported requested model', async () => {
    await run(async (tools) => {
      const found = await tools.find_models.execute({
        capability: 'videoTextToVideo',
        query: 'Seedance 1.5 Pro',
        offset: 0,
        progress,
      });
      expect(found.total).toBe(0);
      const input = {
        prompt: 'A bookstore',
        shotId: 'shot1',
        durationSec: 10,
        modelSlug: requested.slug,
        progress,
      };
      expect(
        await tools.generate_video.execute(input, { toolCallId: 'missing' })
      ).toMatchObject({ ok: false, error: 'unavailable' });
      expect(
        await tools.generate_video.execute(
          {
            ...input,
            imageUrl: 'https://media.test/frame.png',
            durationSec: 30,
          },
          { toolCallId: 'unsupported' }
        )
      ).toMatchObject({ ok: false, error: 'invalid_input' });
      expect(mocks.submit).not.toHaveBeenCalled();
    });
  });

  it('pages complete results and normalizes punctuation without confusing model versions', () => {
    expect(searchDirectorModels(pool, '', 0)).toMatchObject({
      total: 9,
      nextOffset: 8,
    });
    expect(searchDirectorModels(pool, '', 8).items).toEqual([requested]);
    expect(searchDirectorModels(pool, 'SEEDANCE-1.5_PRO').items).toEqual([
      requested,
    ]);
    expect(searchDirectorModels(pool, 'Seedance 2.5').items).toEqual([]);
  });

  it("surfaces a shot's failed attempts to the director so stale engines do not block the plan", async () => {
    mocks.readState.mockResolvedValue({
      story: {
        id: 'ep1',
        projectId: 'p1',
        title: 'EP1',
        brief: 'Continue the episode',
        aspectRatio: '9:16',
        renderTier: '480p',
      },
      series: null,
      credits: { available: 10000 },
      scenes: [
        {
          id: 'sc1',
          index: 1,
          description: null,
          shots: [
            {
              id: 'shot1',
              label: '1.1',
              title: null,
              activeVersion: null,
              versionCount: 0,
              failedAttempts: [
                {
                  jobId: 'job-old',
                  modelSlug: 'seedance-2.5',
                  modelName: 'Seedance 2.5',
                  errorCode: 'PROVIDER_REFUSED',
                },
              ],
            },
          ],
        },
      ],
      timeline: { totalMs: 0, clips: [] },
      catalog: { image: [], ttsModels: [], lipsync: [], music: null },
    });
    await run(async (tools) => {
      const state = await tools.get_project_state.execute({ progress });
      expect(state.scenes[0].shots[0].failedAttempts).toEqual([
        {
          jobId: 'job-old',
          modelSlug: 'seedance-2.5',
          modelName: 'Seedance 2.5',
          errorCode: 'PROVIDER_REFUSED',
        },
      ]);
    });
  });
});

it('caps each director completion instead of requesting the provider 65k default', async () => {
  await run(async () => {});
  for (const [options] of mocks.stream.mock.calls) {
    /* 16k:整场 set_scene_plan 的入参要装得下(4096 实测被截断)。 */
    expect(options.maxOutputTokens).toBeLessThanOrEqual(16_384);
  }
});

it('wires complete scene planning to strict production validation before submitting paid video', async () => {
  const plan = {
    sceneStartMs: 0,
    targetDurationMs: 3000,
    locationAnchorId: 'room',
    shots: [
      {
        shotId: 'shot1',
        purpose: 'reaction',
        startMs: 0,
        endMs: 3000,
        dialogueClipIds: [],
        referenceVersionIds: ['frame1'],
        characters: [],
        entryAction: 'holds the phone',
        exitAction: 'lowers the phone',
      },
    ],
  };
  const input = {
    prompt: 'A fictional bookstore',
    shotId: 'shot1',
    durationSec: 5,
    imageUrl: 'https://media.test/frame.png',
    progress,
  };
  await run(
    async (tools) => {
      expect(
        await tools.set_scene_plan.execute({ sceneId: 'scene', plan, progress })
      ).toMatchObject({ ok: true, plan: { version: 1 } });
      expect(mocks.savePlan).toHaveBeenCalledWith('u1', 'ep1', 'scene', plan);
      expect(mocks.submit).not.toHaveBeenCalled();

      mocks.validatePlan.mockResolvedValueOnce({
        ok: false,
        message: 'Save the measured scene plan before generating footage.',
        issues: [{ code: 'plan_required' }],
      });
      expect(
        await tools.generate_video.execute(input, {
          toolCallId: 'plan-required',
        })
      ).toMatchObject({ ok: false, error: 'scene_plan' });
      expect(mocks.submit).not.toHaveBeenCalled();
      expect(mocks.validatePlan).toHaveBeenLastCalledWith(
        'u1',
        'ep1',
        'shot1',
        {
          operation: 'video',
          requirePlan: true,
          imageUrl: input.imageUrl,
        }
      );

      mocks.validatePlan.mockResolvedValueOnce({
        ok: true,
        planned: true,
        shot: plan.shots[0],
      });
      await tools.generate_video.execute(input, {
        toolCallId: 'planned-video',
      });
      expect(mocks.submit).toHaveBeenCalledTimes(1);
      expect(mocks.submit).toHaveBeenCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({
            prompt: expect.stringContaining(
              'Scene blocking (preserve throughout this shot):'
            ),
          }),
        })
      );
    },
    { videoModelSlug: requested.slug, budgetStartedAt: null }
  );
});

const dialogueUrl = 'https://media.test/voice.mp3';
async function useLipSyncFixture(
  type: 'video' | 'image' = 'video',
  delayed = true
) {
  const state = await mocks.readState();
  state.catalog.lipsync = [
    {
      slug: 'kling-lipsync-v1',
      name: 'Kling lip sync',
      credits: 4,
      unit: 'second',
    },
    { slug: 'kling-avatar', name: 'Kling avatar', credits: 4, unit: 'second' },
  ];
  const active = {
    id: 'active-derived',
    type: 'video',
    resourceUrl: 'https://media.test/old-line.mp4',
    resourceMetadata: { duration: 3 },
  };
  const board = {
    scenes: [
      {
        id: 'scene',
        shots: [
          { id: 'shot1', activeVersionId: active.id, versions: [active] },
        ],
      },
    ],
  };
  mocks.getBoard.mockResolvedValue(board);
  mocks.source.mockResolvedValue({
    ok: true,
    activeVersionId: active.id,
    source: {
      id: 'original',
      type,
      resourceUrl: `https://media.test/original.${type === 'video' ? 'mp4' : 'png'}`,
      resourceMetadata: { duration: 10 },
    },
    strippedLipSyncJobIds: ['previous-line'],
  });
  const startMs = 2000;
  const lineStart = startMs + (delayed ? 500 : 0);
  mocks.validatePlan.mockResolvedValue({
    ok: true,
    planned: true,
    shot: { startMs, endMs: 6000, dialogueClipIds: ['voice'] },
    plan: {
      audio: [
        {
          clipId: 'voice',
          url: dialogueUrl,
          startMs: lineStart,
          durationMs: 2000,
        },
      ],
    },
  });
  mocks.listClips.mockResolvedValue([
    {
      id: 'picture',
      kind: 'shot',
      shotId: 'shot1',
      timelineStartMs: startMs,
      durationMs: 4000,
      sourceInMs: type === 'video' ? 1000 : 0,
      sourceOutMs: type === 'video' ? 5000 : null,
      speed: 1,
      trackId: 'ep1:video',
    },
    {
      id: 'voice',
      kind: 'resource',
      resourceUrl: dialogueUrl,
      resourceType: 'audio',
      timelineStartMs: lineStart,
      durationMs: 2000,
      sourceInMs: 0,
      sourceOutMs: null,
      speed: 1,
      trackId: 'ep1:vo',
    },
  ]);
  return board;
}

it('aligns planned dialogue to the original trimmed source while retaining the active-version CAS token', async () => {
  await useLipSyncFixture();
  await run(
    async (tools) => {
      await tools.lipsync_shot.execute(
        { shotId: 'shot1', audioUrl: dialogueUrl, audioTrack: 'vo', progress },
        { toolCallId: 'lip' }
      );
      expect(mocks.source).toHaveBeenCalledWith({
        userId: 'u1',
        versionId: 'active-derived',
      });
      expect(mocks.prepareAudio).toHaveBeenCalledWith(
        expect.objectContaining({
          versionId: 'original',
          videoSeconds: 10,
          offsetMs: 1500,
        })
      );
      expect(mocks.prepareVideo).toHaveBeenCalledWith(
        expect.objectContaining({ versionId: 'original' })
      );
      expect(mocks.submit).toHaveBeenCalledWith(
        expect.objectContaining({
          durationSec: 10,
          input: expect.objectContaining({
            videoUrl: 'https://media.test/prepared.mp4',
            audioUrl: 'https://media.test/prepared.mp3',
            toolParams: expect.objectContaining({
              directorPictureSourceVersionId: 'original',
              directorSourceVersionId: 'active-derived',
            }),
          }),
        })
      );
    },
    { videoModelSlug: requested.slug, budgetStartedAt: null }
  );
});

it('rejects a timeline-coordinate offset passed as a source offset before preparation or submission', async () => {
  await useLipSyncFixture();
  await run(async (tools) => {
    expect(
      await tools.lipsync_shot.execute(
        {
          shotId: 'shot1',
          audioUrl: dialogueUrl,
          audioOffsetMs: 500,
          progress,
        },
        { toolCallId: 'bad-offset' }
      )
    ).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(mocks.prepareAudio).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});

it('rejects a delayed image-driven line rather than silently moving its mouth performance to zero', async () => {
  await useLipSyncFixture('image');
  await run(async (tools) => {
    expect(
      await tools.lipsync_shot.execute(
        { shotId: 'shot1', audioUrl: dialogueUrl, progress },
        { toolCallId: 'image-offset' }
      )
    ).toMatchObject({
      ok: false,
      error: 'invalid_input',
      message: expect.stringContaining('Image-driven lip-sync'),
    });
    expect(mocks.prepareAudio).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});

it.each(['video', 'image'] as const)(
  'checks the active version again before submitting a %s source',
  async (type) => {
    const board = await useLipSyncFixture(type, false);
    mocks.getBoard.mockResolvedValueOnce(board).mockResolvedValueOnce({
      scenes: [
        { id: 'scene', shots: [{ id: 'shot1', activeVersionId: 'newer' }] },
      ],
    });
    await run(async (tools) => {
      expect(
        await tools.lipsync_shot.execute(
          { shotId: 'shot1', audioUrl: dialogueUrl, progress },
          { toolCallId: `cas-${type}` }
        )
      ).toMatchObject({ ok: false, error: 'source_changed' });
      expect(mocks.submit).not.toHaveBeenCalled();
    });
  }
);

it.each(['generate_video', 'lipsync_shot'])(
  'returns candidate placement from %s without claiming it replaced the cut',
  async (name) => {
    await useLipSyncFixture();
    const placement = {
      versionId: 'candidate-version',
      active: false,
      placement: 'candidate',
      activationReason: 'playback_review_protected',
    };
    mocks.landShot.mockResolvedValue(placement);
    mocks.submit.mockResolvedValue({
      ok: true,
      jobId: '00000000-0000-0000-0000-000000000001',
      credits: 0,
      modelName: 'Test only',
    });
    await run(async (tools) => {
      const result = await tools[name].execute(
        name === 'lipsync_shot'
          ? {
              shotId: 'shot1',
              audioUrl: dialogueUrl,
              audioTrack: 'vo',
              progress,
            }
          : {
              shotId: 'shot1',
              prompt: 'Fictional bookstore',
              imageUrl: 'https://media.test/frame.png',
              durationSec: 5,
              modelSlug: requested.slug,
              progress,
            },
        { toolCallId: 'candidate' }
      );
      expect(result).toMatchObject({ ok: true, ...placement });
      expect(mocks.landShot).toHaveBeenCalledTimes(1);
    });
  }
);

it('rejects caption playback speed without adding a source window or retiming text', async () => {
  mocks.listClips.mockResolvedValue([
    {
      id: 'caption',
      kind: 'text',
      timelineStartMs: 1000,
      durationMs: 2000,
      trackId: 'ep1:captions',
      speed: 1,
    },
  ]);
  await run(async (tools) => {
    const result = await tools.timeline_commands.execute({
      commands: JSON.stringify([
        { op: 'update_clip', clipId: 'caption', speed: 2 },
      ]),
      progress,
    });
    expect(result.results[0]).toMatchObject({
      ok: false,
      error: 'Captions use startMs/endMs, not playback speed',
    });
    expect(mocks.patchClip).not.toHaveBeenCalled();
  });
});

it('returns actual playback review separately from a completed export receipt', async () => {
  mocks.createExport.mockResolvedValue({ exportId: 'export-test' });
  const playbackReview = {
    status: 'changes_requested',
    scenes: [{ sceneId: 'scene', status: 'changes_requested' }],
  };
  mocks.reviewState.mockResolvedValue(playbackReview);
  await run(async (tools) => {
    const result = await tools.export_video.execute(
      { resolution: '480p', progress },
      { toolCallId: 'export-review' }
    );
    expect(result).toMatchObject({
      ok: true,
      status: 'done',
      playbackReview,
      qualityNotice: expect.stringContaining('Playback approval is separate'),
    });
    expect(mocks.reviewState).toHaveBeenCalledWith('u1', 'ep1');
    expect(mocks.dispatchExport).toHaveBeenCalledWith('export-test');
  });
}, 10000);
