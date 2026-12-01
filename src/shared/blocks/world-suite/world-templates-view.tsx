'use client';

/**
 * - hero 条 = intro(create-pano)的标题 / 副标 / 预览视频,与 image/video
 *   工具面同一个 TemplateHero;数据由页面 SSR 传入,这里不拉接口。
 * - 5 列定宽卡:列数 = clamp(1, floor((容器宽 + 12) / (220 + 12)), 5);卡 `p-[4px]
 *   rounded-[12px] border-[1.5px]`,16:9 缩略 `rounded-[8px]`,标题在下 12px。
 * - hover:居中 **Enter**(同页覆盖层进 3D World Cam 漫游 —— 有 .spz 走高斯泼溅,
 *   没有才退全景球)+ 右下 ↻(Recreate = 打开 Create World 弹窗的「Create from
 *   image」步,预填 caption + 原图)。两个动作去向都由宿主决定,这里只报事件。
 *
 * 数据是 SSR 一次性传入的全量(spec §4.1:world 不分页),没有 Load More /
 * 滚动翻页;列表为空(库暂不可用)只给一行文案,不画骨架。没有详情弹层 ——
 */
import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { RotateCw } from 'lucide-react';

import { TemplateHero } from '@/shared/blocks/image-suite/asset-templates-view';
import type {
  TemplatePreset,
  TemplatesIntro,
} from '@/shared/blocks/image-suite/template-presets';

/** hero 条的数据形状(与 `getToolIntro` 的投影同形,去掉 tool)。 */
export type WorldTemplatesIntro = TemplatesIntro;

const MIN_COLUMN_WIDTH = 220;
const COLUMN_GAP = 12;
const MAX_COLUMNS = 5;

export function worldTemplateColumns(width: number): number {
  return Math.min(
    MAX_COLUMNS,
    Math.max(
      1,
      Math.floor((width + COLUMN_GAP) / (MIN_COLUMN_WIDTH + COLUMN_GAP))
    )
  );
}

function WorldTemplateCard({
  template,
  onEnter,
  onRecreate,
}: {
  template: TemplatePreset;
  onEnter: (template: TemplatePreset) => void;
  onRecreate?: (template: TemplatePreset) => void;
}) {
  return (
    <div
      data-testid="world-template-card"
      className="group relative rounded-[12px] border-[1.5px] border-[rgba(214,225,255,0.08)] bg-[#1a1a1a] p-[4px] transition-colors hover:border-[rgba(251,35,194,0.7)]"
    >
      <div className="relative aspect-video w-full overflow-hidden rounded-[8px] bg-white/5">
        {template.poster ? (
          <Image
            src={template.poster}
            alt={template.name || 'World template'}
            fill
            unoptimized
            sizes="260px"
            className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : null}
        {/* hover 暗幕(Enter / ↻ 的底)。 */}
        <div className="pointer-events-none absolute inset-0 bg-black/40 opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        {/*
          右下 ↻:z-2 压过铺满整卡的 Enter 钮(z-1 兄弟);缩略容器没有 z-index,
          不形成独立层叠上下文,所以这里的 z-2 参与卡根的层叠比较。
        */}
        {onRecreate && (
          <button
            type="button"
            data-testid="world-template-recreate"
            aria-label={`Recreate ${template.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onRecreate(template);
            }}
            className="absolute right-2 bottom-2 z-2 flex size-7 cursor-pointer items-center justify-center rounded-[8px] bg-white text-[#111] opacity-0 shadow-[0_1px_2px_rgba(0,0,0,0.4)] transition-all duration-150 group-hover:opacity-100 hover:bg-[#f0f0f0] focus-visible:opacity-100"
          >
            <RotateCw size={14} />
          </button>
        )}
      </div>
      <p className="relative w-full truncate px-1 pt-[6px] pb-[2px] text-[12px] leading-4 font-medium tracking-[0.05px] text-white">
        {template.name}
      </p>
      <button
        type="button"
        data-testid="world-template-enter"
        aria-label={`Enter ${template.name}`}
        onClick={() => onEnter(template)}
        className="absolute inset-0 z-1 flex cursor-pointer items-center justify-center rounded-[12px]"
      >
        <span className="pointer-events-none h-8 min-w-[72px] translate-y-1 rounded-[8px] bg-black/55 px-4 text-[12px] leading-8 font-medium tracking-[0.05px] text-white opacity-0 backdrop-blur-[4px] transition-all duration-150 group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100">
          Enter
        </span>
      </button>
    </div>
  );
}

export function WorldTemplatesView({
  templates,
  intro,
  onEnter,
  onRecreate,
}: {
  /** 服务端一次取出的全量 world 模板(spec §4.1)。 */
  templates: TemplatePreset[];
  /** create-pano 的 intro;null = 退回「Create World」标题、无副标无视频。 */
  intro: WorldTemplatesIntro | null;
  onEnter: (template: TemplatePreset) => void;
  onRecreate?: (template: TemplatePreset) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [columnCount, setColumnCount] = useState(3);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const update = (width: number) =>
      setColumnCount(worldTemplateColumns(width));
    update(host.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) =>
      update(entry?.contentRect.width ?? host.clientWidth)
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 md:px-1 md:pb-2">
        <TemplateHero
          title={intro?.title ?? 'Create World'}
          subtitle={intro?.description ?? ''}
          videoUrl={intro?.previewVideoUrl ?? null}
        />
        <div ref={hostRef} className="w-full">
          {templates.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-[#9ba1a6]">
              Official worlds are temporarily unavailable.
            </p>
          ) : (
            <div
              data-testid="world-template-grid"
              className="grid w-full gap-3"
              style={{
                gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
              }}
            >
              {templates.map((template) => (
                <WorldTemplateCard
                  key={template.id}
                  template={template}
                  onEnter={onEnter}
                  onRecreate={onRecreate}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
