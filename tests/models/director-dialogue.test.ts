import { settleSuccess } from '@/platform/kernel/settle';
import {
  controlProduction,
  getProductionSnapshot,
  pumpProductionRun,
  reconcileProductions,
  type ProductionPorts,
} from '@/platform/production/runtime';
import { and, eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import * as creationForms from '@/config/tools';
import type { DialogueLineInput } from '@/shared/contracts/director-dialogue';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
let applicationDb: KernelTestDb,
  userId: string,
  line: DialogueLineInput,
  ports: ProductionPorts;
const { dispatchExport } = vi.hoisted(() => ({
  dispatchExport: vi.fn(async () => true),
}));
vi.mock('@/shared/lib/platform-client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchDirectorExport: dispatchExport,
}));
vi.mock('@/core/db', () => ({ db: () => applicationDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const { saveCreativeEntityVersion, listCreativeEntityVersions } = await import(
  '@/shared/models/creative-entity-versions'
);
const { saveDirectorShotSpec } = await import(
  '@/shared/models/director-shot-spec'
);
const {
  saveDirectorDialogue,
  getDirectorDialogue,
  compileDialogueGeneration,
  measuredDialogueWindow,
} = await import('@/shared/models/director-dialogue');
const { startDirectorProduction } = await import(
  '@/shared/models/director-production-run'
);
const { executeProductionFree, compileProductionMedia } = await import(
  '@/shared/models/director-production-media'
);
const { reworkDirectorProduction, reworkClosure } = await import(
  '@/shared/models/director-rework'
);
beforeEach(async () => {
  dispatchExport.mockClear();
  ({ db: applicationDb } = await createKernelTestDb());
  userId = await seedUser(applicationDb);
  await applicationDb
    .insert(s.directorProject)
    .values({ id: 'project', userId });
  await applicationDb
    .insert(s.directorStory)
    .values({ id: 'story', userId, projectId: 'project' });
  await applicationDb
    .insert(s.directorScene)
    .values({ id: 'scene', userId, storyId: 'story', sortOrder: 'a0' });
  await applicationDb.insert(s.directorShot).values({
    id: 'shot',
    userId,
    storyId: 'story',
    sceneId: 'scene',
    sortOrder: 'a0',
  });
  await applicationDb.insert(s.creativeEntity).values({
    id: 'actor',
    userId,
    kind: 'character',
    name: 'Maya',
    refs: JSON.stringify(['https://media.test/maya.png']),
  });
  await applicationDb
    .insert(s.directorStoryEntity)
    .values({ id: 'binding', userId, storyId: 'story', entityId: 'actor' });
  const character = await saveCreativeEntityVersion(userId, 'actor', {
    baseRevisionId: null,
    spec: {
      schemaVersion: 1,
      identity: {
        description: 'Fictional adult',
        distinguishingFeatures: 'brown eyes',
      },
      appearances: [
        {
          id: 'coat',
          name: 'Coat',
          description: 'blue coat',
          referenceViews: [
            { id: 'front', angle: 'front', url: 'https://media.test/maya.png' },
          ],
        },
      ],
      voices: [{ locale: 'en', voiceId: 'EXAVITQu4vr4xnSDxMaL' }],
    },
  });
  const spec = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: null,
    spec: {
      schemaVersion: 1,
      cast: [
        {
          entityId: 'actor',
          entityVersionId: character.id,
          appearanceId: 'coat',
          referenceViewIds: ['front'],
        },
      ],
      location: null,
      props: [],
      camera: { framing: 'close-up', angle: 'eye level', movement: 'static' },
      action: 'Maya speaks',
      targetDurationMs: 6000,
      aspectRatio: '16:9',
      continuity: { mode: 'independent' },
    },
  });
  await applicationDb.insert(s.directorShotVersion).values({
    id: 'source',
    userId,
    storyId: 'story',
    shotId: 'shot',
    shotSpecRevisionId: spec.id,
    type: 'video',
    source: 'generated',
    resourceUrl: 'https://media.test/source.mp4',
    resourceMetadata: { duration: 6, width: 1280, height: 720 },
  });
  await applicationDb
    .update(s.directorShot)
    .set({ activeVersionId: 'source' })
    .where(eq(s.directorShot.id, 'shot'));
  await applicationDb.insert(s.credit).values({
    id: testId('grant'),
    userId,
    ownerType: 'user',
    ownerId: userId,
    transactionNo: testId('grant'),
    transactionType: 'grant',
    status: 'active',
    credits: 2000,
    remainingCredits: 2000,
  });
  line = {
    id: 'line-one',
    shotId: 'shot',
    entityId: 'actor',
    entityVersionId: character.id,
    locale: 'en',
    text: 'The envelope is for us.',
    speed: 1,
    offsetMs: 100,
    lipsync: false,
  };
  ports = {
    compileVideo: vi.fn(),
    compileMedia: vi.fn(),
    assetUrl: (key) => `https://media.test/${key}`,
    enqueue: vi.fn(async () => undefined),
    wake: vi.fn(async () => undefined),
    executeFree: async (run, step, parents) =>
      ['schedule', 'dialogue_placement', 'composition'].includes(step.stage)
        ? executeProductionFree(run, step, parents)
        : { status: 'ready' },
  };
});
async function start(
  budgetLimit = 1000,
  owner = { ownerType: 'user' as 'user' | 'organization', ownerId: userId },
  subtitles = true,
  autoReview = false,
  editDurationMs?: number
) {
  const saved = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 0,
    lines: [line],
  });
  return startDirectorProduction(
    userId,
    'story',
    {
      requestKey: testId('request'),
      shotIds: ['shot'],
      imageModelSlug: 'gemini-3.1-flash-lite-image',
      videoModelSlug: 'seedance-1.5-pro',
      resolution: '720p',
      budgetLimit,
      ...(autoReview
        ? { autoReview: { budgetUsd: 10, maxReworksPerStage: 1 } }
        : {}),
      reuseSelected: true,
      maxCandidates: 2,
      media: {
        dialogueRevision: saved.revision,
        lipsyncModelSlug: 'kling-lipsync-v1',
        subtitles,
        ...(editDurationMs
          ? { shotEditDurationsMs: { shot: editDurationMs } }
          : {}),
      },
    },
    owner
  );
}
async function finish(
  jobId: string,
  durationMs = 2100,
  contentType = 'audio/mpeg'
) {
  const [job] = await applicationDb
    .select()
    .from(s.job)
    .where(eq(s.job.id, jobId));
  await applicationDb
    .update(s.job)
    .set({ state: 'RUNNING' })
    .where(eq(s.job.id, jobId));
  await applicationDb.insert(s.mediaAsset).values({
    id: testId('audio'),
    jobId,
    ownerType: job.ownerType,
    ownerId: job.ownerId,
    r2Key: `${jobId}.mp3`,
    contentType,
    durationMs,
  });
  await settleSuccess(applicationDb, {
    jobId,
    reservationId: job.reservationId!,
    ownerId: job.ownerId,
    ownerType: job.ownerType as 'user' | 'organization',
    credits: job.creditsCharged,
  });
}
async function dialogueStep(runId: string) {
  return (
    await applicationDb
      .select()
      .from(s.directorProductionStep)
      .where(
        and(
          eq(s.directorProductionStep.runId, runId),
          eq(s.directorProductionStep.stage, 'dialogue')
        )
      )
  )[0];
}

