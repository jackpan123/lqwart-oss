'use client';

/**
 * Voice library 浮层 —— voice-over / voice-changer 点 Voice 卡后**整块替换**
 * voice-library-panel 的同一策略,直接换右面板内容)。
 *
 * → tab 行(My Voice | {Eleven|Minimax} library)+ 右端四维筛选下拉(All
 * Accent / All Gender / All Ages / All Use Case)→ 音色行列表(40px 渐变头像
 * 上叠播放钮 + 名字 + 标签胶囊,选中行高亮)。My Voice tab 激活时 tab 胶囊
 * 右侧多一条竖分隔线 + 来源筛选四胶囊(All / Creation / Uploads / Record,
 *
 * 迁移 0042)。**My Voice 的音色全是 MiniMax 体系**,只在 minimax 家族的模型
 * 上可选 —— eleven 家族时列出来但禁用并说明,而不是藏掉(藏掉的结果是用户
 * 以为自己的音色丢了)。
 *
 * ## 试听
 *
 * 单例 Audio(useRef):点一条先停上一条 —— 两条 30s 样音叠着放是灾难。
 * 卸载时停掉并置空 src,别让声音在面板关掉之后继续飘。
 *
 * ## 「Show used voice」开关没有做
 *
 * 拨了没反应的开关比少一颗更糟(假控件纪律)。等有使用记录再补。
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';

import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import type { UserVoiceItem } from '@/shared/models/user-voices';

import { ChevronRightIcon } from './icons';
import {
  distinctValues,
  ELEVEN_LIBRARY_VOICES,
  MINIMAX_LIBRARY_VOICES,
  type LibraryVoice,
} from './voice-data';

import { Pause, Play, X } from 'lucide-react';
/** 工作台侧持有的「已选音色」形状(库音色与 My Voice 共用)。 */
export type PickedVoice = {
  /** Present for an owned, saved My Voice asset. */
  assetId?: string;
  /** 提交给端点的音色值。 */
  id: string;
  name: string;
  meta: string;
  gradient: string;
};

/** 头部关闭 ✕(与 voice-library-panel 同一枚 16px)。 */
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

type FilterKey = 'accent' | 'gender' | 'age' | 'useCases';

const FILTERS: { key: FilterKey; allLabel: string }[] = [
  { key: 'accent', allLabel: 'All Accent' },
  { key: 'gender', allLabel: 'All Gender' },
  { key: 'age', allLabel: 'All Ages' },
  { key: 'useCases', allLabel: 'All Use Case' },
];

/**
 * 浮层,原生 select 在暗色主题下各浏览器渲染不受控)。菜单开着时点别处关闭
 * —— 用一层透明 fixed 背板接住,比全局 mousedown 监听省事且不漏。
 */
