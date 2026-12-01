'use client';

import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { getAuthClient, useSession } from '@/core/auth/client';
import {
  onUserSignal,
  startUserSignalSocket,
  stopUserSignalSocket,
} from '@/shared/lib/user-signal-socket';
import { User } from '@/shared/models/user';

/** 一串结算信号(制作运行一棒能结好几单)合并成一次积分重拉。 */
const CREDITS_SIGNAL_DEBOUNCE_MS = 800;

/**
 * 积分三口径：
 * balance = ACTIVE grant 总和；held = 生成中冻结；available = balance − held。
 * remainingCredits 是兼容旧键，语义已升级为 available（held=0 时与旧口径一致）。
 */
export interface CreditsSummaryState {
  remainingCredits: number;
  balanceCredits: number;
  heldCredits: number;
  availableCredits: number;
}

export interface ContextValue {
  user: User | null;
  setUser: (user: User | null) => void;
  isCheckSign: boolean;
  setIsCheckSign: (isCheckSign: boolean) => void;
  isShowSignModal: boolean;
  setIsShowSignModal: (show: boolean) => void;
  /** 弹窗初始视图——Login→sign-in,Start for Free→sign-up。 */
  signModalMode: 'sign-in' | 'sign-up';
  /** 按指定初始视图打开登录弹窗;省参默认 sign-in(旧 setIsShowSignModal(true) 调用方语义不变)。 */
  openSignModal: (mode?: 'sign-in' | 'sign-up') => void;
  configs: Record<string, string>;
  /** 三口径积分快照；未加载/未登录时为 null（UI 显示骨架而非假数字）。 */
  credits: CreditsSummaryState | null;
  fetchConfigs: () => Promise<void>;
  /** 拉取三口径积分（生成链路 onSettled 的对接点）。 */
  refreshCredits: () => Promise<void>;
  /** 拉全量档案。返回是否成功 —— 桥接层靠它区分「瞬断该重试」与「已同步」。 */
  fetchUserInfo: () => Promise<boolean>;
  showOneTap: (configs: Record<string, string>) => Promise<void>;
}

/**
 * 瞬断重试退避表。生产 Worker 冷启的 DB 瞬断（已知观察项：部署后首访落在
 * 冷 isolate 上，首个 Hyperdrive 连接偶发失败，刷新即好）通常一两秒内自愈；
 * 三档退避共 ~7s，仍失败就按真故障收手，不做无限轮询。get-session 客户端
 * 另有 2s 节流地板（core/auth/client.ts），实际间隔 = max(退避, 节流)。
 */
const TRANSIENT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;

function profileCredits(value: User['credits']): CreditsSummaryState | null {
  if (
    !value ||
    typeof value.balanceCredits !== 'number' ||
    typeof value.heldCredits !== 'number' ||
    typeof value.availableCredits !== 'number' ||
    ![
      value.remainingCredits,
      value.balanceCredits,
      value.heldCredits,
      value.availableCredits,
    ].every(Number.isFinite)
  )
    return null;
  return {
    remainingCredits: value.remainingCredits,
    balanceCredits: value.balanceCredits,
    heldCredits: value.heldCredits,
    availableCredits: value.availableCredits,
  };
}

function creditOwnerKey(user: User): string | undefined {
  if (user.activeOwner === undefined) return undefined;
  return `${user.activeOwner?.ownerType ?? 'user'}:${user.activeOwner?.ownerId ?? user.id}`;
}

const AppContext = createContext({} as ContextValue);

export const useAppContext = () => useContext(AppContext);

