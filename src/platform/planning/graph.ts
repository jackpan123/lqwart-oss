/**
 * StateGraph 装配(M3,2026-10-17;ADR 0010 §2,设计稿 §3)。
 *
 * 形态:supervisor 中心辐射 —— START → supervisor ⇄ 对话 specialist
 * 另有一个 spend_gate 节点承载扣费确认门的 interrupt()。
 *
 * 中断/续跑(设计稿 §4/§7):
 * - 门节点调 LangGraph `interrupt()`;interrupt 状态只存 pendingGate 的
 *   askId/quoteId 两个指针(闸门业务真相在 director_spend_quote 行);
 * - 不用 PostgresSaver:checkpoint 由 runner 序列化成 PlanningGraphSnapshot
 *   落 director_agent_session.graph_state(迁移 0140);
 * - 跨进程恢复 = 读快照 + 事件日志重建历史 + 把回答经 gateResume channel
 *   注回图入口(Command(resume) 语义;同进程 MemorySaver 续跑时则是字面
 *   的 Command({resume}) —— 两条路在 spend_gate 节点汇合)。
 *
 * M4 接线(本文件):spend_gate 的续跑分支按答案核销报价行 ——
 * confirm_spend → 漂移重算(报价=上限:实扣将高于快照价即作废,低于放行,
 * 不静默改价)→
 * confirmDirectorSpendQuote(幂等,重放零二次付费);dismiss_spend →
 * dismissDirectorSpendQuote + 把「用户暂不确认」写回 turnSummary;
 * expired → 同一批按现行价重新报价、重新出卡。付费本身永远不在图内发生:
 * spend 由 specialist 后续的 generate_* 走内核预留链路,production_run 由
 * runner 收尾段过命令层 startDirectorProduction。
 */
import {
  Command,
  END,
  interrupt,
  MemorySaver,
  START,
  StateGraph,
} from '@langchain/langgraph';

import type { AgentSpendConfirmGateBlock } from '@/shared/contracts/agent-chat';
import { getUuid } from '@/shared/lib/hash';
import type { DirectorToolContext } from '@/shared/models/agent-tools/common';
import { remainingDirectorProductionCredits } from '@/shared/models/director-production-budget';
import {
  confirmDirectorSpendQuote,
  createDirectorProductionRunQuote,
  createDirectorSpendQuote,
  DirectorProductionRunQuotePayload,
  directorSpendQuoteMediaTypes,
  dismissDirectorSpendQuote,
  getDirectorSpendQuote,
  isDirectorSpendQuoteEstimable,
  skipPatchForMediaTypes,
  updateDirectorSpendConfirmSettings,
  verifyDirectorSpendQuotePrices,
  type DirectorSpendQuote,
} from '@/shared/models/director-spend-quote';

import {
  SPECIALIST_TOOL_GRANTS,
  spendQuoteVideoSpec,
  type SpecialistRoleId,
} from './coordination-tools';
import type { PlanningGraphDeps } from './deps';
import { PlanningState, type PlanningStateType } from './graph-state';
import { createSpecialistNode } from './specialist';
import { createSupervisorNode } from './supervisor';

/** supervisor ⇄ specialist 往返很快,recursionLimit 给足迭代上限的 4 倍。 */
export function planningRecursionLimit(maxIterations: number): number {
  return maxIterations * 4 + 20;
}

/* ------------------------------------------------------------------ */
/* spend_gate 节点(M4 完整接线)                                        */
/* ------------------------------------------------------------------ */

interface GateAnswer {
  action: 'confirm' | 'dismiss';
  autoConfirm: boolean;
}

/**
 * 答案三元组(M6 上行:`{action:'confirm_spend'|'dismiss_spend',
 * values:{kind, quote, auto_confirm}}` 的 JSON)或裸文本。无法识别的回答
 * 一律按「暂不确认」处理 —— 绝不因一句读不懂的话扣费。
 */
function parseGateAnswer(raw: string): GateAnswer {
  try {
    const parsed = JSON.parse(raw) as {
      action?: unknown;
      values?: unknown;
    } | null;
    const values = (parsed?.values ?? {}) as Record<string, unknown>;
    const autoConfirm =
      values.auto_confirm === 'true' || values.auto_confirm === true;
    if (parsed?.action === 'confirm_spend')
      return { action: 'confirm', autoConfirm };
    if (parsed?.action === 'dismiss_spend')
      return { action: 'dismiss', autoConfirm };
  } catch {
    /* 裸文本走下面的保守回退。 */
  }
  if (/^(确认|confirm)$/i.test(raw.trim())) {
    return { action: 'confirm', autoConfirm: false };
  }
  return { action: 'dismiss', autoConfirm: false };
}

