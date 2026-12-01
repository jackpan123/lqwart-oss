import { acceptJob } from '@/platform/kernel/accept';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

import * as s from '@/config/db/schema.postgres';
import type { CreationFormDef } from '@/config/tools/types';
import type { CanvasSnapshot } from '@/shared/contracts/director-canvas';
import type { SubmitJobParams } from '@/shared/lib/platform-client';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let database: KernelTestDb;
let userId: string;
let loseAcceptResponse = false;
const form: CreationFormDef = {
  formId: 'create-image:gemini-3-pro-image',
  tool: 'create-image',
  model: 'gemini-3-pro-image',
  referenceImages: { field: 'imageUrls', max: 2 },
  inputSchema: z.looseObject({
    prompt: z.string().min(1),
    imageUrls: z.array(z.string()).max(2).optional(),
  }),
  resolve: (input) => ({
    input,
    capability:
      Array.isArray(input.imageUrls) && input.imageUrls.length
        ? 'image.i2i'
        : 'image.t2i',
    canonicalModelId: 'gemini-3-pro-image',
  }),
  estimateCredits: () => 195,
};
vi.mock('@/core/db', () => ({ db: () => database }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/config/tools', () => ({
  resolveCreationForm: async () => form,
  creationFormId: (tool: string, model: string) => `${tool}:${model}`,
}));
vi.mock('@/shared/blocks/image-suite/asset-url', () => ({
  assetUrl: (key: string) => `https://media.test/${key}`,
  videoFrameUrl: (url: string) => url,
}));
const submit = vi.fn(async (input: SubmitJobParams) => {
  const result = await acceptJob(database, input);
  if (loseAcceptResponse) {
    loseAcceptResponse = false;
    throw new Error('response lost after commit');
  }
  return 'job' in result
    ? {
        status: result.outcome === 'accepted' ? 202 : 200,
        body: { jobId: result.job.id, state: result.job.state },
      }
    : { status: result.outcome === 'conflict' ? 409 : 402, body: result };
});
vi.mock('@/shared/lib/platform-client', () => ({
  submitJob: (p: SubmitJobParams) => submit(p),
}));
const {
  getDirectorCanvas,
  saveDirectorCanvas,
  prepareDirectorCanvasExecution,
  submitDirectorCanvasExecution,
} = await import('@/shared/models/director-canvas');
const { commandDirectorCanvas } = await import(
  '@/shared/models/director-canvas-commands'
);

const owner = () => ({ ownerType: 'user' as const, ownerId: userId });
async function teamMembership() {
  await database
    .insert(s.organization)
    .values({ id: 'team', name: 'Team', slug: 'test-team' });
  await database
    .insert(s.member)
    .values({ id: 'member', organizationId: 'team', userId, role: 'owner' });
}
async function draft(): Promise<CanvasSnapshot> {
  const snapshot = await getDirectorCanvas(userId, 'story');
  snapshot.document.nodes.push(
    {
      id: 'prompt',
      type: 'text',
      position: { x: 0, y: 0 },
      inputRevision: 0,
      data: {
        title: 'Script',
        text: 'A fictional adult in a hotel lobby',
        format: 'script',
      },
    },
    {
      id: 'image',
      type: 'asset',
      position: { x: 300, y: 0 },
      inputRevision: 0,
      ref: null,
      data: {
        mediaKind: 'image',
        form: { formId: form.formId, values: { prompt: 'fallback', n: 1 } },
      },
    }
  );
  snapshot.document.edges.push({
    id: 'prompt-image',
    source: 'prompt',
    target: 'image',
    sourceHandle: 'text',
    targetHandle: 'prompt',
    mode: 'input',
  });
  return saveDirectorCanvas(userId, 'story', {
    expectedRevision: snapshot.revision,
    document: snapshot.document,
  });
}
const request = (snapshot: CanvasSnapshot, requestKey = 'candidate-1') => ({
  nodeId: 'image',
  expectedInputRevision: snapshot.document.nodes.find((n) => n.id === 'image')!
    .inputRevision,
  requestKey,
});
beforeEach(async () => {
  ({ db: database } = await createKernelTestDb());
  userId = await seedUser(database);
  submit.mockClear();
  loseAcceptResponse = false;
  await database
    .update(s.modelProviderRoute)
    .set({ enabled: false })
    .where(eq(s.modelProviderRoute.providerSlug, 'openrouter'));
  await database.insert(s.credit).values({
    id: testId('grant'),
    userId,
    ...owner(),
    transactionNo: testId('txn'),
    transactionType: 'grant',
    status: 'active',
    credits: 10000,
    remainingCredits: 10000,
  });
  await database.insert(s.directorProject).values({ id: 'project', userId });
  await database
    .insert(s.directorStory)
    .values({ id: 'story', userId, projectId: 'project' });
});

