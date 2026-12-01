'use client';

/**
 * Shared state for the Director home composers: the hero input, the floating
 * composer and the "Direct this" buttons on inspiration cards all read and
 * write the same text, run mode and attachments.
 *
 * Implemented with useSyncExternalStore: the page shell (director-home.tsx)
 * creates one store lazily with useState(createDirectorComposerStore) and
 * passes it down through context; each composer subscribes with a selector.
 * A module-level singleton would leak the previous text into the next visit.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from 'react';

import { DIRECTOR_BRIEF_MAX_LENGTH } from '@/config/agent/director-chat-samples';
import { AGENT_ATTACHMENT_LIMIT } from '@/shared/blocks/agent-chat/composer-controls';
import type { AgentChatAttachment } from '@/shared/contracts/agent-chat';

import { stashDirectorKickoff } from './director-kickoff';

/* ------------------------------------------------------------------ */
/* 草稿（与 director-hero.tsx 同一把键，两个 composer 共用一份）        */
/* ------------------------------------------------------------------ */

export const DIRECTOR_HOME_DRAFT_KEY = 'lqwart:director:hero-draft';
export const DIRECTOR_DRAFT_DEBOUNCE_MS = 300;
/**
 * 都记在 `composer-controls.tsx` 的 `AGENT_ATTACHMENT_LIMIT` 头注里）。
 */
export const DIRECTOR_ATTACHMENT_LIMIT = AGENT_ATTACHMENT_LIMIT;

/**
 * 两只 composer 那只隐藏 `<input type="file">` 的 `accept`（此前两处各写一份
 * 同样的串）。
 *
 * 那段就是文档类。**我们不放文档**：`uploadAttachment` 只认 image/video/audio，
 * 附件契约 `AgentChatAttachment.type` 也只有这三个值 —— 放开 accept 而不修链路，
 * 用户选到的每一个文档都必然报错。`+` 菜单的副标题跟着写实话。
 */
export const DIRECTOR_COMPOSER_ACCEPT =
  '.jpg,.jpeg,.png,.webp,.heic,.heif,.mp3,.wav,.m4a,.flac,.aac,.webm,.mp4,.mov,image/*,audio/*,video/*';

export interface DirectorHomeDraft {
  text: string;
  attachments: AgentChatAttachment[];
}

/** 草稿是用户可改的存储，读回来必须当外部输入验一遍再上屏。 */
function isAttachment(value: unknown): value is AgentChatAttachment {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.url === 'string' &&
    entry.url.startsWith('https://') &&
    (entry.type === 'image' || entry.type === 'video' || entry.type === 'audio')
  );
}

export function readDirectorHomeDraft(): DirectorHomeDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DIRECTOR_HOME_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DirectorHomeDraft>;
    if (typeof parsed?.text !== 'string') return null;
    return {
      text: parsed.text.slice(0, DIRECTOR_BRIEF_MAX_LENGTH),
      attachments: Array.isArray(parsed.attachments)
        ? parsed.attachments
            .filter(isAttachment)
            .slice(0, DIRECTOR_ATTACHMENT_LIMIT)
        : [],
    };
  } catch {
    /* 隐私模式 / 坏 JSON —— 当没有草稿，不该因此白屏。 */
    return null;
  }
}

export function writeDirectorHomeDraft(draft: DirectorHomeDraft): void {
  if (typeof window === 'undefined') return;
  try {
    if (!draft.text && draft.attachments.length === 0) {
      window.localStorage.removeItem(DIRECTOR_HOME_DRAFT_KEY);
      return;
    }
    window.localStorage.setItem(DIRECTOR_HOME_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* 写不进去就算了：草稿是便利不是功能。 */
  }
}

export function clearDirectorHomeDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DIRECTOR_HOME_DRAFT_KEY);
  } catch {
    /* 同上。 */
  }
}

/* ------------------------------------------------------------------ */
/* store                                                               */
/* ------------------------------------------------------------------ */

export interface DirectorComposerState {
  text: string;
  autoMode: boolean;
  /** 底部浮动框是否展开成完整 composer。 */
  floatingExpanded: boolean;
  /**
   * 上传 / 去重 / 上限仍然只有共用 hook `useAgentAttachments` 那一份实现，
   * 这里只是它的**存放地**（hook 的受控绑定 `state`）—— 两只 composer 因此
   * 共享同一批附件：在 hero 挂的图，滚下去展开浮动框还在。
   */
  attachments: AgentChatAttachment[];
  /**
   * 有附件正在上传。
   *
   * 也得共用：在 hero 拖进一批图、立刻滚到底在浮动框按发送，浮动框那份
   * `uploading` 若是自己的就恒为 false —— 故事会在图传完之前建出去。
   * （`isPendingReference`，写草稿时滤掉）。
   */
  uploading: boolean;
}