it('freezes explicit English voice and independently versions audio versus caption input', async () => {
  const first = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 0,
    lines: [line],
  });
  expect(first.lines[0].voice).toMatchObject({
    provider: 'eleven',
    modelSlug: 'eleven-tts-multilingual-v2',
    providerVoiceId: 'EXAVITQu4vr4xnSDxMaL',
  });
  const same = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 1,
    lines: [line],
  });
  expect(same.revision).toBe(1);
  const caption = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 1,
    lines: [{ ...line, captionText: 'This is our envelope.' }],
  });
  expect(caption.lines[0].audioRevisionId).toBe(first.lines[0].audioRevisionId);
  expect(caption.lines[0].revisionId).not.toBe(first.lines[0].revisionId);
  expect(caption.affected![0].stages).not.toContain('dialogue');
  await expect(
    saveDirectorDialogue(userId, 'story', {
      expectedRevision: 1,
      lines: [line],
    })
  ).rejects.toThrow('another window');
  const spoken = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 2,
    lines: [{ ...line, text: 'Open the letter.' }],
  });
  expect(spoken.lines[0].audioRevisionId).not.toBe(
    first.lines[0].audioRevisionId
  );
  expect(
    await applicationDb.select().from(s.directorDialogueRevision)
  ).toHaveLength(3);
});
it('rejects foreign character revisions, missing language voice and frozen model fallback before payment', async () => {
  await expect(
    saveDirectorDialogue(userId, 'story', {
      expectedRevision: 0,
      lines: [{ ...line, entityVersionId: 'foreign' }],
    })
  ).rejects.toThrow('voice version is unavailable');
  await expect(
    saveDirectorDialogue(userId, 'story', {
      expectedRevision: 0,
      lines: [{ ...line, locale: 'fr' }],
    })
  ).rejects.toThrow('Bind a voice');
  const saved = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 0,
    lines: [line],
  });
  await expect(
    compileDialogueGeneration({
      ...saved.lines[0],
      voice: { ...saved.lines[0].voice, modelSlug: 'minimax-speech-2-8-hd' },
    })
  ).rejects.toThrow('incompatible');
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
});
it('saves frozen MiniMax dialogue and compiles the real HD and Turbo TTS forms', async () => {
  const { versions } = await listCreativeEntityVersions(userId, 'actor');
  const character = await saveCreativeEntityVersion(userId, 'actor', {
    baseRevisionId: versions[0].id,
    spec: {
      ...versions[0].spec,
      voices: [{ locale: 'zh-CN', voiceId: 'Chinese (Mandarin)_News_Anchor' }],
    },
  });
  const saved = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 0,
    lines: [
      {
        ...line,
        entityVersionId: character.id,
        locale: 'zh-CN',
        text: '我爸是被冤枉的。',
      },
    ],
  });
  expect(saved.lines[0].voice).toMatchObject({
    provider: 'minimax',
    modelSlug: 'minimax-speech-2-8-hd',
    providerVoiceId: 'Chinese (Mandarin)_News_Anchor',
    entityVersionId: character.id,
  });
  for (const [modelSlug, capability] of [
    ['minimax-speech-2-8-hd', 'audio.tts_minimax_hd'],
    ['minimax-speech-2-8-turbo', 'audio.tts_minimax_turbo'],
  ]) {
    const frozen = await compileDialogueGeneration({
      ...saved.lines[0],
      voice: { ...saved.lines[0].voice, modelSlug },
    });
    expect(frozen).toMatchObject({
      tool: 'create-voice-over',
      canonicalModelId: modelSlug,
      capability,
      input: {
        prompt: '我爸是被冤枉的。',
        toolParams: { voice: 'Chinese (Mandarin)_News_Anchor' },
      },
    });
  }
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
});
it.each([
  { label: 'a non-TTS capability', override: { capability: 'audio.music' } },
  { label: 'a different model', override: { canonicalModelId: 'eleven-v3' } },
])('rejects a frozen voice form resolving to $label', async ({ override }) => {
  const saved = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 0,
    lines: [line],
  });
  const form = await creationForms.resolveCreationForm(
    'create-voice-over:eleven-tts-multilingual-v2'
  );
  expect(form).not.toBeNull();
  vi.spyOn(creationForms, 'resolveCreationForm').mockResolvedValueOnce({
    ...form!,
    resolve: (input) => ({ ...form!.resolve(input), ...override }),
  });
  await expect(compileDialogueGeneration(saved.lines[0])).rejects.toThrow(
    'expected TTS route'
  );
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
});
it('uses one real kernel reservation, typed audio output and idempotent measured VO/caption placement', async () => {
  const run = await start();
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  const step = await dialogueStep(run.id);
  expect(step.jobId).toBeTruthy();
  const [job] = await applicationDb.select().from(s.job);
  expect(JSON.parse(job.input).toolParams).toMatchObject({
    voice: 'EXAVITQu4vr4xnSDxMaL',
    directorDialogueLineId: 'line-one',
  });
  expect(JSON.parse(job.input).toolParams.directorShotId).toBeUndefined();
  await finish(job.id);
  await pumpProductionRun(applicationDb, run.id, 1, ports);
  await pumpProductionRun(applicationDb, run.id, 1, ports);
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  const audio = snapshot.steps.find((item) => item.stage === 'dialogue')!;
  expect(audio.output).toMatchObject({ type: 'audio', durationMs: 2100 });
  expect(audio.resultVersionId).toBeNull();
  expect(snapshot.run.committedCredits).toBe(89);
  const clips = await applicationDb.select().from(s.directorClip);
  expect(clips).toHaveLength(2);
  expect(
    clips.every(
      (clip) => clip.timelineStartMs === 100 && clip.durationMs === 2100
    )
  ).toBe(true);
  expect(await applicationDb.select().from(s.creditReservation)).toHaveLength(
    1
  );
  expect(await applicationDb.select().from(s.directorShotVersion)).toHaveLength(
    1
  );
});
it('overlong recorded dialogue pauses without truncation or a second paid job', async () => {
  const run = await start();
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  const step = await dialogueStep(run.id);
  await finish(step.jobId!, 6500);
  await pumpProductionRun(applicationDb, run.id, 1, ports);
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  expect(snapshot.run.status).toBe('paused');
  expect(snapshot.run.error).toContain('Shorten the line');
  expect(await applicationDb.select().from(s.directorClip)).toHaveLength(0);
  expect(await applicationDb.select().from(s.job)).toHaveLength(1);
  expect(
    snapshot.steps.find((item) => item.stage === 'dialogue')?.output
  ).toMatchObject({ durationMs: 6500 });
  expect(() => measuredDialogueWindow(0, null)).toThrow('not been measured');
});
it('cancelled organization audio lands only in history and never creates clips or visual versions', async () => {
  const ownerId = testId('org');
  await applicationDb.insert(s.credit).values({
    id: testId('grant'),
    userId,
    ownerType: 'organization',
    ownerId,
    transactionNo: testId('grant'),
    transactionType: 'grant',
    status: 'active',
    credits: 500,
    remainingCredits: 500,
  });
  const run = await start(1000, { ownerType: 'organization', ownerId });
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  const step = await dialogueStep(run.id);
  await controlProduction(applicationDb, userId, run.id, 'cancel');
  await finish(step.jobId!);
  await reconcileProductions(applicationDb, ports);
  await reconcileProductions(applicationDb, ports);
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  expect(snapshot.run.status).toBe('cancelled');
  expect(snapshot.run.committedCredits).toBe(89);
  expect(
    snapshot.steps.find((item) => item.stage === 'dialogue')?.output?.type
  ).toBe('audio');
  expect(await applicationDb.select().from(s.directorClip)).toHaveLength(0);
  expect(await applicationDb.select().from(s.directorShotVersion)).toHaveLength(
    1
  );
  expect(
    (await applicationDb.select().from(s.creditReservation))[0]
  ).toMatchObject({ ownerId, state: 'CAPTURED', credits: 89 });
});
it('caption-only rework reuses the paid recording and preserves prior clip history', async () => {
  const run = await start();
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  await finish((await dialogueStep(run.id)).jobId!);
  await pumpProductionRun(applicationDb, run.id, 1, ports);
  const saved = await getDirectorDialogue(userId, 'story');
  await saveDirectorDialogue(userId, 'story', {
    expectedRevision: saved.revision,
    lines: [{ ...line, captionText: 'We found our envelope.' }],
  });
  const before = (await getProductionSnapshot(applicationDb, userId, 'story'))!;
  const placement = before.steps.find(
    (step) => step.stage === 'dialogue_placement'
  )!;
  const request = {
    runId: run.id,
    stepId: placement.id,
    requestKey: 'caption-rework-request',
    scope: 'captions' as const,
    reason: 'Correct the subtitle wording',
    budgetLimit: 1000,
  };
  const revised = await reworkDirectorProduction(userId, 'story', request);
  await reworkDirectorProduction(userId, 'story', request);
  await pumpProductionRun(applicationDb, run.id, revised.generation, ports);
  expect(await applicationDb.select().from(s.job)).toHaveLength(1);
  expect(await applicationDb.select().from(s.creditReservation)).toHaveLength(
    1
  );
  const clips = await applicationDb.select().from(s.directorClip);
  expect(clips.filter((clip) => clip.deletedAt)).toHaveLength(2);
  expect(
    clips.find((clip) => !clip.deletedAt && clip.kind === 'text')?.text
  ).toBe('We found our envelope.');
});
it('dialogue caption edit propagates into the active timeline caption clip for free', async () => {
  const run = await start();
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  await finish((await dialogueStep(run.id)).jobId!);
  await pumpProductionRun(applicationDb, run.id, 1, ports);
  expect(
    (await applicationDb.select().from(s.directorClip)).find(
      (clip) => clip.kind === 'text'
    )?.text
  ).toBe('The envelope is for us.');
  const saved = await getDirectorDialogue(userId, 'story');
  await saveDirectorDialogue(userId, 'story', {
    expectedRevision: saved.revision,
    lines: [{ ...line, captionText: 'We found our envelope tonight.' }],
  });
  const clips = await applicationDb.select().from(s.directorClip);
  expect(
    clips.find((clip) => !clip.deletedAt && clip.kind === 'text')?.text
  ).toBe('We found our envelope tonight.');
  expect(await applicationDb.select().from(s.job)).toHaveLength(1);
  expect(
    clips.find(
      (clip) => !clip.deletedAt && clip.trackId && clip.kind !== 'text'
    )
  ).toBeTruthy();
});
it('dialogue caption edit never overwrites a manually diverged caption clip', async () => {
  const run = await start();
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  await finish((await dialogueStep(run.id)).jobId!);
  await pumpProductionRun(applicationDb, run.id, 1, ports);
  const caption = (await applicationDb.select().from(s.directorClip)).find(
    (clip) => clip.kind === 'text'
  )!;
  await applicationDb
    .update(s.directorClip)
    .set({ text: 'Manually corrected subtitle.' })
    .where(eq(s.directorClip.id, caption.id));
  const saved = await getDirectorDialogue(userId, 'story');
  await saveDirectorDialogue(userId, 'story', {
    expectedRevision: saved.revision,
    lines: [{ ...line, captionText: 'We found our envelope tonight.' }],
  });
  expect(
    (await applicationDb.select().from(s.directorClip)).find(
      (clip) => clip.id === caption.id
    )?.text
  ).toBe('Manually corrected subtitle.');
});
it('does not turn an unknown paid result into a fresh paid candidate', async () => {
  const run = await start();
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  const step = await dialogueStep(run.id);
  await expect(
    reworkDirectorProduction(userId, 'story', {
      runId: run.id,
      stepId: step.id,
      requestKey: 'inflight-rework-request',
      scope: 'dialogue',
      reason: 'Retry',
      budgetLimit: 1000,
    })
  ).rejects.toThrow('still in flight');
  expect(await applicationDb.select().from(s.job)).toHaveLength(1);
});
it('caption dependency closure excludes lip sync but includes composition and export', () => {
  const steps = [
    { id: 'caption', stage: 'dialogue_placement' },
    { id: 'lip', stage: 'lipsync' },
    { id: 'edit', stage: 'composition' },
    { id: 'export', stage: 'preview' },
  ];
  const edges = [
    { upstreamId: 'caption', downstreamId: 'lip' },
    { upstreamId: 'caption', downstreamId: 'edit' },
    { upstreamId: 'lip', downstreamId: 'edit' },
    { upstreamId: 'edit', downstreamId: 'export' },
  ];
  expect([...reworkClosure(steps, edges, 'caption', true)]).toEqual([
    'caption',
    'edit',
    'export',
  ]);
  expect(reworkClosure(steps, edges, 'caption', false).has('lip')).toBe(true);
});

