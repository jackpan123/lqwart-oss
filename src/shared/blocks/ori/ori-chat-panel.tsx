'use client';

/**
 * Agent Ori 左栏总装(批③b):顶栏 + 消息区 + 输入区。
 *
 * 段,面板 700×768):
 *
 * ```
 * <div 聊天列 flex min-h-0 flex-1 flex-col>
 *   <header h-12 border-b px-3>            标题 + ⌄ 切换器 + New chat
 *   <div relative flex min-h-0 flex-1 flex-col>
 *     <div min-h-0 flex-1 滚动区>          消息(空态时换成居中的空态块)
 *     <div shrink-0 px-2 pb-2>             输入区,内层 mx-auto max-w-3xl
 * ```
 *
 * ## 会话是懒创建的
 *
 * 一条消息后地址才就地变成 /suite/chat/{id}、标题被 agent 自动起名。所以
 * `initialSessionId` 为 null 时这里不建会话、不打快照,消息区渲染空态。
 *
 * ## 第一条消息为什么要先建会话再发
 *
 * 发消息路由对「还没有会话」的情形约定是把路径里的 id 传字面量 `new`,服务
 * 端建好后在 NDJSON 的 `accepted` 帧里回 `sessionId`。但共用数据环
 * (agent-chat/use-agent-chat.ts)**不解析也不透出那个 id** —— 它的 `send`
 * 在 `!session` 时直接 return false,回合跑完了页面也不知道自己该跳到哪条
 * 会话上。改共用层是跨域改动(Director 也吃这条路),所以这一批先用
 * 「页面自己 POST /api/ori/sessions 建好 → 拿真 id 走正常发送」把功能跑通:
 * 多一次往返,但共用层一个字节不动。共用层该怎么改写在本批的交付说明里。
 *
 * ## 地址用 history.replaceState 改,不走路由导航
 *
 * `router.push` 会重挂整棵子树:正在跑的回合(NDJSON 流 + 1.2s 轮询)当场
 * 就地改地址、页面不重载。
 *
 * ## sessionId 是受控的(批⑥)
 *
 * 右栏资产库的「Current chat」作用域要知道当前会话是哪条,而会话 id 在这里
 * 是懒创建、可切换、可删除的 —— 所以真相搬到宿主(ori-chat-shell.tsx)手上,
 * 本面板只拿 `sessionId` 画、要换时喊 `onSessionChange`。`initialSessionId`
 * 仍保留:它是「路由给的那条」,深链换会话时靠它分辨 prop 是真变了。
 *
 * ## 首页发过来的第一条消息(批⑪)
 *
 * 首页 hero 的 Agent Ori composer 按发送时人不在这一页上,会话也还没建。
 * 首页把 `{ text, attachments, autoMode }` 存进 sessionStorage 再跳
 * `/suite/chat?kickoff=1`;本面板挂载时认到参数就取走载荷、走上面那条懒创建
 * 链路把它当第一条消息发出去,随手把参数摘掉 —— 刷新不会再发。细节见
 * 下面 kickoff 那段 effect 与 ori-home-kickoff.ts。
 */
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';

import {
  oriStarterById,
  type OriStarterAction,
} from '@/config/agent/ori-empty-state';
import type { AgentChatApi } from '@/shared/blocks/agent-chat/types';
import {
  AGENT_BRAIN_MODELS,
  type AgentChatAttachment,
} from '@/shared/contracts/agent-chat';
import type { OriSession } from '@/shared/contracts/ori';

import { OriChatHeader } from './ori-chat-header';
import { OriChatMessages } from './ori-chat-messages';
import { OriComposer } from './ori-composer';
import { OriEmptyState } from './ori-empty-state';
import type { OriGenerationBridge } from './ori-generation-tile';
import {
  ORI_HOME_KICKOFF_PARAM,
  ORI_HOME_KICKOFF_TEXT_MAX,
  takeOriHomeKickoff,
} from './ori-home-kickoff';
import { oriSessionOf, useOriChat } from './use-ori-chat';

