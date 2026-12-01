import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  get: vi.fn(),
  ensure: vi.fn(),
  events: vi.fn(),
  rewind: vi.fn(),
}));
vi.mock('@/shared/models/user', () => ({ getSignUser: mocks.user }));
vi.mock('@/shared/models/director-agent', () => ({
  getDirectorAgentSessionById: mocks.get,
  ensureDirectorAgentSession: mocks.ensure,
  listDirectorAgentEvents: mocks.events,
  rewindDirectorAgentSession: mocks.rewind,
}));
vi.mock('@/shared/models/director-agent-turn', () => ({
  getDirectorAgentConfig: vi.fn(async () => ({ configured: true })),
}));
const { GET } = await import('@/app/api/director/stories/[id]/agent/route');
const { POST } = await import(
  '@/app/api/director/stories/[id]/agent/rewind/route'
);
const context = { params: Promise.resolve({ id: 'story' }) };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: 'owner' });
});
it.each(['other-story', 'ended'])(
  'refuses a foreign-story or ended selected conversation (%s)',
  async (kind) => {
    mocks.get.mockResolvedValue({
      id: 'selected',
      storyId: kind === 'other-story' ? 'other' : 'story',
      status: kind === 'ended' ? 'ended' : 'active',
    });
    expect(
      (
        await GET(
          new Request('https://example.com/api?sessionId=selected'),
          context
        )
      ).status
    ).toBe(400);
    expect(mocks.events).not.toHaveBeenCalled();
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(
      (
        await POST(
          new Request('https://example.com/api', {
            method: 'POST',
            body: JSON.stringify({ askId: 'card', sessionId: 'selected' }),
          }),
          context
        )
      ).status
    ).toBe(400);
    expect(mocks.rewind).not.toHaveBeenCalled();
  }
);
it('rewinds only the selected conversation without falling back to the primary', async () => {
  mocks.get.mockResolvedValue({
    id: 'selected',
    storyId: 'story',
    status: 'active',
  });
  mocks.rewind.mockResolvedValue({ outcome: 'ok', rewound: 2 });
  expect(
    (
      await POST(
        new Request('https://example.com/api', {
          method: 'POST',
          body: JSON.stringify({ askId: 'card', sessionId: 'selected' }),
        }),
        context
      )
    ).status
  ).toBe(200);
  expect(mocks.rewind).toHaveBeenCalledWith('owner', 'selected', 'card');
  expect(mocks.ensure).not.toHaveBeenCalled();
});