/** 门的收口形态:清掉门与瞬态 resume 值,把决定写回摘要给 supervisor。 */
function gateDone(turnSummary: string): Command {
  return new Command({
    goto: 'supervisor',
    update: { pendingGate: null, gateResume: null, turnSummary },
  });
}

function spendGateBlock(
  quote: DirectorSpendQuote,
  askId: string,
  note?: string,
  videoSpec?: AgentSpendConfirmGateBlock['videoSpec']
): AgentSpendConfirmGateBlock {
  return {
    blockType: 'spend_confirm_gate',
    askId,
    kind: quote.kind,
    items: quote.items.map((item) => ({
      label: item.label,
      tool: item.tool ?? 'generate',
      ...(item.canonicalModelId && item.canonicalModelId !== 'batch'
        ? { canonicalModelId: item.canonicalModelId }
        : {}),
      units: item.units,
      credits: item.credits,
    })),
    totalCredits: quote.totalCredits,
    ...(isDirectorSpendQuoteEstimable(quote) ? {} : { estimable: false }),
    ...(quote.kind === 'spend'
      ? { mediaTypes: directorSpendQuoteMediaTypes(quote) }
      : {}),
    ...(videoSpec ? { videoSpec } : {}),
    quoteId: quote.id,
    ...(note ? { note } : {}),
  };
}

/**
 * 过期重报价:同一批东西按**现行价**重新冻结、重新出卡,图在同一节点
 * 重新 interrupt() 等新卡片的回答。重报价失败(模型下架/预算耗尽)则把
 * 原因写回摘要交 supervisor 收尾 —— 旧报价已过期,绝不按旧快照价受理。
 */
async function requoteGate(
  ctx: DirectorToolContext,
  quote: DirectorSpendQuote
): Promise<Command> {
  const askId = `ask_${getUuid()}`;
  const created =
    quote.kind === 'production_run'
      ? await (async () => {
          const start = DirectorProductionRunQuotePayload.safeParse(
            quote.payload
          );
          if (!start.success) return { outcome: 'invalid_input' as const };
          /* 预算口径沿用报价时:按本集余量重新夹取。 */
          const remaining = await remainingDirectorProductionCredits(
            ctx.userId,
            ctx.storyId,
            ctx.production
          );
          if (remaining !== null && remaining <= 0) {
            return { outcome: 'budget_exhausted' as const };
          }
          return createDirectorProductionRunQuote({
            userId: ctx.userId,
            storyId: ctx.storyId,
            start: {
              ...start.data,
              budgetLimit:
                remaining !== null
                  ? Math.max(
                      1,
                      Math.min(
                        start.data.budgetLimit ?? Number.POSITIVE_INFINITY,
                        Math.floor(remaining)
                      )
                    )
                  : start.data.budgetLimit,
            },
            askId,
          });
        })()
      : await createDirectorSpendQuote({
          userId: ctx.userId,
          storyId: ctx.storyId,
          kind: 'spend',
          askId,
          items: quote.items.map((item) => ({
            label: item.label,
            canonicalModelId: item.canonicalModelId,
            ...(item.capability ? { capability: item.capability } : {}),
            ...(item.tool ? { tool: item.tool } : {}),
            ...(item.input != null ? { input: item.input } : {}),
          })),
        });

  if (created.outcome !== 'created') {
    const why =
      created.outcome === 'model_unavailable'
        ? `a quoted model is no longer available (${created.canonicalModelId})`
        : created.outcome === 'budget_exhausted'
          ? 'the episode production budget is exhausted'
          : 'the batch could not be re-quoted';
    return gateDone(
      `[spend_gate] quote ${quote.id} EXPIRED and could not be re-quoted: ${why}. Nothing was charged. Tell the user the card expired, then rebuild the batch and raise a fresh confirmation card.`
    );
  }
  const fresh = created.quote;
  ctx.pushEvent({
    kind: 'ui_block',
    payload: spendGateBlock(
      fresh,
      askId,
      '原报价已过期，这是按现行口径重报的同一批。',
      spendQuoteVideoSpec(
        fresh,
        ctx.state0.story.storyboardPlan,
        ctx.pools.t2v,
        ctx.getAspectLock()
      )
    ),
    messageId: ctx.messageId,
  });
  await ctx.commit();
  ctx.askIds.push(askId);
  return new Command({
    goto: 'spend_gate',
    update: {
      pendingGate: { askId, quoteId: fresh.id, kind: quote.kind },
      gateResume: null,
    },
  });
}