it('admits real lip-sync using measured source seconds and leaves the candidate unselected until review', async () => {
  line = { ...line, offsetMs: 0, lipsync: true };
  await applicationDb
    .update(s.directorShotVersion)
    .set({ source: 'uploaded' })
    .where(eq(s.directorShotVersion.id, 'source'));
  ports.compileMedia = compileProductionMedia;
  const run = await start();
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  await finish((await dialogueStep(run.id)).jobId!, 6000);
  await pumpProductionRun(applicationDb, run.id, 1, ports);
  await pumpProductionRun(applicationDb, run.id, 2, ports);
  const [lip] = await applicationDb
    .select()
    .from(s.directorProductionStep)
    .where(
      and(
        eq(s.directorProductionStep.runId, run.id),
        eq(s.directorProductionStep.stage, 'lipsync')
      )
    );
  expect(
    lip.jobId,
    JSON.stringify(await getProductionSnapshot(applicationDb, userId, 'story'))
  ).toBeTruthy();
  const [job] = await applicationDb
    .select()
    .from(s.job)
    .where(eq(s.job.id, lip.jobId!));
  expect(job.creditsCharged).toBe(216);
  expect(JSON.parse(job.input)).toMatchObject({
    duration: 6,
    videoUrl: 'https://media.test/source.mp4',
  });
  await finish(job.id, 6000, 'video/mp4');
  await pumpProductionRun(applicationDb, run.id, 3, ports);
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  const review = snapshot.steps.find(
    (step) => step.stage === 'lipsync_review'
  )!;
  expect(review.status).toBe('waiting_review');
  const [before] = await applicationDb
    .select()
    .from(s.directorShot)
    .where(eq(s.directorShot.id, 'shot'));
  expect(before.activeVersionId).toBe('source');
  await controlProduction(applicationDb, userId, run.id, 'select', review.id);
  const [after] = await applicationDb
    .select()
    .from(s.directorShot)
    .where(eq(s.directorShot.id, 'shot'));
  expect(after.activeVersionId).toBe(review.resultVersionId);
  expect(snapshot.run.committedCredits).toBe(305);
  const [selectedLip] = await applicationDb
    .select()
    .from(s.directorShotVersion)
    .where(eq(s.directorShotVersion.id, review.resultVersionId!));
  const frozen = await getDirectorDialogue(userId, 'story');
  expect(selectedLip.resourceMetadata).toMatchObject({
    directorDialogueLineId: line.id,
    directorDialogueAudioRevisionId: frozen.lines[0].audioRevisionId,
  });
  await saveDirectorDialogue(userId, 'story', {
    expectedRevision: frozen.revision,
    lines: [
      {
        ...line,
        text: 'This new recording must not reuse old lip-sync audio.',
      },
    ],
  });
  await expect(
    reworkDirectorProduction(userId, 'story', {
      runId: run.id,
      stepId: review.id,
      requestKey: 'stale-lip-audio-request',
      scope: 'lipsync',
      reason: 'Fix mouths',
      budgetLimit: 1000,
    })
  ).rejects.toThrow('recording or timing changed');
  expect(await applicationDb.select().from(s.job)).toHaveLength(2);
});

it('rolls back an over-budget dialogue accept without creating a reservation or attempt', async () => {
  const run = await start(1);
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  expect(snapshot.run).toMatchObject({ status: 'paused', committedCredits: 0 });
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
  expect(await applicationDb.select().from(s.creditReservation)).toHaveLength(
    0
  );
  expect(await applicationDb.select().from(s.jobAttempt)).toHaveLength(0);
});

it('an expired worker cannot write measured dialogue onto the timeline', async () => {
  const run = await start();
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  const step = await dialogueStep(run.id);
  await finish(step.jobId!);
  // The new lease holder receives the audio; the stale snapshot cannot edit.
  const [placement] = await applicationDb
    .select()
    .from(s.directorProductionStep)
    .where(
      and(
        eq(s.directorProductionStep.runId, run.id),
        eq(s.directorProductionStep.stage, 'dialogue_placement')
      )
    );
  await applicationDb
    .update(s.directorProductionStep)
    .set({ status: 'ready' })
    .where(eq(s.directorProductionStep.id, placement.id));
  const stale = { ...run, generation: 0, leaseUntil: new Date(Date.now() - 1) };
  const result = await executeProductionFree(
    stale,
    { ...placement, status: 'ready' },
    [
      {
        ...step,
        output: {
          type: 'audio',
          assetId: 'asset',
          jobId: step.jobId!,
          url: 'https://media.test/line.mp3',
          durationMs: 2100,
        },
      },
    ]
  );
  expect(result.status).toBe('ready');
  expect(await applicationDb.select().from(s.directorClip)).toHaveLength(0);
});

it('changes an explicit voice version without regenerating or revising visual ShotSpec', async () => {
  const first = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 0,
    lines: [line],
  });
  const [oldVersion] = await applicationDb
    .select()
    .from(s.creativeEntityVersion)
    .where(eq(s.creativeEntityVersion.id, line.entityVersionId));
  const [before] = await applicationDb
    .select()
    .from(s.directorShot)
    .where(eq(s.directorShot.id, 'shot'));
  const next = await saveCreativeEntityVersion(userId, 'actor', {
    baseRevisionId: oldVersion.id,
    spec: {
      ...(oldVersion.spec as any),
      voices: [{ locale: 'en', voiceId: 'pNInz6obpgDQGcFmaJgB' }],
    },
  });
  const changed = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: first.revision,
    lines: [{ ...line, entityVersionId: next.id }],
  });
  expect(changed.lines[0].audioRevisionId).not.toBe(
    first.lines[0].audioRevisionId
  );
  expect(changed.lines[0].voice.providerVoiceId).toBe('pNInz6obpgDQGcFmaJgB');
  expect(changed.affected![0].stages).not.toContain('frame');
  expect(changed.affected![0].stages).not.toContain('video');
  const [after] = await applicationDb
    .select()
    .from(s.directorShot)
    .where(eq(s.directorShot.id, 'shot'));
  expect(after.currentSpecRevisionId).toBe(before.currentSpecRevisionId);
  expect(after.activeVersionId).toBe('source');
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
});

it('keeps two dialogue lines in one shot as distinct subjects and paid identities', async () => {
  const saved = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 0,
    lines: [
      line,
      { ...line, id: 'line-two', text: 'Then let us open it.', offsetMs: 3000 },
    ],
  });
  const run = await startDirectorProduction(
    userId,
    'story',
    {
      requestKey: 'two-line-request',
      shotIds: ['shot'],
      imageModelSlug: 'gemini-3.1-flash-lite-image',
      videoModelSlug: 'seedance-1.5-pro',
      resolution: '720p',
      budgetLimit: 1000,
      reuseSelected: true,
      media: {
        dialogueRevision: saved.revision,
        lipsyncModelSlug: 'kling-lipsync-v1',
        subtitles: true,
      },
    },
    { ownerType: 'user', ownerId: userId }
  );
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  const jobs = await applicationDb.select().from(s.job);
  expect(jobs).toHaveLength(2);
  expect(
    new Set(
      jobs.map((job) => JSON.parse(job.input).toolParams.directorDialogueLineId)
    )
  ).toEqual(new Set(['line-one', 'line-two']));
  expect(new Set(jobs.map((job) => job.idempotencyKey)).size).toBe(2);
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  expect(snapshot.run.committedCredits).toBe(178);
  expect(
    snapshot.steps
      .filter((step) => step.stage === 'dialogue')
      .map((step) => step.subject.id)
      .sort()
  ).toEqual(['line-one', 'line-two']);
});

