// @vitest-environment happy-dom
/**
 * Ori 交接卡 → Director 首轮附件通道(director/director-kickoff.ts,批⑫):
 * 存 → 按 storyId 取(取即删);storyId 对不上不消费;过期 / 坏包顺手删掉。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DIRECTOR_KICKOFF_KEY,
  stashDirectorKickoff,
  takeDirectorKickoff,
} from '@/shared/blocks/director/director-kickoff';

const IMAGE = {
  url: 'https://media.example.com/suite/presets/ori/starters/film-my-product-bag.webp',
  type: 'image' as const,
  name: 'film-my-product-bag.webp',
};

describe('director kickoff attachments', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-04T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('存进去再按同一个 storyId 取走:拿到附件,且取即删', () => {
    expect(
      stashDirectorKickoff({ storyId: 'dst_1', attachments: [IMAGE] })
    ).toBe(true);
    expect(takeDirectorKickoff('dst_1')).toEqual({
      storyId: 'dst_1',
      attachments: [IMAGE],
    });
    expect(sessionStorage.getItem(DIRECTOR_KICKOFF_KEY)).toBeNull();
    expect(takeDirectorKickoff('dst_1')).toBeNull();
  });

  it('storyId 对不上:不消费、不返回(那是别的故事的东西)', () => {
    stashDirectorKickoff({ storyId: 'dst_1', attachments: [IMAGE] });
    expect(takeDirectorKickoff('dst_other')).toBeNull();
    expect(sessionStorage.getItem(DIRECTOR_KICKOFF_KEY)).not.toBeNull();
    expect(takeDirectorKickoff('dst_1')?.attachments).toHaveLength(1);
  });

  it('过了 5 分钟的载荷不发,并顺手删掉', () => {
    stashDirectorKickoff({ storyId: 'dst_1', attachments: [IMAGE] });
    vi.setSystemTime(new Date('2026-09-04T10:05:01Z'));
    expect(takeDirectorKickoff('dst_1')).toBeNull();
    expect(sessionStorage.getItem(DIRECTOR_KICKOFF_KEY)).toBeNull();
  });

  it('坏包(不是 JSON / 形状不对)当没有,并删掉', () => {
    sessionStorage.setItem(DIRECTOR_KICKOFF_KEY, 'not json');
    expect(takeDirectorKickoff('dst_1')).toBeNull();
    expect(sessionStorage.getItem(DIRECTOR_KICKOFF_KEY)).toBeNull();
    sessionStorage.setItem(
      DIRECTOR_KICKOFF_KEY,
      JSON.stringify({ storyId: 'dst_1', attachments: [{ nope: true }] })
    );
    expect(takeDirectorKickoff('dst_1')).toBeNull();
    expect(sessionStorage.getItem(DIRECTOR_KICKOFF_KEY)).toBeNull();
  });

  it('没存过:null,且不碰 storage', () => {
    expect(takeDirectorKickoff('dst_1')).toBeNull();
  });
});
