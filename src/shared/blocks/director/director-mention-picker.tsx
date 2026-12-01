'use client';

/**
 * 396×340 毛玻璃面板,四 tab —— Character&World / Shots / Assets / Scenes。
 * Shots/Scenes/Assets 全部从 board/clips 派生零请求(素材抽屉同一套数据观);
 * Character&World 懒取**两条**源各一次(全局角色库 + 本片实体池)——
 * 为什么必须是两条见 `merged` 的头注(0078 把本片锚点从全局库里排掉了,
 * 只连全局那一条等于在本片的编辑器里 @ 不到本片的主角)。
 *
 * 1. **实时过滤** —— 打 `@ali` 列表跟着筛;空态文案带查询串;
 * 2. **键盘全通** —— ←→ 换 tab、↑↓ 换行、Enter/Tab 选中、Esc 关,行会
 *    `scrollIntoView({block:'nearest'})`;
 * 3. **分节** —— Assets 下多一节 Captions;Character&World 拆成
 *    Characters / Locations / Objects 三节(此前是一张平铺列表)。
 * 另外默认 tab 落在**第一个有内容的** tab(此前硬写 'scene',新故事打开
 * 就是一句空态)。
 *
 * ≥420px 装得下 396 宽,不会被 overflow 裁 —— #179 浮层纪律自查过)。
 */
import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import Image from 'next/image';
import { Clapperboard, Film, Mic, Music, Type } from 'lucide-react';

import type { AgentMentionPickerHandle } from '@/shared/blocks/agent-chat/composer';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import type {
  DirectorBoard,
  DirectorChatReference,
  DirectorClip,
} from '@/shared/contracts/director';

import { shotThumbUrl } from './shot-media';

const TABS = [
  { key: 'entity', label: 'Character&World' },
  { key: 'shot', label: 'Shots' },
  { key: 'asset', label: 'Assets' },
  { key: 'scene', label: 'Scenes' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

/** tab 的单数名 —— 查询态空文案 `No {…} matches "@x"` 用它。 */
const TAB_NOUN: Record<TabKey, string> = {
  entity: 'characters or worlds',
  shot: 'shots',
  asset: 'assets',
  scene: 'scenes',
};

interface PickerRow {
  ref: DirectorChatReference;
  title: string;
  thumb?: string | null;
  icon?: typeof Film;
}

/** 列表项:分节标题不可选,只有 row 参与键盘导航。 */
type PickerEntry =
  | { kind: 'section'; label: string }
  | { kind: 'row'; row: PickerRow };

function Row({
  row,
  active,
  index,
  onPick,
}: {
  row: PickerRow;
  active: boolean;
  index: number;
  onPick: () => void;
}) {
  const Icon = row.icon ?? Film;
  return (
    <button
      type="button"
      data-mention-row={index}
      /* mousedown 不夺编辑器焦点(点选后还要往文档里插 pill)。 */
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPick}
      className={`flex w-full cursor-pointer items-center gap-3 rounded-[10px] px-2 py-1.5 text-left transition-colors ${
        active ? 'bg-white/[0.1]' : 'hover:bg-white/[0.06]'
      }`}
    >
      <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-white/[0.06] text-[#b0b4ba]">
        {row.thumb ? (
          <Image
            src={row.thumb}
            alt=""
            width={32}
            height={32}
            unoptimized
            className="size-full object-cover"
          />
        ) : (
          <Icon size={14} />
        )}
      </span>
      <span className="min-w-0 truncate text-[13px] text-[#edeef0]">
        {row.title}
      </span>
    </button>
  );
}

/**
 * 取一条实体列表。**回 null = 这一路取不到**(网络抖动 / 未登录 / story 不
 * 存在都归一到这一个值):两条源各自记账,一路挂了另一路照常出货 —— 角色少
 * 几个,比整个面板报「加载失败」强。
 */
async function fetchEntityList(url: string): Promise<CreativeEntity[] | null> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    const payload = (await res.json()) as {
      success?: boolean;
      data?: { entities?: CreativeEntity[] };
    };
    if (!payload.success || !payload.data?.entities) return null;
    return payload.data.entities;
  } catch {
    return null;
  }
}

