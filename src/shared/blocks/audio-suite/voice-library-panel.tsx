'use client';

/**
 * My Voice 面板 —— Voice Library 入口卡开启时**整块替换**右面板的资产库。
 *
 * Show used voice 开关 + 竖分隔线 + ✕)→ 四枚胶囊 tab → 列表区。
 *
 * ## 0042 起列的是**真数据**
 *
 * 数据源 = GET /api/voices(user_voice 表):voice-clone 一单成功即自动入库
 * (status='saved'),Design a voice 勾选保存后入库。此前这里列的是 voices.ts
 * 的 24 条预置常量 —— 预置音色是端点自带的名录,不是「我的」,现已挪回
 * voice-over/voice-changer 的 Voice library 浮层,本面板只剩用户自己的音色,
 *
 * tab 分叉:All = 全部;Creation = 克隆/设计出的(今天全部都是,两 tab 同集);
 * Uploads / Record 我们没有那两条创建路径,保持空态 + Go Create。
 *
 * 行动作:播放试听 / Use(带着音色去 MiniMax Speech 合成 —— 用户音色全是
 * MiniMax 体系,不能落到 eleven 段)/ 删除。
 *
 * 底色用浮层皮(#1b1d1f + 12% 边 + 30% 黑投影)的理由见 git 历史,不复述。
 */
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Link } from '@/core/i18n/navigation';
import { OaFolder } from '@/shared/blocks/icons/oa';
import {
  EnhanceIcon,
  TrashIcon,
} from '@/shared/blocks/image-suite/suite-icons';
import type { UserVoiceItem } from '@/shared/models/user-voices';

import { audioToolHrefBySlug } from './data';
import { Switch } from './fields';
import { ChevronRightIcon } from './icons';

import { Pause, Play, X } from 'lucide-react';
function CloseIcon() {
  return (
    <X size={16} aria-hidden />
  );
}

function PlayGlyph({ playing }: { playing: boolean }) {
  return playing ? (
    <Pause size={14} fill="currentColor" strokeWidth={0} aria-hidden />
  ) : (
    <Play size={14} fill="currentColor" strokeWidth={0} aria-hidden />
  );
}

const TABS = ['All', 'Creation', 'Uploads', 'Record'] as const;
type VoiceTab = (typeof TABS)[number];

const MY_VOICE_GRADIENT =
  'linear-gradient(135deg, rgb(196, 129, 247) 0%, rgb(129, 160, 247) 50%, rgb(129, 232, 247) 100%)';

