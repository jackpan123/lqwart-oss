'use client';

/**
 * Credit gate card shown when a turn stops because the user is out of credits.
 *
 * Instead of letting the model improvise (or making the user repeat the whole
 * request after topping up), the turn pauses with a Continue button that
 * resumes from the interrupted step:
 * - enough credits again → a slim bar with a Continue button;
 * - still short → a notice with the estimated cost and a Top up link.
 */
import { useEffect, useState } from 'react';
import { CornerDownLeft, Loader2, Lock, X } from 'lucide-react';

import { createUiBlockSubmission } from '@/shared/blocks/agent-chat/ui-block-submission';
import { useAppContext } from '@/shared/contexts/app';
import {
  AGENT_GATE_AUTO_DISMISS_MS,
  AGENT_GATE_DISMISS_ACTION,
  AGENT_GATE_RESUME_ACTION,
  AgentCreditGateBlock,
} from '@/shared/contracts/agent-chat';

import { defineAgentUiBlock } from './registry';

/** 充值去处(本仓既有的那一个,`quick-start-dialog.tsx` 等处同款)。 */
const TOPUP_HREF = '/pricing';

const SHELL_CLASS =
  'flex w-full border border-solid border-[#2D2D2D] bg-[#0f1011] shadow-[0_8px_32px_rgba(0,0,0,0.5)]';

const PRIMARY_BUTTON_CLASS =
  'h-8 shrink-0 cursor-pointer rounded-[12px] bg-[#edeef0] px-4 text-[12px] font-semibold tracking-[0.05px] text-[#0f1011] transition-[filter] hover:brightness-90 disabled:cursor-default disabled:opacity-50';

function formatCredits(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(
    value
  );
}

