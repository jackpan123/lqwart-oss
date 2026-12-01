'use client';

/**
 * 真相源：`dom/director-home-logged-in.html`（同视口同时刻的渲染 DOM，className
 * `STORY_PAGE_CHAT_SAMPLES`）。
 *
 * 这一轮修掉的三类问题（旧实现是「看起来像」）：
 *
 *    `backgroundSize:100% 100%` + `center bottom`；配合 `overflow-clip`、底部
 *    32/40 圆角与 `border-b border-white/35` 收边。原件已转存我们的 R2
 * 2. **底行三颗钮里有两颗是死的。** `+` 与麦克风都没有 onClick —— 点第 1 次和
 *    第 100 次落地状态一样。现在 `+` 真开菜单（本地上传 / 我的素材）、麦克风
 *    真接 Web Speech，卡上还接了拖入与粘贴。
 *    整篇制片稿 + 参考图（`applySample`）。池子也是 **7 条滑窗**不是 6 条两组
 *    ——「Create a branding film」在我们站上以前永远不可达。
 *
 * 浮层一律走 `createPortal`：内层有 `overflow-clip`，任何 absolute 后代都会被
 * Radix Portal。
 *
 * **2026-09-06**：文字 / 运行模式 / 参考图三样都搬进了共享 store
 * （`director-composer-store.ts`），底部浮动框是同一份的另一个视图 ——
 * `createStore`）。草稿、建故事、语音输入三段实现也一并收到那只模块里，
 * 这里不再各写一份。
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Check } from 'lucide-react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import {
  DIRECTOR_BRIEF_MAX_LENGTH,
  DIRECTOR_CHAT_SAMPLES,
  DIRECTOR_CHATBOX_PLACEHOLDER,
  DIRECTOR_CHATBOX_PLACEHOLDER_PHRASES,
  type DirectorChatSample,
} from '@/config/agent/director-chat-samples';
import {
  AgentAttachmentChips,
  useAgentAttachments,
} from '@/shared/blocks/agent-chat/composer-controls';
import { AgentMyAssetsDialog } from '@/shared/blocks/agent-chat/my-assets-dialog';
import { BrandMark } from '@/shared/blocks/common/brand-mark';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { useAppContext } from '@/shared/contexts/app';
import { useIsMobile } from '@/shared/hooks/use-mobile';
import { useTypewriter } from '@/shared/hooks/use-typewriter';
import { cn } from '@/shared/lib/utils';

import { DIRECTOR_HERO_MODE_COPY } from './director-composer-copy';
import {
  DIRECTOR_ATTACHMENT_LIMIT,
  DIRECTOR_COMPOSER_ACCEPT,
  directorStoryHref,
  startDirectorStory,
  useDirectorComposer,
  useDirectorComposerAttachments,
  useDirectorComposerStore,
  useDirectorComposerText,
  useDirectorComposerUploading,
  useSpeechInput,
} from './director-composer-store';
import {
  IconAddBold,
  IconArrowDiagonalExtra,
  IconArrowDownBold,
  IconArrowUpwardAlt,
  IconAutoRun,
  IconMessages2,
  IconMicBold,
  IconNotificationFill,
  IconRotateLeftBold,
  IconUploadArrowBold,
} from './icons';

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

const HERO_BG_KEY = 'suite/presets/director/v1/hero/hero-bg.webp';

/** 标题的 90° 白→白30% 渐变（bg-clip-text）——**不是**两段固定色 span。 */
const TITLE_GRADIENT: CSSProperties = {
  backgroundImage:
    'linear-gradient(90deg, rgba(255,255,255,1) 0%, rgba(255,255,255,0.3) 100%)',
};

/**
 * 输入卡那圈粉色径向描边（`CHATBOX_BORDER_STYLE`）。
 * 是一枚 absolute span 用 mask 挖成 1px 环，不是 border —— border 画不出
 * 「右侧亮、往左淡出」的径向渐变。
 */
const CHATBOX_BORDER_STYLE: CSSProperties = {
  padding: '1px',
  background:
    'radial-gradient(101.25% 41.48% at 100% 45.43%, rgba(255,36,197,0.98431) 0%, rgba(255,63,204,0.86127) 12.5%, rgba(255,91,212,0.73824) 25%, rgba(255,146,226,0.49216) 50%, rgba(255,255,255,0) 100%), linear-gradient(180deg, #8a8589 0%, #414141 100%)',
  WebkitMask:
    'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
  WebkitMaskComposite: 'xor',
  mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
  maskComposite: 'exclude',
};

