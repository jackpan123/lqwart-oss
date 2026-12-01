'use client';

/**
 * 形态(自上而下):
 *
 * ```
 * 输入卡 884×176、r30、p16、无描边(与聊天页 composer 同族渐变底)
 *   附件 chips(有才出)
 *   编辑区 15px,min-h 32 / px 8 / py 6;占位符 = 打字机轮播
 *   底行:[+](36 透明底)| Agent Ori ⌄(110×40 深底 pill)……
 *         右侧 Ask first ⌄ | 麦克风(36,底 rgba(221,234,248,.08))| 粉色发送圆 36
 * 距卡 26px:三颗 starter chip(40 高 pill,13px,带类别图标)+ `More`(64×40)
 * ```
 *
 * ## 什么是复用的、什么是自绘的
 *
 * 聊天页的 `AgentComposer` 绑死了 TipTap + 会话数据环 + 草稿键,首页这张卡没有
 * 会话(发送即跳走),所以卡本体自绘;但**底行三件**(运行模式钮与浮层 /
 * 附件 chips / [+] 上传菜单)与附件上传逻辑全部来自
 * agent-chat/composer-controls.tsx 的导出件 —— 与 AgentComposer 永远同一份,
 * 不复制。运行模式文案也复用各域自己的那份(Ori = ori/ori-mode-copy.tsx 的
 * ORI_MODE_COPY;Director = composer-controls.tsx 的 DIRECTOR_MODE_COPY,触发钮
 * 按落地页惯例显示菜单标题 `Review each step` / `Run to the end`)。
 *
 * **这里 import 的每一个模块都不碰 TipTap**(修复轮审查实锤:从 composer.tsx /
 * ori-composer.tsx / director-composer.tsx / director-hero.tsx 取件会把 338KB 的
 * ProseMirror 整块打进首页客户端包,而这张卡只是个 textarea)。新加 import 前
 * 先看目标模块的 import 链,别把它们请回来。
 *
 * ## 发送去哪
 *
 * - Agent Ori:把 `{ text, attachments, autoMode }` 存进 sessionStorage
 *   (ori/ori-home-kickoff.ts 的 `stashOriHomeKickoff`),再
 *   `router.push('/suite/chat?kickoff=1')`;聊天面板挂载时取走载荷、走它自己的
 *   懒创建 + 发送链路。autoMode 一起带:这里没有会话可 PATCH,由面板在建会话
 *   那一次 POST 里带上。
 * - Director:与 director/director-hero.tsx 的 handleSubmit 同一条流 ——
 *   POST /api/director/stories `{ brief, autoMode }` → push
 *   `/suite/director/{id}?mode=chat&projectId=…&kickoff=1`。附件不进这条流
 *   (建故事接口只收 brief)—— 所以选中 Director 时 [+] 禁用、附件 chips 不出,
 *   人看见什么就发什么(修复轮审查:之前 [+] 照常能传、chip 照常显示,发送时
 *   附件却静默消失)。附件状态留着不清,切回 Agent Ori 原样回来。
 * - 未登录:点发送 → `setIsShowSignModal(true)`(现有惯例)。
 *
 * ## chip / More
 *
 * 三颗 chip = `ORI_STARTER_GROUPS[0]`(与聊天页空态首屏同一组);`More` 是下拉
 * 菜单,列出其余各组全部 starter(按类别排,见 MORE_STARTERS)。点任一条 = 把
 * prompt(含 `@bag` 这类占位)与参考图作为附件填进卡里,**不发送**(与聊天页
 * 空态一致)。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  Loader2,
  Mic,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import {
  ORI_STARTER_GROUPS,
  type OriStarterAction,
} from '@/config/agent/ori-empty-state';
import { ORI_HOME_PLACEHOLDERS } from '@/config/agent/ori-home-placeholders';
import {
  AgentAttachControl,
  AgentAttachmentChips,
  AgentRunModeControl,
  DIRECTOR_MODE_COPY,
  useAgentAttachments,
  type AgentModeCopy,
} from '@/shared/blocks/agent-chat/composer-controls';
import { AgentMyAssetsDialog } from '@/shared/blocks/agent-chat/my-assets-dialog';
import { DIRECTOR_COMPOSER_COPY } from '@/shared/blocks/director/director-composer-copy';
import { OaDirector, OaDockChat } from '@/shared/blocks/icons/oa';
import { CATEGORY_ICON } from '@/shared/blocks/ori/ori-empty-state';
import { stashOriHomeKickoff } from '@/shared/blocks/ori/ori-home-kickoff';
import { ORI_MODE_COPY } from '@/shared/blocks/ori/ori-mode-copy';
import { useAppContext } from '@/shared/contexts/app';
import type { AgentChatAttachment } from '@/shared/contracts/agent-chat';
import { useTypewriter } from '@/shared/hooks/use-typewriter';
import { cn } from '@/shared/lib/utils';

export type HomeAgentKey = 'ori' | 'director';

/** The two entries of the agent picker. */
export const HOME_AGENTS: ReadonlyArray<{
  key: HomeAgentKey;
  label: string;
  description: string;
  icon: LucideIcon | typeof OaDockChat;
}> = [
  {
    key: 'ori',
    label: 'Chat',
    description: 'Make images, video and audio in a conversation',
    icon: OaDockChat,
  },
  {
    key: 'director',
    label: 'Director',
    description: 'Plan and produce a complete piece from a brief',
    icon: OaDirector,
  },
];

