'use client';

/**
 * 群聊角色头像(ADR 0010 §7,M6)。
 *
 * 名册(`contracts/director.ts` 的 `AGENT_ROLES`)约定的资源位是
 * `/imgs/agents/<id>.png`;真实 PNG 未就位(或加载失败、角色 id 不在名册里)
 * 时回落到名字首字母的圆形头像 —— 契约头注明确说这不构成布局差异,
 * 资源到齐后这里零改动自动换上。
 */
import { useState } from 'react';

import { agentRoleById } from '@/shared/contracts/director';

import { useAgentRoleName } from './director-studio-i18n';

export function AgentAvatar({
  agent,
  size = 28,
}: {
  /** 名册角色 id(`AgentRoleId`);未知 id(未来角色/脏数据)直接回落首字母。 */
  agent: string;
  size?: number;
}) {
  const role = agentRoleById(agent);
  const name = useAgentRoleName()(agent);
  const [broken, setBroken] = useState(false);

  if (!role || broken) {
    return (
      <span
        role="img"
        aria-label={name}
        className="flex shrink-0 items-center justify-center rounded-full bg-[#26282b] font-semibold text-[#edeef0]"
        style={{ width: size, height: size, fontSize: Math.round(size * 0.44) }}
      >
        {name.slice(0, 1)}
      </span>
    );
  }
  return (
    /* 头像资源是 /public 下的静态文件,不走 next/image 的优化管线
       (聊天流里它出现频次高、尺寸固定,director-chat.tsx 的附件砖同款)。 */
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={role.avatar}
      alt={name}
      width={size}
      height={size}
      onError={() => setBroken(true)}
      className="shrink-0 rounded-full bg-[#26282b] object-cover"
    />
  );
}
