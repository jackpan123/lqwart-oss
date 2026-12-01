'use client';

/**
 * 与 Agent Ori 共用 —— 域相关的四处全部由 props 注入:草稿键、三态文案、
 * 输入区 = 建议 chips 横滚行 + TipTap 输入卡(@ 引用 pill)+ 底行
 * [+]上传菜单 / [@]引用选择器 / Ask-Auto 模式 / 模型选择器 / 语音 / 发送。
 *
 * - TipTap 全按 image-suite/prompt-editor.tsx 先例(immediatelyRender:false、
 *   扩展 memo、ref 化回调防重建);@ 引用是 director-mention 原子节点。
 * - 草稿持久化 localStorage `lqwart:director:draft:{storyId}`(text +
 *   attachments;chatFooter 是互斥槽,动作面板一开 composer 即卸载 ——
 *   不落盘就丢,施工提示 §10.1)。mention pill 草稿只存其 @label 文本。
 * - 语音输入:Web Speech API(ai-elements/prompt-input.tsx 已给全局类型
 *   声明);不支持的浏览器禁用带提示,不装假功能。
 * - 模式/模型:PATCH 会话(agent.updateSession),真落库;Auto/Ask 由
 *   turn runner 注入行为段,不是装饰开关。模式钮的文案与「切 Auto 要不要
 *   先确认」由域的 `copy.modes` 决定(批⑤:Ori 要确认,Director 不要)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { Document } from '@tiptap/extension-document';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Text } from '@tiptap/extension-text';
import { Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor } from '@tiptap/react';
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { ModelBrandGlyph } from '@/shared/blocks/image-suite/provider-icons';
import {
  inputShortcutAction,
  type CanvasShortcuts,
} from '@/shared/blocks/studio/studio-shortcuts';
import {
  AGENT_BRAIN_MODELS,
  agentBrainRatings,
  resolveAgentBrainModelId,
  type AgentChatAttachment,
  type AgentChatReference,
} from '@/shared/contracts/agent-chat';

import {
  AgentAttachControl,
  AgentAttachmentChips,
  AgentRunModeControl,
  DIRECTOR_MODE_COPY,
  useAgentAttachments,
} from './composer-controls';
import { AgentMentionNode, collectMentions } from './mention-node';
import { AgentMyAssetsDialog } from './my-assets-dialog';
import type { AgentChatApi, AgentComposerCopy } from './types';

/**
 * @ 引用选择器由调用方注入 —— 可引用的东西是**域数据**(Director 是
 * scene/shot/clip,Ori 是资产/角色/世界),不该被 composer 知道。
 * 不传 = 该域没有 @ 引用,[@] 钮与 '@' 触发一并关掉。
 */
export interface AgentMentionPickerRenderArgs {
  /** [@] 触发钮:picker 的外点关闭逻辑要排除它,否则点它是闪一下重开。 */
  triggerRef: React.RefObject<HTMLElement | null>;
  /**
   * 由 '@' 触发时,@ 之后已经打进去的那串字(不含 @)。picker 按它实时
   * 过滤 —— 此前打 `@ali` 列表纹丝不动,40 个镜头只能滚着找。
   */
  query: string;
  /** 键盘转交:picker 把 ↑↓←→/Enter/Tab/Esc 接走时返回 true。 */
  pickerRef: React.RefObject<AgentMentionPickerHandle | null>;
  onPick: (ref: { kind: string; id: string; label: string }) => void;
  onClose: () => void;
  /** 由工具行(如 Director 的「资产」)打开时指定落在哪个 tab;'@' 打开时不给。 */
  initialTab?: string;
}

/**
 * 输入框下方工具行(Director 的 技能 / 风格 / 资产 / 模板)拿到的句柄。
 * 共用层只给能力,不知道这些钮是什么。
 */
export interface AgentComposerToolbarApi {
  disabled: boolean;
  /** 用一段话替换输入框内容并聚焦(模板:灌词不发送)。 */
  fillText: (text: string) => void;
  appendText?: (text: string) => void;
  insertReference?: (ref: { kind: string; id: string; label: string }) => void;
  /** 开/关 @ 引用选择器并落在指定 tab;trigger 是触发钮(外点关闭要排除它)。 */
  toggleMentionPicker: (tab: string, trigger: HTMLElement | null) => void;
}

/** picker 对外只暴露一件事:这个按键我接不接管。 */
export interface AgentMentionPickerHandle {
  handleKeyDown: (event: KeyboardEvent) => boolean;
}

/**
 * `SuggestionChips` 的 `{label, prompt}`)。此前我们只有一串 label,点
 * `Edit video` 就把这四个字追加进正文,agent 收到的是一句没头没尾的短语。
 */
export interface AgentSuggestionChip {
  label: string;
  prompt: string;
}

/* 草稿键由调用方给(Director: lqwart:director:draft:{storyId})。 */

/** Web Speech API 的最小结构型(浏览器差异大,不吊全局 lib 类型)。 */
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((event: {
        results: ArrayLike<ArrayLike<{ transcript?: string }>>;
      }) => void)
    | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const BLOCK_SEPARATOR = '\n';

const plainText = (editor: Editor) =>
  editor.getText({ blockSeparator: BLOCK_SEPARATOR });

/*
 * `COMPOSER_CHIP_TRIGGER_CLASS` —— **全圆角药丸**,不是我们此前的 8px 方角。
 * 悬停 / 打开态是一层 -45° 的玻璃底 + 一道 1px 内高光。
 * 运行模式那颗住在 composer-controls.tsx(它有自己的 `triggerVariant:'pill'`),
 * 这里给模型钮用同一串,两颗看起来才是一对。
 */
const COMPOSER_CHIP_TRIGGER_CLASS =
  'flex h-8 cursor-pointer items-center justify-center gap-1 rounded-full px-2.5 py-2 text-[12px] leading-4 font-medium tracking-[0.05px] transition-colors disabled:cursor-default disabled:opacity-50';
/*
 * 高光。我们三颗此前各是一个底色([+] 透明 / [@] white6 / 麦 dd-e8-f8-08)。
 * [+] 那颗住在 composer-controls.tsx(另一簇),这里先把 [@] 与麦克风对齐。
 */
const COMPOSER_TOOL_BUTTON_CLASS =
  'flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-[linear-gradient(315deg,rgba(214,225,255,0.06)_0%,rgba(214,225,255,0.12)_100%)] text-[#edeef0] shadow-[inset_0_1px_0_0_rgba(211,237,248,0.11)] transition-colors hover:bg-[linear-gradient(315deg,rgba(214,225,255,0.12)_0%,rgba(214,225,255,0.22)_100%)] disabled:cursor-default disabled:opacity-50';

