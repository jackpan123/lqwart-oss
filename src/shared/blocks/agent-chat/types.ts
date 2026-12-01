/**
 * agent 聊天前端件的**域无关**接口(2026-08-31 抽公共层)。
 *
 * 这里刻意用「结构接口」而不是 `ReturnType<typeof useXxx>`:composer /
 * 消息列被 Director 与 Agent Ori 两套 hook 各自喂,两边的会话类型都在
 * AgentSessionBase 上 extend 自己的域字段(Director 的 storyId、Ori 的
 * title),结构类型让它们天然满足这份接口,不需要谁去迁就谁。
 */
import type { ReactNode } from 'react';

import type {
  AgentChatAttachment,
  AgentChatReference,
  AgentEvent,
  AgentSessionBase,
  AgentUiBlockSubmission,
} from '@/shared/contracts/agent-chat';
import type { DirectorProductionInput } from '@/shared/contracts/director-production';

export interface AgentChatApi {
  session: AgentSessionBase | null;
  events: AgentEvent[];
  /** agent 大脑是否已配置(未配时输入框禁用带提示,不装假功能)。 */
  configured: boolean;
  loadFailed: boolean;
  sending: boolean;
  error: string | null;
  send: (
    text: string,
    extras?: {
      references?: AgentChatReference[];
      attachments?: AgentChatAttachment[];
      answersAskId?: string;
      /**
       * 域自定义的交互标记(Ori 批⑦:确认卡按下后的 `create` /
       * `edit_submitted` 回执气泡)。共用层只透传进 POST body,不解释——
       * 它的词表在各域自己的契约里(contracts/ori.ts 的 OriMessageInteraction)。
       */
      interaction?: { action: string; proposalId: string };
      /** composer 选中的技能 id(Director 的「技能」);服务端按注册表解释。 */
      skillId?: string;
    }
  ) => Promise<boolean>;
  /**
   * 回答一张 ui_block 卡:把答案当普通用户消息发,带上 askId。
   *
   * resumePayload}`):模型读第一份、气泡显示第二份、结构化答案是第三份。
   * 多题提问卡必须发三元组 —— 六个答案压成一段自然语言再让服务端解析
   * 回来,解析必错,而这一步后面每一格都要花钱。传字符串的老卡片一行
   * 不用改(hook 里 `normalizeUiBlockSubmission` 自动包一层)。
   */
  answer: (
    askId: string,
    value: string | AgentUiBlockSubmission
  ) => Promise<boolean>;
  updateSession: (patch: {
    agentModel?: string;
    autoMode?: { enabled: boolean };
    productionSettings?: DirectorProductionInput;
  }) => Promise<boolean>;
  /**
   * 用户按下停止。语义是**协作式**的:当前这一步停不掉(单请求),但不再
   * 自动接下一棒(Director 的自动接力;Ori 同义)。
   * 必填 —— composer 的发送钮在 sending 期间就是这颗停止钮,没有它那颗钮
   * 就是死的。
   */
  stopRelay: () => void;
  /** 已经按过停止了 —— composer 据此把钮置灰并转圈。 */
  relayStopped: boolean;
  /**
   * `stopRelay` 的别名 —— 新代码用这个名字,语义更准(停的是**回合**,
   * 不只是自动接力:服务端 stop 端点会当场 abort 正在跑的那一棒)。
   */
  stopTurn?: () => void;
  /**
   * 服务端此刻**是否真有一棒在跑**(快照里的 `session.turnRunning`)。
   *
   * 刷新页面回来时本地 `sending` 是假的,但回合完全可能还在跑。此前客户端
   * 只能靠「90 秒没事件就判死」猜,于是把用户刚发的话退回输入框、用户重发
   * → 潜在重复扣费(2026-09-05 生产实测 J-1)。拿不到时为 null。
   */
  turnRunning?: boolean | null;
  /**
   * 余额闸卡的两颗钮(P0)。回合中途被余额挡住时服务端会落一张
   * `credit_topup_gate`,断点写进会话便签:
   * - `credit_gate_resume`:充完值点 Continue —— 服务端过三道闸
   *   (便签里真有欠账 / gateId 对得上 / 此刻可用额够)后从断点续跑,
   *   拿回来的是与发消息同形态的 NDJSON 长流。
   * - `transient_gate_dismiss`:「不用了」—— **只销账,不跑回合、不花钱**。
   *   这正是它不能做成「发一条普通消息」的原因:那条消息本身就是一棒。
   *
   * 可选:老的 agent 面(Ori)还没有 resume 端点,块自己会回落到消息路径。
   */
  resumeGate?: (
    action: 'credit_gate_resume' | 'transient_gate_dismiss',
    gateId?: string
  ) => Promise<boolean>;
}

/** composer 的三态 placeholder 与两条状态提示 —— 每个域自己的说法。 */
export interface AgentComposerCopy {
  /** 快照装载失败时(冷启三连失败那类事故要能看出原因)。 */
  loadFailed: string;
  /** 正常可用时。 */
  ready: string;
  /** 会话在、但大脑未配置时。 */
  pending: string;
  /** 输入框的 aria-label。 */
  ariaLabel: string;
  /**
   * 运行模式钮与菜单的文案(批⑤)。
   *
   * 所以 Director 的调用方一行不用改。
   */
  modes?: {
    /** 触发钮上的短标签。 */
    askShortTitle: string;
    /** 菜单项标题,也是触发钮的 aria-label / title。 */
    askTitle: string;
    askSubtitle: string;
    autoShortTitle: string;
    autoTitle: string;
    autoSubtitle: string;
    /**
     * 这是「同一个浮层把内容换成确认视图」,不是另开 Dialog。
     */
    autoConfirmDescription?: string;
    /** 确认视图左上那枚 24px 图标(Ori 传自己的吉祥物)。 */
    autoConfirmIcon?: ReactNode;
    /**
     * 16px 箭头);不传 = Director 控制台里量到的方角小钮(h-8 r8、#c8cbd0)。
     */
    triggerVariant?: 'pill';
  };
}
