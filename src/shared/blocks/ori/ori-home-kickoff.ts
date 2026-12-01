/**
 * 首页 hero → /suite/chat 的「带着第一条消息进来」通道(批⑪)。
 *
 * 首页的 Agent Ori composer 按下发送时人不在聊天页上,会话也还没建(Ori 的
 * 会话是懒创建的,见 ori-chat-panel.tsx 头注)。所以首页只把
 * `{ text, attachments, autoMode }` 存进 sessionStorage,再
 * `router.push('/suite/chat?kickoff=1')`;聊天面板挂载时认到 URL 上的
 * `kickoff=1` 才来这里**取走**载荷(取即删),走它自己的懒创建 + 发送链路。
 *
 * 选 sessionStorage 而不是 URL query,理由与 image-suite/handoff.ts 同:附件
 * URL 塞 query 会顶到长度上限还把地址栏弄成乱码;sessionStorage 同 tab 可靠、
 * 消费即删(刷新 / 回退不重发)、不进历史记录。URL 上只留一个 `kickoff=1`
 * 当「这一跳是首页发过来的」的信号 —— 没有它,聊天页不会把残留的载荷发出去。
 *
 * `autoMode` 一起带:Run mode 选了 Run to the end 时首页没有会话可 PATCH,由
 * 面板在建会话那一次 POST 里带上(draftPrefs.autoModeEnabled 那条路)。
 */
import { z } from 'zod';

import { AgentChatAttachment } from '@/shared/contracts/agent-chat';

export const ORI_HOME_KICKOFF_KEY = 'lqwart:ori:home-kickoff';
/** URL 查询参数名;值恒为 `1`。 */
export const ORI_HOME_KICKOFF_PARAM = 'kickoff';
/** 超过这个岁数的载荷不发:防「上周残留的一句话今天突然扣一轮积分」。 */
const MAX_AGE_MS = 5 * 60_000;

/**
 * 一条消息的字数上限,与 messages 路由 `MessageInput.text` 的契约同(4000)。
 *
 * **存取层不按它拒包。** 首页那格 textarea 没有硬上限,粘一段剧本进来就会超;
 * 超了要是在这里当坏数据删掉,人到了聊天页看到的是空框、零请求、没提示 ——
 * 字就这么没了(修复轮实锤)。所以载荷原样交给面板,由面板灌回输入框并报
 * 错,人删几句再按发送。首页要在源头拦(textarea maxLength)也用这个数。
 */
export const ORI_HOME_KICKOFF_TEXT_MAX = 4000;

export const OriHomeKickoff = z.object({
  /* 不设上限,理由见 ORI_HOME_KICKOFF_TEXT_MAX:超限是面板的事,不是坏数据。 */
  text: z.string().trim().min(1),
  /* 与 composer 的附件上限同(8)。 */
  attachments: z.array(AgentChatAttachment).max(8).default([]),
  autoMode: z.boolean().default(false),
});
/** 面板拿到的形状(默认值已补齐)。 */
export type OriHomeKickoff = z.infer<typeof OriHomeKickoff>;
/** 首页写入时的形状(attachments / autoMode 可省)。 */
export type OriHomeKickoffInput = z.input<typeof OriHomeKickoff>;

/* 存的时候顺手盖个时间戳;读的时候它可以不在(只按规格写裸三字段的也认)。 */
const StoredOriHomeKickoff = OriHomeKickoff.extend({
  at: z.number().optional(),
});

/**
 * 首页按下发送时调用。返回 false = storage 不可用(私密模式等),调用方照常
 * 跳转即可 —— 过去后只是空态,不该拦着人不让走。
 */
export function stashOriHomeKickoff(payload: OriHomeKickoffInput): boolean {
  try {
    sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify({ ...payload, at: Date.now() })
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * 聊天面板挂载时调用:**消费**(取出即删)。坏掉 / 过期 / 对不上契约的一律
 * 当没有 —— 也一并删掉,垃圾不该留在那儿等下一次 `kickoff=1`。
 * 超过 ORI_HOME_KICKOFF_TEXT_MAX 的文本**不算坏**:原样返回,面板负责灌回
 * 输入框并报错。
 */
export function takeOriHomeKickoff(): OriHomeKickoff | null {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(ORI_HOME_KICKOFF_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(ORI_HOME_KICKOFF_KEY);
  } catch {
    return null;
  }
  try {
    const parsed = StoredOriHomeKickoff.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const { at, ...payload } = parsed.data;
    if (at !== undefined && Date.now() - at > MAX_AGE_MS) return null;
    return payload;
  } catch {
    return null;
  }
}
