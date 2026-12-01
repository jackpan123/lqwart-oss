/**
 * Director 工具执行器的共享底座(M2 抽取,2026-10-17)。
 *
 * 这里只放**与回合无关的纯工具**与各工具共用的上下文类型:
 * - `progressSchema` / `fail` / `guardTool` —— 「execute 绝不 throw」的最后
 * - 等待档位常量(WAIT_*、EXPORT_POLL_MS)与媒体域判据(isOwnMediaUrl 等)
 *   从回合文件原样搬来;
 * - `DirectorToolContext` —— 工具 execute 原来从闭包里读的一切回合态
 *   (spend 账、stillRendering、事件落库口、画幅锁…),现在显式成参数,
 *   legacy 引擎与 LangGraph 图(M3)用同一份工厂装配。
 *
 * 纪律不变:工具 execute 绝不 throw;生成一律走内核预留链路;绝不 loopback
 * fetch 自己的 BFF。
 */
import { z } from 'zod';

import type { AgentMediaPayload } from '@/shared/contracts/agent-chat';
import type { DirectorProductionSettings } from '@/shared/contracts/director-production';

import type { DirectorAgentEventInput } from '../director-agent';
import type {
  DirectorProjectState,
  DirectorSubmitOutcome,
} from '../director-media-tools';
import type { TurnJobSnapshot, TurnJobWaiter } from '../director-turn-jobs';

/* ------------------------------------------------------------------ */
/* 类型                                                                */
/* ------------------------------------------------------------------ */

export type DirectorProduction = z.infer<typeof DirectorProductionSettings>;

/** 视频池条目:比目录多带真实档位 —— 「哪台引擎拍得了 30 秒」靠它。 */
export interface VideoPoolEntry {
  slug: string;
  name: string;
  credits: number;
  unit: string;
  durations: number[];
  resolutions: string[];
  aspectRatios?: string[];
  audio?: boolean;
  creditsByVariant?: Record<string, number>;
  /**
   * 多图参考生视频能力(LQW-326,t2v 面且 ref2v 路由在线时才有):参考图上限、
   * 带参考时的清晰度档与时长档(未单独登记 = 与文生同档)。分镜段的模型筛选与
   * 时长校验都读它。
   */
  reference?: {
    maxImages: number;
    resolutions: string[];
    durations: number[];
  };
}

/** media 事件的可选元数据(`agent-contract-25` 的 toolCallId/jobId)。 */
export interface MediaMeta {
  model?: string;
  toolCallId?: string;
  jobId?: string;
}

export type DirectorToolFail = {
  ok: false;
  error: string;
  message: string;

  [key: string]: unknown;
};

/**
 * 工具 execute 原来从回合闭包里读的一切,显式成一个上下文对象。
 * legacy 回合引擎在回合内构造一份;LangGraph specialist 节点(M3)按同一
 * 形状构造(同一份事件落库口、同一份 spend 账)。
 */
