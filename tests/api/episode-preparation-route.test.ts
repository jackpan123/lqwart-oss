import { beforeEach, expect, it, vi } from 'vitest';

const {
  recast,
  reconcile,
  recover,
  repairCostume,
  saveVersion,
  startVersion,
  discardVersion,
  dispatch,
} = vi.hoisted(() => ({
  recast: vi.fn(async (_userId: string, _storyId: string, _body: unknown) => ({
    id: 'dep_1',
    state: 'preparing',
  })),
  reconcile: vi.fn(
    async (_userId: string, _storyId: string, _hash: string) => ({
      row: { id: 'dep_1', state: 'failed' },
      reconciled: 2,
    })
  ),
  recover: vi.fn(
    async (
      _userId: string,
      _storyId: string,
      _hash: string,
      _revision: number
    ) => ({
      row: { id: 'dep_1', state: 'preparing' },
      recovery: {
        status: 'retry_authorized',
        recovered: [],
        authorized: ['gu:0:primary'],
        blocked: [],
        message:
          'Keeping the current candidates. The visual review will run once more within the saved limit.',
      },
    })
  ),
  repairCostume: vi.fn(
    async (
      _userId: string,
      _storyId: string,
      _body: {
        expectedHash: string;
        expectedRevision: number;
        entityKey: string;
        appearanceKey: string;
      }
    ) => ({
      row: { id: 'dep_1', state: 'preparing' },
      repair: {
        status: 'authorized',
        message:
          'Repairing this look with a new image (attempt 1 of 2). The selected face, other looks and all earlier costs are kept.',
        entityKey: 'gu',
        appearanceKey: 'dress',
        attempt: 1,
        maxAttempts: 2,
      },
    })
  ),
  saveVersion: vi.fn(
    async (
      _userId: string,
      _storyId: string,
      _body: {
        expectedHash: string;
        expectedRevision: number;
        expectedVersion: number;
        entityKey: string;
        appearanceKey: string;
        brief: string;
        identity: {
          candidateIndex: number;
          jobId: string;
          url: string;
        };
        requestId: string;
      }
    ) => ({
      row: { id: 'dep_1', state: 'failed' },
      costumeVersion: {
        status: 'draft_saved',
        entityKey: 'gu',
        appearanceKey: 'dress',
        version: 2,
        previousVersion: 1,
        allowance: 2,
        used: 0,
        brief: _body.brief,
        message:
          'Costume version 2 saved as a draft. Saving did not generate, submit or charge.',
      },
    })
  ),
  startVersion: vi.fn(
    async (
      _userId: string,
      _storyId: string,
      _body: {
        expectedHash: string;
        expectedRevision: number;
        entityKey: string;
        appearanceKey: string;
        version: number;
        draftRequestId: string;
        identity: {
          candidateIndex: number;
          jobId: string;
          url: string;
        };
        requestId: string;
      }
    ) => ({
      row: { id: 'dep_1', state: 'preparing' },
      costumeVersion: {
        status: 'started',
        entityKey: 'gu',
        appearanceKey: 'dress',
        version: _body.version,
        previousVersion: 1,
        allowance: 2,
        used: 0,
        brief: 'cream dress',
        started: true,
        message: 'Costume version 2 started.',
      },
    })
  ),
  discardVersion: vi.fn(
    async (
      _userId: string,
      _storyId: string,
      _body: {
        expectedHash: string;
        expectedRevision: number;
        entityKey: string;
        appearanceKey: string;
        version: number;
        draftRequestId: string;
      }
    ) => ({
      row: { id: 'dep_1', state: 'failed' },
      costumeVersion: {
        status: 'discarded',
        entityKey: 'gu',
        appearanceKey: 'dress',
        version: _body.version,
        allowance: 2,
        used: 2,
        message: 'Look version draft discarded.',
      },
    })
  ),
  dispatch: vi.fn(async () => true),
}));
vi.mock('@/shared/models/user', () => ({
  getSignUser: async () => ({ id: 'user-1' }),
}));
vi.mock('@/shared/models/director-reference-recast', () => ({
  requestEpisodeReferenceRecast: recast,
  reconcileEpisodeReviews: reconcile,
  recoverEpisodeReferenceReviews: recover,
  authorizeEpisodeCostumeRework: repairCostume,
  saveEpisodeCostumeVersion: saveVersion,
  startEpisodeCostumeVersion: startVersion,
  discardEpisodeCostumeVersion: discardVersion,
}));
vi.mock('@/shared/lib/platform-client', () => ({
  dispatchEpisodePreparation: dispatch,
}));
vi.mock('@/core/db', () => ({ db: () => ({}) }));

const { PATCH } = await import(
  '@/app/api/director/stories/[id]/episode-preparation/route'
);

const context = { params: Promise.resolve({ id: 'story-1' }) };
const request = (body: unknown) =>
  new Request(
    'http://localhost/api/director/stories/story-1/episode-preparation',
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }
  );

