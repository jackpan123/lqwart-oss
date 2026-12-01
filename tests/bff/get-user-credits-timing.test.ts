import { beforeEach, describe, expect, it, vi } from 'vitest';

const getActiveOwner = vi.fn();

vi.mock('@/shared/models/user', () => ({
  getActiveOwner: () => getActiveOwner(),
}));
vi.mock('@/shared/models/credit', () => ({
  getRemainingCredits: vi.fn(async () => 100),
  getHeldCredits: vi.fn(async () => 30),
}));

const { POST } = await import('@/app/api/user/get-user-credits/route');

const call = () =>
  POST(new Request('http://x/api/user/get-user-credits', { method: 'POST' }));

beforeEach(() => getActiveOwner.mockReset());

describe('get-user-credits Server-Timing', () => {
  it('登录:响应头含分段,响应体同形', async () => {
    getActiveOwner.mockResolvedValue({ ownerType: 'user', ownerId: 'u1' });
    const res = await call();
    const header = res.headers.get('Server-Timing') ?? '';
    for (const name of ['balance', 'held', 'total']) {
      expect(header).toMatch(new RegExp(`${name};dur=\\d+(\\.\\d+)?`));
    }
    expect((await res.json()).data).toEqual({
      remainingCredits: 70,
      balanceCredits: 100,
      heldCredits: 30,
      availableCredits: 70,
    });
  });

  it('未登录:照旧 no auth', async () => {
    getActiveOwner.mockResolvedValue(null);
    const res = await call();
    const body = await res.json();
    expect(body.code).toBe(-1);
    expect(body.message).toBe('no auth, please sign in');
  });
});
