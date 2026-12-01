/**
 * /suite/api/image-to-prompt,2026-08-12 抓包实证:请求
 * `{userPrompt, images[]}` / `{imageUrl}`,响应 `{text}`)。
 *
 * 同步、免积分的小调用 —— 不进 job 链,不占 Idempotency-Key。
 */
import { z } from 'zod';

export const EnhancePromptRequest = z.object({
  prompt: z.string().trim().min(1).max(4000),
  /** 可选参考图(公开可达 URL);带图时走 vision 通道做一致性增强。 */
  imageUrls: z.array(z.string().url()).max(4).optional(),
});
export type EnhancePromptRequest = z.infer<typeof EnhancePromptRequest>;

export const PromptFromImageRequest = z.object({
  imageUrl: z.string().url(),
});
export type PromptFromImageRequest = z.infer<typeof PromptFromImageRequest>;

export const PromptTextResult = z.object({
  text: z.string(),
});
export type PromptTextResult = z.infer<typeof PromptTextResult>;

/**
 * Smart Shot 的分镜预约(2026-08-18)。同一族的同步免积分小调用 ——
 * sheet 预览图与最终视频各自走 job 链扣费,这一步只出两段文字。
 */
export const ShotPlanRequest = z.object({
  scene: z.string().trim().min(1).max(2000),
  quality: z.enum(['low', 'medium', 'high']).default('medium'),
  durationSeconds: z.number().int().min(4).max(15).default(15),
  /** 面上的角色/环境参考图(公开可达 URL);带图走 vision 通道。 */
  imageUrls: z.array(z.string().url()).max(4).optional(),
});
export type ShotPlanRequest = z.infer<typeof ShotPlanRequest>;

export const ShotPlanResult = z.object({
  videoPrompt: z.string(),
  sheetPrompt: z.string(),
});
export type ShotPlanResult = z.infer<typeof ShotPlanResult>;
