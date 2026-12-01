'use client';

/**
 * agent composer 的可复用底行三件 + 附件状态(批⑪,2026-09-02 从 composer.tsx
 * 原样抽出;修复轮搬到这个**不碰 TipTap 的叶子模块**):
 *
 * - `useAgentAttachments` / `AgentAttachmentChips`:附件列表、上传、chips;
 * - `AgentAttachControl`:[+] 上传菜单;
 * - `AgentRunModeControl`:运行模式(Ask / Auto)钮与浮层(含 Auto 确认视图);
 * - `DIRECTOR_MODE_COPY`:运行模式的默认文案(Director 那套)。
 *
 * 为什么单独一个文件:composer.tsx 顶部静态 import 了 @tiptap/*(338KB 原始 /
 * 103KB gzip 的 ProseMirror 整块)。首页 hero 的 composer 只是一个 textarea,
 * 却因为从 composer.tsx 取这三件把 TipTap 一并打进了首页客户端包(修复轮
 * 审查实锤:home 路由清单多出一条 ProseMirror chunk,templates 路由没有)。
 * 这里只 import react / lucide / sonner / 契约类型;AgentComposer 与
 * home/home-composer.tsx 都从这里取,两处永远同一份,逻辑与类名一个字不改。
 */
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  Check,
  ChevronDown,
  FileAudio,
  FileVideo,
  FolderOpen,
  HandHelping,
  Loader2,
  MonitorUp,
  Plus,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import type { AgentChatAttachment } from '@/shared/contracts/agent-chat';
import { cn } from '@/shared/lib/utils';

import type { AgentComposerCopy } from './types';

/** 运行模式那套文案(`AgentComposerCopy['modes']` 的非空形)。 */
export type AgentModeCopy = NonNullable<AgentComposerCopy['modes']>;

/**
 * 按钮短标签与菜单标题是**两套文案**:按钮上是短标签(`Review` / `Auto`),
 * 菜单里是完整标题。别把两者统一掉。
 *
 * 这里只做默认值,所以 Director 的调用方零改动。
 */
export const DIRECTOR_MODE_COPY: NonNullable<AgentComposerCopy['modes']> = {
  askShortTitle: 'Review',
  askTitle: 'Review each step',
  askSubtitle: 'Pause for your approval between stages',
  autoShortTitle: 'Auto',
  autoTitle: 'Run to the end',
  autoSubtitle: 'Produce the whole video without stopping',
};

type ModeKey = 'ask' | 'auto';

/**
 * 附件上限。
 *
 * 我们暂时停在 8 —— 提到 12 之前要先抬这四道 `.max(8)` 闸,否则用户能挂上
 * 第 9 张、发送时被**服务端 400 顶回来**(比现在的静默钳掉更糟):
 *
 * 1. `src/app/api/director/agent/sessions/[id]/messages/route.ts:73`
 *    (报错文案也写死了 `keep it under 8`)
 * 2. `src/app/api/ori/sessions/[id]/messages/route.ts:80`
 * 3. `src/shared/blocks/director/director-kickoff.ts:34`(落地页建故事的
 *    首轮交接;parse 失败 = 整批附件**无声消失**)
 * 4. `src/shared/blocks/ori/ori-home-kickoff.ts:42`
 *    与 `src/shared/blocks/ori/ori-chat-messages.tsx:235`
 *
 * 四处都不在本簇名下,见本簇返回值 needsFromOthers。改这一个常量 + 那四道
 * 闸就是 12,别再各写各的数字。
 */
export const AGENT_ATTACHMENT_LIMIT = 8;

/** 菜单里的两行:图标固定(两域同一对),文字来自域的 copy。 */
function modesFrom(modes: NonNullable<AgentComposerCopy['modes']>) {
  return [
    {
      key: 'ask' as ModeKey,
      shortTitle: modes.askShortTitle,
      title: modes.askTitle,
      subtitle: modes.askSubtitle,
      icon: HandHelping,
    },
    {
      key: 'auto' as ModeKey,
      shortTitle: modes.autoShortTitle,
      title: modes.autoTitle,
      subtitle: modes.autoSubtitle,
      icon: Wand2,
    },
  ];
}