export function VoiceLibraryPanel({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<VoiceTab>('All');
  /**
   * 「Show used voice」:我们不记「用过」这份痕迹,开关暂无可筛的东西 ——
   * 但它仍是真开关(state 真翻转),等使用记录落地就是筛选条件本身。
   */
  const [showUsed, setShowUsed] = useState(false);
  const [voices, setVoices] = useState<UserVoiceItem[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  useEffect(
    () => () => {
      audioRef.current?.pause();
      if (audioRef.current) audioRef.current.src = '';
      audioRef.current = null;
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    fetch('/api/voices')
      .then((res) => res.json())
      .then((payload: { data?: UserVoiceItem[] }) => {
        if (!cancelled) setVoices(payload.data ?? []);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const togglePreview = (voice: UserVoiceItem) => {
    if (!voice.previewUrl) return;
    if (playingId === voice.id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(voice.previewUrl);
    audio.onended = () =>
      setPlayingId((prev) => (prev === voice.id ? null : prev));
    void audio.play().catch(() => setPlayingId(null));
    audioRef.current = audio;
    setPlayingId(voice.id);
  };

  const removeVoice = async (voice: UserVoiceItem) => {
    /* 乐观删除 + 失败回滚:一行音色的删除没有连带资源,回滚成本是零。 */
    setVoices((prev) => prev?.filter((item) => item.id !== voice.id) ?? prev);
    try {
      const res = await fetch('/api/voices', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: voice.id }),
      });
      const payload = (await res.json()) as {
        success?: boolean;
        error?: { message?: string };
      };
      if (!res.ok || !payload.success)
        throw new Error(
          payload.error?.message ?? 'Could not delete this voice.'
        );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not delete this voice.'
      );
      setVoices((prev) => (prev ? [voice, ...prev] : prev));
    }
  };

  /** Creation = 克隆/设计出的;今天用户音色只有这一种来源,两 tab 同集。 */
  const visible =
    voices === null
      ? null
      : tab === 'Uploads' || tab === 'Record'
        ? []
        : voices;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[20px] border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.3)]">
      <div className="flex h-[56px] shrink-0 items-center gap-[8px] px-[19px]">
        <h3 className="min-w-0 flex-1 truncate font-sans text-[16px] leading-[24px] font-semibold text-white">
          My Voice
        </h3>

        <div className="flex shrink-0 items-center gap-[20px]">
          <label className="flex shrink-0 cursor-pointer items-center gap-[8px] text-[13px] leading-[20px] font-medium text-[#b0b4ba]">
            <span>Show used voice</span>
            <Switch
              checked={showUsed}
              onChange={setShowUsed}
              label="Show used voice"
            />
          </label>
          <span
            aria-hidden
            className="h-[20px] w-px shrink-0 bg-[rgba(214,225,255,0.12)]"
          />
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close voice library"
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] !border-0 !bg-transparent text-[#b0b4ba] transition-[color,background-color,transform] duration-150 ease-out hover:!bg-[rgba(221,234,248,0.08)] active:scale-[0.97] active:!bg-[rgba(211,237,248,0.11)]"
        >
          <CloseIcon />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col gap-[12px] px-[12px] pb-[12px]">
          <div className="flex w-fit shrink-0 gap-0.5 rounded-full border border-[rgba(214,225,255,0.02)] bg-[rgba(211,237,248,0.11)] p-0">
            {TABS.map((item) => {
              const activeTab = item === tab;
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={activeTab}
                  onClick={() => setTab(item)}
                  className={`cursor-pointer rounded-full !border-0 px-3 py-2 text-[12px] leading-4 transition-colors ${
                    activeTab
                      ? '!bg-white font-semibold text-[#111113]'
                      : '!bg-transparent font-medium text-[#b0b4ba] hover:text-[#edeef0]'
                  }`}
                >
                  {item}
                </button>
              );
            })}
          </div>

          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col gap-[2px] overflow-y-auto">
              {loadError ? (
                <p className="px-[10px] py-[24px] text-center text-[13px] text-[#696e77]">
                  Couldn&apos;t load your voices — close and reopen to retry.
                </p>
              ) : visible === null ? (
                <p className="px-[10px] py-[24px] text-center text-[13px] text-[#696e77]">
                  Loading…
                </p>
              ) : visible.length > 0 ? (
                visible.map((voice) => (
                  <div
                    key={voice.id}
                    className="group flex w-full shrink-0 items-center gap-3 rounded-[14px] px-[10px] py-[10px] transition hover:!bg-[rgba(211,237,248,0.06)]"
                  >
                    <button
                      type="button"
                      aria-label={
                        playingId === voice.id
                          ? `Pause ${voice.name}`
                          : `Play ${voice.name}`
                      }
                      onClick={() => togglePreview(voice)}
                      className="relative flex size-[40px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[12px] !border-0 text-white"
                      style={{ backgroundImage: MY_VOICE_GRADIENT }}
                    >
                      <span className="flex items-center justify-center rounded-full bg-black/35 p-[6px]">
                        <PlayGlyph playing={playingId === voice.id} />
                      </span>
                    </button>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="truncate text-[14px] leading-[21px] font-semibold text-white">
                        {voice.name}
                      </span>
                      <span className="line-clamp-1 text-[12px] leading-[18px] text-[#696e77]">
                        {voice.sourceTool === 'voice-clone'
                          ? 'cloned voice'
                          : 'designed voice'}
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={`Delete ${voice.name}`}
                      onClick={() => void removeVoice(voice)}
                      className="hidden size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] !border-0 !bg-transparent text-[#696e77] transition-colors group-hover:flex hover:!bg-[rgba(221,234,248,0.08)] hover:text-white [&_svg]:size-4"
                    >
                      <TrashIcon />
                    </button>
                    {/* Use:带着音色去 MiniMax Speech 合成 —— 用户音色是
                        MiniMax 体系,落 eleven 段就是必失败的一单。 */}
                    <Link
                      href={`/suite/create-voice-over/minimax-speech-2-8-hd?voice=${encodeURIComponent(voice.providerVoiceId)}&voiceName=${encodeURIComponent(voice.name)}`}
                      className="flex shrink-0 items-center gap-1 rounded-[10px] bg-[rgba(221,234,248,0.08)] px-[10px] py-[6px] text-[12px] leading-[16px] font-semibold text-white transition-colors hover:bg-[rgba(211,237,248,0.14)]"
                    >
                      Use
                      <ChevronRightIcon size={14} />
                    </Link>
                  </div>
                ))
              ) : (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[16px] py-[24px]">
                  <OaFolder size={108} className="text-[#fb23c2]" />
                  <div className="text-[14px] leading-[20px] text-[#696e77]">
                    Nothing here yet
                  </div>
                  <Link
                    href={audioToolHrefBySlug('voice-clone')}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-[#fb23c2] px-4 py-3 text-sm font-medium whitespace-nowrap text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),inset_0_-3px_6px_rgba(0,0,0,0.22),0_2px_4px_rgba(0,0,0,0.18)] transition-colors hover:bg-[#ed00b5] active:bg-[#ed00b5]"
                  >
                    <span className="flex size-5 shrink-0 items-center justify-center">
                      <EnhanceIcon className="size-5" />
                    </span>
                    <span className="shrink-0 text-center">Go Create</span>
                    <span className="flex size-5 shrink-0 items-center justify-center">
                      <ChevronRightIcon size={20} />
                    </span>
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