const HOME_AGENT_BY_KEY: Record<HomeAgentKey, (typeof HOME_AGENTS)[number]> = {
  ori: HOME_AGENTS[0],
  director: HOME_AGENTS[1],
};

/**
 * Director 在首页的运行模式文案:落地页惯例是触发钮直接显示菜单标题
 * (`Review each step ⌄` / `Run to the end ⌄`),不是控制台里的短标签;
 * 钮形与 Ori 同一颗药丸。其余(副标题、无确认视图)照 Director 那套。
 */
const DIRECTOR_HOME_MODES: AgentModeCopy = {
  ...DIRECTOR_MODE_COPY,
  askShortTitle: DIRECTOR_MODE_COPY.askTitle,
  autoShortTitle: DIRECTOR_MODE_COPY.autoTitle,
  triggerVariant: 'pill',
};

/**
 * Director 选中时的占位符(静态,不轮播):就是 Director composer 自己那句
 * (director/director-composer-copy.ts 的 `ready`),同一个导出、不另写一份。
 */
export const DIRECTOR_HOME_PLACEHOLDER = DIRECTOR_COMPOSER_COPY.ready;

/**
 * 选中 Director 时 [+] 被禁用的悬停提示。建故事接口只收 brief,附件无处可去
 * —— 与其让人传完在发送时静默丢掉,不如在源头说清楚。
 */
export const DIRECTOR_NO_ATTACHMENTS_HINT =
  'Director works from a written brief. Switch to Agent Ori to attach files.';

/** 首页 Agent Ori 的跳转目标(聊天面板认 `kickoff=1` 才取走载荷)。 */
export const ORI_KICKOFF_HREF = '/suite/chat?kickoff=1';

/**
 * `More` 菜单的排序是**按类别**:video → image → audio,类别内保持各组里的
 * 原有顺序。
 */
const MORE_CATEGORY_ORDER: ReadonlyArray<OriStarterAction['category']> = [
  'video',
  'image',
  'audio',
];

export const MORE_STARTERS: OriStarterAction[] = MORE_CATEGORY_ORDER.flatMap(
  (category) =>
    ORI_STARTER_GROUPS.slice(1).flatMap((group) =>
      group.actions.filter((action) => action.category === category)
    )
);

const EDITOR_MAX_HEIGHT = 132;

/** starter 的参考图 → 附件:附件名 = prompt 里 `@label` 的 label(与聊天页同一做法)。 */
const attachmentsOf = (action: OriStarterAction): AgentChatAttachment[] =>
  action.references.map((reference) => ({
    url: reference.url,
    type: 'image' as const,
    name: reference.label,
  }));

/** Web Speech API 的最小结构型(与 agent-chat/composer.tsx 同一取法)。 */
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

/**
 * 语音输入(与聊天页 composer 同一条 Web Speech 路:一段识别完就把文字插到
 * 光标后;不支持的浏览器禁用带提示,不装假功能)。
 */
