import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  list: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@/shared/models/user', () => ({ getSignUser: mocks.user }));
vi.mock('@/shared/models/director-personal-presets', () => ({
  listDirectorPersonalPresets: mocks.list,
  saveDirectorPersonalPreset: mocks.save,
  deleteDirectorPersonalPreset: mocks.remove,
}));
const { GET, POST, DELETE } = await import('@/app/api/director/presets/route');
const request = (body: unknown) =>
  new Request('http://x/api/director/presets', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: 'owner' });
  mocks.list.mockResolvedValue([]);
});
describe('private preset API', () => {
  it('requires authentication for every operation', async () => {
    mocks.user.mockResolvedValue(null);
    for (const response of [
      await GET(),
      await POST(request({})),
      await DELETE(request({})),
    ])
      expect(response.status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('binds writes to the signed-in owner and validates content', async () => {
    const input = {
      kind: 'skill',
      title: '连续镜头',
      content: '读原剧本',
      userId: 'victim',
    };
    mocks.save.mockResolvedValue({ id: 'saved' });
    expect((await POST(request(input))).status).toBe(200);
    expect(mocks.save).toHaveBeenCalledWith(
      'owner',
      {
        kind: 'skill',
        title: '连续镜头',
        description: '',
        content: '读原剧本',
      },
      undefined
    );
    expect((await POST(request({ ...input, content: '' }))).status).toBe(400);
    expect(
      (
        await POST(
          request({ ...input, kind: 'template', content: 'a'.repeat(4001) })
        )
      ).status
    ).toBe(400);
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });
  it('does not recreate an unavailable preset when editing its id', async () => {
    mocks.save.mockResolvedValue(null);
    expect(
      (
        await POST(
          request({
            id: 'foreign',
            kind: 'skill',
            title: 'name',
            content: 'text',
          })
        )
      ).status
    ).toBe(404);
  });
});
