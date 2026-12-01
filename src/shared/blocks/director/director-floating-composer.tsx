'use client';

/**
 * Floating composer for the Director home. When the hero's input card scrolls
 * out of view, a compact 373×48 pill appears at the bottom centre (attach,
 * rotating placeholder, send); clicking it expands to the full 804px composer
 * and it collapses again when the hero comes back into view.
 *
 * It lives in the page shell rather than the hero because visibility is driven
 * by an IntersectionObserver on the hero's input card, rooted in the page's own
 * scroll container — both owned by the shell (director-home.tsx).
 *
 * Text, run mode and attachments come from the shared composer store
 * (director-composer-store.ts), so edits in either composer show up in the other.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from 'react';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import {
  DIRECTOR_BRIEF_MAX_LENGTH,
  DIRECTOR_CHATBOX_PLACEHOLDER,
  DIRECTOR_CHATBOX_PLACEHOLDER_PHRASES,
} from '@/config/agent/director-chat-samples';
import {
  AgentAttachControl,
  AgentAttachmentChips,
  AgentRunModeControl,
  useAgentAttachments,
} from '@/shared/blocks/agent-chat/composer-controls';
import { AgentMyAssetsDialog } from '@/shared/blocks/agent-chat/my-assets-dialog';
import { useAppContext } from '@/shared/contexts/app';
import { useIsMobile } from '@/shared/hooks/use-mobile';
import { useTypewriter } from '@/shared/hooks/use-typewriter';
import { cn } from '@/shared/lib/utils';

import { DIRECTOR_HERO_MODE_COPY } from './director-composer-copy';
import {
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
import { IconAddBold, IconArrowUpwardAlt, IconMicBold } from './icons';

const FROSTED_SURFACE =
  'border border-white/5 bg-[rgba(214,225,255,0.08)] shadow-none backdrop-blur-[20px] backdrop-saturate-150';

const FOLD_HIGHLIGHT =
  'pointer-events-none absolute inset-0 rounded-full shadow-[inset_1px_1px_1px_0px_rgba(255,255,255,0.5),inset_-1px_-1px_1px_0px_rgba(255,255,255,0.4)]';

/**
 * 展开态点到这些浮层里不算「点外面」。
 *
 * 连遮罩一起被 `[data-radix-portal]` 罩住，我们的没有那层包装，得自己挂个
 * 记号，否则点弹窗的遮罩会先把身后的 composer 收掉。
 */
const OVERLAY_SELECTOR =
  '[data-radix-popper-content-wrapper],[role="dialog"],[data-sonner-toast],[data-radix-portal],[data-agent-overlay]';