function useSpeechInput(onTranscript: (transcript: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  /* 能力探测进 effect:SSR 恒 false,水合后再翻真(直接读 window 会 mismatch)。 */
  useEffect(() => {
    setSupported(
      'SpeechRecognition' in window || 'webkitSpeechRecognition' in window
    );
  }, []);

  const toggle = useCallback(() => {
    if (!supported) return;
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
      if (transcript) onTranscriptRef.current(transcript);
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
  }, [listening, supported]);

  useEffect(
    () => () => {
      recognitionRef.current?.stop();
    },
    []
  );

  return { supported, listening, toggle };
}

export function HomeComposer() {
  const router = useRouter();
  const { user, setIsShowSignModal } = useAppContext();

  const [agentKey, setAgentKey] = useState<HomeAgentKey>('ori');
  const [text, setText] = useState('');
  const [autoMode, setAutoMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [plusOpen, setPlusOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const {
    attachments,
    setAttachments,
    attachmentsRef,
    uploading,
    addFiles,
    pickAsset,
    removeAttachment,
  } = useAgentAttachments();

  const agent = HOME_AGENT_BY_KEY[agentKey];
  const modeCopy = agentKey === 'ori' ? ORI_MODE_COPY : DIRECTOR_HOME_MODES;
  /*
   * 附件只属于 Agent Ori 那条流(Director 的建故事接口只收 brief)。选中
   * Director 时 [+] 禁用、chips 不画、文件输入不收 —— 屏幕上没有任何东西声称
   * 附件会一起发。状态本身留着:切回 Ori 原样回来,不替人清掉刚传完的东西。
   */
  const attachmentsEnabled = agentKey === 'ori';

  /* 占位符:Ori 打字机轮播;Director 静态一句。 */
  const typed = useTypewriter(ORI_HOME_PLACEHOLDERS);
  const placeholder = agentKey === 'ori' ? typed : DIRECTOR_HOME_PLACEHOLDER;

  /* 编辑区随内容长高,到上限后框内滚(min-height 由类名兜底)。 */
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(el.scrollHeight, EDITOR_MAX_HEIGHT)}px`;
  }, [text]);

  const focusEnd = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  const speech = useSpeechInput((transcript) => {
    setText((prev) => (prev ? `${prev} ${transcript}` : transcript));
    focusEnd();
  });

  /** 点 chip / More 菜单项:填 prompt + 挂参考图,不发送。 */
  const applyStarter = useCallback(
    (action: OriStarterAction) => {
      setMoreOpen(false);
      setText(action.prompt);
      setAttachments(attachmentsOf(action).slice(0, 8));
      /* 先让 React 把新值写进 textarea,再把光标放到末尾。 */
      queueMicrotask(focusEnd);
    },
    [focusEnd, setAttachments]
  );

  /* 四个轻量菜单共用一套外点关闭。 */
  const menusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!plusOpen && !modeOpen && !agentOpen && !moreOpen) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && menusRef.current?.contains(target)) return;
      setPlusOpen(false);
      setModeOpen(false);
      setAgentOpen(false);
      setMoreOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [plusOpen, modeOpen, agentOpen, moreOpen]);

  const closeMenus = () => {
    setPlusOpen(false);
    setModeOpen(false);
    setAgentOpen(false);
    setMoreOpen(false);
  };

  const submit = useCallback(async () => {
    const trimmed = text.trim();
    if (submitting || !trimmed) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setSubmitting(true);
    setError(null);

    if (agentKey === 'ori') {
      /* storage 不可用(私密模式等)也照常跳:过去后只是空态,不该拦着人。 */
      stashOriHomeKickoff({
        text: trimmed,
        attachments: attachmentsRef.current,
        autoMode,
      });
      router.push(ORI_KICKOFF_HREF);
      return;
    }

    try {
      const res = await fetch('/api/director/stories', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        /* 模式随 brief 一起进服务端(director-hero.tsx 同一条流)。 */
        body: JSON.stringify({ brief: trimmed, autoMode }),
      });
      const payload = (await res.json()) as {
        success: boolean;
        data?: { project: { id: string }; story: { id: string } };
        error?: { code: string };
      };
      if (!payload.success || !payload.data) {
        if (payload.error?.code === 'unauthenticated') {
          setIsShowSignModal(true);
          setSubmitting(false);
          return;
        }
        throw new Error(payload.error?.code ?? 'unknown');
      }
      router.push(
        `/suite/director/${payload.data.story.id}?mode=chat&projectId=${payload.data.project.id}&kickoff=1`
      );
    } catch (err) {
      console.error('[home] director story create failed', err);
      setError('Something went wrong — please try again.');
      setSubmitting(false);
    }
  }, [
    agentKey,
    attachmentsRef,
    autoMode,
    router,
    setIsShowSignModal,
    submitting,
    text,
    user,
  ]);

  const canSend = !submitting && text.trim().length > 0;
  const starters = ORI_STARTER_GROUPS[0]?.actions ?? [];

  return (
    <div ref={menusRef} className="flex w-full flex-col items-center">
      {/*
        输入卡:884×176、r30、p16、无描边;底是聊天页 composer 同族渐变。
        不加 overflow-clip:底行的浮层往上开,盒内没有任何东西靠它裁。
      */}
      <div
        data-testid="home-composer"
        className="relative flex min-h-[176px] w-full max-w-[884px] flex-col gap-4 rounded-[30px] bg-gradient-to-b from-[rgba(214,225,255,0.03)] to-[rgba(214,225,255,0.06)] p-4"
      >
        <AgentAttachmentChips
          attachments={attachmentsEnabled ? attachments : []}
          uploading={attachmentsEnabled && uploading}
          onRemove={(attachment) => removeAttachment(attachment.url)}
        />

        {/* 编辑区(15px,min-h 32 / px 8 / py 6) */}
        <div
          className="flex flex-1 cursor-text flex-col"
          onClick={() => textareaRef.current?.focus()}
        >
          <textarea
            ref={textareaRef}
            value={text}
            rows={1}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing // IME 选字回车不是发送。
              ) {
                event.preventDefault();
                void submit();
              }
            }}
            placeholder={placeholder}
            aria-label={
              agentKey === 'ori'
                ? 'Message Agent Ori'
                : 'Describe the video you want to direct'
            }
            className="block max-h-[132px] min-h-[32px] w-full resize-none overflow-y-auto bg-transparent px-[8px] py-[6px] text-[15px] leading-5 text-[#edeef0] outline-none placeholder:text-[#6f7479]"
          />
        </div>

        {/* 底行 */}
        <div className="relative flex h-10 shrink-0 items-center justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <AgentAttachControl
              surface="home"
              disabled={submitting || !attachmentsEnabled}
              title={
                attachmentsEnabled ? undefined : DIRECTOR_NO_ATTACHMENTS_HINT
              }
              open={plusOpen}
              onOpenChange={(next) => {
                closeMenus();
                setPlusOpen(next);
              }}
              onUploadLocal={() => fileRef.current?.click()}
              onOpenAssets={() => setAssetsOpen(true)}
            />

            {/*
              gap 4、14/500/20、字距 -0.03px,**没有前置图标**(只有文字 + 16 的
              箭头);常态透明,悬停 / 打开才铺 -17° 玻璃底 + 1px 白高光。
            */}
            <div className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={agentOpen}
                aria-label={`Agent: ${agent.label}`}
                disabled={submitting}
                onClick={() => {
                  const next = !agentOpen;
                  closeMenus();
                  setAgentOpen(next);
                }}
                className={cn(
                  'flex h-[40px] cursor-pointer items-center gap-[4px] rounded-full pr-[12px] pl-[16px] text-[14px] leading-[20px] font-medium tracking-[-0.03px] text-[#edeef0] transition-colors disabled:cursor-default disabled:opacity-50',
                  agentOpen
                    ? 'bg-[linear-gradient(-17deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.45)_100%)] shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]'
                    : 'hover:bg-[linear-gradient(-17deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.25)_100%)] hover:shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]'
                )}
              >
                <span className="whitespace-nowrap">{agent.label}</span>
                <ChevronDown
                  size={16}
                  className={cn(
                    'shrink-0 transition-transform duration-150',
                    agentOpen && 'rotate-180'
                  )}
                />
              </button>
              {agentOpen ? (

                <div
                  role="menu"
                  aria-label="Choose an agent"
                  className="absolute top-[calc(100%+8px)] left-0 z-[60] w-[369px] max-w-[calc(100vw-32px)] rounded-[20px] border border-[rgba(214,225,255,0.12)] bg-[#1B1D1F] p-[9px] shadow-[0_8px_64px_rgba(0,0,0,0.85)]"
                >
                  {HOME_AGENTS.map((entry) => {
                    const Icon = entry.icon;
                    const selected = entry.key === agentKey;
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => {
                          setAgentKey(entry.key);
                          setAgentOpen(false);
                        }}
                        className="flex h-[52px] w-full cursor-pointer items-center gap-3 rounded-[12px] px-3 text-left transition-colors hover:bg-white/[0.06]"
                      >
                        <Icon size={16} className="shrink-0 text-[#edeef0]" />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="text-[14px] leading-5 font-medium text-white">
                            {entry.label}
                          </span>
                          <span className="truncate text-[12px] leading-4 text-[#b0b4ba]">
                            {entry.description}
                          </span>
                        </span>
                        {selected ? (
                          <Check
                            size={20}
                            className="size-5 shrink-0 text-white"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <AgentRunModeControl
              surface="home"
              modes={modeCopy}
              autoEnabled={autoMode}
              disabled={submitting}
              open={modeOpen}
              onOpenChange={(next) => {
                closeMenus();
                setModeOpen(next);
              }}
              onSwitchMode={setAutoMode}
            />

            {/* 语音(36,底 rgba(221,234,248,.08)) */}
            <button
              type="button"
              aria-label={speech.listening ? 'Stop voice input' : 'Voice input'}
              disabled={submitting || !speech.supported}
              title={
                speech.supported
                  ? undefined
                  : 'Voice input is not supported in this browser'
              }
              onClick={speech.toggle}
              className={cn(
                'flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)] transition-opacity disabled:cursor-default disabled:opacity-40 md:size-[40px]',
                speech.listening
                  ? 'bg-[#fb23c2]/20 text-[#fb23c2]'
                  : 'bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.25)_100%)] text-[#edeef0] hover:bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.45)_100%)] active:opacity-[0.82]'
              )}
            >
              <Mic
                size={20}
                className={speech.listening ? 'animate-pulse' : undefined}
              />
            </button>

            {/* 发送:首页是粉色**渐变**圆(#FFB8E9 → #FF00BC,45° 朝右下)加一道
                此前写成了单色 #fb23c2 的 36 圆。与聊天页 Ori 的白钮本就不同。 */}
            <button
              type="button"
              aria-label="Send message"
              disabled={!canSend}
              onClick={() => void submit()}
              className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-linear-to-br from-[#FFB8E9] to-[#FF00BC] text-white shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.45)] transition-opacity hover:opacity-[0.88] active:opacity-[0.82] disabled:cursor-default disabled:bg-white/[0.06] disabled:bg-none disabled:text-[#4a4e53] disabled:shadow-none md:size-[40px]"
            >
              {submitting ? (
                <Loader2 size={24} className="animate-spin" />
              ) : (
                <ArrowUp size={24} />
              )}
            </button>
          </div>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-3 text-[12px] text-[#ff7a8a]">
          {error}
        </p>
      ) : null}

      {/* chip 行:距卡 26px,40 高 pill,13px,带类别图标;末尾 `More` 下拉 */}
      <div
        aria-label="Creation suggestions"
        className="mt-[26px] flex w-full max-w-[884px] flex-wrap items-center justify-center gap-2"
      >
        {starters.map((action) => {
          const Icon = CATEGORY_ICON[action.category];
          return (
            <button
              key={action.id}
              type="button"
              data-starter={action.id}
              onClick={() => applyStarter(action)}
              title={action.prompt}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-[rgba(217,237,255,0.25)] bg-[rgba(216,244,246,0.04)] pr-4 pl-3.5 text-[13px] leading-5 font-medium whitespace-nowrap text-[#edeef0] transition-colors hover:bg-[rgba(216,244,246,0.1)]"
            >
              <Icon size={16} className="shrink-0" />
              {action.title}
            </button>
          );
        })}

        {MORE_STARTERS.length > 0 ? (
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => {
                const next = !moreOpen;
                closeMenus();
                setMoreOpen(next);
              }}
              className={cn(
                'inline-flex h-10 cursor-pointer items-center rounded-full px-4 text-[13px] leading-5 font-medium text-[#b0b4ba] transition-colors hover:bg-white/[0.06] hover:text-[#edeef0]',
                moreOpen && 'bg-white/[0.06] text-[#edeef0]'
              )}
            >
              More
            </button>
            {moreOpen ? (
              <div
                role="menu"
                aria-label="More suggestions"
                className="absolute top-[calc(100%+8px)] left-1/2 z-[60] w-[260px] -translate-x-1/2 rounded-[12px] border border-white/10 bg-[#1c1d1f] p-1 shadow-xl"
              >
                {MORE_STARTERS.map((action) => {
                  const Icon = CATEGORY_ICON[action.category];
                  return (
                    <button
                      key={action.id}
                      type="button"
                      role="menuitem"
                      data-starter={action.id}
                      title={action.prompt}
                      onClick={() => applyStarter(action)}
                      className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[8px] px-2 text-left text-[13px] leading-5 text-[#edeef0] transition-colors hover:bg-white/[0.06]"
                    >
                      <Icon size={16} className="shrink-0 text-[#c8cbd0]" />
                      <span className="truncate">{action.title}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*,video/*,audio/*"
        multiple
        className="hidden"
        onChange={(event) => {
          if (attachmentsEnabled && event.target.files) {
            void addFiles(event.target.files);
          }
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
