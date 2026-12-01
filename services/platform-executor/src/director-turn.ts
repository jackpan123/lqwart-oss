/**
 * Director agent 回合的执行器落点(2026-09-06):`POST /tasks/director-turn`。
 *
 * 为什么回合搬到这里跑:生产实锤 `POST …/messages → Worker exceeded memory
 * limit`(wall 89s / cpu 3.7s,isolate 全新)—— 单个自主回合自己就能撑爆
 * 128MB 的 Worker isolate,表现为回合无终态事件、客户端 `Lost the live
 * connection`、工作卡塌成灰钮。Worker 的内存上限不可调;执行器有 2GiB、
 * 20 分钟租约,而且本来就是 Cloud Tasks 的推送目标(ADR 0005),所以回合
 * 走 Worker(收消息 / 落 user_message / 抢锁 / 派发)→ platform-api
 * (`/rpc/director-turn.dispatch` 建任务)→ 这里(跑完整回合)。
 *
 * 契约(手册 §7):
 *   - 载荷形状不对 → 400(重试无益);
 *   - DB / OpenRouter 密钥未配置 → **落一条 error 终态事件并释放锁**,回 200
 *     —— 不能 5xx 让 Cloud Tasks 反复重投一个注定跑不起来的回合,更不能
 *     静默吞掉让客户端空等到锁过期;
 *   - 锁已不是这一棒的(被过期回收 / 被别的请求抢走)→ 200 no-op,绝不
 *     并发跑第二棒;
 *   - 回合本身的成败都在事件日志里(runDirectorPlanningTurn 的 catch 落
 *     `error` 终态),这里一律 200:重投 = 重跑一棒 = 重复花钱。
 *
 * 执行器进程设 `DIRECTOR_TURN_RUNTIME=executor`:单棒硬超时与各生成工具的
 *
 * 2026-10-22:回合引擎 = LangGraph 规划层(`@/platform/planning/runner`
 * 的 runDirectorPlanningTurn,ADR 0010);legacy 单 Agent 引擎与
 * DIRECTOR_AGENT_MODE 开关已退役。执行器是回合的唯一运行位置。
 */
import { runDirectorPlanningTurn } from '@/platform/planning/runner';
import { Hono } from 'hono';

import {
  appendDirectorAgentEvents,
  readDirectorAgentTurnStartedAt,
  releaseDirectorAgentTurn,
} from '@/shared/models/director-agent';
import { getDirectorAgentConfig } from '@/shared/models/director-agent-turn';

import { log } from '../../shared/logger';

const SERVICE = 'platform-executor';

interface DirectorTurnTaskPayload {
  userId: string;
  storyId: string;
  sessionId: string;
  sessionLastSeq: number;
  agentModel: string;
  autoMode: unknown;
  productionSettings?: unknown;
  text: string;
  references?: unknown[];
  attachments?: unknown[];
  answersAskId?: string;
  uiBlock?: unknown;
  autoContinue?: boolean;
  resume?: { gateId: string; note: string };
  locale?: string;
  preAppended: { lastSeq: number };
  turnStartedAt: number;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function parsePayload(body: unknown): DirectorTurnTaskPayload | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const pre = b.preAppended as { lastSeq?: unknown } | undefined;
  if (
    !isNonEmptyString(b.userId) ||
    !isNonEmptyString(b.storyId) ||
    !isNonEmptyString(b.sessionId) ||
    !isNonEmptyString(b.agentModel) ||
    !isNonEmptyString(b.text) ||
    typeof b.sessionLastSeq !== 'number' ||
    typeof b.turnStartedAt !== 'number' ||
    typeof pre?.lastSeq !== 'number'
  ) {
    return null;
  }
  return b as unknown as DirectorTurnTaskPayload;
}

/**
 * 跑不起来时给客户端一个终点:status(带 error)+ error 终态事件,再放锁。
 * 与 runDirectorPlanningTurn 的 catch 路径同一形状(客户端按 code 报人话)。
 */
