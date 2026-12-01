'use client';

/**
 * 角色的参考图组进入生成面后,prompt 区上方出现 `图 @名字 ×` 胶囊 ——
 * 它告诉用户「这组参考图是谁」,点 × 一次性把该角色的整组参考图撤掉,
 * 不必到缩略图里逐张认脸删。
 *
 * 胶囊只是 refs 的**视图注记**,不是第二份真相:参考图本体仍在宿主
 * workbench 的 refs 状态里;用户逐张删光了某角色的图,对应胶囊由宿主的
 * 渲染过滤(交集为空即不显示)自然消失,这里不做任何状态维护。
 */

import Image from 'next/image';
import { X } from 'lucide-react';

export interface CharacterMention {
  name: string;
  /** 胶囊左侧小图(角色封面;缺省用 refs[0])。 */
  thumb: string | null;
  /** 该角色带进来的参考图组(撤销时按这组 URL 过滤宿主 refs)。 */
  refs: string[];
}

/** 宿主渲染前先调它:把「参考图已被逐张删光」的胶囊滤掉。 */
export function visibleMentions(
  mentions: CharacterMention[],
  currentRefs: string[]
): CharacterMention[] {
  return mentions.filter((mention) =>
    mention.refs.some((url) => currentRefs.includes(url))
  );
}

export function CharacterMentionChips({
  mentions,
  onRemove,
}: {
  mentions: CharacterMention[];
  /** 点 ×:宿主负责「从 refs 里滤掉这组 URL + 从 mentions 里移除」。 */
  onRemove: (index: number) => void;
}) {
  if (mentions.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {mentions.map((mention, index) => (
        <span
          key={`${mention.name}-${index}`}
          data-testid="character-mention-chip"
          className="flex h-7 items-center gap-1.5 rounded-full bg-[rgba(221,234,248,0.08)] pr-1 pl-1 text-[12px] font-medium text-[#edeef0]"
        >
          {mention.thumb ? (
            <span className="relative block size-[20px] overflow-hidden rounded-full">
              <Image
                src={mention.thumb}
                alt=""
                fill
                unoptimized
                sizes="20px"
                className="object-cover"
              />
            </span>
          ) : null}
          <span className="max-w-[140px] truncate">@{mention.name}</span>
          <button
            type="button"
            aria-label={`Remove ${mention.name} references`}
            onClick={() => onRemove(index)}
            className="flex size-[18px] cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={11} />
          </button>
        </span>
      ))}
    </div>
  );
}
