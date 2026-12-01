/**
 * 回合引擎把 LLM 正文落成 token 事件的节奏。
 *
 * 客户端(WebSocket 快路 / 1.2s 轮询)只能看见**已落库**的事件,所以「流式」
 * 的粒度就是这里的刷写粒度。此前阈值是 600 字:一段三四百字的回复永远攒不
 * 满,只在工具调用或收尾时整段落库 —— owner 看到的就是「整段一下子蹦出来」
 *
 * 取舍:一次刷写 = 一行 ori_event + 一次 DB 往返(串行)。字数阈值压到一句话
 * 量级、再加一条时间阈值(慢速生成时也按拍子出),而不是逐 token —— 逐 token
 * 一回合上千行,历史回放与快照都跟着胖。commit 本身是串行 await,DB 慢时
 * 缓冲自然攒大,不会把队列打爆。
 */

/** 缓冲到这么多字就刷(一句话量级)。 */
export const TOKEN_FLUSH_CHARS = 48;

/** 距上次刷写超过这么久、且缓冲非空就刷(慢速生成时的拍子)。 */
export const TOKEN_FLUSH_INTERVAL_MS = 200;

/**
 * 这一拍要不要落 token 事件。
 *
 * @param bufferLength 攒着还没落库的字数
 * @param lastFlushAt  上次刷写(或本段开始)的时间戳
 * @param now          当前时间戳
 */
export function tokenFlushDue(
  bufferLength: number,
  lastFlushAt: number,
  now: number
): boolean {
  if (bufferLength <= 0) return false;
  if (bufferLength >= TOKEN_FLUSH_CHARS) return true;
  return now - lastFlushAt >= TOKEN_FLUSH_INTERVAL_MS;
}