it('adopts an owned native crop once with zero media jobs and mandatory new frame review', async () => {
  const run = await start(1000, undefined, true, true);
  const rows = await applicationDb.select().from(s.directorProductionStep);
  const frame = rows.find((step) => step.stage === 'frame')!;
  await applicationDb.insert(s.directorShotVersion).values({
    id: 'crop-source',
    userId,
    storyId: 'story',
    shotId: 'shot',
    shotSpecRevisionId: frame.shotSpecRevisionId,
    type: 'image',
    source: 'generated',
    resourceUrl: 'https://media.test/original.png',
    resourceMetadata: { width: 1024, height: 1792 },
  });
  await applicationDb
    .update(s.directorProductionStep)
    .set({ status: 'succeeded', resultVersionId: 'crop-source' })
    .where(eq(s.directorProductionStep.id, frame.id));
  await applicationDb.insert(s.mediaAsset).values({
    id: 'crop-upload',
    ownerType: 'user',
    ownerId: userId,
    r2Key: `uploads/library/${userId}/crop.png`,
    contentType: 'image/png',
    bytes: 500,
    width: 768,
    height: 1344,
    state: 'STORED',
  });
  await applicationDb
    .insert(s.mediaAssetMeta)
    .values({ assetId: 'crop-upload', source: 'upload' });
  const request = {
    runId: run.id,
    stepId: frame.id,
    requestKey: 'owned-native-crop',
    scope: 'frame' as const,
    reason: 'Tighter crop; preserve original face.',
    budgetLimit: 1000,
    frameCrop: {
      sourceVersionId: 'crop-source',
      assetId: 'crop-upload',
      x: 0.1,
      y: 0.02,
      scale: 0.75,
    },
  };
  await expect(
    reworkDirectorProduction(userId, 'story', {
      ...request,
      imageModelSlug: 'gemini-3-pro-image',
    })
  ).rejects.toThrow('either an image model');
  await applicationDb
    .update(s.mediaAsset)
    .set({ ownerId: 'someone-else' })
    .where(eq(s.mediaAsset.id, 'crop-upload'));
  await expect(
    reworkDirectorProduction(userId, 'story', request)
  ).rejects.toThrow('must belong');
  await applicationDb
    .update(s.mediaAsset)
    .set({ ownerId: userId, width: 700 })
    .where(eq(s.mediaAsset.id, 'crop-upload'));
  await expect(
    reworkDirectorProduction(userId, 'story', request)
  ).rejects.toThrow('crop dimensions');
  await applicationDb
    .update(s.mediaAsset)
    .set({ width: 768 })
    .where(eq(s.mediaAsset.id, 'crop-upload'));
  const revised = await reworkDirectorProduction(userId, 'story', request);
  await reworkDirectorProduction(userId, 'story', request);
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
  expect(revised.committedCredits).toBe(run.committedCredits);
  const current = await applicationDb.select().from(s.directorProductionStep);
  const next = current.find(
    (step) => step.stage === 'frame' && step.status !== 'superseded'
  )!;
  expect(next).toMatchObject({
    status: 'succeeded',
    jobId: null,
    shotSpecRevisionId: frame.shotSpecRevisionId,
  });
  expect(next.resultVersionId).not.toBe('crop-source');
  const [version] = await applicationDb
    .select()
    .from(s.directorShotVersion)
    .where(eq(s.directorShotVersion.id, next.resultVersionId!));
  expect(version.resourceMetadata).toMatchObject({
    width: 768,
    height: 1344,
    directorSourceVersionId: 'crop-source',
    directorFrameCrop: request.frameCrop,
  });
  expect(version.resourceUrl).toBe(
    `https://media.test/uploads/library/${userId}/crop.png`
  );
  expect(
    current.find(
      (step) => step.stage === 'frame_review' && step.status !== 'superseded'
    )?.status
  ).toBe('pending');
  expect(
    current.find(
      (step) => step.stage === 'video' && step.status !== 'superseded'
    )?.status
  ).toBe('pending');
  expect(
    (await applicationDb.select().from(s.directorShotVersion)).filter(
      (v) => (v.resourceMetadata as any)?.directorFrameCrop
    )
  ).toHaveLength(1);
  expect(
    (
      await applicationDb
        .select()
        .from(s.directorShotVersion)
        .where(eq(s.directorShotVersion.id, 'crop-source'))
    )[0].resourceUrl
  ).toBe('https://media.test/original.png');
});

it('retries an invalid frame report without regenerating its media or losing the old reserve', async () => {
  const run = await start(1000, undefined, true, true);
  const rows = await applicationDb.select().from(s.directorProductionStep);
  const frame = rows.find((step) => step.stage === 'frame')!;
  const reviewStep = rows.find((step) => step.stage === 'frame_review')!;
  const error = JSON.stringify([
    {
      code: 'invalid_type',
      path: ['checks'],
      message: 'Expected populated checks',
    },
  ]);
  const call = {
    stepId: reviewStep.id,
    phase: 'primary',
    model: 'review-model',
    sourceHash: 'same-media',
    status: 'unknown',
    error,
    startedAt: 1,
    reservedUsd: 0.15,
  };
  await applicationDb
    .update(s.directorProductionStep)
    .set({ status: 'succeeded', resultVersionId: 'source' })
    .where(eq(s.directorProductionStep.id, frame.id));
  await applicationDb
    .update(s.directorProductionStep)
    .set({ status: 'failed', error })
    .where(eq(s.directorProductionStep.id, reviewStep.id));
  await applicationDb
    .update(s.directorProductionRun)
    .set({
      settings: {
        ...(run.settings as any),
        reviewCalls: { [`${reviewStep.id}:primary`]: call },
      },
    })
    .where(eq(s.directorProductionRun.id, run.id));
  const request = {
    runId: run.id,
    stepId: reviewStep.id,
    requestKey: 'invalid-report-retry',
    scope: 'frame_review' as const,
    reason: 'Saved response contains a schema rather than a report.',
    budgetLimit: 1000,
  };
  await expect(
    reworkDirectorProduction(userId, 'story', request)
  ).rejects.toThrow('already executed downstream work');
  // The real invalid-frame case has not generated any downstream video yet.
  for (const step of rows.filter((step) =>
    ['video', 'video_review'].includes(step.stage)
  ))
    await applicationDb
      .update(s.directorProductionStep)
      .set({ status: 'pending', resultVersionId: null })
      .where(eq(s.directorProductionStep.id, step.id));
  const revised = await reworkDirectorProduction(userId, 'story', request);
  await reworkDirectorProduction(userId, 'story', request);
  const next = await applicationDb.select().from(s.directorProductionStep);
  const replacement = next.find(
    (step) => step.stage === 'frame_review' && step.status !== 'superseded'
  )!;
  expect(replacement.id).not.toBe(reviewStep.id);
  expect(replacement.status).toBe('ready');
  expect(replacement.resultVersionId).toBe('source');
  expect(replacement.shotSpecRevisionId).toBe(reviewStep.shotSpecRevisionId);
  expect(replacement.input).toMatchObject({ frameReviewRetryCount: 1 });
  expect(next.filter((step) => step.stage === 'frame')).toHaveLength(1);
  expect(next.find((step) => step.id === frame.id)).toMatchObject({
    status: 'succeeded',
    resultVersionId: 'source',
  });
  expect(
    (revised.settings as any).reviewCalls[`${reviewStep.id}:primary`]
  ).toEqual(call);
  expect(revised.committedCredits).toBe(run.committedCredits);
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
  const deps = await applicationDb
    .select()
    .from(s.directorProductionDependency)
    .where(eq(s.directorProductionDependency.downstreamId, replacement.id));
  expect(deps.some((edge) => edge.upstreamId === frame.id)).toBe(true);
  // Persisted retries created before the source-copy fix retain their exact
  // dependency in the UI, even when the review row has no result pointer.
  await applicationDb
    .update(s.directorProductionStep)
    .set({ resultVersionId: null, output: null })
    .where(eq(s.directorProductionStep.id, replacement.id));
  const snapshot = await getProductionSnapshot(applicationDb, userId, 'story');
  expect(
    snapshot?.steps.find((step) => step.id === replacement.id)
  ).toMatchObject({ resultVersionId: 'source' });
  // An uncertain network outcome cannot be reissued as a review-only retry.
  await applicationDb
    .update(s.directorProductionStep)
    .set({ status: 'failed', error: 'network timeout' })
    .where(eq(s.directorProductionStep.id, replacement.id));
  await applicationDb
    .update(s.directorProductionRun)
    .set({
      settings: {
        ...(revised.settings as any),
        reviewCalls: {
          ...(revised.settings as any).reviewCalls,
          [`${replacement.id}:primary`]: {
            ...call,
            stepId: replacement.id,
            error: 'network timeout',
          },
        },
      },
    })
    .where(eq(s.directorProductionRun.id, run.id));
  await expect(
    reworkDirectorProduction(userId, 'story', {
      ...request,
      stepId: replacement.id,
      requestKey: 'network-no-retry',
    })
  ).rejects.toThrow('Only an invalid completed');
  await applicationDb
    .update(s.directorProductionRun)
    .set({
      settings: {
        ...(revised.settings as any),
        reviewCalls: {
          [`${replacement.id}:primary`]: { ...call, stepId: replacement.id },
          [`${replacement.id}:secondary`]: {
            ...call,
            stepId: replacement.id,
            status: 'complete',
            receipt: { report: { checks: { identity: { result: 'fail' } } } },
          },
        },
      },
    })
    .where(eq(s.directorProductionRun.id, run.id));
  await expect(
    reworkDirectorProduction(userId, 'story', {
      ...request,
      stepId: replacement.id,
      requestKey: 'failed-media-no-retry',
    })
  ).rejects.toThrow('correct reported media defects');
  // Neither a malformed report nor explicit action can remove the retry cap.
  await applicationDb
    .update(s.directorProductionStep)
    .set({
      input: { ...(replacement.input as any), frameReviewRetryCount: 2 },
      error,
    })
    .where(eq(s.directorProductionStep.id, replacement.id));
  await applicationDb
    .update(s.directorProductionRun)
    .set({
      settings: {
        ...(revised.settings as any),
        reviewCalls: {
          ...(revised.settings as any).reviewCalls,
          [`${replacement.id}:primary`]: { ...call, stepId: replacement.id },
        },
      },
    })
    .where(eq(s.directorProductionRun.id, run.id));
  await expect(
    reworkDirectorProduction(userId, 'story', {
      ...request,
      stepId: replacement.id,
      requestKey: 'capped-no-retry',
      allowAdditionalCandidate: true,
    })
  ).rejects.toThrow('two explicit review-retry limit');
});