it('stores viewport/layout with CAS, derives input revisions and never creates a shot or paid job', async () => {
  const first = await draft();
  const moved = structuredClone(first.document);
  moved.nodes[1].position.x += 200;
  moved.viewport.zoom = 1.2;
  moved.nodes.forEach((n) => (n.inputRevision = 999));
  const second = await saveDirectorCanvas(userId, 'story', {
    expectedRevision: first.revision,
    document: moved,
  });
  expect(request(second).expectedInputRevision).toBe(
    request(first).expectedInputRevision
  );
  await expect(
    saveDirectorCanvas(userId, 'story', {
      expectedRevision: first.revision,
      document: moved,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  const edit = structuredClone(second.document);
  const text = edit.nodes.find((n) => n.type === 'text')!;
  if (text.type === 'text') text.data.text = 'The same adult enters a study';
  const third = await saveDirectorCanvas(userId, 'story', {
    expectedRevision: second.revision,
    document: edit,
  });
  expect(request(third).expectedInputRevision).toBe(
    request(second).expectedInputRevision + 1
  );
  expect(
    (await getDirectorCanvas(userId, 'story')).document.viewport.zoom
  ).toBe(1.2);
  expect(await database.select().from(s.directorShot)).toHaveLength(0);
  expect(await database.select().from(s.job)).toHaveLength(0);
  expect(await database.select().from(s.creditReservation)).toHaveLength(0);
});

it('serializes concurrent receipt creation and retries through real kernel acceptance with one reservation', async () => {
  const snapshot = await draft(),
    input = request(snapshot);
  const results = await Promise.all([
    submitDirectorCanvasExecution(userId, 'story', input, owner()),
    submitDirectorCanvasExecution(userId, 'story', input, owner()),
  ]);
  expect(
    results.map((r) => (r.upstream.body as { jobId: string }).jobId)[0]
  ).toBe((results[1].upstream.body as { jobId: string }).jobId);
  expect(await database.select().from(s.directorCanvasExecution)).toHaveLength(
    1
  );
  expect(await database.select().from(s.job)).toHaveLength(1);
  expect(await database.select().from(s.creditReservation)).toHaveLength(1);
  const [job] = await database.select().from(s.job);
  expect(JSON.parse(job.input).toolParams).toMatchObject({
    directorStoryId: 'story',
    directorCanvasNodeId: 'image',
    directorCanvasInputRevision: 1,
  });
  expect(JSON.parse(job.input).toolParams.directorShotId).toBeUndefined();
});

it('recovers a committed job after response loss using its frozen billing owner, without another accept', async () => {
  const snapshot = await draft(),
    input = request(snapshot),
    team = { ownerType: 'organization' as const, ownerId: 'team' };
  await teamMembership();
  await database.insert(s.credit).values({
    id: testId('team-grant'),
    userId,
    ...team,
    transactionNo: testId('txn'),
    transactionType: 'grant',
    status: 'active',
    credits: 500,
    remainingCredits: 500,
  });
  loseAcceptResponse = true;
  await expect(
    submitDirectorCanvasExecution(userId, 'story', input, team)
  ).rejects.toThrow('response lost');
  const result = await submitDirectorCanvasExecution(
    userId,
    'story',
    input,
    owner()
  );
  expect(result.upstream.status).toBe(200);
  expect(submit).toHaveBeenCalledTimes(1);
  const [job] = await database.select().from(s.job),
    [hold] = await database.select().from(s.creditReservation);
  expect(job.ownerId).toBe('team');
  expect(hold.ownerId).toBe('team');
  const refreshed = await getDirectorCanvas(userId, 'story');
  expect(refreshed.executions[0].jobId).toBe(job.id);
  expect(refreshed.document.nodes.find((n) => n.id === 'image')).toMatchObject({
    ref: null,
  });
});

it('does not submit an unaccepted stale receipt and does not let request keys change their revision', async () => {
  const snapshot = await draft(),
    input = request(snapshot);
  await prepareDirectorCanvasExecution(userId, 'story', input, owner());
  const changed = structuredClone(snapshot.document);
  const text = changed.nodes.find((n) => n.type === 'text')!;
  if (text.type === 'text') text.data.text = 'A later scene';
  const updated = await saveDirectorCanvas(userId, 'story', {
    expectedRevision: snapshot.revision,
    document: changed,
  });
  await expect(
    submitDirectorCanvasExecution(userId, 'story', input, owner())
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    submitDirectorCanvasExecution(userId, 'story', request(updated), owner())
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await database.select().from(s.job)).toHaveLength(0);
});

it('rejects foreign story references and raw input media before creating a receipt or reserving money', async () => {
  const snapshot = await draft(),
    foreign = await seedUser(database);
  await expect(getDirectorCanvas(foreign, 'story')).rejects.toMatchObject({
    code: 'not_found',
  });
  const node = snapshot.document.nodes.find((n) => n.id === 'image')!;
  if (node.type === 'asset' && node.data.form)
    node.data.form.values.imageUrls = ['https://media.test/foreign.png'];
  const saved = await saveDirectorCanvas(userId, 'story', {
    expectedRevision: snapshot.revision,
    document: snapshot.document,
  });
  await expect(
    submitDirectorCanvasExecution(userId, 'story', request(saved), owner())
  ).rejects.toThrow('not owned');
  expect(await database.select().from(s.directorCanvasExecution)).toHaveLength(
    0
  );
  expect(await database.select().from(s.creditReservation)).toHaveLength(0);
});

it('blocks a media node while a production run is active, with no paid bypass', async () => {
  const snapshot = await draft();
  await database.insert(s.directorProductionRun).values({
    id: 'run',
    userId,
    storyId: 'story',
    billingOwnerType: 'user',
    billingOwnerId: userId,
    requestKey: 'run',
    requestHash: 'run',
    settings: {},
    status: 'paused',
    budgetLimit: 1,
  });
  await expect(
    submitDirectorCanvasExecution(userId, 'story', request(snapshot), owner())
  ).rejects.toThrow('active production');
  expect(await database.select().from(s.job)).toHaveLength(0);
  expect(await database.select().from(s.creditReservation)).toHaveLength(0);
});

it('keeps a late result in history and requires explicit candidate selection on the stable node', async () => {
  const snapshot = await draft(),
    result = await submitDirectorCanvasExecution(
      userId,
      'story',
      request(snapshot),
      owner()
    );
  const jobId = (result.upstream.body as { jobId: string }).jobId;
  const document = structuredClone(snapshot.document);
  const node = document.nodes.find((n) => n.id === 'image')!;
  if (node.type === 'asset' && node.data.form)
    node.data.form.values.prompt = 'Changed inputs';
  const changed = await saveDirectorCanvas(userId, 'story', {
    expectedRevision: snapshot.revision,
    document,
  });
  await database
    .update(s.job)
    .set({ state: 'SUCCEEDED' })
    .where(eq(s.job.id, jobId));
  await database.insert(s.mediaAsset).values({
    id: 'result',
    jobId,
    ...owner(),
    r2Key: 'result.png',
    contentType: 'image/png',
    width: 1024,
    height: 1024,
  });
  const recovered = await getDirectorCanvas(userId, 'story');
  expect(recovered.executions[0].resourceIds).toEqual(['asset:result']);
  expect(recovered.document.nodes.find((n) => n.id === 'image')).toMatchObject({
    ref: null,
  });
  const selected = await commandDirectorCanvas(
    userId,
    'story',
    {
      action: 'select-candidate',
      nodeId: 'image',
      resourceId: 'asset:result',
      expectedRevision: changed.revision,
    },
    owner()
  );
  expect(selected.document.nodes.find((n) => n.id === 'image')).toMatchObject({
    id: 'image',
    ref: { resourceId: 'asset:result' },
  });
  expect(await database.select().from(s.directorShotVersion)).toHaveLength(0);
  expect(await database.select().from(s.job)).toHaveLength(1);
});

it('imports only registered assets owned by the server workspace and preserves library identity', async () => {
  await getDirectorCanvas(userId, 'story');
  await database.insert(s.mediaAsset).values({
    id: 'foreign',
    ownerType: 'user',
    ownerId: 'another',
    r2Key: 'foreign.png',
    contentType: 'image/png',
  });
  await expect(
    commandDirectorCanvas(
      userId,
      'story',
      {
        action: 'import-input-assets',
        urls: ['https://media.test/foreign.png'],
      },
      owner()
    )
  ).rejects.toThrow('library');
  expect(await database.select().from(s.directorStoryResource)).toHaveLength(0);
  expect(await database.select().from(s.job)).toHaveLength(0);
});

it('cannot charge a frozen organization receipt after membership is revoked', async () => {
  const snapshot = await draft(),
    input = request(snapshot);
  await teamMembership();
  await prepareDirectorCanvasExecution(userId, 'story', input, {
    ownerType: 'organization',
    ownerId: 'team',
  });
  await database.delete(s.member).where(eq(s.member.id, 'member'));
  await expect(
    submitDirectorCanvasExecution(userId, 'story', input, owner())
  ).rejects.toThrow('billing workspace');
  expect(submit).not.toHaveBeenCalled();
  expect(await database.select().from(s.creditReservation)).toHaveLength(0);
});

it('keeps transport and malformed successful responses UNKNOWN, then retries the frozen key', async () => {
  const snapshot = await draft(),
    input = request(snapshot);
  submit.mockResolvedValueOnce({ status: 200, body: null } as never);
  await expect(
    submitDirectorCanvasExecution(userId, 'story', input, owner())
  ).rejects.toThrow('identity');
  const unknown = await getDirectorCanvas(userId, 'story');
  expect(unknown.executions[0].state).toBe('UNKNOWN');
  const [receipt] = await database.select().from(s.directorCanvasExecution);
  await submitDirectorCanvasExecution(userId, 'story', input, owner());
  const [accepted] = await database.select().from(s.job);
  expect(accepted.idempotencyKey).toBe(
    (receipt.submission as SubmitJobParams).idempotencyKey
  );
  expect(await database.select().from(s.job)).toHaveLength(1);
});

it('still uses the kernel active-run guard when a run starts after canvas preflight', async () => {
  const snapshot = await draft();
  submit.mockImplementationOnce(async (params) => {
    await database.insert(s.directorProductionRun).values({
      id: 'race-run',
      userId,
      storyId: 'story',
      billingOwnerType: 'user',
      billingOwnerId: userId,
      requestKey: 'race',
      requestHash: 'race',
      settings: {},
      status: 'paused',
      budgetLimit: 1,
    });
    const result = await acceptJob(database, params);
    expect(result.outcome).toBe('conflict');
    return { status: 409, body: result } as never;
  });
  await expect(
    submitDirectorCanvasExecution(userId, 'story', request(snapshot), owner())
  ).rejects.toThrow('active production');
  expect(await database.select().from(s.job)).toHaveLength(0);
  expect(await database.select().from(s.creditReservation)).toHaveLength(0);
});

it('seeds new business objects incrementally and remembers removed canvas nodes', async () => {
  const first = await getDirectorCanvas(userId, 'story');
  await database
    .insert(s.directorScene)
    .values({ id: 'scene', userId, storyId: 'story', sortOrder: 'a0' });
  await database.insert(s.directorShot).values({
    id: 'new-shot',
    userId,
    storyId: 'story',
    sceneId: 'scene',
    sortOrder: 'a0',
  });
  const seeded = await getDirectorCanvas(userId, 'story');
  expect(seeded.revision).toBeGreaterThan(first.revision);
  expect(
    seeded.document.nodes.some(
      (n) => n.type === 'shot' && n.ref.shotId === 'new-shot'
    )
  ).toBe(true);
  seeded.document.nodes = seeded.document.nodes.filter(
    (n) => n.type !== 'shot'
  );
  await saveDirectorCanvas(userId, 'story', {
    expectedRevision: seeded.revision,
    document: seeded.document,
  });
  expect(
    (await getDirectorCanvas(userId, 'story')).document.nodes.some(
      (n) => n.type === 'shot'
    )
  ).toBe(false);
  expect(await database.select().from(s.directorShot)).toHaveLength(1);
});

async function importedImage() {
  await database.insert(s.mediaAsset).values({
    id: 'source',
    ...owner(),
    r2Key: 'source.png',
    contentType: 'image/png',
    width: 1024,
    height: 1024,
  });
  await database.insert(s.directorStoryResource).values({
    id: 'imported',
    userId,
    storyId: 'story',
    assetId: 'source',
    resourceType: 'image',
    resourceUrl: 'https://media.test/source.png',
    source: 'uploaded',
  });
  const snapshot = await getDirectorCanvas(userId, 'story');
  const source = snapshot.document.nodes.find(
    (n) => n.type === 'asset' && n.ref?.resourceId === 'import:imported'
  )!;
  return { snapshot, source };
}

it('adds a clip through the original domain service atomically and replays one free timeline command', async () => {
  const { snapshot, source } = await importedImage();
  const command = {
    action: 'add-to-timeline',
    expectedRevision: snapshot.revision,
    requestKey: 'timeline-1',
    sourceNodeId: source.id,
    track: 'video',
    startMs: 0,
    durationMs: 5000,
  };
  await Promise.all([
    commandDirectorCanvas(userId, 'story', command, owner()),
    commandDirectorCanvas(userId, 'story', command, owner()),
  ]);
  expect(await database.select().from(s.directorClip)).toHaveLength(1);
  await commandDirectorCanvas(userId, 'story', command, owner());
  expect(await database.select().from(s.directorClip)).toHaveLength(1);
  await expect(
    commandDirectorCanvas(
      userId,
      'story',
      { ...command, startMs: 5000 },
      owner()
    )
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await database.select().from(s.job)).toHaveLength(0);
});

it('rejects stale timeline selection and rolls back invalid still-hold commands without a receipt', async () => {
  const { snapshot, source } = await importedImage();
  const command = {
    action: 'add-to-timeline',
    expectedRevision: snapshot.revision,
    requestKey: 'timeline-1',
    sourceNodeId: source.id,
    track: 'video',
    startMs: 0,
  };
  await expect(
    commandDirectorCanvas(userId, 'story', command, owner())
  ).rejects.toThrow('hold duration');
  const [row] = await database.select().from(s.directorCanvasDocument);
  expect(row.commands).toEqual({});
  await saveDirectorCanvas(userId, 'story', {
    expectedRevision: snapshot.revision,
    document: snapshot.document,
  });
  await expect(
    commandDirectorCanvas(
      userId,
      'story',
      { ...command, durationMs: 5000 },
      owner()
    )
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await database.select().from(s.directorClip)).toHaveLength(0);
});

it('persists free canvas layout and sketch without changing inputs or executing generation', async () => {
  const initial = await getDirectorCanvas(userId, 'story');
  const pipeline = {
    positions: { script: { x: 120, y: 80 } },
    visibleNodeIds: [],
    sketch: {
      aspect: '16:9' as const,
      description: 'A blue line',
      references: [],
      strokes: [
        {
          color: '#0000ff',
          width: 8,
          erase: false,
          points: [
            { x: 0.1, y: 0.2 },
            { x: 0.7, y: 0.5 },
          ],
        },
      ],
    },
  };
  const saved = await saveDirectorCanvas(userId, 'story', {
    expectedRevision: initial.revision,
    document: { ...initial.document, pipeline },
  });
  const restored = await getDirectorCanvas(userId, 'story');
  expect(restored.document.pipeline).toEqual(pipeline);
  expect(restored.document.nodes.map((n) => [n.id, n.inputRevision])).toEqual(
    initial.document.nodes.map((n) => [n.id, n.inputRevision])
  );
  expect(restored.executions).toHaveLength(0);
  expect(saved.revision).toBeGreaterThan(initial.revision);
  await expect(
    saveDirectorCanvas(userId, 'story', {
      expectedRevision: initial.revision,
      document: initial.document,
    })
  ).rejects.toThrow();
  expect((await getDirectorCanvas(userId, 'story')).document.pipeline).toEqual(
    pipeline
  );
});