/** 附件上传:图走 upload-image(files 复数/data.urls),音视频走 upload-media(file 单数/data.url)。 */
async function uploadAttachment(file: File): Promise<AgentChatAttachment> {
  const type = file.type.startsWith('image/')
    ? 'image'
    : file.type.startsWith('video/')
      ? 'video'
      : file.type.startsWith('audio/')
        ? 'audio'
        : null;
  if (!type) throw new Error('Only images, videos and audio are supported.');

  if (type === 'image') {
    const form = new FormData();
    form.append('files', file);
    const res = await fetch('/api/storage/upload-image', {
      method: 'POST',
      body: form,
    });
    const payload = (await res.json()) as {
      data?: { urls?: string[] };
      message?: string;
    };
    const url = payload.data?.urls?.[0];
    if (!url) throw new Error(payload.message ?? 'Upload failed.');
    return { url, type, name: file.name.slice(0, 200) };
  }

  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/storage/upload-media', {
    method: 'POST',
    body: form,
  });
  /*
   * 信封是 respData 的 `{code, message, data}` —— **没有 success 字段**
   * (对抗审查 blocker:查 success 会让每一次成功上传都抛错、还把
   * message='ok' 当错误弹出)。与其它消费方一致,只认 data.url。
   */
  const payload = (await res.json()) as {
    code?: number;
    data?: { url?: string };
    message?: string;
  };
  if (!payload.data?.url) {
    throw new Error(payload.message ?? 'Upload failed.');
  }
  return { url: payload.data.url, type, name: file.name.slice(0, 200) };
}

export interface AgentAttachmentsOptions {
  /** 上限,默认 `AGENT_ATTACHMENT_LIMIT`。 */
  limit?: number;
  /**
   * 受控绑定:给了就用外部这一份列表,hook 内部那份 state 不再上屏。
   *
   * store 的两个视图**,附件当然也得是同一份 —— 各自 `useState` 的话在
   * hero 挂的图,滚下去展开浮动框就没了。上传/去重/上限的逻辑仍然只有
   * 这一份,只是把「存哪儿」交出去。
   */
  state?: [
    AgentChatAttachment[],
    Dispatch<SetStateAction<AgentChatAttachment[]>>,
  ];
  /**
   * 同上,「正在上传」也可以交出去。
   *
   * 两只 composer 共用一份附件列表时,这个标志也必须共用:在 hero 拖进一批
   * 图、立刻滚到底在浮动框按发送 —— 浮动框那份 `uploading` 是 false,故事会
   * 在图传完之前就建出去,那几张图最后落在一个已经被 reset 的 store 里,
   * 用户看见的是「我明明挂了图,进去却没有」。
   *
   * `references` 数组**(`isPendingReference`,写草稿时再滤掉),所以天然是
   * 共享的。我们保留布尔形态,只是把它也接到同一份 store 上。
   */
  uploadingState?: [boolean, Dispatch<SetStateAction<boolean>>];
}

/**
 * 附件列表 + 上传。逐个上传、失败逐条 toast、上传期间画一颗
 * 「Uploading…」chip(chips 见 AgentAttachmentChips)。
 *
 * 屏幕上没有任何交代。
 *
 * `attachmentsRef` 给异步回调读:发送 / 上传中途列表可能已变,闭包里的
 * `attachments` 是旧值。外部 setter 的身份可能每次渲染都在变,所以也走
 * ref —— 否则 `addFiles` / `pickAsset` 的身份跟着漂,调用方挂在它们上面的
 * effect 会反复重跑。
 */
