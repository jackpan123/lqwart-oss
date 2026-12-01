import { beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
let userId: string;
let activeProduction = false;
vi.mock('@/shared/models/director-production-run', () => ({
  hasActiveDirectorProduction: async () => activeProduction,
}));
const submit = vi.hoisted(() =>
  vi.fn(async () => ({
    status: 202,
    body: { jobId: 'accepted', state: 'ACCEPTED' },
  }))
);
const form = {
  formId: 'create-image:test-model',
  tool: 'create-image',
  model: 'test-model',
  referenceImages: { field: 'imageUrls', max: 2 },
  inputSchema: z.looseObject({
    prompt: z.string(),
    imageUrls: z.array(z.string()).optional(),
  }),
  resolve: (input: unknown) => ({
    input,
    capability: 'image.i2i',
    canonicalModelId: 'test-model',
  }),
  estimateCredits: () => 1,
};
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/config/tools', () => ({
  resolveCreationForm: async () => form,
  creationFormId: (tool: string, model: string) => `${tool}:${model}`,
}));
vi.mock('@/shared/models/user', () => ({
  getSignUser: async () => ({ id: userId }),
  getActiveOwner: async () => ({ ownerType: 'user', ownerId: userId }),
}));
vi.mock('@/shared/models/credit', () => ({
  getCreditSummary: async () => ({ availableCredits: 10000 }),
}));
vi.mock('@/shared/lib/rate-limit', () => ({
  enforceMinIntervalRateLimit: async () => null,
}));
vi.mock('@/shared/lib/platform-client', () => ({ submitJob: submit }));
vi.mock('@/shared/models/model-catalog', () => ({
  fetchImageModelCatalog: async () => ({
    createModels: [
      {
        slug: 'compatible',
        available: true,
        i2i: true,
        refImagesMax: 2,
        ratios: ['16:9'],
      },
      {
        slug: 'no-references',
        available: true,
        i2i: false,
        refImagesMax: 0,
        ratios: ['16:9'],
      },
      {
        slug: 'wrong-ratio',
        available: true,
        i2i: true,
        refImagesMax: 2,
        ratios: ['1:1'],
      },
      {
        slug: 'unavailable',
        available: false,
        i2i: true,
        refImagesMax: 2,
        ratios: ['16:9'],
      },
    ],
  }),
}));
const { POST } = await import('@/app/api/forms/creations/[formId]/route');
const { GET: getFrameForm } = await import(
  '@/app/api/director/shots/[id]/frame-form/route'
);
const { saveCreativeEntityVersion } = await import(
  '@/shared/models/creative-entity-versions'
);
const { saveDirectorShotSpec } = await import(
  '@/shared/models/director-shot-spec'
);
const { submitDirectorGeneration } = await import(
  '@/shared/models/director-media-tools'
);

beforeEach(async () => {
  submit.mockClear();
  activeProduction = false;
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await testDb
    .insert(schema.directorProject)
    .values({ id: 'p', userId, name: 'Film' });
  await testDb
    .insert(schema.directorStory)
    .values({ id: 'story', userId, projectId: 'p' });
  await testDb
    .insert(schema.directorScene)
    .values({ id: 'scene', userId, storyId: 'story', sortOrder: 'a0' });
  await testDb.insert(schema.directorShot).values({
    id: 'shot',
    userId,
    storyId: 'story',
    sceneId: 'scene',
    sortOrder: 'a0',
  });
  await testDb.insert(schema.creativeEntity).values({
    id: 'actor',
    userId,
    kind: 'character',
    name: 'Lead',
    refs: '["https://media.test/actor.png"]',
  });
  await testDb
    .insert(schema.directorStoryEntity)
    .values({ id: 'bind', userId, storyId: 'story', entityId: 'actor' });
  const actor = await saveCreativeEntityVersion(userId, 'actor', {
    baseRevisionId: null,
    spec: {
      schemaVersion: 1,
      identity: { description: 'Lead', distinguishingFeatures: 'curly hair' },
      appearances: [
        {
          id: 'casual',
          name: 'Casual',
          description: 'blue jacket',
          referenceViews: [
            {
              id: 'front',
              angle: 'front',
              url: 'https://media.test/actor.png',
            },
          ],
        },
      ],
      voices: [],
    },
  });
  await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: null,
    spec: {
      schemaVersion: 1,
      cast: [
        {
          entityId: 'actor',
          entityVersionId: actor.id,
          appearanceId: 'casual',
          referenceViewIds: ['front'],
        },
      ],
      location: null,
      props: [],
      camera: { framing: 'close up', angle: 'eye level', movement: 'static' },
      action: 'smiles',
      targetDurationMs: 5000,
      aspectRatio: '16:9',
      continuity: { mode: 'independent' },
    },
  });
});
function manual(input: unknown) {
  return POST(
    new Request(
      'http://localhost/api/forms/creations/create-image:test-model',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'manual',
        },
        body: JSON.stringify({ input }),
      }
    ),
    { params: Promise.resolve({ formId: 'create-image:test-model' }) }
  );
}

