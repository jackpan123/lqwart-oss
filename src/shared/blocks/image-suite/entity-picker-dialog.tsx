'use client';

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { Loader2, Plus, X } from 'lucide-react';

import {
  CreativeEntity,
  type CreativeEntityKind,
} from '@/shared/contracts/creative-entities';
import { itemEnvelope } from '@/shared/contracts/http-envelope';
import { z } from 'zod';

import {
  CHARACTER_LIBRARY_TEMPLATES,
  characterLibraryEntity,
  characterLibraryThumbUrl,
} from './character-library-templates';
import { EntityCreateDialog } from './entity-create-dialog';

const ListEnvelope = itemEnvelope(
  z.object({ entities: z.array(CreativeEntity) })
);

const TABS: { value: CreativeEntityKind | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'character', label: 'Characters' },
  { value: 'world', label: 'World shots' },
  { value: 'object', label: 'Objects' },
  { value: 'background', label: 'Backgrounds' },
  { value: 'style', label: 'Styles' },
];

const EMPTY_COPY: Record<CreativeEntityKind | 'all', string> = {
  all: 'Nothing here yet. Create a character or world and it will show up here.',
  character: 'No characters yet.',
  world: 'No world shots yet.',
  object: 'No objects yet.',
  background: 'No backgrounds yet.',
  style: 'No styles yet.',
};

/**
 * 来源页签的档位。`none` = 不摆来源行(现行为);`my-library` = 只有 My Library
 * `general` = My Library ‖ lqwart Library。
 */
export type EntityLibraryTabs = 'none' | 'my-library' | 'general';

type LibrarySource = 'my-library' | 'house-library';

const LIBRARY_SOURCES: Record<
  Exclude<EntityLibraryTabs, 'none'>,
  { value: LibrarySource; label: string }[]
> = {
  'my-library': [{ value: 'my-library', label: 'My Library' }],
  general: [
    { value: 'my-library', label: 'My Library' },
    { value: 'house-library', label: 'lqwart Library' },
  ],
};

