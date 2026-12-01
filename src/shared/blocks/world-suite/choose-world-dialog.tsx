'use client';

/**
 * Choose a World —— 3D World Cam / Cast in Scene 的进入前置模态
 *
 *   草稿/在建的续建入口在 Browse Library 面板,不进这个弹窗)。
 *   点选即以模板身份进镜头 —— 零自建世界的新账号从这里两下就能开拍。
 * - **自动切换**:My World 拉完为空且用户没手动点过 tab 时切到官方世界 tab
 *   空态只有一句「No worlds yet」—— 此前那颗自加的「Create World +」钮已删,
 * - 形态:整题一条渐变(品牌粉 → 白,md 32px/tracking -0.64px)、容器
 *   md 880px/90vh/圆角 20、方形格 + gap-1 + hover 品牌描边(无缩放)、
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';

import {
  listWorlds,
  reconcileWorlds,
  type WorldEntity,
} from './world-entities';

function TileSkeleton() {
  return (
    <div className="flex flex-col items-start">
      <div className="w-full overflow-hidden rounded-xl border-2 border-transparent p-1">
        <div className="aspect-square w-full animate-pulse rounded-xl bg-white/[0.06]" />
      </div>
      <div className="flex w-full flex-col items-center px-1 py-2.5">
        <div className="h-4 w-16 animate-pulse rounded bg-white/[0.06]" />
      </div>
    </div>
  );
}

function WorldTile({
  name,
  thumb,
  testId,
  onSelect,
}: {
  name: string;
  thumb: string | null;
  testId?: string;
  onSelect: () => void;
}) {
  return (
    <div className="group flex flex-col items-start">
      <button
        type="button"
        data-testid={testId}
        onClick={onSelect}
        className="w-full cursor-pointer overflow-hidden rounded-xl border-2 border-transparent p-1 transition-all hover:border-[#fb23c2]"
      >
        <span className="relative block aspect-square w-full overflow-hidden rounded-xl bg-[#101113]">
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element -- 实体/模板封面
            <img src={thumb} alt={name} className="size-full object-cover" />
          ) : (
            <span className="flex size-full items-center justify-center text-[12px] text-[#696e77]">
              No Image
            </span>
          )}
        </span>
      </button>
      <span className="flex w-full flex-col items-center px-1 py-2.5">
        <span className="w-full truncate text-center text-[12px] leading-4 font-normal text-[#9ba1a6]">
          {name}
        </span>
      </span>
    </div>
  );
}

export function ChooseWorldDialog({
  open,
  onOpenChange,
  toolLabel,
  onPick,
  templates = [],
  onPickTemplate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** '3D World Cam' | 'Cast in Scene' —— 只影响副文案。 */
  toolLabel: string;
  onPick: (world: WorldEntity) => void;
  /** 官方模板世界(域页服务端已持有全量,直接透传;42 条)。 */
  templates?: TemplatePreset[];
  /** 点选官方世界 → 以模板身份进镜头。缺席时官方 tab 显示空态。 */
  onPickTemplate?: (template: TemplatePreset) => void;
}) {
  const [tab, setTab] = useState<'mine' | 'library'>('mine');
  const [worlds, setWorlds] = useState<WorldEntity[] | null>(null);
  const userSwitched = useRef(false);

  useEffect(() => {
    if (!open) return;
    setWorlds(null);
    setTab('mine');
    userSwitched.current = false;
    void listWorlds()
      .then(reconcileWorlds)
      .then(setWorlds)
      .catch(() => setWorlds([]));
  }, [open]);

  const readyWorlds = useMemo(
    () => (worlds ?? []).filter((world) => world.world?.status === 'ready'),
    [worlds]
  );

  // 空库自动切官方 tab(拉完才判,加载中不动)。
  useEffect(() => {
    if (!open || worlds === null || userSwitched.current) return;
    if (tab === 'mine' && readyWorlds.length === 0) setTab('library');
  }, [open, worlds, readyWorlds.length, tab]);

  const pickTab = (next: 'mine' | 'library') => {
    userSwitched.current = true;
    setTab(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="world-choose-dialog"
        className="flex h-[85dvh] w-[calc(100vw-24px)] flex-col gap-0 overflow-hidden rounded-2xl border-[rgba(214,225,255,0.1)] bg-[#17181a] p-4 text-[#edeef0] sm:max-w-none md:h-[90vh] md:w-[90vw] md:max-w-[880px] md:rounded-[20px]"
      >
        <div className="flex flex-col items-center gap-1 px-3 pt-2 text-center">
          {/* 整题一条渐变(品牌粉 → 白)—— 此前只给「a World」半截上色,*/}
          <DialogTitle className="bg-[linear-gradient(90deg,#fb23c2,#edeef0)] bg-clip-text text-xl leading-7 font-semibold tracking-[-0.64px] text-transparent md:text-[32px] md:leading-9">
            Choose a World
          </DialogTitle>
          <DialogDescription className="text-xs leading-4 text-[#9ba1a6] md:text-[13px] md:leading-5">
            Pick a world below. We&apos;ll open {toolLabel} with it.
          </DialogDescription>
        </div>

        <div className="mt-4 flex shrink-0 justify-center md:mt-6">
          <div className="flex gap-0.5 rounded-full border border-white/[0.08] bg-[#212327] p-0.5">
            {(
              [
                { key: 'mine', label: 'My World' },
                { key: 'library', label: 'lqwart World' },
              ] as const
            ).map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => pickTab(entry.key)}
                className={`flex h-8 cursor-pointer items-center justify-center rounded-full px-3 text-[12px] leading-4 tracking-[0.05px] whitespace-nowrap transition-colors ${
                  tab === entry.key
                    ? 'bg-white font-semibold text-black'
                    : 'font-medium text-[#9ba1a6] hover:text-white'
                }`}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-1 pb-2 md:mt-6">
          {tab === 'library' ? (
            templates.length > 0 && onPickTemplate ? (
              <div className="grid grid-cols-2 gap-1 md:grid-cols-4">
                {templates.map((template) => (
                  <WorldTile
                    key={template.id}
                    name={template.name}
                    thumb={template.poster || null}
                    testId={`world-pick-template-${template.id}`}
                    onSelect={() => onPickTemplate(template)}
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-4 py-8">
                <p className="text-[12px] text-[#9ba1a6]">No worlds yet</p>
              </div>
            )
          ) : worlds === null ? (
            <div className="grid grid-cols-2 gap-1 md:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <TileSkeleton key={i} />
              ))}
            </div>
          ) : readyWorlds.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-4 py-8">
              <p className="text-[12px] text-[#9ba1a6]">No worlds yet</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1 md:grid-cols-4">
              {readyWorlds.map((world) => {
                const thumb =
                  world.thumbUrl ??
                  (world.world?.panoR2Key
                    ? assetUrl(world.world.panoR2Key)
                    : null);
                return (
                  <WorldTile
                    key={world.id}
                    name={world.name}
                    thumb={thumb}
                    testId={`world-pick-${world.id}`}
                    onSelect={() => onPick(world)}
                  />
                );
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
