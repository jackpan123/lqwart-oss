/**
 * 规划层协调工具(M3,2026-10-17;ADR 0010 §2,设计稿 §2/§9)。
 *
 * 这些工具**不付费、不改业务表**(唯一例外:request_spend_confirmation 落
 * director_spend_quote 报价快照行 —— 那也是「只提议」)。它们不是 M2 注册表
 * (DIRECTOR_TOOL_FACTORIES)的成员:注册表的键序是 legacy 引擎的提示词契约,
 * 协调工具只存在于图模式的装配面。
 *
 * - `handoff(to, reason, summary)`:specialist 交棒 —— 写一条建议回
 *   supervisor(最终决定权在 supervisor),并结束本 specialist 的工具循环;
 * - `route_to_specialist` / `finish_turn`:supervisor 的路由决策出口(每个
 *   supervisor 调用必须以二者之一或 ask_user 收尾,路由才可断言、可测);
 * - `request_spend_confirmation(items[])`:扣费确认门 —— 调
 *   createDirectorSpendQuote 冻结报价快照 + 落 spend_confirm_gate ui_block,
 *   图随后在 spend_gate 节点 interrupt();确认/稍等/过期的核销与付费执行
 *   接线在 spend_gate 节点(M4,graph.ts)。本工具自身永不触发 acceptJob;
 *   唯一的旁路是工作区级免确认偏好(低于阈值且可预估 → 当场核销报价,
 *   不出卡),付费仍由 specialist 后续的 generate_* 走内核预留链路发生。
 * - supervisor 同名工具的 kind:'production_run' 变体:整批制作预算报价卡
 *   (预算口径 = remainingDirectorProductionCredits 夹取),确认后由 runner
 *   收尾段过命令层 startDirectorProduction —— 图不直调 acceptJob。
 */
import { z } from 'zod';

import {
  AGENT_PIPELINE_STAGES,
  type AgentSpendConfirmGateBlock,
} from '@/shared/contracts/agent-chat';
import { AGENT_ROLE_IDS, type AgentRoleId } from '@/shared/contracts/director';
import type { DirectorStoryboardPlan } from '@/shared/contracts/director-scene-plan';
import { getUuid } from '@/shared/lib/hash';
import {
  assembleDirectorToolDefinitions,
  type DirectorToolName,
} from '@/shared/models/agent-tools';
import {
  fail,
  guardTool,
  progressSchema,
  type AssembledDirectorToolDefinition,
  type DirectorToolContext,
} from '@/shared/models/agent-tools/common';
import { remainingDirectorProductionCredits } from '@/shared/models/director-production-budget';
import { prepareSegmentQuote } from '@/shared/models/director-segment-quote';
import {
  confirmDirectorSpendQuote,
  createDirectorProductionRunQuote,
  createDirectorSpendQuote,
  DIRECTOR_SPEND_AUTO_CONFIRM_COOLDOWN_MS,
  directorSpendQuoteMediaTypes,
  dismissDirectorSpendQuote,
  getDirectorSpendConfirmSettings,
  shouldAutoConfirmDirectorSpendQuote,
  type DirectorSpendQuote,
} from '@/shared/models/director-spend-quote';

/** specialist 工具循环的协调态(图节点在循环结束后读它产状态更新)。 */
export interface PlanningCoordination {
  /** specialist 经 handoff 留下的下一棒建议。 */
  handoff: {
    from: AgentRoleId;
    to: AgentRoleId | null;
    reason: string;
    summary: string;
  } | null;
  /** request_spend_confirmation 落卡后待答的门(指针,真相在报价行)。 */
  pendingGate: {
    askId: string;
    quoteId: string;
    kind: 'spend' | 'production_run';
  } | null;
  /**
   * 本回合已确认的制作启动报价(spend_gate 确认分支或免确认自动确认写入;
   * 只存指针 + 冻结规格,真相在报价行)。runner 在回合收尾段据此过命令层
   * startDirectorProduction —— 图内任何节点都不直接调 createProductionRun。
   */
  confirmedProductionQuote: DirectorSpendQuote | null;
  /** supervisor 的路由决策(每次 supervisor 节点调用重置)。 */
  decision:
    | {
        type: 'route';
        agent: Exclude<AgentRoleId, 'supervisor'>;
        stage: (typeof AGENT_PIPELINE_STAGES)[number];
        task: string;
        reason: string;
      }
    | { type: 'finish'; summary: string }
    | null;
}