function FilterDropdown({
  allLabel,
  options,
  value,
  onChange,
  boundsRef,
}: {
  allLabel: string;
  options: string[];
  value: string | null;
  onChange: (next: string | null) => void;
  /**
   * 裁剪边界(浮层根,`overflow-hidden`):右对齐的菜单会探出它的左沿时改成
   * 左对齐。不给就永远右对齐(此前的行为)。
   */
  boundsRef?: RefObject<HTMLElement | null>;
}) {
  const formCopy = useSharedFormCopy();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  /**
   * 根之外」时改成左对齐(`left-0`)。
   *
   * 2026-09-02 批⑩审查抓出:Ori 聊天列的宿主缺省只有 480px 宽(SuiteShell 左栏,
   * 拖到 400 也一样),tab 行折行、筛选组落到第二行**行首**,第一枚 All Accent
   * 的菜单(min-w 150)有 ~50px 探出浮层根左沿,被浮层根 + 上面两层
   * overflow-hidden 祖先一起裁掉,「American」只剩「rican」—— 仓里第四次栽
   * 「浮层被祖先裁掉且不报错」。工作台右栏够宽,永远量不到越界,行为不变。
   *
   * 量的是**按钮右沿 − 菜单宽 < 边界左沿**(与当前对齐无关),所以关掉再开也
   * 按当下几何从头判,不会记住上一次的翻转。
   */
  const [align, setAlign] = useState<'right' | 'left'>('right');
  useLayoutEffect(() => {
    if (!open) return;
    const button = buttonRef.current;
    const menu = menuRef.current;
    const bounds = boundsRef?.current;
    if (!button || !menu || !bounds) return;
    const menuWidth = menu.getBoundingClientRect().width;
    const clipped =
      button.getBoundingClientRect().right - menuWidth <
      bounds.getBoundingClientRect().left;
    // 「渲染 → 量 → 再渲染」就是定位本体(菜单宽只有渲出来才量得到);layout
    // effect 在绘制前跑完,用户看不到中间态 —— 与 image-suite/
    // asset-anchored-popover.tsx 同一条理由、同一处 inline disable。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAlign(clipped ? 'left' : 'right');
  }, [open, boundsRef]);
  return (
    <div className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`flex cursor-pointer items-center gap-1 rounded-[8px] !border-0 !bg-transparent px-[6px] py-[4px] text-[12px] leading-[16px] font-medium transition-colors hover:text-white ${
          value ? 'text-white' : 'text-[#b0b4ba]'
        }`}
      >
        <span className="max-w-[110px] truncate">
          {formCopy(value ?? allLabel)}
        </span>
        <svg
          width={10}
          height={10}
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden
          className={open ? 'rotate-180' : ''}
        >
          <path d="M12 15.5 5.5 9h13z" />
        </svg>
      </button>
      {open ? (
        <>
          <button
            type="button"
            aria-label={formCopy('Close filter')}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[5] cursor-default !border-0 !bg-transparent"
          />
          <div
            ref={menuRef}
            className={`absolute top-full ${align === 'left' ? 'left-0' : 'right-0'} z-[6] mt-1 max-h-[260px] min-w-[150px] overflow-y-auto rounded-[12px] border border-[rgba(214,225,255,0.12)] bg-[#232527] p-[4px] shadow-[0px_8px_40px_0px_rgba(0,0,0,0.45)]`}
          >
            {[null, ...options].map((option) => {
              const active = option === value;
              return (
                <button
                  key={option ?? '__all'}
                  type="button"
                  onClick={() => {
                    onChange(option);
                    setOpen(false);
                  }}
                  className={`flex w-full cursor-pointer items-center rounded-[8px] !border-0 px-[10px] py-[7px] text-left text-[12px] leading-[16px] transition-colors ${
                    active
                      ? '!bg-[rgba(211,237,248,0.11)] text-white'
                      : '!bg-transparent text-[#b0b4ba] hover:!bg-[rgba(221,234,248,0.08)] hover:text-white'
                  }`}
                >
                  {formCopy(option ?? allLabel)}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}

function VoiceRow({
  name,
  tags,
  gradient,
  selected,
  disabled = false,
  playing,
  onPlay,
  onSelect,
  trailing,
}: {
  name: string;
  tags: string[];
  gradient: string;
  selected: boolean;
  disabled?: boolean;
  playing: boolean;
  onPlay: () => void;
  onSelect: () => void;
  trailing?: React.ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div
      className={`flex w-full shrink-0 items-center gap-3 rounded-[14px] px-[10px] py-[10px] transition ${
        selected
          ? '!bg-[rgba(251,35,194,0.12)]'
          : 'hover:!bg-[rgba(211,237,248,0.06)]'
      } ${disabled ? 'opacity-45' : ''}`}
    >
      <button
        type="button"
        aria-label={`${formCopy(playing ? 'Pause' : 'Play')} ${name} ${formCopy('preview')}`}
        onClick={onPlay}
        className="group relative flex size-[40px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[12px] !border-0 text-white"
        style={{ backgroundImage: gradient }}
      >
        <span className="flex items-center justify-center rounded-full bg-black/35 p-[6px] transition group-hover:bg-black/55">
          <PlayGlyph playing={playing} />
        </span>
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onSelect}
        className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-[6px] !border-0 !bg-transparent p-0 text-left disabled:cursor-not-allowed"
      >
        <span className="max-w-full truncate text-[14px] leading-[20px] font-semibold text-white">
          {name}
        </span>
        {tags.length > 0 ? (
          <span className="flex max-w-full flex-wrap gap-[4px]">
            {tags.map((tag) => (
              <span
                key={tag}
                className="rounded-[6px] bg-[rgba(221,234,248,0.08)] px-[6px] py-[2px] text-[11px] leading-[14px] font-medium text-[#b0b4ba]"
              >
                {formCopy(tag)}
              </span>
            ))}
          </span>
        ) : null}
      </button>
      {trailing}
      {selected ? (
        <span className="shrink-0 text-[12px] leading-[18px] font-semibold text-[#fb23c2]">
          {formCopy('Selected')}
        </span>
      ) : null}
    </div>
  );
}

export function VoiceLibraryOverlay({
  family,
  selectedId,
  onSelect,
  onClose,
}: {
  /** 决定库 tab 的数据源与 My Voice 是否可选(用户音色全是 MiniMax 体系)。 */
  family: 'eleven' | 'minimax';
  selectedId: string;
  onSelect: (voice: PickedVoice) => void;
  onClose: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const libraryLabel =
    family === 'eleven' ? 'Eleven library' : 'Minimax library';
  const libraryVoices =
    family === 'eleven' ? ELEVEN_LIBRARY_VOICES : MINIMAX_LIBRARY_VOICES;

  const [tab, setTab] = useState<'mine' | 'library'>('library');
  const [filters, setFilters] = useState<Record<FilterKey, string | null>>({
    accent: null,
    gender: null,
    age: null,
    useCases: null,
  });
  /**
   * All / Creation / Uploads / Record)。我们今天只有 Creation 一类真数据
   * `filterToOrigins` 的分类同);Uploads / Record 两类来源还没有 ——
   */
  const [mineOrigin, setMineOrigin] = useState<
    'all' | 'creation' | 'upload' | 'record'
  >('all');
  const [mine, setMine] = useState<UserVoiceItem[] | null>(null);
  const [mineError, setMineError] = useState(false);
  /** 浮层根(`overflow-hidden`)—— 筛选菜单据此判要不要改左对齐,见 FilterDropdown。 */
  const rootRef = useRef<HTMLDivElement>(null);

  /** 单例试听。playingId 同时标行(库 id 与 My Voice 行 id 不会撞:体系不同)。 */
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

  /* My Voice 惰性拉取:切进 tab 才 fetch,库 tab 不为它买单。 */
  useEffect(() => {
    if (tab !== 'mine' || mine !== null) return;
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
  }, [tab, mine]);

  const options = useMemo(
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

  const pickLibrary = (voice: LibraryVoice) => {
    onSelect({
      id: voice.id,
      name: voice.name,
      meta: voice.meta,
      gradient: voice.gradient,
    });
  };

  const mineUsable = family === 'minimax';

  /**
   * 来源筛选后的 My Voice 列表。Creation = 克隆 + 设计音(今天的全部两类
   * sourceTool);Uploads / Record 两类我们没有对应来源,恒空 —— 与「摆四颗
   * 胶囊」不矛盾:筛选是真的,只是那两格暂时没货。
   */
  const mineVisible = useMemo(() => {
    if (!mine || mineOrigin === 'all') return mine;
    if (mineOrigin === 'creation')
      return mine.filter(
        (voice) =>
          voice.sourceTool === 'voice-clone' ||
          voice.sourceTool === 'design-voice'
      );
    return [];
  }, [mine, mineOrigin]);

  return (
    <div
      ref={rootRef}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[20px] border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.3)]"
    >
      <div className="flex h-[56px] shrink-0 items-center gap-[8px] px-[19px]">
        <h3 className="min-w-0 flex-1 truncate font-sans text-[16px] leading-[24px] font-semibold text-white">
          {formCopy('Voice library')}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label={formCopy('Close voice library')}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] !border-0 !bg-transparent text-[#b0b4ba] transition-colors hover:!bg-[rgba(221,234,248,0.08)]"
        >
          <CloseIcon />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-[12px] px-[12px] pb-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* 左组:tab 胶囊 +(My Voice 激活时)竖分隔线 + 来源筛选 chips ——
              里,chips 不挤到 justify-between 的右端去。 */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex w-fit shrink-0 gap-0.5 rounded-full border border-[rgba(214,225,255,0.02)] bg-[rgba(211,237,248,0.11)] p-0">
              {(
                [
                  { key: 'mine', label: 'My Voice' },
                  { key: 'library', label: libraryLabel },
                ] as const
              ).map((item) => {
                const active = item.key === tab;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTab(item.key)}
                    className={`cursor-pointer rounded-full !border-0 px-3 py-2 text-[12px] leading-4 whitespace-nowrap transition-colors ${
                      active
                        ? '!bg-white font-semibold text-[#111113]'
                        : '!bg-transparent font-medium text-[#b0b4ba] hover:text-[#edeef0]'
                    }`}
                  >
                    {formCopy(item.label)}
                  </button>
                );
              })}
            </div>
            {tab === 'mine' ? (
              <>
                <div className="hidden shrink-0 items-center px-2 md:flex">
                  <div className="h-3 w-px bg-[rgba(214,225,255,0.12)]" />
                </div>
                <div
                  role="tablist"
                  aria-label={formCopy('Voice library filters')}
                  className="flex flex-nowrap items-center gap-0"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'creation', label: 'Creation' },
                      { id: 'upload', label: 'Uploads' },
                      { id: 'record', label: 'Record' },
                    ] as const
                  ).map((origin) => {
                    const active = origin.id === mineOrigin;
                    return (
                      <button
                        key={origin.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setMineOrigin(origin.id)}
                        className={`flex cursor-pointer items-center justify-center rounded-[64px] !border-0 px-[12px] py-[8px] text-[12px] leading-[16px] font-semibold tracking-[0.05px] whitespace-nowrap transition-colors ${
                          active
                            ? '!bg-[rgba(221,234,248,0.08)] text-[#edeef0]'
                            : '!bg-transparent text-[#696e77] hover:opacity-80'
                        }`}
                      >
                        {formCopy(origin.label)}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
          </div>
          {tab === 'library' ? (
            <div className="flex shrink-0 items-center gap-[2px]">
              {FILTERS.map((filter) => (
                <FilterDropdown
                  key={filter.key}
                  allLabel={filter.allLabel}
                  options={options[filter.key]}
                  value={filters[filter.key]}
                  boundsRef={rootRef}
                  onChange={(next) =>
                    setFilters((prev) => ({ ...prev, [filter.key]: next }))
                  }
                />
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-[2px] overflow-y-auto">
          {tab === 'library' ? (
            visible.length > 0 ? (
              visible.map((voice) => (
                <VoiceRow
                  key={voice.id}
                  name={voice.name}
                  tags={voice.tags}
                  gradient={voice.gradient}
                  selected={voice.id === selectedId}
                  playing={playingId === voice.id}
                  onPlay={() =>
                    togglePreview(voice.id, voice.previewUrl || null)
                  }
                  onSelect={() => pickLibrary(voice)}
                />
              ))
            ) : (
              <p className="px-[10px] py-[24px] text-center text-[13px] text-[#696e77]">
                {formCopy('No voices match these filters.')}
              </p>
            )
          ) : mineError ? (
            <p className="px-[10px] py-[24px] text-center text-[13px] text-[#696e77]">
              {formCopy(
                "Couldn't load your voices — close and reopen to retry."
              )}
            </p>
          ) : mine === null ? (
            <p className="px-[10px] py-[24px] text-center text-[13px] text-[#696e77]">
              {formCopy('Loading your voices…')}
            </p>
          ) : mine.length === 0 ? (
            <div className="flex flex-col items-center gap-[8px] px-[10px] py-[32px] text-center">
              <p className="text-[14px] leading-[20px] text-[#696e77]">
                {formCopy('Nothing here yet')}
              </p>
              <p className="text-[12px] leading-[18px] text-[#696e77]">
                {formCopy(
                  'Clone a voice or design one from the Audio page — saved voices land here.'
                )}
              </p>
            </div>
          ) : !mineVisible || mineVisible.length === 0 ? (
            /* 有音色但当前来源类目筛空(Uploads / Record 两类今天必然走到
               对「筛空」的如实陈述,不是引导语。 */
            <p className="px-[10px] py-[24px] text-center text-[13px] text-[#696e77]">
              {formCopy('No voices in this category yet.')}
            </p>
          ) : (
            <>
              {!mineUsable ? (
                <p className="px-[10px] pb-[6px] text-[12px] leading-[18px] text-[#696e77]">
                  {formCopy(
                    'Your voices are MiniMax voices — switch the audio model to MiniMax Speech to use them.'
                  )}
                </p>
              ) : null}
              {mineVisible.map((voice) => (
                <VoiceRow
                  key={voice.id}
                  name={voice.name}
                  tags={[
                    voice.sourceTool === 'voice-clone' ? 'Cloned' : 'Designed',
                  ]}
                  gradient="linear-gradient(135deg, rgb(196, 129, 247) 0%, rgb(129, 160, 247) 50%, rgb(129, 232, 247) 100%)"
                  selected={voice.providerVoiceId === selectedId}
                  disabled={!mineUsable}
                  playing={playingId === voice.id}
                  onPlay={() => togglePreview(voice.id, voice.previewUrl)}
                  onSelect={() =>
                    onSelect({
                      id: voice.providerVoiceId,
                      assetId: voice.id,
                      name: voice.name,
                      meta:
                        voice.sourceTool === 'voice-clone'
                          ? 'cloned voice'
                          : 'designed voice',
                      gradient:
                        'linear-gradient(135deg, rgb(196, 129, 247) 0%, rgb(129, 160, 247) 50%, rgb(129, 232, 247) 100%)',
                    })
                  }
                  trailing={
                    <span className="mr-1 shrink-0 text-[#696e77]">
                      <ChevronRightIcon size={16} />
                    </span>
                  }
                />
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