const COMPOSER_CHIP_ACTIVE_CLASS =
  'bg-[linear-gradient(315deg,rgba(214,225,255,0.06)_0%,rgba(214,225,255,0.12)_100%)] text-white shadow-[inset_0_1px_0_0_rgba(211,237,248,0.11)]';
const COMPOSER_CHIP_HOVER_CLASS =
  'hover:bg-[linear-gradient(315deg,rgba(214,225,255,0.06)_0%,rgba(214,225,255,0.12)_100%)] hover:text-white hover:shadow-[inset_0_1px_0_0_rgba(211,237,248,0.11)]';

/**
 * 模型菜单的副标题与详情卡描述 —— 纯 UI 文案,放这里而不是契约层
 * (contracts/agent-chat.ts 是两端共用的白名单,服务端只关心 id 合不合法)。
 * 详情卡的三项评分不在这里写死:由契约里每个模型的基准分与价格分桶算出
 * (agentBrainRatings),换模型不会沿用旧数值。
 */
const MODEL_DETAILS: Record<string, { subtitle: string; description: string }> =
  {
    'anthropic/claude-sonnet-5.5': {
      subtitle: 'Anthropic · Fast',
      description: 'Best pick for everyday videos',
    },
    'anthropic/claude-opus-5.5': {
      subtitle: 'Anthropic · Most capable',
      description: 'Best quality for tough scenes',
    },
    'anthropic/claude-fable-5.1': {
      subtitle: 'Anthropic · Premium',
      description: 'Creative-writing model at the highest price',
    },
    'anthropic/claude-haiku-5.5': {
      subtitle: 'Anthropic · Fastest',
      description: 'Very fast and cheap for quick edits',
    },
    'openai/gpt-6-luna': {
      subtitle: 'OpenAI · Fast',
      description: 'Low-cost replies for simple changes',
    },
    'openai/gpt-6.1-sol': {
      subtitle: 'OpenAI · Most capable',
      description: 'Deep reasoning, slower to run',
    },
    'google/gemini-4-argon': {
      subtitle: 'Google · Most capable',
      description: 'Strong reasoning at a mid price',
    },
    'google/gemini-3.8-flash': {
      subtitle: 'Google · Fast',
      description: 'Quick, low-cost all-rounder',
    },
    'x-ai/grok-4.7': {
      subtitle: 'xAI · Balanced',
      description: 'Solid reasoning at a mid price',
    },
    'deepseek/deepseek-v4.1-flash-1017': {
      subtitle: 'DeepSeek · Fast',
      description: 'Very fast and low-cost',
    },
    'qwen/qwen3.8-max-0902': {
      subtitle: 'Alibaba · Capable',
      description: 'Capable planner, slower to run',
    },
    'moonshotai/kimi-k3': {
      subtitle: 'Moonshot · Capable',
      description: 'Long outputs cost more, slower to run',
    },
    'z-ai/glm-5.3': {
      subtitle: 'Z.ai · Efficient',
      description: 'Low-cost planning and tool use',
    },
    'minimax/minimax-m3.1-flash': {
      subtitle: 'MiniMax · Efficient',
      description: 'Lower-cost planning and tool use. Provider pricing varies.',
    },
  };

/** 模型详情卡尺寸:宽度固定;高度取上限,用于把卡夹在视口内。 */
const MODEL_CARD_WIDTH = 234;
const MODEL_CARD_MAX_HEIGHT = 190;

const MODEL_RATING_ROWS = [
  { key: 'intelligence' as const, label: 'Intelligence', tone: 'bg-[#fb23c2]' },
  { key: 'speed' as const, label: 'Speed', tone: 'bg-[#f5c518]' },
  { key: 'cost' as const, label: 'Cost', tone: 'bg-[#3ecf8e]' },
];

/**
 * 大脑 id → 品牌标 slug。id 是 `厂商/型号`,而 provider-icons 的规则吃的是
 * 裸 slug(`gpt-5.5` 命中 OpenAI 标)。命不中的落中性方块 —— 这是**静默
 * 降级**,不是错误(provider-icons 头注的既有约定)。
 */
function brandSlugOfModelId(id: string): string {
  const slash = id.indexOf('/');
  return slash >= 0 ? id.slice(slash + 1) : id;
}

/** 这次拖拽带的是文件吗 —— 拖一段选中的文字进来不该亮成上传态。 */
function hasFiles(transfer: DataTransfer | null): boolean {
  return Boolean(transfer && Array.from(transfer.types).includes('Files'));
}

/* ------------------------------------------------------------------ *
 * 底行三件(运行模式钮与浮层 / 附件 chips / [+] 上传菜单)与附件状态住在
 * ./composer-controls.tsx —— 一个不 import TipTap 的叶子模块,首页 hero 的
 * composer(home/home-composer.tsx)与本组件共用同一份(批⑪)。这里只消费。
 * ------------------------------------------------------------------ */

