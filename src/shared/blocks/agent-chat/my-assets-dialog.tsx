'use client';

/**
 * Image / Video / Audio),多选 + Confirm;我们 v1 单选即加
 * (点一下即作为附件带走并关弹窗),多选 Confirm 记批④残差 ——
 * 内容层直接复用 EntityPickerDialog / ImageHistoryDialog 的 embedded
 * 模式(reference-picker-panel 同款结构,取数零新写)。
 */
import { useId, useState } from 'react';
import { X } from 'lucide-react';

import { AGENT_ATTACHMENT_LIMIT } from '@/shared/blocks/agent-chat/composer-controls';
import { EntityPickerDialog } from '@/shared/blocks/image-suite/entity-picker-dialog';
import { ImageHistoryDialog } from '@/shared/blocks/image-suite/image-history-dialog';
import type { AgentChatAttachment } from '@/shared/contracts/agent-chat';

/**
 * 附件类型按**真实扩展名**判,不盲信当前 tab:ImageHistoryDialog 在
 * 非 videoOnly 档(含 audio)的上传磁贴与 Uploads 页签走的是图片链路,
 * 从 Audio tab 也能选出一张图 —— 盲信 tab 会把图标成 `audio` 发给 agent
 * (对抗审查实锤)。判不出来时按 tab 兜底。
 */
const EXT_TYPE: Record<string, AgentChatAttachment['type']> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  avif: 'image',
  svg: 'image',
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  avi: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  aac: 'audio',
  weba: 'audio',
  ogg: 'audio',
  flac: 'audio',
};

function attachmentTypeOf(
  url: string,
  fallback: AgentChatAttachment['type']
): AgentChatAttachment['type'] {
  const ext = url.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  return EXT_TYPE[ext] ?? fallback;
}

const TABS = [
  { key: 'entity', label: 'Characters & Worlds' },
  { key: 'image', label: 'Image' },
  { key: 'video', label: 'Video' },
  { key: 'audio', label: 'Audio' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

export function AgentMyAssetsDialog({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (attachment: AgentChatAttachment) => void;
}) {
  const [tab, setTab] = useState<TabKey>('entity');
  const titleId = useId();

  /*
   * 这里**不再挂一层 Escape 监听**(2026-09-06 试过又撤掉):
   * `ImageHistoryDialog` 自己已经在 document 上排好了一条 Escape 链
   * ——「灯箱开着先关灯箱,否则关弹层」。两个监听都挂在 document 上,
   * 它的 `stopPropagation()` 拦不住同一节点上的另一个监听
   * (那要 `stopImmediatePropagation`),结果是按一次 Esc 灯箱和弹窗一起关,
   * 把那条实测过的顺序打破。Characters & Worlds 这一页(EntityPickerDialog)
   * 目前确实按 Esc 没反应 —— 那是既有缺口,要补得连它一起补,见本簇返回值。
   */

  return (
    /*
     * `data-agent-overlay` 挂在遮罩上、`role="dialog"` 挂在面板上
     * (a11y 要求 dialog 角色落在对话框本身,不是它的背板)。
     *
     * 两个记号都是**功能性**的:调用方的「点外面就收起」判据靠它们把
     * 「点在这只弹窗里」认出来。以前弹窗两样都没有,浮动 composer 只能在
     * 弹窗开着时把整套外点判据停掉绕过去(副作用:那期间点页面别处也收
     * 一起被 `[data-radix-portal]` 罩住,天然命中同一份白名单。
     */
    <div
      data-agent-overlay
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-labelledby={titleId}
        className="flex max-h-[80vh] w-full max-w-[880px] flex-col overflow-hidden rounded-[16px] border border-white/10 bg-[#161718] p-5"
      >
        <div className="flex items-center justify-between">
          <h2 id={titleId} className="text-[16px] font-semibold text-white">
            My Assets
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-[#8a9095] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 flex shrink-0 gap-2">
          {TABS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => setTab(entry.key)}
              className={`flex h-9 cursor-pointer items-center rounded-[10px] px-4 text-[13px] font-medium transition-colors ${
                tab === entry.key
                  ? 'bg-white/[0.1] text-white'
                  : 'text-[#8a9095] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
          {tab === 'entity' ? (
            <EntityPickerDialog
              open
              embedded
              /* 单选即加，这里只是给 entity picker 一个「最多取几张 ref」
                 的上界；真正的上限钳在 `useAgentAttachments` 里。 */
              remainingSlots={AGENT_ATTACHMENT_LIMIT}
              onClose={onClose}
              onPick={(refs, entity) => {
                const url = refs[0] ?? entity.thumbUrl;
                if (!url) return;
                onPick({
                  url,
                  type: attachmentTypeOf(url, 'image'),
                  name: entity.name.slice(0, 200),
                });
              }}
            />
          ) : (
            <ImageHistoryDialog
              key={tab}
              open
              embedded
              mode="pick"
              kinds={tab === 'image' ? ['image'] : [tab]}
              onClose={onClose}
              onPick={(src) =>
                onPick({
                  url: src,
                  type: attachmentTypeOf(src, tab === 'image' ? 'image' : tab),
                })
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