export function useAgentAttachments(options?: AgentAttachmentsOptions) {
  const internal = useState<AgentChatAttachment[]>([]);
  const internalUploading = useState(false);
  const [attachments, setAttachments] = options?.state ?? internal;
  const [uploading, setUploading] =
    options?.uploadingState ?? internalUploading;
  const limit = options?.limit ?? AGENT_ATTACHMENT_LIMIT;

  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const setRef = useRef(setAttachments);
  setRef.current = setAttachments;
  const setUploadingRef = useRef(setUploading);
  setUploadingRef.current = setUploading;
  const limitRef = useRef(limit);
  limitRef.current = limit;

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const max = limitRef.current;
    const room = Math.max(0, max - attachmentsRef.current.length);
    const picked = Array.from(files);
    if (picked.length === 0) return;
    if (room === 0) {
      toast.warning(`Supports up to ${max} Attached`);
      return;
    }
    const list = picked.slice(0, room);
    if (list.length < picked.length) {
      toast.warning(`Supports up to ${max} Attached`);
    }
    setUploadingRef.current(true);
    try {
      for (const file of list) {
        try {
          const attachment = await uploadAttachment(file);
          setRef.current((prev) =>
            prev.length >= limitRef.current ? prev : [...prev, attachment]
          );
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Upload failed.');
        }
      }
    } finally {
      setUploadingRef.current(false);
    }
  }, []);

  /** My Assets 弹窗选中一条:同 url 去重 + 上限。 */
  const pickAsset = useCallback((attachment: AgentChatAttachment) => {
    if (attachmentsRef.current.length >= limitRef.current) {
      toast.warning(`Supports up to ${limitRef.current} Attached`);
      return;
    }
    setRef.current((prev) =>
      prev.length >= limitRef.current ||
      prev.some((a) => a.url === attachment.url)
        ? prev
        : [...prev, attachment]
    );
  }, []);

  const removeAttachment = useCallback((url: string) => {
    setRef.current((prev) => prev.filter((entry) => entry.url !== url));
  }, []);

  return {
    attachments,
    setAttachments,
    attachmentsRef,
    uploading,
    addFiles,
    pickAsset,
    removeAttachment,
  };
}

/** 输入卡顶部那排附件 chips;没有附件也没在上传时整行不出。 */
export function AgentAttachmentChips({
  attachments,
  uploading,
  onRemove,
}: {
  attachments: AgentChatAttachment[];
  uploading: boolean;
  onRemove: (attachment: AgentChatAttachment) => void;
}) {
  if (attachments.length === 0 && !uploading) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {attachments.map((attachment) => (
        <span
          key={attachment.url}
          className="flex h-7 max-w-[220px] items-center gap-1.5 rounded-[8px] bg-white/[0.06] pr-1 pl-2 text-[12px] text-[#d5d7da]"
        >
          {attachment.type === 'image' ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={attachment.url}
              alt=""
              className="size-5 shrink-0 rounded-[4px] object-cover"
            />
          ) : attachment.type === 'video' ? (
            <FileVideo size={13} className="shrink-0" />
          ) : (
            <FileAudio size={13} className="shrink-0" />
          )}
          <span className="truncate">{attachment.name ?? attachment.type}</span>
          <button
            type="button"
            aria-label="Remove attachment"
            onClick={() => onRemove(attachment)}
            className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-[#8a9095] hover:bg-white/[0.08] hover:text-white"
          >
            <X size={12} />
          </button>
        </span>
      ))}
      {uploading ? (
        <span className="flex h-7 items-center gap-1.5 rounded-[8px] bg-white/[0.06] px-2 text-[12px] text-[#8a9095]">
          <Loader2 size={12} className="animate-spin" />
          Uploading…
        </span>
      ) : null}
    </div>
  );
}

/**
 * [+] 上传菜单:钮 + 往上开的两项菜单(Upload from local / Upload from my
 * assets)。开合受控 —— 调用方的「外点关闭」逻辑要能一把关掉它。文件输入框与
 * My Assets 弹窗留在调用方(两处的落点不同,菜单只发命令)。
 */
