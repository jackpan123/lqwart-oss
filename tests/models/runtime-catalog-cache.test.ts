/**
 * 快照的**缓存身份与失效**闸。
 *
 * 这份测试与加载器的查询行为无关(那在 runtime-catalog.test.ts),它只钉两件
 * 事,而这两件事一旦漂掉都**不会报错**,只会安静地发旧数据:
 *
 *      标签一全局一专属(改一条路由能一把打掉全部,换一版定义只打掉那一版)。
 *      revalidate 60 是「运维改完最坏等 60 秒」的上限承诺。
 *   2. 失效必须用 `'max'` 档打标签 —— 少了它,已经发出去的边缘缓存不会被清,
 *      管理面上「保存成功」而线上还是旧价。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * vi.mock 工厂会被提升到文件顶部,直接闭包引用下面声明的 const 会撞 TDZ;
 * 捕获数组必须走 vi.hoisted。
 */
const { unstableCacheCalls } = vi.hoisted(() => ({
  unstableCacheCalls: [] as Array<{ keys: unknown; options: unknown }>,
}));

vi.mock('next/cache', () => ({
  unstable_cache: <T>(fn: T, keys: unknown, options: unknown) => {
    unstableCacheCalls.push({ keys, options });
    return fn;
  },
  revalidateTag: vi.fn(),
}));
/** 本文件一次库都不该查:碰到 db() 就说明缓存包错了层。 */
vi.mock('@/core/db', () => ({
  db: () => {
    throw new Error('runtime-catalog cache test must not touch the database');
  },
}));

const { invalidateRuntimeCatalog, RUNTIME_CATALOG_TAG } = await import(
  '@/shared/models/runtime-catalog'
);
const { revalidateTag } = await import('next/cache');
const mockRevalidateTag = vi.mocked(revalidateTag);

beforeEach(() => {
  mockRevalidateTag.mockReset();
});

describe('runtime catalog cache entry', () => {
  it('caches create-video for 60s under the global and the version-scoped tag', () => {
    expect(unstableCacheCalls).toHaveLength(1);
    const [{ keys, options: unstableCacheOptions }] = unstableCacheCalls;

    expect(keys).toEqual([
      'runtime-catalog',
      'create-video',
      'pilot-v1',
    ]);
    expect(unstableCacheOptions).toEqual({
      revalidate: 60,
      tags: [
        'runtime-catalog',
        'runtime-catalog:create-video:pilot-v1',
      ],
    });
  });
});

describe('invalidateRuntimeCatalog', () => {
  it('exports the global tag used by every registry mutation', () => {
    expect(RUNTIME_CATALOG_TAG).toBe('runtime-catalog');
  });

  it('busts only the global tag when no tool is named', () => {
    invalidateRuntimeCatalog();

    expect(mockRevalidateTag).toHaveBeenCalledTimes(1);
    expect(mockRevalidateTag).toHaveBeenCalledWith('runtime-catalog', 'max');
  });

  it('also busts the tool/definition tag when a tool is named', () => {
    invalidateRuntimeCatalog('create-video');

    expect(mockRevalidateTag).toHaveBeenCalledTimes(2);
    expect(mockRevalidateTag).toHaveBeenNthCalledWith(
      1,
      'runtime-catalog',
      'max'
    );
    expect(mockRevalidateTag).toHaveBeenNthCalledWith(
      2,
      'runtime-catalog:create-video:pilot-v1',
      'max'
    );
  });
});