const recastBody = {
  action: 'recast_character',
  schemaVersion: 1,
  requestId: 'api-request-1',
  expectedHash: 'h'.repeat(16),
  characters: [
    {
      entityKey: 'lead',
      referenceUrls: ['https://media.test/face.png'],
      styleBrief: 'adult lead',
      candidateCount: 3,
    },
  ],
  production: {
    imageModelSlug: 'seedream-5.0-pro',
    videoModelSlug: 'seedance-2.5',
    resolution: '720p',
  },
  ignoreMe: 'untrusted',
};

beforeEach(() => {
  recast.mockClear();
  reconcile.mockClear();
  recover.mockClear();
  repairCostume.mockClear();
  saveVersion.mockClear();
  startVersion.mockClear();
  discardVersion.mockClear();
  dispatch.mockClear();
});

it('forwards every allowed recast contract field and drops untrusted extras', async () => {
  const response = await PATCH(request(recastBody), context);
  expect(response.status).toBe(200);
  expect(recast).toHaveBeenCalledWith('user-1', 'story-1', {
    schemaVersion: 1,
    requestId: 'api-request-1',
    expectedHash: 'h'.repeat(16),
    characters: recastBody.characters,
    production: recastBody.production,
  });
  const forwarded = recast.mock.calls[0][2] as Record<string, unknown>;
  expect(forwarded).not.toHaveProperty('action');
  expect(forwarded).not.toHaveProperty('ignoreMe');
  expect(dispatch).not.toHaveBeenCalled();
});

it('keeps the same request id on a network replay', async () => {
  await PATCH(request(recastBody), context);
  await PATCH(request(recastBody), context);
  expect(recast).toHaveBeenCalledTimes(2);
  expect(recast.mock.calls[0][2]).toEqual(recast.mock.calls[1][2]);
});

it('forwards the read-only reconcile action with the saved hash', async () => {
  const response = await PATCH(
    request({ action: 'reconcile_reviews', expectedHash: 'h'.repeat(16) }),
    context
  );
  expect(response.status).toBe(200);
  expect(reconcile).toHaveBeenCalledWith('user-1', 'story-1', 'h'.repeat(16));
  const body = await response.json();
  expect(body.data).toMatchObject({ id: 'dep_1', reconciled: 2 });
});

it('forwards the recovery action with hash and current recast revision', async () => {
  const response = await PATCH(
    request({
      action: 'recover_reviews',
      expectedHash: 'h'.repeat(64),
      expectedRevision: 2,
    }),
    context
  );
  expect(response.status).toBe(200);
  expect(recover).toHaveBeenCalledWith('user-1', 'story-1', 'h'.repeat(64), 2);
  const body = await response.json();
  expect(body.data).toMatchObject({
    id: 'dep_1',
    state: 'preparing',
    recovery: { status: 'retry_authorized' },
  });
});

it('rejects recovery without a valid current recast revision', async () => {
  for (const expectedRevision of [undefined, 0, -1, 1.5, '2']) {
    const response = await PATCH(
      request({
        action: 'recover_reviews',
        expectedHash: 'h'.repeat(64),
        expectedRevision,
      }),
      context
    );
    expect(response.status, String(expectedRevision)).toBe(400);
  }
  expect(recover).not.toHaveBeenCalled();
});

it('forwards the native costume repair action with hash, revision and look', async () => {
  const response = await PATCH(
    request({
      action: 'repair_costume',
      expectedHash: 'h'.repeat(64),
      expectedRevision: 2,
      entityKey: 'gu',
      appearanceKey: 'dress',
      ignoreMe: 'untrusted',
    }),
    context
  );
  expect(response.status).toBe(200);
  expect(repairCostume).toHaveBeenCalledWith('user-1', 'story-1', {
    expectedHash: 'h'.repeat(64),
    expectedRevision: 2,
    entityKey: 'gu',
    appearanceKey: 'dress',
  });
  const body = await response.json();
  expect(body.data).toMatchObject({
    id: 'dep_1',
    state: 'preparing',
    costumeRework: {
      status: 'authorized',
      entityKey: 'gu',
      appearanceKey: 'dress',
      attempt: 1,
      maxAttempts: 2,
    },
  });
});

it('rejects costume repair without the current revision or look identity', async () => {
  for (const body of [
    { action: 'repair_costume' },
    {
      action: 'repair_costume',
      expectedHash: 'h'.repeat(64),
      expectedRevision: 0,
      entityKey: 'gu',
      appearanceKey: 'dress',
    },
    {
      action: 'repair_costume',
      expectedHash: 'h'.repeat(64),
      expectedRevision: '2',
      entityKey: 'gu',
      appearanceKey: 'dress',
    },
    {
      action: 'repair_costume',
      expectedHash: 'h'.repeat(64),
      expectedRevision: 2,
      entityKey: 'gu',
    },
  ]) {
    const response = await PATCH(request(body), context);
    expect(response.status).toBe(400);
  }
  expect(repairCostume).not.toHaveBeenCalled();
});