export function EntityPickerDialog({
  open,
  onClose,
  onPick,
  /** 参考图区还能再收几张 —— 铺进去时按它截断,不让一个 8 图角色撑爆 4 图的模型。 */
  remainingSlots,
  embedded = false,
  libraryTabs = 'none',
}: {
  open: boolean;
  onClose: () => void;
  /** 选中一个实体:把它的参考图(已按剩余槽位截断)交给调用方。 */
  onPick: (refs: string[], entity: CreativeEntity) => void;
  remainingSlots: number;
  /** 嵌入模式:见 `ImageHistoryDialog` 同名 prop —— 壳与标题行交给宿主。 */
  embedded?: boolean;
  /** 来源页签行(见 `EntityLibraryTabs`);缺省不摆。 */
  libraryTabs?: EntityLibraryTabs;
}) {
  const [tab, setTab] = useState<CreativeEntityKind | 'all'>('all');
  const [entities, setEntities] = useState<CreativeEntity[] | null>(null);
  const [creating, setCreating] = useState(false);
  /*
   * 我们这里点一下就交给宿主、没有「已选」要清。实体列表也不因切来源重拉 ——
   * 切回 My Library 时网格原样还在。
   */
  const [library, setLibrary] = useState<LibrarySource>('my-library');
  const source: LibrarySource =
    libraryTabs === 'general' ? library : 'my-library';

  const load = useCallback(async (kind: CreativeEntityKind | 'all') => {
    setEntities(null);
    try {
      const res = await fetch(
        `/api/creative-entities${kind === 'all' ? '' : `?kind=${kind}`}`
      );
      const parsed = ListEnvelope.safeParse(await res.json());
      // 读失败与「一条都没有」在这里同形(空网格 + 空态文案):未登录时
      // 端点回 401,而那时用户看到「还没有角色」正是实情。
      setEntities(parsed.success ? parsed.data.data.entities : []);
    } catch {
      setEntities([]);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void load(tab);
  }, [open, tab, load]);

  if (!open) return null;

  return (
    <div
      role={embedded ? undefined : 'dialog'}
      aria-label={embedded ? undefined : 'Characters and worlds'}
      aria-modal={embedded ? undefined : 'true'}
      data-testid="entity-picker"
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'absolute top-2 bottom-2 left-2 z-20 flex w-[min(800px,calc(100%-16px))] flex-col rounded-[20px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]'
      }
    >
      {!embedded && (
        <div className="flex items-center px-3 pt-3">
          <h2 className="px-1 text-[15px] font-semibold text-white">
            Characters &amp; Worlds
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close characters and worlds"
            data-testid="entity-picker-close"
            className="ml-auto flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] transition-colors hover:bg-white/5"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {libraryTabs === 'none' ? (
        <div className="mx-3 mt-3 flex flex-wrap gap-[2px] self-start rounded-full border border-white/[0.02] bg-white/10 p-[2px]">
          {TABS.map((entry) => (
            <button
              key={entry.value}
              type="button"
              onClick={() => setTab(entry.value)}
              data-testid={`entity-picker-tab-${entry.value}`}
              className={`h-[30px] cursor-pointer rounded-full px-3 text-[13px] font-semibold transition-colors ${
                tab === entry.value
                  ? 'bg-[#edeef0] text-[#111113]'
                  : 'text-[#9ba1a6] hover:text-white'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
      ) : (
        <LibraryFilterRow
          sources={LIBRARY_SOURCES[libraryTabs]}
          source={source}
          onSourceChange={setLibrary}
          tab={tab}
          onTabChange={setTab}
        />
      )}

      {source === 'house-library' ? (
        <CharacterLibraryGrid
          onPick={(entry) => {
            // 与 My Library 同一条截断:剩余槽位为 0 时交出去的是空组,宿主什么也不加。
            const picked = characterLibraryEntity(entry);
            onPick(picked.refs.slice(0, Math.max(0, remainingSlots)), picked);
          }}
        />
      ) : (
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] content-start gap-2">
            <button
              type="button"
              onClick={() => setCreating(true)}
              data-testid="entity-picker-create"
              className="flex aspect-[3/4] cursor-pointer flex-col items-center justify-center gap-2.5 rounded-[12px] bg-[#ddeaf8]/[0.08] transition-colors hover:bg-[#ddeaf8]/[0.12]"
            >
              <span className="flex size-9 items-center justify-center rounded-full bg-white/10 text-[#c3c8cc]">
                <Plus size={16} />
              </span>
              <span className="text-[12px] font-medium text-[#c3c8cc]">
                Create
              </span>
            </button>

            {entities?.map((entity) => (
              <button
                key={entity.id}
                type="button"
                data-testid="entity-picker-item"
                onClick={() => {
                  // 截断在这里做而不是在调用方:面板知道用户点的是哪一个,
                  // 截断后还能顺手告诉他「只带了前 N 张」。
                  onPick(
                    entity.refs.slice(0, Math.max(0, remainingSlots)),
                    entity
                  );
                }}
                className="group flex cursor-pointer flex-col gap-1.5 text-left"
              >
                <span className="relative block aspect-[3/4] overflow-hidden rounded-[12px] bg-[#101112]">
                  {entity.thumbUrl && (
                    <Image
                      src={entity.thumbUrl}
                      alt=""
                      fill
                      unoptimized
                      sizes="140px"
                      className="object-cover transition-transform group-hover:scale-[1.03]"
                    />
                  )}
                  {entity.refs.length > 1 && (
                    <span className="absolute right-1.5 bottom-1.5 rounded-[6px] bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {entity.refs.length}
                    </span>
                  )}
                </span>
                <span className="truncate text-[12px] text-[#edeef0]">
                  {entity.name}
                </span>
              </button>
            ))}
          </div>

          {entities === null && (
            <p className="py-8 text-center text-[13px] text-[#5c6166]">
              <Loader2 size={16} className="mx-auto animate-spin" />
            </p>
          )}
          {entities !== null && entities.length === 0 && (
            <p
              data-testid="entity-picker-empty"
              className="py-8 text-center text-[13px] text-[#5c6166]"
            >
              {EMPTY_COPY[tab]}
            </p>
          )}
        </div>
      )}

      <EntityCreateDialog
        open={creating}
        // 建的就是当前页签那一类;`All` 页签没有倾向,落回角色。
        kind={tab === 'all' ? 'character' : tab}
        // 新建的实体大概率就是用户接下来要用的那个:建完直接刷新列表,
        // 它出现在网格里(而不是让用户自己想到「要不要刷新一下」)。
        onCreated={() => {
          setCreating(false);
          void load(tab);
        }}
        onOpenChange={setCreating}
      />
    </div>
  );
}

/**
 * 后接一条细竖线 + 分类芯片(无底座,选中 = neutral-soft 底 + 主字色),
 * lqwart Library 下分类芯片整组不渲染。窄面板横向滚,不换行。
 */
function LibraryFilterRow({
  sources,
  source,
  onSourceChange,
  tab,
  onTabChange,
}: {
  sources: { value: LibrarySource; label: string }[];
  source: LibrarySource;
  onSourceChange: (value: LibrarySource) => void;
  tab: CreativeEntityKind | 'all';
  onTabChange: (value: CreativeEntityKind | 'all') => void;
}) {
  return (
    <div
      data-testid="entity-picker-library-row"
      className="scrollbar-hide mx-3 mt-3 flex min-w-0 shrink-0 items-center overflow-x-auto overflow-y-hidden"
    >
      <div
        role="tablist"
        aria-label="Library"
        className="flex shrink-0 items-center gap-[2px] rounded-full border border-[#d6e1ff]/[0.02] bg-[#d3edf8]/[0.11]"
      >
        {sources.map((entry) => {
          const active = source === entry.value;
          return (
            <button
              key={entry.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSourceChange(entry.value)}
              data-testid={`entity-picker-library-${entry.value}`}
              className={`flex cursor-pointer items-center justify-center rounded-full px-[10px] py-2 text-[12px] leading-4 font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'bg-white text-[#111113]'
                  : 'text-[#b0b4ba] hover:opacity-80'
              }`}
            >
              {entry.label}
            </button>
          );
        })}
      </div>

      {source === 'my-library' && (
        <>
          <div aria-hidden className="flex h-5 shrink-0 items-center px-2">
            <div
              data-testid="entity-picker-library-divider"
              className="h-[10px] w-px bg-[#d6e1ff]/[0.12]"
            />
          </div>
          <div
            role="tablist"
            aria-label="Category"
            className="flex shrink-0 items-center"
          >
            {TABS.map((entry) => {
              const active = tab === entry.value;
              return (
                <button
                  key={entry.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTabChange(entry.value)}
                  data-testid={`entity-picker-tab-${entry.value}`}
                  className={`flex cursor-pointer items-center justify-center rounded-[64px] px-3 py-2 text-[12px] leading-4 font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#ddeaf8]/[0.08] text-white'
                      : 'text-[#696e77] hover:opacity-80'
                  }`}
                >
                  {entry.label}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * 名字 12px 居中;没有 Create 卡。列数与 Image 页签同一套容器查询断点。
 */
function CharacterLibraryGrid({
  onPick,
}: {
  onPick: (entry: (typeof CHARACTER_LIBRARY_TEMPLATES)[number]) => void;
}) {
  return (
    <div
      data-testid="entity-picker-library-grid"
      className="@container mt-4 min-h-0 flex-1 overflow-y-auto px-3 pb-3"
    >
      <div className="grid grid-cols-3 content-start items-start gap-1 @md:grid-cols-4 @xl:grid-cols-5 @2xl:grid-cols-6">
        {CHARACTER_LIBRARY_TEMPLATES.map((entry) => (
          <button
            key={entry.id}
            type="button"
            data-testid="entity-picker-template"
            onClick={() => onPick(entry)}
            className="flex cursor-pointer flex-col gap-1 text-left"
          >
            <span className="relative block aspect-square w-full overflow-hidden rounded-[12px] bg-[#101112]">
              <Image
                src={characterLibraryThumbUrl(entry)}
                alt=""
                fill
                unoptimized
                sizes="140px"
                className="object-cover object-top"
              />
            </span>
            <span className="flex w-full items-center justify-center p-2">
              <span className="min-w-0 flex-1 truncate text-center text-[12px] leading-4 text-[#696e77]">
                {entry.name}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
