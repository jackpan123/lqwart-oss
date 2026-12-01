/**
 * LQW-209:runPacedSubmissions 的 stopOnFailure —— 某单重试用尽仍没受理就停,
 * 后面的不发(视频工作台「第一单失败即停」语义);缺省行为不变(逐条都发)。
 */
import { describe, expect, it } from 'vitest';

import {
  runPacedSubmissions,
  type PacedSendOutcome,
} from '@/shared/lib/submit-pacing';

const fakeClock = () => {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
};

const subs = ['a', 'b', 'c'].map((id) => ({ id, formId: 'f' }));

describe('runPacedSubmissions stopOnFailure', () => {
  it('第二单重试用尽后停止,第三单不发', async () => {
    const sent: string[] = [];
    const results = await runPacedSubmissions(
      subs,
      async (s): Promise<PacedSendOutcome<string>> => {
        sent.push(s.id);
        return s.id === 'b'
          ? { kind: 'retryable', value: `${s.id}:x` }
          : { kind: 'accepted', value: `${s.id}:ok` };
      },
      { ...fakeClock(), stopOnFailure: true }
    );
    expect(sent).toEqual(['a', 'b', 'b', 'b']);
    expect(results).toEqual(['a:ok', 'b:x']);
  });

  it('重试成功则继续后续单', async () => {
    const sent: string[] = [];
    let bTries = 0;
    const results = await runPacedSubmissions(
      subs,
      async (s): Promise<PacedSendOutcome<string>> => {
        sent.push(s.id);
        if (s.id === 'b' && bTries++ === 0) {
          return { kind: 'retryable', value: 'b:x' };
        }
        return { kind: 'accepted', value: `${s.id}:ok` };
      },
      { ...fakeClock(), stopOnFailure: true }
    );
    expect(sent).toEqual(['a', 'b', 'b', 'c']);
    expect(results).toEqual(['a:ok', 'b:ok', 'c:ok']);
  });

  it('缺省不停:失败单之后照发', async () => {
    const sent: string[] = [];
    await runPacedSubmissions(
      subs,
      async (s): Promise<PacedSendOutcome<string>> => {
        sent.push(s.id);
        return s.id === 'a'
          ? { kind: 'failed', value: 'a:x' }
          : { kind: 'accepted', value: `${s.id}:ok` };
      },
      fakeClock()
    );
    expect(sent).toEqual(['a', 'b', 'c']);
  });
});