const versionIdentity = {
  candidateIndex: 1,
  jobId: 'selected-job',
  url: 'https://media.test/selected-face.png',
};
const versionHash = 'h'.repeat(64);
const versionBrief =
  'Opaque cream knee-length dress with a plain round neckline.';

it('forwards a costume version save and returns the draft without dispatching', async () => {
  const response = await PATCH(
    request({
      action: 'save_costume_version',
      requestId: 'save-version-2',
      expectedHash: versionHash,
      expectedRevision: 2,
      expectedVersion: 1,
      entityKey: 'gu',
      appearanceKey: 'dress',
      brief: versionBrief,
      identity: versionIdentity,
      ignoreMe: 'untrusted',
    }),
    context
  );
  expect(response.status).toBe(200);
  expect(saveVersion).toHaveBeenCalledWith('user-1', 'story-1', {
    requestId: 'save-version-2',
    expectedHash: versionHash,
    expectedRevision: 2,
    expectedVersion: 1,
    entityKey: 'gu',
    appearanceKey: 'dress',
    brief: versionBrief,
    identity: versionIdentity,
  });
  expect(dispatch).not.toHaveBeenCalled();
  const body = await response.json();
  expect(body.data).toMatchObject({
    id: 'dep_1',
    state: 'failed',
    costumeVersion: { status: 'draft_saved', version: 2, used: 0 },
  });
});

it('forwards an explicit costume version start with the exact draft id', async () => {
  const response = await PATCH(
    request({
      action: 'start_costume_version',
      requestId: 'start-version-2',
      expectedHash: versionHash,
      expectedRevision: 2,
      entityKey: 'gu',
      appearanceKey: 'dress',
      version: 2,
      draftRequestId: 'save-version-2',
      identity: versionIdentity,
    }),
    context
  );
  expect(response.status).toBe(200);
  expect(startVersion).toHaveBeenCalledWith('user-1', 'story-1', {
    requestId: 'start-version-2',
    expectedHash: versionHash,
    expectedRevision: 2,
    entityKey: 'gu',
    appearanceKey: 'dress',
    version: 2,
    draftRequestId: 'save-version-2',
    identity: versionIdentity,
  });
  expect(dispatch).not.toHaveBeenCalled();
  const body = await response.json();
  expect(body.data).toMatchObject({
    state: 'preparing',
    costumeVersion: { status: 'started', version: 2 },
  });
});

it('forwards a draft discard without dispatching or generating', async () => {
  const response = await PATCH(
    request({
      action: 'discard_costume_version',
      expectedHash: versionHash,
      expectedRevision: 2,
      entityKey: 'gu',
      appearanceKey: 'dress',
      version: 2,
      draftRequestId: 'save-version-2',
    }),
    context
  );
  expect(response.status).toBe(200);
  expect(discardVersion).toHaveBeenCalledWith('user-1', 'story-1', {
    expectedHash: versionHash,
    expectedRevision: 2,
    entityKey: 'gu',
    appearanceKey: 'dress',
    version: 2,
    draftRequestId: 'save-version-2',
  });
  expect(dispatch).not.toHaveBeenCalled();
});

it('rejects costume version actions without the exact draft/content identity', async () => {
  const bodies: unknown[] = [
    { action: 'save_costume_version' },
    {
      action: 'save_costume_version',
      requestId: 'save-version-2',
      expectedHash: versionHash,
      expectedRevision: 2,
      expectedVersion: 1,
      entityKey: 'gu',
      appearanceKey: 'dress',
      brief: 'short',
      identity: versionIdentity,
    },
    {
      action: 'save_costume_version',
      requestId: 'save-version-2',
      expectedHash: versionHash,
      expectedRevision: 2,
      expectedVersion: 1,
      entityKey: 'gu',
      appearanceKey: 'dress',
      brief: versionBrief,
      identity: { candidateIndex: 1, jobId: 'selected-job' },
    },
    {
      action: 'start_costume_version',
      requestId: 'start-version-2',
      expectedHash: versionHash,
      expectedRevision: 2,
      entityKey: 'gu',
      appearanceKey: 'dress',
      version: 2,
      identity: versionIdentity,
    },
    {
      action: 'discard_costume_version',
      expectedHash: versionHash,
      expectedRevision: 2,
      entityKey: 'gu',
      appearanceKey: 'dress',
      version: 2,
    },
  ];
  for (const body of bodies) {
    const response = await PATCH(request(body), context);
    expect(response.status).toBe(400);
  }
  expect(saveVersion).not.toHaveBeenCalled();
  expect(startVersion).not.toHaveBeenCalled();
  expect(discardVersion).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
});
