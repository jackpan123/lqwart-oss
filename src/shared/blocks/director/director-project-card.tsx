'use client';

/**
 * Director 项目卡 —— 入口轨与 `/suite/director/projects` 全量页**共用同一份**。
 *
 * 此前两面各写了一套(轨里是只读卡,全量页是「封面上两颗圆钮 + 标题下另起
 * `MyStoriesCard` 模块被两面 import,连动作层都共用一只 hook —— 那只 hook
 * 里同时维护 `storiesKeys` 与 `infiniteStoriesKeys` 两套缓存,正是「两面同卡」
 * 的直接证据。
 *
 * 封面内缩 6px、圆角 16→12、粉色 2px 渐变描边 —— 我们此前一段都没有。
 */
import { useCallback, useEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import { Link } from '@/core/i18n/navigation';
import type { DirectorProject } from '@/shared/contracts/director';

import {
  DirectorProjectCover,
  RAISED_SURFACE_CLASS,
} from './director-project-cover';
import type { DirectorProjectMenuAction } from './director-project-menu';
import {
  DirectorProjectCardMenu,
  DirectorProjectSheet,
} from './director-project-menu';
import { UNTITLED_PROJECT } from './director-project-meta';

/**
 * 2px 的 padding 区被涂上渐变,content-box 那层被 xor 掉,于是只剩一圈框。
 * 用 border-image 做不出这种带圆角的渐变边。
 */
export const HOVER_GRADIENT_BORDER_STYLE: CSSProperties = {
  padding: '2px',
  background: 'linear-gradient(150deg, #FFCBEF 0%, #FB23C2 100%)',
  WebkitMask:
    'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
  WebkitMaskComposite: 'xor',
  mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
  maskComposite: 'exclude',
};

/**
 * 四角**不等圆**:左下/右上 8px、左上/右下 2px —— 是一枚叶形而不是圆角矩形。
 */
export function DirectorProjectBadge({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`font-display flex h-[24px] items-center justify-center rounded-tl-[2px] rounded-tr-[8px] rounded-br-[2px] rounded-bl-[8px] bg-[#bfff40] px-[6px] py-[3px] text-[12px] leading-[16px] font-bold text-black shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)] ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * 剧集徽章(0107,ADR 0008):有集的项目卡在封面角标位出
 * 「Series · N episodes」;单体项目不出(与 Example 角标同一位,
 * 真项目卡与 Example 卡不会同时有)。
 */
export function directorSeriesBadge(
  project: Pick<DirectorProject, 'episodeCount'>
): string | undefined {
  const count = project.episodeCount ?? 0;
  if (count <= 0) return undefined;
  return `Series · ${count} episode${count === 1 ? '' : 's'}`;
}

/**
 * 项目卡点击目标(0107):多集剧(episodeCount > 1)先进剧集管理页
 * 直达最新 story 的编辑器。空项目没有 story 可去,回 undefined(卡退化成
 * 非链接的 div,与改名中同款)。
 */
export function directorProjectHref(
  project: Pick<DirectorProject, 'id' | 'latestStoryId' | 'episodeCount'>
): string | undefined {
  if ((project.episodeCount ?? 0) > 1) {
    return `/suite/director/projects/${project.id}`;
  }
  return project.latestStoryId
    ? `/suite/director/${project.latestStoryId}?mode=chat&projectId=${project.id}`
    : undefined;
}

function focusAndSelect(input: HTMLInputElement | null) {
  if (!input) return;
  input.focus({ preventScroll: true });
  input.select();
}

/**
 * 卡标题 —— 非改名态是 `<p>`,改名态**原地**换成同尺寸的 `<input>`。
 *
 * 1. **Enter 走捕获阶段**(`addEventListener('keydown', h, true)` +
 *    `stopImmediatePropagation`):卡本体是 `<Link>`,冒泡阶段的回车会被
 *    上层当成「激活链接」而跳走。
 * 2. **rAF + 0ms + 50ms 三次重试聚焦**:菜单关闭那几帧 Radix 会把焦点还给
 *    trigger,只 autoFocus 一次会被抢走。
 * 3. **失焦即提交**,但由「提交按钮/回车」触发的失焦要跳过(`skipBlur`),
 *    否则同一次改名会提交两遍。
 */
function DirectorProjectCardTitle({
  title,
  isRenaming,
  isSubmitting,
  onRenameSubmit,
  onRenameCancel,
}: {
  title: string;
  isRenaming: boolean;
  isSubmitting: boolean;
  onRenameSubmit?: (next: string) => void;
  onRenameCancel?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const skipBlur = useRef(false);
  const latest = useRef({ title, isSubmitting, onRenameSubmit, onRenameCancel });
  useEffect(() => {
    latest.current = { title, isSubmitting, onRenameSubmit, onRenameCancel };
  });

  const commit = useCallback(() => {
    const current = latest.current;
    if (current.isSubmitting) return;
    const next = (inputRef.current?.value ?? '').trim();
    if (next && next !== current.title) current.onRenameSubmit?.(next);
    else current.onRenameCancel?.();
  }, []);

  const commitFromKey = useCallback(() => {
    skipBlur.current = true;
    commit();
  }, [commit]);

  useEffect(() => {
    if (!isRenaming) return;
    focusAndSelect(inputRef.current);
    const frame = requestAnimationFrame(() => focusAndSelect(inputRef.current));
    const t0 = window.setTimeout(() => focusAndSelect(inputRef.current), 0);
    const t1 = window.setTimeout(() => focusAndSelect(inputRef.current), 50);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(t0);
      window.clearTimeout(t1);
    };
  }, [isRenaming]);

  useEffect(() => {
    if (!isRenaming) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const input = inputRef.current;
      if (!input || document.activeElement !== input) return;
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      commitFromKey();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [isRenaming, commitFromKey]);

  if (!isRenaming) {
    return (
      <p
        data-notranslate={title ? '' : undefined}
        className="min-w-0 flex-1 truncate text-[15px] leading-[24px] font-semibold tracking-[-0.08px] text-white"
      >
        {title || UNTITLED_PROJECT}
      </p>
    );
  }

  return (
    <form
      className="min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        commitFromKey();
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>
        Save
      </button>
      <input
        ref={inputRef}
        type="text"
        name="story-title"
        defaultValue={title}
        maxLength={200}
        autoFocus
        disabled={isSubmitting}
        placeholder={UNTITLED_PROJECT}
        onBlur={() => {
          if (skipBlur.current) {
            skipBlur.current = false;
            return;
          }
          commit();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            skipBlur.current = true;
            latest.current.onRenameCancel?.();
          }
        }}
        onFocus={(event) => event.currentTarget.select()}
        className="h-[24px] w-full min-w-0 rounded-[8px] border border-solid border-transparent bg-transparent px-[4px] py-0 text-[15px] leading-[24px] font-semibold tracking-[-0.08px] text-white outline-none transition-colors selection:bg-[#fb23c2]/30 placeholder:font-normal placeholder:text-[#8a9095] hover:border-white/15 hover:bg-[#090a0a] focus:border-[#fb23c2] focus:bg-[#090a0a]"
      />
    </form>
  );
}

export interface DirectorProjectCardProps {
  title: string;
  /** 副标题(「Edited …」);Example 卡没有这一行。 */
  meta?: ReactNode;
  /** 抽屉头部要一串纯文本的同一份 meta。 */
  metaText?: string;
  coverUrl: string | null;
  /** 角标文案(目前只有 `Example`)。 */
  badge?: string;
  href?: string;
  /** 未登录时拦住导航并弹登录 —— 返回 false 表示已拦下。 */
  onNavigate?: () => boolean;
  onMenuAction?: (action: DirectorProjectMenuAction) => void;
  isRenaming?: boolean;
  isRenameSubmitting?: boolean;
  onRenameSubmit?: (next: string) => void;
  onRenameCancel?: () => void;
  /**
   * `grid` = 撑满网格单元(全量页)。两者只差卡根的宽度约束。
   */
  layout?: 'carousel' | 'grid';
}

export function DirectorProjectCard({
  title,
  meta,
  metaText,
  coverUrl,
  badge,
  href,
  onNavigate,
  onMenuAction,
  isRenaming = false,
  isRenameSubmitting = false,
  onRenameSubmit,
  onRenameCancel,
  layout = 'carousel',
}: DirectorProjectCardProps) {
  const width =
    layout === 'grid' ? 'w-full' : 'w-[260px] shrink-0 sm:w-[320px]';
  const root = `group relative flex ${width} flex-col gap-[12px]`;

  const body = (
    <>
      <div className="relative aspect-video w-full rounded-[16px] p-0 transition-[padding] duration-200 ease-out group-hover:p-[6px] has-data-[state=open]:p-[6px]">
        <div className="relative size-full overflow-hidden rounded-[16px] border border-solid border-white/10 transition-[border-radius] duration-200 ease-out group-hover:rounded-[12px] has-data-[state=open]:rounded-[12px]">
          <div data-notranslate="true" className="absolute inset-0">
            <DirectorProjectCover
              url={coverUrl}
              alt={title}
              sizes={layout === 'grid' ? '(min-width:1280px) 25vw, 33vw' : '320px'}
            />
          </div>
          {badge ? (
            <DirectorProjectBadge className="absolute bottom-[8px] left-[8px]">
              {badge}
            </DirectorProjectBadge>
          ) : null}
        </div>
        <span
          aria-hidden="true"
          style={HOVER_GRADIENT_BORDER_STYLE}
          className="pointer-events-none absolute inset-0 rounded-[16px] opacity-0 transition-opacity duration-200 ease-out group-hover:opacity-100 has-data-[state=open]:opacity-100"
        />
        {onMenuAction ? (
          <div className="absolute top-[10px] right-[10px] hidden opacity-0 transition-opacity duration-200 ease-out group-hover:opacity-100 has-data-[state=open]:opacity-100 md:block">
            <DirectorProjectCardMenu onAction={onMenuAction} />
          </div>
        ) : null}
      </div>

      <div className="relative flex w-full flex-col gap-[2px] px-[2px]">
        <div className="flex items-center gap-[10px]">
          <DirectorProjectCardTitle
            title={title}
            isRenaming={isRenaming}
            isSubmitting={isRenameSubmitting}
            onRenameSubmit={onRenameSubmit}
            onRenameCancel={onRenameCancel}
          />
          {onMenuAction ? (
            <div className="md:hidden">
              <DirectorProjectSheet
                title={title}
                meta={metaText}
                coverUrl={coverUrl}
                onRenameSubmit={(next) => onRenameSubmit?.(next)}
                onDelete={() => onMenuAction('delete')}
              />
            </div>
          ) : null}
        </div>
        {meta ? (
          <p className="w-full truncate text-[12px] leading-[16px] tracking-[0.05px] text-[#8a9095]">
            {meta}
          </p>
        ) : null}
      </div>
    </>
  );

  /*
   * 不退化的话,点输入框(或点它旁边的空白)会当成点了链接跳走。
   */
  if (!href || isRenaming) {
    return (
      <div data-name="My Stories Card" className={root}>
        {body}
      </div>
    );
  }

  return (
    <Link
      href={href}
      data-name="My Stories Card"
      className={`${root} cursor-pointer`}
      onClick={(event) => {
        if (onNavigate && !onNavigate()) event.preventDefault();
      }}
    >
      {body}
    </Link>
  );
}

/**
 * 首屏没有它时,真项目卡是「凭空插入」的 —— 轨会先空着再突然弹一排。
 */
export function DirectorProjectCardSkeleton({
  layout = 'carousel',
}: {
  layout?: 'carousel' | 'grid';
}) {
  const width =
    layout === 'grid' ? 'w-full' : 'w-[260px] shrink-0 sm:w-[320px]';
  return (
    <div className={`flex ${width} flex-col gap-[12px]`}>
      <div className="aspect-video w-full animate-pulse rounded-[16px] bg-white/[0.06]" />
      <div className="flex w-full flex-col gap-[6px] px-[2px]">
        <div className="h-[18px] w-[60%] animate-pulse rounded-[4px] bg-white/[0.06]" />
        <div className="h-[12px] w-[40%] animate-pulse rounded-[4px] bg-white/[0.06]" />
      </div>
    </div>
  );
}

/**
 * 底部那块 42px 的占位是为了让它与旁边的卡等高(卡的标题 24 + gap 2 + meta 16)。
 */
export function DirectorAllProjectsCard({ href }: { href: string }) {
  return (
    <Link
      href={href}
      data-name="All Project Card"
      className="group relative flex w-[150px] shrink-0 cursor-pointer flex-col gap-[12px]"
    >
      <div className="relative flex flex-1 p-0 transition-[padding] duration-200 ease-out group-hover:p-[4px]">
        <div
          className={`flex flex-1 flex-col items-center justify-center rounded-[16px] border border-solid border-white/10 transition-[border-radius] duration-200 ease-out group-hover:rounded-[12px] ${RAISED_SURFACE_CLASS}`}
        >
          <span className="text-[15px] leading-[24px] font-semibold tracking-[-0.08px] whitespace-nowrap text-white">
            All Project →
          </span>
        </div>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[16px] border-2 border-[#fb23c2] opacity-0 transition-opacity duration-200 ease-out group-hover:opacity-100"
        />
      </div>
      <div aria-hidden className="h-[42px] w-full" />
    </Link>
  );
}