it('rejects forged canvas execution tags on the ordinary forms endpoint before submission', async () => {
  const response = await manual({
    prompt: 'Scene',
    toolParams: {
      directorStoryId: 'story',
      directorCanvasNodeId: 'forged-node',
      directorCanvasInputRevision: 1,
    },
  });
  expect(response.status).toBe(400);
  expect(submit).not.toHaveBeenCalled();
});

it('manual and Agent submission send identical frozen references, prompt and revision', async () => {
  const input = {
    prompt: 'Scene',
    toolParams: {
      directorStoryId: 'story',
      directorShotId: 'shot',
      directorShotSpecRevisionId: 'forged',
      directorReferenceManifest: [],
    },
  };
  expect((await manual(input)).status).toBe(200);
  const manualInput = (submit.mock.calls[0] as unknown as [{ input: any }])[0]
    .input;
  submit.mockClear();
  const agent = await submitDirectorGeneration({
    userId,
    storyId: 'story',
    shotId: 'shot',
    tool: 'create-image',
    modelSlug: 'test-model',
    input: { prompt: 'Scene' },
    reserveCredits: 0,
  });
  expect(agent.ok).toBe(true);
  const agentInput = (submit.mock.calls[0] as unknown as [{ input: any }])[0]
    .input;
  expect(agentInput.imageUrls).toEqual(manualInput.imageUrls);
  expect(agentInput.prompt).toBe(manualInput.prompt);
  expect(agentInput.toolParams).toEqual(manualInput.toolParams);
  expect(agentInput.toolParams.directorShotSpecRevisionId).not.toBe('forged');
});

it('rejects detached and foreign references before either entry reaches paid submission', async () => {
  await testDb.delete(schema.directorStoryEntity);
  const response = await manual({
    prompt: 'Scene',
    toolParams: { directorStoryId: 'story', directorShotId: 'shot' },
  });
  expect(response.status).toBe(400);
  const agent = await submitDirectorGeneration({
    userId,
    storyId: 'story',
    shotId: 'shot',
    tool: 'create-image',
    modelSlug: 'test-model',
    input: { prompt: 'Scene' },
    reserveCredits: 0,
  });
  expect(agent).toMatchObject({ ok: false, error: 'invalid_input' });
  expect(submit).not.toHaveBeenCalled();
});

it('loads only executable reference-capable models and the exact saved shot inputs for the manual form', async () => {
  const response = await getFrameForm(new Request('http://localhost'), {
    params: Promise.resolve({ id: 'shot' }),
  });
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data.models.map((model: any) => model.slug)).toEqual(['compatible']);
  expect(data.references.map((ref: any) => ref.url)).toEqual([
    'https://media.test/actor.png',
  ]);
  expect(data.revision.spec.action).toBe('smiles');
  expect(submit).not.toHaveBeenCalled();
  userId = await seedUser(testDb);
  expect(
    (
      await getFrameForm(new Request('http://localhost'), {
        params: Promise.resolve({ id: 'shot' }),
      })
    ).status
  ).toBe(404);
});

it('rejects a form opened before a specification edit without paying or silently changing its inputs', async () => {
  const response = await getFrameForm(new Request('http://localhost'), {
    params: Promise.resolve({ id: 'shot' }),
  });
  const { data } = await response.json();
  await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: data.revision.id,
    spec: { ...data.revision.spec, action: 'turns away' },
  });
  const submitted = await manual({
    prompt: 'smiles',
    toolParams: {
      directorStoryId: 'story',
      directorShotId: 'shot',
      directorExpectedShotSpecRevisionId: data.revision.id,
    },
  });
  expect(submitted.status).toBe(409);
  expect((await submitted.json()).error.message).toContain(
    'Reopen the starting frame form'
  );
  expect(submit).not.toHaveBeenCalled();
});

it('reports an active production run before manual paid submission', async () => {
  activeProduction = true;
  const response = await manual({
    prompt: 'Scene',
    toolParams: { directorStoryId: 'story', directorShotId: 'shot' },
  });
  expect(response.status).toBe(409);
  expect((await response.json()).error).toMatchObject({
    code: 'conflict',
    details: { reason: 'DIRECTOR_PRODUCTION_ACTIVE' },
  });
  expect(submit).not.toHaveBeenCalled();
});

it('keeps ordinary idempotency conflicts unchanged when there is no production run', async () => {
  submit.mockResolvedValueOnce({
    status: 409,
    body: { result: { outcome: 'conflict' } },
  } as never);
  const response = await manual({
    prompt: 'Scene',
    toolParams: { directorStoryId: 'story', directorShotId: 'shot' },
  });
  expect(response.status).toBe(409);
  expect((await response.json()).error.message).toBe(
    'Idempotency-Key already used with a different request'
  );
});

it('explains the kernel conflict when production starts during manual submission', async () => {
  submit.mockImplementationOnce(async () => {
    activeProduction = true;
    return { status: 409, body: { result: { outcome: 'conflict' } } } as never;
  });
  const response = await manual({
    prompt: 'Scene',
    toolParams: { directorStoryId: 'story', directorShotId: 'shot' },
  });
  expect(response.status).toBe(409);
  expect((await response.json()).error.message).toContain(
    'Cancel the run before generating manually'
  );
  expect(submit).toHaveBeenCalledOnce();
});
