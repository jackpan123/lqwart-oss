/**
 * token 事件的刷写节奏(shared/models/agent-token-flush.ts)。
 *
 * 回合引擎把正文攒到 600 字才落一次 token 事件,而一段回复通常三四百字 ——
 * 107 帧,每帧 4–10 字,间隔 1–3ms)。
 *
 * 这里钉的是节奏本身:字数到了要刷、时间到了也要刷、两者都没到不刷。
 */
import { describe, expect, it } from 'vitest';

import {
  TOKEN_FLUSH_CHARS,
  TOKEN_FLUSH_INTERVAL_MS,
  tokenFlushDue,
} from '@/shared/models/agent-token-flush';

describe('tokenFlushDue', () => {
  it('空缓冲永不刷,哪怕过了很久', () => {
    expect(tokenFlushDue(0, 0, 10_000)).toBe(false);
  });

  it('字数到阈值就刷,不看时间', () => {
    expect(tokenFlushDue(TOKEN_FLUSH_CHARS, 1000, 1000)).toBe(true);
    expect(tokenFlushDue(TOKEN_FLUSH_CHARS - 1, 1000, 1000)).toBe(false);
  });

  it('距上次刷写超过间隔就刷,哪怕只有一个字', () => {
    expect(tokenFlushDue(1, 1000, 1000 + TOKEN_FLUSH_INTERVAL_MS)).toBe(true);
    expect(tokenFlushDue(1, 1000, 1000 + TOKEN_FLUSH_INTERVAL_MS - 1)).toBe(
      false
    );
  });

  it('阈值是「一句话」量级,不是一段话:一条三四百字的回复至少刷出六段', () => {
    expect(TOKEN_FLUSH_CHARS).toBeLessThanOrEqual(64);
    expect(TOKEN_FLUSH_INTERVAL_MS).toBeLessThanOrEqual(300);
  });
});