export function AgentAttachControl({
  disabled,
  title,
  open,
  surface = 'chat',
  onOpenChange,
  onUploadLocal,
  onOpenAssets,
}: {
  disabled?: boolean;
  /**
   * 悬停提示(批⑪首页:选中 Director 时钮被禁用,这句说明为什么)。挂在
   * 外壳而不是钮上 —— 禁用的 button 在部分浏览器里不响应悬停,title 出不来。
   */
  title?: string;
  open: boolean;
  /**
   * 尺码:首页 `size-9 md:size-[40px]`、图标 20、常态就带一层斜向玻璃底
   */
  surface?: 'chat' | 'home' | 'ori';
  onOpenChange: (open: boolean) => void;
  onUploadLocal: () => void;
  onOpenAssets: () => void;
}) {
  const home = surface === 'home';
  return (
    <div className="relative" title={title}>
      <button
        type="button"

        aria-label={
          home ? 'Attach file' : 'Attach image, audio, video, or asset'
        }
        disabled={disabled}
        onClick={() => onOpenChange(!open)}
        className={cn(
          'flex cursor-pointer items-center justify-center rounded-full text-[#edeef0] disabled:cursor-default disabled:opacity-50',
          home
            ? 'size-9 shrink-0 bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.25)_100%)] shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)] transition-opacity hover:bg-[linear-gradient(-45deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.45)_100%)] active:opacity-[0.82] md:size-[40px]'
            : surface === 'ori'
              ? 'size-9 shrink-0 bg-[linear-gradient(315deg,rgba(214,225,255,0.06)_0%,rgba(214,225,255,0.12)_100%)] shadow-[inset_0_1px_0_0_rgba(211,237,248,0.11)] transition-colors hover:bg-[linear-gradient(315deg,rgba(214,225,255,0.12)_0%,rgba(214,225,255,0.22)_100%)]'
              : 'size-9 transition-colors hover:bg-white/[0.08]'
        )}
      >
        <Plus size={home ? 20 : 16} />
      </button>
      {open ? (

        <div className="absolute bottom-11 left-0 z-[60] w-[237px] rounded-2xl border border-white/10 bg-[#1c1d1f] p-2 shadow-[0_8px_64px_rgba(0,0,0,0.85)]">
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onUploadLocal();
            }}
            className="flex w-full cursor-pointer flex-col items-start rounded-[10px] px-2 py-1.5 text-left transition-colors hover:bg-white/[0.06]"
          >
            <span className="flex items-center gap-2.5">
              <MonitorUp size={16} className="shrink-0 text-[#edeef0]" />
              <span className="text-[13px] leading-5 font-medium text-[#edeef0]">
                Upload from local
              </span>
            </span>
            <span className="pl-[26px] text-[12px] leading-4 tracking-[0.05px] text-[#8a9095]">
              Images / Audio / Videos
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onOpenAssets();
            }}
            className="flex w-full cursor-pointer flex-col items-start rounded-[10px] px-2 py-1.5 text-left transition-colors hover:bg-white/[0.06]"
          >
            <span className="flex items-center gap-2.5">
              <FolderOpen size={16} className="shrink-0 text-[#edeef0]" />
              <span className="text-[13px] leading-5 font-medium text-[#edeef0]">
                Upload from my assets
              </span>
            </span>
            <span className="pl-[26px] text-[12px] leading-4 tracking-[0.05px] text-[#8a9095]">
              Characters / Media
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * state 同名):菜单,以及选 Auto 且域给了 `autoConfirmDescription` 时**同一个
 * 浮层**换成的确认视图 —— 不另开 Dialog。每次打开都从 `menu` 起:上次停在确认
 * 视图上被外点关掉,下次点开不该直接是一句「Switch?」。
 *
 * 开合受控(调用方的外点关闭 / 互斥菜单要能关它);真切模式由 `onSwitchMode`
 * 落地 —— AgentComposer 是 PATCH 会话,首页 hero 是改本地偏好。
 */