it('freezes a scoped image-model choice without changing episode defaults or duplicating paid jobs', async () => {
  const run = await start();
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  const frame = snapshot.steps.find((step) => step.stage === 'frame')!;
  const request = {
    runId: run.id,
    stepId: frame.id,
    requestKey: 'frame-model-rework',
    scope: 'frame' as const,
    reason: 'Use another reference-capable model for this close-up.',
    budgetLimit: 1000,
    imageModelSlug: 'gemini-3-pro-image',
  };
  await expect(
    reworkDirectorProduction(userId, 'story', { ...request, scope: 'dialogue' })
  ).rejects.toThrow('only for starting-frame');
  await expect(
    reworkDirectorProduction(userId, 'story', {
      ...request,
      imageModelSlug: 'unavailable-model',
    })
  ).rejects.toThrow('unavailable');
  const revised = await reworkDirectorProduction(userId, 'story', request);
  await reworkDirectorProduction(userId, 'story', request);
  await expect(
    reworkDirectorProduction(userId, 'story', {
      ...request,
      imageModelSlug: 'seedream-4.0',
    })
  ).rejects.toThrow('another request');
  expect((revised.settings as any).imageModelSlug).toBe(
    'gemini-3.1-flash-lite-image'
  );
  const current = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  const replacement = current.steps.find(
    (step) => step.stage === 'frame' && step.status !== 'superseded'
  )!;
  const [savedFrame] = await applicationDb
    .select()
    .from(s.directorProductionStep)
    .where(eq(s.directorProductionStep.id, replacement.id));
  expect(savedFrame.input).toMatchObject({
    canonicalModelId: 'gemini-3-pro-image',
    capability: 'image.i2i',
  });
  expect((savedFrame.input as any).input.imageUrls).toEqual([
    'https://media.test/maya.png',
  ]);
  expect(
    current.steps.find(
      (step) => step.stage === 'frame_review' && step.status !== 'superseded'
    )?.status
  ).toBe('pending');
  await pumpCurrent(run.id);
  const jobs = await applicationDb
    .select()
    .from(s.job)
    .where(eq(s.job.canonicalModelId, 'gemini-3-pro-image'));
  expect(jobs).toHaveLength(1);
  expect(jobs[0].creditsCharged).toBeGreaterThan(0);
  expect(
    await applicationDb
      .select()
      .from(s.creditReservation)
      .where(eq(s.creditReservation.id, jobs[0].reservationId!))
  ).toHaveLength(1);
});

it('rejects a changed lip-sync topology rather than reusing the old dependency graph', async () => {
  const run = await start();
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  await finish((await dialogueStep(run.id)).jobId!);
  await pumpProductionRun(applicationDb, run.id, 1, ports);
  const saved = await getDirectorDialogue(userId, 'story');
  await saveDirectorDialogue(userId, 'story', {
    expectedRevision: saved.revision,
    lines: [{ ...line, lipsync: true }],
  });
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  await expect(
    reworkDirectorProduction(userId, 'story', {
      runId: run.id,
      stepId: snapshot.steps.find(
        (step) => step.stage === 'dialogue_placement'
      )!.id,
      requestKey: 'topology-rework-request',
      scope: 'captions',
      reason: 'Add lip sync',
      budgetLimit: 1000,
    })
  ).rejects.toThrow('revised production');
  expect(await applicationDb.select().from(s.job)).toHaveLength(1);
});

