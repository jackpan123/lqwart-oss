/**
 * 回合控制域工具:ask_user(supervisor 持有)。enable_tools / continue_working
 * 随 legacy 单 Agent 引擎退役(图模式工具静态授权、接力由 runner 挂)。
 */
import { z } from 'zod';

import { getUuid } from '@/shared/lib/hash';

import {
  progressSchema,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

/*
 * 此前是一问一卡:同样四个设定要停四个回合 = 扣四次对话费,用户还要
 */
export function createAskUserTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    questions: z
      .array(
        z.object({
          key: z
            .string()
            .min(1)
            .max(64)
            .describe(
              'Stable snake_case key for this answer, e.g. "aspect_ratio". You read the answers back by key.'
            ),
          question: z.string().min(1).max(300),
          options: z.array(z.string().min(1).max(200)).min(2).max(6),
          allowCustom: z.boolean().optional(),
        })
      )
      .min(1)
      .max(6),
    allowSkip: z.boolean().optional(),
    progress: progressSchema,
  });
  return {
    name: 'ask_user',
    description:
      'Ask the user everything you need for THIS round in one card — up to 6 questions, each with 2-6 options. The user pages through them and answers them all at once, so batch the whole round instead of calling this again next turn (every extra call costs the user another turn). This ENDS the turn: everything after it waits for the answers, so use it only when real trade-offs block you and you cannot infer them.',
    parameters,
    execute: async ({ questions, allowSkip }) => {
      const askId = `ask_${getUuid()}`;
      ctx.pushEvent({
        kind: 'ui_block',
        payload: {
          blockType: 'ask_questions',
          askId,
          questions: questions.map((entry) => ({
            key: entry.key,
            question: entry.question,
            options: entry.options,
            allowCustom: entry.allowCustom ?? true,
          })),
          allowSkip: allowSkip ?? true,
        },
        messageId: ctx.messageId,
      });
      await ctx.commit();
      ctx.askIds.push(askId);
      ctx.terminateTurn();
      return {
        ok: true as const,
        asked: questions.length,
        askId,
      };
    },
  };
}