/** 「Direct this」灌进来的种子（与 `CommunityPostSeed` 同形）。 */
export interface DirectorComposerSeed {
  prompt: string;
  references: string[];
}

export interface DirectorComposerStore {
  getState: () => DirectorComposerState;
  subscribe: (listener: () => void) => () => void;
  setState: (
    patch:
      | Partial<DirectorComposerState>
      | ((prev: DirectorComposerState) => Partial<DirectorComposerState>)
  ) => void;
  fillFromPostSeed: (seed: DirectorComposerSeed) => void;
  reset: () => void;
}

const EMPTY_ATTACHMENTS: AgentChatAttachment[] = [];

const EMPTY_STATE: DirectorComposerState = {
  text: '',
  autoMode: false,
  floatingExpanded: false,
  attachments: EMPTY_ATTACHMENTS,
  uploading: false,
};

export function createDirectorComposerStore(): DirectorComposerStore {
  /*
   * 首帧不读草稿：这只 store 在页面壳的懒初始化里建，SSR 也会跑一次。
   * 草稿是浏览器独有的东西，读进初值必然与服务端 HTML 不一致。浮动框首帧
   * 本来就不画（`mainInView` 初值 true），水合之后再由
   * `hydrateDirectorComposerFromDraft` 灌进来。
   */
  let state: DirectorComposerState = EMPTY_STATE;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const setState: DirectorComposerStore['setState'] = (patch) => {
    const next = typeof patch === 'function' ? patch(state) : patch;
    const merged = { ...state, ...next };

    if (
      merged.text === state.text &&
      merged.autoMode === state.autoMode &&
      merged.floatingExpanded === state.floatingExpanded &&
      merged.attachments === state.attachments &&
      merged.uploading === state.uploading
    ) {
      return;
    }
    state = merged;
    emit();
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setState,
    fillFromPostSeed: (seed) => {
      setState({
        text: seed.prompt.slice(0, DIRECTOR_BRIEF_MAX_LENGTH),
        /* 整批换掉而不是追加：这是「照着这条帖子拍一条」，不是加素材。
           连点两张不同的卡也因此各带各的图（点第 3 张与点第 7 张落地状态
           必须不同）。 */
        attachments: seed.references
          .slice(0, DIRECTOR_ATTACHMENT_LIMIT)
          .map((url, index) => ({
            url,
            type: 'image' as const,
            name: `Reference ${index + 1}`,
          })),
        floatingExpanded: true,
      });
    },
    reset: () => setState({ ...EMPTY_STATE }),
  };
}

export const DirectorComposerContext =
  createContext<DirectorComposerStore | null>(null);

/**
 * 没有 Provider 就明确抛错，不静默失效 —— 浮动框离了 store 只会是个
 * 点不动的装饰条，那种失败该在开发期炸出来。
 */
export function useDirectorComposerStore(): DirectorComposerStore {
  const store = useContext(DirectorComposerContext);
  if (!store) {
    throw new Error(
      'useDirectorComposerStore called outside <DirectorComposerContext.Provider> — wrap the page shell first'
    );
  }
  return store;
}

/**
 * 按选择器订阅。
 *
 * 选出来的必须是**稳定值**（原始类型，或没变过的引用）——
 * `useSyncExternalStore` 会在同一次渲染里多次调 getSnapshot 做一致性检查，
 * 返回新建对象会直接报「The result of getSnapshot should be cached」并空转。
 */
export function useDirectorComposer<T>(
  select: (state: DirectorComposerState) => T
): T {
  return useDirectorComposerOf(useDirectorComposerStore(), select);
}

/**
 * 同上，但 store 直接传进来 —— 给**建这只 store 的那个组件**用：页面壳自己
 * 在 Provider 之上，`useContext` 在它里头读到的是 null（Provider 是它渲染的
 * 子树，不是它的祖先）。
 */
export function useDirectorComposerOf<T>(
  store: DirectorComposerStore,
  select: (state: DirectorComposerState) => T
): T {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.getState()),
    () => select(EMPTY_STATE)
  );
}

/**
 * 文本双向绑定：两只 composer 的 `<textarea value>` 都从这里取。
 *
 * setter 身份稳定（只依赖 store），可以安全地进 effect 依赖数组。
 */
