'use client';

import { useTranslations } from 'next-intl';

import { agentRoleById } from '@/shared/contracts/director';

export const DIRECTOR_STUDIO_NAMESPACE = 'pages.director-studio';

export function useDirectorStudioT() {
  return useTranslations(DIRECTOR_STUDIO_NAMESPACE);
}

/** 名册角色 id → 当前语种的展示名;不在名册里就把 id 原样亮出来(不编名字)。 */
export function useAgentRoleName(): (id: string) => string {
  const t = useTranslations(`${DIRECTOR_STUDIO_NAMESPACE}.agents.roles`);
  return (id: string) =>
    t.has(id as never) ? t(id as never) : (agentRoleById(id)?.name ?? id);
}

/** 「24 秒」/「2 分 39 秒」(秒级取整,负数按 0 夹),按当前语种拼。 */
export function useAgentElapsed(): (ms: number) => string {
  const t = useTranslations(`${DIRECTOR_STUDIO_NAMESPACE}.agents`);
  return (ms: number) => {
    const total = Math.floor(Math.max(0, ms) / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m > 0 ? t('minutesSeconds', { m, s }) : t('seconds', { s });
  };
}
