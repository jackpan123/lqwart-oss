import { beforeEach, describe, expect, it, vi } from 'vitest';

const getActiveOwner = vi.fn();
const getCreditSummary = vi.fn();
const hasPermission = vi.fn();

vi.mock('@/shared/models/user', () => ({
  getUserInfo: vi.fn(async () => ({ id: 'u1', email: 'a@b.c' })),
  getActiveOwner: () => getActiveOwner(),
}));
vi.mock('@/shared/services/rbac', () => ({
  hasPermission: (...args: unknown[]) => hasPermission(...args),
}));
vi.mock('@/shared/models/credit', () => ({
  getCreditSummary: (owner: unknown) => getCreditSummary(owner),
}));

const { POST } = await import('@/app/api/user/get-user-info/route');

async function call() {
  const res = await POST(new Request('http://x/api/user/get-user-info', { method: 'POST' }));
  return { body: (await res.json()).data, timing: res.headers.get('server-timing') ?? '' };
}

beforeEach(() => {
  getActiveOwner.mockReset();
  getCreditSummary.mockReset();
  hasPermission.mockReset();
  hasPermission.mockResolvedValue(true);
  getCreditSummary.mockResolvedValue({ balanceCredits: 9, heldCredits: 4, availableCredits: 5 });
});

describe('get-user-info', () => {
  it('reads credits only after the active owner is known, and for that owner', async () => {
    let finishOwner!: (value: unknown) => void;
    getActiveOwner.mockReturnValueOnce(new Promise((resolve) => (finishOwner = resolve)));
    const pending = call();
    await vi.waitFor(() => expect(hasPermission).toHaveBeenCalled());
    expect(getCreditSummary).not.toHaveBeenCalled();

    const owner = { ownerType: 'organization', ownerId: 't1', role: 'member' };
    finishOwner(owner);
    const { body } = await pending;
    expect(getCreditSummary).toHaveBeenCalledWith(owner);
    expect(body.credits).toEqual({ remainingCredits: 5, balanceCredits: 9, heldCredits: 4, availableCredits: 5 });
    expect(body.activeOwner).toEqual(owner);
  });

  it('falls back to the personal ledger without a workspace and has no plan field', async () => {
    getActiveOwner.mockResolvedValue(null);
    const { body } = await call();
    expect(getCreditSummary).toHaveBeenCalledWith('u1');
    expect(body.isAdmin).toBe(true);
    expect('plan' in body).toBe(false);
  });

  it('reports read timings in Server-Timing', async () => {
    getActiveOwner.mockResolvedValue(null);
    const { timing } = await call();
    for (const step of ['user', 'owner_lookup', 'permissions', 'credits']) expect(timing).toContain(`${step};dur=`);
  });
});