export function useDirectorComposerText(): [string, (next: string) => void] {
  const store = useDirectorComposerStore();
  const text = useDirectorComposer((state) => state.text);
  /* 程序化赋值绕得过 textarea 的 maxLength，这里统一钳一道 —— 否则超长的
     示例稿会一路走到服务端才被 validation 拒。 */
  const setText = useCallback(
    (next: string) =>
      store.setState({ text: next.slice(0, DIRECTOR_BRIEF_MAX_LENGTH) }),
    [store]
  );
  return useMemo(() => [text, setText], [text, setText]);
}

/**
 * 附件双向绑定：直接喂给 `useAgentAttachments({ state })`。
 *
 * 返回的元组身份要稳（`useMemo`）——它进的是另一只 hook 的 options，每渲染
 * 换一个新数组只会让那边的 ref 白写一遍。
 */
export function useDirectorComposerAttachments(): [
  AgentChatAttachment[],
  Dispatch<SetStateAction<AgentChatAttachment[]>>,
] {
  const store = useDirectorComposerStore();
  const attachments = useDirectorComposer((state) => state.attachments);
  const setAttachments = useCallback<
    Dispatch<SetStateAction<AgentChatAttachment[]>>
  >(
    (next) =>
      store.setState((prev) => {
        const value =
          typeof next === 'function' ? next(prev.attachments) : next;
        /* 只在真超上限时才 slice：无脑 slice 每次都造一个**新数组**，
           连「没变」的更新（去重命中、上限命中）也会换掉引用 —— store 的
           等值判断看的是引用，那就成了每次点一下都白重渲一轮、还顺手把
           草稿重写一遍。 */
        return {
          attachments:
            value.length > DIRECTOR_ATTACHMENT_LIMIT
              ? value.slice(0, DIRECTOR_ATTACHMENT_LIMIT)
              : value,
        };
      }),
    [store]
  );
  return useMemo(
    () => [attachments, setAttachments],
    [attachments, setAttachments]
  );
}

/** 「正在上传」的双向绑定：喂给 `useAgentAttachments({ uploadingState })`。 */
export function useDirectorComposerUploading(): [
  boolean,
  Dispatch<SetStateAction<boolean>>,
] {
  const store = useDirectorComposerStore();
  const uploading = useDirectorComposer((state) => state.uploading);
  const setUploading = useCallback<Dispatch<SetStateAction<boolean>>>(
    (next) =>
      store.setState((prev) => ({
        uploading: typeof next === 'function' ? next(prev.uploading) : next,
      })),
    [store]
  );
  return useMemo(() => [uploading, setUploading], [uploading, setUploading]);
}

/**
 * 把 localStorage 里的草稿灌进 store（整页只有页面壳一处调）。
 *
 * **不许盖掉用户已经打进去的字**：这只函数跑在首帧 paint 之后，慢网络的
 * hydrate 间隙、或者输入法直接落字，用户完全可能已经在打了。2026-09-06
 * 生产实测就栽在这 —— 上一轮点 chip 灌进草稿的整篇稿子，把用户刚打的一段
 * brief 整个盖掉，发出去的是别人的稿（#442 热修）。附件同理。
 */
export function hydrateDirectorComposerFromDraft(
  store: DirectorComposerStore
): void {
  const draft = readDirectorHomeDraft();
  if (!draft) return;
  if (!draft.text && draft.attachments.length === 0) return;
  const current = store.getState();
  const patch: Partial<DirectorComposerState> = {};
  if (current.text.trim().length === 0 && draft.text) patch.text = draft.text;
  if (current.attachments.length === 0 && draft.attachments.length > 0) {
    patch.attachments = draft.attachments;
  }
  if (Object.keys(patch).length > 0) store.setState(patch);
}

/**
 * 草稿的读与写，整页只此一处（页面壳挂）。
 *
 * 以前两只 composer 各写各的，还得靠 `mainInView` 判断「现在归谁管」——
 * 判错一次就是首帧那份空状态把对方刚存的稿子 `removeItem` 掉。现在两边共用
 * 一份 store，草稿只剩「跨刷新持久化」这一个职责：挂载读一次、之后 300ms
 */
