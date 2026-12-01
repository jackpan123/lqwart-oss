import { describe, expect, it } from 'vitest';

import { wrapDirectorCaption } from '@/shared/lib/director-caption-layout';
import { directorTurnErrorMessage } from '@/shared/lib/director-turn-errors';

describe('caption layout and production errors', () => {
  it('preserves every character of the actual Chinese dialogue without overflowing a portrait line', () => {
    const text = '喂，你是谁？为什么用我的号码打给我？';
    const lines = wrapDirectorCaption(text, 480, 28);
    expect(lines.join('')).toBe(text);
    expect(lines.length).toBe(2);
    expect(
      lines.every((line) => Array.from(line).length * 28 <= 480 * 0.9)
    ).toBe(true);
  });
  it('preserves explicit breaks and never splits a grapheme', () => {
    const lines = wrapDirectorCaption('第一行\n👨‍👩‍👧‍👦第二行', 80, 28);
    expect(lines[0]).toBe('第一');
    expect(lines.join('')).toContain('👨‍👩‍👧‍👦');
  });
  it('keeps short dialogue on one line', () => {
    expect(wrapDirectorCaption('你好。', 480, 28)).toEqual(['你好。']);
  });
  it('does not confuse the upstream account quota with user production credits', () => {
    const message = directorTurnErrorMessage(
      'This request requires more credits, or fewer max_tokens. visit https://openrouter.ai/settings/credits'
    );
    expect(message).not.toContain('openrouter');
    expect(message).not.toContain('充值');
    expect(message).toContain('已有制作结果');
    expect(
      directorTurnErrorMessage(
        'This request would exceed your available credits given your current in-flight requests. Retry after in-flight requests settle, or add credits.'
      )
    ).toBe(message);
    expect(
      directorTurnErrorMessage('已达到本次制作支出上限，制作已暂停。')
    ).toBe('已达到本次制作支出上限，制作已暂停。');
    expect(directorTurnErrorMessage('视频暂时不可用')).toBe('视频暂时不可用');
  });
});
