/**
 * 导出域工具(M2 从 director-agent-turn.ts 原样抽取):export_video。
 */
import { z } from 'zod';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { type AgentFinalVideoBlock } from '@/shared/contracts/agent-chat';
import { DirectorExportInput } from '@/shared/contracts/director';
import { dispatchDirectorExport } from '@/shared/lib/platform-client';

import {
  createDirectorExport,
  DirectorExportIncompleteError,
  getDirectorExport,
  getDirectorExportOutput,
  getLatestDirectorExport,
} from '../director-export';
import { markDirectorExportFailed } from '../director-export-status';
import { getDirectorStoryReviewState } from '../director-scene-review';
import {
  EXPORT_POLL_MS,
  fail,
  progressSchema,
  sleep,
  WAIT_EXPORT_MS,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

export function createExportVideoTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    resolution: z.enum(['480p', '720p', '1080p']).optional(),
    fps: z.union([z.literal(30), z.literal(60)]).optional(),
    endCard: z
      .boolean()
      .optional()
      .describe(
        'Append a branded end card. Guided episodes default to false to preserve their planned runtime.'
      ),
    format: z.literal('mp4').optional(),
    progress: progressSchema,
  });
  return {
    name: 'export_video',
    description:
      'Render the four tracks into one finished mp4 and wait for it. Requires at least one clip on the video track. Free — no credits. Returns the downloadable URL when it lands. Refuses missing video, untrusted media, and (for series episodes) storyboard shots absent from the timeline. Starting frames are not finished footage; every required shot must be ready before export.',
    parameters,
    execute: async ({ resolution, fps, endCard }, { toolCallId }) => {
      const { userId, storyId, production, state0, messageId } = ctx;
      const input = DirectorExportInput.safeParse({
        ...(resolution ? { resolution } : {}),
        ...(fps ? { fps } : {}),
        ...(endCard !== undefined
          ? { endCard }
          : production
            ? { endCard: false }
            : {}),
      });
      if (!input.success) {
        return fail('invalid_input', 'unsupported export settings');
      }
      let created: Awaited<ReturnType<typeof createDirectorExport>>;
      try {
        created = await createDirectorExport(userId, storyId, input.data);
      } catch (err) {
        if (err instanceof DirectorExportIncompleteError) {
          return {
            ...fail('incomplete_video', err.message),
            missingShotIds: err.missingShotIds,
          };
        }
        throw err;
      }
      let exportId: string;
      if (created === 'busy') {
        /*
         * 单 story 单在途(uq_director_export_active 背书)。这不是错误 ——
         * 多半就是上一回合自己派的那一单还在跑。跟着等它,而不是把
         * 'busy' 报给模型:模型没有别的路子能拿回那一单的结果,报了就是
         * 死胡同(接力回合会一直 busy 下去)。
         */
        const latest = await getLatestDirectorExport(userId, storyId);
        if (
          !latest ||
          (latest.status !== 'queued' && latest.status !== 'running')
        ) {
          return fail(
            'busy',
            'another export is already running — wait for it instead of starting a second one'
          );
        }
        exportId = latest.id;
      } else if (!created) {
        return fail(
          'nothing_to_export',
          'the video track is empty — put at least one shot on it first'
        );
      } else {
        exportId = created.exportId;
        const dispatched = await dispatchDirectorExport(exportId);
        if (!dispatched) {
          await markDirectorExportFailed(
            userId,
            exportId,
            'dispatch failed'
          ).catch(() => undefined);
          return fail('upstream', 'the render service did not accept the job');
        }
      }
      const deadline = Date.now() + ctx.budgetMs(WAIT_EXPORT_MS);
      let status = 'queued';
      while (Date.now() < deadline) {
        await sleep(EXPORT_POLL_MS);
        const row = await getDirectorExport(userId, exportId).catch(() => null);
        if (!row) continue;
        status = row.status;
        if (row.status === 'failed') {
          return fail('export_failed', row.error ?? 'the render failed');
        }
        if (row.status === 'done') break;
      }
      if (status !== 'done') {
        return {
          ok: true as const,
          exportId,
          status: 'running',
          note: 'still rendering — report back; run export_video again on the next relay and it will pick this same render up instead of starting another',
        };
      }
      const output = await getDirectorExportOutput(userId, exportId);
      const url = output ? assetUrl(output.outputKey) : null;
      if (output)
        ctx.emitMediaKeys('video', [output.outputKey], { toolCallId });
      /*
       * `final_video` —— 标题 + 可播的 <video> + Download。
       * `blocks/agent-chat/ui-blocks/final-video-block.tsx`,形状契约是
       * `AgentFinalVideoBlock`(**videoKey 是 R2 键不是 URL**)。
       *
       * `inEditor: true` —— 这条片子本来就是从分镜板导出来的,再"Send to
       *
       * **不置 terminateTurn**:这张卡是回执不是闸,agent 说完收尾语再停。
       */
      if (output) {
        /* 契约上限是最后一道,这里先夹:标题空字符串会让 `min(1)` 整卡
           parse 失败 —— 卡凭空消失比标题不好看糟得多(评审卡同款纪律)。 */
        const filmTitle = (state0.story.title || 'Your film').slice(0, 200);
        ctx.pushEvent({
          kind: 'ui_block',
          payload: {
            blockType: 'final_video',
            title: filmTitle,
            videoKey: output.outputKey,
            downloadName: `${filmTitle}.mp4`.slice(0, 200),
            inEditor: true,
          } satisfies AgentFinalVideoBlock,
          messageId,
        });
        await ctx.commit();
      }
      return {
        ok: true as const,
        exportId,
        status: 'done',
        url,
        resolution: input.data.resolution,
        fps: input.data.fps,
        playbackReview: await getDirectorStoryReviewState(
          userId,
          storyId
        ).catch(() => ({ status: 'unknown', scenes: [] })),
        qualityNotice:
          'Export completed. Playback approval is separate; inspect all four checks before calling this publishable.',
      };
    },
  };
}
