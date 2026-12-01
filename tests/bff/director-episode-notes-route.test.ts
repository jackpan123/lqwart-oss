import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  patch: vi.fn(),
  rename: vi.fn(),
  renderLock: vi.fn(),
}));
vi.mock('@/shared/models/user', () => ({ getSignUser: mocks.user }));
vi.mock('@/shared/models/director', () => ({
  getDirectorStory: vi.fn(),
  patchDirectorStoryEpisodeNotes: mocks.patch,
  renameDirectorStory: mocks.rename,
  patchDirectorStoryRenderLock: mocks.renderLock,
  DirectorEpisodeNotesConflictError: class extends Error {},
}));

const { PATCH } = await import('@/app/api/director/stories/[id]/route');
const { DirectorEpisodeNotesConflictError } = await import(
  '@/shared/models/director'
);
const story = {
  id: 'ep1',
  projectId: 'p1',
  title: 'Episode 1',
  brief: '',
  episodeNo: 1,
  seasonNo: 1,
  recapText: 'Updated',
  cliffhangerText: null,
  createdAt: 1,
  updatedAt: 2,
};
const expectedNotes = { recapText: null, cliffhangerText: null };
const patch = (body: unknown) =>
  PATCH(
    new Request('https://example.com/api/director/stories/ep1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: 'ep1' }) }
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: 'owner' });
  mocks.patch.mockResolvedValue(story);
});

describe('guarded episode continuity PATCH', () => {
  it('forwards the baseline and only supplied note fields to the owned update', async () => {
    const response = await patch({ recapText: 'Updated', expectedNotes });
    expect(response.status).toBe(200);
    expect(mocks.patch).toHaveBeenCalledWith('owner', 'ep1', {
      recapText: 'Updated',
      cliffhangerText: undefined,
      expectedNotes,
    });
  });

  it('returns a structured 409 for a concurrent update', async () => {
    mocks.patch.mockRejectedValueOnce(
      new DirectorEpisodeNotesConflictError()
    );
    const response = await patch({ recapText: 'Updated', expectedNotes });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      success: false,
      error: { code: 'conflict' },
    });
  });

  it('rejects mixed guarded writes before changing titles or render settings', async () => {
    const response = await patch({
      title: 'New title',
      recapText: 'Updated',
      expectedNotes,
    });
    expect(response.status).toBe(400);
    expect(mocks.rename).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.renderLock).not.toHaveBeenCalled();
  });

  it('requires sign-in and rejects an empty or invalid guarded patch', async () => {
    expect((await patch({ expectedNotes })).status).toBe(400);
    expect(
      (
        await patch({
          recapText: 'Updated',
          expectedNotes: { recapText: null },
        })
      ).status
    ).toBe(400);
    mocks.user.mockResolvedValueOnce(null);
    expect((await patch({ recapText: 'Updated' })).status).toBe(401);
    expect(mocks.patch).not.toHaveBeenCalled();
  });
});