/** 底行 `+` 与麦克风共用的玻璃底（-45° + 1px 白内高光）。 */
const GLASS_BUTTON =
  'flex size-[40px] shrink-0 cursor-pointer items-center justify-center rounded-full text-[#edeef0] outline-none transition-opacity bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.25)_100%)] shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)] hover:bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.45)_100%)] active:opacity-[0.82] disabled:cursor-not-allowed disabled:opacity-50';

/** 打开态（`data-[state=open]`）比悬停更亮一档。 */
const GLASS_BUTTON_OPEN =
  'bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.45)_100%)]';

/**
 * 旧实现是平涂 `bg-[#e8e9eb]/90` + 深色幽灵洗牌钮 —— 并排时明暗整个反了。
 */
const CHIP_SURFACE =
  'cursor-pointer text-[#000000d9] transition-opacity bg-linear-to-b from-white/25 to-white/85 shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.45)] hover:bg-none hover:bg-white/85 hover:shadow-[inset_0px_1px_0px_0px_white] active:bg-none active:bg-white/85 active:opacity-[0.82] active:shadow-[inset_0px_1px_0px_0px_white]';

/** 浮层外壳（模式菜单与 `+` 菜单同一族）。 */
const OVERLAY_SURFACE =
  'border border-[rgba(214,225,255,0.12)] bg-[#1B1D1F] shadow-[0_8px_64px_rgba(0,0,0,0.85)]';

type ModeKey = 'ask' | 'auto';

const MODE_ROWS = [
  {
    key: 'ask' as ModeKey,
    icon: IconMessages2,
    title: DIRECTOR_HERO_MODE_COPY.askTitle,
    subtitle: DIRECTOR_HERO_MODE_COPY.askSubtitle,
  },
  {
    key: 'auto' as ModeKey,
    icon: IconAutoRun,
    title: DIRECTOR_HERO_MODE_COPY.autoTitle,
    subtitle: DIRECTOR_HERO_MODE_COPY.autoSubtitle,
  },
];

/* ------------------------------------------------------------------ */
/* 浮层原语                                                            */
/* ------------------------------------------------------------------ */

/**
 * 锚在触发钮上的浮层，portal 到 body。
 *
 * Portal，这里是同一条路的手写版（仓内暂无 popover 原语，且这颗只服务
 * 落地页 hero 的两只菜单）。
 *
 * 滚动监听走捕获阶段：页面真正的滚动容器在 app-shell 里，不是 window。
 */
function AnchoredMenu({
  anchorRef,
  open,
  onClose,
  side = 'bottom',
  align = 'end',
  sideOffset = 8,
  className,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  sideOffset?: number;
  className?: string;
  children: ReactNode;
}) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    /* 关闭时不清 rect：反正 `!open` 就不渲染，而下次打开会先 measure 一次。
       在 effect 里直接 setState 会让 React 多跑一轮渲染（lint 也拦）。 */
    if (!open) return;
    const measure = () => {
      const el = anchorRef.current;
      if (el) setRect(el.getBoundingClientRect());
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, anchorRef]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (contentRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, anchorRef]);

  if (!open || !rect || typeof document === 'undefined') return null;

  const style: CSSProperties =
    side === 'bottom'
      ? { top: rect.bottom + sideOffset }
      : { bottom: window.innerHeight - rect.top + sideOffset };
  if (align === 'end') style.right = window.innerWidth - rect.right;
  else style.left = rect.left;

  return createPortal(
    <div ref={contentRef} style={style} className={cn('fixed', className)}>
      {children}
    </div>,
    document.body
  );
}

/*
 * Web Speech（麦克风）与草稿的实现都搬去了 `director-composer-store.ts`
 */

/* ------------------------------------------------------------------ */

export interface DirectorHeroHandle {
  /** 供 Create New / Quick Start 卡把用户带回输入框。 */
  focusComposer: (seed?: string) => void;
}