async function failTurn(
  payload: DirectorTurnTaskPayload,
  code: string,
  message: string
): Promise<void> {
  const messageId = `msg_exec_${payload.turnStartedAt}`;
  await appendDirectorAgentEvents(payload.userId, payload.sessionId, [
    {
      kind: 'status',
      payload: { error: true, title: 'The director hit a snag — try again.' },
      messageId,
    },
    { kind: 'error', payload: { code, message }, messageId },
  ]).catch(() => undefined);
  await releaseDirectorAgentTurn(
    payload.userId,
    payload.sessionId,
    payload.turnStartedAt
  ).catch(() => undefined);
}

export function createDirectorTurnRouter(deps: { dbConfigured: boolean }) {
  const app = new Hono();

  app.post('/tasks/director-turn', async (c) => {
    const payload = parsePayload(await c.req.json().catch(() => null));
    if (!payload) {
      return c.json({ error: 'invalid director turn payload' }, 400);
    }
    if (!deps.dbConfigured) {
      /* 没有 DB 连事件都落不了:这是配置缺失不是临时故障,但只能 503 让
         Cloud Tasks 等配置就位(与 dispatch-attempt 同一口径)。 */
      return c.json({ error: 'db not configured', retryable: true }, 503);
    }

    /* 锁归属复核:抢锁那一刻的时间戳必须还是自己的。 */
    const startedAt = await readDirectorAgentTurnStartedAt(
      payload.userId,
      payload.sessionId
    ).catch(() => -1);
    if (startedAt !== payload.turnStartedAt) {
      log.warn('director turn skipped: lock is not ours', {
        service: SERVICE,
        sessionId: payload.sessionId,
        expected: payload.turnStartedAt,
        actual: startedAt,
      });
      return c.json({ skipped: 'lock_mismatch' });
    }

    const config = await getDirectorAgentConfig().catch(() => null);
    if (!config) {
      log.error('director turn cannot run: OPENROUTER_API_KEY missing', {
        service: SERVICE,
        sessionId: payload.sessionId,
      });
      await failTurn(
        payload,
        'RUNTIME_NOT_CONFIGURED',
        'the director runtime is not configured'
      );
      return c.json({ skipped: 'runtime_not_configured' });
    }

    const t0 = Date.now();
    try {
      const result = await runDirectorPlanningTurn({
        userId: payload.userId,
        storyId: payload.storyId,
        sessionId: payload.sessionId,
        sessionLastSeq: payload.sessionLastSeq,
        agentModel: payload.agentModel,
        autoMode: payload.autoMode as never,
        productionSettings: payload.productionSettings,
        text: payload.text,
        references: payload.references as never,
        attachments: payload.attachments as never,
        answersAskId: payload.answersAskId,
        uiBlock: payload.uiBlock as never,
        autoContinue: payload.autoContinue,
        resume: payload.resume,
        locale: payload.locale,
        preAppended: payload.preAppended,
        turnStartedAt: payload.turnStartedAt,
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
      });
      log.info('director turn finished', {
        service: SERVICE,
        sessionId: payload.sessionId,
        lastSeq: result?.lastSeq ?? null,
        ms: Date.now() - t0,
      });
      return c.json({ ok: true, lastSeq: result?.lastSeq ?? null });
    } catch (err) {
      /* runDirectorPlanningTurn 自己的 catch 已经落了 error 终态;走到这里的是
         引擎外的意外(比如读历史就炸了)。补一个终点,别让客户端空等。 */
      log.error('director turn crashed outside the engine', {
        service: SERVICE,
        sessionId: payload.sessionId,
        error: String(err).slice(0, 300),
      });
      await failTurn(payload, 'TURN_FAILED', 'the turn failed');
      return c.json({ ok: false });
    } finally {
      await releaseDirectorAgentTurn(
        payload.userId,
        payload.sessionId,
        payload.turnStartedAt
      ).catch(() => undefined);
    }
  });

  return app;
}
