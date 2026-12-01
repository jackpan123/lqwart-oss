import { describe, expect, it } from 'vitest';

import {
  assertDirectorPromptFidelity,
  protectDirectorPromptTerms,
} from '@/shared/lib/director-prompt-fidelity';

describe('Director prompt assistance fidelity', () => {
  it('locks proper names through translation, including repeated mentions', () => {
    const protectedPrompt = protectDirectorPromptTerms(
      '林晚看向老陈，老陈点头。',
      ['林晚', '老陈']
    );
    expect(protectedPrompt.text).not.toContain('林晚');
    expect(
      protectedPrompt.restore(
        protectedPrompt.text
          .replace('看向', ' looks at ')
          .replace('点头', ' nods')
      )
    ).toBe('林晚 looks at 老陈，老陈 nods。');
    expect(() =>
      protectedPrompt.restore('Lin Wan looks at Old Chen.')
    ).toThrow();
    expect(() =>
      protectedPrompt.restore(
        protectedPrompt.text.replace(/__LQW_ASSET_0__/, 'Lin Wan')
      )
    ).toThrow();
  });
  it('allows translated directions while keeping reference numbers and dialogue', () => {
    expect(() =>
      assertDirectorPromptFidelity(
        '镜头1 @图2 林晚说“欢迎光临”。',
        'Shot 1 @图2 林晚 says “欢迎光临”。'
      )
    ).not.toThrow();
  });
  it.each([
    '镜头1 @图3 林晚说“欢迎光临”。',
    '镜头1 @图2 林晚说“Welcome”。',
    '镜头1 @图2 林晚微笑。',
    '镜头1 @图2 林晚说“欢迎光临”。随后说“再见”。',
  ])('rejects altered dialogue or reference assignments: %s', (after) => {
    expect(() =>
      assertDirectorPromptFidelity('镜头1 @图2 林晚说“欢迎光临”。', after)
    ).toThrow();
  });
  it('rejects dropping one repeated line', () => {
    expect(() =>
      assertDirectorPromptFidelity(
        '林晚：“你好”。老陈：“你好”。',
        '林晚：“你好”。老陈点头。'
      )
    ).toThrow();
  });
});
