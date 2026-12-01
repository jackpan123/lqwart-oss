/**
 * services/shared 纯函数边界固化(PR #34 review 采纳)。
 *
 * intFromEnv/portFromEnv/revision 的回退语义是双服务全部 env 读取的地基
 * (poller 节拍、停机宽限、端口都走它们),logger 的 severity 字段是
 * Cloud Logging 分级依据 —— 这里把骨架期人工验证过的边界钉成回归网。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  intFromEnv,
  migrationJournalHash,
  portFromEnv,
  releaseSha,
  revision,
} from '../../services/shared/env';
import { log } from '../../services/shared/logger';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('intFromEnv', () => {
  it('缺省回退默认值', () => {
    vi.stubEnv('X_INT', '');
    expect(intFromEnv('X_INT', 7)).toBe(7);
    expect(intFromEnv('X_INT_NEVER_SET', 9)).toBe(9);
  });

  it('合法正整数生效', () => {
    vi.stubEnv('X_INT', '1500');
    expect(intFromEnv('X_INT', 7)).toBe(1500);
  });

  it('NaN 与非正数回退默认值', () => {
    for (const bad of ['abc', '0', '-3']) {
      vi.stubEnv('X_INT', bad);
      expect(intFromEnv('X_INT', 7)).toBe(7);
    }
  });

  it('parseInt 前缀宽松解析是既定语义(env 皆自配,非攻击面)', () => {
    vi.stubEnv('X_INT', '12abc');
    expect(intFromEnv('X_INT', 7)).toBe(12);
  });
});

describe('portFromEnv / revision', () => {
  it('PORT 缺省 8080,可覆盖', () => {
    vi.stubEnv('PORT', '');
    expect(portFromEnv()).toBe(8080);
    vi.stubEnv('PORT', '18080');
    expect(portFromEnv()).toBe(18080);
  });

  it('K_REVISION 缺省 local(Cloud Run 外的运行标识)', () => {
    vi.stubEnv('K_REVISION', '');
    // stubEnv('') 使值为空串 —— revision 用 ?? 只挡 undefined,空串原样透出;
    // 真正的"未设置"用 delete 模拟。
    expect(revision()).toBe('');
    vi.unstubAllEnvs();
    delete process.env.K_REVISION;
    expect(revision()).toBe('local');
    vi.stubEnv('K_REVISION', 'platform-api-00042-abc');
    expect(revision()).toBe('platform-api-00042-abc');
  });
});

/**
 * 发布标识:两个字段都由部署面注入(cloudbuild.yaml 的 --update-env-vars)。
 * 没注入时必须是字面量 `unknown` —— 探针少一个字段和探针报 `unknown` 是两件
 * 完全不同的事:前者让「对版本」这件事静悄悄地办不成,后者当场就能看出来
 * 「这个 revision 根本没拿到注入值」。
 */
describe('releaseSha / migrationJournalHash', () => {
  it('注入了就报注入值', () => {
    vi.stubEnv('RELEASE_SHA', 'abc123');
    vi.stubEnv('MIGRATION_JOURNAL_HASH', 'journal-sha256');
    expect(releaseSha()).toBe('abc123');
    expect(migrationJournalHash()).toBe('journal-sha256');
  });

  it('没注入是 unknown(与 revision 同款:?? 只挡 undefined)', () => {
    delete process.env.RELEASE_SHA;
    delete process.env.MIGRATION_JOURNAL_HASH;
    expect(releaseSha()).toBe('unknown');
    expect(migrationJournalHash()).toBe('unknown');
  });
});

describe('logger', () => {
  it('单行 JSON:ts/level/severity(大写)/msg + 透传字段', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    log.info('hello', { jobId: 'j-1' });
    expect(spy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(spy.mock.calls[0][0] as string);
    expect(parsed).toMatchObject({
      level: 'info',
      severity: 'INFO',
      msg: 'hello',
      jobId: 'j-1',
    });
    expect(new Date(parsed.ts).toISOString()).toBe(parsed.ts);
  });

  it('error 走 stderr,其余走 stdout', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    log.warn('w');
    log.error('boom', { code: 500 });
    expect(out).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(err.mock.calls[0][0] as string);
    expect(parsed).toMatchObject({ severity: 'ERROR', code: 500 });
  });
});