export interface DirectorHeroProps {
  /**
   * 视口后底部浮出折叠迷你 composer（`tl`，`mainInView` 由它算）。
   * 那只浮动框住在页面壳里（director-home.tsx），所以 ref 从外面传进来。
   */
  chatboxAnchorRef?: RefObject<HTMLDivElement | null>;
}

export const DirectorHero = forwardRef<DirectorHeroHandle, DirectorHeroProps>(
  function DirectorHero({ chatboxAnchorRef }, ref) {
    const router = useRouter();
    const { user, setIsShowSignModal } = useAppContext();
    const isMobile = useIsMobile();

    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const localAnchorRef = useRef<HTMLDivElement>(null);
    const anchorRef = chatboxAnchorRef ?? localAnchorRef;
    const fileRef = useRef<HTMLInputElement>(null);
    const plusRef = useRef<HTMLButtonElement>(null);
    const modeRef = useRef<HTMLButtonElement>(null);

    /*
     * 文字 / 运行模式 / 参考图三样都在共享 store 里，底部浮动框是同一份的
     *
     * enabled 由页面 state 给）。更早的实现写过 localStorage —— 上次点过一次
     * 「Run to the end」，之后每次打开都默认全自动跑，会一路扣分。
     */
    const store = useDirectorComposerStore();
    const [value, setValue] = useDirectorComposerText();
    const mode: ModeKey = useDirectorComposer((state) =>
      state.autoMode ? 'auto' : 'ask'
    );
    const setMode = useCallback(
      (next: ModeKey) => store.setState({ autoMode: next === 'auto' }),
      [store]
    );

    const [modeOpen, setModeOpen] = useState(false);
    const [modeView, setModeView] = useState<'menu' | 'confirm'>('menu');
    const [plusOpen, setPlusOpen] = useState(false);
    const [assetsOpen, setAssetsOpen] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    const [offset, setOffset] = useState(0);
    const windowSize = isMobile ? 2 : 3;
    const shownSamples = useMemo(
      () =>
        Array.from(
          { length: windowSize },
          (_, i) =>
            DIRECTOR_CHAT_SAMPLES[(offset + i) % DIRECTOR_CHAT_SAMPLES.length]
        ).filter(Boolean),
      [offset, windowSize]
    );
    const canShuffle = DIRECTOR_CHAT_SAMPLES.length > windowSize;

    /* 附件同样绑在 store 上；上传/去重/上限仍然只有共用 hook 那一份实现。 */
    const attachmentsState = useDirectorComposerAttachments();
    const uploadingState = useDirectorComposerUploading();
    const {
      attachments,
      setAttachments,
      uploading,
      addFiles,
      pickAsset,
      removeAttachment,
    } = useAgentAttachments({ state: attachmentsState, uploadingState });

    /* ---------------- 麦克风（Web Speech，与浮动框同一只 hook） ---------------- */
    const speech = useSpeechInput({
      onTranscript: (transcript) =>
        setValue(value ? `${value} ${transcript}` : transcript),
      onError: () => toast.error('Voice input failed.'),
    });

    const typed = useTypewriter(DIRECTOR_CHATBOX_PLACEHOLDER_PHRASES, {
      paused: value.trim().length > 0 || speech.listening,
    });

    useEffect(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }, [value]);

    /* ---------------- 对外句柄 ---------------- */
    useImperativeHandle(ref, () => ({
      focusComposer: (seed) => {
        if (seed) setValue(seed);
        textareaRef.current?.focus();
        anchorRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      },
    }));

    const applySample = useCallback(
      (sample: DirectorChatSample) => {
        /* 程序化赋值绕得过 textarea 的 maxLength，钳一道在 store 的
           `setText` 里（两只 composer 共用同一条）。 */
        setValue(sample.prompt);
        setAttachments(
          sample.references
            .slice(0, DIRECTOR_ATTACHMENT_LIMIT)
            .map((reference) => ({
              url: reference.url,
              type: 'image' as const,
              name: reference.label,
            }))
        );
        /*
         * `requestAnimationFrame(...scrollTop=0)`）。几千字的稿子灌进来，
         * 用户该看见的是开头那屏 PRODUCTION PARAMETERS，不是文末。
         */
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus({ preventScroll: true });
            el.setSelectionRange(0, 0);
            el.scrollTop = 0;
          }
          if (scrollRef.current) scrollRef.current.scrollTop = 0;
        });
      },
      [setAttachments, setValue]
    );

    /* ---------------- 提交 ---------------- */
    const hasContent = value.trim().length > 0;
    const submitDisabled = submitting || uploading || !hasContent;

    /*
     * 建故事走共用通道（`startDirectorStory`）：建 story → 参考图经
     * ——两只 composer 发出去的必须是同一个请求，此前是各写一份。
     */
    const handleSubmit = async () => {
      if (submitting || uploading) return;
      if (!user) {
        setIsShowSignModal(true);
        return;
      }
      const brief = value.trim();
      if (!brief) return;
      setSubmitting(true);
      const result = await startDirectorStory({
        brief,
        /* 模式随 brief 一起进服务端 —— 只留在本地的话这个选择谁也读不到，
           会话恒以默认的 Review each step 起手（保真审查实锤）。 */
        autoMode: mode === 'auto',
        attachments,
      });
      if (result.status === 'started') {
        store.reset();
        router.push(directorStoryHref(result));
        return;
      }
      setSubmitting(false);
      if (result.status === 'unauthenticated') {
        setIsShowSignModal(true);
        return;
      }

      toast.error('Failed to create story. Please try again.');
    };

    /* ---------------- 拖入 / 粘贴 ---------------- */
    const dragDepth = useRef(0);
    const onDragEnter = (event: ReactDragEvent) => {
      if (!event.dataTransfer?.types?.includes('Files')) return;
      event.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    };
    const onDragLeave = () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    };
    const onDrop = (event: ReactDragEvent) => {
      if (!event.dataTransfer?.files?.length) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      void addFiles(event.dataTransfer.files);
    };

    const heroBackground = assetUrl(HERO_BG_KEY);
    const heroStyle: CSSProperties = heroBackground
      ? {
          backgroundImage: `url("${heroBackground}")`,
          backgroundSize: '100% 100%',
          backgroundPosition: 'center bottom',
          backgroundRepeat: 'no-repeat',
        }
      : {};

    const currentMode = MODE_ROWS[mode === 'auto' ? 1 : 0];

    return (
      <>
        <section
          data-testid="story-page-hero"
          className="w-full px-[16px] sm:px-[24px] lg:px-[32px]"
        >
          <div
            style={heroStyle}
            className="flex w-full flex-col items-center gap-[12px] overflow-clip rounded-br-[32px] rounded-bl-[32px] border-b border-white/35 px-[20px] pt-[24px] pb-[24px] md:gap-[32px] md:rounded-br-[40px] md:rounded-bl-[40px] md:px-[16px] md:pb-[36px]"
          >
            <div className="flex w-full flex-col items-center gap-[4px]">
              {/* 整行一条渐变裁字，不是「前白后灰」两段 span。 */}
              <h1
                style={TITLE_GRADIENT}
                className="font-display bg-clip-text text-center text-[36px] leading-[40px] font-semibold tracking-[-0.72px] text-transparent capitalize"
              >
                Vibe Direct Your <br className="md:hidden" />
                Next Video
              </h1>
              <p className="text-[14px] leading-[20px] font-normal tracking-[-0.03px] text-[#b0b4ba] md:font-medium">
                Create videos by chatting with AI.
              </p>
            </div>

            <div className="flex w-full flex-col items-center gap-[12px] md:gap-[20px]">
              <div ref={anchorRef} className="w-full max-w-[800px]">
                <div
                  data-name="Chatbox"
                  onDragEnter={onDragEnter}
                  onDragOver={(event) => {
                    if (event.dataTransfer?.types?.includes('Files')) {
                      event.preventDefault();
                    }
                  }}
                  onDragLeave={onDragLeave}
                  onDrop={onDrop}
                  className="relative z-50 flex w-full flex-col rounded-[32px] border border-white/5 bg-[#090a0a] p-[2px] shadow-[0px_4px_48px_rgba(0,0,0,0.45)]"
                >
                  <div
                    onMouseDown={(event) => {

                      const target = event.target;
                      if (!(target instanceof HTMLElement)) return;
                      if (
                        target.closest(
                          'button,a,input,textarea,select,[role="button"],[data-chatbox-references]'
                        )
                      ) {
                        return;
                      }
                      event.preventDefault();
                      textareaRef.current?.focus();
                    }}
                    className={cn(
                      'group/chatbox relative isolate flex min-h-[160px] w-full flex-col justify-between gap-[10px] rounded-[30px] p-[16px]',
                      dragging &&
                        'bg-white/[0.06] ring-1 ring-[#ff82db] ring-inset'
                    )}
                  >
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-0 z-0 rounded-[inherit]"
                      style={CHATBOX_BORDER_STYLE}
                    />

                    <div
                      ref={scrollRef}
                      style={{ maxHeight: 'min(312px, calc(80vh - 92px))' }}
                      className="relative z-10 flex min-h-0 flex-1 cursor-text flex-col gap-[10px] overflow-y-auto"
                    >
                      {attachments.length > 0 || uploading ? (
                        <div
                          data-chatbox-references
                          className="sticky top-0 z-10 flex shrink-0 flex-wrap items-start gap-[6px] bg-[#090a0a]"
                        >
                          <AgentAttachmentChips
                            attachments={attachments}
                            uploading={uploading}
                            onRemove={(attachment) =>
                              removeAttachment(attachment.url)
                            }
                          />
                        </div>
                      ) : null}

                      <textarea
                        ref={textareaRef}
                        rows={1}
                        value={value}
                        maxLength={DIRECTOR_BRIEF_MAX_LENGTH}
                        onChange={(event) => setValue(event.target.value)}
                        onPaste={(event) => {
                          const files = event.clipboardData?.files;
                          if (files && files.length > 0) {
                            event.preventDefault();
                            void addFiles(files);
                          }
                        }}
                        onKeyDown={(event) => {

                          if (
                            event.key === 'Enter' &&
                            !event.shiftKey &&
                            !event.nativeEvent.isComposing
                          ) {
                            event.preventDefault();
                            void handleSubmit();
                          }
                        }}
                        placeholder={
                          value.trim().length > 0 || speech.listening
                            ? DIRECTOR_CHATBOX_PLACEHOLDER
                            : typed
                        }
                        aria-label="Describe the video you want to direct"
                        className="font-display min-h-[32px] w-full min-w-0 resize-none overflow-hidden bg-transparent px-[8px] py-[6px] text-[15px] leading-[24px] font-medium tracking-[-0.3px] text-white caret-[#ff00c7] outline-none selection:bg-[#FF1AC2] selection:text-white placeholder:text-[#696e77]"
                      />
                    </div>

                    {/* 底行：40 高，左 [+]，右 [模式药丸] [麦克风] [发送]。 */}
                    <div className="relative z-10 flex h-[40px] w-full items-center justify-between">
                      <div className="flex flex-1 items-center gap-[8px]">
                        <button
                          ref={plusRef}
                          type="button"
                          aria-label="Attach file"
                          aria-haspopup="menu"
                          aria-expanded={plusOpen}
                          disabled={submitting}
                          onClick={() => {
                            setModeOpen(false);
                            setPlusOpen((open) => !open);
                          }}
                          className={cn(
                            GLASS_BUTTON,
                            plusOpen && GLASS_BUTTON_OPEN
                          )}
                        >
                          <IconAddBold className="size-[20px]" />
                        </button>
                      </div>

                      <div className="flex shrink-0 items-center gap-[6px]">
                        <button
                          ref={modeRef}
                          type="button"
                          aria-label={`Run mode: ${currentMode.title}`}
                          aria-haspopup="dialog"
                          aria-expanded={modeOpen}
                          title={currentMode.title}
                          onClick={() => {
                            setPlusOpen(false);
                            setModeView('menu');
                            setModeOpen((open) => !open);
                          }}
                          className={cn(
                            'group/askmode flex h-[40px] cursor-pointer items-center gap-[4px] rounded-[100px] pr-[12px] pl-[16px] text-[14px] leading-[20px] font-medium tracking-[-0.03px] text-[#edeef0] outline-none',
                            modeOpen
                              ? 'bg-[linear-gradient(-17deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.45)_100%)] shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]'
                              : 'hover:bg-[linear-gradient(-17deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.25)_100%)] hover:shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]'
                          )}
                        >
                          <span>{currentMode.title}</span>
                          <IconArrowDownBold
                            className={cn(
                              'size-[16px] shrink-0 transition-transform duration-150',
                              modeOpen && 'rotate-180'
                            )}
                          />
                        </button>

                        <div className="flex items-center gap-[8px]">
                          {speech.supported ? (
                            <button
                              type="button"
                              aria-label="Voice input"
                              aria-pressed={speech.listening}
                              onClick={speech.toggle}
                              className={cn(
                                GLASS_BUTTON,
                                'touch-none select-none',
                                speech.listening && 'text-[#ff82db]'
                              )}
                            >
                              <IconMicBold className="size-[20px]" />
                            </button>
                          ) : null}

                          <button
                            type="button"
                            aria-busy={submitting || uploading}
                            aria-label={
                              submitting
                                ? 'Starting'
                                : uploading
                                  ? 'Uploading'
                                  : 'Start directing'
                            }
                            onClick={() => void handleSubmit()}
                            disabled={submitDisabled}
                            className={cn(
                              'flex size-[40px] shrink-0 items-center justify-center rounded-full transition-opacity',
                              submitDisabled
                                ? 'cursor-not-allowed bg-[#ddeaf814] text-[#b0b4ba]'
                                : 'cursor-pointer bg-linear-to-br from-[#FFB8E9] to-[#FF00BC] text-white shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.45)] hover:opacity-[0.88] active:opacity-[0.82]'
                            )}
                          >
                            <IconArrowUpwardAlt className="size-[24px]" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* chips 行：窄屏不换行等分挤压，md 起才自然宽 + 可换行。 */}
              <div className="flex w-full max-w-[800px] flex-nowrap items-center justify-center gap-[8px] px-[8px] md:flex-wrap md:px-0">
                {shownSamples.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => applySample(sample)}
                    className={cn(
                      'flex min-w-0 flex-1 items-center justify-center gap-[4px] rounded-full py-[8px] pr-[14px] pl-[16px] text-[13px] leading-[20px] font-semibold md:flex-none md:shrink-0',
                      CHIP_SURFACE
                    )}
                  >
                    <span className="truncate">{sample.chipLabel}</span>
                    <IconArrowDiagonalExtra className="size-[16px] shrink-0" />
                  </button>
                ))}
                {canShuffle ? (
                  <button
                    type="button"
                    aria-label="Shuffle prompt suggestions"
                    onClick={() =>
                      setOffset(
                        (start) =>
                          (start + windowSize) % DIRECTOR_CHAT_SAMPLES.length
                      )
                    }
                    className={cn(
                      'flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full',
                      CHIP_SURFACE
                    )}
                  >
                    <IconRotateLeftBold className="size-[16px]" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        {/*
          以下三件都在 hero 的 overflow-clip 之外：隐藏文件输入、我的素材弹窗
          与两只浮层。放进去会被静默裁掉（浮层）或被背景图盖住（输入框）。
        */}
        <input
          ref={fileRef}
          data-testid="story-chat-attach-input"
          type="file"
          accept={DIRECTOR_COMPOSER_ACCEPT}
          multiple
          className="hidden"
          onChange={(event) => {
            if (event.target.files) void addFiles(event.target.files);
            event.target.value = '';
          }}
        />

        <AnchoredMenu
          anchorRef={plusRef}
          open={plusOpen}
          onClose={() => setPlusOpen(false)}
          side="top"
          align="start"
          className={cn('z-50 w-[237px] rounded-2xl p-2', OVERLAY_SURFACE)}
        >
          <button
            type="button"
            onClick={() => {
              setPlusOpen(false);
              fileRef.current?.click();
            }}
            className="flex w-full cursor-pointer flex-col items-start justify-center rounded-[8px] p-2 text-left transition-colors duration-100 outline-none hover:bg-white/[0.06]"
          >
            <span className="flex items-center gap-2.5">
              <IconUploadArrowBold className="size-4 shrink-0 text-[#edeef0]" />
              <span className="text-[13px] leading-5 font-medium text-[#edeef0]">
                Upload from local
              </span>
            </span>
            {/*
              `localSubtitle`，没有一个调用点覆写它）。我们**暂时不写
              Docs** —— 副标题得是实话：`accept` 里没有文档扩展名，
              `uploadAttachment` 只认 image/video/audio 三类，附件契约
              `AgentChatAttachment.type` 也只有这三个值。放开 accept 而不
              修链路 = 用户选到的每一个文档都必然报错。
              （`readDocumentUploadText` + `resourceType:"text"`，
              docx 解 XML / pdf 抽文字 / 其余 `file.text()`，抽出的文本
              上限 512KB），那要先动契约层 —— 见本簇返回值 needsFromOthers。
            */}
            <span className="pl-[26px] text-[12px] leading-4 tracking-[0.05px] text-[#b0b4ba]">
              Images / Audio / Videos
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setPlusOpen(false);
              setAssetsOpen(true);
            }}
            className="flex w-full cursor-pointer flex-col items-start justify-center rounded-[8px] p-2 text-left transition-colors duration-100 outline-none hover:bg-white/[0.06]"
          >
            <span className="flex items-center gap-2.5">
              <BrandMark size={16} className="shrink-0 text-[#edeef0]" />
              <span className="text-[13px] leading-5 font-medium text-[#edeef0]">
                Upload from my assets
              </span>
            </span>
            <span className="pl-[26px] text-[12px] leading-4 tracking-[0.05px] text-[#b0b4ba]">
              Characters / Media
            </span>
          </button>
        </AnchoredMenu>

        <AnchoredMenu
          anchorRef={modeRef}
          open={modeOpen}
          onClose={() => setModeOpen(false)}
          side="bottom"
          align="end"
          className={cn(
            'z-[60] w-[320px] rounded-[20px] p-[8px]',
            OVERLAY_SURFACE
          )}
        >
          {modeView === 'menu' ? (
            <div className="flex flex-col gap-[2px]">
              {MODE_ROWS.map((row) => {
                const Icon = row.icon;
                const selected = row.key === mode;
                return (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => {

                      if (row.key === 'ask') {
                        setMode('ask');
                        setModeOpen(false);
                        return;
                      }
                      if (mode === 'auto') {
                        setModeOpen(false);
                        return;
                      }
                      setModeView('confirm');
                    }}
                    /* r12 写死：本仓 rounded-lg 是 12px 不假，但下面菜单项*/
                    className="flex w-full cursor-pointer items-center justify-between gap-[8px] rounded-[12px] p-[8px] text-left transition-colors outline-none hover:bg-white/[0.06]"
                  >
                    <span className="flex min-w-0 flex-col items-start">
                      <span className="flex items-center gap-[10px]">
                        <Icon className="size-[18px] shrink-0 text-[#edeef0]" />
                        <span className="text-[13px] leading-[20px] font-medium text-[#edeef0]">
                          {row.title}
                        </span>
                      </span>
                      <span className="pl-[28px] text-[12px] leading-[16px] tracking-[0.05px] text-[#b0b4ba]">
                        {row.subtitle}
                      </span>
                    </span>
                    {selected ? (
                      <Check className="size-[20px] shrink-0 text-[#edeef0]" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col gap-[12px] p-[8px]">
              <div className="flex items-start gap-[10px]">
                <IconNotificationFill className="size-[22px] shrink-0 text-[#ff82db]" />
                <div className="flex flex-col gap-[2px]">
                  <p className="text-[15px] leading-[24px] font-semibold tracking-[-0.08px] text-white">
                    Switch to {DIRECTOR_HERO_MODE_COPY.autoTitle}?
                  </p>
                  <p className="text-[13px] leading-[20px] font-medium text-[#b0b4ba]">
                    {DIRECTOR_HERO_MODE_COPY.autoConfirmDescription}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-[6px]">
                <button
                  type="button"
                  onClick={() => setModeView('menu')}
                  className="flex h-8 cursor-pointer items-center rounded-[10px] bg-white/[0.08] px-3 text-[13px] font-medium text-white transition-colors hover:bg-white/[0.12]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('auto');
                    setModeOpen(false);
                    setModeView('menu');
                  }}
                  className="flex h-8 cursor-pointer items-center rounded-[10px] bg-[#fb23c2] px-3 text-[13px] font-medium text-white transition-[filter] hover:brightness-110"
                >
                  Switch
                </button>
              </div>
            </div>
          )}
        </AnchoredMenu>

        {assetsOpen ? (
          <AgentMyAssetsDialog
            onClose={() => setAssetsOpen(false)}
            onPick={(attachment) => {
              pickAsset(attachment);
              setAssetsOpen(false);
            }}
          />
        ) : null}
      </>
    );
  }
);