export function DirectorFloatingComposer({
  mainInView,
}: {
  mainInView: boolean;
}) {
  const router = useRouter();
  const isMobile = useIsMobile();
  const { user, openSignModal } = useAppContext();
  const store = useDirectorComposerStore();

  const expanded = useDirectorComposer((state) => state.floatingExpanded);
  const autoMode = useDirectorComposer((state) => state.autoMode);
  const [text, setText] = useDirectorComposerText();

  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  /*     一份 `references`）。上传/去重/上限仍然只有共用 hook 那一份实现。 */
  const attachmentsState = useDirectorComposerAttachments();
  const uploadingState = useDirectorComposerUploading();
  const { attachments, uploading, addFiles, pickAsset, removeAttachment } =
    useAgentAttachments({ state: attachmentsState, uploadingState });

  const trimmed = text.trim();
  const typed = useTypewriter(DIRECTOR_CHATBOX_PLACEHOLDER_PHRASES, {
    paused: trimmed.length > 0,
  });

  /* 展开 / 收起走这两只：菜单的开合与展开态同生共死，省掉一个只为「收起时
     把菜单也关掉」而存在的 effect（那种 effect 会引一轮级联渲染）。 */
  const openComposer = useCallback(
    (withAttachMenu = false) => {
      setAttachMenuOpen(withAttachMenu);
      setModeOpen(false);
      store.setState({ floatingExpanded: true });
    },
    [store]
  );
  const collapse = useCallback(() => {
    setAttachMenuOpen(false);
    setModeOpen(false);
    store.setState({ floatingExpanded: false });
  }, [store]);

  const speech = useSpeechInput({
    /* 长度钳在 `setText` 里（与 hero 同一条）。 */
    onTranscript: (transcript) =>
      setText(text ? `${text} ${transcript}` : transcript),
    onError: () => toast.error('Voice input failed.'),
  });

  /*
   * 这里以前有三只 effect：浮出那一刻读 hero 的草稿、把「Direct this」的
   * 种子铺进附件栏、按 `mainInView` 分时段写草稿。三只都随「两只 composer
   * 共用一份 store」一起没了 —— 文字与附件本来就是同一份，草稿收归页面壳
   * （`useDirectorComposerDraftSync`），种子由 `fillFromPostSeed` 直接写进
   * store 的 `attachments`。
   */

  useEffect(() => {
    if (mainInView) store.setState({ floatingExpanded: false });
  }, [mainInView, store]);

  /* ---------------- 展开后：点外面 / 滚一下就收 ---------------- */
  /*
   * 不再因为「我的素材」弹窗开着就把整套判据停掉（2026-09-05 的绕法）：
   * 那只共用弹窗现在自己挂了 `role="dialog"` + `data-agent-overlay`，落在
   * 下面这份白名单里 —— 在弹窗里点缩略图、点它的遮罩，身后的 composer 都
   * 不会先收。停掉整套判据的副作用是：弹窗开着时点页面别处也收不起来。
   */
  useEffect(() => {
    if (!expanded) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (containerRef.current?.contains(target)) return;
      /* Radix 浮层 / toast / 我的素材弹窗都在框外，点它们不算离开。 */
      if (target.closest(OVERLAY_SELECTOR)) return;
      collapse();
    };
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && containerRef.current?.contains(target)) {
        return;
      }
      collapse();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('wheel', onScroll, {
      capture: true,
      passive: true,
    });
    document.addEventListener('touchmove', onScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('wheel', onScroll, { capture: true });
      document.removeEventListener('touchmove', onScroll, { capture: true });
    };
  }, [expanded, collapse]);

  /* ---------------- 展开时把焦点交给输入框 + textarea 自增高 ---------------- */
  useEffect(() => {
    if (!expanded) return;
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [expanded]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, expanded]);

  /* ---------------- 提交 ---------------- */
  const hasContent = trimmed.length > 0;
  const submitDisabled = submitting || uploading || !hasContent;

  const handleSubmit = useCallback(async () => {
    if (submitting || uploading) return;
    if (!user) {
      openSignModal();
      return;
    }
    const brief = store.getState().text.trim();
    if (!brief) return;
    setSubmitting(true);
    const result = await startDirectorStory({
      brief,
      autoMode: store.getState().autoMode,
      attachments,
    });
    if (result.status === 'started') {
      store.reset();
      router.push(directorStoryHref(result));
      return;
    }
    setSubmitting(false);
    if (result.status === 'unauthenticated') {
      openSignModal();
      return;
    }
    toast.error('Failed to create story. Please try again.');
  }, [attachments, openSignModal, router, store, submitting, uploading, user]);

  /* ---------------- 拖入 ---------------- */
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

  /*     首帧 `mainInView` 是 true，所以服务端与水合首帧都吐不出这一块。 */
  if (mainInView) return null;

  return (
    <>
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center px-4 pb-[40px]',
          isMobile && 'pb-[24px]',
          'animate-in fade-in-0 slide-in-from-bottom-4 duration-300'
        )}
      >
        <div
          ref={containerRef}
          className={cn(
            'pointer-events-auto',
            expanded ? 'w-full max-w-[804px]' : 'w-[373px] max-w-full'
          )}
        >
          {expanded ? (
            <div className="relative">
              {/* 展开态底下那团黑色高斯垫：把身后的卡片压暗，玻璃面才透得出层次。 */}
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 top-[4px] rounded-[32px] bg-black/80 blur-[24px]"
              />
              <div
                data-name="Floating Chatbox / Expanded"
                onDragEnter={onDragEnter}
                onDragOver={(event) => {
                  if (event.dataTransfer?.types?.includes('Files')) {
                    event.preventDefault();
                  }
                }}
                onDragLeave={onDragLeave}
                onDrop={onDrop}
                className={cn(
                  'relative flex w-full flex-col rounded-[32px] p-[2px]',
                  FROSTED_SURFACE
                )}
              >
                <div
                  onMouseDown={(event) => {
                    /* 点卡片空白处把焦点交给输入框；点到控件不抢。 */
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
                    'relative isolate flex min-h-[120px] w-full flex-col justify-between gap-[10px] rounded-[30px] p-[16px]',
                    dragging &&
                      'bg-white/[0.06] ring-1 ring-[#ff82db] ring-inset'
                  )}
                >
                  <div
                    style={{ maxHeight: 'min(240px, calc(60vh - 92px))' }}
                    className="relative z-10 flex min-h-0 flex-1 cursor-text flex-col gap-[10px] overflow-y-auto"
                  >
                    {attachments.length > 0 || uploading ? (
                      <div
                        data-chatbox-references
                        className="flex shrink-0 flex-wrap items-start gap-[6px]"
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
                      value={text}
                      maxLength={DIRECTOR_BRIEF_MAX_LENGTH}
                      onChange={(event) => setText(event.target.value)}
                      onPaste={(event) => {
                        const files = event.clipboardData?.files;
                        if (files && files.length > 0) {
                          event.preventDefault();
                          void addFiles(files);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          collapse();
                          return;
                        }
                        /* IME 选字回车不是发送。 */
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
                        hasContent ? DIRECTOR_CHATBOX_PLACEHOLDER : typed
                      }
                      aria-label="Describe the video you want to direct"
                      className="font-display min-h-[32px] w-full min-w-0 resize-none overflow-hidden bg-transparent px-[8px] py-[6px] text-[15px] leading-[24px] font-medium tracking-[-0.3px] text-white caret-[#ff00c7] outline-none selection:bg-[#FF1AC2] selection:text-white placeholder:text-[#696e77]"
                    />
                  </div>

                  {/* 底行：左 [+]，右 [模式药丸] [麦克风] [发送]。 */}
                  <div className="relative z-10 flex h-[40px] w-full items-center justify-between">
                    <div className="flex flex-1 items-center gap-[8px]">
                      <AgentAttachControl
                        surface="home"
                        disabled={submitting}
                        open={attachMenuOpen}
                        onOpenChange={(open) => {
                          setModeOpen(false);
                          setAttachMenuOpen(open);
                        }}
                        onUploadLocal={() => fileRef.current?.click()}
                        onOpenAssets={() => setAssetsOpen(true)}
                      />
                    </div>

                    <div className="flex shrink-0 items-center gap-[6px]">
                      {/*
                        钮面就是菜单标题（`Review each step` / `Run to the end`）——
                        `DIRECTOR_HERO_MODE_COPY` 里 short 与 title 同值，
                      */}
                      <AgentRunModeControl
                        surface="home"
                        modes={DIRECTOR_HERO_MODE_COPY}
                        autoEnabled={autoMode}
                        disabled={submitting}
                        open={modeOpen}
                        onOpenChange={(open) => {
                          setAttachMenuOpen(false);
                          setModeOpen(open);
                        }}
                        onSwitchMode={(enabled) =>
                          store.setState({ autoMode: enabled })
                        }
                      />

                      {speech.supported ? (
                        <button
                          type="button"
                          aria-label="Voice input"
                          aria-pressed={speech.listening}
                          onClick={speech.toggle}
                          className={cn(
                            'flex size-[40px] shrink-0 cursor-pointer touch-none items-center justify-center rounded-full bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.25)_100%)] text-[#edeef0] shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)] transition-opacity outline-none select-none hover:bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.45)_100%)] active:opacity-[0.82]',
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
          ) : (
            <div
              data-name="Floating Chatbox / Fold"
              className="relative w-full rounded-full bg-white/[0.08] p-[2px] shadow-[0px_16px_60px_rgba(0,0,0,0.07)] backdrop-blur-[6px] backdrop-saturate-150"
            >
              <span aria-hidden className={FOLD_HIGHLIGHT} />
              <div className="relative flex w-full items-center gap-[8px] rounded-full bg-linear-to-b from-white/0 from-[25%] to-white/[0.08] p-[2px]">
                <div className="flex min-w-0 flex-1 items-center gap-[4px]">
                  <button
                    type="button"
                    aria-label="Add attachment"
                    onClick={() => {
                      openComposer(true);
                    }}
                    className="flex size-[40px] shrink-0 cursor-pointer items-center justify-center rounded-full text-[#edeef0] transition-[background,box-shadow] hover:bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.45)_100%)] hover:shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]"
                  >
                    <IconAddBold className="size-[20px]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openComposer()}
                    className={cn(
                      'font-display flex min-w-0 flex-1 cursor-pointer items-center overflow-hidden text-left text-[15px] leading-[32px] font-medium tracking-[-0.3px]',
                      hasContent ? 'text-white' : 'text-[#edeef0]'
                    )}
                  >
                    {hasContent ? (
                      <span className="truncate">{trimmed}</span>
                    ) : (
                      <span className="flex min-w-0 items-center whitespace-nowrap">
                        <span
                          data-notranslate="true"
                          className="truncate opacity-80"
                        >
                          {typed}
                        </span>
                        <span
                          aria-hidden
                          className="ml-[1px] inline-block h-[15px] w-[2px] shrink-0 animate-pulse bg-[#edeef0]"
                        />
                      </span>
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  aria-label="Open composer"
                  onClick={() => openComposer()}
                  className="flex size-[40px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-linear-to-br from-[#FFB8E9] to-[#FF00BC] text-white shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.45)] transition-opacity hover:opacity-[0.88] active:opacity-[0.82]"
                >
                  <IconArrowUpwardAlt className="size-[24px]" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 隐藏文件输入与「我的素材」弹窗放在浮层容器外：容器带 pointer-events-none。 */}
      <input
        ref={fileRef}
        data-testid="floating-chat-attach-input"
        type="file"
        accept={DIRECTOR_COMPOSER_ACCEPT}
        multiple
        className="hidden"
        onChange={(event) => {
          const files = event.target.files;
          if (files && files.length > 0) void addFiles(files);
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
    </>
  );
}
