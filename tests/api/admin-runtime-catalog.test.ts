/**
 * 管理面 × 快照失效的接线闸。
 *
 * 快照缓存 60 秒,而供应商路由/覆盖是**运维实时改**的东西:少打一次失效,
 * 管理面回「保存成功」而线上继续按旧判定摆卡 —— 没有报错、没有日志,只有用户
 * 点了一个内核会拒的模型。所以这里逐条钉:
 *
 *   - 每一条**写成功**的分支恰好失效一次(set-enabled / set-priority /
 *     upsert / delete / 覆盖 upsert / 覆盖 delete);
 *   - 校验没过、或写本身抛了的分支**绝不**失效(没写就没有旧数据要清);
 *   - 失效本身抛了必须把整个响应变成错误 —— 「写成功但缓存没清」如果回 ok,
 *     运维就会以为新配置已经生效,那比写失败更危险;
 *   - 新的 revalidate 端点走与其他管理端点同一套 auth/RBAC。
 *
 * 行为(那些有自己的测试)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  deleteModelRoute,
  deleteToolOverride,
  setRouteEnabled,
  setRoutePriority,
  upsertModelRoute,
  upsertToolOverride,
} from '@/shared/models/provider-admin';
import { invalidateRuntimeCatalog } from '@/shared/models/runtime-catalog';
import { getUserInfo } from '@/shared/models/user';
import { hasPermission } from '@/shared/services/rbac';

/**
 * `@/core/rbac`(PERMISSIONS 常量的真源)会顺带把 next-intl 的 createNavigation
 * 拖进来,而它的 ESM 在 node 下解析不到 `next/navigation`。桩掉这一个导航导出,
 * 权限常量本身仍取真值 —— 换成整个 mock `@/core/rbac`,「路由查错了权限码」
 * 这类 bug 就再也测不出来。
 */
vi.mock('@/core/i18n/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/shared/models/user', () => ({
  getUserInfo: vi.fn(),
  // `@/core/rbac/permission` 从同一模块取它,ESM 链接期就要有这个名字。
  getSignUser: vi.fn(),
}));
vi.mock('@/shared/services/rbac', () => ({
  hasPermission: vi.fn(),
  hasAllPermissions: vi.fn(),
  hasAnyPermission: vi.fn(),
  hasAnyRole: vi.fn(),
  hasRole: vi.fn(),
}));
vi.mock('@/shared/models/provider-admin', () => ({
  setRouteEnabled: vi.fn(),
  setRoutePriority: vi.fn(),
  upsertModelRoute: vi.fn(),
  deleteModelRoute: vi.fn(),
  upsertToolOverride: vi.fn(),
  deleteToolOverride: vi.fn(),
}));
vi.mock('@/shared/models/runtime-catalog', () => ({
  RUNTIME_CATALOG_TAG: 'runtime-catalog',
  invalidateRuntimeCatalog: vi.fn(),
}));

const { PATCH: routesPatch } = await import(
  '@/app/api/admin/providers/routes/route'
);
const { POST: overridesPost, DELETE: overridesDelete } = await import(
  '@/app/api/admin/providers/overrides/route'
);
const { POST: revalidatePost } = await import(
  '@/app/api/admin/runtime-catalog/revalidate/route'
);

const mockGetUserInfo = vi.mocked(getUserInfo);
const mockHasPermission = vi.mocked(hasPermission);
const mockInvalidate = vi.mocked(invalidateRuntimeCatalog);

type Payload = { code: number; message: string; data?: unknown };

function postRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function patchRequest(body: unknown): Request {
  return new Request('http://test/api/admin/providers/routes', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function read(response: Response): Promise<Payload> {
  return (await response.json()) as Payload;
}

beforeEach(() => {
  /*
   * 一半用例**故意**让写或失效抛错,而路由按设计会 console.error 出去。留着
   * 会让一份全绿的输出里满屏栈,真正的报错反而被淹掉;这里只桩掉这一个方法
   * (restoreMocks 会在下个用例前还原)。
   */
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mockGetUserInfo.mockResolvedValue({ id: 'admin-1' } as never);
  mockHasPermission.mockResolvedValue(true);
  vi.mocked(setRouteEnabled).mockResolvedValue(undefined);
  vi.mocked(setRoutePriority).mockResolvedValue(undefined);
  vi.mocked(upsertModelRoute).mockResolvedValue('fal:some/model');
  vi.mocked(deleteModelRoute).mockResolvedValue(undefined);
  vi.mocked(upsertToolOverride).mockResolvedValue(undefined);
  vi.mocked(deleteToolOverride).mockResolvedValue(undefined);
  mockInvalidate.mockImplementation(() => undefined);
});

/* ------------------------------------------------------------------ *
 * POST /api/admin/runtime-catalog/revalidate
 * ------------------------------------------------------------------ */

describe('POST /api/admin/runtime-catalog/revalidate', () => {
  const url = 'http://test/api/admin/runtime-catalog/revalidate';

  it('refuses an anonymous caller', async () => {
    mockGetUserInfo.mockResolvedValue(undefined as never);

    const payload = await read(await revalidatePost(postRequest(url, {})));

    expect(payload.code).toBe(-1);
    expect(payload.message).toBe('no auth, please sign in');
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('refuses a caller without providers.write', async () => {
    mockHasPermission.mockResolvedValue(false);

    const payload = await read(await revalidatePost(postRequest(url, {})));

    expect(payload.code).toBe(-1);
    expect(payload.message).toBe('permission denied');
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('busts the global tag when no tool is named', async () => {
    const payload = await read(await revalidatePost(postRequest(url, {})));

    expect(payload.code).toBe(0);
    expect(payload.data).toEqual({ ok: true, toolId: null });
    // 与其他管理端点同一把钥匙(真常量,不是测试里抄的字符串)。
    expect(mockHasPermission).toHaveBeenCalledWith(
      'admin-1',
      'admin.providers.write'
    );
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
    expect(mockInvalidate).toHaveBeenCalledWith(undefined);
  });

  it('busts the tool tag when create-video is named', async () => {
    const payload = await read(
      await revalidatePost(postRequest(url, { toolId: 'create-video' }))
    );

    expect(payload.code).toBe(0);
    expect(payload.data).toEqual({ ok: true, toolId: 'create-video' });
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
    expect(mockInvalidate).toHaveBeenCalledWith('create-video');
  });

  it('rejects a tool id that has no compiled definition', async () => {
    const payload = await read(
      await revalidatePost(postRequest(url, { toolId: 'create-image' }))
    );

    expect(payload.code).toBe(-1);
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('reports an error when invalidation throws', async () => {
    mockInvalidate.mockImplementation(() => {
      throw new Error('revalidateTag exploded');
    });

    const payload = await read(await revalidatePost(postRequest(url, {})));

    expect(payload.code).toBe(-1);
  });
});

/* ------------------------------------------------------------------ *
 * PATCH /api/admin/providers/routes
 * ------------------------------------------------------------------ */

describe('PATCH /api/admin/providers/routes invalidation', () => {
  const successes: Array<[string, Record<string, unknown>]> = [
    ['set-enabled', { action: 'set-enabled', id: 'r1', enabled: false }],
    ['set-priority', { action: 'set-priority', id: 'r1', priority: 10 }],
    [
      'upsert',
      {
        action: 'upsert',
        canonicalModelId: 'seedance-2.0',
        providerSlug: 'fal',
        providerModelId: 'bytedance/seedance-2.0/text-to-video',
        priority: 50,
      },
    ],
    ['delete', { action: 'delete', id: 'r1' }],
  ];

  it.each(successes)(
    'invalidates exactly once after %s',
    async (_name, body) => {
      const payload = await read(await routesPatch(patchRequest(body)));

      expect(payload.code).toBe(0);
      expect(mockInvalidate).toHaveBeenCalledTimes(1);
      expect(mockInvalidate).toHaveBeenCalledWith();
    }
  );

  it('does not invalidate when validation rejects the mutation', async () => {
    const payload = await read(
      await routesPatch(patchRequest({ action: 'set-enabled', id: 'r1' }))
    );

    expect(payload.code).toBe(-1);
    expect(setRouteEnabled).not.toHaveBeenCalled();
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('does not invalidate when the unknown action falls through', async () => {
    const payload = await read(
      await routesPatch(patchRequest({ action: 'nope' }))
    );

    expect(payload.code).toBe(-1);
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('does not invalidate when the write itself fails', async () => {
    vi.mocked(setRoutePriority).mockRejectedValue(new Error('db down'));

    const payload = await read(
      await routesPatch(
        patchRequest({ action: 'set-priority', id: 'r1', priority: 10 })
      )
    );

    expect(payload.code).toBe(-1);
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('turns a failed invalidation into an error response', async () => {
    mockInvalidate.mockImplementation(() => {
      throw new Error('revalidateTag exploded');
    });

    const payload = await read(
      await routesPatch(
        patchRequest({ action: 'set-enabled', id: 'r1', enabled: true })
      )
    );

    expect(payload.code).toBe(-1);
    expect(setRouteEnabled).toHaveBeenCalledTimes(1);
  });

  it('does not invalidate for a caller without permission', async () => {
    mockHasPermission.mockResolvedValue(false);

    const payload = await read(
      await routesPatch(
        patchRequest({ action: 'set-enabled', id: 'r1', enabled: true })
      )
    );

    expect(payload.code).toBe(-1);
    expect(setRouteEnabled).not.toHaveBeenCalled();
    expect(mockInvalidate).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ *
 * POST / DELETE /api/admin/providers/overrides
 * ------------------------------------------------------------------ */

describe('provider override invalidation', () => {
  const url = 'http://test/api/admin/providers/overrides';

  it('invalidates exactly once after an override upsert', async () => {
    const payload = await read(
      await overridesPost(
        postRequest(url, {
          toolSlug: 'create-video',
          canonicalModelId: 'seedance-2.0',
          providerSlug: 'fal',
        })
      )
    );

    expect(payload.code).toBe(0);
    expect(upsertToolOverride).toHaveBeenCalledTimes(1);
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
    expect(mockInvalidate).toHaveBeenCalledWith();
  });

  it('does not invalidate when the override payload is incomplete', async () => {
    const payload = await read(
      await overridesPost(postRequest(url, { toolSlug: 'create-video' }))
    );

    expect(payload.code).toBe(-1);
    expect(upsertToolOverride).not.toHaveBeenCalled();
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('does not invalidate when the override upsert throws', async () => {
    vi.mocked(upsertToolOverride).mockRejectedValue(new Error('db down'));

    const payload = await read(
      await overridesPost(
        postRequest(url, {
          toolSlug: 'create-video',
          canonicalModelId: 'seedance-2.0',
          providerSlug: 'fal',
        })
      )
    );

    expect(payload.code).toBe(-1);
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('turns a failed invalidation into an error response on upsert', async () => {
    mockInvalidate.mockImplementation(() => {
      throw new Error('revalidateTag exploded');
    });

    const payload = await read(
      await overridesPost(
        postRequest(url, {
          toolSlug: 'create-video',
          canonicalModelId: 'seedance-2.0',
          providerSlug: 'fal',
        })
      )
    );

    expect(payload.code).toBe(-1);
    expect(upsertToolOverride).toHaveBeenCalledTimes(1);
  });

  it('invalidates exactly once after an override delete', async () => {
    const payload = await read(
      await overridesDelete(
        new Request(`${url}?id=ovr-1`, { method: 'DELETE' })
      )
    );

    expect(payload.code).toBe(0);
    expect(deleteToolOverride).toHaveBeenCalledWith('ovr-1');
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
    expect(mockInvalidate).toHaveBeenCalledWith();
  });

  it('does not invalidate when the delete has no id', async () => {
    const payload = await read(
      await overridesDelete(new Request(url, { method: 'DELETE' }))
    );

    expect(payload.code).toBe(-1);
    expect(deleteToolOverride).not.toHaveBeenCalled();
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('turns a failed invalidation into an error response on delete', async () => {
    mockInvalidate.mockImplementation(() => {
      throw new Error('revalidateTag exploded');
    });

    const payload = await read(
      await overridesDelete(
        new Request(`${url}?id=ovr-1`, { method: 'DELETE' })
      )
    );

    expect(payload.code).toBe(-1);
    expect(deleteToolOverride).toHaveBeenCalledTimes(1);
  });
});
