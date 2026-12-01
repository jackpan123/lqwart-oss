/**
 * 建故事入口 → Director 编辑器的「首轮附件」通道(批⑫)。
 *
 * `references[]`)说的是 "Your progress here will carry over":聊天里已经
 * 攒下的参考图要一起带进新故事。可 `POST /api/director/stories` 只收 brief,
 * 而首轮是编辑器壳按 `kickoff=1` 自己发的(`story.brief` 作为第一条用户消息,
 * 见 director-editor-shell.tsx)—— 附件没有落库的位置,又不能塞进 URL
 * (长度 / 乱码,与 image-suite/handoff.ts 同一条理由)。
 *
 * 所以与 ori-home-kickoff.ts 同款:入口建完故事、拿到 storyId 之后把
 * `{ storyId, attachments }` 存进 sessionStorage 再跳转;编辑器壳发首轮那一刻
 * 按 storyId **取走**(取即删),作为首条消息的附件一起 send。载荷 5 分钟过期;
 * storyId 对不上的不消费也不发(那是别的故事的东西,或者根本就是垃圾)。
 *
 * 2026-09-05 起第二个生产者:**Director 落地页 hero**(director-hero.tsx)。
 * (`writeStoryPageChatHandoff` 也是 sessionStorage 交接,不是建 story 的
 * 请求体字段),所以这里不需要在 `POST /api/director/stories` 上再开一个
 * references 字段:同一批附件走两条路进首轮 = 重复挂载。
 */
import { z } from 'zod';

import { AgentChatAttachment } from '@/shared/contracts/agent-chat';

export const DIRECTOR_KICKOFF_KEY = 'lqwart:director:kickoff';
/** 超过这个岁数的载荷不发:防陈年残留突然进新故事。 */
const MAX_AGE_MS = 5 * 60_000;

export const DirectorKickoff = z.object({
  storyId: z.string().min(1),
  /* 与 composer 的附件上限同(8)。 */
  attachments: z.array(AgentChatAttachment).max(8).default([]),
});
export type DirectorKickoff = z.infer<typeof DirectorKickoff>;
export type DirectorKickoffInput = z.input<typeof DirectorKickoff>;

const StoredDirectorKickoff = DirectorKickoff.extend({
  at: z.number().optional(),
});

/**
 * 建故事入口在跳转前调用。返回 false = storage 不可用(私密模式等),调用方
 * 照常跳转 —— 过去后首轮只是没有附件,不该拦着人不让走。
 */
export function stashDirectorKickoff(payload: DirectorKickoffInput): boolean {
  try {
    sessionStorage.setItem(
      DIRECTOR_KICKOFF_KEY,
      JSON.stringify({ ...payload, at: Date.now() })
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * 编辑器壳发首轮时调用:storyId 对得上才**消费**(取出即删)并返回;对不上
 * 一律返回 null 且不动它 —— 但坏掉 / 过期的顺手删掉,垃圾不该留着。
 */
export function takeDirectorKickoff(storyId: string): DirectorKickoff | null {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(DIRECTOR_KICKOFF_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  let parsed: ReturnType<typeof StoredDirectorKickoff.safeParse>;
  try {
    parsed = StoredDirectorKickoff.safeParse(JSON.parse(raw));
  } catch {
    parsed = { success: false } as ReturnType<
      typeof StoredDirectorKickoff.safeParse
    >;
  }
  const remove = () => {
    try {
      sessionStorage.removeItem(DIRECTOR_KICKOFF_KEY);
    } catch {
      /* storage 不可用 —— 已经读不到了,当没有。 */
    }
  };
  if (!parsed.success) {
    remove();
    return null;
  }
  const { at, ...payload } = parsed.data;
  if (at !== undefined && Date.now() - at > MAX_AGE_MS) {
    remove();
    return null;
  }
  if (payload.storyId !== storyId) return null;
  remove();
  return payload;
}
