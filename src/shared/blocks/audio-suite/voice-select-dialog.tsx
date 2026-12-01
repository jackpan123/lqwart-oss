'use client';

/**
 * 「Pick your character's voice」弹窗 —— Character 系三处(候选定稿 / Start
 * from image / Edit Character)共用的音色选择器,取代旧 VoicePickerDialog
 * (24 条硬编码名录,08-19 记为遗留清理债)。
 *
 * - tab 胶囊 = My Voice | {Eleven|Minimax} library ⌄(library 胶囊自带下拉
 *   切换双库;两库都可选 —— 角色绑音色只存 id+name 快照,消费端各自判体系);
 * - library 态右端四维筛选(All Accent / All Gender / All Ages / All Use
 *   Case),数据 = voice-data.ts 双库静态表(Eleven 40 / MiniMax 332);
 * - My Voice 态 = 子 tab All/Creation/Uploads/Record + Create new Voice 行
 *   (跳 /suite/voice-clone)+ GET /api/voices;Creation=design-voice、
 *   分类),不摆假上传控件;
 *
 * ⚠️ 弹层内不放 fixed 后代(Radix DialogContent 带 translate,fixed 会被
 * 收进它的坐标系 —— #173 现场)。下拉菜单一律 absolute + 一层 absolute
 * inset-0 的透明背板收外点。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Pause,
  Play,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type { UserVoiceItem } from '@/shared/models/user-voices';

import { ElevenLabsMarkIcon } from './icons';
import {
  distinctValues,
  ELEVEN_LIBRARY_VOICES,
  MINIMAX_LIBRARY_VOICES,
  type LibraryVoice,
} from './voice-data';
import type { PickedVoice } from './voice-library-overlay';

/** My Voice 行的渐变头像(与 voice-library-overlay 同一款)。 */
const MINE_GRADIENT =
  'linear-gradient(135deg, rgb(196, 129, 247) 0%, rgb(129, 160, 247) 50%, rgb(129, 232, 247) 100%)';

type Family = 'eleven' | 'minimax';
type FilterKey = 'accent' | 'gender' | 'age' | 'useCases';
type MineTab = 'all' | 'creation' | 'uploads' | 'record';
type OpenMenu = 'library' | FilterKey | null;

const FILTERS: { key: FilterKey; allLabel: string }[] = [
  { key: 'accent', allLabel: 'All Accent' },
  { key: 'gender', allLabel: 'All Gender' },
  { key: 'age', allLabel: 'All Ages' },
  { key: 'useCases', allLabel: 'All Use Case' },
];

const MINE_TABS: { key: MineTab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'creation', label: 'Creation' },
  { key: 'uploads', label: 'Uploads' },
  { key: 'record', label: 'Record' },
];

function PlayGlyph({ playing }: { playing: boolean }) {
  return playing ? (
    <Pause size={14} fill="currentColor" strokeWidth={0} aria-hidden />
  ) : (
    <Play size={14} fill="currentColor" strokeWidth={0} aria-hidden />
  );
}

function FamilyGlyph({ family, size = 13 }: { family: Family; size?: number }) {
  return family === 'eleven' ? (
    <ElevenLabsMarkIcon size={size} />
  ) : (
    <Sparkles size={size} />
  );
}

