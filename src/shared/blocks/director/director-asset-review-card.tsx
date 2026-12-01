'use client';

/**
 * 素材审阅卡(`ui_block` payload = `DirectorAssetReviewBlock`)。
 *
 * `asset_review: … "Assets ready for your review"`),**不是**我们此前写的
 * `cast_review`,而且它的分组是**数据驱动的 `groups[]`**,不是写死的
 * 「角色/场地/道具」三桶。
 *
 * 两侧各转 ±8°、中间那张压在上面带投影;右侧逐组 `Label × N`;卡下面一条
 * 满宽 `View`)。改的只是**数据来源**:
 *
 * - 摘要行按 `formatAssetReviewGroupSummary`(`${label} × ${n}`)生成,
 *   最多列 `ASSET_REVIEW_PREVIEW_MAX` 条,其余折成 `+N more`;
 * - 认不出的新锚点类型也有人话组名(服务端已经兜好),这里照样列出来,
 *   而不是从卡上吞掉。
 *
 * 与提问卡共用 `ui_block` 事件、共用「答过就置灰」的口径。
 */
import { useState } from 'react';

import {
  ASSET_REVIEW_PREVIEW_MAX,
  formatAssetReviewGroupSummary,
  type DirectorAssetReviewBlock,
  type DirectorAssetReviewGroup,
  type DirectorAssetReviewItem,
} from '@/shared/contracts/director';
import { cn } from '@/shared/lib/utils';

/** 扇形三张的定位:左 / 右 / 中(中间那张压在上面)。 */
const FAN = [
  'left-[2.81%] top-[16.66%] w-[36.37%] rotate-[-8deg]',
  'left-[60.82%] top-[16.66%] w-[36.37%] rotate-[8deg]',
  'left-[27.46%] top-[5.55%] z-2 w-[45.09%] shadow-[0px_6px_12px_0px_rgba(0,0,0,0.45)]',
] as const;

/** 一格素材缩略:视频锚点用 <video> 首帧,别拿 <img> 去指一个 mp4。 */
function AssetThumb({
  item,
  className,
}: {
  item: DirectorAssetReviewItem;
  className?: string;
}) {
  if (!item.url) {
    return (
      <span
        className={cn(
          'flex items-center justify-center bg-white/5 px-1 text-center text-[10px] leading-3 text-[#ff7a8a]',
          className
        )}
      >
        didn&apos;t render
      </span>
    );
  }
  if (item.kind === 'video') {
    return (
      <video
        src={item.url}
        muted
        playsInline
        preload="metadata"
        aria-label={item.name}
        className={cn('object-cover', className)}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={item.url}
      alt={item.name}
      className={cn('object-cover', className)}
    />
  );
}

function FannedThumbs({ items }: { items: DirectorAssetReviewItem[] }) {
  /* 中间那张要压在最上面,所以取样顺序是「左、右、中」而不是前三张。 */
  const withArt = items.filter((item) => item.url);
  const picks = [withArt[1], withArt[2], withArt[0]].filter(
    (item): item is DirectorAssetReviewItem => Boolean(item)
  );
  if (picks.length === 0) {
    return (
      <div className="relative size-[86px] shrink-0 rounded-[9px] bg-white/5" />
    );
  }
  return (
    <div className="relative size-[86px] shrink-0">
      {picks.map((item, i) => (
        <AssetThumb
          key={`${item.id}:${i}`}
          item={item}
          className={cn(
            'absolute aspect-square overflow-hidden rounded-[9px]',
            FAN[i]
          )}
        />
      ))}
    </div>
  );
}

function GroupGrid({ group }: { group: DirectorAssetReviewGroup }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[12px] leading-4 tracking-[0.05px] text-white/45">
        {group.label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {group.items.map((item) => (
          <div key={item.id} className="w-[89px] space-y-1">
            <div className="relative size-[89px] overflow-hidden rounded-lg bg-white/5">
              <AssetThumb item={item} className="size-full" />
            </div>
            <p className="truncate text-[11px] leading-4 text-white/70">
              {item.name}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DirectorAssetReviewCard({
  block,
  answered,
  busy,
  onAnswer,
}: {
  block: DirectorAssetReviewBlock;
  answered: boolean;
  busy: boolean;
  onAnswer: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const locked = answered || busy;
  const groups = block.groups.filter((group) => group.items.length > 0);
  /* 扇形取样跨组:只有角色时也要有图,只有场地时同理。 */
  const fanPool = groups.flatMap((group) => group.items);
  const summary = groups.slice(0, ASSET_REVIEW_PREVIEW_MAX);
  const overflow = groups.length - summary.length;

  if (groups.length === 0) return null;

  return (
    <div
      className={cn(
        'mt-1 flex w-full max-w-[360px] flex-col gap-2',
        answered && 'opacity-55'
      )}
    >
      <div className="bg-background-container-panel-surface flex flex-col gap-2 overflow-hidden rounded-[20px] p-3 shadow-[inset_0px_1px_0px_0px_rgba(216,244,246,0.04)]">
        <div className="flex items-center gap-2">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-[#ff5fd0] to-[#8b5cf6] text-[12px]">
            ✦
          </span>
          <h3 className="font-bricolage-grotesque min-w-0 flex-1 truncate text-[13px] leading-5 font-semibold text-white">
            {block.title}
          </h3>
        </div>

        <div className="flex items-center gap-3 rounded-2xl bg-white/[0.04] p-3">
          <FannedThumbs items={fanPool} />
          <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-1.5 p-0 text-left text-[13px] leading-5 font-semibold text-white">
            {summary.map((group) => (
              <li key={group.id} className="w-full truncate">
                {formatAssetReviewGroupSummary(group)}
              </li>
            ))}
            {overflow > 0 ? (
              <li className="w-full truncate text-white/55">
                +{overflow} more
              </li>
            ) : null}
          </ul>
        </div>

        {open ? (
          <div className="space-y-3 pt-1">
            {groups.map((group) => (
              <GroupGrid key={group.id} group={group} />
            ))}
          </div>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full rounded-full bg-white/[0.06] py-2.5 text-[13px] leading-5 font-semibold text-white transition-colors hover:bg-white/[0.1]"
      >
        {open ? 'Hide' : 'View'}
      </button>

      {block.note ? (
        <p className="text-[12px] leading-4 text-white/55">{block.note}</p>
      ) : null}

      <button
        type="button"
        disabled={locked}
        onClick={() => onAnswer('Continue')}
        className={cn(
          'w-full rounded-full py-2.5 text-[13px] leading-5 font-semibold transition-colors',
          locked
            ? 'cursor-not-allowed bg-white/[0.04] text-white/35'
            : 'bg-white text-black hover:bg-white/90'
        )}
      >
        {answered ? 'Approved' : 'Continue'}
      </button>
    </div>
  );
}
