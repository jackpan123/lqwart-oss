/**
 * /suite/character Quick Starts 五张卡的钉选键必须落在全站钉选目录里。
 *
 * 为什么值得一条测试:钉选是**静默失败**的一条链 —— 键认不出来时读面
 * (resolvePinnedEntries)按约定静默过滤,写面 POST 只做字符集校验不查目录,
 * 于是「点了 pin、侧栏没反应」不会报任何错。这页此前更极端:根本没接钉选,
 * 在 data.ts 里写死 `pinned: true` 画了个不可点的粉圆点(那其实是采集账号自己
 * 的钉选态被当成了设计)。这条测试把「卡 → 真工具键」钉住,以后目标面改路由
 * 时会当场红,而不是等到线上点了没反应。
 */
import { describe, expect, it } from 'vitest';

import {
  CHARACTER_QUICK_STARTS,
  quickStartPinKey,
} from '@/shared/blocks/character-suite/data';
import { PINNED_TOOL_CATALOG } from '@/shared/blocks/home/pinned-tools';

describe('character quick starts pin keys', () => {
  it('五张卡各有一个键,且都在钉选目录里', () => {
    expect(CHARACTER_QUICK_STARTS).toHaveLength(5);
    for (const card of CHARACTER_QUICK_STARTS) {
      const key = quickStartPinKey(card.action);
      expect(key, `${card.key} 没解析出钉选键`).not.toBeNull();
      expect(
        PINNED_TOOL_CATALOG.has(key as string),
        `${card.key} 的键 ${key} 不在钉选目录里(点了 pin 侧栏不会有反应)`
      ).toBe(true);
    }
  });

  it('钉的是卡真正带你去的那个工具页', () => {
    expect(quickStartPinKey('create')).toBe('character');
    expect(quickStartPinKey('character-image')).toBe('create-image');
    expect(quickStartPinKey('talking-video')).toBe('lip-sync');
    expect(quickStartPinKey('motion-sync')).toBe('motion-sync');
  });

  it('认不出的 action 返回 null(卡照常渲染,只是不长钉选钮)', () => {
    expect(quickStartPinKey('no-such-action')).toBeNull();
  });
});
