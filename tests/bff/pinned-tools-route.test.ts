/**
 * 要证的是三态语义 —— 这是这张表用 JSON 列而不是关系表的全部理由,mock 掉
 * 模型层就等于没测:
 *   1. 从未定制:GET 回 `customized:false`(前端显示默认四件套);
 *   2. 首次写入物化默认集再应用修改:unpin 掉一个默认项 → 剩三项,而不是
 *      「表还是空的 → 下次 GET 又回落默认」的幻觉;
 *   3. **主动清空 ≠ 从未定制**:四项全 unpin 后 GET 必须回
 *      `{pinned:[], customized:true}`,不许回落默认。
 * 幂等(重放 N 次 ≡ 1 次)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_PINNED_TOOL_KEYS } from '@/shared/contracts/pinned-tools';
import { getSignUser } from '@/shared/models/user';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/models/user', () => ({
  getSignUser: vi.fn(async () => undefined),
}));

const { GET, POST } = await import('@/app/api/pinned-tools/route');

type SignUser = NonNullable<Awaited<ReturnType<typeof getSignUser>>>;
const mockGetSignUser = vi.mocked(getSignUser);

let userId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  mockGetSignUser.mockResolvedValue({ id: userId } as unknown as SignUser);
});

function postRequest(body: unknown): Request {
  return new Request('http://test/api/pinned-tools', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function readData(response: Response) {
  const payload = (await response.json()) as {
    success?: boolean;
    data?: { pinned: string[]; customized: boolean };
    error?: { code: string };
  };
  return payload;
}

describe('GET /api/pinned-tools', () => {
  it('未登录回 401 信封', async () => {
    mockGetSignUser.mockResolvedValue(undefined);
    const response = await GET();
    expect(response.status).toBe(401);
  });

  it('从未定制:customized:false + 空列表', async () => {
    const payload = await readData(await GET());
    expect(payload.data).toEqual({ pinned: [], customized: false });
  });
});

describe('POST /api/pinned-tools', () => {
  it('未登录回 401,坏 JSON 回 400,非法 key 回 400', async () => {
    mockGetSignUser.mockResolvedValue(undefined);
    expect(
      (await POST(postRequest({ toolKey: 'vfx', value: true }))).status
    ).toBe(401);

    mockGetSignUser.mockResolvedValue({ id: userId } as unknown as SignUser);
    expect((await POST(postRequest('{not json'))).status).toBe(400);
    expect(
      (await POST(postRequest({ toolKey: 'Bad/Key', value: true }))).status
    ).toBe(400);
    expect((await POST(postRequest({ toolKey: 'vfx' }))).status).toBe(400);
  });

  it('首次 pin 物化默认集,新钉的插头部', async () => {
    const payload = await readData(
      await POST(postRequest({ toolKey: 'smart-shot', value: true }))
    );
    expect(payload.data).toEqual({
      pinned: ['smart-shot', ...DEFAULT_PINNED_TOOL_KEYS],
      customized: true,
    });
  });

  it('首次 unpin 默认项:剩三项而不是空表幻觉', async () => {
    const payload = await readData(
      await POST(postRequest({ toolKey: 'motion-sync', value: false }))
    );
    expect(payload.data?.pinned).toEqual(
      DEFAULT_PINNED_TOOL_KEYS.filter((key) => key !== 'motion-sync')
    );

    // 随后的 GET 读到的是物化后的定制序列,不再是「未定制」。
    const after = await readData(await GET());
    expect(after.data?.customized).toBe(true);
    expect(after.data?.pinned).not.toContain('motion-sync');
  });

  it('主动清空后 GET 不回落默认(customized:true + 空列表)', async () => {
    for (const key of DEFAULT_PINNED_TOOL_KEYS) {
      await POST(postRequest({ toolKey: key, value: false }));
    }
    const payload = await readData(await GET());
    expect(payload.data).toEqual({ pinned: [], customized: true });
  });

  it('重复 pin 已在列的工具:提到最前,不产生重复项', async () => {
    // 用默认列表的**末位**当样本(挪动距离最远,最能暴露排序 bug);从常量取而
    // 不是写死键名 —— 2026-08-23 默认末位从 'edit-video' 改成 'modify-video',
    // 写死的那次就是靠 typecheck 才没静默漂过去。
    const last = DEFAULT_PINNED_TOOL_KEYS[DEFAULT_PINNED_TOOL_KEYS.length - 1];
    const payload = await readData(
      await POST(postRequest({ toolKey: last, value: true }))
    );
    expect(payload.data?.pinned).toEqual([
      last,
      ...DEFAULT_PINNED_TOOL_KEYS.filter((key) => key !== last),
    ]);
  });

  it('绝对目标态幂等:同一修改重放两次,结果一致且都 200', async () => {
    const first = await POST(postRequest({ toolKey: 'vfx', value: true }));
    const second = await POST(postRequest({ toolKey: 'vfx', value: true }));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const payload = await readData(second);
    expect(payload.data?.pinned.filter((key) => key === 'vfx')).toHaveLength(1);
    expect(payload.data?.pinned[0]).toBe('vfx');
  });
});