/** 音色行:渐变头像上叠播放钮(试听与选中分开两个点击目标)。 */
function VoiceCardRow({
  name,
  tags,
  gradient,
  selected,
  playing,
  onPlay,
  onSelect,
}: {
  name: string;
  tags: string[];
  gradient: string;
  selected: boolean;
  playing: boolean;
  onPlay: () => void;
  onSelect: () => void;
}) {
  return (
    <div
      className={`flex w-full shrink-0 items-center gap-3 rounded-[12px] px-[10px] py-[9px] transition ${
        selected
          ? 'bg-[rgba(251,35,194,0.12)]'
          : 'bg-[rgba(221,234,248,0.04)] hover:bg-[rgba(221,234,248,0.08)]'
      }`}
    >
      <button
        type="button"
        aria-label={playing ? `Pause ${name} preview` : `Play ${name} preview`}
        onClick={onPlay}
        className="group relative flex size-[38px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[11px] text-white"
        style={{ backgroundImage: gradient }}
      >
        <span className="flex items-center justify-center rounded-full bg-black/35 p-[5px] transition group-hover:bg-black/55">
          <PlayGlyph playing={playing} />
        </span>
      </button>
      <button
        type="button"
        onClick={onSelect}
        className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-[5px] text-left"
      >
        <span className="max-w-full truncate text-[13px] leading-[18px] font-semibold text-white">
          {name}
        </span>
        {tags.length > 0 && (
          <span className="flex max-w-full flex-wrap gap-[4px]">
            {tags.map((tag) => (
              <span
                key={tag}
                className="rounded-[6px] bg-[rgba(221,234,248,0.08)] px-[6px] py-[2px] text-[10px] leading-[14px] font-medium text-[#b0b4ba]"
              >
                {tag}
              </span>
            ))}
          </span>
        )}
      </button>
      {selected && (
        <span className="shrink-0 pr-1 text-[12px] font-semibold text-[#fb23c2]">
          <Check size={14} />
        </span>
      )}
    </div>
  );
}