async function pumpCurrent(runId: string) {
  const [current] = await applicationDb
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, runId));
  await pumpProductionRun(applicationDb, runId, current.generation, ports);
}
async function createScenePlan() {
  await applicationDb.insert(s.creativeEntity).values({
    id: 'location',
    userId,
    kind: 'world',
    name: 'Study',
    refs: JSON.stringify(['https://media.test/study.png']),
  });
  await applicationDb.insert(s.directorStoryEntity).values({
    id: 'location-binding',
    userId,
    storyId: 'story',
    entityId: 'location',
  });
  const location = await saveCreativeEntityVersion(userId, 'location', {
    baseRevisionId: null,
    spec: {
      schemaVersion: 1,
      identity: {
        description: 'A quiet study',
        distinguishingFeatures: 'green walls',
      },
      appearances: [
        {
          id: 'room',
          name: 'Room',
          description: 'A writing desk',
          referenceViews: [
            { id: 'wide', angle: 'front', url: 'https://media.test/study.png' },
          ],
        },
      ],
      voices: [],
    },
  });
  const [old] = await applicationDb.select().from(s.directorShotSpecRevision);
  const revision = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: old.id,
    spec: {
      ...(old.spec as any),
      location: {
        entityId: 'location',
        entityVersionId: location.id,
        appearanceId: 'room',
        referenceViewIds: ['wide'],
      },
    },
  });
  await applicationDb
    .update(s.directorShotVersion)
    .set({ shotSpecRevisionId: revision.id })
    .where(eq(s.directorShotVersion.id, 'source'));
  await applicationDb.insert(s.directorShotVersion).values({
    id: 'scene-frame',
    userId,
    storyId: 'story',
    shotId: 'shot',
    shotSpecRevisionId: revision.id,
    type: 'image',
    source: 'uploaded',
    resourceUrl: 'https://media.test/scene-frame.png',
  });
  const { saveDirectorScenePlan } = await import(
    '@/shared/models/director-scene-plan'
  );
  const saved = await saveDirectorScenePlan(userId, 'story', 'scene', {
    sceneStartMs: 0,
    targetDurationMs: 6000,
    locationAnchorId: 'location',
    shots: [
      {
        shotId: 'shot',
        shotSpecRevisionId: revision.id,
        purpose: 'voiceover',
        startMs: 0,
        endMs: 6000,
        dialogueClipIds: [],
        referenceVersionIds: ['scene-frame'],
        characters: [
          {
            anchorId: 'actor',
            appearance: 'blue coat',
            pose: 'standing',
            position: 'by the desk',
            eyeline: 'toward letter',
          },
        ],
        entryAction: 'Maya waits',
        exitAction: 'Maya reads',
      },
    ],
  });
  expect(saved).toMatchObject({ ok: true });
}
it('places two measured lines in an existing ScenePlan and reworks only the first line', async () => {
  await createScenePlan();
  const lineTwo = {
    ...line,
    id: 'line-two',
    text: 'Then let us open it.',
    offsetMs: 3000,
  };
  const saved = await saveDirectorDialogue(userId, 'story', {
    expectedRevision: 0,
    lines: [line, lineTwo],
  });
  const run = await startDirectorProduction(
    userId,
    'story',
    {
      requestKey: 'existing-scene-two-lines',
      shotIds: ['shot'],
      imageModelSlug: 'gemini-3.1-flash-lite-image',
      videoModelSlug: 'seedance-1.5-pro',
      resolution: '720p',
      budgetLimit: 1000,
      reuseSelected: true,
      media: {
        dialogueRevision: saved.revision,
        lipsyncModelSlug: 'kling-lipsync-v1',
        subtitles: true,
      },
    },
    { ownerType: 'user', ownerId: userId }
  );
  await pumpCurrent(run.id);
  for (const job of await applicationDb.select().from(s.job))
    await finish(job.id, 2000);
  await pumpCurrent(run.id);
  const [before] = await applicationDb
    .select()
    .from(s.directorScene)
    .where(eq(s.directorScene.id, 'scene'));
  const beforePlan = before.productionPlan as any;
  expect(beforePlan.shots[0].dialogueClipIds).toHaveLength(2);
  expect(beforePlan.audio).toHaveLength(2);
  const placements = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!.steps.filter((step) => step.stage === 'dialogue_placement');
  const first = placements.find((step) => step.subject.id === line.id)!;
  const second = placements.find((step) => step.subject.id === lineTwo.id)!;
  await saveDirectorDialogue(userId, 'story', {
    expectedRevision: saved.revision,
    lines: [{ ...line, captionText: 'A corrected first subtitle.' }, lineTwo],
  });
  await reworkDirectorProduction(userId, 'story', {
    runId: run.id,
    stepId: first.id,
    requestKey: 'scene-first-line-only',
    scope: 'captions',
    reason: 'Correct first line',
    budgetLimit: 1000,
  });
  await pumpCurrent(run.id);
  const [after] = await applicationDb
    .select()
    .from(s.directorScene)
    .where(eq(s.directorScene.id, 'scene'));
  const plan = after.productionPlan as any;
  expect(plan.audio).toHaveLength(2);
  expect(plan.shots[0].dialogueClipIds).toHaveLength(2);
  const secondId = (second.output as { clipId: string }).clipId;
  expect(plan.shots[0].dialogueClipIds).toContain(secondId);
  expect(plan.audio.find((item: any) => item.clipId === secondId)).toEqual(
    beforePlan.audio.find((item: any) => item.clipId === secondId)
  );
  const clips = await applicationDb.select().from(s.directorClip);
  expect(clips.find((clip) => clip.id === secondId)?.deletedAt).toBeNull();
  expect(
    clips.filter((clip) => !clip.deletedAt && clip.trackId === 'story:vo')
  ).toHaveLength(2);
  expect(await applicationDb.select().from(s.job)).toHaveLength(2);
});
it('a new run after cancellation replaces the same line placement without duplicating VO or captions', async () => {
  const run = await start();
  await pumpCurrent(run.id);
  await finish((await dialogueStep(run.id)).jobId!);
  await pumpCurrent(run.id);
  await controlProduction(applicationDb, userId, run.id, 'cancel');
  const doc = await getDirectorDialogue(userId, 'story');
  const next = await startDirectorProduction(
    userId,
    'story',
    {
      requestKey: 'new-after-cancel',
      shotIds: ['shot'],
      imageModelSlug: 'gemini-3.1-flash-lite-image',
      videoModelSlug: 'seedance-1.5-pro',
      resolution: '720p',
      budgetLimit: 1000,
      reuseSelected: true,
      media: {
        dialogueRevision: doc.revision,
        lipsyncModelSlug: 'kling-lipsync-v1',
        subtitles: true,
      },
    },
    { ownerType: 'user', ownerId: userId }
  );
  await pumpCurrent(next.id);
  expect((await dialogueStep(next.id)).jobId).toBeNull();
  expect(await applicationDb.select().from(s.job)).toHaveLength(1);
  await pumpCurrent(next.id);
  const clips = await applicationDb.select().from(s.directorClip);
  expect(
    clips.filter((clip) => !clip.deletedAt && clip.trackId === 'story:vo')
  ).toHaveLength(1);
  expect(
    clips.filter((clip) => !clip.deletedAt && clip.trackId === 'story:captions')
  ).toHaveLength(1);
  expect(clips.filter((clip) => clip.deletedAt)).toHaveLength(2);
});
it('caption rework reconnects a pending lip-sync dependency without a new TTS or lip candidate', async () => {
  line = { ...line, lipsync: true, offsetMs: 0 };
  await applicationDb
    .update(s.directorShotVersion)
    .set({ source: 'uploaded' })
    .where(eq(s.directorShotVersion.id, 'source'));
  ports.compileMedia = compileProductionMedia;
  const run = await start();
  await pumpCurrent(run.id);
  const before = (await getProductionSnapshot(applicationDb, userId, 'story'))!;
  const oldLip = before.steps.find((step) => step.stage === 'lipsync')!;
  const placement = before.steps.find(
    (step) => step.stage === 'dialogue_placement'
  )!;
  expect(placement.status).toBe('pending');
  const doc = await getDirectorDialogue(userId, 'story');
  await saveDirectorDialogue(userId, 'story', {
    expectedRevision: doc.revision,
    lines: [{ ...line, captionText: 'Corrected subtitle.' }],
  });
  await reworkDirectorProduction(userId, 'story', {
    runId: run.id,
    stepId: placement.id,
    requestKey: 'pending-lip-caption-fix',
    scope: 'captions',
    reason: 'Fix subtitle',
    budgetLimit: 1000,
  });
  await finish((await dialogueStep(run.id)).jobId!, 6000);
  await pumpCurrent(run.id);
  await pumpCurrent(run.id);
  const after = (await getProductionSnapshot(applicationDb, userId, 'story'))!;
  const lip = after.steps.find((step) => step.id === oldLip.id)!;
  expect(lip.status).toBe('waiting_external');
  expect(lip.candidateNo).toBe(1);
  expect(await applicationDb.select().from(s.job)).toHaveLength(2);
  expect(after.run.committedCredits).toBe(305);
});
async function reachPreview() {
  const run = await start();
  await pumpCurrent(run.id);
  await finish((await dialogueStep(run.id)).jobId!);
  await pumpCurrent(run.id);
  await pumpCurrent(run.id);
  return run;
}
it('allows only an explicit bounded extra candidate, preserves retry policy and deduplicates the request', async () => {
  const run = await start();
  const originalSettings = run.settings as any;
  for (let paid = 1; paid <= 5; paid += 1) {
    await pumpCurrent(run.id);
    const snapshot = (await getProductionSnapshot(
      applicationDb,
      userId,
      'story'
    ))!;
    const audio = snapshot.steps.find(
      (step) => step.stage === 'dialogue' && step.status !== 'superseded'
    )!;
    await finish(audio.jobId!);
    await pumpCurrent(run.id);
    const request = {
      runId: run.id,
      stepId: audio.id,
      requestKey: `manual-extra-${paid}`,
      scope: 'dialogue' as const,
      reason: 'Correct a reviewed pronunciation defect',
      budgetLimit: 1000,
    };
    if (paid >= 2) {
      await expect(
        reworkDirectorProduction(userId, 'story', request)
      ).rejects.toThrow('candidate limit');
    }
    if (paid === 5) {
      await expect(
        reworkDirectorProduction(userId, 'story', {
          ...request,
          allowAdditionalCandidate: true,
        })
      ).rejects.toThrow('candidate limit');
      break;
    }
    const explicit = { ...request, allowAdditionalCandidate: paid >= 2 };
    const revised = await reworkDirectorProduction(userId, 'story', explicit);
    await reworkDirectorProduction(userId, 'story', explicit);
    expect((revised.settings as any).maxCandidates).toBe(
      originalSettings.maxCandidates
    );
    expect((revised.settings as any).autoReview).toEqual(
      originalSettings.autoReview
    );
    expect(revised.budgetLimit).toBe(1000);
  }
  expect(await applicationDb.select().from(s.job)).toHaveLength(5);
  expect(await applicationDb.select().from(s.creditReservation)).toHaveLength(
    5
  );
  const final = (await getProductionSnapshot(applicationDb, userId, 'story'))!;
  expect(final.run.committedCredits).toBe(445);
});
it('failed rendering exposes a failed step and explicit export rework creates a new receipt without media charges', async () => {
  ports.executeFree = executeProductionFree;
  const run = await reachPreview();
  await pumpCurrent(run.id);
  const [render] = await applicationDb.select().from(s.directorExport);
  expect(render).toBeTruthy();
  await applicationDb
    .update(s.directorExport)
    .set({ status: 'failed', error: 'ffmpeg test failure' })
    .where(eq(s.directorExport.id, render.id));
  await pumpCurrent(run.id);
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  const preview = snapshot.steps.find((step) => step.stage === 'preview')!;
  expect(snapshot.run.status).toBe('paused');
  expect(preview).toMatchObject({
    status: 'failed',
    error: expect.stringContaining('ffmpeg test failure'),
  });
  await reworkDirectorProduction(userId, 'story', {
    runId: run.id,
    stepId: preview.id,
    requestKey: 'explicit-render-retry',
    scope: 'export',
    reason: 'Retry renderer',
    budgetLimit: 1000,
  });
  await pumpCurrent(run.id);
  const renders = await applicationDb.select().from(s.directorExport);
  expect(renders).toHaveLength(2);
  expect(new Set(renders.map((item) => item.requestKey)).size).toBe(2);
  expect(await applicationDb.select().from(s.job)).toHaveLength(1);
  expect(await applicationDb.select().from(s.creditReservation)).toHaveLength(
    1
  );
});
it.each(['cancel', 'rework'] as const)(
  'fences a stale worker before creating or dispatching an export after %s',
  async (action) => {
    const run = await reachPreview();
    let interrupted = false;
    ports.executeFree = async (leased, step, parents) => {
      if (step.stage === 'preview' && !interrupted) {
        interrupted = true;
        if (action === 'cancel')
          await controlProduction(applicationDb, userId, run.id, 'cancel');
        else
          await reworkDirectorProduction(userId, 'story', {
            runId: run.id,
            stepId: step.id,
            requestKey: 'replace-before-render',
            scope: 'export',
            reason: 'Replace pending render',
            budgetLimit: 1000,
          });
      }
      return executeProductionFree(leased, step, parents);
    };
    await pumpCurrent(run.id);
    expect(interrupted).toBe(true);
    expect(await applicationDb.select().from(s.directorExport)).toHaveLength(0);
    expect(dispatchExport).not.toHaveBeenCalled();
    expect(await applicationDb.select().from(s.job)).toHaveLength(1);
  }
);
it('reads an already-created export after cancellation without dispatching it again', async () => {
  ports.executeFree = executeProductionFree;
  const run = await reachPreview();
  await pumpCurrent(run.id);
  const [leased] = await applicationDb
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, run.id));
  const [preview] = await applicationDb
    .select()
    .from(s.directorProductionStep)
    .where(
      and(
        eq(s.directorProductionStep.runId, run.id),
        eq(s.directorProductionStep.stage, 'preview')
      )
    );
  expect(await applicationDb.select().from(s.directorExport)).toHaveLength(1);
  await controlProduction(applicationDb, userId, run.id, 'cancel');
  dispatchExport.mockClear();
  await expect(executeProductionFree(leased, preview, [])).resolves.toEqual({
    status: 'ready',
  });
  expect(dispatchExport).not.toHaveBeenCalled();
  expect(await applicationDb.select().from(s.directorExport)).toHaveLength(1);
});
it('an explicit production without subtitles can render despite older episode subtitle preferences', async () => {
  await applicationDb
    .update(s.directorStory)
    .set({ episodeNo: 1 })
    .where(eq(s.directorStory.id, 'story'));
  await applicationDb.insert(s.directorAgentSession).values({
    id: 'legacy-preferences',
    storyId: 'story',
    userId,
    agentModel: 'claude-sonnet-4-5',
    scratchpad: {
      productionSettings: {
        videoModelSlug: 'seedance-1.5-pro',
        resolution: '720p',
        dialogue: true,
        subtitles: true,
        lipSync: true,
        music: false,
        creditLimit: null,
        budgetStartedAt: null,
      },
    },
  });
  const run = await start(1000, undefined, false);
  ports.executeFree = executeProductionFree;
  await pumpCurrent(run.id);
  await finish((await dialogueStep(run.id)).jobId!);
  await pumpCurrent(run.id);
  await pumpCurrent(run.id);
  await pumpCurrent(run.id);
  const clips = await applicationDb.select().from(s.directorClip);
  expect(
    clips.some((clip) => clip.trackId === 'story:captions' && !clip.deletedAt)
  ).toBe(false);
  expect(await applicationDb.select().from(s.directorExport)).toHaveLength(1);
  expect(dispatchExport).toHaveBeenCalledTimes(1);
});

