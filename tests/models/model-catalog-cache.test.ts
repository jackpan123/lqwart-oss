/**
 * 两个数字都跟着整仓 migrations_postgres 迁移链走(PGlite 真跑),不是手写常量:
 *   parity 30 = 装饰表 CREATE_MODEL_PRESENTATION 的 32 行里,DB 上有现行价 +
 *     唯一 t2i 路由的那些(juggernaut-xl / dynavision-xl 至今没进货,不上架);
 * 上一批是 29 / 26,2026-09-01 生效的迁移 0068(grok-imagine-image-2,#402)
 * 两边各 +1 —— 它不在 parity-only 名单里,所以 legacy 也吃得到。
 * 新迁移上架/下架模型时这三处必然一起动,别单改一处凑绿。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const previousFlag = process.env.CREATE_IMAGE_CATALOG_V2;

describe('fetchImageModelCatalog mode-keyed cache', () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ db: testDb } = await createKernelTestDb());
  });

  afterEach(() => {
    if (previousFlag === undefined) {
      delete process.env.CREATE_IMAGE_CATALOG_V2;
    } else {
      process.env.CREATE_IMAGE_CATALOG_V2 = previousFlag;
    }
  });

  it('defaults to the house presentation when the rollout variable is absent', async () => {
    delete process.env.CREATE_IMAGE_CATALOG_V2;
    const { fetchImageModelCatalog } = await import(
      '@/shared/models/model-catalog'
    );

    expect((await fetchImageModelCatalog()).createModels).toHaveLength(30);
  });

  it('does not serve a warm legacy entry after switching parity on', async () => {
    process.env.CREATE_IMAGE_CATALOG_V2 = '0';
    const { fetchImageModelCatalog } = await import(
      '@/shared/models/model-catalog'
    );
    expect((await fetchImageModelCatalog()).createModels).toHaveLength(27);

    process.env.CREATE_IMAGE_CATALOG_V2 = '1';
    expect((await fetchImageModelCatalog()).createModels).toHaveLength(30);
  });

  it('does not serve a warm parity entry after switching parity off', async () => {
    process.env.CREATE_IMAGE_CATALOG_V2 = '1';
    const { fetchImageModelCatalog } = await import(
      '@/shared/models/model-catalog'
    );
    expect((await fetchImageModelCatalog()).createModels).toHaveLength(30);

    process.env.CREATE_IMAGE_CATALOG_V2 = '0';
    expect((await fetchImageModelCatalog()).createModels).toHaveLength(27);
  });
});
