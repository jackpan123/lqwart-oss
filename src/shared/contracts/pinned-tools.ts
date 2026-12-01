/**
 * 侧栏钉选工具契约。
 *
 * 端点:GET/POST /api/pinned-tools → itemEnvelope(PinnedToolsResult)。
 *
 * 写面收的是**绝对目标态**(`value: boolean`),不是 toggle —— 与
 * contracts/asset-mutations.ts 同一纪律:toggle 语义遇到一次网络重试就把
 * 状态翻回去,而重试恰恰是最常见的重放来源。重放 N 次 ≡ 1 次,不需要
 * Idempotency-Key。
 *
 * 两个方向的响应都带回**权威列表**(服务端应用写入后的完整序列):前端的
 * 乐观补丁以它收敛,而不是各自维护一份可能漂移的本地态。
 */
import { z } from 'zod';

/**
 * 双端都要:model 用它当首次写入的物化起点,前端用它当未登录/未定制的
 * 显示列表 —— 而 model 文件 import 了 '@/core/db',客户端碰不得。
 */
export const DEFAULT_PINNED_TOOL_KEYS = [
  'edit-image',
  'motion-sync',
  'lip-sync',
  // 键是 **tool slug**,不是工具的显示名:Edit Video 这个工具的路由是
  // 这里曾写成 'edit-video' —— 那是它退役前的 /tools 老尾段,收敛路由时漏改。
  // 键在目录里查不到时读面按约定静默过滤,于是「没定制过钉选的用户侧栏只有 3 行」
  // 且零报错。
  'modify-video',
] as const;

/** tool key = 工具目录 href 的尾段(唯一性由 pinned-tools.test 断言)。 */
export const PinnedToolKey = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/);

export const PinnedToolsMutation = z.object({
  toolKey: PinnedToolKey,
  value: z.boolean(),
});
export type PinnedToolsMutation = z.infer<typeof PinnedToolsMutation>;

export const PinnedToolsResult = z.object({
  /**
   * 定制序列;`customized:false` 时为空数组占位,前端应显示默认集。
   * 单独一个布尔而不是用 null:信封过 JSON 后 undefined/null 容易在中间层
   * 被抹平,布尔字段的形状在 safeParse 下最稳。
   */
  pinned: z.array(PinnedToolKey),
  customized: z.boolean(),
});
export type PinnedToolsResult = z.infer<typeof PinnedToolsResult>;

/** 前端解析用的成功信封(与 bff-envelope 的 itemJson 形状一致)。 */
export const PinnedToolsEnvelope = z.object({
  success: z.literal(true),
  data: PinnedToolsResult,
});