/**
 * 宿主能对面板下的命令:
 * - `startNewChat`:右栏空态的 Start a new chat 要与顶栏 New chat 是同一个
 *   动作(清挂起消息、换输入区挂载键、改地址),而这些临时态都长在面板里,
 *   搬出去只为一颗钮不值。
 * - `send`:数据环(`useOriChat`)长在面板里,壳手上没有它;批⑦ 的回执气泡
 *   (确认卡按下后那条 `Create image` / `Create with changes`)由壳发起,
 *   经这把手交给 `agent.send` —— 面板不解释文本。**但不是直通**:共用数据环
 *   的 `send` 在回合进行中(含接力等待,视频能等好几分钟)直接 `return false`,
 *   而卡上的粉钮 / Change settings 在这期间仍可点 —— 单已经下了、积分已扣,
 *   气泡要是就这么丢了,用户看到的是「卡变成 View,别的什么都没发生」。所以
 *   这把手把回执排进队列,等 `sending` 翻假再逐条补发;返回 true = 已受理
 *   (发出或排队),调用方不必再管。
 */
export interface OriChatPanelHandle {
  startNewChat: () => void;
  send: AgentChatApi['send'];
}

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

/** 挂起的第一条消息:会话刚建好、快照还没回来时先存这儿。 */
interface QueuedMessage {
  text: string;
  extras?: Parameters<AgentChatApi['send']>[1];
}

/** 会话建出来之前,输入区上那两个选择器改到的偏好(建会话时随 POST 带上)。 */
interface DraftPrefs {
  agentModel: string;
  autoModeEnabled: boolean;
}

/**
 * 空态下这两项的初值。
 *
 * 模型取名单首项而不是留空:共用件认不出的 slug 会退到首项显示,**用户看到
 * 的必须就是建会话时真提交的那个**;留空再靠服务端默认,两边一旦分叉,屏幕
 * auto_mode.enabled=false 同义,与 ori-session.ts 的服务端默认一致)。
 */
const DEFAULT_DRAFT_PREFS: DraftPrefs = {
  agentModel: AGENT_BRAIN_MODELS[0].id,
  autoModeEnabled: false,
};

/**
 * 首页发过来的消息超过 messages 路由的字数上限时,输入区上显示的报错。
 * 数字从常量拼,免得路由上限一改这里还写着旧数。
 */
const KICKOFF_TOO_LONG_ERROR = `That message is over ${ORI_HOME_KICKOFF_TEXT_MAX.toLocaleString('en-US')} characters — trim it down and send it again.`;

/**
 * 就地把地址改成 /suite/chat/{id}(id 为 null 则退回 /suite/chat)。
 *
 * 前缀从**当前 pathname** 上改而不是拼死 `/suite/chat`:localePrefix 是
 * `as-needed`,非默认语言的地址带 `/{locale}` 前缀,拼死会把用户挤回默认
 * 语言。认不出当前路径就什么都不做 —— 宁可地址停在旧值,也不要把人送到一
 * 个我们没算准的 URL 上。
 */
function replaceChatUrl(sessionId: string | null) {
  const { pathname, search, hash } = window.location;
  const next = pathname.replace(
    /\/suite\/chat(?:\/[^/]+)?\/?$/,
    sessionId ? `/suite/chat/${encodeURIComponent(sessionId)}` : '/suite/chat'
  );
  if (next === pathname) return;
  window.history.replaceState(null, '', `${next}${search}${hash}`);
}

