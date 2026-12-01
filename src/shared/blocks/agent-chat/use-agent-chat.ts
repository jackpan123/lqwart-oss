'use client';

/**
 * agent 聊天数据环(P4b;2026-08-31 抽到 agent-chat/ 与 Agent Ori 共用):
 * 快照装载 + 发消息 + 回合内轮询直播。
 *
 * 域相关的三处由参数注入:三条端点 URL、六句错误文案、回合收尾回调
 * (Director 用它 reload 分镜板)。传输与接力逻辑本身没有域概念。
 *
 * 直播机制:POST /messages 抢到锁后吐 **NDJSON 流**(修订 R1:几分钟不
 * 吐字节的响应会被边缘掐断),`accepted` → 每 15s `ping` → `done`;抢锁前
 * 的拒绝仍是普通 JSON 信封,故按 content-type 分流读。流只表示「回合还
 * 活着」;期间每 1.2s 用 GET ?after=lastSeq 增量拉事件,**事件真相恒在
 * 轮询这边**,流断了轮询照样能看到终点。事件按 seq 去重合并,轮询与收尾
 * GET 重叠不重行。回合终点恒有一条**终态事件**(2026-09-06 起四选一:
 * awaiting_user_input / done / stopped / error,判据是契约层的
 * `isAgentTurnTerminalKind`;此前只有 awaiting_user_input 一种),
 * 所以 sending 的释放以「看到终点事件」为准 —— POST 网络断了(而服务端
 * 回合还在跑)也继续追到终点,不提前解禁输入误导重发(审查实锤)。
 *
 * 「收下了」与「跑完了」是**两件事**(2026-09-06 拆开):`send()` 返回的是
 * 前者,断线追不到终点时不再把用户刚发的话退回输入框(J-1 会让用户重发,
 * 潜在重复扣费)。回合还活不活着优先信服务端的 `session.turnRunning`。
 *
 * GAP-1 §8.2 起还有**自动接力**:回合终点事件带 `autoContinue` 就说明活
 * 没干完,这里自动再发一条隐藏的 `[continue]` 接着跑,`sending` 全程不落
 * (它的进度计时器中途归零,就是新回合开始)。刹车是 stopRelay()。
 *
 * 批⑨(09-04)加了 **WebSocket 快路**:会话装载后向 `/api/agent/ws-token`
 * 换一枚短命 token,连 `wss://{host}/api/agent/ws?token=…`(Cloudflare
 * Durable Object 中枢),服务端每落一批事件就推 `{type:'events'}` 帧,这里
 * 直接 `mergeEvents`;握手帧 `{type:'hello', seq}` 比本地尾巴新就拉一次增量
 * 快照对账。**事件真相仍在 DB**:WS 开着时 sending 期间的轮询只是把间隔
 * 放宽到 6s 兜底,WS 关了立刻回 1.2s;token 端点 404/501(本地 dev、Cloud
 * Run、没有 DO)→ 静默不连,一切与没有这条快路时完全一样。不 sending 时
 * 仍不轮询,但 WS 常开 —— 别的标签页/设备上跑的回合也看得到。
 *
 * 快路是**有损**的(publish 失败只 warn、DO 重置、并发两批丢一批),所以对账
 * 不能只从尾巴往后拉:推送帧露出洞(首个 seq 比本地尾巴 +1 还大)就记下洞底,
 * 立刻、且此后每次对账都从洞底拉,直到 DB 把区间连续补齐。换会话用「装载
 * 代号」隔离:旧连接的帧 / 在途的旧快照回来时代号已变,一律丢弃,免得旧会话
 * 的事件按 seq 把新会话的顶掉。重连退避只在连接稳过 10s 后才归零,并带抖动
 * —— 「接受升级后立刻关」的中枢不许把所有标签页打成每秒一拍的换 token 风暴。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { wsCloseIsFinal } from '@/platform/relay/ws-token';

import { useAppContext } from '@/shared/contexts/app';
import {
  AGENT_CONTINUE_TEXT,
  AGENT_MAX_AUTO_HOPS,
  AgentEvent,
  isAgentTurnTerminalKind,
  type AgentChatAttachment,
  type AgentChatReference,
  type AgentSessionBase,
  type AgentUiBlockSubmission,
} from '@/shared/contracts/agent-chat';
import type { DirectorProductionInput } from '@/shared/contracts/director-production';

import { normalizeUiBlockSubmission } from './ui-block-submission';

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

interface AgentSnapshot {
  session: AgentSessionBase;
  events: AgentEvent[];
  configured: boolean;
}

/** 三条端点 —— 每个 agent 域自己的路由前缀。 */
export interface AgentChatEndpoints {
  /** GET 快照(after>0 时增量拉);后端返回 {session, events, configured}。 */
  snapshot: (after: number) => string;
  /** POST 发消息(一个回合);抢到锁后吐 NDJSON 流。 */
  messages: (sessionId: string) => string;
  /** PATCH 会话偏好(模型 / Ask-Auto)。 */
  session: (sessionId: string) => string;
  /**
   * POST 停掉**正在跑的那一棒**(资金级:此前跑起来的回合停不掉,只能等它
   * 把积分烧完)。不给就按 `messages()` 的地址把结尾的 `/messages` 换成
   * `/stop` —— 域没实现这条路由时它 404,客户端静默回落到「只停自动接力」,
   */
  stop?: (sessionId: string) => string;
  /**
   * POST 积分门的两个动作(`credit_gate_resume` / `transient_gate_dismiss`)。
   *
   * 「回合跑到一半积分不够」会落一张 `credit_topup_gate` 卡并把断点写进会话
   * 便签;用户充值后按 Continue 走这条路由 —— 服务端复查余额、把断点喂回
   * 模型,**原地续跑**,不必把整条需求重说一遍(`agent-contract-08`)。
   *
   * 不给就按 `messages()` 的地址推(`…/messages` → `…/resume`);域没实现
   * 这条路由时它 404,卡上的两颗钮会明确报「这件事已经不在等了」,而不是
   * 假装点了有用。
   */
  resume?: (sessionId: string) => string;
  /**
   * 实时推送中枢的域名(批⑨):给了才会去换 token 连 WebSocket;不给 =
   * 只有轮询。DO 名 = `${wsKind}:${sessionId}`,两域各传一个字。
   */
  wsKind?: 'ori' | 'director';
}

/** 六句错误文案 —— 每个域称呼 agent 的说法不同。 */
export interface AgentChatErrorCopy {
  /** 服务端回合自己报错收尾。 */
  turnFailed: string;
  /** 上一回合还没跑完。 */
  conflict: string;
  insufficientCredits: string;
  unreachable: string;
  /** 直播流断了、且追不到终点。 */
  connectionLost: string;
}

/**
 * POST 断连后继续追终点的时限。
 *
 * **必须 ≥ 服务端回合硬超时**,否则客户端会在回合还活着的时候判它死了
 * (GAP-1 P2 把 `TURN_TIMEOUT_MS` 提到 240s,这里 200s 就成了活的回归)。
 *  定 300s = 240s 回合 + 一分钟余量。
 */
