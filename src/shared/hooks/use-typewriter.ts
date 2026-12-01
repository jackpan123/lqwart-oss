/**
 * 原来长在 director/director-hero.tsx 里(Director 落地页的示例 chip 轮播),
 * 批⑪首页 hero 的 Agent Ori composer(home/home-composer.tsx)复用同一只 hook,
 * 修复轮搬到这里:首页只要这只 hook,不该为此把整个 Director 落地页组件
 * (含它的示例数据)打进首页客户端包。
 *
 * 共用这只 hook,一起校准。
 *
 * 已经在输入框里打字了,占位符不该还在后面自顾自跑。
 *
 * `strings` 要是稳定引用 —— 换了引用就从头打。
 */
'use client';

import { useEffect, useRef, useState } from 'react';

const START_DELAY_MS = 500;
const TYPE_SPEED_MS = 32;
const DELETE_SPEED_MS = 16;
/** 一句打满后的停留。 */
const FULL_PAUSE_MS = 2000;
/** 删空到下一句开打之间的停顿(原来没有,句与句之间会连成一片)。 */
const NEXT_PHRASE_PAUSE_MS = 350;
const PAUSED_POLL_MS = 1000;

export function useTypewriter(
  strings: string[],
  options?: { paused?: boolean }
) {
  /* 走 ref 而不是依赖项:paused 一翻就重跑 effect 的话,游标会被重置,
     暂停期间只空转、游标不动)。 */
  const paused = options?.paused ?? false;
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  const [text, setText] = useState('');
  const [prevStrings, setPrevStrings] = useState(strings);

  if (prevStrings !== strings) {
    setPrevStrings(strings);
    setText('');
  }

  useEffect(() => {
    if (strings.length === 0) {
      return;
    }

    let stringIndex = 0;
    let charCount = 0;
    let deleting = false;
    let timer = 0;

    const tick = () => {
      /* 暂停期间只空转,不推进游标 —— 恢复后从当前这句接着打。 */
      if (pausedRef.current) {
        timer = window.setTimeout(tick, PAUSED_POLL_MS);
        return;
      }
      const current = strings[stringIndex];
      if (!deleting) {
        charCount += 1;
        setText(current.slice(0, charCount));
        if (charCount >= current.length) {
          deleting = true;
          timer = window.setTimeout(tick, FULL_PAUSE_MS);
        } else {
          timer = window.setTimeout(tick, TYPE_SPEED_MS);
        }
      } else {
        charCount -= 1;
        setText(current.slice(0, charCount));
        if (charCount <= 0) {
          deleting = false;
          stringIndex = (stringIndex + 1) % strings.length;
          timer = window.setTimeout(tick, NEXT_PHRASE_PAUSE_MS);
        } else {
          timer = window.setTimeout(tick, DELETE_SPEED_MS);
        }
      }
    };

    timer = window.setTimeout(tick, START_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [strings]);

  return text;
}
