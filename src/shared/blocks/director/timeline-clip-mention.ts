'use client';

/**
 * `Chat to edit` —— 把时间轴上的一条 clip 当作 `@mention` 送进 agent 输入框
 * setPendingInputDraft(mention)`)。
 *
 * - shot → `Shot ${l.number}`(我们的 number 就是 `场景.镜头`,如 `Shot 1.2`)
 * - caption → `getCaptionMentionLabel(text, index+1)`(文案截断 + 序号)
 * - 音频 → `` `${"music"===kind?"Music":"Voiceover"} ${index+1}` ``
 *
 * 投递:优先走调用方给的 `onChatToEdit`(将来聊天簇把 `seed` 接上就是
 * 一行的事,见本簇 needsFromOthers)。没接上时退到 DOM 直投 —— 聚焦编辑器
 * 的 `[role="textbox"][aria-label="Message the director"]` 后用
 * `insertText` 真敲进去,TipTap 走 beforeinput 收下,和用户手打完全同路。
 * 这是**能用的降级**不是假动作:插不进去会返回 false,调用方据此提示。
 */
import type { DirectorBoard, DirectorClip } from '@/shared/contracts/director';

import { DIRECTOR_COMPOSER_COPY } from './director-composer-copy';
import { clipDurationMs, trackKeyOf } from './timeline-model';

export interface TimelineClipMention {
  clipId: string;
  /** `Shot 1.2` / `Caption 3` / `Music 1` / `Voiceover 2`。 */
  label: string;
  /** 真正要插进输入框的那串字(带 `@`)。 */
  text: string;
}

function captionMentionLabel(text: string | null, index: number): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return `Caption ${index}`;
  const short = flat.length > 24 ? `${flat.slice(0, 24)}…` : flat;
  return `Caption ${index}: ${short}`;
}

/** 镜头在板上的 `场景.镜头` 编号(与属性面板/clip 编号胶囊同一算法)。 */
export function shotNumber(
  board: DirectorBoard | null,
  shotId: string | null
): string | null {
  if (!board || !shotId) return null;
  for (let si = 0; si < board.scenes.length; si++) {
    const hi = board.scenes[si].shots.findIndex((s) => s.id === shotId);
    if (hi !== -1) return `${si + 1}.${hi + 1}`;
  }
  return null;
}

/**
 * 造一条 mention。`clips` 用来求同类 clip 里的序号(按 timelineStartMs 排,
 */
export function buildClipMention(
  clip: DirectorClip,
  board: DirectorBoard | null,
  clips: DirectorClip[]
): TimelineClipMention {
  const track = trackKeyOf(clip);
  const peers = clips
    .filter((c) => trackKeyOf(c) === track)
    .sort((a, b) => a.timelineStartMs - b.timelineStartMs);
  const index =
    Math.max(
      0,
      peers.findIndex((c) => c.id === clip.id)
    ) + 1;

  let label: string;
  if (track === 'filters') {
    label = clip.text || `Filter ${index}`;
  } else if (track === 'captions') {
    label = captionMentionLabel(clip.text, index);
  } else if (track === 'bgm') {
    label = `Music ${index}`;
  } else if (track === 'vo') {
    label = `Voiceover ${index}`;
  } else {
    const number = shotNumber(board, clip.shotId);
    label = number ? `Shot ${number}` : `Shot ${index}`;
  }
  return { clipId: clip.id, label, text: `@${label} ` };
}

/** clip 在时间轴上的时码,给右键菜单/提示文案用。 */
export function clipRangeLabel(clip: DirectorClip): string {
  const start = clip.timelineStartMs;
  const end = start + clipDurationMs(clip);
  const fmt = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
  return `${fmt(start)}–${fmt(end)}`;
}

/**
 * DOM 直投降级。返回 false = 没找到输入框(调用方该给用户一句提示,
 * 而不是假装成功)。
 */
export function insertMentionIntoComposer(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.querySelector<HTMLElement>(
    `[role="textbox"][aria-label="${DIRECTOR_COMPOSER_COPY.ariaLabel}"]`
  );
  if (!el) return false;
  el.focus();
  const selection = window.getSelection();
  if (selection) {
    // 光标落到末尾再插,不覆盖用户已经打的字。
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  // execCommand 已弃用但仍是唯一跨浏览器可靠触发 beforeinput 的路子;
  // TipTap/ProseMirror 收的就是这个事件。
  return document.execCommand('insertText', false, text);
}