export function OriChatPanel({
  initialSessionId,
  initialStarterId = null,
  sessionId,
  onSessionChange,
  bridge,
  controlRef,
}: {
  /** 路由给的会话 id(深链 / 刷新);null = /suite/chat 空态入口。 */
  initialSessionId: string | null;
  /**
   * 深链预填(批⑧):`/suite/chat?starter={id}` 进来时把那条建议 chip 的 prompt
   * 与参考图灌进输入框(只填不发,与点 chip 同一动作)。有会话时忽略。
   */
  initialStarterId?: string | null;
  /** 当前会话(受控,见文件头注)。 */
  sessionId: string | null;
  /** 懒创建 / 切换 / 删当前 都从这儿出去,面板自己不存 sessionId。 */
  onSessionChange: (next: string | null) => void;
  /** 砖 / 追单卡的在飞与终态上报(透传给消息列)。 */
  bridge?: OriGenerationBridge;
  /** 宿主拿来下命令的把手(见 OriChatPanelHandle)。 */
  controlRef?: RefObject<OriChatPanelHandle | null>;
}) {
  const [title, setTitle] = useState<string | null>(null);
  /** 建会话那一次往返(输入区在此期间保持 sending 态,别让人连点两下)。 */
  const [starting, setStarting] = useState(false);
  /** 面板自己的报错(建会话失败之类),与数据环的 error 走同一条显示位。 */
  const [localError, setLocalError] = useState<string | null>(null);
  const [draftPrefs, setDraftPrefs] = useState<DraftPrefs>(DEFAULT_DRAFT_PREFS);
  /**
   * 输入区的挂载键。**故意不等于 sessionId**:
   * - 换会话 / 新建 / 删当前 时才换 —— 换了才会重新从 localStorage 恢复那条
   *   会话自己的草稿(共用件只在首挂时读一次草稿),不然 A 的半截草稿会跟着
   *   人走进 B。
   * - 发第一条消息时 sessionId 从 null 变成真 id,这里**不换**:那一刻共用件
   *   正 await 在 `send()` 里,拿到 true 之后还要回头 `editor.commands
   *   .clearContent()`;此时把编辑器卸掉就是对着已销毁的实例下命令。
   */
  const [composerKey, setComposerKey] = useState(
    () => `${initialSessionId ?? 'new'}:0`
  );
  /** 会话建好、快照还没到位时挂着的第一条消息(见文件头注)。 */
  const queuedRef = useRef<QueuedMessage | null>(null);
  /** 回执气泡的待发队列(见 OriChatPanelHandle.send 头注);先进先出。 */
  const receiptsRef = useRef<QueuedMessage[]>([]);
  /**
   * 上一条回执已交给数据环、但 `sending` 还没翻真的空窗里为非 0(值是那次
   * 派发的序号)。少了它,同一帧里来两条回执会在数据环的 `sending` 还是旧
   * 闭包值时双双放行 —— 第二条被它拒掉就丢了。
   */
  const receiptDispatchRef = useRef(0);
  const receiptSeqRef = useRef(0);
  /** 上一次「从外面看到的」initialSessionId,用来分辨 prop 是真变了还是重渲染。 */
  const lastInitialRef = useRef(initialSessionId);

  const agent = useOriChat(sessionId, sessionId !== null);
  const sessionTitle = oriSessionOf(agent.session)?.title ?? null;

  /*
   * 同一条路由下换会话(/suite/chat/a → /suite/chat/b 的外部深链)时,Next
   * 复用组件实例、只换 prop —— 不跟一下的话面板会停在上一条会话上。
   *
   * 守卫 ref 不能省:少了它挂载后会立刻多一次 setState,把刚建好的输入区
   * (连同 TipTap 实例与刚恢复的草稿)拆了重建一遍。
   *
   * 下面两处 setState 都是「prop 变了就跟上」,不是可以搬进渲染期的那种。
   */
  useEffect(() => {
    if (lastInitialRef.current === initialSessionId) return;
    lastInitialRef.current = initialSessionId;
    /* 排着的回执属于旧会话的卡,发进新会话就是串台。 */
    receiptsRef.current = [];
    receiptDispatchRef.current = 0;
    onSessionChange(initialSessionId);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setComposerKey(`${initialSessionId ?? 'new'}:${Date.now()}`);
  }, [initialSessionId, onSessionChange]);

  /* 标题跟着快照走(agent 发完第一条会自动起名);只在服务端值真变了时同步。 */
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTitle(sessionTitle);
  }, [sessionTitle]);

  /*
   * 把挂起的第一条消息发出去。
   *
   * 触发点是「快照把真会话装进来」那一帧 —— 此时 `agent.send` 才绑在这条
   * 会话上(它的 useCallback 依赖里有 session)。两条岔路都得收口,否则输入
   * 框会永远停在禁用态、消息静静消失:
   * - 快照装载失败(会话建出来了但打不开);
   * - 大脑没配 key(configured=false),这时不该假装发得出去。
   */
  useEffect(() => {
    const queued = queuedRef.current;
    if (!queued || !sessionId) return;

    if (agent.loadFailed) {
      queuedRef.current = null;
      setLocalError(
        'Your chat was created but could not be opened — refresh to pick it back up.'
      );
      return;
    }
    if (agent.session?.id !== sessionId) return;
    if (!agent.configured) {
      queuedRef.current = null;
      setLocalError(
        'The agent is not switched on yet — your message has not been sent.'
      );
      return;
    }
    queuedRef.current = null;
    void agent.send(queued.text, queued.extras);
  }, [
    agent.configured,
    agent.loadFailed,
    agent.send,
    agent.session,
    sessionId,
  ]);

  /**
   * 把队头那条回执交给数据环。只在「数据环空闲、快照已装上当前会话、上一
   * 条派发已被 `sending` 接住」时放行一条;其余时机什么都不做,等下一次
   * `sending` 翻假再来。
   *
   * 派发后不 await 结果来判成败:`agent.send` 回 false 既可能是**当场被拒**
   * (`sending` 旧闭包还是真),也可能是回合真跑了但失败 —— 后者不该重发
   * (用户会看到失败提示,重发只会绕圈)。靠序号分辨:`sending` 翻真那一刻
   * 效果里会把序号清零,所以 .then 里序号还在 = 从没翻真过 = 当场被拒,
   * 塞回队头等下次;序号已清 = 回合跑过了,不管成败都不重发。
   */
  const flushReceipts = useCallback(() => {
    if (agent.sending || receiptDispatchRef.current !== 0) return;
    if (!sessionId || agent.session?.id !== sessionId) return;
    const next = receiptsRef.current.shift();
    if (!next) return;
    const seq = ++receiptSeqRef.current;
    receiptDispatchRef.current = seq;
    void agent.send(next.text, next.extras).then((ok) => {
      if (ok || receiptDispatchRef.current !== seq) return;
      receiptDispatchRef.current = 0;
      receiptsRef.current.unshift(next);
    });
  }, [agent.send, agent.sending, agent.session, sessionId]);

  /* `sending` 翻真 = 上一条派发已被接住;翻假 = 轮到下一条(有的话)。 */
  useEffect(() => {
    if (agent.sending) {
      receiptDispatchRef.current = 0;
      return;
    }
    flushReceipts();
  }, [agent.sending, flushReceipts]);

  /**
   * 建会话 + 把第一条消息挂起。返回 true 让输入区把草稿清掉。
   *
   * 偏好由调用方递进来而不是直接读 `draftPrefs` state:首页 kickoff 那条路
   * 是「setDraftPrefs 之后同一个 effect 里立刻建会话」,闭包里的 state 还是
   * 旧值;输入区那条路(下面的 startWithFirstMessage)递的就是当前 state。
   */
  const createSessionAndQueue = useCallback(
    async (
      text: string,
      extras: QueuedMessage['extras'],
      prefs: DraftPrefs
    ): Promise<boolean> => {
      const trimmed = text.trim();
      if (!trimmed || starting) return false;
      setStarting(true);
      setLocalError(null);
      try {
        const res = await fetch('/api/ori/sessions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          /* 建之前用户在输入区上挑过的模型 / 运行模式,一并带上 —— 屏幕上
             显示的那两项就是这条会话真正建成的样子。 */
          body: JSON.stringify({
            agentModel: prefs.agentModel,
            autoModeEnabled: prefs.autoModeEnabled,
          }),
        });
        const payload = (await res.json()) as Envelope<OriSession>;
        if (!payload.success || !payload.data) {
          setLocalError('Could not start a new chat — try that again.');
          return false;
        }
        const created = payload.data;
        queuedRef.current = { text: trimmed, extras };
        setTitle(created.title);
        onSessionChange(created.id);
        replaceChatUrl(created.id);
        return true;
      } catch {
        setLocalError('Could not start a new chat — check your connection.');
        return false;
      } finally {
        setStarting(false);
      }
    },
    [onSessionChange, starting]
  );

  /** 输入区按下发送走的那条:偏好就是屏幕上那两个选择器当前的值。 */
  const startWithFirstMessage = useCallback<AgentChatApi['send']>(
    (text, extras) => createSessionAndQueue(text, extras, draftPrefs),
    [createSessionAndQueue, draftPrefs]
  );

  /**
   * 喂给输入区的 agent。空态下两处要接管,别处一律透传:
   * - `send`:走懒创建(先建会话,再把第一条消息交给共用件);
   * - `updateSession`:偏好先记在本地,建会话时随 POST 带上 —— 直接透传的话
   *   共用件会拿 `!session` 早退,菜单点了就弹「切换失败」。
   *
   * 「空态下输入框可用」不再靠伪造会话,而是给共用件传 `allowWithoutSession`
   * 与 `draftPrefs`(见 agent-chat/composer.tsx 那两个 prop 的头注):假会话
   * 会顺着 props 流进消息列、进日志、进将来任何读 session 的地方。
   */
  const composerAgent: AgentChatApi = {
    ...agent,
    sending: agent.sending || starting,
    error: localError ?? agent.error,
    send: sessionId === null ? startWithFirstMessage : agent.send,
    updateSession:
      sessionId === null
        ? (patch) => {
            setDraftPrefs((prev) => ({
              agentModel: patch.agentModel ?? prev.agentModel,
              autoModeEnabled: patch.autoMode?.enabled ?? prev.autoModeEnabled,
            }));
            return Promise.resolve(true);
          }
        : agent.updateSession,
  };

  /**
   * 走共用件的受控 seed 入口(nonce 变了就灌)。**不换挂载键** —— 换键会把
   * TipTap 连同已输入的内容一起拆了重建,而这里的语义只是「填词」。
   */
  const [seed, setSeed] = useState<
    | { text: string; nonce: number; attachments: AgentChatAttachment[] }
    | undefined
  >(undefined);
  /** 把一段词 + 附件灌进输入框(不发送)。附件列表整个替换。 */
  const seedComposer = useCallback(
    (text: string, attachments: AgentChatAttachment[]) => {
      setSeed((prev) => ({
        text,
        nonce: (prev?.nonce ?? 0) + 1,
        attachments,
      }));
    },
    []
  );
  /*
   * chip 的参考图变成附件:附件名 = prompt 里 `@label` 的那个 label,agent 在
   * 同一做法)。图在我们 R2 上,过得了 messages 路由的自家域校验。
   */
  const seedFromStarter = useCallback(
    (action: OriStarterAction) =>
      seedComposer(
        action.prompt,
        action.references.map((reference) => ({
          url: reference.url,
          type: 'image' as const,
          name: reference.label,
        }))
      ),
    [seedComposer]
  );
  const pickStarter = seedFromStarter;

  /*
   * 深链预填只在空态入口做一次:`?starter=` 是「从别处带着一条建议进来」,
   * 有会话的地址上带它没有意义;找不到的 id 静默忽略(链接过期不该报错)。
   */
  const starterSeededRef = useRef(false);
  useEffect(() => {
    if (starterSeededRef.current) return;
    if (initialSessionId !== null || !initialStarterId) return;
    const action = oriStarterById(initialStarterId);
    if (!action) return;
    starterSeededRef.current = true;
    seedFromStarter(action);
  }, [initialSessionId, initialStarterId, seedFromStarter]);

  /*
   * 首页 hero 发过来的第一条消息(批⑪):`/suite/chat?kickoff=1` + sessionStorage
   * 里的载荷(见 ori-home-kickoff.ts)。只认 URL 上的参数,与 Director 壳的
   * kickoff 同一做法;进来先把参数摘掉、载荷取走(取即删),**然后**才发 ——
   * 顺序反了的话,建会话那次往返期间刷新页面会再发一遍、再扣一轮。
   *
   * 不经 composer 灌词再替它按发送:共用件没有「替我按发送」的把手,而且
   * 「发送即清空」是它自己 submit 里的事 —— 从外面灌进去再从外面发,词会原样
   * 留在框里像没发出去。所以直接走懒创建那条 `createSessionAndQueue`,结果与
   * 失败才把词与附件灌进框里 —— 报错已经显示在输入区上,人再按一次就是。
   *
   * autoMode 随 kickoff 带来:首页没有会话可 PATCH,这里先落进 draftPrefs
   * (失败重试时那颗 Run mode 钮显示的就是它),再把同一份偏好直接交给建会话
   * 的 POST —— 不能等 setState 生效,useCallback 闭包里的 draftPrefs 还是旧的。
   *
   * 文本超过 messages 路由的字数上限(ORI_HOME_KICKOFF_TEXT_MAX)时**不发也
   * 不丢**:发了必被拒(而且路由那句报错是「a non-empty message is required」,
   * 对着一段 4001 字的话说不通),这是可恢复的失败,不是坏数据 —— 词与附件
   * 灌回输入框、报错显示在输入区,人删几句再按发送;也不建会话,免得留下一
   * 条空会话。首页的 textarea 之前没有 maxLength,粘一段剧本就会踩到这里。
   *
   * 有会话的地址(/suite/chat/{id}?kickoff=1)不发:载荷是「开一条新聊天」的
   * 语义,发进一条旧会话是串台;参数照摘,载荷留着不动。
   */
  const searchParams = useSearchParams();
  const kickoffRequested = searchParams.get(ORI_HOME_KICKOFF_PARAM) === '1';
  const kickedRef = useRef(false);
  /**
   * 首页发过来的消息正在建会话:空态那块先空着,别让建议 chip 闪一下再换成
   * 消息流。初值从 URL 推(服务端渲染同样看得到查询串,两端一致不会水合不
   * 匹配);没有载荷 / 建会话失败时由下面的 effect 翻假。
   */
  const [kickoffPending, setKickoffPending] = useState(
    () => kickoffRequested && initialSessionId === null
  );
  useEffect(() => {
    if (!kickoffRequested || kickedRef.current) return;
    kickedRef.current = true;
    const next = new URLSearchParams(searchParams.toString());
    next.delete(ORI_HOME_KICKOFF_PARAM);
    const query = next.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
    );
    if (initialSessionId !== null) return;
    const payload = takeOriHomeKickoff();
    if (!payload) {
      setKickoffPending(false);
      return;
    }
    const prefs: DraftPrefs = {
      ...DEFAULT_DRAFT_PREFS,
      autoModeEnabled: payload.autoMode,
    };
    setDraftPrefs(prefs);
    /* 与路由同一把尺:契约先 trim 再量,payload.text 已是去过首尾空白的。 */
    if (payload.text.length > ORI_HOME_KICKOFF_TEXT_MAX) {
      setKickoffPending(false);
      seedComposer(payload.text, payload.attachments);
      setLocalError(KICKOFF_TOO_LONG_ERROR);
      return;
    }
    void createSessionAndQueue(
      payload.text,
      payload.attachments.length > 0
        ? { attachments: payload.attachments }
        : undefined,
      prefs
    ).then((ok) => {
      setKickoffPending(false);
      if (!ok) seedComposer(payload.text, payload.attachments);
    });
  }, [
    createSessionAndQueue,
    initialSessionId,
    kickoffRequested,
    searchParams,
    seedComposer,
  ]);

  const goToSession = (next: string | null) => {
    queuedRef.current = null;
    receiptsRef.current = [];
    receiptDispatchRef.current = 0;
    setLocalError(null);
    onSessionChange(next);
    setTitle(null);
    setComposerKey(`${next ?? 'new'}:${Date.now()}`);
    replaceChatUrl(next);
  };

  /* 把手每次渲染重建:goToSession 是闭包,钉住旧的会带着旧的 setter。 */
  useImperativeHandle(controlRef, () => ({
    startNewChat: () => goToSession(null),
    /* 回执气泡只会在有会话之后发(卡只在会话里出现),走队列进数据环的
       send;不经 composerAgent 那层 —— 那层的空态分支是给「第一条消息」的。
       返回 true = 已受理(发出或排队),见 OriChatPanelHandle.send 头注。 */
    send: (text, extras) => {
      receiptsRef.current.push({ text, extras });
      flushReceipts();
      return Promise.resolve(true);
    },
  }));

  const renameSession = async (next: string) => {
    if (!sessionId) return;
    const before = title;
    setTitle(next || null);
    try {
      const res = await fetch(`/api/ori/sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        /* 空串 = 清回自动起名(契约 OriSessionPatchInput 的语义)。 */
        body: JSON.stringify({ title: next }),
      });
      const payload = (await res.json()) as Envelope<OriSession>;
      if (!payload.success || !payload.data) {
        setTitle(before);
        toast.error('Could not rename this chat.');
        return;
      }
      /* 以服务端回的标题为准:清空时它会重新给一个自动名,本地猜不出来。 */
      setTitle(payload.data.title);
    } catch {
      setTitle(before);
      toast.error('Could not rename this chat.');
    }
  };

  const deleteSession = async (id: string) => {
    try {
      const res = await fetch(`/api/ori/sessions/${id}`, { method: 'DELETE' });
      const payload = (await res.json()) as Envelope<{ id: string }>;
      if (!payload.success) {
        toast.error('Could not delete this chat.');
        return;
      }
      /* 删的是当前这条 —— 回空态(切换器已经把行摘掉了)。 */
      if (id === sessionId) goToSession(null);
    } catch {
      toast.error('Could not delete this chat.');
    }
  };

  return (
    /*
     * 不加 overflow-hidden:顶栏的会话切换器是 `absolute top-full` 挂在
     * header 上的浮层,这一层一封它就被安静裁掉(本工程栽过两次)。高度由
     * SuiteShell 的左容器封,这里只要 min-h-0 把它接下来。
     */
    <div className="flex min-h-0 flex-1 flex-col">
      <OriChatHeader
        sessionId={sessionId}
        title={title}
        onRename={(next) => void renameSession(next)}
        onNewChat={() => goToSession(null)}
        onSelectSession={(id) => goToSession(id)}
        onDeleteSession={(id) => void deleteSession(id)}
      />

      {sessionId === null ? (
        /*
         * 空态与消息流在我们这儿是**互斥**的(会话懒创建 ⇒ 有会话必有消息),
         */
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto">
          {/* 首页发过来的第一条消息还在建会话:这一格先空着,别闪一下建议 chip。 */}
          {kickoffPending ? null : <OriEmptyState onPick={pickStarter} />}
        </div>
      ) : (
        /* 有界高度 + overflow-y-auto:消息件的「贴底跟随」要靠这一层当可滚
           祖先,少了它新消息进来不会自动滚到底。 */
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-3xl flex-col px-3 pt-4 pb-6">
            {/* 按会话换 key:换会话要重置这一列的全部临时态(展开的工序组、
                折叠的长消息、以及「已经贴过底了」那个哨兵)。不换的话切到
                另一条会话会停在上一条的滚动位置。 */}
            <OriChatMessages
              key={sessionId ?? 'new'}
              agent={agent}
              /* 确认卡要拿它拼 confirm 端点;不传的话那颗钮是死的。 */
              sessionId={sessionId ?? undefined}
              bridge={bridge}
            />
          </div>
        </div>
      )}

      <div className="relative z-20 shrink-0 px-2 pb-2">
        <div className="mx-auto w-full max-w-3xl">
          <OriComposer
            key={composerKey}
            agent={composerAgent}
            sessionId={sessionId}
            allowWithoutSession={sessionId === null}
            draftPrefs={sessionId === null ? draftPrefs : undefined}
            seed={seed}
          />
        </div>
      </div>
    </div>
  );
}