export function AgentCreditGateCard({
  block,
  answered,
  busy,
  onResume,
  onDismiss,
}: {
  block: AgentCreditGateBlock;
  /** 已经续跑过了(后续消息带着这张卡的 askId)—— 收成一行安静的历史。 */
  answered: boolean;
  /** 回合还在跑:钮只读。 */
  busy?: boolean;
  onResume: () => void;
  onDismiss: (() => void) | null;
}) {
  const { credits } = useAppContext();
  const [pending, setPending] = useState<'resume' | 'dismiss' | null>(null);
  const [hidden, setHidden] = useState(false);

  /*
   * **不拿它去隐藏整张卡**:用户正是在这 60 秒里跑去充值的,把续跑入口
   * 收走等于让他白充。
   */
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(
      () => setPending(null),
      AGENT_GATE_AUTO_DISMISS_MS
    );
    return () => window.clearTimeout(timer);
  }, [pending]);

  if (hidden) return null;

  const available = credits?.availableCredits ?? null;
  const required =
    typeof block.requiredCredits === 'number' ? block.requiredCredits : null;
  /*
   * 判定门槛用 **`resumeAtCredits`**(= 这一步的报价 + 回合自留额,服务端
   * 落门那一刻算好的),不是 `requiredCredits`:后者是给人看的那个数,只比
   * 它的话卡会说「够了,点吧」而服务端转头回 402。
   *
   * 拿不到余额时按「够」处理:让用户点得动,真不够服务端会回 402 并把人话
   * 写进横幅 —— 反过来(拿不到余额就锁死 Continue)会把一个已经充过值的
   * 用户永久挡在门外。
   */
  const threshold =
    typeof block.resumeAtCredits === 'number' ? block.resumeAtCredits : required;
  const enough =
    threshold === null || available === null || available >= threshold;
  const locked = answered || busy === true || pending !== null;

  const resume = () => {
    if (locked) return;
    setPending('resume');
    onResume();
  };

  const dismiss = () => {
    if (locked || !onDismiss) return;
    setPending('dismiss');
    onDismiss();
    /* 销账是本地即时生效的:服务端那一笔只是把便签清掉,失败也无非是
       「这张卡下次刷新还在」,不值得让用户对着一个转圈的 × 干等。 */
    setHidden(true);
  };

  const dismissButton =
    onDismiss && !answered ? (
      <button
        type="button"
        aria-label="Dismiss"
        disabled={busy === true || pending !== null}
        onClick={dismiss}
        className="absolute -top-3 -right-3 z-10 flex size-6 cursor-pointer items-center justify-center rounded-[99px] border border-solid border-[#808D95] bg-[#0f1011] text-[#b0b4ba] transition-colors hover:text-[#edeef0] disabled:cursor-default disabled:opacity-50"
      >
        {pending === 'dismiss' ? (
          <Loader2 size={12} className="animate-spin" />
        ) : (
          <X size={12} />
        )}
      </button>
    ) : null;

  if (enough) {
    return (
      <div className="relative mx-0 mt-1 w-full max-w-[560px]">
        <div
          className={`${SHELL_CLASS} flex-col items-start gap-2 rounded-[16px] py-2.5 pr-2.5 pl-4 sm:flex-row sm:items-center sm:justify-between sm:gap-3`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-5 shrink-0 items-center justify-center text-[#edeef0]">
              <CornerDownLeft size={16} />
            </span>
            <h3 className="m-0 w-full truncate text-[13px] leading-tight font-normal text-[#edeef0]">
              {answered
                ? 'Picked the interrupted task back up.'
                : 'Resume the task that was paused?'}
            </h3>
          </div>
          {answered ? null : (
            <button
              type="button"
              disabled={locked}
              onClick={resume}
              className={`${PRIMARY_BUTTON_CLASS} flex w-full items-center justify-center gap-1.5 sm:w-auto`}
            >
              {pending === 'resume' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : null}
              {block.primary.label}
            </button>
          )}
        </div>
        {block.note ? (
          <p className="m-0 truncate px-4 pt-1 text-[11px] leading-normal text-[#8a9095]">
            {block.note}
          </p>
        ) : null}
        {dismissButton}
      </div>
    );
  }

  return (
    <div className="relative mx-0 mt-1 w-full max-w-[560px]">
      <div
        className={`${SHELL_CLASS} items-center justify-between gap-3 rounded-[20px] py-2 pr-3 pl-3`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#1b1d1f]">
            <Lock size={20} className="text-[#b0b4ba]" />
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h3 className="m-0 text-[13px] leading-tight font-semibold text-[#edeef0] sm:text-[15px]">
              This step needs about{' '}
              <span>{formatCredits(required ?? threshold ?? 0)}</span> credits
            </h3>
            <p className="m-0 truncate text-[11px] leading-normal font-normal text-[#8a9095] sm:text-[12px]">
              {block.note
                ? `Add credits to continue: ${block.note}`
                : 'Add credits to pick up where you stopped'}
            </p>
          </div>
        </div>
        <a
          href={TOPUP_HREF}
          target="_blank"
          rel="noreferrer"
          className={`${PRIMARY_BUTTON_CLASS} flex items-center justify-center whitespace-nowrap`}
        >
          Top up
        </a>
      </div>
      {/*
       * 充完值回来这张卡还在(它就在聊天记录里),这一行是「我已经充好了」
       * 的入口 —— 服务端会**再复查一次余额**,不够就回 402 并把人话写进
       * 横幅,卡不消失。
       */}
      <button
        type="button"
        disabled={locked}
        onClick={resume}
        className="mt-1 cursor-pointer px-3 text-[11px] text-[#8a9095] underline underline-offset-2 transition-colors hover:text-[#edeef0] disabled:cursor-default disabled:opacity-50"
      >
        {pending === 'resume' ? 'Checking your balance…' : "I've topped up — continue"}
      </button>
      {dismissButton}
    </div>
  );
}

/**
 * 注册项 —— 两个 agent 域(Director / Ori)都能把它拼进自己的注册表。
 *
 * 两颗钮**优先走 `ctx.onResumeGate`**(`POST …/resume`:复查余额 → 原地
 * 续跑;或只销账不花钱)。域还没把 `useAgentChat().resumeGate` 接上来时,
 * Continue 回落到一条带 `Action: credit_gate_resume` 的普通消息 ——
 * 服务端仍然按会话便签续跑,只是少了入口处的余额复查;Dismiss 在回落路径
 * 上**只在本地收起卡**(绝不发消息:发一条就是一棒,要扣对话费)。
 */
export const agentCreditGateBlockEntry = defineAgentUiBlock(
  'credit_topup_gate',
  (payload) => {
    const parsed = AgentCreditGateBlock.safeParse(payload);
    return parsed.success ? parsed.data : null;
  },
  (block, ctx) => (
    <AgentCreditGateCard
      block={block}
      answered={ctx.answered}
      busy={ctx.busy}
      onResume={() => {
        if (ctx.onResumeGate) {
          ctx.onResumeGate(AGENT_GATE_RESUME_ACTION, block.askId);
          return;
        }
        ctx.onAnswer(
          block.askId,
          createUiBlockSubmission(`Action: ${block.primary.action}`, {
            displayText: block.primary.label,
          })
        );
      }}
      onDismiss={
        ctx.onResumeGate
          ? () => ctx.onResumeGate?.(AGENT_GATE_DISMISS_ACTION, block.askId)
          : () => undefined
      }
    />
  )
);