it('requires a native audio receipt before placement and reuses unchanged recordings after cancellation', async () => {
  const run = await start(
    1000,
    { ownerType: 'user', ownerId: userId },
    true,
    true
  );
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  const audioStep = await dialogueStep(run.id);
  await finish(audioStep.jobId!);
  let [current] = await applicationDb
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, run.id));
  await pumpProductionRun(applicationDb, run.id, current.generation, ports);
  const steps = await applicationDb
    .select()
    .from(s.directorProductionStep)
    .where(eq(s.directorProductionStep.runId, run.id));
  const review = steps.find((s) => s.stage === 'dialogue_review')!;
  expect(review.status).toBe('ready');
  expect(steps.find((s) => s.stage === 'dialogue_placement')!.status).toBe(
    'pending'
  );
  const { claimReviewCall, settleReviewCall } = await import(
    '@/platform/production/review-ledger'
  );
  const { AutoReviewReport } = await import(
    '@/shared/contracts/director-auto-review'
  );
  const check = {
    result: 'pass',
    severity: 'objective',
    notes: 'native audio reviewed',
  };
  const report = AutoReviewReport.parse({
    accessedMedia: true,
    heardFullAudio: true,
    observedFrameCount: 0,
    transcript: line.text,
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
  const key = `${review.id}:primary`;
  await claimReviewCall(applicationDb, run.id, review.id, key, {
    stepId: review.id,
    phase: 'primary',
    model: 'native-audio-test',
    sourceHash: 'source',
    reservedUsd: 0.2,
  });
  await settleReviewCall(applicationDb, run.id, key, 'source', {
    receipt: {
      model: 'native-audio-test',
      requestId: 'test-receipt',
      receiptUrl: 'https://media.test/receipt.json',
      receiptSha256: 'a'.repeat(64),
      report,
      costUsd: 0.01,
      media: {
        sourceSha256: 'b'.repeat(64),
        sourceOutputKey: 'audio.mp3',
        durationMs: 2100,
        frameCount: 0,
        hasAudio: true,
      },
    },
  });
  ports.executeFree = async (run, step, parents) =>
    ['dialogue_review', 'dialogue_placement', 'composition'].includes(
      step.stage
    )
      ? executeProductionFree(run, step, parents)
      : { status: 'ready' };
  [current] = await applicationDb
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, run.id));
  await pumpProductionRun(applicationDb, run.id, current.generation, ports);
  const [approved] = await applicationDb
    .select()
    .from(s.directorProductionStep)
    .where(eq(s.directorProductionStep.id, review.id));
  expect(approved.status).toBe('succeeded');
  await controlProduction(applicationDb, userId, run.id, 'cancel');
  const dialogue = await getDirectorDialogue(userId, 'story');
  const next = await startDirectorProduction(
    userId,
    'story',
    {
      requestKey: testId('reuse'),
      shotIds: ['shot'],
      imageModelSlug: 'gemini-3.1-flash-lite-image',
      videoModelSlug: 'seedance-1.5-pro',
      resolution: '720p',
      budgetLimit: 1000,
      reuseSelected: true,
      media: {
        dialogueRevision: dialogue.revision,
        lipsyncModelSlug: 'kling-lipsync-v1',
        subtitles: true,
      },
    },
    { ownerType: 'user', ownerId: userId }
  );
  const reused = await dialogueStep(next.id);
  expect(reused.status).toBe('succeeded');
  expect(reused.jobId).toBeNull();
  expect((reused.output as any).jobId).toBe(audioStep.jobId);
});

it('schedules edited shot lengths after measured audio and does not couple lip sync to other placement changes', async () => {
  const run = await start(1000, undefined, true, false, 1500);
  await pumpProductionRun(applicationDb, run.id, 0, ports);
  const recorded = await dialogueStep(run.id);
  await finish(recorded.jobId!, 2100);
  for (let tick = 0; tick < 4; tick++) {
    const [current] = await applicationDb
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, run.id));
    await pumpProductionRun(applicationDb, run.id, current.generation, ports);
  }
  const snapshot = (await getProductionSnapshot(
    applicationDb,
    userId,
    'story'
  ))!;
  expect(
    snapshot.steps.find((step) => step.stage === 'schedule')?.output
  ).toMatchObject({
    type: 'schedule',
    shots: [{ shotId: 'shot', startMs: 0, endMs: 2450 }],
  });
  const clips = await applicationDb.select().from(s.directorClip);
  expect(clips.filter((clip) => clip.trackId === 'story:vo')).toMatchObject([
    { timelineStartMs: 100, durationMs: 2100 },
  ]);
});

it.each([5, 8])(
  'bounds a reviewed frame repair after %i paid candidates and preserves source identity',
  async (paidCount) => {
    const run = await start(1000, undefined, true, true);
    const rows = await applicationDb.select().from(s.directorProductionStep);
    const frame = rows.find((step) => step.stage === 'frame')!;
    const reviewStep = rows.find((step) => step.stage === 'frame_review')!;
    await applicationDb.insert(s.directorShotVersion).values({
      id: 'repair-source',
      userId,
      storyId: 'story',
      shotId: 'shot',
      shotSpecRevisionId: frame.shotSpecRevisionId,
      type: 'image',
      source: 'generated',
      resourceUrl: 'https://media.test/repair.png',
    });
    await applicationDb
      .update(s.directorProductionStep)
      .set({ status: 'succeeded', resultVersionId: 'repair-source' })
      .where(eq(s.directorProductionStep.id, frame.id));
    await applicationDb
      .update(s.directorProductionStep)
      .set({ status: 'failed' })
      .where(eq(s.directorProductionStep.id, reviewStep.id));
    const request = {
      runId: run.id,
      stepId: reviewStep.id,
      requestKey: 'reviewed-frame-repair',
      scope: 'frame' as const,
      reason: 'Repair the wrong jacket only.',
      budgetLimit: 1000,
      imageModelSlug: 'gemini-3-pro-image',
      frameRepairVersionId: 'repair-source',
      allowAdditionalCandidate: true,
    };
    await expect(
      reworkDirectorProduction(userId, 'story', request)
    ).rejects.toThrow('completed review');
    const call = {
      stepId: reviewStep.id,
      phase: 'primary',
      model: 'review',
      sourceHash: 'same',
      status: 'complete',
      startedAt: 1,
      reservedUsd: 0.15,
      receipt: {
        report: {
          checks: {
            wardrobe: {
              result: 'fail',
              severity: 'objective',
              notes: 'Wrong jacket',
            },
          },
        },
      },
    };
    await applicationDb
      .update(s.directorProductionRun)
      .set({
        settings: {
          ...(run.settings as any),
          reviewCalls: { [`${reviewStep.id}:primary`]: call },
        },
      })
      .where(eq(s.directorProductionRun.id, run.id));
    await expect(
      reworkDirectorProduction(userId, 'story', {
        ...request,
        frameRepairVersionId: 'foreign',
      })
    ).rejects.toThrow('must belong');
    await applicationDb
      .update(s.directorProductionStep)
      .set({ candidateNo: paidCount + 1 })
      .where(eq(s.directorProductionStep.id, frame.id));
    for (let i = 0; i < paidCount; i++) {
      const job = jobValues(userId, { state: 'SUCCEEDED' });
      await applicationDb.insert(s.job).values(job);
      await applicationDb.insert(s.directorProductionStep).values({
        ...frame,
        id: `paid-frame-${i}`,
        candidateNo: i + 1,
        status: 'superseded',
        jobId: job.id,
      });
    }
    await expect(
      reworkDirectorProduction(userId, 'story', {
        ...request,
        frameRepairVersionId: undefined,
      })
    ).rejects.toThrow('candidate limit');
    if (paidCount === 8) {
      await expect(
        reworkDirectorProduction(userId, 'story', request)
      ).rejects.toThrow('candidate limit');
      return;
    }
    const updated = await reworkDirectorProduction(userId, 'story', request);
    await reworkDirectorProduction(userId, 'story', request);
    const steps = await applicationDb.select().from(s.directorProductionStep);
    const replacement = steps.find(
      (step) => step.stage === 'frame' && step.status !== 'superseded'
    )!;
    expect((replacement.input as any).input.imageUrls).toEqual([
      'https://media.test/repair.png',
      'https://media.test/maya.png',
    ]);
    expect(
      (replacement.input as any).input.toolParams.directorFrameRepairVersionId
    ).toBe('repair-source');
    expect(
      steps.filter(
        (step) => step.stage === 'frame' && step.status !== 'superseded'
      )
    ).toHaveLength(1);
    expect(
      steps.find(
        (step) => step.stage === 'frame_review' && step.status !== 'superseded'
      )?.status
    ).toBe('pending');
    expect(updated.committedCredits).toBe(run.committedCredits);
    expect((updated.settings as any).maxCandidates).toBe(
      (run.settings as any).maxCandidates
    );
    expect(
      (updated.settings as any).reviewCalls[`${reviewStep.id}:primary`]
    ).toEqual(call);
    expect(await applicationDb.select().from(s.job)).toHaveLength(paidCount);
  }
);