export const AppContextProvider = ({ children }: { children: ReactNode }) => {
  const [configs, setConfigs] = useState<Record<string, string>>({});

  // sign user
  const [user, setUser] = useState<User | null>(null);
  const userRef = useRef<User | null>(null);

  /*
   * 会话检查态。初值必须是**两端一致的常量 true**:此前写
   * `!!envConfigs.auth_secret` —— auth_secret 是 server-only secret,客户端
   * bundle 里恒为空,于是 SSR 渲染「检查中骨架」、client 首帧渲染「未登录簇」,
   * 顶栏**每次加载必 hydration mismatch**,React 把整棵树在客户端重建 ——
   * 重建窗口内布局中间态 + 事件未挂载,表现为「页面刚加载的头几秒点击丢失」
   * (先在自动化里反复撞上,elementFromPoint 抓到过重排中间态)。
   * 检查完毕的翻转归位于下方 useSession 同步 effect:settle 后无论有无
   * 会话都会 setIsCheckSign(false),不会卡骨架。
   */
  const [isCheckSign, setIsCheckSign] = useState(true);

  // show sign modal
  const [isShowSignModal, setIsShowSignModal] = useState(false);
  const [signModalMode, setSignModalMode] = useState<'sign-in' | 'sign-up'>(
    'sign-in'
  );
  const openSignModal = useCallback(
    (mode: 'sign-in' | 'sign-up' = 'sign-in') => {
      setSignModalMode(mode);
      setIsShowSignModal(true);
    },
    []
  );

  // credits summary (three figures; null until first successful fetch)
  const [credits, setCredits] = useState<CreditsSummaryState | null>(null);
  const latestCreditsRefresh = useRef<{
    userId: string;
    ownerKey: string | undefined;
    credits: CreditsSummaryState;
  } | null>(null);

  /** Public settings (sign-in providers, feature flags). Failures leave the previous value. */
  const fetchConfigs = useCallback(async () => {
    try {
      const res = await fetch('/api/config/get-configs', { method: 'POST' });
      const body = res.ok ? await res.json() : null;
      if (body?.code === 0) setConfigs(body.data);
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') console.warn('[app] loading public settings failed', error);
    }
  }, []);

  /*
   * 公开配置在 Provider 挂载时拉一次(2026-09-11 线上实锤):此前唯一的调用方是
   * 旧主题 header 里的 SignUser,而那个组件在现网根本没挂载 —— 于是登录弹窗
   * (/home 的 Login、所有「生成需登录」的门)拿到的 configs 永远是空对象,
   * 后台配好的 Google 登录钮只在服务端注入配置的独立页 /sign-in 出现,弹窗里
   * 从来没有;定价页的支付开关同理。载荷只有几个公开键,一次即可。
   */
  useEffect(() => {
    void fetchConfigs();
  }, [fetchConfigs]);

  // 拉取三口径积分快照。生成链路（hook 轨）在 onSettled 里
  // `refreshCredits?.()` 对接；受理→结算期间 held 的增减由此透出到 UI。
  const refreshCredits = useCallback(async () => {
    try {
      const requestUser = userRef.current;
      if (!requestUser) {
        return;
      }

      const resp = await fetch('/api/user/get-user-credits', {
        method: 'POST',
      });
      if (!resp.ok) {
        throw new Error(`fetch failed with status: ${resp.status}`);
      }
      const { code, message, data } = await resp.json();
      if (code !== 0) {
        throw new Error(message);
      }

      const currentUser = userRef.current;
      if (currentUser?.id !== requestUser.id) return;
      const requestOwner = creditOwnerKey(requestUser);
      const currentOwner = creditOwnerKey(currentUser);
      if (requestOwner && currentOwner && requestOwner !== currentOwner) return;
      latestCreditsRefresh.current = {
        userId: requestUser.id,
        ownerKey: currentOwner ?? requestOwner,
        credits: data,
      };
      setCredits(data);
      // 兼容：既有消费方（generator 等）仍读 user.credits.remainingCredits，
      // 该键语义已随 API 升级为 available（held=0 时数值与旧口径一致）。
      setUser((prev) => (prev ? { ...prev, credits: data } : prev));
    } catch (e) {
      if (process.env.NODE_ENV !== 'production') {
        console.log('fetch user credits failed:', e);
      }
    }
  }, []);

  const fetchUserInfo = useCallback(async (): Promise<boolean> => {
    const refreshAtStart = latestCreditsRefresh.current;
    try {
      const resp = await fetch('/api/user/get-user-info', {
        method: 'POST',
      });
      if (!resp.ok) {
        throw new Error(`fetch failed with status: ${resp.status}`);
      }
      const { code, message, data } = await resp.json();
      if (code !== 0) {
        throw new Error(message);
      }

      const latest = latestCreditsRefresh.current;
      // A generation may settle while this slower profile request is pending.
      // Preserve its newer credit refresh, but never across known workspaces.
      const profile =
        latest &&
        latest !== refreshAtStart &&
        latest.userId === data.id &&
        (latest.ownerKey === undefined ||
          latest.ownerKey === creditOwnerKey(data))
          ? { ...data, credits: latest.credits }
          : data;
      setUser(profile);
      const snapshot = profileCredits(profile.credits);
      if (snapshot) setCredits(snapshot);
      return true;
    } catch (e) {
      if (process.env.NODE_ENV !== 'production') {
        console.log('fetch user info failed:', e);
      }
      return false;
    }
  }, []);

  /** Google One Tap prompt. Dismissals and FedCM errors are expected and stay silent. */
  const showOneTap = useCallback(async (publicConfigs: Record<string, string>) => {
    try {
      await getAuthClient(publicConfigs).oneTap({ callbackURL: '/' });
    } catch {
      // the visitor closed or declined the prompt
    }
  }, []);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // credits 镜像：重试判据要读「已提交」的值，闭包帧会撒谎。
  const creditsRef = useRef<CreditsSummaryState | null>(null);
  useEffect(() => {
    creditsRef.current = credits;
  }, [credits]);

  // session→context 桥接（W2 门禁旅程抓获的缺口）：user 此前只被登录
  // 表单与未挂载的旧 header 组件 setUser——整页进入任何页面时已登录
  // 用户在 context 里恒为 null（顶栏显示 Login、V2 生成提交不可达）。
  // 这里以 better-auth 的 useSession 为准同步：session 出现且与当前
  // user 不同 → fetchUserInfo 拉全量档案；session 判定为空 → 清空。
  // isCheckSign 的「检查完毕」翻转也归位于此（其原设计意图位）。
  //
  // 2026-08-12 冷启瞬断修复：**请求报错 ≠ 未登录**。此前 get-session /
  // get-user-info 撞上冷启 DB 瞬断（500）会被直接结论成「登出」→ 顶栏
  // 渲染 Login，实际 cookie 还在、刷新即好。现在报错走有限次退避重试，
  // 服务端明确说「无会话」（无 error 的空 session）才落未登录结论。
  const {
    data: session,
    isPending: sessionPending,
    isRefetching: sessionRefetching,
    error: sessionError,
    refetch: refetchSession,
  } = useSession();
  const sessionRetryRef = useRef(0);
  const profileRetryRef = useRef(0);
  useEffect(() => {
    if (sessionPending || sessionRefetching) return;
    const sessionUserId = session?.user?.id ?? null;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    if (sessionUserId) {
      sessionRetryRef.current = 0;
      if (userRef.current?.id === sessionUserId) {
        profileRetryRef.current = 0;
        setIsCheckSign(false);
      } else {
        // 会话在、档案没拉下来（瞬断典型面）：自带重试链，不靠 effect 重跑。
        const syncProfile = () => {
          void fetchUserInfo().then((ok) => {
            if (cancelled) return;
            if (ok) {
              profileRetryRef.current = 0;
              setIsCheckSign(false);
              return;
            }
            const attempt = profileRetryRef.current;
            if (attempt >= TRANSIENT_RETRY_DELAYS_MS.length) {
              // 档案彻底拉不下来：放行成未登录展示（刷新兜底），但不清
              // session —— 下一次导航/聚焦重查时还会再试。
              setIsCheckSign(false);
              return;
            }
            profileRetryRef.current = attempt + 1;
            timer = setTimeout(syncProfile, TRANSIENT_RETRY_DELAYS_MS[attempt]);
          });
        };
        syncProfile();
      }
      return () => {
        cancelled = true;
        if (timer) clearTimeout(timer);
      };
    }

    // 会话为空但 get-session 报了错：这是「问不到」不是「没有」。退避后
    // refetch；结果（成功/新错误对象）都会改 atom 触发本 effect 重跑，链
    // 由此续上。重试期间不动 user、不翻 isCheckSign。
    if (
      sessionError &&
      sessionRetryRef.current < TRANSIENT_RETRY_DELAYS_MS.length
    ) {
      const attempt = sessionRetryRef.current;
      sessionRetryRef.current = attempt + 1;
      timer = setTimeout(() => {
        void refetchSession();
      }, TRANSIENT_RETRY_DELAYS_MS[attempt]);
      return () => {
        if (timer) clearTimeout(timer);
      };
    }

    // 真·未登录，或重试耗尽。耗尽 + 手上还有 user 时**不清**：错误证明不了
    sessionRetryRef.current = 0;
    profileRetryRef.current = 0;
    if (userRef.current && !sessionError) {
      setUser(null);
    }
    setIsCheckSign(false);
    return () => {
      cancelled = true;
    };
  }, [
    session?.user?.id,
    sessionPending,
    sessionRefetching,
    sessionError,
    fetchUserInfo,
    refetchSession,
  ]);

  // credits 进 user 不改 id），不会自触发循环。失败同样按瞬断重试——积分
  // chip 骨架永挂也是「登录壳没立起来」的一部分（refreshCredits 自吞错误，
  // 成败只能看 creditsRef 是否落值）。
  useEffect(() => {
    if (!user?.id) {
      setCredits(null);
      return;
    }
    const snapshot = profileCredits(user.credits);
    if (snapshot) {
      setCredits(snapshot);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = (round: number) => {
      void refreshCredits().then(() => {
        if (cancelled || creditsRef.current !== null) return;
        if (round >= TRANSIENT_RETRY_DELAYS_MS.length) return;
        timer = setTimeout(
          () => attempt(round + 1),
          TRANSIENT_RETRY_DELAYS_MS[round]
        );
      });
    };
    attempt(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [user?.id, refreshCredits]);

  /*
   * 用户级状态信号(contracts/user-signal.ts):受理 / 结算 / 制作推进都在
   * 服务端发生(agent 回合、制作运行、别的标签页),本页的生成回调看不到 ——
   * 此前积分 chip 要等下一次本页操作才会动。登录即挂一条 `user:` 频道,
   * 收到 jobs / production / 重连 resync 就重拉三口径。
   */
  useEffect(() => {
    if (!user?.id) {
      stopUserSignalSocket();
      return;
    }
    startUserSignalSocket(user.id);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = onUserSignal(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void refreshCredits();
      }, CREDITS_SIGNAL_DEBOUNCE_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [user?.id, refreshCredits]);

  const value = useMemo(
    () => ({
      user,
      setUser,
      isCheckSign,
      setIsCheckSign,
      isShowSignModal,
      setIsShowSignModal,
      signModalMode,
      openSignModal,
      configs,
      credits,
      fetchConfigs,
      refreshCredits,
      fetchUserInfo,
      showOneTap,
    }),
    [
      user,
      isCheckSign,
      isShowSignModal,
      signModalMode,
      openSignModal,
      configs,
      credits,
      fetchConfigs,
      refreshCredits,
      fetchUserInfo,
      showOneTap,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};
