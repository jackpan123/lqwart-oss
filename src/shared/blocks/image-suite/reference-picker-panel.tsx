'use client';

/**
 * `Add visual references` 面板 —— 参考图区 `From references` 来源的落点。
 *
 * 面板里的两个大页签 —— `Characters & Worlds`(一个角色的整套定妆照)与
 * `Image`(散图)。上一轮把它们做成了两个独立浮层,于是用户在两种来源之间
 *
 * 本组件只负责壳:头部 + 两个大页签 + 尺寸;两种来源的内容仍由既有的
 * `EntityPickerDialog` / `ImageHistoryDialog` 以 `embedded` 模式提供 ——
 * 它们各自的筛选药丸、网格、空态、灯箱都保持原样,不在这里重写一遍。
 *
 * 页签的激活态沿用 `ModeTabs` 的双层 radial(顶部白高光 + 底部粉辉光),
 * 与工具面顶部的 `Create Image / Image Variations` 是同一套视觉。
 */
import { AudioLines, ImageIcon, Video, X } from 'lucide-react';

import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';

import { EntityPickerDialog } from './entity-picker-dialog';
import { ImageHistoryDialog } from './image-history-dialog';

export type ReferencePickerTab = 'entities' | 'images' | 'videos' | 'audios';

/** 激活页签的背景(与 ModeTabs 同一组 computed 原值)。 */
const ACTIVE_TAB_STYLE = {
  background:
    'radial-gradient(40% 21% at 50% 0%, rgba(255,255,255,0.37) 0%, rgba(118,52,142,0) 100%), radial-gradient(64% 128% at 51% 189%, rgb(255,75,207) 0%, rgba(255,75,207,0.14) 100%)',
  backgroundColor: '#1c1420',
} as const;

export function ReferencePickerPanel({
  open,
  tab,
  onTabChange,
  onClose,
  onPickImage,
  onPickEntity,
  onPickVideo,
  onPickAudio,
  mediaTabs = false,
  selectedUrls,
  remainingSlots,
}: {
  open: boolean;
  tab: ReferencePickerTab;
  onTabChange: (tab: ReferencePickerTab) => void;
  onClose: () => void;
  onPickImage: (src: string) => void;
  onPickEntity: (refs: string[], entity: CreativeEntity) => void;
  /**
   * 3-3 / 3-8):只在 `mediaTabs` 的模型上摆(seedance-2.0 的 ref2v 端点收
   * video_urls / audio_urls),内容是 History 弹层的视频档 / 音频档。
   */
  onPickVideo?: (src: string) => void;
  onPickAudio?: (src: string) => void;
  mediaTabs?: boolean;
  selectedUrls?: readonly (string | null | undefined)[];
  remainingSlots: number;
}) {
  const formCopy = useSharedFormCopy();
  if (!open) return null;
  const showMedia = mediaTabs && Boolean(onPickVideo) && Boolean(onPickAudio);

  return (
    <div
      role="dialog"
      aria-label={formCopy('Add visual references')}
      aria-modal="true"
      data-testid="reference-picker"
      className="absolute top-2 bottom-2 left-2 z-20 flex w-[min(800px,calc(100%-16px))] flex-col rounded-[20px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]"
    >
      <div className="flex h-[56px] shrink-0 items-center gap-2 px-[19px]">
        <h2 className="text-[15px] font-semibold text-white">
          {formCopy('Add visual references')}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={formCopy('Close add visual references')}
          data-testid="reference-picker-close"
          className="ml-auto flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] transition-colors hover:bg-white/5"
        >
          <X size={16} />
        </button>
      </div>

      <div
        role="tablist"
        aria-label={formCopy('Reference source')}
        className="flex shrink-0 gap-[2px] px-3"
      >
        <PanelTab
          value="entities"
          label={formCopy('Characters & Worlds')}
          active={tab === 'entities'}
          icon={
            <span className="size-6 rounded-full bg-[linear-gradient(140deg,#ff6ad9,#d90f96)]" />
          }
          onSelect={onTabChange}
        />
        <PanelTab
          value="images"
          label={formCopy('Image')}
          active={tab === 'images'}
          icon={
            <span className="flex size-6 items-center justify-center rounded-[7px] bg-[linear-gradient(140deg,#ff6ad9,#d90f96)]">
              <ImageIcon size={13} className="text-white" />
            </span>
          }
          onSelect={onTabChange}
        />
        {showMedia && (
          <>
            <PanelTab
              value="videos"
              label={formCopy('Video')}
              active={tab === 'videos'}
              icon={
                <span className="flex size-6 items-center justify-center rounded-[7px] bg-[linear-gradient(140deg,#ff6ad9,#d90f96)]">
                  <Video size={13} className="text-white" />
                </span>
              }
              onSelect={onTabChange}
            />
            <PanelTab
              value="audios"
              label={formCopy('Audio')}
              active={tab === 'audios'}
              icon={
                <span className="flex size-6 items-center justify-center rounded-[7px] bg-[linear-gradient(140deg,#ff6ad9,#d90f96)]">
                  <AudioLines size={13} className="text-white" />
                </span>
              }
              onSelect={onTabChange}
            />
          </>
        )}
      </div>

      <EntityPickerDialog
        embedded
        open={tab === 'entities'}
        onClose={onClose}
        onPick={onPickEntity}
        remainingSlots={remainingSlots}
        libraryTabs={mediaTabs ? 'my-library' : 'general'}
      />
      <ImageHistoryDialog
        embedded
        open={tab === 'images'}
        onClose={onClose}
        onPick={onPickImage}
        selectedUrls={selectedUrls}
      />
      {showMedia && (
        <>
          <ImageHistoryDialog
            embedded
            open={tab === 'videos'}
            kinds={['video']}
            showChecks={false}
            onClose={onClose}
            onPick={onPickVideo!}
            selectedUrls={selectedUrls}
          />
          <ImageHistoryDialog
            embedded
            open={tab === 'audios'}
            kinds={['audio']}
            showChecks={false}
            onClose={onClose}
            onPick={onPickAudio!}
            selectedUrls={selectedUrls}
          />
        </>
      )}
    </div>
  );
}

/** 面板顶部的大页签(图标在上、文案在下,与工具面模式双 tab 同形)。 */
function PanelTab({
  value,
  label,
  icon,
  active,
  onSelect,
}: {
  value: ReferencePickerTab;
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onSelect: (value: ReferencePickerTab) => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      data-testid={`reference-picker-tab-${value}`}
      onClick={() => onSelect(value)}
      style={active ? ACTIVE_TAB_STYLE : undefined}
      className={`flex h-[72px] flex-1 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[12px] text-[13px] font-semibold transition-colors ${
        active
          ? 'text-white'
          : 'text-[#9ba1a6] hover:bg-white/5 hover:text-white'
      }`}
    >
      {icon}
      {formCopy(label)}
    </button>
  );
}