it('reviews the frozen planned cut without a media job and preserves the failed full source', async () => {
  const run = await start(1000, undefined, true, true, 2000);
  const rows = await applicationDb.select().from(s.directorProductionStep);
  const video = rows.find((step) => step.stage === 'video')!;
  const review = rows.find((step) => step.stage === 'video_review')!;
  const schedule = rows.find((step) => step.stage === 'schedule')!;
  await applicationDb
    .update(s.directorProductionStep)
    .set({ status: 'failed' })
    .where(eq(s.directorProductionStep.id, review.id));
  await applicationDb
    .update(s.directorProductionStep)
    .set({
      status: 'succeeded',
      output: {
        type: 'schedule',
        shots: [{ shotId: 'shot', startMs: 0, endMs: 2000 }],
      },
    })
    .where(eq(s.directorProductionStep.id, schedule.id));
  const call = {
    stepId: review.id,
    phase: 'primary',
    status: 'complete',
    startedAt: 1,
    reservedUsd: 0.15,
    receipt: {
      report: {
        checks: {
          action: {
            result: 'fail',
            severity: 'objective',
            notes: 'An unwanted tail action after 4 seconds.',
          },
        },
      },
    },
  };
  await applicationDb
    .update(s.directorProductionRun)
    .set({
      settings: {
        ...(run.settings as any),
        reviewCalls: { [`${review.id}:primary`]: call },
      },
    })
    .where(eq(s.directorProductionRun.id, run.id));
  const request = {
    runId: run.id,
    stepId: review.id,
    requestKey: 'review-planned-cut',
    scope: 'video_review' as const,
    reason: 'Review the scheduled two-second insert.',
    budgetLimit: 1000,
  };
  const updated = await reworkDirectorProduction(userId, 'story', request);
  await reworkDirectorProduction(userId, 'story', request);
  const after = await applicationDb.select().from(s.directorProductionStep);
  const next = after.find(
    (step) => step.stage === 'video_review' && step.status !== 'superseded'
  )!;
  expect(next.input).toMatchObject({ reviewWindowMs: 2000 });
  expect(next.resultVersionId).toBe(video.resultVersionId);
  expect(after.find((step) => step.id === video.id)).toEqual(video);
  expect(after.filter((step) => step.stage === 'video')).toHaveLength(1);
  expect((updated.settings as any).reviewCalls[`${review.id}:primary`]).toEqual(
    call
  );
  expect(updated.committedCredits).toBe(run.committedCredits);
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
  await applicationDb
    .update(s.directorProductionStep)
    .set({ status: 'failed' })
    .where(eq(s.directorProductionStep.id, next.id));
  await expect(
    reworkDirectorProduction(userId, 'story', {
      ...request,
      requestKey: 'repeat-same-cut-review',
      stepId: next.id,
    })
  ).rejects.toThrow('planned-cut review');
  const invalid = JSON.stringify([
    {
      code: 'invalid_type',
      path: ['checks'],
      message: 'Expected populated checks',
    },
  ]);
  await applicationDb
    .update(s.directorProductionRun)
    .set({
      settings: {
        ...(updated.settings as any),
        reviewCalls: {
          ...(updated.settings as any).reviewCalls,
          [`${next.id}:primary`]: {
            stepId: next.id,
            status: 'unknown',
            error: invalid,
            reservedUsd: 0.15,
          },
        },
      },
    })
    .where(eq(s.directorProductionRun.id, run.id));
  const retry = {
    ...request,
    scope: 'video_review_retry' as const,
    stepId: next.id,
    requestKey: 'retry-invalid-cut-report',
  };
  await reworkDirectorProduction(userId, 'story', retry);
  await reworkDirectorProduction(userId, 'story', retry);
  const retried = await applicationDb.select().from(s.directorProductionStep);
  const report = retried.find(
    (step) => step.stage === 'video_review' && step.status !== 'superseded'
  )!;
  expect(report.input).toMatchObject({
    reviewWindowMs: 2000,
    reportRetryCount: 1,
  });
  expect(report.resultVersionId).toBe(video.resultVersionId);
  expect(retried.filter((step) => step.stage === 'video')).toHaveLength(1);
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
});

it('assembles only the exact reviewed window and rejects a longer cut', async () => {
  const run = await start(1000, undefined, true, true, 2000);
  const rows = await applicationDb.select().from(s.directorProductionStep);
  const comp = rows.find((step) => step.stage === 'composition')!;
  await applicationDb
    .update(s.directorProductionRun)
    .set({ leaseUntil: new Date(Date.now() + 60000) })
    .where(eq(s.directorProductionRun.id, run.id));
  await applicationDb
    .update(s.directorProductionStep)
    .set({ status: 'ready' })
    .where(eq(s.directorProductionStep.id, comp.id));
  const parents = [
    {
      ...rows.find((step) => step.stage === 'video_review')!,
      input: { reviewWindowMs: 1000 },
      output: {
        type: 'shot_version',
        versionId: 'source',
        url: 'https://media.test/source.mp4',
      },
    },
    {
      ...rows.find((step) => step.stage === 'schedule')!,
      output: {
        type: 'schedule',
        shots: [{ shotId: 'shot', startMs: 0, endMs: 2000 }],
      },
    },
  ];
  await expect(
    executeProductionFree(run, comp, parents as any)
  ).rejects.toThrow('planned cut changed');
  expect(await applicationDb.select().from(s.directorClip)).toHaveLength(0);
  parents[0].input = { reviewWindowMs: 2000 };
  expect((await executeProductionFree(run, comp, parents as any)).status).toBe(
    'succeeded'
  );
  const clips = await applicationDb.select().from(s.directorClip);
  expect(clips.find((clip) => clip.trackId === 'story:video')).toMatchObject({
    sourceInMs: 0,
    sourceOutMs: 2000,
    durationMs: 2000,
  });
  expect(await applicationDb.select().from(s.job)).toHaveLength(0);
});

it('pauses automatic paid retries atomically while preserving first attempts, funds and explicit corrections', async () => {
  const run = await start(1000, undefined, true, true);
  await pumpCurrent(run.id);
  const audio = await dialogueStep(run.id);
  await finish(audio.jobId!);
  await pumpCurrent(run.id);
  const beforeJobs = await applicationDb.select().from(s.job);
  const paused = await controlProduction(
    applicationDb,
    userId,
    run.id,
    'pause_reworks'
  );
  await controlProduction(applicationDb, userId, run.id, 'pause_reworks');
  expect((paused.settings as any).autoReview.maxReworksPerStage).toBe(0);
  expect(paused.status).toBe('running');
  expect(paused.budgetLimit).toBe(1000);
  expect((paused.settings as any).autoReview.budgetUsd).toBe(10);
  const request = {
    runId: run.id,
    stepId: audio.id,
    requestKey: 'automatic-raced-pause',
    scope: 'dialogue' as const,
    reason: 'Correct a recorded defect.',
    budgetLimit: 1000,
  };
  await expect(
    reworkDirectorProduction(userId, 'story', request, true)
  ).rejects.toThrow('Automatic paid rework is paused');
  expect(await applicationDb.select().from(s.job)).toEqual(beforeJobs);
  const manual = await reworkDirectorProduction(userId, 'story', {
    ...request,
    requestKey: 'explicit-after-pause',
  });
  expect((manual.settings as any).autoReview.maxReworksPerStage).toBe(0);
  const snapshot = await getProductionSnapshot(applicationDb, userId, 'story');
  expect(snapshot?.run.autoReworksPerStage).toBe(0);
});
