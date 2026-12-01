/**
 * take-photo 作业的 `job.input`(一段 JSON 文本)→ 所属世界 id。零 import 纯函数。
 *
 * world-cam 提交 Take Shot 时把 `toolParams.worldId` 放进 input
 * (world-cam.tsx:takeShot),受理面 looseObject 原样落库;这里面对的是任意
 * 用户可控 JSON,每个取值点按敌意输入写:不是 take-photo、没有 toolParams、
 * worldId 不是非空短字符串、JSON 根本解不出 —— 一律 null,不抛。
 */
export function worldIdOfJobInput(jobInput: string): string | null {
  try {
    const input = JSON.parse(jobInput) as unknown;
    if (!input || typeof input !== 'object') return null;
    const record = input as Record<string, unknown>;
    if (record.tool !== 'take-photo') return null;
    const params = record.toolParams;
    if (!params || typeof params !== 'object') return null;
    const worldId = (params as Record<string, unknown>).worldId;
    return typeof worldId === 'string' &&
      worldId.length > 0 &&
      worldId.length <= 100
      ? worldId
      : null;
  } catch {
    return null;
  }
}
