'use client';

import { toolCardMedia } from '@/shared/blocks/ai-tools/assets';
import { SuiteQuickStartCard } from '@/shared/blocks/characters-worlds/quick-start-card';

import { quickStartPinKey, type CharacterQuickStart } from './data';

/**
 * /suite/character 左面板 Quick Starts 的一张卡 —— **只做数据映射**。
 *
 * 卡本体(四层描边 / 正方图区 / 图下标题 / 钉选钮)已经收进
 * `characters-worlds/quick-start-card.tsx`,与 /suite/world 共用一份:
 * 而我们此前 world 域另画了一版(3:4 整图 + 压图标题条)。同一形态各写一份
 * 就是它长歪的原因,所以这里只留「CharacterQuickStart → 卡的 props」这一层。
 */
export function QuickStartCard({
  card,
  onSelect,
}: {
  card: CharacterQuickStart;
  onSelect: () => void;
}) {
  const media = toolCardMedia(card.mediaKey);
  return (
    <SuiteQuickStartCard
      title={card.title}
      poster={media?.poster ?? null}
      // ai-tools 目录卡不是同一支),所以不走 toolCardMedia。
      video={card.video}
      badge={card.badge}
      pinKey={quickStartPinKey(card.action)}
      testId={`character-quickstart-${card.key}`}
      onSelect={onSelect}
    />
  );
}