export interface DirectorToolContext {
  userId: string;
  storyId: string;
  /** 本回合的助手消息 id —— 事件落库与生成幂等作用域共用。 */
  messageId: string;
  /** Actual latest user text, excluding model summaries and routing instructions. */
  userRequest?: string;
  /** Current user turn’s approved quote; continuations restore the trusted event. */
  approvedSpendQuoteId?: string;
  /** 回合级中止信号(LLM 流与作业轮询器共用);lip-sync 源准备按它退出。 */
  signal: AbortSignal;
  /** 解析后的制作设置(无则 null)。 */
  production: DirectorProduction | null;
  /** 回合开始时的项目快照(目录、系列上下文、brief 等都从这里读)。 */
  state0: DirectorProjectState;
  /** 视频全量池(t2v/i2v 分开)。 */
  pools: { t2v: VideoPoolEntry[]; i2v: VideoPoolEntry[] };
  /** 所有等待预算按回合截止夹取。 */
  budgetMs(requested: number): number;
  waiter: TurnJobWaiter;
  /** 回合结束时仍在途的作业(决定终点事件的 resumeAfterMs)。 */
  stillRendering: Set<string>;
  /** 本回合落下的提问/审片卡 id(工具 push,终点事件读)。 */
  askIds: string[];
  getAspectLock(): string | null;
  setAspectLock(value: string | null): void;
  /** 置位回合终止标志(ask_user / present_cast_review)。 */
  terminateTurn(): void;
  /** 工具内部的 LLM 调用(如视频转绘拆片)把 token 记进本回合用量,随回合扣费。 */
  meterUsage?(usage: { inputTokens?: number; outputTokens?: number }): void;
  /** 事件 commit(串行化在回合侧保证)。 */
  commit(): Promise<void>;
  /** 往回合事件缓冲里塞一条(等价于原 pending.push)。 */
  pushEvent(event: DirectorAgentEventInput): void;
  /** 受理成功记一条花费明细(按 jobId 去重)。 */
  recordSpend(outcome: DirectorSubmitOutcome): void;
  /** 终态失败 = 预留已释放 = 没花钱:把这一单的明细从账上撤掉。 */
  dropSpend(jobId: string): void;
  /** 提交失败的统一出口(余额闸落门 + 停棒;其余交给模型自纠)。 */
  failSubmit(
    outcome: DirectorSubmitOutcome,
    note: string
  ): Promise<DirectorToolFail>;
  /** media 事件(URL → R2 key 后落库)。 */
  emitMedia(
    kind: AgentMediaPayload['kind'],
    urls: string[],
    meta?: MediaMeta
  ): void;
  /** media 事件(已是 R2 key 的形态,如导出产物)。 */
  emitMediaKeys(
    kind: AgentMediaPayload['kind'],
    keys: string[],
    meta?: MediaMeta
  ): void;
  /** SUCCEEDED 但产物行还不可读的回执(让模型下一步 check_generation)。 */
  settling(jobId: string): {
    ok: true;
    jobId: string;
    status: 'settling';
    note: string;
  };
}

/**
 * 可装配的工具定义(M2 交付形态):`{ name, description, parameters(zod),
 * execute }`。legacy 引擎装配时过 `tool()` + `guardTool`;LangGraph 侧(M3)
 * 可直接拿 `parameters` 与 `execute` 按名称子集 + 不同系统提示复用。
 *
 * 泛型 S 携带具体 input schema,工厂内 execute 的入参据此类型化;
 * 注册表/装配面用抹掉泛型的 `AssembledDirectorToolDefinition`。
 */
export interface DirectorToolDefinition<S extends z.ZodTypeAny> {
  name: string;
  description: string;
  parameters: S;
  execute: (
    input: z.output<S>,
    options: DirectorToolCallOptions
  ) => Promise<unknown>;
}

/** 装配面的工具定义(入参类型在装配处不再需要,execute 收解析后的值)。 */
export interface AssembledDirectorToolDefinition {
  name: string;
  description: string;
  parameters: z.ZodTypeAny;
  execute: (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    input: any,
    options: DirectorToolCallOptions
  ) => Promise<unknown>;
}

/** SDK `ToolCallOptions` 里工具体真正用到的部分。 */
export interface DirectorToolCallOptions {
  toolCallId: string;
}

export type DirectorToolFactory = (
  ctx: DirectorToolContext
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
) => DirectorToolDefinition<any>;

/* ------------------------------------------------------------------ */
/* 常量与纯工具(从 director-agent-turn.ts 原样搬来)                    */
/* ------------------------------------------------------------------ */

/**
 * 运行时档位(2026-09-06 回合搬到 Cloud Run 执行器):执行器进程设
 * `DIRECTOR_TURN_RUNTIME=executor`,等待预算放开;Worker 保留短棒档位
 * 作为回退。
 */
export const LONG_TURN = process.env.DIRECTOR_TURN_RUNTIME === 'executor';

/**
 * 各生成工具的等待预算(实际取值再按回合截止时间夹取)。
 *
 * **全部 ≤45s(短回合纪律)**:图片/TTS 通常 15~30s 能等到;视频只给一个
 * 「万一它秒出」的小窗,等不到就返回 running,让接力棒下一轮 check_generation
 */