export function VoiceSelectDialog({
  open,
  selectedId,
  onSelect,
  onClose,
}: {
  open: boolean;
  /** 宿主已存的音色 id(重开时据此恢复高亮;查不到就无预选)。 */
  selectedId: string;
  onSelect: (voice: PickedVoice) => void;
  onClose: () => void;
}) {
  const [family, setFamily] = useState<Family>('eleven');
  const [tab, setTab] = useState<'mine' | 'library'>('library');
  const [mineTab, setMineTab] = useState<MineTab>('all');
  const [menu, setMenu] = useState<OpenMenu>(null);
  const [filters, setFilters] = useState<Record<FilterKey, string | null>>({
    accent: null,
    gender: null,
    age: null,
    useCases: null,
  });
  const [pending, setPending] = useState<PickedVoice | null>(null);
  const [mine, setMine] = useState<UserVoiceItem[] | null>(null);
  const [mineError, setMineError] = useState(false);

  /* 重开时按宿主已存 id 恢复预选(render 期 seed,与 FinalizeDialog 同纪律)。 */
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setMenu(null);
      const found =
        ELEVEN_LIBRARY_VOICES.find((voice) => voice.id === selectedId) ??
        MINIMAX_LIBRARY_VOICES.find((voice) => voice.id === selectedId);
      setPending(
        found
          ? {
              id: found.id,
              name: found.name,
              meta: found.meta,
              gradient: found.gradient,
            }
          : null
      );
      if (found && MINIMAX_LIBRARY_VOICES.includes(found)) setFamily('minimax');
    }
  }

  /** 单例试听:点新的先停旧的;弹窗关掉时声音必须跟着停。 */
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  useEffect(() => {
    if (open) return;
    audioRef.current?.pause();
    if (audioRef.current) audioRef.current.src = '';
    audioRef.current = null;
    setPlayingId(null);
  }, [open]);
  useEffect(
    () => () => {
      audioRef.current?.pause();
      if (audioRef.current) audioRef.current.src = '';
      audioRef.current = null;
    },
    []
  );

  const togglePreview = (id: string, url: string | null) => {
    if (!url) return;
    if (playingId === id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(url);
    audio.onended = () => setPlayingId((prev) => (prev === id ? null : prev));
    audio.onerror = () => setPlayingId((prev) => (prev === id ? null : prev));
    void audio.play().catch(() => setPlayingId(null));
    audioRef.current = audio;
    setPlayingId(id);
  };

  /* My Voice 惰性拉取:切进 tab 才 fetch。 */
  useEffect(() => {
    if (!open || tab !== 'mine' || mine !== null) return;
    let cancelled = false;
    fetch('/api/voices')
      .then((res) => res.json())
      .then((payload: { data?: UserVoiceItem[] }) => {
        if (!cancelled) setMine(payload.data ?? []);
      })
      .catch(() => {
        if (!cancelled) setMineError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, mine]);

  const libraryVoices =
    family === 'eleven' ? ELEVEN_LIBRARY_VOICES : MINIMAX_LIBRARY_VOICES;
  const libraryLabel =
    family === 'eleven' ? 'Eleven library' : 'Minimax library';

  const filterOptions = useMemo(
    () => ({
      accent: distinctValues(libraryVoices, 'accent'),
      gender: distinctValues(libraryVoices, 'gender'),
      age: distinctValues(libraryVoices, 'age'),
      useCases: distinctValues(libraryVoices, 'useCases'),
    }),
    [libraryVoices]
  );

  const visible = useMemo(
    () =>
      libraryVoices.filter((voice) => {
        if (filters.accent && voice.accent !== filters.accent) return false;
        if (filters.gender && voice.gender !== filters.gender) return false;
        if (filters.age && voice.age !== filters.age) return false;
        if (filters.useCases && !voice.useCases.includes(filters.useCases))
          return false;
        return true;
      }),
    [libraryVoices, filters]
  );

  const mineVisible = useMemo(() => {
    if (mine === null) return null;
    if (mineTab === 'all') return mine;
    if (mineTab === 'creation')
      return mine.filter((voice) => voice.sourceTool === 'design-voice');
    if (mineTab === 'uploads')
      return mine.filter((voice) => voice.sourceTool === 'voice-clone');
    return []; // record:没有录音通道,恒空态。
  }, [mine, mineTab]);

  const pickLibrary = (voice: LibraryVoice) =>
    setPending({
      id: voice.id,
      name: voice.name,
      meta: voice.meta,
      gradient: voice.gradient,
    });

  const switchFamily = (next: Family) => {
    setMenu(null);
    setTab('library');
    if (next === family) return;
    setFamily(next);
    setFilters({ accent: null, gender: null, age: null, useCases: null });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-testid="voice-select-dialog"
        className="relative max-w-[640px] gap-0 !rounded-[16px] !border !border-[rgba(214,225,255,0.1)] !bg-[#1e2022] p-5 text-[#edeef0] sm:max-w-[640px]"
      >
        <div className="flex items-center justify-between">
          <DialogTitle className="text-[15px] leading-[22px] font-bold text-white">
            Pick your character&apos;s voice
          </DialogTitle>
          <button
            type="button"
            aria-label="Close voice picker"
            onClick={onClose}
            className="flex size-7 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <X size={15} />
          </button>
        </div>
        <DialogDescription className="sr-only">
          Choose a voice from the libraries or your saved voices.
        </DialogDescription>

        {/* 任一下拉开着时的透明背板(absolute,收弹窗内的外点)。 */}
        {menu && (
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMenu(null)}
            className="absolute inset-0 z-[5] cursor-default"
          />
        )}

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex w-fit shrink-0 items-center gap-0.5 rounded-full bg-[rgba(211,237,248,0.1)] p-0.5">
              <button
                type="button"
                aria-pressed={tab === 'mine'}
                data-testid="voice-select-tab-mine"
                onClick={() => {
                  setTab('mine');
                  setMenu(null);
                }}
                className={`cursor-pointer rounded-full px-3 py-1.5 text-[12px] leading-4 whitespace-nowrap transition-colors ${
                  tab === 'mine'
                    ? 'bg-white font-semibold text-[#111113]'
                    : 'font-medium text-[#b0b4ba] hover:text-white'
                }`}
              >
                My Voice
              </button>
              <div className="relative">
                <button
                  type="button"
                  aria-pressed={tab === 'library'}
                  aria-haspopup="menu"
                  aria-expanded={menu === 'library'}
                  data-testid="voice-select-tab-library"
                  onClick={() => {
                    if (tab !== 'library') {
                      setTab('library');
                      setMenu(null);
                      return;
                    }
                    setMenu((current) =>
                      current === 'library' ? null : 'library'
                    );
                  }}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] leading-4 whitespace-nowrap transition-colors ${
                    tab === 'library'
                      ? 'bg-white font-semibold text-[#111113]'
                      : 'font-medium text-[#b0b4ba] hover:text-white'
                  }`}
                >
                  <FamilyGlyph family={family} />
                  {libraryLabel}
                  <ChevronDown size={11} />
                </button>
                {menu === 'library' && (
                  <div className="absolute top-full left-0 z-[6] mt-1.5 min-w-[176px] rounded-[12px] border border-[rgba(214,225,255,0.12)] bg-[#232527] p-1 shadow-[0px_8px_40px_0px_rgba(0,0,0,0.45)]">
                    {(['eleven', 'minimax'] as const).map((entry) => (
                      <button
                        key={entry}
                        type="button"
                        onClick={() => switchFamily(entry)}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12px] text-[#edeef0] transition-colors hover:bg-[rgba(221,234,248,0.08)]"
                      >
                        <FamilyGlyph family={entry} />
                        {entry === 'eleven'
                          ? 'Eleven library'
                          : 'Minimax library'}
                        {entry === family && (
                          <Check size={13} className="ml-auto text-white" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {tab === 'mine' && (
              <>
                <span aria-hidden className="h-4 w-px bg-white/[0.12]" />
                <div className="flex items-center gap-0.5">
                  {MINE_TABS.map((entry) => (
                    <button
                      key={entry.key}
                      type="button"
                      aria-pressed={mineTab === entry.key}
                      onClick={() => setMineTab(entry.key)}
                      className={`cursor-pointer rounded-full px-2.5 py-1.5 text-[12px] leading-4 transition-colors ${
                        mineTab === entry.key
                          ? 'font-semibold text-white'
                          : 'font-medium text-[#8a8f96] hover:text-white'
                      }`}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* library 态:四维筛选下拉。 */}
          {tab === 'library' && (
            <div className="flex shrink-0 items-center gap-[2px]">
              {FILTERS.map((filter) => (
                <div key={filter.key} className="relative shrink-0">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={menu === filter.key}
                    onClick={() =>
                      setMenu((current) =>
                        current === filter.key ? null : filter.key
                      )
                    }
                    className={`flex cursor-pointer items-center gap-1 rounded-[8px] px-[6px] py-[4px] text-[12px] leading-[16px] font-medium transition-colors hover:text-white ${
                      filters[filter.key] ? 'text-white' : 'text-[#b0b4ba]'
                    }`}
                  >
                    <span className="max-w-[92px] truncate">
                      {filters[filter.key] ?? filter.allLabel}
                    </span>
                    <ChevronDown
                      size={10}
                      className={menu === filter.key ? 'rotate-180' : ''}
                    />
                  </button>
                  {menu === filter.key && (
                    <div className="absolute top-full right-0 z-[6] mt-1 max-h-[240px] min-w-[150px] overflow-y-auto rounded-[12px] border border-[rgba(214,225,255,0.12)] bg-[#232527] p-[4px] shadow-[0px_8px_40px_0px_rgba(0,0,0,0.45)]">
                      {[null, ...filterOptions[filter.key]].map((option) => {
                        const active = option === filters[filter.key];
                        return (
                          <button
                            key={option ?? '__all'}
                            type="button"
                            onClick={() => {
                              setFilters((prev) => ({
                                ...prev,
                                [filter.key]: option,
                              }));
                              setMenu(null);
                            }}
                            className={`flex w-full cursor-pointer items-center rounded-[8px] px-[10px] py-[7px] text-left text-[12px] leading-[16px] transition-colors ${
                              active
                                ? 'bg-[rgba(211,237,248,0.11)] text-white'
                                : 'text-[#b0b4ba] hover:bg-[rgba(221,234,248,0.08)] hover:text-white'
                            }`}
                          >
                            {option ?? filter.allLabel}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 列表区固定高:切 tab / 筛选时弹窗不跳尺寸。 */}
        <div className="mt-3 flex h-[352px] flex-col gap-[4px] overflow-y-auto">
          {tab === 'library' ? (
            visible.length > 0 ? (
              visible.map((voice) => (
                <VoiceCardRow
                  key={voice.id}
                  name={voice.name}
                  tags={voice.tags}
                  gradient={voice.gradient}
                  selected={pending?.id === voice.id}
                  playing={playingId === voice.id}
                  onPlay={() =>
                    togglePreview(voice.id, voice.previewUrl || null)
                  }
                  onSelect={() => pickLibrary(voice)}
                />
              ))
            ) : (
              <p className="px-[10px] py-[24px] text-center text-[13px] text-[#696e77]">
                No voices match these filters.
              </p>
            )
          ) : (
            <>
              {/* Create new Voice:跳 voice-clone 面克隆自己的音色。 */}
              <Link
                href="/suite/voice-clone"
                data-testid="voice-select-create-new"
                className="flex w-full shrink-0 items-center gap-3 rounded-[12px] bg-[rgba(221,234,248,0.04)] px-[10px] py-[10px] transition-colors hover:bg-[rgba(221,234,248,0.08)]"
              >
                <span className="flex size-[38px] shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[#b0b4ba]">
                  <Plus size={16} />
                </span>
                <span className="text-[13px] leading-[18px] font-semibold text-white">
                  Create new Voice
                </span>
              </Link>

              {mineError ? (
                <p className="px-[10px] py-[24px] text-center text-[13px] text-[#696e77]">
                  Couldn&apos;t load your voices — close and reopen to retry.
                </p>
              ) : mineVisible === null ? (
                <p className="px-[10px] py-[24px] text-center text-[13px] text-[#696e77]">
                  Loading your voices…
                </p>
              ) : mineVisible.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-[8px] px-[10px] pb-[48px] text-center">
                  <p className="text-[14px] leading-[20px] font-semibold text-white">
                    No saved voices yet
                  </p>
                  <p className="max-w-[300px] text-[12px] leading-[18px] text-[#8a8f96]">
                    Tap &quot;Create new Voice&quot; to clone your own voice and
                    reuse it across characters.
                  </p>
                </div>
              ) : (
                mineVisible.map((voice) => (
                  <VoiceCardRow
                    key={voice.id}
                    name={voice.name}
                    tags={[
                      voice.sourceTool === 'voice-clone'
                        ? 'Cloned'
                        : 'Designed',
                    ]}
                    gradient={MINE_GRADIENT}
                    selected={pending?.id === voice.providerVoiceId}
                    playing={playingId === voice.id}
                    onPlay={() => togglePreview(voice.id, voice.previewUrl)}
                    onSelect={() =>
                      setPending({
                        id: voice.providerVoiceId,
                        assetId: voice.id,
                        name: voice.name,
                        meta:
                          voice.sourceTool === 'voice-clone'
                            ? 'cloned voice'
                            : 'designed voice',
                        gradient: MINE_GRADIENT,
                      })
                    }
                  />
                ))
              )}
            </>
          )}
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            data-testid="voice-select-confirm"
            disabled={!pending}
            onClick={() => {
              if (!pending) return;
              onSelect(pending);
              onClose();
            }}
            className="h-10 cursor-pointer rounded-[10px] bg-white px-5 text-[13px] font-semibold text-[#111113] transition-all hover:brightness-90 disabled:cursor-default disabled:bg-[#33363a] disabled:text-[#8a8f96]"
          >
            Confirm
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
