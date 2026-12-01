/**
 * 不发导航地改地址栏(LQW-257)。工作台换模型 / 恢复记忆模型时只改 URL 段,
 * 不能用 router.replace —— 动态段一换值,Next 会把整棵工作台重挂载,已填的
 * prompt 和参考图全丢。改用 history.replaceState 就得跟 Next 的路由器对好账:
 *
 * 1. Next 16 的 AppRouter 在**自己的** useEffect 里给 history.replaceState 打
 *    补丁:外部改写经补丁 → 派发 ACTION_RESTORE,路由器的 canonicalUrl 跟着
 *    变;并把 __NA / 路由树从当前 state 抄进新 state。React 挂载 effect 子先
 *    父后,整页水合时工作台面板的挂载 effect 早于补丁安装 —— 这时直接调原生
 *    replaceState,canonicalUrl 仍是旧段,之后路由器任何一次状态提交
 *    (HistoryUpdater)都按旧段把地址写回去,history.state 也被 null 冲掉 __NA。
 *    所以挂载期的改写传 `defer: true`,推到 setTimeout(0) 之后:同一次提交的
 *    被动 effect 已全部跑完,补丁一定装好了。
 * 2. 传给补丁的 state **不能带 __NA**:补丁看到 __NA 就当是路由器自己的写入
 *    直接放行,不同步 canonicalUrl(等于没修)。所以剥掉 __NA / _N 再交给它,
 *    由补丁把 __NA 和路由树原样抄回;其余自定义键保留。
 * 3. 兜底:补丁不在(测试环境 / 非 Next 宿主)时剥掉的 __NA 不会被抄回,
 *    这里补写一次原 state,popstate 那条「无 __NA 就整页 reload」的路不被误触。
 *
 * client-only:只在浏览器调用;SSR 下无 window 直接返回。
 */

type HistoryState = Record<string, unknown>;

export type ReplaceUrlOptions = {
  /** 挂载期调用传 true:推到 setTimeout(0) 之后,等 Next 的 history 补丁装好。 */
  defer?: boolean;
};

/**
 * @param target 目标地址(path + search),或一个在**执行时**才算地址的函数
 *   (defer 时按那一刻的 location 算,不拿挂载那一帧的旧值);返回 null = 不改。
 */
export function replaceUrlKeepingRouterState(
  target: string | (() => string | null),
  options: ReplaceUrlOptions = {}
): void {
  if (typeof window === 'undefined') return;
  const run = () => {
    const url = typeof target === 'function' ? target() : target;
    // 已经是目标地址就不写:省一次路由器 RESTORE,也不给历史记录添噪声。
    if (!url || url === window.location.pathname + window.location.search) {
      return;
    }
    const current: HistoryState =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as HistoryState)
        : {};
    const { __NA, _N, ...rest } = current;
    window.history.replaceState(rest, '', url);
    const after = window.history.state as HistoryState | null;
    if ((__NA || _N) && !after?.__NA && !after?._N) {
      window.history.replaceState({ ...(after ?? {}), ...current }, '', url);
    }
  };
  if (options.defer) {
    window.setTimeout(run, 0);
  } else {
    run();
  }
}
