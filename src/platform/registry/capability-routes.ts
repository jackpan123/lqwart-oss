export type CapabilityRoute = { constraints: string | null };
export type PrioritizedCapabilityRoute = CapabilityRoute & {
  /** registry model_provider_route.priority:数值小 = 优先。 */
  priority: number;
};

/**
 * Returns every enabled registry row whose constraint set covers the
 * requested capability lane. Compatibility data without a usable constraint
 * array remains unrestricted; callers decide whether zero, one, or many
 * matches are acceptable.
 */
export function matchingCapabilityRoutes<T extends CapabilityRoute>(
  routes: readonly T[],
  capability: string | undefined
): T[] {
  const lane = capability?.split('.').pop();

  return routes.filter((route) => {
    if (!route.constraints || !lane) return true;
    try {
      const parsed: unknown = JSON.parse(route.constraints);
      return Array.isArray(parsed) ? parsed.includes(lane) : true;
    } catch {
      return true;
    }
  });
}

export type CapabilityRouteResolution<T> =
  | { outcome: 'selected'; route: T }
  | { outcome: 'none' }
  | { outcome: 'ambiguous' };

/**
 * 从能力匹配行里挑**唯一可执行路由**:最高优先级(priority 数值最小)独占
 * 时选它;同优先级并列 = 配置真歧义(没有确定性赢家),交调用方拒绝;
 * 无匹配 = 该能力无供给。
 *
 * 为什么不是「恰好一行才放行」:历史数据里主路由(fal 50)常伴一条更低
 * 优先级的休眠逃生行(openrouter 100),视频三模型至今如此;且迁移与代码
 * 分属两条部署链,严格单行会在迁移落库前把双路由模型整批打死。优先级取首
 * 与 0022 之前的受理行为一致,迁移把数据收敛成单行只是清理,不再是前置
 * 条件。
 */
export function resolveCapabilityRoute<T extends PrioritizedCapabilityRoute>(
  routes: readonly T[],
  capability: string | undefined
): CapabilityRouteResolution<T> {
  const matches = matchingCapabilityRoutes(routes, capability);
  if (matches.length === 0) return { outcome: 'none' };
  let top = matches[0];
  for (const route of matches) {
    if (route.priority < top.priority) top = route;
  }
  const tied = matches.filter((route) => route.priority === top.priority);
  if (tied.length > 1) return { outcome: 'ambiguous' };
  return { outcome: 'selected', route: top };
}