/**
 * 扣费确认门节点。
 *
 * 两路续跑在同一处汇合:
 * - 快照恢复(跨进程):runner 把用户回答放进 gateResume channel 重新进图,
 *   这里认出 askId 即视为 interrupt 的返回值;
 * - 同进程:interrupt() 的返回值(Command({resume}) 注入)。
 *
 * 确认后的**付费执行**纪律:图内任何节点都不得直连 acceptJob ——
 * kind='spend' 由 supervisor 把棒交回提议的 specialist,后者调 generate_*
 * 走内核预留链路;kind='production_run' 把确认后的报价交给
 * coord.confirmedProductionQuote,runner 收尾段过命令层。
 */
export function createSpendGateNode(deps: PlanningGraphDeps) {
  return async (state: PlanningStateType): Promise<Command> => {
    const gate = state.pendingGate;
    if (!gate) return new Command({ goto: 'supervisor' });
    const ctx = deps.toolContext;

    let rawAnswer: string;
    const resumed = state.gateResume;
    if (resumed && resumed.askId === gate.askId) {
      rawAnswer = resumed.answer;
    } else {
      const answer: unknown = await interrupt({
        askId: gate.askId,
        quoteId: gate.quoteId,
        kind: gate.kind,
      });
      rawAnswer =
        typeof answer === 'string' ? answer : JSON.stringify(answer ?? '');
    }
    const parsed = parseGateAnswer(rawAnswer);

    const quote = await getDirectorSpendQuote(ctx.userId, gate.quoteId);
    if (!quote) {
      return gateDone(
        `[spend_gate] quote ${gate.quoteId} no longer exists — do NOT run any paid batch. Tell the user the confirmation card is gone and offer to rebuild the plan.`
      );
    }

    if (parsed.action === 'dismiss') {
      /* 「稍等一下」:核销报价,把「用户暂不确认」写回摘要给 supervisor。 */
      if (quote.status === 'pending') {
        await dismissDirectorSpendQuote(ctx.userId, quote.id);
      }
      return gateDone(
        `[spend_gate] the user declined quote ${quote.id} (${quote.totalCredits} credits, kind ${quote.kind}) — the paid batch is CANCELLED; do not run it. Continue planning with the user and ask what they would like to adjust.`
      );
    }

    if (quote.status === 'confirmed') {
      /* resume 重放:同一 askId 重复提交在此收敛 —— 报价早已核销,
         不再产生任何第二次动作(幂等口径同 director-agent-billing)。 */
      return gateDone(
        `[spend_gate] quote ${quote.id} was already confirmed earlier (replayed answer) — no second charge, no second start. Carry on with the plan exactly as before.`
      );
    }
    if (quote.status === 'dismissed') {
      return gateDone(
        `[spend_gate] quote ${quote.id} was already dismissed — do NOT run the paid batch; ask the user how they would like to adjust the plan.`
      );
    }
    if (quote.status === 'expired') {
      return requoteGate(ctx, quote);
    }

    /* pending:受理前漂移重算 —— 报价 = 保守上限:实扣高于报价即作废报错,
       低于报价放行(acceptJob 按实计,设计稿风险 5 / 2026-10-17 实测口径)。 */
    if (quote.kind === 'spend') {
      const verify = await verifyDirectorSpendQuotePrices(quote);
      if (verify.outcome !== 'match') {
        await dismissDirectorSpendQuote(ctx.userId, quote.id);
        const why =
          verify.outcome === 'drift'
            ? `item ${verify.itemIndex + 1} (${verify.canonicalModelId}) now costs ${verify.currentCredits} credits instead of the quoted ${verify.quotedCredits}`
            : `item ${verify.itemIndex + 1} (${verify.canonicalModelId}) is no longer available (${verify.reason})`;
        return gateDone(
          `[spend_gate] quote ${quote.id} VOIDED before acceptance: ${why}. Nothing was charged. Raise a fresh confirmation card at current prices (request_spend_confirmation) if the user still wants this batch.`
        );
      }
    } else {
      /* production_run 的漂移检查 = 本集预算余量重读(报价时按它夹取过)。 */
      const remaining = await remainingDirectorProductionCredits(
        ctx.userId,
        ctx.storyId,
        ctx.production
      );
      if (remaining !== null && remaining < quote.totalCredits) {
        await dismissDirectorSpendQuote(ctx.userId, quote.id);
        return gateDone(
          `[spend_gate] quote ${quote.id} VOIDED before acceptance: the episode budget allowance shrank to ${remaining} credits since the card was shown (quoted ${quote.totalCredits}). Nothing was started. Re-plan the batch within the current allowance and raise a fresh card.`
        );
      }
    }

    const confirmed = await confirmDirectorSpendQuote(ctx.userId, quote.id);
    if (
      confirmed.outcome !== 'confirmed' &&
      confirmed.outcome !== 'already_confirmed'
    ) {
      /* 漂移检查与确认之间的过期竞态:按过期处理,重报价。 */
      if (confirmed.outcome === 'expired') return requoteGate(ctx, quote);
      return gateDone(
        `[spend_gate] quote ${quote.id} can no longer be confirmed (${confirmed.outcome}) — do NOT run the paid batch.`
      );
    }
    const confirmedQuote = confirmed.quote;

    /* 「本工作区后续的{类型}生成任务,不要再提醒我」随确认上行:打开本项目
       对应类型的免确认开关(超阈值/不可预估仍出卡)。整批制作没有此开关。 */
    if (parsed.autoConfirm && confirmedQuote.kind === 'spend') {
      await updateDirectorSpendConfirmSettings(
        ctx.userId,
        ctx.storyId,
        skipPatchForMediaTypes(directorSpendQuoteMediaTypes(confirmedQuote))
      ).catch((err) => {
        console.error('[planning] confirm-settings write failed', err);
      });
    }

    if (confirmedQuote.kind === 'production_run') {
      /* 命令层只在「没有活跃回合」时受理制作启动(ADR 0009 §4.4 互斥)——
         启动动作由 runner 在回合收尾段执行,这里只交出确认后的报价指针。 */
      deps.coord.confirmedProductionQuote = confirmedQuote;
      return gateDone(
        `[spend_gate] production budget quote ${confirmedQuote.id} confirmed (${confirmedQuote.totalCredits} credits for ${confirmedQuote.items[0]?.units ?? 0} shots). The production run starts as this turn wraps up — wrap up now with finish_turn and one line about what was started.`
      );
    }
    ctx.approvedSpendQuoteId = confirmedQuote.id;
    ctx.pushEvent({
      kind: 'status',
      messageId: ctx.messageId,
      payload: { system: 'spend_authorized', quoteId: confirmedQuote.id },
    });
    return gateDone(
      `[spend_gate] quote ${confirmedQuote.id} confirmed at the frozen price (${confirmedQuote.totalCredits} credits). Proceed with the paid batch NOW: route back to the specialist who proposed it and run exactly the quoted items (${confirmedQuote.items
        .map((item) => `${item.label} × ${item.units}`)
        .join(', ')}). Do not re-quote and do not substitute models.`
    );
  };
}

/**
 * 回合级图工厂:节点闭包持有本回合的 deps(工具上下文/事件落库口/模型),
 * checkpointer 用进程内 MemorySaver —— 只为 interrupt() 的同回合语义;
 * 持久化真相是 graph_state 快照,不是这个 saiver。
 */
export function buildPlanningGraph(deps: PlanningGraphDeps) {
  const graph = new StateGraph(PlanningState)
    .addNode('supervisor', createSupervisorNode(deps))
    .addNode('spend_gate', createSpendGateNode(deps));

  for (const role of Object.keys(
    SPECIALIST_TOOL_GRANTS
  ) as SpecialistRoleId[]) {
    graph.addNode(role, createSpecialistNode(role, deps));
  }

  graph.addConditionalEdges(START, (state: PlanningStateType) =>
    /* 快照恢复:带着未答的门 + 用户回答进图 → 先回门节点消费 resume 值。 */
    state.pendingGate && state.gateResume ? 'spend_gate' : 'supervisor'
  );
  /* 节点一律经 Command(goto) 路由(supervisor 模式惯例),不需要静态边。 */

  return graph.compile({ checkpointer: new MemorySaver() });
}

export { END };