const TURN_RECOVERY_MS = 210_000;

/**
 * 恢复窗口里「多久没有新事件才判死」。
 *
 * 固定倒计时不够用:一条正常的自主回合可以连着几分钟只在等渲染,而它
 * 每完成一步都会往事件日志写一条 —— **有新事件就说明它活着**,把窗口
 * 往后推即可。只有真的连着这么久一个字节都没写,才认为回合没了。
 *
 * 2026-09-06 从 90s 提到 150s(= 服务端单回合硬超时 TURN_TIMEOUT_MS):
 * 一个回合完全可以整棒不写事件(一句 check_generation 等 45 秒 + 一次慢
 * LLM 调用就够了),90 秒的窗口会把**还活着**的回合判死,报一句
 * 「Lost the live connection」,而 composer 会把用户刚发的话原样退回输入框
 * —— 用户以为没发出去,重发,潜在重复扣费(2026-09-05 生产实测 J-1)。
 * 而且现在有了 `session.turnRunning`:服务端说锁还在手上就一直等,
 * 这个倒计时只在拿不到那一位时才当兜底。
 */
const TURN_IDLE_GIVE_UP_MS = 150_000;

/**
 * 接力回合之间的间隔。服务端在回合返回前就 `releaseDirectorAgentTurn` 了,
 * 正常路径上不需要等;但 POST 断连、靠轮询看到终点事件的那条路上,锁的释放
 * 与我们看到终点之间有个窄窗口 —— 贴着发下一条会吃 409。
 */
const RELAY_GAP_MS = 1_000;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** sending 期间的轮询间隔:WS 没开时它就是直播主路。 */
const POLL_FAST_MS = 1_200;
/** WS 开着时每几拍才拉一次快照(5 × 1.2s = 6s)—— 只是兜底,主路是推送帧。 */
const POLL_LIVE_EVERY = 5;
/** 换 WebSocket 短命 token 的端点(车道 S 的路由;4xx/501 = 这里没有中枢)。 */
const WS_TOKEN_PATH = '/api/agent/ws-token';
/** token 端点没给 url 时的默认连接路径(自定义 worker 入口在这条路径上升级)。 */
const WS_PATH = '/api/agent/ws';
/** 心跳周期:中枢是 Hibernation API,空闲连接会被边缘掐,25s 一条 ping 保活。 */
const WS_HEARTBEAT_MS = 25_000;
/** 断线重连指数退避:1s → 30s 封顶。 */
const WS_BACKOFF_MIN_MS = 1_000;
const WS_BACKOFF_MAX_MS = 30_000;
/**
 * 退避抖动:每档再加最多 25% 的随机量。中枢重启后所有标签页别在同一秒整齐
 * 重连、再在同一秒各拉一次对账快照。
 */
const WS_BACKOFF_JITTER = 0.25;
/**
 * 连接开着多久才算「稳」。退避计数只在稳过这一段之后掉线才归零 —— 之前是
 * onopen 就归零,中枢「接受升级后立刻关」(hello 路径抛异常、DO 部署/驱逐)
 * 时客户端就永远 1s 一拍换 token + 重连,指数退避形同虚设(审查实锤)。
 */
const WS_STABLE_MS = 10_000;
/** WebSocket.OPEN —— 不从构造器上读,免得注入的假类没挂静态常量。 */
const WS_READY_OPEN = 1;
/**
 * 无帧看门狗(2026-09-06,J-1 的一半根因)。
 *
 * 心跳是**客户端**发的,而浏览器把后台标签页的定时器压到分钟级 —— 标签页
 * 一进后台心跳就停摆,服务端这边又没有任何探活,于是死连接要等到下一次
 * 服务端 ping、客户端 pong,客户端只用看门狗判死
 * 我们保留运行时零成本的 auto-response(DO 侧 setWebSocketAutoResponse),
 * 另外补上这条看门狗:45 秒一个字节都没收到就主动关掉,走正常重连。
 */
const WS_IDLE_DEAD_MS = 45_000;
const WS_WATCHDOG_TICK_MS = 10_000;
/**
 * 现在只有一种:停止。断线那一瞬点的停止不能就这么丢了 —— 丢了就是
 * 「我按了停止,它还在烧钱」。
 */
const CONTROL_RETRY_MAX = 6;
/** 控制帧重投的间隔。 */
const CONTROL_RETRY_MS = 2_000;
/**
 * 停止送达后,等 `stopped` 事件的宽限期;等不到就自己把 `sending` 放了。
 *
 * 2026-09-06 生产实测:点停止 → 服务端确实停了(积分不再掉)、可**前端一直
 * 卡在 loading**,输入框禁用,刷新页面才恢复。原因是 `sending` 的释放挂在
 * `runTurn` 返回上,而那一棒的 HTTP 早已被 abort、终点事件又走的是断掉的
 * WS —— 两条路都到不了。服务端已经确认收下停止请求,界面没有理由继续锁着。
 */
const STOP_SETTLE_GRACE_MS = 4_000;

type WsTokenResult =
  | { status: 'ok'; url: string }
  /** 4xx / 501 / 响应不成形:这个部署面没有中枢,本会话不再试。 */
  | { status: 'unavailable' }
  /** 网络错 / 其它 5xx:瞬时故障,按退避再试。 */
  | { status: 'retry' };

/**
 * 向 token 端点换一枚 5 分钟的连接 token,并拼出 ws(s) 地址。
 *
 * 响应两种形状都认:仓库信封 `{success, data:{token,url}}` 与裸 `{token,url}`。
 * `url` 给了就信它(相对路径拼上 host;绝对 ws(s) 地址原样用),没给就按
 * `WS_PATH?token=` 拼。**任何失败都不抛**,调用方按 status 分流。
 */
async function requestWsUrl(
  kind: 'ori' | 'director',
  sessionId: string
): Promise<WsTokenResult> {
  let res: Response;
  try {
    res = await fetch(WS_TOKEN_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, sessionId }),
    });
  } catch {
    return { status: 'retry' };
  }
  if (!res.ok) {
    return res.status >= 500 && res.status !== 501
      ? { status: 'retry' }
      : { status: 'unavailable' };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { status: 'unavailable' };
  }
  const envelope = body as { data?: unknown } | null;
  const data =
    envelope &&
    typeof envelope === 'object' &&
    envelope.data &&
    typeof envelope.data === 'object'
      ? envelope.data
      : body;
  const token = (data as { token?: unknown } | null)?.token;
  const path = (data as { url?: unknown } | null)?.url;
  if (typeof token !== 'string' || !token) return { status: 'unavailable' };
  const raw =
    typeof path === 'string' && path
      ? path
      : `${WS_PATH}?token=${encodeURIComponent(token)}`;
  const withToken = raw.includes('token=')
    ? raw
    : `${raw}${raw.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  if (/^wss?:\/\//i.test(withToken)) return { status: 'ok', url: withToken };
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return {
    status: 'ok',
    url: `${scheme}://${window.location.host}${withToken.startsWith('/') ? '' : '/'}${withToken}`,
  };
}