export const WAIT_IMAGE_MS = LONG_TURN ? 4 * 60_000 : 45_000;
export const WAIT_VIDEO_MS = LONG_TURN ? 8 * 60_000 : 20_000;
export const WAIT_TTS_MS = LONG_TURN ? 3 * 60_000 : 45_000;
/** lip-sync 与拍片同属视频档等待:等不到就 running,reconcile 会补落版。 */
export const WAIT_LIPSYNC_MS = WAIT_VIDEO_MS;
export const WAIT_MUSIC_MS = LONG_TURN ? 4 * 60_000 : 45_000;
export const WAIT_EXPORT_MS = LONG_TURN ? 6 * 60_000 : 45_000;
/** 导出轮询间隔(导出不走 job 表,得自己探)。 */
export const EXPORT_POLL_MS = 3_000;

/**
 * 媒体域前缀。`media` 事件的 payload 里放的是 **R2 key 不是 URL**
 * (MediaGroupCard 自己再拼一次 assetUrl,喂完整 URL 会双前缀静默破图);
 * 而作业等待器给的是拼好的 URL,这里按 assetUrl 的拼法原样剥回去。
 */
export const MEDIA_BASE = (
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? ''
).replace(/\/$/, '');

export function r2KeyOf(url: string): string | null {
  if (!MEDIA_BASE || !url.startsWith(`${MEDIA_BASE}/`)) return null;
  return url.slice(MEDIA_BASE.length + 1);
}

/** 模型给的资源 URL 必须落在我们自己的媒体域(热链外站 = 导出侧被静默丢弃)。 */
export function isOwnMediaUrl(url: string): boolean {
  return MEDIA_BASE.length > 0 && url.startsWith(`${MEDIA_BASE}/`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 终态快照 → 给模型的紧凑产物描述。 */
export function assetOf(snap: TurnJobSnapshot) {
  const asset = snap.assets[0];
  if (!asset) return null;
  return {
    url: asset.url,
    contentType: asset.contentType,
    durationMs: asset.durationMs,
    width: asset.width,
    height: asset.height,
  };
}

/* ------------------------------------------------------------------ */
/* progress schema / fail / guardTool                                   */
/* ------------------------------------------------------------------ */

export const progressSchema = z
  .object({
    stepId: z.string().optional(),
    title: z
      .string()
      .min(1)
      .max(120)
      .describe(
        'One short present-participle sentence shown to the user, e.g. "Recording the calm intimate voiceover". Never a tool name.'
      ),
  })
  .describe('Required. The step title the user sees while this runs.');

/** 失败一律是结构化对象 —— execute 抛出去 = 整回合不计费的白送。 */
export const fail = (error: string, message: string) => ({
  ok: false as const,
  error,
  message,
});

/**
 * 「execute 绝不 throw」的最后一道保险。
 *
 * 每个工具体里已经把可预期的失败收成 `fail(...)`,但 DB 瞬断、上游超时
 * 这类意外仍会从底下的模型层冒上来。装在**工具装配处**而不是逐个函数体
 * 里包 try:一处生效、零缩进改动,而且新加工具不会忘记包。
 * 返回的对象过 `summarizeToolOutput` 会被记成 failed:1,与真实失败同待遇。
 */
export const guardTool = <T extends object>(definition: T): T => {
  const inner = (definition as { execute?: unknown }).execute;
  if (typeof inner !== 'function') return definition;
  const call = inner as (...args: unknown[]) => unknown;
  return {
    ...definition,
    execute: async (...args: unknown[]) => {
      try {
        const out = await call(...args);
        /* OOM 排查计量:每个工具结果的体量打进日志(结果会进 LLM 消息
           历史,若某个工具吐几 MB 的 JSON,16 步 × 重复携带就是内存
           炸点)。确认后可撤。 */
        try {
          const size = JSON.stringify(out)?.length ?? 0;
          if (size > 20_000) {
            console.log(`[director-turn] big tool result: ${size} chars`);
          }
        } catch {
          /* 计量失败不影响业务 */
        }
        return out;
      } catch (err) {
        console.error('[director-agent-turn] tool crashed', err);
        return fail(
          'internal',
          err instanceof Error ? err.message : 'the step failed'
        );
      }
    },
  } as T;
};
