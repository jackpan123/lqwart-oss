/**
 * 列表游标的编解码。
 *
 * 解码态是 http-envelope 冻结契约里的 `Cursor`({createdAt, id});wire 上是
 * opaque base64url token —— 客户端只该原样回传,不该解析,更不该自己拼。
 *
 * 排序键用 (created_at DESC, id DESC) 复合而不是单列时间:同毫秒并列时
 * 单列游标会在翻页边界丢行或重行。
 *
 * 两侧共用(服务端编码、客户端原样回传),所以不能依赖 node:buffer。
 */
import { Cursor } from '@/shared/contracts/http-envelope';

function toBase64Url(input: string): string {
  const base64 =
    typeof btoa === 'function'
      ? btoa(input)
      : Buffer.from(input, 'binary').toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): string {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(
    base64.length + ((4 - (base64.length % 4)) % 4),
    '='
  );
  return typeof atob === 'function'
    ? atob(padded)
    : Buffer.from(padded, 'base64').toString('binary');
}

export function encodeCursor(cursor: Cursor): string {
  return toBase64Url(JSON.stringify(Cursor.parse(cursor)));
}

/**
 * 解码失败返回 null —— 坏 token 是客户端输入问题,调用方据此回 validation,
 * 不是 500。
 */
export function decodeCursor(token: string): Cursor | null {
  try {
    const parsed = Cursor.safeParse(JSON.parse(fromBase64Url(token)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