export function createPlanningCoordination(): PlanningCoordination {
  return {
    handoff: null,
    pendingGate: null,
    confirmedProductionQuote: null,
    decision: null,
  };
}

/**
 * supervisor 节点每棒开跑前清上一棒的决策/交棒。走函数而不是在节点里
 * 直接赋值:工具 execute 在闭包里回填这两个字段,TS 的流分析看不见闭包
 * 写入,节点内若自己赋过 null,后面的读取会被窄化成 never(legacy 用
 * 数组躲同一坑)。
 */
export function resetSupervisorCoordination(coord: PlanningCoordination): void {
  coord.decision = null;
  coord.handoff = null;
}

/* ------------------------------------------------------------------ */
/* handoff(specialist → supervisor 的交棒建议,不付费)                   */
/* ------------------------------------------------------------------ */

export function createHandoffTool(
  coord: PlanningCoordination,
  from: AgentRoleId,
  stopLoop: () => void
): AssembledDirectorToolDefinition {
  const parameters = z.object({
    to: z
      .enum(SPECIALIST_ROLE_IDS as [AgentRoleId, ...AgentRoleId[]])
      .nullable()
      .describe(
        'Suggested next specialist, or null to hand back to the director for a decision.'
      ),
    reason: z.string().min(1).max(300),
    /** 有界产物摘要:进图状态 specialistNotes,也是 supervisor 看到的交棒简报。 */
    summary: z.string().min(1).max(2000),
    progress: progressSchema,
  });
  return guardTool({
    name: 'handoff',
    description:
      'Hand the baton back: report what you produced and who should go next. This ENDS your part of the turn — the director makes the final routing decision. Coordination only; never spends credits.',
    parameters,
    execute: async (input: z.output<typeof parameters>) => {
      coord.handoff = {
        from,
        to: input.to,
        reason: input.reason,
        summary: input.summary,
      };
      stopLoop();
      return { ok: true as const, handedOff: true, to: input.to };
    },
  }) as AssembledDirectorToolDefinition;
}

/* ------------------------------------------------------------------ */
/* request_spend_confirmation(扣费确认门;specialist 侧 spend 变体)          */
/* ------------------------------------------------------------------ */

