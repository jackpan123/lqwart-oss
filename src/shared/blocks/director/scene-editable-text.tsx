'use client';

/**
 * focus 出品牌边;我们此前是「点一下才变输入框」的按钮 —— 想改一句描述要先
 * placeholder `Scene description`)。
 *
 * 提交时机:blur / Enter;Escape 还原。外部值变了(整刷回板)也要跟上。
 *
 * 地点/动作/台词整段写进场景描述(每场一两百字),单行 input 只露出开头,
 * 用户在剧本确认门前没法读剧情。Enter 仍是提交,不插换行。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { cn } from '@/shared/lib/utils';

export function SceneEditableText({
  value,
  placeholder,
  onCommit,
  onFocus,
  onBlur,
  className,
  maxLength,
  ariaLabel,
}: {
  value: string;
  placeholder: string;
  onCommit: (next: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  className?: string;
  maxLength?: number;
  ariaLabel?: string;
}) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  /* 高度跟内容走(field-sizing 兼容性不够,手量 scrollHeight)。 */
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  /* 编辑中不要被整刷回来的板值打断(否则打一半会被顶掉)。 */
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);

  const commit = () => {
    const next = draft.trim();
    if (next !== value) onCommit(next);
  };

  return (
    <textarea
      ref={ref}
      rows={1}
      draggable={false}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel ?? placeholder}
      maxLength={maxLength}
      onChange={(event) => setDraft(event.target.value.replace(/\n/g, ' '))}
      onFocus={() => {
        focused.current = true;
        onFocus?.();
      }}
      onBlur={() => {
        focused.current = false;
        commit();
        onBlur?.();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === 'Escape') {
          setDraft(value);
          event.currentTarget.blur();
        }
      }}
      className={cn(
        'block resize-none overflow-hidden rounded-[8px] border border-solid border-transparent bg-transparent px-[11px] py-1.5',
        'text-[13px] leading-5 font-normal outline-none transition-colors',
        draft.length > 0 ? 'text-[#c8cbd0] focus:text-white' : 'text-[#696e77]',
        'placeholder:font-normal placeholder:text-[#696e77]',
        'hover:border-white/[0.12] hover:bg-[#090a0a]',
        'focus:border-[#fb23c2] focus:bg-[#090a0a]',
        className
      )}
    />
  );
}