export function DirectorMentionPicker({
  board,
  clips,
  query = '',
  handleRef,
  onPick,
  onClose,
  triggerRef,
  initialTab,
}: {
  board: DirectorBoard | null;
  clips: DirectorClip[];
  /** '@' 之后打进去的串(不含 @)—— 列表按它实时过滤。 */
  query?: string;
  /** 键盘句柄:composer 把方向键先递过来,接了就返回 true。 */
  handleRef?: React.RefObject<AgentMentionPickerHandle | null>;
  onPick: (ref: DirectorChatReference) => void;
  onClose: () => void;
  /**
   * [@] 触发钮:它也在面板「外部」,不排除的话按它是「先被外点关掉、再被
   * onClick 重开」—— 面板闪一下并重挂(tab 复位、实体重取),永远关不掉
   * (对抗审查实锤)。合成事件 stopPropagation 拦不住 document 上的原生
   * 监听(实测),所以按 ref 排除。
   */
  triggerRef?: React.RefObject<HTMLElement | null>;
  /** 由 composer 工具行「资产」打开时指定的 tab;给了就不再自动跳 tab。 */
  initialTab?: string;
}) {
  const fixedTab = TABS.find((entry) => entry.key === initialTab)?.key;
  const [tab, setTab] = useState<TabKey>(fixedTab ?? 'scene');
  const [entities, setEntities] = useState<CreativeEntity[] | null>(null);
  const [entitiesFailed, setEntitiesFailed] = useState(false);
  /* 本片实体池(第二条源,见 `merged`)。与全局库各记各的三态 —— 合并成一
     份状态就没法做到「一路挂了另一路照常出货」。 */
  const [storyEntities, setStoryEntities] = useState<CreativeEntity[] | null>(
    null
  );
  const [storyEntitiesFailed, setStoryEntitiesFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [zone, setZone] = useState<'tab' | 'item'>('tab');
  const [cursor, setCursor] = useState(0);
  /** 用户自己点过 tab 之后就不再自动跳到「第一个有内容的 tab」。 */
  const tabPickedRef = useRef(Boolean(fixedTab));

  /* 外点关闭(mousedown 抢在编辑器 focus 处理之前)。Esc 走键盘句柄 ——
     picker 开着时 composer 会把按键先递过来,这里不再单独抢一次 document。 */
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      if (target instanceof Node && triggerRef?.current?.contains(target)) {
        return; // 交给按钮自己的 toggle。
      }
      onClose();
    };
    /* 键盘句柄只在编辑器有焦点时生效;面板由 [@] 钮打开而光标不在编辑器里
       时,Esc 仍要能关 —— 所以这层 document 监听保留。 */
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, triggerRef]);

  /**
   * 本片的 storyId —— 板上就带着(`DirectorBoard.story.id`),不必再从壳里
   * 透一个 prop 下来。板还没到(null)时只有全局库那一路,板一到这条 effect
   * 自己会补取。
   */
  const storyId = board?.story.id ?? null;

  /* Character&World 源①:全局角色库。首次切到该 tab 才取(一次)。 */
  useEffect(() => {
    if (tab !== 'entity' || entities !== null || entitiesFailed) return;
    let cancelled = false;
    void (async () => {
      const list = await fetchEntityList('/api/creative-entities');
      if (cancelled) return;
      if (list) setEntities(list);
      else setEntitiesFailed(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, entities, entitiesFailed]);

  /*
   * Character&World 源②:本片实体池。
   *
   * ⚠️ **必须与源①分开写两条 effect**,不许「顺手」合并成一条:合并之后任一
   * 路先返回都会触发重渲染 → effect 重跑 → cleanup 把**另一路**在飞的请求
   * 一起标 cancelled,那一路的结果被丢掉、下一轮再发一遍。两条各自只依赖
   * 自己的状态,cleanup 就不会跨路误伤。
   */
  useEffect(() => {
    if (tab !== 'entity' || !storyId) return;
    if (storyEntities !== null || storyEntitiesFailed) return;
    let cancelled = false;
    void (async () => {
      const list = await fetchEntityList(
        `/api/director/stories/${encodeURIComponent(storyId)}/entities`
      );
      if (cancelled) return;
      if (list) setStoryEntities(list);
      else setStoryEntitiesFailed(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, storyId, storyEntities, storyEntitiesFailed]);

  const scenes = useMemo(() => board?.scenes ?? [], [board]);

  const sceneRows = useMemo<PickerRow[]>(
    () =>
      scenes.map((scene, index) => ({
        ref: { kind: 'scene', id: scene.id, label: `Scene ${index + 1}` },
        title: `Scene ${index + 1}${scene.description ? ` — ${scene.description}` : ''}`,
        icon: Film,
      })),
    [scenes]
  );

  const shotRows = useMemo<PickerRow[]>(
    () =>
      scenes.flatMap((scene, sceneIndex) =>
        scene.shots.map((shot, shotIndex) => ({
          ref: {
            kind: 'shot' as const,
            id: shot.id,
            label: `Shot ${sceneIndex + 1}.${shotIndex + 1}`,
          },
          title: `Shot ${sceneIndex + 1}.${shotIndex + 1}`,
          thumb: shotThumbUrl(shot, 64),
          icon: Clapperboard,
        }))
      ),
    [scenes]
  );

  /* Assets:MEDIA = 全部镜头版本(素材抽屉同一口径);MUSIC/VOICEOVER/
     CAPTIONS = 轨上的音频条与字幕条。字幕此前整节缺失 —— 用户没法 @ 一条
     字幕说「把这句改掉」。 */
  const assetGroups = useMemo(() => {
    let videoCount = 0;
    let imageCount = 0;
    const media: PickerRow[] = scenes.flatMap((scene) =>
      scene.shots.flatMap((shot) =>
        shot.versions.map((version) => {
          const isVideo = version.type === 'video';
          const n = isVideo ? ++videoCount : ++imageCount;
          const label = `${isVideo ? 'Video' : 'Image'} ${n}`;
          return {
            ref: { kind: 'asset' as const, id: version.id, label },
            title: label,
            thumb: shotThumbUrl({ ...shot, activeVersionId: version.id }, 64),
          };
        })
      )
    );
    const music: PickerRow[] = clips
      .filter((clip) => clip.trackId.endsWith(':bgm'))
      .map((clip, index) => ({
        ref: {
          kind: 'asset' as const,
          id: clip.id,
          label: `Music ${index + 1}`,
        },
        title: `Music ${index + 1}`,
        icon: Music,
      }));
    const voiceover: PickerRow[] = clips
      .filter((clip) => clip.trackId.endsWith(':vo'))
      .map((clip, index) => ({
        ref: {
          kind: 'asset' as const,
          id: clip.id,
          label: `Voiceover ${index + 1}`,
        },
        title: `Voiceover ${index + 1}`,
        icon: Mic,
      }));

    const captions: PickerRow[] = clips
      .filter((clip) => clip.trackId.endsWith(':captions'))
      .map((clip, index) => {
        const text = (clip.text ?? '').trim();
        const label = text ? text.slice(0, 40) : `Caption ${index + 1}`;
        return {
          ref: { kind: 'asset' as const, id: clip.id, label },
          title: label,
          icon: Type,
        };
      });
    return { media, music, voiceover, captions };
  }, [scenes, clips]);

  /**
   * 本片实体池 + 全局角色库,按 id 去重、**本片在前**。
   *
   * ## 为什么必须并两条源(0078 隔离的直接后果)
   *
   * `GET /api/creative-entities` 走 `listCreativeEntities`,而那条读面已经
   * 带上 `notDirectorAnchorWhere()` —— 它排的正是「**活着的**故事生出来的
   * 锚点」。本片的 cast 恰好每一条都盖着本片的出身章,所以只连这一条源的
   * 后果是:用户在自己片子的编辑器里打 `@Coco` 想让 agent 改本片主角,列表
   * 里只剩他手工建的库存角色,本片 cast 一条不剩。
   *
   * 后端从来是通的:`resolveAnchorRefs()` 走的是 `listStoryEntities()`
   * (story 维度、不带谓词),锚点 id 传进去照样解得开。被砍掉的只是 UI 的
   * 这条来路 —— 所以这里**补源**,不去动那条谓词(动它就把全局角色库的隔离
   * `/suite/characters-and-worlds` 里一个锚点都没有,而编辑器内的选择器读的
   * 是 story 自己那条实体池端点。
   *
   * ## 本片在前 + 并集(而不是只取本片)
   *
   * 在这部片子的编辑器里打 @,先看见的应该是这部片子的角色/场地;库存角色
   * 接在后面仍要能 @ —— 「把 lucy 加进这部片」是真需求,砍掉它等于用修一个
   * 回归的办法造第二个。用户从右栏挂进本片的实体两条源里都有,按 id 去重。
   */
  const merged = useMemo(() => {
    const out: CreativeEntity[] = [];
    const seen = new Set<string>();
    for (const list of [storyEntities ?? [], entities ?? []]) {
      for (const entity of list) {
        if (seen.has(entity.id)) continue;
        seen.add(entity.id);
        out.push(entity);
      }
    }
    return out;
  }, [storyEntities, entities]);

  const entityGroups = useMemo(() => {
    const rowOf = (entity: CreativeEntity): PickerRow => ({
      ref: {
        kind: 'entity',
        id: entity.id,
        label: entity.name.slice(0, 120),
      },
      title: entity.name,
      thumb: entity.thumbUrl,
    });
    const all = merged;

    const grouped = {
      characters: all.filter((e) => e.kind === 'character').map(rowOf),
      locations: all
        .filter((e) => e.kind === 'world' || e.kind === 'background')
        .map(rowOf),
      objects: all.filter((e) => e.kind === 'object').map(rowOf),
      /* 词表之外的 kind(style 等)不吞掉,兜一节 Others —— 少一条实体
         比多一节难查得多。 */
      others: all
        .filter(
          (e) =>
            e.kind !== 'character' &&
            e.kind !== 'world' &&
            e.kind !== 'background' &&
            e.kind !== 'object'
        )
        .map(rowOf),
    };
    return grouped;
  }, [merged]);

  const needle = query.trim().toLowerCase();
  const filter = useMemo(
    () => (rows: PickerRow[]) =>
      needle
        ? rows.filter((row) => row.title.toLowerCase().includes(needle))
        : rows,
    [needle]
  );

  /** 当前 tab 的完整列表(含分节标题)。 */
  const entries = useMemo<PickerEntry[]>(() => {
    const push = (out: PickerEntry[], label: string, rows: PickerRow[]) => {
      if (rows.length === 0) return;
      out.push({ kind: 'section', label });
      for (const row of rows) out.push({ kind: 'row', row });
    };
    if (tab === 'scene')
      return filter(sceneRows).map((row) => ({ kind: 'row', row }));
    if (tab === 'shot')
      return filter(shotRows).map((row) => ({ kind: 'row', row }));
    if (tab === 'asset') {
      const out: PickerEntry[] = [];
      push(out, 'MEDIA', filter(assetGroups.media));
      push(out, 'MUSIC', filter(assetGroups.music));
      push(out, 'VOICEOVER', filter(assetGroups.voiceover));
      push(out, 'CAPTIONS', filter(assetGroups.captions));
      return out;
    }
    const out: PickerEntry[] = [];
    push(out, 'CHARACTERS', filter(entityGroups.characters));
    push(out, 'LOCATIONS', filter(entityGroups.locations));
    push(out, 'OBJECTS', filter(entityGroups.objects));
    push(out, 'OTHERS', filter(entityGroups.others));
    return out;
  }, [tab, filter, sceneRows, shotRows, assetGroups, entityGroups]);

  /** 可选中的行(键盘索引空间只在它上面)。 */
  const rows = useMemo(
    () => entries.flatMap((entry) => (entry.kind === 'row' ? [entry.row] : [])),
    [entries]
  );

  /** 每个 tab 有多少行 —— 默认落点与「哪个 tab 有货」都看它。 */
  const counts = useMemo<Record<TabKey, number>>(
    () => ({
      scene: filter(sceneRows).length,
      shot: filter(shotRows).length,
      asset:
        filter(assetGroups.media).length +
        filter(assetGroups.music).length +
        filter(assetGroups.voiceover).length +
        filter(assetGroups.captions).length,
      entity:
        filter(entityGroups.characters).length +
        filter(entityGroups.locations).length +
        filter(entityGroups.objects).length +
        filter(entityGroups.others).length,
    }),
    [filter, sceneRows, shotRows, assetGroups, entityGroups]
  );

  /*     tab 之后不再自动跳 —— 否则他刚切到空的 Assets 就被弹回去。 */
  useEffect(() => {
    if (tabPickedRef.current) return;
    if (counts[tab] > 0) return;
    const next = TABS.find((entry) => counts[entry.key] > 0);
    if (next && next.key !== tab) setTab(next.key);
  }, [counts, tab]);

  /* 行数变了(换 tab / 过滤)就把光标收回合法范围。 */
  useEffect(() => {
    setCursor((index) => (index >= rows.length ? 0 : index));
  }, [rows.length]);

  useEffect(() => {
    if (zone !== 'item') return;
    listRef.current
      ?.querySelector(`[data-mention-row="${cursor}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [cursor, zone, tab]);

  useImperativeHandle(
    handleRef,
    () => ({
      handleKeyDown: (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          onClose();
          return true;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          const step = event.key === 'ArrowRight' ? 1 : -1;
          const at = TABS.findIndex((entry) => entry.key === tab);
          const next = (at + step + TABS.length) % TABS.length;
          tabPickedRef.current = true;
          setTab(TABS[next].key);
          setZone('tab');
          setCursor(0);
          return true;
        }
        if (event.key === 'ArrowDown') {
          if (zone === 'tab') {
            if (rows.length === 0) return true;
            setZone('item');
            setCursor(0);
            return true;
          }
          setCursor((index) => Math.min(index + 1, rows.length - 1));
          return true;
        }
        if (event.key === 'ArrowUp') {
          if (zone === 'item' && cursor === 0) {
            setZone('tab');
            return true;
          }
          if (zone === 'item') {
            setCursor((index) => Math.max(0, index - 1));
            return true;
          }
          return false; // tab 条上再往上就交还给编辑器
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          if (zone === 'tab') {
            if (rows.length === 0) return true;
            setZone('item');
            setCursor(0);
            return true;
          }
          const row = rows[cursor];
          if (!row) return true;
          onPick(row.ref);
          return true;
        }
        return false;
      },
    }),
    [tab, zone, cursor, rows, onClose, onPick]
  );

  const empty = (text: string) => (
    <p className="px-2 py-10 text-center text-[13px] text-[#8a9095]">{text}</p>
  );

  /*
   * 两条源各自的三态,合成面板的两个整体态:
   * - 还有**任意一路**在飞 = Loading。先出一半、另一半到了再插进去,列表会
   *   在用户手底下跳(本片 cast 是插在最前面的,跳得最厉害)。
   *   板还没到(storyId 为 null)时源②不算一路:它此刻既没在飞也没失败。
   * - 报错的判据是「**并集真的空** + 确实有一路挂了」,不是「两路都挂了」。
   *   差别在这个真会发生的组合上:源①(全局库)挂了、源②回了一份空列表
   *   (刚建的片子还没有 cast)。按「两路都挂」判它不算失败,面板于是渲染成
   *   `No characters or worlds in this story yet` —— 用户库里明明有几十个
   *   角色,只是这一次没取到,而面板告诉他「你没有角色」。反过来只要并集里
   *   有货就照常出货,哪一路挂了都不打断用户:少几个角色比整面板一句
   *   「加载失败」好用得多。
   *
   * ⚠️ 渲染时**必须先判 entityLoading 再判 entityFailed**,顺序不许对调:
   *   一路秒挂(离线时 fetch 立刻 reject)而另一路还在飞的那一瞬,并集是空的
   *   且已经有一路挂了 —— 先判 failed 会闪一下假的「加载失败」再跳回列表。
   */
  const entityLoading =
    (entities === null && !entitiesFailed) ||
    (storyId !== null && storyEntities === null && !storyEntitiesFailed);
  const entityFailed =
    (entitiesFailed || storyEntitiesFailed) && merged.length === 0;

  const emptyText = () => {
    if (needle) {
      return counts.scene + counts.shot + counts.asset + counts.entity > 0
        ? `No ${TAB_NOUN[tab]} matches "@${query.trim()}"`
        : `No matches for "@${query.trim()}"`;
    }
    if (tab === 'scene') return 'No scenes in this story yet';
    if (tab === 'shot') return 'No shots in this story yet';
    if (tab === 'asset') return 'No assets in this story yet';
    return 'No characters or worlds in this story yet';
  };

  let rowIndex = -1;

  return (
    <div
      ref={rootRef}
      data-testid="agent-mention-panel"
      className="absolute bottom-[calc(100%+8px)] left-0 z-[60] flex h-[340px] w-[396px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-[20px] border border-transparent bg-[rgba(105,110,119,0.1)] shadow-xl backdrop-blur-[20px]"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[inherit] p-px"
        style={{
          background:
            'conic-gradient(from 101deg at 52.75% 38.75%, rgba(109,109,109,0.23) 0%, rgba(64,64,64,0.25) 3%, rgba(64,64,64,0.18) 9%, rgba(255,255,255,0.15) 16%, rgba(64,64,64,0.18) 30%, rgba(109,109,109,0.23) 55%, rgba(255,255,255,0.12) 78%, rgba(64,64,64,0.2) 100%)',
          WebkitMask:
            'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
          WebkitMaskComposite: 'xor',
          mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
          maskComposite: 'exclude',
        }}
      />
      <div className="relative flex w-full shrink-0 items-start gap-1 border-b border-[rgba(221,234,248,0.08)] px-2">
        {TABS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            role="tab"
            aria-selected={tab === entry.key}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              tabPickedRef.current = true;
              setTab(entry.key);
              setZone('tab');
              setCursor(0);
            }}
            className={`relative shrink-0 cursor-pointer p-2 text-[12px] leading-4 tracking-[0.05px] transition-colors ${
              tab === entry.key
                ? 'font-semibold text-white'
                : 'text-[#8a9095] hover:text-white'
            }`}
          >
            {entry.label}
            {tab === entry.key ? (
              <span className="absolute bottom-0 left-1/2 h-0.5 w-[30px] -translate-x-1/2 rounded-full bg-white" />
            ) : null}
          </button>
        ))}
      </div>

      <div
        ref={listRef}
        className="relative min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2"
      >
        {/* Loading 在前、failed 在后 —— 顺序是判据的一部分,见 entityFailed 头注。 */}
        {tab === 'entity' && entityLoading
          ? empty('Loading…')
          : tab === 'entity' && entityFailed
            ? empty('Could not load characters — try again.')
            : entries.length === 0
              ? empty(emptyText())
              : entries.map((entry, index) => {
                  if (entry.kind === 'section') {
                    return (
                      <p
                        key={`s${index}:${entry.label}`}
                        className="w-full p-1 text-[11px] leading-4 font-medium tracking-[0.1px] text-[#8a9095] uppercase"
                      >
                        {entry.label}
                      </p>
                    );
                  }
                  rowIndex += 1;
                  const at = rowIndex;
                  return (
                    <Row
                      key={`${entry.row.ref.kind}:${entry.row.ref.id}`}
                      row={entry.row}
                      index={at}
                      active={zone === 'item' && cursor === at}
                      onPick={() => onPick(entry.row.ref)}
                    />
                  );
                })}
      </div>
    </div>
  );
}
