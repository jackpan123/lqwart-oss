/**
 * 生成作业的 `job.input`(一段 JSON 文本)→ 所属 Director 镜头。零 import 纯函数。
 *
 * Director 编辑器提交生成时把 `toolParams.directorStoryId / directorShotId`
 * 放进 input,受理面 looseObject 原样落库(worldId 同款先例,见
 * world-shot-input.ts)。不检查 tool:六动作横跨 create-video /
 * animate-video / modify-video / extend-video / video-upscale 多张表单,
 * 打标本身只有 Director 提交面会写。这里面对任意用户可控 JSON,每个
 * 取值点按敌意输入写:缺键、非串、超长、JSON 解不出 —— 一律 null 不抛。
 */
export function directorShotOfJobInput(
  jobInput: string
): { storyId: string; shotId: string } | null {
  try {
    const input = JSON.parse(jobInput) as unknown;
    if (!input || typeof input !== 'object') return null;
    const params = (input as Record<string, unknown>).toolParams;
    if (!params || typeof params !== 'object') return null;
    const record = params as Record<string, unknown>;
    const storyId = record.directorStoryId;
    const shotId = record.directorShotId;
    const valid = (v: unknown): v is string =>
      typeof v === 'string' && v.length > 0 && v.length <= 100;
    return valid(storyId) && valid(shotId) ? { storyId, shotId } : null;
  } catch {
    return null;
  }
}
