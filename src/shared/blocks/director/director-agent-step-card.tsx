'use client';

/**
 * 群聊执行详情卡与「邀请入群」系统消息(ADR 0010 §7 / 设计稿 §8,M6)。
 *
 * - 每个 agent 以「头像+名称」的执行详情卡出现在聊天流里,带耗时
 * - 邀请入群是一条系统消息:「@艺术总监 邀请 @角色设计师 加入了群聊」。
 *
 * 事件来源(都在 director-chat.tsx 的 itemsFromEvents 里聚合,零新 event
 * kind —— agent-chat.ts 头注纪律):
 * - `subagent_start` / `subagent_end` 事件对 → `{type:'agentStep'}`;
 * - `status` 事件的 `{system:'agent_joined'}` payload → `{type:'system'}`。
 *
 * 角色名/头像从 M1 的 `AGENT_ROLES` 按 id 查;查不到(未来角色/脏数据)
 * 回落显示原始 id,头像回落首字母。
 */
import type { ReactNode } from 'react';
import { AlertCircle, ChevronDown, Loader2 } from 'lucide-react';

import { AgentAvatar } from './director-agent-avatar';
import {
  useAgentElapsed,
  useAgentRoleName,
  useDirectorStudioT,
} from './director-studio-i18n';

/**
 * 「头像+名称 执行详情卡」。`elapsedMs === null` = end 事件还没到(还在跑);
 * `error` 非空 = subagent_end 报败。
 */
export function DirectorAgentStepCard({
  agent,
  elapsedMs,
  error,
  details,
}: {
  /** 名册角色 id(subagent_start 的 subagentName)。 */
  agent: string;
  elapsedMs: number | null;
  error: string | null;
  details?: ReactNode;
}) {
  const t = useDirectorStudioT();
  const name = useAgentRoleName()(agent);
  const elapsed = useAgentElapsed();
  /*     给 specialist 的内部指令,不给用户看。 */
  const running = elapsedMs === null && !error;
  return (
    <details
      aria-label={t('chat.executionDetails')}
      className={`group w-full max-w-[560px] rounded-[16px] border px-4 py-3 ${
        error
          ? 'border-[#5a2b33] bg-[#160f11]'
          : 'border-[#2D2D2D] bg-[#0f1011]'
      }`}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        <AgentAvatar agent={agent} size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[13px] font-semibold text-[#edeef0]">
              {name}
            </span>
            <span
              className={`shrink-0 text-[11px] ${
                error ? 'text-[#ff7a8a]' : 'text-[#8a9095]'
              }`}
            >
              {error
                ? t('agents.failed')
                : elapsedMs === null
                  ? t('agents.running')
                  : t('agents.elapsed', { time: elapsed(elapsedMs) })}
            </span>
          </div>
          {error ? (
            <p className="m-0 text-[12px] text-[#ff7a8a]">{error}</p>
          ) : null}
        </div>
        <ChevronDown
          size={13}
          className="shrink-0 text-white/40 transition-transform group-open:rotate-180"
        />
        {running || error ? (
          <span className="flex size-4 shrink-0 items-center justify-center">
            {error ? (
              <AlertCircle size={14} className="text-[#ff7a8a]" />
            ) : (
              <Loader2 size={14} className="animate-spin text-[#8a9095]" />
            )}
          </span>
        ) : null}
      </summary>
      {details ? (
        <div className="mt-3 space-y-3 border-t border-white/10 pt-3 text-sm text-white/65">
          {details}
        </div>
      ) : null}
    </details>
  );
}

/**
 * 「@总导演 邀请 @角色设计师 加入了群聊」系统消息(居中灰字一行)。
 * `invitedBy` 为 null = 回合开场 supervisor 自动在群,没有邀请者。
 */
export function DirectorAgentJoinedLine({
  agent,
  invitedBy,
}: {
  agent: string;
  invitedBy: string | null;
}) {
  const t = useDirectorStudioT();
  const roleName = useAgentRoleName();
  return (
    <p className="m-0 w-full text-center text-[12px] text-[#8a9095]">
      {invitedBy
        ? t('agents.invited', {
            inviter: roleName(invitedBy),
            agent: roleName(agent),
          })
        : t('agents.joined', { agent: roleName(agent) })}
    </p>
  );
}
