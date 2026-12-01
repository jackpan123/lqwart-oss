/**
 * `/api/version` —— Worker 那一面的「你是哪一版」。
 *
 * 这条路由是**公网无鉴权**的(三条部署面各有一条同款探针,运维要能在浏览器里
 * 直接打开对版本)。所以它的设计约束不是「返回什么有用」,而是「**只能**返回
 * 这四个键」:
 *
 * - `service` / `releaseSha` / `migrationJournalHash` / `definitionVersion`。
 *
 * 多一个键就是一次信息外泄的开口。这个仓库已经有过一次教训方向相同的事故:
 * 探针类接口最容易被顺手加字段(「顺便把 flag 也报出来吧」),而 flag 名单、
 * 灰度名单、供应商配没配,全都是暗发布期不该对公网讲的东西。因此这里按**精确
 * 键集**断言,而不是 `toMatchObject` —— 后者对「多了一个键」永远是绿的。
 *
 * 另外两件:值走构建期注入(next.config.mjs 的 `env`,没有 `NEXT_PUBLIC_`,所以
 * 不进客户端包),缺注入时是字面量 `unknown` 而不是崩;响应必须 `no-store` ——
 * 一条被边缘缓存住的版本号会在下一次部署后继续报旧版,而这正是它要回答的问题
 * (#115 的前科:500 被钉在边缘 4 小时)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import artifact from '@/config/definitions/generated/pilot-v1.client.json';
import { dynamic, GET } from '@/app/api/version/route';

afterEach(() => {
  vi.unstubAllEnvs();
});

const body = async (): Promise<Record<string, unknown>> => {
  const response = GET();
  return (await response.json()) as Record<string, unknown>;
};

describe('GET /api/version', () => {
  it('恰好四个键,一个不多', async () => {
    vi.stubEnv('LQWART_RELEASE_SHA', 'abc123');
    vi.stubEnv('LQWART_MIGRATION_JOURNAL_HASH', 'journal-sha256');

    expect(Object.keys(await body()).sort()).toEqual([
      'definitionVersion',
      'migrationJournalHash',
      'releaseSha',
      'service',
    ]);
  });

  it('报构建期注入的两个值 + 试点定义版本', async () => {
    vi.stubEnv('LQWART_RELEASE_SHA', 'abc123');
    vi.stubEnv('LQWART_MIGRATION_JOURNAL_HASH', 'journal-sha256');

    expect(await body()).toEqual({
      service: 'web',
      releaseSha: 'abc123',
      migrationJournalHash: 'journal-sha256',
      definitionVersion: artifact.definitionVersion,
    });
    expect(artifact.definitionVersion).toBe('pilot-v1');
  });

  it('没注入时是 unknown,而不是崩或者漏字段', async () => {
    vi.stubEnv('LQWART_RELEASE_SHA', undefined);
    vi.stubEnv('LQWART_MIGRATION_JOURNAL_HASH', undefined);

    expect(await body()).toMatchObject({
      releaseSha: 'unknown',
      migrationJournalHash: 'unknown',
    });
  });

  it('Cache-Control: no-store —— 版本号被缓存住就等于在说谎', () => {
    expect(GET().headers.get('Cache-Control')).toBe('no-store');
  });

  it('是动态路由(不许在构建期被预渲染成一张静态页)', () => {
    expect(dynamic).toBe('force-dynamic');
  });
});