export function useDirectorComposerDraftSync(
  store: DirectorComposerStore
): void {
  const hydrated = useRef(false);
  useEffect(() => {
    /* StrictMode 下 effect 会跑两遍，第二遍不能再灌一次（那时用户可能已经
       打了字，虽然有空值闸，但省一次无谓的 setState）。 */
    if (hydrated.current) return;
    hydrated.current = true;
    hydrateDirectorComposerFromDraft(store);
  }, [store]);

  const text = useDirectorComposerOf(store, (state) => state.text);
  const attachments = useDirectorComposerOf(
    store,
    (state) => state.attachments
  );
  useEffect(() => {
    /* 还没读回草稿就先写，会用空状态把上次的稿子抹掉。 */
    if (!hydrated.current) return;
    const timer = window.setTimeout(
      () => writeDirectorHomeDraft({ text, attachments }),
      DIRECTOR_DRAFT_DEBOUNCE_MS
    );
    return () => window.clearTimeout(timer);
  }, [text, attachments]);
}

/* ------------------------------------------------------------------ */
/* 提交（建 story → 交接附件 → 跳编辑器）                              */
/* ------------------------------------------------------------------ */

export type StartDirectorStoryResult =
  | { status: 'started'; storyId: string; projectId: string }
  | { status: 'unauthenticated' }
  | { status: 'failed'; message?: string };

/**
 * hero 与浮动框只是埋点 clickSource 不同）。
 *
 * 附件不进请求体 —— `POST /api/director/stories` 只收 brief，首轮消息是编辑器
 * 壳按 `kickoff=1` 自己发的，所以参考图走 sessionStorage 交接（同
 */
export async function startDirectorStory(input: {
  brief: string;
  autoMode: boolean;
  attachments: AgentChatAttachment[];
}): Promise<StartDirectorStoryResult> {
  const brief = input.brief.trim();
  if (!brief) return { status: 'failed' };
  try {
    const res = await fetch('/api/director/stories', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      /* 模式随 brief 一起进服务端 —— 只写本地的话这个选择谁也读不到。 */
      body: JSON.stringify({ brief, autoMode: input.autoMode }),
    });
    const payload = (await res.json()) as {
      success: boolean;
      data?: { project: { id: string }; story: { id: string } };
      error?: { code?: string; message?: string };
    };
    if (!payload.success || !payload.data) {
      if (payload.error?.code === 'unauthenticated') {
        return { status: 'unauthenticated' };
      }
      return {
        status: 'failed',
        message: payload.error?.message ?? payload.error?.code,
      };
    }
    if (input.attachments.length > 0) {
      stashDirectorKickoff({
        storyId: payload.data.story.id,
        attachments: input.attachments.slice(0, DIRECTOR_ATTACHMENT_LIMIT),
      });
    }
    clearDirectorHomeDraft();
    return {
      status: 'started',
      storyId: payload.data.story.id,
      projectId: payload.data.project.id,
    };
  } catch (err) {
    console.error('[director] story create failed', err);
    return { status: 'failed' };
  }
}

export function directorStoryHref(result: {
  storyId: string;
  projectId: string;
}): string {
  return `/suite/director/${result.storyId}?mode=chat&projectId=${result.projectId}&kickoff=1`;
}

/* ------------------------------------------------------------------ */
/* 语音输入（Web Speech）                                              */
/* ------------------------------------------------------------------ */

/** Web Speech API 的最小结构型（与 agent-chat/composer.tsx 同一取法）。 */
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

type SpeechCtor = new () => SpeechRecognitionLike;

function speechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * 麦克风：点一下开始、再点停止、结果追加进文本。
 *
 * `home/home-composer.tsx`、`director/director-hero.tsx`），这里是第四处要用
 * 到它的地方 —— 与其再抄一遍，不如把它落在这个叶子模块上，另外三处后续
 * 收口时改成 import（见 needsFromOthers）。
 *
 * `isSupported&&`），不是渲染一颗禁用钮。
 */
export function useSpeechInput(options: {
  onTranscript: (text: string) => void;
  onError?: () => void;
}): { supported: boolean; listening: boolean; toggle: () => void } {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  /* 回调走 ref：识别对象只建一次，闭包里的 onTranscript 不能停在首帧那版。 */
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    setSupported(speechCtor() !== null);
    return () => {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
    };
  }, []);

  const toggle = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    const Ctor = speechCtor();
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang =
      typeof navigator === 'undefined' ? 'en-US' : navigator.language;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript ?? '';
      if (!transcript) return;
      optionsRef.current.onTranscript(transcript);
    };
    recognition.onerror = () => optionsRef.current.onError?.();
    recognition.onend = () => {
      recognitionRef.current = null;
      setListening(false);
    };
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }, []);

  return { supported, listening, toggle };
}