export function AgentRunModeControl({
  modes: modeCopy,
  autoEnabled,
  disabled,
  open,
  surface = 'chat',
  onOpenChange,
  onSwitchMode,
}: {
  modes: AgentModeCopy;
  autoEnabled: boolean;
  disabled?: boolean;
  open: boolean;
  /** 见 AgentAttachControl 的同名 prop:首页 hero 那只药丸比聊天页大一号。 */
  surface?: 'chat' | 'home';
  onOpenChange: (open: boolean) => void;
  onSwitchMode: (enabled: boolean) => void;
}) {
  const modes = useMemo(() => modesFrom(modeCopy), [modeCopy]);
  const currentMode = modes[autoEnabled ? 1 : 0];
  const [modeView, setModeView] = useState<'menu' | 'confirm'>('menu');

  return (
    <div className="relative">
      {/*
        rounded-full、h-9、pl-3 pr-2、12px/16px 500、#b0b4ba、gap 2px、
        无图标、打开时有底色、箭头翻 180°;Director 保持控制台里量到
      */}
      <button
        type="button"
        aria-label={`Run mode: ${currentMode.title}`}
        aria-expanded={open}
        title={currentMode.title}
        disabled={disabled}
        onClick={() => {
          setModeView('menu');
          onOpenChange(!open);
        }}
        className={
          surface === 'home'
            ? 
              cn(
                'flex h-[40px] cursor-pointer items-center gap-[4px] rounded-full py-[8px] pr-[12px] pl-[16px] text-[14px] leading-[20px] font-medium tracking-[-0.03px] text-[#edeef0] transition-colors disabled:cursor-default disabled:opacity-50',
                open
                  ? 'bg-[linear-gradient(-17deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.45)_100%)] shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]'
                  : 'hover:bg-[linear-gradient(-17deg,rgba(214,225,255,0.1)_0%,rgba(214,225,255,0.25)_100%)] hover:shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]'
              )
            : modeCopy.triggerVariant === 'pill'
              ? 
                `flex h-8 cursor-pointer items-center justify-center gap-1 rounded-full px-2.5 py-2 text-[12px] leading-4 font-medium tracking-[0.05px] transition-colors disabled:cursor-default disabled:opacity-50 ${
                  open
                    ? 'bg-white/[0.06] text-white'
                    : 'text-[#b0b4ba] hover:bg-white/[0.06] hover:text-white'
                }`
              : `flex h-8 cursor-pointer items-center gap-1 rounded-[8px] px-2 text-[12px] font-medium transition-colors disabled:cursor-default disabled:opacity-50 ${
                  open
                    ? 'bg-white/[0.06] text-white'
                    : 'text-[#c8cbd0] hover:bg-white/[0.06] hover:text-white'
                }`
        }
      >
        <span>{currentMode.shortTitle}</span>
        <ChevronDown
          size={
            surface === 'home' || modeCopy.triggerVariant === 'pill' ? 16 : 12
          }
          className={`shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>
      {open ? (

        <div className="absolute right-0 bottom-10 z-[60] w-[320px] rounded-[20px] border border-[rgba(214,225,255,0.12)] bg-[#1B1D1F] p-[8px] shadow-[0_8px_64px_rgba(0,0,0,0.85)]">
          {modeView === 'confirm' ? (

            <div className="flex flex-col gap-3 p-2">
              <div className="flex items-start gap-2.5">
                {modeCopy.autoConfirmIcon ? (
                  <span className="flex size-6 shrink-0 items-center justify-center">
                    {modeCopy.autoConfirmIcon}
                  </span>
                ) : (
                  <Wand2
                    size={20}
                    className="mt-0.5 size-6 shrink-0 text-[#c8cbd0]"
                  />
                )}
                <div className="flex flex-col gap-0.5">
                  <p className="text-[15px] leading-6 font-semibold tracking-[-0.08px] text-white">
                    Switch to {modeCopy.autoTitle}?
                  </p>
                  <p className="text-[13px] leading-5 font-medium text-[#b0b4ba]">
                    {modeCopy.autoConfirmDescription}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-1.5">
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
                    onOpenChange(false);
                    setModeView('menu');
                    onSwitchMode(true);
                  }}
                  className="flex h-8 cursor-pointer items-center rounded-[10px] bg-[#fb23c2] px-3 text-[13px] font-medium text-white transition-[filter] hover:brightness-110"
                >
                  Switch
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-[2px]">
              {modes.map((mode) => {
                const selected = mode.key === currentMode.key;
                const Icon = mode.icon;
                return (
                  <button
                    key={mode.key}
                    type="button"
                    onClick={() => {
                      /*
                       * 关闭;选 Auto 且当前未启用 → 域要确认就切成
                       * 确认视图(Ori),不要就直接切(Director);
                       * 已经是 Auto → 只关闭,不重复 PATCH。
                       */
                      if (mode.key === 'ask') {
                        onOpenChange(false);
                        if (autoEnabled) onSwitchMode(false);
                        return;
                      }
                      if (autoEnabled) {
                        onOpenChange(false);
                        return;
                      }
                      if (modeCopy.autoConfirmDescription) {
                        setModeView('confirm');
                        return;
                      }
                      onOpenChange(false);
                      onSwitchMode(true);
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] p-2 text-left transition-colors hover:bg-white/[0.06]"
                  >
                    <span className="flex min-w-0 flex-col items-start">
                      <span className="flex items-center gap-2.5">
                        <Icon
                          size={16}
                          className="size-4 shrink-0 text-[#c8cbd0]"
                        />
                        <span className="text-[13px] leading-5 font-medium text-white">
                          {mode.title}
                        </span>
                      </span>
                      <span className="pl-[26px] text-[12px] leading-4 tracking-[0.05px] text-[#b0b4ba]">
                        {mode.subtitle}
                      </span>
                    </span>
                    {selected ? (
                      <Check size={20} className="size-5 shrink-0 text-white" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