/** 等 ms 毫秒;期间回合被中止(用户点停止/硬超时)则提前返回 true。 */
function waitUnlessAborted(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(false);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** 内核计费车道(accept.ts resolveModel 的 knownLanes 同一份)。 */
const BILLING_LANES = new Set([
  't2i',
  'i2i',
  't2v',
  'i2v',
  'ref2v',
  'tts',
  'music',
  'sfx',
  'clone',
  'sts',
]);

/**
 * 模型自拟的 capability 只认标准车道尾段,其余丢弃(= 不传,与历来成功的报价
 * 同形)。2026-10-23 线上实锤:多视图报价带了非标准 capability,内核按它选
 * 路由选不到任何一条,三次都回 model_unavailable,被模型当成「这个模型没价」
 * 交回导演 —— 而同一模型的主图报价(capability 为空)一直正常。
 */
export function sanitizeQuoteItem<T extends { capability?: string }>(
  item: T
): T {
  if (item.capability === undefined) return item;
  const lane = item.capability.split('.').pop() ?? '';
  if (BILLING_LANES.has(lane)) return item;
  const { capability: _dropped, ...rest } = item;
  return rest as T;
}

const VIDEO_QUOTE_LANES = new Set(['ref2v', 't2v', 'i2v']);

/**
 * 多图参考(LQW-329):分镜段出片按 storyboardPlan 的模型与清晰度下单
 * (media-generate.ts 段视频分支),报价也按同一口径钉死。模型自填的
 * input.resolution 不可信 —— 漏写时计价回落到模型最高档,LQW-326 QA 第三轮
 * 实锤:480p 方案报成 708/秒(720p 档),应为 336/秒。非多图参考的报价原样。
 */
export function pinStoryboardPlanVideoItem<
  T extends { canonicalModelId: string; capability?: string; input?: unknown },
>(item: T, plan: DirectorStoryboardPlan | null | undefined): T {
  if (plan?.mode !== 'multi_ref') return item;
  const lane = item.capability?.split('.').pop() ?? '';
  if (
    item.canonicalModelId !== plan.videoModelSlug &&
    !VIDEO_QUOTE_LANES.has(lane)
  )
    return item;
  const input =
    item.input && typeof item.input === 'object' && !Array.isArray(item.input)
      ? (item.input as Record<string, unknown>)
      : {};
  return {
    ...item,
    canonicalModelId: plan.videoModelSlug,
    input: { ...input, resolution: plan.resolution },
  };
}

/**
 * 模型的视频项时给出 模型名 · 清晰度 · 画幅;其余报价不带(旧卡形态)。
 */
export function spendQuoteVideoSpec(
  quote: Pick<DirectorSpendQuote, 'items'>,
  plan: DirectorStoryboardPlan | null | undefined,
  videoPool: readonly { slug: string; name: string }[],
  aspectRatio: string | null
): AgentSpendConfirmGateBlock['videoSpec'] {
  if (plan?.mode !== 'multi_ref') return undefined;
  const hasPlanVideo = quote.items.some(
    (item) =>
      item.canonicalModelId === plan.videoModelSlug &&
      item.mediaType === 'video'
  );
  if (!hasPlanVideo) return undefined;
  return {
    model:
      videoPool.find((entry) => entry.slug === plan.videoModelSlug)?.name ??
      plan.videoModelSlug,
    resolution: plan.resolution,
    ...(aspectRatio ? { aspectRatio } : {}),
  };
}

/** 报价失败原因 → 给模型的人话(别再把「没路由」说成「没价」)。 */
const QUOTE_UNAVAILABLE_COPY: Record<string, string> = {
  MODEL_NOT_FOUND:
    'that model id does not exist — use a canonicalModelId from the catalogue',
  MODEL_NOT_LIVE:
    'that model is not live right now — pick another model from the catalogue',
  CAPABILITY_UNSUPPORTED:
    'the model does not support that capability — drop capability or pick a model that supports it',
  NO_ACTIVE_PRICE:
    'the model has no live price — pick another model from the catalogue',
  NO_ENABLED_ROUTE:
    'no provider route serves that capability for this model — drop capability (leave it out) and quote again',
};

export function createRequestSpendConfirmationTool(
  ctx: DirectorToolContext,
  coord: PlanningCoordination,
  stopLoop: () => void
): AssembledDirectorToolDefinition {
  const parameters = z.object({
    items: z
      .array(
        z.object({
          label: z.string().min(1).max(200),
          canonicalModelId: z.string().min(1).max(120),
          capability: z
            .string()
            .max(80)
            .optional()
            .describe(
              'Optional billing lane such as "image.t2i" / "image.i2i" / "video.t2v" / "video.i2v". Leave it out unless you know it; anything else is ignored.'
            ),
          tool: z.string().max(80).optional(),
          input: z.unknown().optional(),
        })
      )
      .min(1)
      .max(60),
    task: z
      .string()
      .max(40)
      .optional()
      .describe(
        'Short plain-language name of the task for the card title, in the user\'s language, e.g. "角色图" / "场景多视图" / "分镜视频".'
      ),
    note: z.string().max(300).optional(),
    progress: progressSchema,
  });
  return guardTool({
    name: 'request_spend_confirmation',
    description:
      'Propose a paid batch and STOP: freezes a quote card ("confirming runs it immediately and it cannot be cancelled") and waits for the user. Nothing is charged until they confirm. Use before any generate_* batch. The turn pauses here; after confirmation the work continues.',
    parameters,
    execute: async (input: z.output<typeof parameters>) => {
      const askId = `ask_${getUuid()}`;
      const prepared = await prepareSegmentQuote(
        ctx.userId,
        ctx.storyId,
        input.items,
        ctx.userRequest ?? ''
      );
      if (!prepared.ok) return fail('invalid_input', prepared.message);
      const created = await createDirectorSpendQuote({
        userId: ctx.userId,
        storyId: ctx.storyId,
        kind: 'spend',
        items: prepared.items.map((item) =>
          pinStoryboardPlanVideoItem(
            sanitizeQuoteItem(item),
            ctx.state0.story.storyboardPlan
          )
        ),
        askId,
      });
      if (created.outcome === 'empty_items') {
        return fail('invalid_input', 'the quote needs at least one item');
      }
      if (created.outcome === 'story_not_found') {
        return fail('not_found', 'story not found');
      }
      if (created.outcome === 'model_unavailable') {
        return fail(
          'model_unavailable',
          `${created.canonicalModelId} cannot be quoted for item ${created.itemIndex + 1}: ${QUOTE_UNAVAILABLE_COPY[created.reason] ?? created.reason}`
        );
      }
      if (created.outcome !== 'created') {
        return fail('invalid_input', 'the quote could not be created');
      }
      const quote = created.quote;
      /*
       * 「不再提醒」+ 合计不超过高积分强制确认阈值 → 不出卡。冷静期开着时先
       * 等 10 秒,期间用户点停止(回合中止信号)即作废这单。确认失败的竞态
       * (报价恰过期等)落回正常出卡路径。
       */
      const settings = await getDirectorSpendConfirmSettings(
        ctx.userId,
        ctx.storyId
      );
      if (shouldAutoConfirmDirectorSpendQuote(quote, settings)) {
        if (settings.cooldownEnabled) {
          ctx.pushEvent({
            kind: 'status',
            payload: {
              title:
                '已免二次确认，10 秒后自动开始生成，期间可点击「停止对话」中止本次生成。',
            },
            messageId: ctx.messageId,
          });
          await ctx.commit();
          const stopped = await waitUnlessAborted(
            DIRECTOR_SPEND_AUTO_CONFIRM_COOLDOWN_MS,
            ctx.signal
          );
          if (stopped) {
            await dismissDirectorSpendQuote(ctx.userId, quote.id).catch(
              () => undefined
            );
            return fail(
              'stopped',
              'the user stopped this generation during the auto-confirm countdown — do not run it'
            );
          }
        }
        const autoConfirmed = await confirmDirectorSpendQuote(
          ctx.userId,
          quote.id
        );
        if (
          autoConfirmed.outcome === 'confirmed' ||
          autoConfirmed.outcome === 'already_confirmed'
        ) {
          ctx.approvedSpendQuoteId = quote.id;
          ctx.pushEvent({
            kind: 'status',
            messageId: ctx.messageId,
            payload: { system: 'spend_authorized', quoteId: quote.id },
          });
          return {
            ok: true as const,
            status: 'auto_confirmed' as const,
            askId,
            quoteId: quote.id,
            totalCredits: quote.totalCredits,
            note: "confirmed under this project's no-reminder setting — run the paid batch NOW (call the generate_* tools for exactly the quoted items); do not raise another confirmation for it.",
          };
        }
      }
      const videoSpec = spendQuoteVideoSpec(
        quote,
        ctx.state0.story.storyboardPlan,
        ctx.pools.t2v,
        ctx.getAspectLock()
      );
      const block: AgentSpendConfirmGateBlock = {
        blockType: 'spend_confirm_gate',
        askId,
        kind: 'spend',
        items: quote.items.map((item) => ({
          label: item.label,
          tool: item.tool ?? 'generate',
          ...(item.canonicalModelId
            ? { canonicalModelId: item.canonicalModelId }
            : {}),
          units: item.units,
          credits: item.credits,
        })),
        totalCredits: quote.totalCredits,
        quoteId: quote.id,
        mediaTypes: directorSpendQuoteMediaTypes(quote),
        ...(videoSpec ? { videoSpec } : {}),
        ...(input.task ? { task: input.task } : {}),
        ...(prepared.skipped.length
          ? {
              note: `分镜 ${prepared.skipped.join('、')} 已有视频，本次保留，不重复收费。`,
            }
          : input.note
            ? { note: input.note }
            : {}),
      };
      ctx.pushEvent({
        kind: 'ui_block',
        payload: block,
        messageId: ctx.messageId,
      });
      await ctx.commit();
      /* 图侧只存指针;报价行才是闸门真相(M4 确认后按快照价受理)。 */
      coord.pendingGate = { askId, quoteId: quote.id, kind: 'spend' };
      ctx.askIds.push(askId);
      stopLoop();
      return {
        ok: true as const,
        status: 'awaiting_confirmation' as const,
        askId,
        quoteId: quote.id,
        totalCredits: quote.totalCredits,
      };
    },
  }) as AssembledDirectorToolDefinition;
}

/* ------------------------------------------------------------------ */
/* request_spend_confirmation 的 production_run 变体(supervisor 侧)     */
/* ------------------------------------------------------------------ */

/**
 * 制作启动门(设计稿 §7「制作启动门」):supervisor 汇总计划后出整批预算
 * 报价卡。预算口径 = remainingDirectorProductionCredits:预算上限先按本集
 * 余量夹取再冻结,卡面数字 = 用户确认的数 = run 的 budgetLimit。
 * 确认后由 runner 收尾段过命令层 startDirectorProduction(request_key 按
 * quote id 派生,重放幂等);本工具与图节点都不直接调 createProductionRun。
 */
export function createRequestProductionRunConfirmationTool(
  ctx: DirectorToolContext,
  coord: PlanningCoordination,
  stopLoop: () => void
): AssembledDirectorToolDefinition {
  const parameters = z.object({
    shotIds: z
      .array(z.string().min(1))
      .min(1)
      .max(200)
      .describe(
        'Every shot that goes into this batch — each must already have a saved ShotSpec.'
      ),
    imageModelSlug: z.string().min(1).max(100),
    videoModelSlug: z.string().min(1).max(100),
    resolution: z.string().min(1).max(30),
    budgetLimit: z
      .number()
      .int()
      .min(1)
      .max(100000)
      .optional()
      .describe(
        'Optional hard budget cap for the whole batch, in credits. Only set it when the user asked for a cap; without one every step is charged through the shared gate.'
      ),
    reuseSelected: z.boolean().optional(),
    note: z.string().max(300).optional(),
    progress: progressSchema,
  });
  return guardTool({
    name: 'request_spend_confirmation',
    description:
      'Propose starting the full production batch and STOP: freezes a budget card ("confirming starts it immediately and it cannot be cancelled") and waits for the user. Nothing runs until they confirm. Every shot in shotIds must already have a saved ShotSpec. The run starts only after confirmation.',
    parameters,
    execute: async (input: z.output<typeof parameters>) => {
      /* 多图参考(LQW-326):整批制作要 ShotSpec + 首帧,分镜段没有这两样;
         段视频由分镜师逐段报价、逐段出片,这里不出整批卡。 */
      if (ctx.state0.story.storyboardPlan?.mode === 'multi_ref') {
        return fail(
          'invalid_input',
          'This film uses the multi-reference storyboard (多图参考): the storyboard artist quotes and generates segment videos one by one. Do not start a production batch — route the storyboard stage instead.'
        );
      }
      /* 预算口径:本集余量(remainingDirectorProductionCredits)夹取上限;
         余量耗尽 = 无可确认的批次,直接拒。 */
      const remaining = await remainingDirectorProductionCredits(
        ctx.userId,
        ctx.storyId,
        ctx.production
      );
      if (remaining !== null && remaining <= 0) {
        return fail(
          'budget_limit',
          'the episode production budget is exhausted — there is nothing left to confirm'
        );
      }
      const budgetLimit =
        remaining !== null
          ? Math.max(
              1,
              Math.min(
                input.budgetLimit ?? Number.POSITIVE_INFINITY,
                Math.floor(remaining)
              )
            )
          : input.budgetLimit;
      const askId = `ask_${getUuid()}`;
      const created = await createDirectorProductionRunQuote({
        userId: ctx.userId,
        storyId: ctx.storyId,
        start: {
          shotIds: input.shotIds,
          imageModelSlug: input.imageModelSlug,
          videoModelSlug: input.videoModelSlug,
          resolution: input.resolution,
          ...(budgetLimit !== undefined ? { budgetLimit } : {}),
          ...(input.reuseSelected !== undefined
            ? { reuseSelected: input.reuseSelected }
            : {}),
        },
        ...(input.note ? { note: input.note } : {}),
        askId,
      });
      if (created.outcome === 'invalid_input') {
        return fail('invalid_input', 'the production start spec is invalid');
      }
      if (created.outcome !== 'created') {
        return fail('not_found', 'story not found');
      }
      const quote = created.quote;

      const block: AgentSpendConfirmGateBlock = {
        blockType: 'spend_confirm_gate',
        askId,
        kind: 'production_run',
        items: quote.items.map((item) => ({
          label: item.label,
          tool: item.tool ?? 'production-run',
          units: item.units,
          credits: item.credits,
        })),
        totalCredits: quote.totalCredits,
        quoteId: quote.id,
        ...(input.note ? { note: input.note } : {}),
      };
      ctx.pushEvent({
        kind: 'ui_block',
        payload: block,
        messageId: ctx.messageId,
      });
      await ctx.commit();
      /* 图侧只存指针;报价行才是闸门真相(确认后按冻结规格启动 run)。 */
      coord.pendingGate = { askId, quoteId: quote.id, kind: 'production_run' };
      ctx.askIds.push(askId);
      stopLoop();
      return {
        ok: true as const,
        status: 'awaiting_confirmation' as const,
        askId,
        quoteId: quote.id,
        totalCredits: quote.totalCredits,
      };
    },
  }) as AssembledDirectorToolDefinition;
}

/* ------------------------------------------------------------------ */
/* supervisor 决策工具(路由出口;不付费)                                */
/* ------------------------------------------------------------------ */

export function createSupervisorDecisionTools(
  coord: PlanningCoordination,
  stopLoop: () => void
): Record<string, AssembledDirectorToolDefinition> {
  const routeParams = z.object({
    agent: z
      .enum(SPECIALIST_ROLE_IDS as [AgentRoleId, ...AgentRoleId[]])
      .describe('The specialist who takes the next step.'),
    stage: z
      .enum(AGENT_PIPELINE_STAGES)
      .describe('The pipeline stage this step belongs to.'),
    task: z
      .string()
      .min(1)
      .max(500)
      .describe('One concrete instruction for the specialist.'),
    reason: z.string().max(300).optional(),
    progress: progressSchema,
  });
  const route = guardTool({
    name: 'route_to_specialist',
    description:
      'Invite a specialist into the group and hand them one concrete task. This is how every planning step proceeds — you decide, they execute with their own tool set.',
    parameters: routeParams,
    execute: async (input: z.output<typeof routeParams>) => {
      coord.decision = {
        type: 'route',
        agent: input.agent as Exclude<AgentRoleId, 'supervisor'>,
        stage: input.stage,
        task: input.task,
        reason: input.reason ?? '',
      };
      stopLoop();
      return { ok: true as const };
    },
  }) as AssembledDirectorToolDefinition;
  const finish = guardTool({
    name: 'finish_turn',
    description:
      'End this turn: nothing left to route. Provide a concise factual summary for the user; it is shown when you have not already replied in this invocation. Include actual results and remaining blockers, never internal routing notes.',
    parameters: z.object({
      summary: z.string().min(1).max(500),
      progress: progressSchema,
    }),
    execute: async (input: { summary: string }) => {
      coord.decision = { type: 'finish', summary: input.summary };
      stopLoop();
      return { ok: true as const };
    },
  }) as AssembledDirectorToolDefinition;
  /* §9 表:supervisor 也有 handoff —— 对 supervisor 而言它就是路由建议的
     另一种说法,语义并进 route(不单独造第四种决策面)。 */
  const handoff = createHandoffTool(coord, 'supervisor', () => undefined);
  return {
    route_to_specialist: route,
    finish_turn: finish,
    handoff,
  };
}

/* ------------------------------------------------------------------ */
/* specialist 授权子集装配(设计稿 §9 表)                                */
/* ------------------------------------------------------------------ */

/**
 * §9 授权表:键 = 名册 id;值 = M2 注册表里的业务工具名子集。
 *
 * 键集同时是**图挂节点的对话 specialist 名单**(graph.ts 按它 addNode,
 * - `animator` 更名 `storyboard_artist`(分镜师承担逐镜视频提示词+生成,
 *   即原映射给「动画师」的全部职责,授权子集不变);
 *   2026-10-22 legacy 退役后,粗剪拼装与导出由分镜师持有
 *   (timeline_commands + export_video),音效总监持有 timeline_commands
 *   出场的六个角色(见 contracts/director.ts AGENT_ROLES 头注)。
 */
export const SPECIALIST_TOOL_GRANTS = {
  art_director: [
    'ask_film_settings',
    'set_project_settings',
    'find_models',
    'set_episode_meta',
    'get_project_state',
    'ask_choice',
  ],
  screenwriter: [
    'import_source_script',
    'read_series_script',
    'analyze_source_video',
    'story_commands',
    'set_episode_meta',
    'get_project_state',
    'ask_choice',
  ],
  character_designer: [
    'create_anchors',
    'list_anchors',
    'set_anchor_version',
    'present_cast_review',
    'ask_choice',
  ],
  scene_designer: [
    'create_anchors',
    'add_anchor_views',
    'list_anchors',
    'set_anchor_version',
    'ask_choice',
  ],
  storyboard_artist: [
    'ask_storyboard_plan',
    /* set_scene_plan 要每个已上时间线镜头的首帧 versionId —— 只有看板快照给得出。 */
    'get_project_state',
    /* 多图参考分镜段(LQW-326)要场景 / 角色锚点 id —— 只有 list_anchors 给。 */
    'list_anchors',
    'get_shot_spec',
    'set_shot_spec',
    'set_scene_plan',
    'set_storyboard_segments',
    'generate_image',
    'generate_video',
    'check_generation',
    'timeline_commands',
    'export_video',
    'ask_choice',
  ],
  sound_designer: [
    /* generate_dialogue 要角色的 anchorId、startAtMs 要镜头时间 —— 前者只有
       list_anchors 给、后者只有看板快照给。 */
    'list_anchors',
    'get_project_state',
    'generate_dialogue',
    'generate_voiceover',
    'generate_music',
    'lipsync_shot',
    'timeline_commands',
    'ask_choice',
  ],
} as const satisfies Record<string, readonly DirectorToolName[]>;

export type SpecialistRoleId = keyof typeof SPECIALIST_TOOL_GRANTS;

/**
 * 对话 specialist 的 id 集 = SPECIALIST_TOOL_GRANTS 的键(实测出场的六个;
 * editor 不在其列,见授权表头注)。路由/handoff 枚举从它派生 —— 名册里
 * 保留的非对话角色(editor)永远不该成为路由目标(图里没有它的节点)。
 * 声明必须晚于 SPECIALIST_TOOL_GRANTS(初始化期 TDZ)。
 */
const SPECIALIST_ROLE_IDS = AGENT_ROLE_IDS.filter(
  (id) => id !== 'supervisor' && id in SPECIALIST_TOOL_GRANTS
) as [AgentRoleId, ...AgentRoleId[]];

/** §9:这四个 specialist 额外持有 request_spend_confirmation(扣费门提议权)。 */
export const SPEND_GATE_SPECIALISTS: readonly SpecialistRoleId[] = [
  'character_designer',
  'scene_designer',
  'storyboard_artist',
  'sound_designer',
];

export function isSpecialistRoleId(id: AgentRoleId): id is SpecialistRoleId {
  return id in SPECIALIST_TOOL_GRANTS;
}

/**
 * 装配某 specialist 的工具子集:业务工具走 M2 装配口(同名同执行器,
 * 越权工具**不存在于装配结果** —— 模型调了也会被 SDK 以 NoSuchTool 拒),
 * 协调工具(handoff,及四角色的 request_spend_confirmation)叠在上面。
 * 每个定义都过 guardTool(「execute 绝不 throw」的最后一道保险,与 legacy
 * 装配处同一份)。
 */
export function assembleSpecialistToolDefinitions(
  ctx: DirectorToolContext,
  role: SpecialistRoleId,
  coord: PlanningCoordination,
  stopLoop: () => void
): Record<string, AssembledDirectorToolDefinition> {
  const business = assembleDirectorToolDefinitions(
    ctx,
    SPECIALIST_TOOL_GRANTS[role]
  );
  const guarded = Object.fromEntries(
    Object.values(business).map((definition) => [
      definition.name,
      guardTool(definition),
    ])
  );
  const assembled: Record<string, AssembledDirectorToolDefinition> = {
    ...guarded,
    handoff: createHandoffTool(coord, role, stopLoop),
  };
  if (SPEND_GATE_SPECIALISTS.includes(role)) {
    assembled.request_spend_confirmation = createRequestSpendConfirmationTool(
      ctx,
      coord,
      stopLoop
    );
  }
  return assembled;
}

/** supervisor 的工具面:ask_user + 三个决策工具 + 制作启动门(报价卡变体)。 */
export function assembleSupervisorToolDefinitions(
  ctx: DirectorToolContext,
  coord: PlanningCoordination,
  stopLoop: () => void
): Record<string, AssembledDirectorToolDefinition> {
  const askUser = assembleDirectorToolDefinitions(ctx, [
    'ask_user',
    'ask_choice',
  ]);
  return {
    ...Object.fromEntries(
      Object.values(askUser).map((definition) => [
        definition.name,
        guardTool(definition),
      ])
    ),
    ...createSupervisorDecisionTools(coord, stopLoop),
    request_spend_confirmation: createRequestProductionRunConfirmationTool(
      ctx,
      coord,
      stopLoop
    ),
  };
}