export function AgentComposer({
  agent,
  draftKey,
  copy,
  suggestionChips,
  renderMentionPicker,
  allowWithoutSession = false,
  draftPrefs,
  seed,
  showModelPicker = true,
  sendTone = 'accent',
  surface = 'director',
  skillId,
  placeholder,
  renderToolbar,
  compactToolbar = false,
  inputPreferences,
}: {
  agent: AgentChatApi;
  /** localStorage 草稿键(按会话隔离,调用方拼)。 */
  draftKey: string;
  copy: AgentComposerCopy;
  /** 输入框上方的建议 chips;传空数组即不渲染这一行。 */
  suggestionChips: readonly AgentSuggestionChip[];
  renderMentionPicker?: (args: AgentMentionPickerRenderArgs) => React.ReactNode;
  /**
   * 「还没有会话」时也允许打字。
   *
   * Ori 的空态是**懒创建**的:进 /suite/chat 不建会话,发出第一条消息才建。
   * 而那一屏唯一能做的事就是打第一个字 —— 默认判据里 `!agent.session` 会
   * 把输入框锁死。开这个开关时,`session` 与 `configured` 两项都不参与禁用
   * (会话都还没有,自然也无从得知大脑配没配),由调用方的 `send` 负责在
   * 真发送时收口。
   */
  allowWithoutSession?: boolean;
  /**
   * 还没有会话时,模式/模型菜单显示与写入用的本地偏好。
   *
   * 有它就不必伪造一个假的 `AgentSessionBase` 塞进 `agent.session` —— 假会话
   * 会顺着 props 流进消息列、进日志、进将来任何读 session 的地方,是个会长
   * 腿的谎。
   */
  draftPrefs?: { agentModel: string; autoModeEnabled: boolean };
  /**
   * 受控填词入口:`nonce` 变化时把 `text` 灌进编辑器并聚焦。
   *
   * 空态的建议卡要求「点了只填进输入框、不自动发送」。没有这个入口,调用方
   * 只能去写本组件的 localStorage 草稿键再强制重挂 —— 那是对内部实现的隐性
   * 耦合,草稿载荷一改就静默失效。
   */
  seed?: {
    text: string;
    nonce: number;
    /**
     * 灌进 composer)。给了就**替换**当前附件列表,不给则附件不动。
     */
    attachments?: AgentChatAttachment[];
    references?: AgentChatReference[];
  };
  /**
   * 传 false 时整颗不渲染 —— 不是隐藏,隐藏的钮仍会被 Tab 到。
   */
  showModelPicker?: boolean;
  /**
   * 空文本时 45% 透明置灰。'accent'(品牌粉)是我们早期给 Director 画的,
   * 现在两域都传 'light' —— 留着这个默认值只是为了不逼调用方改签名。
   */
  sendTone?: 'accent' | 'light';
  /** Layout differences between the two chat surfaces, without duplicating editing behavior. */
  surface?: 'director' | 'ori';
  /** 选中的技能 id:随每条消息上送(服务端按注册表解释)。 */
  skillId?: string | null;
  /** 就绪态占位的覆盖(选了技能时换成该技能的提示)。 */
  placeholder?: string;
  /** 编辑区与底行之间的工具行;不传则不渲染。 */
  renderToolbar?: (api: AgentComposerToolbarApi) => React.ReactNode;
  compactToolbar?: boolean;
  inputPreferences?: { shortcuts: CanvasShortcuts; fontSize: number };
}) {
  const inputPreferencesRef = useRef(inputPreferences);
  inputPreferencesRef.current = inputPreferences;
  const sessionless = !agent.session && allowWithoutSession;
  const turnRunning = agent.sending || agent.turnRunning === true;
  const disabled = sessionless
    ? turnRunning
    : !agent.configured || turnRunning || !agent.session;
  const mentionsEnabled = Boolean(renderMentionPicker);
  /* 编辑器只在首挂时建一次(deps=[extensions]),handleTextInput 里读的
     必须是 ref,直接读闭包变量会永远停在首帧的值。 */
  const mentionsEnabledRef = useRef(mentionsEnabled);
  mentionsEnabledRef.current = mentionsEnabled;

  const {
    attachments,
    setAttachments,
    attachmentsRef,
    uploading,
    addFiles,
    pickAsset,
    removeAttachment,
  } = useAgentAttachments();
  /** 编辑器里有没有字 —— 发送钮空文本置灰的依据(随每个事务同步)。 */
  const [hasText, setHasText] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  /** 工具行打开 picker 时指定的 tab('@' 打开时为 undefined)。 */
  const [pickerTab, setPickerTab] = useState<string | undefined>(undefined);
  /** 当前这次 picker 的触发钮([@] 或工具行的钮)。 */
  const pickerTriggerRef = useRef<HTMLElement | null>(null);
  /* 编辑器的键盘/事务回调建于首挂,闭包读不到最新 state —— 一律走 ref。 */
  const pickerOpenRef = useRef(pickerOpen);
  pickerOpenRef.current = pickerOpen;
  /** picker 由输入 '@' 触发时,记住 @ 的文档位置(选中后要删掉它)。 */
  const mentionAtRef = useRef<number | null>(null);
  /** '@' 之后已经打进去的串(不含 @)—— 交给 picker 实时过滤。 */
  const [mentionQuery, setMentionQuery] = useState('');
  /** picker 的键盘句柄:方向键/Enter 先给它,接了就不走编辑器。 */
  const pickerHandleRef = useRef<AgentMentionPickerHandle | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  /** 有文件正拖在输入卡上。 */
  const [dragging, setDragging] = useState(false);
  const dragDepthRef = useRef(0);
  const editorAreaRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const [chipFade, setChipFade] = useState({ start: false, end: false });
  /** 模型菜单里鼠标停在哪一行 —— 右侧详情卡跟着它。 */
  const [modelHover, setModelHover] = useState<{
    id: string;
    /** 详情卡的视口坐标(position: fixed)。 */
    top: number;
    left: number;
  } | null>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** [@] 触发钮:交给 picker 的外点关闭逻辑排除,否则点它是闪一下重开。 */
  const mentionButtonRef = useRef<HTMLButtonElement>(null);
  const draftLoadedRef = useRef(false);
  /** 当前草稿键 —— 发送是异步的,回来时 draftKey 可能已经换了(见 submit)。 */
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;

  /* 会话在就以会话为准;还没有会话时读调用方的本地偏好。 */
  const autoEnabled =
    agent.session?.autoMode?.enabled ?? draftPrefs?.autoModeEnabled ?? false;
  const storedModelId = agent.session?.agentModel ?? draftPrefs?.agentModel;
  const activeModelId = storedModelId
    ? resolveAgentBrainModelId(storedModelId)
    : undefined;
  const activeModel =
    AGENT_BRAIN_MODELS.find((m) => m.id === activeModelId) ??
    AGENT_BRAIN_MODELS[0];

  const hoveredModel = modelHover
    ? AGENT_BRAIN_MODELS.find((m) => m.id === modelHover.id)
    : undefined;
  const hoveredDetail = hoveredModel
    ? MODEL_DETAILS[hoveredModel.id]
    : undefined;
  const hoveredRatings = hoveredModel
    ? agentBrainRatings(hoveredModel)
    : undefined;

  const modeCopy = copy.modes ?? DIRECTOR_MODE_COPY;

  /** 真切模式(PATCH 会话)。失败零反馈 = 用户以为点击没生效(审查实锤)。 */
  const switchMode = useCallback(
    (enabled: boolean) => {
      void agent.updateSession({ autoMode: { enabled } }).then((ok) => {
        if (!ok) toast.error('Could not switch mode.');
      });
    },
    [agent]
  );

  /* 能力探测进 effect:SSR 恒 false,水合后再翻真 —— 直接读 window 会
     hydration mismatch(mic 钮 disabled/title 两端不一致,探针实测)。 */
  const [speechSupported, setSpeechSupported] = useState(false);
  useEffect(() => {
    setSpeechSupported(
      'SpeechRecognition' in window || 'webkitSpeechRecognition' in window
    );
  }, []);

  /*
   * 三态 placeholder(回归修复):被替换掉的旧 composer 会在装载失败 /
   * key 未配置时把原因写进输入框;新 composer 若只留一句静态文案,冷启
   * 快照三连失败(#363 那类事故)时用户只看到一排点不动的灰按钮、零解释。
   * 走 ref 化(prompt-editor 先例):placeholder 进 useEditor 依赖会重建
   * 编辑器,重建即丢光标与草稿。
   */
  const placeholderRef = useRef('');
  placeholderRef.current = agent.loadFailed
    ? copy.loadFailed
    : agent.configured || !agent.session
      ? (placeholder ?? copy.ready)
      : copy.pending;

  /* ---- TipTap ---- */
  const extensions = useMemo(
    () => [
      Document,
      Paragraph,
      Text,
      Placeholder.configure({ placeholder: () => placeholderRef.current }),
      AgentMentionNode,
    ],
    []
  );

  const editor = useEditor(
    {
      immediatelyRender: false,
      extensions,
      editorProps: {
        attributes: {
          'aria-label': copy.ariaLabel,
          role: 'textbox',
          'aria-multiline': 'true',
          class:
            'w-full min-w-0 min-h-[84px] bg-transparent outline-none break-words text-[13px] leading-5 text-[#edeef0]',
        },
        /* 输入 @ 时打开引用选择器(@ 照常入文,选中后被 pill 替换)。 */
        handleTextInput: (view, from, _to, text) => {
          if (
            text === '@' &&
            mentionsEnabledRef.current &&
            (!inputPreferencesRef.current ||
              inputPreferencesRef.current.shortcuts.inputReference === '@')
          ) {
            mentionAtRef.current = from;
            pickerTriggerRef.current = mentionButtonRef.current;
            setPickerTab(undefined);
            setMentionQuery('');
            setPickerOpen(true);
          }
          return false;
        },
        handleKeyDown: (_view, event) => {
          /*
           * 这些回调建于首挂(deps=[extensions]),闭包读不到最新 state ——
           * 一律走 ref。
           */
          if (pickerOpenRef.current) {
            const handled = pickerHandleRef.current?.handleKeyDown(event);
            if (handled) {
              event.preventDefault();
              return true;
            }
          }
          if (inputPreferencesRef.current) {
            const action = inputShortcutAction(
              event,
              inputPreferencesRef.current.shortcuts
            );
            if (action === 'inputSend') {
              event.preventDefault();
              void submitRef.current?.();
              return true;
            }
            if (action === 'inputReference' && mentionsEnabledRef.current) {
              event.preventDefault();
              const from = _view.state.selection.from;
              _view.dispatch(_view.state.tr.insertText('@'));
              mentionAtRef.current = from;
              pickerTriggerRef.current = mentionButtonRef.current;
              setPickerTab(undefined);
              setMentionQuery('');
              setPickerOpen(true);
              return true;
            }
            if (action === 'inputNewline') {
              event.preventDefault();
              _view.dispatch(
                _view.state.tr
                  .deleteSelection()
                  .split(_view.state.selection.from)
              );
              return true;
            }
            return false;
          }
          if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.isComposing // IME 选字回车不是发送(中文输入法实锤)。
          ) {
            event.preventDefault();
            void submitRef.current?.();
            return true;
          }
          return false;
        },
      },
      /*
       * 发送钮的空文本置灰看 onTransaction 而不是 onUpdate:草稿恢复 / 灌词
       * 走的是 `setContent(…, { emitUpdate: false })`,onUpdate 不跑,但事务照样
       * 有 —— 否则恢复出来的草稿要再敲一个字发送钮才亮。
       */
      onTransaction: ({ editor: instance }) => {
        setHasText(!instance.isEmpty);
        syncMentionQueryRef.current?.(instance);
      },
      onUpdate: ({ editor: instance }) => {
        if (!draftLoadedRef.current) return;
        persistDraftRef.current?.(plainText(instance));
      },
    },
    [extensions]
  );

  /*
   * '@' 查询的实时同步。编辑器回调建于首挂,读不到最新 state —— 与
   * persistDraftRef 同款走 ref,每次渲染重新赋值。
   *
   * 记下的那个位置已经不是 '@' 了(用户删掉了 / 位置漂了),就关掉面板。
   */
  const syncMentionQueryRef = useRef<((editor: Editor) => void) | null>(null);
  syncMentionQueryRef.current = (instance: Editor) => {
    if (!pickerOpenRef.current) return;
    const at = mentionAtRef.current;
    if (at === null) return; // [@] 钮打开的面板不跟随正文
    const { doc, selection } = instance.state;
    const head = selection.from;
    if (
      at + 1 > doc.content.size ||
      doc.textBetween(at, at + 1) !== '@' ||
      head < at + 1
    ) {
      mentionAtRef.current = null;
      setMentionQuery('');
      setPickerOpen(false);
      return;
    }
    const query = doc.textBetween(at + 1, head, ' ', ' ');
    if (/\s/.test(query)) {
      mentionAtRef.current = null;
      setMentionQuery('');
      setPickerOpen(false);
      return;
    }
    setMentionQuery(query);
  };

  /* ---- 草稿:挂载恢复 + 变更落盘(卸载即丢的互斥槽,localStorage 保底) ---- */
  const persistDraftRef = useRef<((text: string) => void) | null>(null);
  persistDraftRef.current = (text: string) => {
    try {
      const payload = { text, attachments: attachmentsRef.current };
      if (!text && attachmentsRef.current.length === 0) {
        window.localStorage.removeItem(draftKey);
      } else {
        window.localStorage.setItem(draftKey, JSON.stringify(payload));
      }
    } catch {
      /* 私隐模式等 storage 不可用:草稿只活在内存。 */
    }
  };

  useEffect(() => {
    if (!editor || draftLoadedRef.current) return;
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          text?: string;
          attachments?: AgentChatAttachment[];
        };
        if (parsed.text) {
          editor.commands.setContent(
            {
              type: 'doc',
              content: parsed.text.split('\n').map((line) =>
                line.length > 0
                  ? {
                      type: 'paragraph',
                      content: [{ type: 'text', text: line }],
                    }
                  : { type: 'paragraph' }
              ),
            },
            { emitUpdate: false }
          );
        }
        if (Array.isArray(parsed.attachments)) {
          setAttachments(parsed.attachments.slice(0, 8));
        }
      }
    } catch {
      /* 草稿坏了就当没有。 */
    }
    draftLoadedRef.current = true;
  }, [editor, draftKey]);

  /*
   * 受控填词(空态建议卡):nonce 变了才灌,**不看 text 本身** —— 连点同一
   * 张卡也应该重新灌一次;而 text 相同时用 text 当依赖就不会再触发。
   * 灌完落一次草稿,免得用户此刻刷新页面把填进去的词丢了。
   */
  const seedNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!editor || editor.isDestroyed || !seed) return;
    if (seedNonceRef.current === seed.nonce) return;
    seedNonceRef.current = seed.nonce;
    editor.commands.setContent(
      {
        type: 'doc',
        content: [
          ...(seed.references?.length
            ? [
                {
                  type: 'paragraph',
                  content: seed.references.slice(0, 20).map((reference) => ({
                    type: 'directorMention',
                    attrs: {
                      kind: reference.kind,
                      refId: reference.id,
                      label: reference.label,
                    },
                  })),
                },
              ]
            : []),
          ...seed.text
            .split('\n')
            .map((line) =>
              line.length > 0
                ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
                : { type: 'paragraph' }
            ),
        ],
      },
      { emitUpdate: false }
    );
    editor.commands.focus('end');
    /* 附件随词换:草稿落盘由下面「附件变化也要落盘」那条 effect 接手。 */
    if (seed.attachments) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 受控灌词的一部分,与 setContent 同一时机
      setAttachments(seed.attachments.slice(0, 8));
    }
    persistDraftRef.current?.(seed.text);
  }, [editor, seed]);

  /* 附件变化也要落盘(编辑器文本未动时 onUpdate 不会跑)。 */
  useEffect(() => {
    if (!editor || !draftLoadedRef.current) return;
    persistDraftRef.current?.(plainText(editor));
  }, [attachments, editor]);

  /* placeholder 走 ref,状态变了要主动踢一次重绘(空事务即可)。 */
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr);
  }, [editor, agent.loadFailed, agent.configured, agent.session, placeholder]);

  /* ---- 发送 ---- */
  const submitRef = useRef<(() => Promise<void>) | null>(null);
  submitRef.current = async () => {
    if (!editor || disabled) return;
    const text = plainText(editor).trim();
    if (!text) return;
    /* 发送即收起 picker 并作废触发位置(否则清空文档后点选会越界)。 */
    mentionAtRef.current = null;
    setMentionQuery('');
    setPickerOpen(false);
    /* 服务端 references 上限 20,前端同步钳制 —— 超限整单被拒且报错文案
       误导成「消息不能为空」(对抗审查实锤)。 */
    const references = collectMentions(editor.state.doc).slice(0, 20);
    /*
     * 草稿键要在**发送开始那一刻**记下来。
     *
     * 懒创建的域(Ori 空态)在这一次 await 中间会把 sessionId 从 null 换成
     * 真 id,`draftKey` 跟着变 —— 回来再清就清到了新会话那一格,而人真正写
     * 字的那格(`…:new`)永远留着。生产实测(2026-08-31 首验):发完第一条
     * 之后点 New chat,输入框会把上一次的草稿原样吐回来。
     */
    const keyAtSubmit = draftKey;
    /*
     * 之前是 `await send()` 成功后才清 —— 一个回合连着接力能跑半分钟以上,
     * 期间刚发出去的那段话还原样躺在输入框里,像没发出去一样(09-02 生产
     * 原样放回去 —— 但只在输入框还空着时放:人可能已经在写下一条了。
     */
    const docAtSubmit = editor.getJSON();
    const attachmentsAtSubmit = attachmentsRef.current;
    const sentAttachments = attachmentsAtSubmit;
    editor.commands.clearContent();
    setAttachments([]);
    const clearDraft = () => {
      /* 两格都清:发送前那格(闭包里的 keyAtSubmit)与当前格(ref ——
         闭包里的 draftKey 是旧值,不会跟着 rerender 更新)。 */
      for (const key of new Set([keyAtSubmit, draftKeyRef.current])) {
        try {
          window.localStorage.removeItem(key);
        } catch {
          /* 私隐模式等 storage 不可用 —— 忽略。 */
        }
      }
    };
    clearDraft();
    const sent = await agent.send(text, {
      references,
      attachments: sentAttachments,
      ...(skillId ? { skillId } : {}),
    });
    if (sent) {
      /* 懒创建的域回来时 draftKey 已换成真会话 —— 再清一次当前格。 */
      clearDraft();
    } else if (!editor.isDestroyed && plainText(editor).trim().length === 0) {
      editor.commands.setContent(docAtSubmit, { emitUpdate: true });
      setAttachments(attachmentsAtSubmit);
      editor.commands.focus('end');
    }
  };

  /* ---- @ 引用 ---- */
  const insertMention = useCallback(
    (ref: { kind: string; id: string; label: string }) => {
      if (!editor) return;
      const at = mentionAtRef.current;
      mentionAtRef.current = null;
      setMentionQuery('');
      setPickerOpen(false);
      const node = {
        type: 'directorMention',
        attrs: { kind: ref.kind, refId: ref.id, label: ref.label },
      };
      /*
       * 记下的是**冻结的文档位置**:输 '@' 到点选之间用户照常能编辑
       * (picker 不夺焦点),位置会漂。不校验就会删错字符、甚至对已清空
       * 的文档 deleteRange 抛 RangeError(对抗审查实锤三序列)。
       * 只有该位置**仍然是那个 '@'** 才替换,否则退化为在光标处插入。
       */
      const { doc } = editor.state;
      const stillTrigger =
        at !== null &&
        at >= 0 &&
        at + 1 <= doc.content.size &&
        doc.textBetween(at, at + 1) === '@';
      if (stillTrigger && at !== null) {
        editor
          .chain()
          .focus()
          .deleteRange({ from: at, to: at + 1 })
          .insertContentAt(at, node)
          .run();
      } else {
        editor.chain().focus().insertContent(node).run();
      }
    },
    [editor]
  );

  /* ---- 工具行 ---- */
  const fillText = useCallback(
    (text: string) => {
      if (!editor || editor.isDestroyed) return;
      editor.commands.setContent(
        {
          type: 'doc',
          content: text
            .split('\n')
            .map((line) =>
              line.length > 0
                ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
                : { type: 'paragraph' }
            ),
        },
        { emitUpdate: true }
      );
      editor.commands.focus('end');
    },
    [editor]
  );
  const toggleMentionPicker = useCallback(
    (tab: string, trigger: HTMLElement | null) => {
      if (disabled) return;
      mentionAtRef.current = null;
      setMentionQuery('');
      pickerTriggerRef.current = trigger;
      setPickerTab(tab);
      setPickerOpen((v) => !v);
    },
    [disabled]
  );
  const toolbarApi = useMemo<AgentComposerToolbarApi>(
    () => ({
      disabled,
      fillText,
      insertReference: insertMention,
      toggleMentionPicker,
      appendText: (text: string) => {
        editor
          ?.chain()
          .focus('end')
          .insertContent({
            type: 'paragraph',
            content: [{ type: 'text', text }],
          })
          .run();
      },
    }),
    [disabled, fillText, toggleMentionPicker, editor, insertMention]
  );

  /* ---- 上传:附件状态与 addFiles 来自 useAgentAttachments(见文件上部) ---- */

  /* ---- 语音 ---- */
  const toggleMic = useCallback(() => {
    if (!speechSupported || !editor) return;
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const speechWindow = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor =
      speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = navigator.language || 'en-US';
    recognition.onresult = (event) => {
      const transcript = Array.from(
        event.results,
        (result) => result[0]?.transcript ?? ''
      )
        .join(' ')
        .trim();
      if (transcript) {
        editor.chain().focus().insertContent(`${transcript} `).run();
      }
    };
    recognition.onerror = () => {
      toast.error('Voice input failed — check the microphone permission.');
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }, [editor, listening, speechSupported]);

  useEffect(
    () => () => {
      recognitionRef.current?.stop();
    },
    []
  );

  /*
   * `setPendingInputDraft([{kind:'text',text:prompt}])` 就是替换)。
   * 此前是 `insertContent(label)` —— 把钮面那四个字**追加**在已有正文后面。
   */
  const applyChip = useCallback(
    (prompt: string) => {
      if (!editor || editor.isDestroyed) return;
      editor.commands.setContent(
        {
          type: 'doc',
          content: prompt
            .split('\n')
            .map((line) =>
              line.length > 0
                ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
                : { type: 'paragraph' }
            ),
        },
        { emitUpdate: false }
      );
      editor.commands.focus('end');
      persistDraftRef.current?.(prompt);
    },
    [editor]
  );

  useEffect(() => {
    const node = editorAreaRef.current;
    if (!node) return;
    const measure = () =>
      setOverflows(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    const inner = node.firstElementChild;
    if (inner) observer.observe(inner);
    return () => observer.disconnect();
  }, [expanded]);

  useEffect(() => {
    const node = chipsRef.current;
    if (!node) return;
    const sync = () => {
      const max = node.scrollWidth - node.clientWidth;
      const next = {
        start: node.scrollLeft > 4,
        end: node.scrollLeft < max - 4,
      };
      /* 对象每次都新建的话,滚动过程中每一帧都会重渲染整条输入区。 */
      setChipFade((prev) =>
        prev.start === next.start && prev.end === next.end ? prev : next
      );
    };
    sync();
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (node.scrollWidth <= node.clientWidth) return;
      event.preventDefault();
      node.scrollLeft += event.deltaY;
    };
    node.addEventListener('scroll', sync, { passive: true });
    node.addEventListener('wheel', onWheel, { passive: false });
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => {
      node.removeEventListener('scroll', sync);
      node.removeEventListener('wheel', onWheel);
      observer.disconnect();
    };
  }, [suggestionChips]);

  /* ---- 下拉外点关闭(plus / mode / model 三个轻量菜单共用) ---- */
  const menusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!plusOpen && !modeOpen && !modelOpen) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && menusRef.current?.contains(target)) return;
      setPlusOpen(false);
      setModeOpen(false);
      setModelOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [plusOpen, modeOpen, modelOpen]);

  const chipDisabled = disabled;

  return (
    <div ref={menusRef} className="flex flex-col gap-2">
      {/* 建议 chips:横滚(滚轮也能横滚)+ 两端 67px 渐隐 + 点击**替换**草稿。 */}
      {suggestionChips.length > 0 ? (
        <div className="relative w-full">
          <div
            ref={chipsRef}
            className="scrollbar-hide flex gap-1.5 overflow-x-auto"
          >
            {suggestionChips.map((chip) => (
              <button
                key={chip.label}
                type="button"
                disabled={chipDisabled}
                onClick={() => applyChip(chip.prompt)}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border border-[rgba(214,225,255,0.12)] bg-[#141517]/80 px-4 text-[13px] leading-5 whitespace-nowrap text-[#edeef0] backdrop-blur-[20px] transition-colors duration-150 ease-out hover:bg-white/[0.08] disabled:cursor-default disabled:opacity-50"
              >
                {chip.label}
              </button>
            ))}
          </div>
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 left-0 w-[67px] bg-gradient-to-r from-[#08090A] to-transparent transition-opacity duration-150 ${
              chipFade.start ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 right-0 w-[67px] bg-gradient-to-l from-[#08090A] to-transparent transition-opacity duration-150 ${
              chipFade.end ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>
      ) : null}

      <div className="relative">
        {pickerOpen && renderMentionPicker
          ? renderMentionPicker({
              triggerRef: pickerTriggerRef,
              query: mentionQuery,
              initialTab: pickerTab,
              pickerRef: pickerHandleRef,
              onPick: insertMention,
              onClose: () => {
                mentionAtRef.current = null;
                setMentionQuery('');
                setPickerOpen(false);
              },
            })
          : null}

        {/*
          这层盒子不能 overflow-clip:底行三颗浮层(上传菜单 / 运行模式菜单与
          确认视图 / 模型菜单)都是 absolute 锚在底行往上开的,盒子处于 min-h
          时它们的上半截会落在盒外 —— 确认视图 ~164px 高、盒内只剩 ~108px,
          裁掉后用户只看到残句加两颗钮(本仓「浮层被祖先裁掉且不报错」第四次)。
          盒内没有任何东西靠它裁:编辑区自己 overflow-y-auto,附件 chips 会换行。
        */}
        <div
          onDragEnter={(event) => {
            if (disabled || !hasFiles(event.dataTransfer)) return;
            event.preventDefault();
            dragDepthRef.current += 1;
            setDragging(true);
          }}
          onDragOver={(event) => {
            if (disabled || !hasFiles(event.dataTransfer)) return;
            /* 不 preventDefault 的话浏览器会当成导航,松手直接打开那张图。 */
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }}
          onDragLeave={() => {
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setDragging(false);
          }}
          onDrop={(event) => {
            if (disabled || !hasFiles(event.dataTransfer)) return;
            event.preventDefault();
            dragDepthRef.current = 0;
            setDragging(false);
            if (event.dataTransfer.files.length > 0) {
              void addFiles(event.dataTransfer.files);
            }
          }}
          className={`relative flex min-h-[160px] w-full flex-col ${surface === 'ori' ? 'gap-2' : 'gap-4'} rounded-[20px] border bg-gradient-to-b from-[rgba(214,225,255,0.03)] to-[rgba(214,225,255,0.06)] p-3 shadow-[inset_0_1px_0_0_rgba(211,237,248,0.11)] transition-[height,max-height,border-color,box-shadow] duration-200 ease-out ${
            expanded ? 'h-[500px]' : 'max-h-[280px]'
          } ${
            dragging
              ? 'border-[#fb23c2] ring-1 ring-[#fb23c2]/40'
              : surface === 'ori'
                ? 'border-[rgba(214,225,255,0.02)]'
                : 'border-[rgba(214,225,255,0.08)]'
          }`}
        >
          {/* 附件 chips */}
          <AgentAttachmentChips
            attachments={attachments}
            uploading={uploading}
            onRemove={(attachment) => removeAttachment(attachment.url)}
          />

          {overflows || expanded ? (
            <button
              type="button"
              aria-label={expanded ? 'Collapse input' : 'Expand input'}
              title={expanded ? 'Collapse input' : 'Expand input'}
              /* mousedown 不夺焦点,否则展开一下光标就丢了。 */
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setExpanded((v) => !v)}
              className="absolute top-1 right-1 z-10 flex size-10 cursor-pointer items-center justify-center rounded-[20px] text-[#c8cbd0] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          ) : null}

          {/* 编辑区 */}
          <div
            ref={editorAreaRef}
            className={`relative min-h-[84px] flex-1 cursor-text overflow-y-auto ${surface === 'ori' ? 'p-0' : 'p-1'} transition-[max-height] duration-200 ease-out ${
              expanded ? 'max-h-[424px]' : 'max-h-[204px]'
            } ${overflows || expanded ? 'pr-7' : ''}`}
            onClick={() => editor?.chain().focus().run()}
          >
            <EditorContent
              editor={editor}
              className="min-h-full [&_.tiptap]:!text-[length:var(--composer-font-size)]"
              style={
                {
                  '--composer-font-size': `${inputPreferences?.fontSize ?? 13}px`,
                } as React.CSSProperties
              }
            />
            {dragging && !hasText ? (
              <div className="pointer-events-none absolute top-1 left-1 max-w-[calc(100%-8px)] truncate text-[13px] leading-5 text-[#8a9095]">
                Release to upload files
              </div>
            ) : null}
          </div>

          {renderToolbar && !compactToolbar ? (
            <div className="relative flex h-8 shrink-0 items-center">
              {renderToolbar(toolbarApi)}
            </div>
          ) : null}

          {/* 底行 */}
          <div className="relative flex h-9 shrink-0 items-center justify-between">
            <div className="flex min-w-0 items-center gap-1.5">
              {/* [+] 上传菜单 */}
              <AgentAttachControl
                surface={surface === 'ori' ? 'ori' : 'chat'}
                disabled={disabled}
                open={plusOpen}
                onOpenChange={setPlusOpen}
                onUploadLocal={() => fileRef.current?.click()}
                onOpenAssets={() => setAssetsOpen(true)}
              />

              {compactToolbar && renderToolbar
                ? renderToolbar(toolbarApi)
                : null}
              {/* [@] 引用钮:没有 picker 的域整颗不渲染 */}
              {mentionsEnabled && !compactToolbar ? (
                <button
                  ref={mentionButtonRef}
                  type="button"
                  aria-label="Mention scene or shot"
                  disabled={disabled}
                  /* mousedown + preventDefault:用 onClick 的话 mousedown 阶段
                     onMouseDown)。 */
                  onMouseDown={(event) => {
                    event.preventDefault();
                    if (disabled) return;
                    mentionAtRef.current = null;
                    setMentionQuery('');
                    pickerTriggerRef.current = mentionButtonRef.current;
                    setPickerTab(undefined);
                    setPickerOpen((v) => !v);
                  }}
                  className={COMPOSER_TOOL_BUTTON_CLASS}
                >
                  <AtSign size={16} />
                </button>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {/* Ask / Auto(运行模式) */}
              {!compactToolbar ? (
                <AgentRunModeControl
                  modes={modeCopy}
                  autoEnabled={autoEnabled}
                  disabled={disabled}
                  open={modeOpen}
                  onOpenChange={(next) => {
                    setModelOpen(false);
                    setModeOpen(next);
                  }}
                  onSwitchMode={switchMode}
                />
              ) : null}

              {/* 模型选择器(Ori 传 showModelPicker=false 整颗不出) */}
              {showModelPicker ? (
                <div className="relative">
                  <button
                    type="button"
                    aria-label={`Model: ${activeModel.label}`}
                    aria-expanded={modelOpen}
                    disabled={disabled}
                    onClick={() => {
                      setModeOpen(false);
                      setModelOpen((v) => !v);
                    }}
                    className={`${COMPOSER_CHIP_TRIGGER_CLASS} ${
                      modelOpen
                        ? COMPOSER_CHIP_ACTIVE_CLASS
                        : `text-[#b0b4ba] ${COMPOSER_CHIP_HOVER_CLASS}`
                    }`}
                  >
                    <ModelBrandGlyph
                      slug={brandSlugOfModelId(activeModel.id)}
                      provider={activeModel.vendor}
                      className="size-4 shrink-0"
                    />
                    {activeModel.label}
                    <ChevronDown
                      size={16}
                      className={`shrink-0 transition-transform duration-150 ${
                        modelOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {modelOpen ? (

                    <div
                      ref={modelMenuRef}
                      className="absolute right-0 bottom-10 z-[60] w-[220px] overflow-visible rounded-2xl border border-[rgba(214,225,255,0.12)] bg-[#1B1D1F] p-2 shadow-[0_8px_64px_rgba(0,0,0,0.85)]"
                    >
                      {/* 模型多了要滚动;详情卡挂在菜单这一层而不是行里,
                          否则会被滚动容器的 overflow 裁掉。 */}
                      <div
                        className="flex max-h-[min(440px,60vh)] flex-col gap-0.5 overflow-y-auto"
                        role="radiogroup"
                        aria-label="Model"
                        onMouseLeave={() => setModelHover(null)}
                        onScroll={() => setModelHover(null)}
                      >
                        {AGENT_BRAIN_MODELS.map((model) => {
                          const detail = MODEL_DETAILS[model.id];
                          return (
                            <div key={model.id} className="relative">
                              <button
                                type="button"
                                role="radio"
                                aria-checked={model.id === activeModel.id}
                                onMouseEnter={(event) => {
                                  const menu =
                                    modelMenuRef.current?.getBoundingClientRect();
                                  const row =
                                    event.currentTarget.getBoundingClientRect();
                                  if (!menu) return;
                                  /* 卡片挂视口(portal + fixed):聊天列
                                     overflow-hidden、菜单滚动容器都裁不到它。
                                     右侧放得下就放右侧,否则放左侧;纵向夹在
                                     视口内,底部几行不再出屏。 */
                                  const gap = 4;
                                  const left =
                                    menu.right + gap + MODEL_CARD_WIDTH <=
                                    window.innerWidth - 8
                                      ? menu.right + gap
                                      : Math.max(
                                          8,
                                          menu.left - gap - MODEL_CARD_WIDTH
                                        );
                                  const top = Math.min(
                                    Math.max(8, row.top),
                                    window.innerHeight -
                                      MODEL_CARD_MAX_HEIGHT -
                                      8
                                  );
                                  setModelHover({ id: model.id, top, left });
                                }}
                                onClick={() => {
                                  setModelOpen(false);
                                  setModelHover(null);
                                  void agent
                                    .updateSession({ agentModel: model.id })
                                    .then((ok) => {
                                      if (!ok)
                                        toast.error('Could not switch model.');
                                    });
                                }}
                                className="flex w-full cursor-pointer items-center gap-2 rounded-[12px] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06]"
                              >
                                <ModelBrandGlyph
                                  slug={brandSlugOfModelId(model.id)}
                                  provider={model.vendor}
                                  className="size-5 shrink-0"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-[13px] leading-5 text-[#edeef0]">
                                    {model.label}
                                  </span>
                                  {detail ? (
                                    <span className="block truncate text-[11px] leading-4 text-[#8a9095]">
                                      {detail.subtitle}
                                    </span>
                                  ) : null}
                                </span>
                                {model.id === activeModel.id ? (
                                  <Check
                                    size={20}
                                    className="shrink-0 text-white"
                                  />
                                ) : null}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      {hoveredModel && hoveredDetail && modelHover
                        ? createPortal(
                            <div
                              style={{
                                top: modelHover.top,
                                left: modelHover.left,
                                width: MODEL_CARD_WIDTH,
                              }}
                              className="pointer-events-none fixed z-[200] flex shrink-0 flex-col gap-3 rounded-2xl border border-[rgba(214,225,255,0.12)] bg-[#1B1D1F] p-3 shadow-[0_8px_64px_rgba(0,0,0,0.85)] max-md:hidden"
                            >
                              <div className="flex flex-col gap-1">
                                <p className="text-[13px] leading-5 font-semibold text-white">
                                  {hoveredModel.vendor === 'anthropic'
                                    ? `Claude ${hoveredModel.label}`
                                    : hoveredModel.label}
                                </p>
                                <p className="text-[12px] leading-4 text-[#8a9095]">
                                  {hoveredDetail.description}
                                </p>
                              </div>
                              <div className="h-px bg-white/[0.08]" />
                              <div className="flex flex-col gap-2">
                                {MODEL_RATING_ROWS.map((row) => (
                                  <div
                                    key={row.key}
                                    className="flex items-center justify-between gap-2"
                                  >
                                    <span className="text-[11px] leading-4 text-[#8a9095]">
                                      {row.label}
                                    </span>
                                    <span className="flex shrink-0 items-center gap-0.5">
                                      {[1, 2, 3, 4, 5].map((step) => (
                                        <span
                                          key={step}
                                          className={`inline-block h-1.5 w-5 shrink-0 rounded-full ${
                                            step <= hoveredRatings![row.key]
                                              ? row.tone
                                              : 'bg-white/[0.1]'
                                          }`}
                                        />
                                      ))}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>,
                            document.body
                          )
                        : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* 语音 */}
              {!compactToolbar ? (
                <button
                  type="button"
                  aria-label={listening ? 'Stop voice input' : 'Voice input'}
                  disabled={disabled || !speechSupported}
                  title={
                    speechSupported
                      ? undefined
                      : 'Voice input is not supported in this browser'
                  }
                  onClick={toggleMic}
                  className={
                    listening
                      ? 'flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-[#fb23c2]/20 text-[#fb23c2] transition-colors disabled:cursor-default disabled:opacity-40'
                      : COMPOSER_TOOL_BUTTON_CLASS
                  }
                >
                  <Mic
                    size={16}
                    className={listening ? 'animate-pulse' : undefined}
                  />
                </button>
              ) : null}

              {/*
                发送 / 停止。回合跑起来之后这颗按钮是**唯一的刹车**:
                agent 会自动接力跑好几个回合(最多 8 棒),没有它用户就只能
                关掉控制台。

                2026-09-06 起停止是**真的当场停**(最坏 5s 延迟):stop 端点
                往会话便签写 stopRequestedAt,回合每 5s 查一次、命中就
                abort 正在跑的那一棒(LLM 流与作业轮询器共用同一个 signal)
                并落 stopped 终态,绝不挂自动接力。所以文案不再是此前那句
              */}
              <button
                type="button"
                aria-label={
                  turnRunning
                    ? agent.relayStopped
                      ? 'Stopping'
                      : 'Stop response'
                    : 'Send message'
                }
                title={
                  turnRunning
                    ? agent.relayStopped
                      ? 'Stopping'
                      : 'Stop response'
                    : undefined
                }
                disabled={
                  turnRunning
                    ? agent.relayStopped
                    : disabled || (!hasText && attachments.length === 0)
                }
                onClick={() => {
                  if (turnRunning) agent.stopRelay();
                  else void submitRef.current?.();
                }}
                className={
                  turnRunning
                    ? 
                      'flex size-9 cursor-pointer items-center justify-center rounded-full bg-[#edeef0] text-black transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-45'
                    : sendTone === 'light'
                      ? 'flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[linear-gradient(180deg,rgba(255,255,255,0.95)_0%,rgba(255,255,255,0.70)_100%),linear-gradient(315deg,rgba(214,225,255,0.06)_0%,rgba(214,225,255,0.12)_100%)] text-black shadow-[inset_0_1px_0_0_#FFF] transition-all hover:brightness-110 active:scale-95 disabled:pointer-events-none disabled:cursor-default disabled:opacity-45 disabled:shadow-none'
                      : 'flex size-9 cursor-pointer items-center justify-center rounded-full bg-[#fb23c2] text-white transition-opacity hover:opacity-90 disabled:cursor-default disabled:bg-white/[0.06] disabled:text-[#4a4e53]'
                }
              >
                {turnRunning ? (
                  agent.relayStopped ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 14 14"
                      fill="currentColor"
                      aria-hidden
                    >
                      <rect x="2" y="2" width="10" height="10" rx="1.5" />
                    </svg>
                  )
                ) : (
                  /*
                   * (钮 36×36、图标 24;首页 hero 那只 40×40 也是 24)。
                   */
                  <ArrowUp size={24} />
                )}
              </button>
            </div>
          </div>
        </div>

        {agent.error ? (
          <p className="mt-1.5 px-1 text-[12px] text-[#ff7a8a]">
            {agent.error}
          </p>
        ) : agent.loadFailed ? (
          <p className="mt-1.5 px-1 text-[12px] text-[#ff7a8a]">
            {copy.loadFailed}
          </p>
        ) : agent.session && !agent.configured ? (
          <p className="mt-1.5 px-1 text-[12px] text-[#8a9095]">
            {copy.pending}
          </p>
        ) : null}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*,video/*,audio/*"
        multiple
        className="hidden"
        onChange={(event) => {
          if (event.target.files) void addFiles(event.target.files);
          event.target.value = '';
        }}
      />

      {assetsOpen ? (
        <AgentMyAssetsDialog
          onClose={() => setAssetsOpen(false)}
          onPick={(attachment) => {
            pickAsset(attachment);
            setAssetsOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