/** 回合终点事件上的「还没干完」标志。 */
function autoContinueOf(
  payload: unknown
): { hop: number; resumeAfterMs: number } | null {
  if (!payload || typeof payload !== 'object') return null;
  const relay = (payload as { autoContinue?: unknown }).autoContinue;
  if (!relay || typeof relay !== 'object') return null;
  const hop = (relay as { hop?: unknown }).hop;
  if (!(typeof hop === 'number' && Number.isFinite(hop) && hop > 0))
    return null;
  /*
   * 服务端建议的接力间隔(短回合架构):渲染在途时是 45s —— 贴着发只会
   * 让下一棒白问一轮、白扣一笔 token。缺省回落 1s(旧事件没有这个字段)。
   * 夹上限防脏数据把接力冻住。
   */
  const rawResume = (relay as { resumeAfterMs?: unknown }).resumeAfterMs;
  const resumeAfterMs =
    typeof rawResume === 'number' && Number.isFinite(rawResume)
      ? Math.min(Math.max(rawResume, 0), 120_000)
      : 1_000;
  return { hop, resumeAfterMs };
}

export function useAgentChat({
  resetKey,
  endpoints,
  errorCopy,
  enabled,
  onTurnSettled,
  turnContext,
}: {
  /**
   * 换它 = 换了一条聊天,清空事件并重取快照。Director 传 storyId,
   * Ori 传 sessionId。
   *
   * ⚠️ 必须显式传:endpoints 走 ref(每帧新引用不能进依赖),快照函数
   * 因此恒稳定 —— 没有这把钥匙,客户端在两条聊天之间导航时组件实例被
   * 复用,聊天不会重取,新会话里显示的还是上一条的事件。
   */
  resetKey: string;
  endpoints: AgentChatEndpoints;
  errorCopy: AgentChatErrorCopy;
  enabled: boolean;
  /** 回合收尾后跑一次(Director: board.reload)。 */
  onTurnSettled?: () => void;
  /**
   * 每一棒都随请求体带上的域字段(Director:界面语言 `locale`)。发消息与
   * 续跑两条端点都带;共用层只透传,服务端按域解释。
   */
  turnContext?: Record<string, unknown>;
}) {
  const { refreshCredits } = useAppContext();
  const [session, setSession] = useState<AgentSessionBase | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [configured, setConfigured] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * WebSocket 快路当前是否开着 —— 只用来决定轮询节奏(开着 6s 兜底 / 关着
   * 1.2s 主路)。走 ref 不走 state:轮询计时器不该随连接开合重建。
   */
  const liveOpenRef = useRef(false);
  const aliveRef = useRef(true);
  /**
   * 装载代号:每次换会话(resetKey / enabled 变化)+1。WS 连接、在途快照、
   * PATCH 回包各自记着开始时的代号,回来时代号变了就丢 —— 换会话那一帧旧
   * socket 的 onmessage 还挂着(WS effect 的依赖是 session.id,要等
   * setSession(null) 的下一次渲染才拆),旧会话的帧会合进刚清零的 refs,新
   * 会话快照回来同 seq 反被当「已见过」丢掉(审查实锤)。aliveRef 挡不住这个:
   * 它在同一次提交里先假后真。
   */
  const loadGenRef = useRef(0);
  /**
   * 推送帧丢了露出的洞:洞底 = 发现时的本地尾巴。有洞时所有对账都从洞底拉
   * (DB 从 after 往后是连续的,一次就补齐),补上才清。
   */
  const holeFloorRef = useRef<number | null>(null);
  /** 每露一次洞 +1:补洞的快照回来时代号没变才算补上,在途期间又露新洞就不清。 */
  const holeVersionRef = useRef(0);
  const lastSeqRef = useRef(0);
  /** 事件流尾部的 kind(回合终点侦测:见 isAgentTurnTerminalKind 的四种)。 */
  const lastKindRef = useRef<string | null>(null);
  /** 尾部终点事件上的 autoContinue —— 自动接力的触发源。 */
  const relayRef = useRef<{ hop: number; resumeAfterMs: number } | null>(null);
  /**
   * 用户按了停止。两档:
   * - 本地:不再自动接下一棒(`stopRelayRef`);
   * - 服务端:POST 一次 stop 端点,正在跑的那一棒真的会被掐掉并落
   *   `stopped` 终态事件。第二档是资金级的 —— 第一档只是"跑完这一棒再停",
   *   而一棒里可能已经下了好几单渲染。
   */
  const stopRelayRef = useRef(false);
  const [relayStopped, setRelayStopped] = useState(false);
  /**
   * 断线那一瞬点的停止不能丢:HTTP 失败就留在这儿,按节拍重投到成功或耗尽。
   */
  const stopPendingRef = useRef<{
    sessionId: string;
    attemptsLeft: number;
  } | null>(null);
  /** 服务端此刻是否真有一棒在跑(快照里的 `session.turnRunning`)。 */
  const turnRunningRef = useRef<boolean | null>(null);

  /**
   * 事件列表的同步镜像 —— 合并**先写 ref 再 setState**,三个尾部 ref 因此
   * 在 `mergeEvents` 返回那一刻就是新的。
   *
   * 之前这些 ref 是在 `setEvents(prev => …)` 的 updater 里赋值的。React 只在
   * fiber 没有 pending 更新时才即时算 updater;fetchSnapshot 前一行刚
   * `setSession/…`,updater 就被推迟到下一次渲染 —— 而 `send()` 在
   * `await runTurn()` 之后**同一条微任务链**里读 `relayRef`,读到的还是上一
   * 次的 null,接力循环当场 break。症状:回合终点明明带 autoContinue,客户端
   * 却一棒都不接,渲染完成后聊天里永远没有收尾(09-02 生产实测,批⑦确认
   * 回执那一单;能不能中招取决于轮询有没有恰好抢在流结束前多渲染一帧,
   * 所以时好时坏)。
   */
  const eventsRef = useRef<AgentEvent[]>([]);
  const mergeEvents = useCallback((incoming: AgentEvent[]) => {
    if (incoming.length === 0) return;
    const prev = eventsRef.current;
    const seen = new Set(prev.map((e) => e.seq));
    const fresh = incoming.filter((e) => !seen.has(e.seq));
    if (fresh.length === 0) return;
    const next = [...prev, ...fresh].sort((a, b) => a.seq - b.seq);
    const tail = next[next.length - 1];
    eventsRef.current = next;
    lastSeqRef.current = tail.seq;
    lastKindRef.current = tail.kind;
    /* 终点事件才带接力标志;非终点尾巴一律清空,免得上一回合的标志
       被下一回合当成「还没干完」重放一次。
       终点判据走契约层的 `isAgentTurnTerminalKind`(2026-09-06 起有四种:
       awaiting_user_input / done / stopped / error)—— 写死其中一种的话,
       新会话上「回合永远不结束」,输入框永久禁用。 */
    relayRef.current = isAgentTurnTerminalKind(tail.kind)
      ? autoContinueOf(tail.payload)
      : null;
    setEvents(next);
  }, []);

  /* 端点与文案对象每帧都是新引用,进 useCallback 依赖会让快照函数每帧
     重建 —— 而它是装载 effect 的依赖,重建即整条聊天重取。走 ref。 */
  const endpointsRef = useRef(endpoints);
  endpointsRef.current = endpoints;
  const turnContextRef = useRef(turnContext);
  turnContextRef.current = turnContext;
  const errorCopyRef = useRef(errorCopy);
  errorCopyRef.current = errorCopy;
  const onTurnSettledRef = useRef(onTurnSettled);
  onTurnSettledRef.current = onTurnSettled;

  const fetchSnapshot = useCallback(
    async (after: number) => {
      const gen = loadGenRef.current;
      const holeVersion = holeVersionRef.current;
      try {
        const res = await fetch(endpointsRef.current.snapshot(after));
        const payload = (await res.json()) as Envelope<AgentSnapshot>;
        if (
          !payload.success ||
          !payload.data ||
          !aliveRef.current ||
          gen !== loadGenRef.current
        ) {
          return null;
        }
        setSession(payload.data.session);
        /* 服务端自己说的「锁还在不在我手上」。拿不到(Ori 的读面还没投影
           这一位)就留 null,恢复窗口回落到纯计时器。 */
        turnRunningRef.current =
          typeof payload.data.session.turnRunning === 'boolean'
            ? payload.data.session.turnRunning
            : null;
        setConfigured(payload.data.configured);
        setLoadFailed(false);
        mergeEvents(payload.data.events);
        /* 从洞底(或更早)拉回来的这份把洞补齐了;在途期间又露了新洞就留着。 */
        if (
          holeFloorRef.current !== null &&
          after <= holeFloorRef.current &&
          holeVersion === holeVersionRef.current
        ) {
          holeFloorRef.current = null;
        }
        return payload.data;
      } catch {
        return null;
      }
    },
    [mergeEvents]
  );

  /** 对账:有洞从洞底拉,没洞从尾巴拉。所有「拉到最新」的地方都走它。 */
  const reconcile = useCallback(
    () => fetchSnapshot(holeFloorRef.current ?? lastSeqRef.current),
    [fetchSnapshot]
  );

  /** 挂载装载:一次瞬时失败不许把聊天永久打瘫,退避重试三次。 */
  useEffect(() => {
    loadGenRef.current += 1;
    const gen = loadGenRef.current;
    aliveRef.current = true;
    lastSeqRef.current = 0;
    lastKindRef.current = null;
    relayRef.current = null;
    holeFloorRef.current = null;
    eventsRef.current = [];
    setEvents([]);
    setSession(null);
    setLoadFailed(false);
    if (enabled) {
      void (async () => {
        for (const delay of [0, 2000, 5000]) {
          if (delay > 0) await sleep(delay);
          if (!aliveRef.current || gen !== loadGenRef.current) return;
          const got = await fetchSnapshot(0);
          if (got) {
            if (got.session.turnRunning === false && relayRef.current) {
              setError(
                'Work paused before completion. Send a message to continue from the saved results.'
              );
            }
            return;
          }
        }
        if (aliveRef.current && gen === loadGenRef.current) setLoadFailed(true);
      })();
    }
    return () => {
      aliveRef.current = false;
    };
  }, [enabled, resetKey, fetchSnapshot]);

  /**
   * WebSocket 快路(批⑨):会话装载后连中枢,推送帧直接合并;整条生命周期
   * 与「这一条会话」绑定 —— 换会话 / 关页 / enabled 变假就关掉。
   *
   * 失败面全部静默:token 端点 4xx/501(这个部署面没有 DO)→ 本会话不再试;
   * 网络错 / 5xx / 连接断 → 指数退避重连(1s→30s),回前台立刻重连。任何一步
   * 出错都只是「没有快路」,轮询与页面照旧 —— 事件真相恒在 DB。
   *
   * 依赖是 session.id 不是 session:快照与 PATCH 每次都 setSession 一个新
   * 对象,按对象算依赖等于每次轮询都重连一遍。
   */
  const wsKind = endpoints.wsKind ?? null;
  const wsSessionId = session?.id ?? null;
  useEffect(() => {
    if (!enabled || !wsKind || !wsSessionId) return;
    if (typeof window === 'undefined' || typeof document === 'undefined')
      return;
    /* 没有 WebSocket 的环境(老浏览器 / 单测没注入假类)= 没有快路。 */
    const maybeCtor = typeof WebSocket === 'function' ? WebSocket : null;
    if (!maybeCtor) return;
    /* 守卫之后再取一次:嵌套的 connect() 里拿到的就是收窄过的类型。 */
    const WsCtor = maybeCtor;
    const kind = wsKind;
    const sid = wsSessionId;
    /* 这条连接属于哪一次装载:换会话后代号变了,它的一切回调都作废。 */
    const gen = loadGenRef.current;

    let closed = false;
    let unavailable = false;
    let connecting = false;
    let attempt = 0;
    let socket: WebSocket | null = null;
    /** 这条会话上是否已经成功连上过一次。 */
    let everOpened = false;
    /** 当前这条连接是**重连**(不是本次装载的第一次连上)。 */
    let resuming = false;
    /** 当前这枚 socket 开起来的时刻(Date.now);关了就清。 */
    let openedAt: number | null = null;
    /** 最后一次从这条连接上收到任何字节的时刻 —— 看门狗的唯一判据。 */
    let lastFrameAt = 0;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let watchdog: ReturnType<typeof setInterval> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    /* 已拆 / 已换会话:两种情况下这条连接都不该再碰共享的 refs。 */
    const stale = () => closed || gen !== loadGenRef.current;

    const stopHeartbeat = () => {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (watchdog) {
        clearInterval(watchdog);
        watchdog = null;
      }
    };
    /**
     * 掐掉当前这枚 socket。onclose 会接手重连 —— 不在这里直接 connect(),
     * 免得 socket 还没真关就又开一条。
     */
    const dropSocket = () => {
      const ws = socket;
      if (!ws) return;
      try {
        ws.close();
      } catch {
        // 已经在关了 —— onclose 照样会来。
      }
    };
    const clearRetry = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };
    const scheduleRetry = () => {
      if (closed || unavailable || retryTimer) return;
      const base = Math.min(
        WS_BACKOFF_MAX_MS,
        WS_BACKOFF_MIN_MS * 2 ** attempt
      );
      const delay = base + Math.floor(Math.random() * base * WS_BACKOFF_JITTER);
      attempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void connect();
      }, delay);
    };

    /**
     * 下行帧:events → 合并(帧对不上契约就回 DB 对账,不猜);hello → 中枢
     * 记的尾巴比本地新就拉增量;pong / 未知 / 坏 JSON / 二进制 → 忽略。
     */
    const handleFrame = (data: unknown) => {
      if (typeof data !== 'string') return;
      let frame: unknown;
      try {
        frame = JSON.parse(data);
      } catch {
        return;
      }
      if (!frame || typeof frame !== 'object') return;
      const type = (frame as { type?: unknown }).type;
      if (type === 'events') {
        const parsed = AgentEvent.array().safeParse(
          (frame as { events?: unknown }).events
        );
        if (!parsed.success) {
          /* 帧对不上契约:不猜着合并,回 DB 对账。 */
          void reconcile();
          return;
        }
        if (!aliveRef.current || parsed.data.length === 0) return;
        const before = lastSeqRef.current;
        mergeEvents(parsed.data);
        /*
         * 帧的首个 seq 比原尾巴 +1 还大 = 中间丢了一批(publish 失败只 warn、
         * 两批并发丢一批、DO 重置)。先把收到的合上(最新进展照常可见),再
         * 记下洞底立刻回 DB 补 —— 只按 seq 去重的合并自己永远发现不了这个洞,
         * 而丢的可能正是 Ori 的提问卡、tool_start/tool_end 的一半。两批乱序
         * 到达也会走到这里,多拉一次空增量而已。
         */
        const first = parsed.data.reduce(
          (min, e) => Math.min(min, e.seq),
          Number.POSITIVE_INFINITY
        );
        if (first > before + 1) {
          holeFloorRef.current =
            holeFloorRef.current === null
              ? before
              : Math.min(holeFloorRef.current, before);
          holeVersionRef.current += 1;
          void reconcile();
        }
        return;
      }
      if (type === 'hello') {
        const seq = (frame as { seq?: unknown }).seq;
        const ahead =
          typeof seq === 'number' &&
          Number.isFinite(seq) &&
          seq > lastSeqRef.current;
        /*
         * 三种要对账的情形:
         * 1. 中枢的尾巴比本地新;
         * 2. 本地还有没补上的洞;
         * 3. **重连回来、而中枢记的尾巴比本地还旧** —— 中枢被重置 / 休眠
         *    驱逐后它记的 seq 会回到 0,断线期间落库的事件既没推给我们、
         *    也不会露出"洞"(洞是从收到的帧里发现的),不主动问一次 DB 就
         *    要等到下一条真事件才补上。不 sending 时(别的标签页/设备在跑
         *    那一棒)根本没有轮询兜底,进度就一直停在断线那一刻。
         */
        const behind =
          resuming &&
          typeof seq === 'number' &&
          Number.isFinite(seq) &&
          seq < lastSeqRef.current;
        if (ahead || behind || holeFloorRef.current !== null) void reconcile();
      }
    };

    async function connect() {
      if (closed || unavailable || connecting || socket) return;
      connecting = true;
      const got = await requestWsUrl(kind, sid);
      connecting = false;
      if (stale()) return;
      if (got.status === 'unavailable') {
        unavailable = true;
        return;
      }
      if (got.status === 'retry') {
        scheduleRetry();
        return;
      }
      let ws: WebSocket;
      try {
        ws = new WsCtor(got.url);
      } catch {
        scheduleRetry();
        return;
      }
      socket = ws;
      ws.onopen = () => {
        if (stale() || socket !== ws) return;
        openedAt = Date.now();
        lastFrameAt = Date.now();
        liveOpenRef.current = true;
        stopHeartbeat();
        heartbeat = setInterval(() => {
          try {
            if (ws.readyState === WS_READY_OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          } catch {
            // 发不出去 = 连接已经在死,close 事件会接手。
          }
        }, WS_HEARTBEAT_MS);
        /*
         * 无帧看门狗:心跳发得出去不代表对面还在(后台标签页的定时器被压到
         * 分钟级时心跳本身就停摆)。**只认收到的字节** —— 45 秒一片死寂就
         * 主动关掉走重连,别让页面对着一条死连接干等下一个真事件。
         */
        watchdog = setInterval(() => {
          if (stale() || socket !== ws) return;
          if (Date.now() - lastFrameAt <= WS_IDLE_DEAD_MS) return;
          dropSocket();
        }, WS_WATCHDOG_TICK_MS);
        /* 这一条是不是重连 —— hello 的处理要用(见下面「中枢记的尾巴倒退」)。 */
        resuming = everOpened;
        everOpened = true;
      };
      ws.onmessage = (ev) => {
        if (stale() || socket !== ws) return;
        /* 任何一帧(含 pong)都算"对面还活着"。 */
        lastFrameAt = Date.now();
        handleFrame(ev.data);
      };
      ws.onerror = () => {
        // 浏览器紧接着就派 close;重连那边处理。
      };
      ws.onclose = (ev) => {
        if (socket === ws) socket = null;
        stopHeartbeat();
        liveOpenRef.current = false;
        /* 稳过一段再掉的才算新一轮,退避从 1s 重来;开了就关的按原档继续退。 */
        if (openedAt !== null && Date.now() - openedAt >= WS_STABLE_MS) {
          attempt = 0;
        }
        openedAt = null;
        if (closed) return;
        /*
         * 中枢用关闭码说「别再来了」:票坏/过期(4401)、票不是这条会话的
         * (4403)、这一面根本没有中枢(4501)—— 再换票也一样,本次装载内放弃,
         * 与 ws-token 端点回 4xx/501 同待遇。别的码(4503 暂时故障 / 1006
         * 网络断)照退避重连。浏览器拿不到握手阶段的 HTTP 状态码,所以中枢
         * 把拒绝翻成了这几个 4xxx 关闭码(platform/relay/agent-relay.ts)。
         */
        const code = (ev as { code?: unknown } | undefined)?.code;
        if (typeof code === 'number' && wsCloseIsFinal(code)) {
          unavailable = true;
          return;
        }
        scheduleRetry();
      };
    }

    /*
     * 立刻重连。已经有 socket 时先看它是不是**假活**:后台标签页里连接常常
     * 早就断了而 close 事件迟迟不来,这时不掐掉就永远发现不了
     */
    const wake = () => {
      if (closed || unavailable) return;
      if (socket) {
        if (Date.now() - lastFrameAt > WS_IDLE_DEAD_MS) dropSocket();
        return;
      }
      if (connecting) return;
      clearRetry();
      attempt = 0;
      void connect();
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      wake();
    };
    /* 断网:留着一条注定死的 socket 只会让看门狗多等 45 秒,直接掐。 */
    const onOffline = () => dropSocket();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', wake);
    window.addEventListener('offline', onOffline);
    void connect();

    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', onOffline);
      clearRetry();
      stopHeartbeat();
      const ws = socket;
      socket = null;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // 已经关了。
        }
      }
      liveOpenRef.current = false;
    };
  }, [enabled, wsKind, wsSessionId, mergeEvents, reconcile]);

  /**
   * 回合内直播轮询(仅 sending 期间跑)。WS 开着时每 5 拍(6s)才拉一次兜底
   * —— 事件真相仍在 DB,推送帧丢了也追得上;WS 关了/连不上就每拍(1.2s)都
   * 拉,回到主路节奏。计时器本身不随连接开合重建:否则连接抖动(开关交替)
   * 会把轮询饿死,回合进度反而看不到。
   */
  useEffect(() => {
    // A refreshed page did not send this turn, but still has to observe its release.
    if (!sending && session?.turnRunning !== true) return;
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      if (liveOpenRef.current && ticks % POLL_LIVE_EVERY !== 0) return;
      void reconcile();
    }, POLL_FAST_MS);
    return () => clearInterval(timer);
  }, [sending, session?.turnRunning, reconcile]);

  /**
   * 跑**一个**回合(不管 sending 的开合,那是 send 的事)。
   * 自动接力就是把它连着跑几次 —— 中间不解禁输入、不闪一次「已完成」。
   *
   * 回两个**互相独立**的布尔(2026-09-06 拆开,J-1):
   * - `accepted`:服务端收下了这条消息(user_message 一定会落库)。
   *   发送方据此决定要不要把文字退回输入框 —— **只有真没收下才退**。
   * - `settled`:我们亲眼看到这一棒走到了终点事件。自动接力只看它。
   *
   * 此前两者是同一个 `ok`,于是「服务端收下了、但直播断了追不到终点」被
   * 当成「没发出去」:红字 + 刚发的话原样退回输入框,用户重发 → 潜在重复
   * 扣费(2026-09-05 生产实测)。
   */
  /**
   * 跑**一棒**:POST 一条会开回合的端点,然后追它到终点。
   *
   * 两条端点共用这一段(2026-09-06):`messages`(发消息)与 `resume`
   * 的拒绝吐普通 JSON 信封),追终点、断线恢复、退回输入框的判据也必须
   * 完全一致。复制一份 = 下一次只改一边(而这一段里全是生产上炸过才写对
   * 的判据)。
   */
  const runTurnRequest = useCallback(
    async (
      url: string,
      body: Record<string, unknown>
    ): Promise<{ settled: boolean; accepted: boolean }> => {
      const startedSeq = lastSeqRef.current;
      let ok = false;
      /** 服务端收下了这条消息(NDJSON 的 accepted 帧,或事后在流里看见它)。 */
      let accepted = false;
      let serverMayBeRunning = false;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        /*
         * 抢锁成功 → NDJSON 流(修订 R1);抢锁前的拒绝 → 普通 JSON 信封。
         * 按 content-type 分流,别用 res.ok 判 —— 流也是 200。
         */
        if ((res.headers.get('content-type') ?? '').includes('ndjson')) {
          const reader = res.body?.getReader();
          if (!reader) throw new Error('no stream body');
          const decoder = new TextDecoder();
          let buffer = '';
          let doneFrame: { error?: string } | null = null;
          // 读到流尾即回合收尾;中途断开走下面的「服务端可能还在跑」兜底。
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            buffer += decoder.decode(chunk.value, { stream: true });
            let cut = buffer.indexOf('\n');
            while (cut >= 0) {
              const line = buffer.slice(0, cut).trim();
              buffer = buffer.slice(cut + 1);
              if (line) {
                try {
                  const frame = JSON.parse(line) as {
                    type?: string;
                    error?: string;
                  };
                  /* accepted = 服务端已经抢到锁、回合已开跑 ⇒ 这条
                     user_message 一定会落库。发送方据此决定"要不要把字
                     退回输入框",与后面追不追得到终点无关。 */
                  if (frame.type === 'accepted') accepted = true;
                  if (frame.type === 'done') doneFrame = frame;
                } catch {
                  // 半行 / 脏帧 —— 忽略,真相在快照轮询那边。
                }
              }
              cut = buffer.indexOf('\n');
            }
          }
          if (doneFrame && !doneFrame.error) {
            ok = true;
            accepted = true;
          } else if (doneFrame?.error) {
            accepted = true;
            setError(errorCopyRef.current.turnFailed);
          } else {
            // 流提前断了但没收到 done:回合很可能还在服务端跑。
            serverMayBeRunning = true;
          }
        } else {
          const payload = (await res.json()) as Envelope<{
            lastSeq: number;
            /* 2026-09-06:回合派发到执行器上跑 —— 服务端只是收下并入队,
               终点要靠事件日志追(与"流断了"同一条恢复路径,锁在执行器
               手上时 session.turnRunning 会一直为真)。 */
            dispatched?: boolean;
          }>;
          if (payload.success && payload.data?.dispatched) {
            accepted = true;
            serverMayBeRunning = true;
          } else if (payload.success) {
            ok = true;
            accepted = true;
          } else {
            /* 抢锁**之前**的拒绝(409 / 402 / validation):服务端一个字都
               没收,原样把文字退回输入框才是对的。 */
            setError(
              payload.error?.code === 'conflict'
                ? errorCopyRef.current.conflict
                : payload.error?.code === 'insufficient_credits'
                  ? errorCopyRef.current.insufficientCredits
                  : /* validation / not_found 的 message 是**给人看的**
                       (「that task is no longer waiting」这类),照原文显示;
                       报一句「连不上」会让用户去查网络而不是看卡。 */
                    payload.error?.code === 'validation' ||
                      payload.error?.code === 'not_found'
                    ? (payload.error.message ?? 'Message rejected.')
                    : errorCopyRef.current.unreachable
            );
          }
        }
      } catch {
        // 网络断了 ≠ 回合停了:服务端可能还在跑,追到终点再解禁。
        serverMayBeRunning = true;
      }

      if (serverMayBeRunning) {
        /*
         * 恢复窗口以「有没有新事件」为准,不是固定倒计时:回合在服务端
         * 可以跑好几分钟(等视频渲染),只要还在往事件日志里写东西就说明
         * 它活着,固定 5 分钟会在一条正常的长回合上误报「连接断开」
         * (08-31 生产实测)。**进度即续命**:每看到新 seq 就把窗口推后。
         *
         * 2026-09-06 再加一条**服务端真相**:`session.turnRunning`(回合锁还
         * 在不在手上)。锁还在就一直等,不再靠"多久没写事件"猜 —— 一个回合
         * 完全可以整棒不写事件,而猜错的代价是把还活着的回合报成断线。
         */
        let deadline = Date.now() + TURN_RECOVERY_MS;
        let seenSeq = lastSeqRef.current;
        /* 轮询圈数:头两圈不认「服务端没在跑」—— POST 刚断的那一瞬,服务端
           很可能正要抢锁,这时判死会把一条真发出去的消息报成没发出去。 */
        let polls = 0;
        while (aliveRef.current && Date.now() < deadline) {
          await reconcile();
          polls += 1;
          if (lastSeqRef.current > startedSeq) {
            /* 事件日志里已经出现了本次之后的新事件 ⇒ 服务端确实收下了。 */
            accepted = true;
          }
          if (
            lastSeqRef.current > startedSeq &&
            isAgentTurnTerminalKind(lastKindRef.current ?? '')
          ) {
            ok = true;
            break;
          }
          if (lastSeqRef.current > seenSeq) {
            seenSeq = lastSeqRef.current;
            deadline = Date.now() + TURN_IDLE_GIVE_UP_MS;
          }
          if (turnRunningRef.current === true) {
            /* 服务端说回合锁还在自己手上 = 它活着:把窗口整段续上,别判死。
               锁自己会过期(TURN_CLAIM_STALE_MS),所以这不会无限续。 */
            deadline = Math.max(deadline, Date.now() + TURN_IDLE_GIVE_UP_MS);
          } else if (turnRunningRef.current === false && polls >= 2) {
            /* 服务端说没有回合在跑,终点事件也没出现:要么它压根没收到
               (accepted 仍为假 → 文字退回输入框,这是对的),要么回合被
               isolate 回收了。两种都别再空等满窗口。 */
            break;
          }
          await sleep(1500);
        }
        if (!ok && aliveRef.current) {
          /* 说清楚「活还在」——工作没丢,事件日志与素材都在,催一句就能续。 */
          setError(errorCopyRef.current.connectionLost);
        }
      } else {
        await reconcile();
      }

      onTurnSettledRef.current?.();
      /* 一个 agent 回合按 token 计费,顶栏芯片同样要跟着走(生产实测:
         连发两轮扣 65 分,屏幕一直显示旧余额)。每一棒都刷,不等整条
         接力链跑完 —— 中途看到的板面和余额才是真的。 */
      void refreshCredits?.();
      return { settled: ok, accepted };
    },
    [reconcile, refreshCredits]
  );

  const runTurn = useCallback(
    (
      sessionId: string,
      text: string,
      extras?: {
        references?: AgentChatReference[];
        attachments?: AgentChatAttachment[];
        /** 这条消息是在回答哪张提问卡(ui_block.askId)—— 见 answer()。 */
        answersAskId?: string;
        /** ui_block 的三元组提交(模型读一份、气泡显示另一份)。 */
        uiBlock?: AgentUiBlockSubmission;
        /** 自动接力的隐藏消息(服务端据此判接力,不只看哨兵文本)。 */
        autoContinue?: boolean;
        /**
         * 域自定义交互标记(Ori 批⑦的确认回执气泡)。这里只透传,共用层
         * 不解释 —— 服务端据它给模型补「这单已经下了」的上下文。
         */
        interaction?: { action: string; proposalId: string };
        /** composer 选中的技能 id(Director);共用层只透传,服务端按表解释。 */
        skillId?: string;
      }
    ): Promise<{ settled: boolean; accepted: boolean }> =>
      runTurnRequest(endpointsRef.current.messages(sessionId), {
        ...turnContextRef.current,
        text: text.trim(),
        ...(extras?.references?.length
          ? { references: extras.references }
          : {}),
        ...(extras?.attachments?.length
          ? { attachments: extras.attachments }
          : {}),
        ...(extras?.answersAskId ? { answersAskId: extras.answersAskId } : {}),
        ...(extras?.uiBlock ? { uiBlock: extras.uiBlock } : {}),
        ...(extras?.autoContinue ? { autoContinue: true } : {}),
        ...(extras?.interaction ? { interaction: extras.interaction } : {}),
        ...(extras?.skillId ? { skillId: extras.skillId } : {}),
      }),
    [runTurnRequest]
  );

  /**
   * 一棒跑完之后的**自动接力**循环。
   *
   * 服务端把「这一棒完了但整件事没完」写在回合终点事件的 `autoContinue` 上;
   * 没有这个消费方的话,一条 brief 只会跑第一棒就停 —— 而模型正是因为打算
   * 被接力才**故意不写收尾语**,用户看到的是「转了一会儿,什么都没说就停」。
   *
   * 发消息与「充值后续跑」共用同一个循环:续跑那一棒同样可能只干了一半。
   */
  const relayUntilDone = useCallback(
    async (
      sessionId: string,
      first: { settled: boolean; accepted: boolean }
    ): Promise<void> => {
      let turn = first;
      /* hop 上限以服务端为准(到顶就不再挂 autoContinue),这里同兜一道:
         前端自己也别把一条消息续成无限循环。 */
      while (turn.settled && aliveRef.current && !stopRelayRef.current) {
        const relay = relayRef.current;
        if (!relay || relay.hop > AGENT_MAX_AUTO_HOPS) break;
        await sleep(Math.max(RELAY_GAP_MS, relay.resumeAfterMs));
        if (!aliveRef.current || stopRelayRef.current) break;
        turn = await runTurn(sessionId, AGENT_CONTINUE_TEXT, {
          autoContinue: true,
        });
      }
    },
    [runTurn]
  );

  /**
   * 发一条用户消息,然后**自动接力**跑到活干完。
   *
   * 服务端把「这一棒完了但整件事没完」写在回合终点事件的 `autoContinue`
   * 上(模型调 continue_working / 步数触顶 / 回合硬超时三种情形)。没有这个
   * 消费方的话,一条 brief 只会跑第一棒就停 —— 而模型正是因为打算被接力
   * 才**故意不写收尾语**,用户看到的就是「转了一会儿,什么都没说就停了」。
   *
   * 接力期间 `sending` 一直为真:输入框保持禁用、轮询继续、进度卡按回合
   */
  const send = useCallback(
    async (
      text: string,
      extras?: {
        references?: AgentChatReference[];
        attachments?: AgentChatAttachment[];
        answersAskId?: string;
        uiBlock?: AgentUiBlockSubmission;
        interaction?: { action: string; proposalId: string };
        skillId?: string;
      }
    ) => {
      const trimmed = text.trim();
      if (!trimmed || !session || sending) return false;
      setSending(true);
      setError(null);
      stopRelayRef.current = false;
      setRelayStopped(false);
      stopPendingRef.current = null;

      const turn = await runTurn(session.id, trimmed, extras);
      /* 首棒**收没收下**决定发送方要不要把文字退回输入框;接力棒的成败
         与那句话无关(它是隐藏消息)。 */
      const firstAccepted = turn.accepted;
      await relayUntilDone(session.id, turn);

      if (aliveRef.current) setSending(false);
      /*
       * 返回的是**收没收下**,不是"跑完没跑完"。
       *
       * 两者此前是同一个布尔:直播断了追不到终点(而回合在服务端好好地
       * 跑着)会返回 false,composer 于是把刚发的那段话原样塞回输入框 ——
       * 用户以为没发出去,重发,潜在重复扣费(2026-09-05 生产实测 J-1)。
       * 断线的告知走 `error` 那条横幅,不靠退回输入框来暗示。
       */
      return firstAccepted;
    },
    [session, sending, runTurn, relayUntilDone]
  );

  /**
   * 停掉当前这一棒(资金级)。两档一起来:
   *
   * 1. 本地:不再自动接下一棒(`stopRelayRef`);
   * 2. 服务端:POST stop 端点 —— 正在跑的回合每几秒查一次这个标志,读到就
   *    中止自己并落 `stopped` 终态事件。**这一档才是真的**:一棒里可能已经
   *    下了好几单渲染,"跑完这一棒再停"照样把积分烧完。
   *
   * 端点没给就按 `messages()` 的地址推(`…/messages` → `…/stop`);域没实现
   *
   * 断线那一瞬点的停止不能丢,丢了就是"我按了停止,它还在烧钱"。
   */
  const stopEndpointFor = useCallback((sessionId: string): string | null => {
    const custom = endpointsRef.current.stop?.(sessionId);
    if (custom) return custom;
    const messages = endpointsRef.current.messages(sessionId);
    return messages.endsWith('/messages')
      ? `${messages.slice(0, -'/messages'.length)}/stop`
      : null;
  }, []);

  const postStop = useCallback(
    async (sessionId: string): Promise<boolean> => {
      const url = stopEndpointFor(sessionId);
      if (!url) return false;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        /* 4xx = 这一面没有这条路由 / 会话没了:别重投,重投也一样。 */
        if (!res.ok) return res.status < 500;
        return true;
      } catch {
        return false;
      }
    },
    [stopEndpointFor]
  );

  const stopRelay = useCallback(() => {
    stopRelayRef.current = true;
    setRelayStopped(true);
    const sessionId = session?.id;
    if (!sessionId) return;
    stopPendingRef.current = {
      sessionId,
      attemptsLeft: CONTROL_RETRY_MAX,
    };
    void (async () => {
      while (aliveRef.current) {
        const pending = stopPendingRef.current;
        if (!pending || pending.sessionId !== sessionId) return;
        if (await postStop(sessionId)) {
          /* 送到了就清寄存器;首选的确认仍是随后那条 `stopped` 事件。 */
          if (stopPendingRef.current === pending) stopPendingRef.current = null;
          /* 兜底解禁:见 STOP_SETTLE_GRACE_MS 头注。服务端已收下停止请求,
             界面不该继续锁着等一条(WS 断了就)到不了的终点事件。 */
          window.setTimeout(() => {
            if (aliveRef.current) setSending(false);
          }, STOP_SETTLE_GRACE_MS);
          return;
        }
        pending.attemptsLeft -= 1;
        if (pending.attemptsLeft <= 0) {
          if (stopPendingRef.current === pending) stopPendingRef.current = null;
          return;
        }
        await sleep(CONTROL_RETRY_MS);
      }
    })();
  }, [session, postStop]);

  /* ---------------------------------------------------------------- */
  /* 积分门:充值后原地续跑(agent-contract-08)                          */
  /* ---------------------------------------------------------------- */

  const resumeEndpointFor = useCallback((sessionId: string): string | null => {
    const custom = endpointsRef.current.resume?.(sessionId);
    if (custom) return custom;
    const messages = endpointsRef.current.messages(sessionId);
    return messages.endsWith('/messages')
      ? `${messages.slice(0, -'/messages'.length)}/resume`
      : null;
  }, []);

  /**
   * 「回合跑到一半积分不够」那张卡上的两颗钮。
   *
   * - `credit_gate_resume`:充完值接着跑。服务端**复查余额**、确认便签上真有
   *   形态(所以走同一条 `runTurnRequest`,连自动接力都一起继承 —— 续跑那
   *   一棒同样可能只干了一半)。
   * - `transient_gate_dismiss`:「不用了」。**只销账,不跑回合、不花钱** ——
   *   这也正是它不能做成"发一条普通消息"的原因:那条消息本身就是一棒,
   *   要扣对话费。
   *
   * 返回:resume 回「服务端收下了没有」,dismiss 回「销掉了没有」。
   * 余额还是不够时服务端回 402,这里把人话写进 `error` 横幅,**卡不消失**。
   */
  const resumeGate = useCallback(
    async (
      action: 'credit_gate_resume' | 'transient_gate_dismiss',
      gateId?: string
    ): Promise<boolean> => {
      if (!session) return false;
      const url = resumeEndpointFor(session.id);
      if (!url) return false;
      const body: Record<string, unknown> = {
        ...turnContextRef.current,
        action,
        ...(gateId ? { gateId } : {}),
      };

      if (action === 'transient_gate_dismiss') {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          });
          const payload = (await res.json()) as Envelope<{
            dismissed: boolean;
          }>;
          return payload.success === true;
        } catch {
          return false;
        }
      }

      /* 续跑 = 真的开一棒:与 send() 同一套 sending / 停止 / 接力状态,
         否则输入框在回合跑着的时候是可用的,用户一发言就吃 409。 */
      if (sending) return false;
      setSending(true);
      setError(null);
      stopRelayRef.current = false;
      setRelayStopped(false);
      stopPendingRef.current = null;

      const turn = await runTurnRequest(url, body);
      await relayUntilDone(session.id, turn);
      if (aliveRef.current) setSending(false);
      return turn.accepted;
    },
    [session, sending, resumeEndpointFor, runTurnRequest, relayUntilDone]
  );

  /**
   * 回答一张 ui_block 卡。**不走新端点** —— 就是一条普通用户消息。
   *
   * (`ui-block-submission.ts`):模型读第一份、气泡显示第二份、结构化答案
   * 是第三份。传一句裸字符串也行(自动包一层),旧调用方一行不用改。
   */
  const answer = useCallback(
    (askId: string, value: string | AgentUiBlockSubmission) => {
      const submission = normalizeUiBlockSubmission(value);
      /* 路由的 text 上限 4000;displayText 空时用原文兜底并夹到同一上限,
         免得一张长卡的提交被 validation 整条拒掉。 */
      const bubble =
        submission.displayText || submission.modelPromptText.slice(0, 4000);
      return send(bubble, { answersAskId: askId, uiBlock: submission });
    },
    [send]
  );

  /**
   * 会话偏好(批②):模型/Ask-Auto 落库 + 本地乐观更新;失败回滚由
   * 服务端返回体校准(setSession 以响应为准)。
   */
  const updateSession = useCallback(
    async (patch: {
      agentModel?: string;
      autoMode?: { enabled: boolean };
      productionSettings?: DirectorProductionInput;
    }) => {
      if (!session) return false;
      const gen = loadGenRef.current;
      try {
        const res = await fetch(endpointsRef.current.session(session.id), {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const payload = (await res.json()) as Envelope<AgentSessionBase>;
        if (!payload.success || !payload.data) return false;
        /* 回包时已经换了会话:别把旧会话对象写回来(会让 WS 连回旧会话)。 */
        if (aliveRef.current && gen === loadGenRef.current) {
          setSession(payload.data);
        }
        return true;
      } catch {
        return false;
      }
    },
    [session]
  );

  return {
    session,
    events,
    configured,
    loadFailed,
    sending,
    error,
    send,
    answer,
    /**
     * 积分门那张卡上的两颗钮(`agent-contract-08`)。
     * `('credit_gate_resume', gateId)` = 充完值原地续跑;
     * `('transient_gate_dismiss', gateId)` = 只销账,不跑回合、不花钱。
     * 接进 `AgentUiBlockContext.onResumeGate`,卡自己就能用。
     */
    resumeGate,
    updateSession,
    /**
     * 停止:掐掉正在跑的那一棒(服务端 stop 端点)**并且**不再自动接力。
     * 名字沿用 `stopRelay` —— 两个域的 composer 都已经接在这颗上,换名字
     * 等于让并行车道同时改文件。
     */
    stopRelay,
    /** 别名:新代码用这个名字,语义更准(停的是回合,不只是接力)。 */
    stopTurn: stopRelay,
    /** 已经按过停止 —— 按钮据此改成「停止中」而不是继续可点。 */
    relayStopped,
    /**
     * 服务端此刻是否真有一棒在跑(快照里的 `session.turnRunning`)。
     * 刷新页面回来时 `sending` 是假的,但回合可能还在跑 —— 顶栏/输入框
     * 想显示「还在干活」就读这一位,别再靠猜。拿不到时为 null。
     */
    turnRunning: session?.turnRunning ?? null,
  };
}
