'use client';

/**
 * `/suite/director/projects` —— 首页「More →」的落地页,全量项目网格。
 *
 * 这一版做了三件事:
 * 1. **卡本体换成与首页轨同一个 `DirectorProjectCard`**。此前这里另写了一套
 *    `ProjectCell`(封面上两颗铅笔/垃圾桶圆钮 + 标题下另起一行的输入框),
 *    与轨里那张卡结构、类名、交互全不同,连 Example 卡的 JSX 都各抄一遍。
 *    触底靠 IntersectionObserver,加载中铺骨架卡。
 *    Example 卡补位。旧文案「No projects yet — start one from the Director
 *    page.」还会与「网格里明明铺着 7 张 Example 卡」自相矛盾。
 *
 * 圆钮改名/删除这套旧形态在触屏上等于不可用(靠 `group-hover:opacity-100`
 * 显形,手机没有 hover);新卡的窄屏形态是标题右侧的 ⋮ + 底部抽屉。
 */
import { useEffect, useRef } from 'react';
import { useLocale } from 'next-intl';

import { Link } from '@/core/i18n/navigation';
import { AssetConfirmDialog } from '@/shared/blocks/image-suite/asset-confirm-dialog';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { StudioProjects } from '@/shared/blocks/studio/studio-projects';
import { useAppContext } from '@/shared/contexts/app';

import { EXAMPLE_PROJECTS } from './data';
import {
  directorDeleteDialogCopy,
  useDirectorProjects,
} from './director-project-actions';
import {
  DirectorProjectCard,
  DirectorProjectCardSkeleton,
  directorProjectHref,
  directorSeriesBadge,
} from './director-project-card';
import { IconArrowLeft01Bold } from './director-project-icons';
import {
  directorProjectMeta,
  directorProjectMetaText,
} from './director-project-meta';
import { DIRECTOR_EXAMPLES } from './example-data';

const PAGE_SIZE = 24;

const SKELETONS = Array.from({ length: PAGE_SIZE }, (_, i) => `sk-${i}`);

export function DirectorProjectsPage({
  embedded = false,
}: { embedded?: boolean } = {}) {
  return embedded ? (
    <LegacyDirectorProjectsPage embedded />
  ) : (
    <StudioProjects />
  );
}

function LegacyDirectorProjectsPage({
  embedded = false,
}: { embedded?: boolean } = {}) {
  const locale = useLocale();
  const { user, openSignModal } = useAppContext();
  const list = useDirectorProjects({ pageSize: PAGE_SIZE });
  const sentinelRef = useRef<HTMLDivElement>(null);
  /* 解构出稳定引用:`list` 本身每次渲染都是新对象,直接进依赖会每帧重挂。 */
  const { hasMore, loadMore } = list;

  /*
   * 触底加载。哨兵挂在网格下方 200px 处的一个空 div 上;`hasMore` 变假时
   * 直接断掉观察 —— 留着的话每次滚动都会白跑一次 `loadMore()`。
   */
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadMore]);

  const guardNavigate = () => {
    if (user) return true;
    openSignModal();
    return false;
  };

  const deleteCopy = directorDeleteDialogCopy(list.deleteTarget);
  /* 全量页不封顶 10 张,Example 卡只在一条真项目都没有时垫底。 */
  const examples = list.loaded && !list.projects.length ? EXAMPLE_PROJECTS : [];

  return (
    /*
     * 未登录 SSR):容器 `max-w-[1800px] gap-[24px] px-[16px] pb-[80px]
     * sm:px-[24px] lg:px-[60px]`、头部 `sticky top-0 pt-[12px] pb-[8px]
     * md:pt-[24px]`、网格 `grid-cols-2 gap-[16px] md:grid-cols-3
     * lg:grid-cols-4`。那份快照的加载态铺的正是 **24 张**骨架卡 —— 与
     * `useInfiniteStories` 的默认页大小 24 对上,是 PAGE_SIZE 的实证。
     */
    <div
      className={`mx-auto flex w-full max-w-[1800px] flex-col px-[16px] pb-[80px] sm:px-[24px] ${embedded ? 'gap-[12px] lg:px-[32px]' : 'gap-[24px] lg:px-[60px]'}`}
    >
      {!embedded && (
        <div className="sticky top-0 z-10 flex items-center gap-[8px] bg-[#090a0a] pt-[12px] pb-[8px] md:pt-[24px]">
          <Link
            href="/suite/director"
            aria-label="Back to Director"
            className="flex size-[32px] shrink-0 items-center justify-center rounded-[8px] text-[#b0b4ba] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <IconArrowLeft01Bold className="size-[16px]" />
          </Link>
          <h1 className="font-display min-w-0 truncate text-[20px] leading-[28px] font-semibold tracking-[-0.48px] text-white sm:text-[24px] sm:leading-[32px]">
            Director Projects
          </h1>
        </div>
      )}

      <div className="grid grid-cols-2 gap-[16px] md:grid-cols-3 lg:grid-cols-4">
        {!list.loaded
          ? SKELETONS.map((key) => (
              <DirectorProjectCardSkeleton key={key} layout="grid" />
            ))
          : list.projects.map((project) => {
              const meta = directorProjectMeta(project.updatedAt, locale);
              return (
                <DirectorProjectCard
                  key={project.id}
                  layout="grid"
                  title={project.name}
                  badge={directorSeriesBadge(project)}
                  meta={
                    meta.relative ? (
                      <>
                        {meta.label}{' '}
                        <span data-notranslate="true">{meta.relative}</span>
                      </>
                    ) : (
                      meta.label
                    )
                  }
                  metaText={directorProjectMetaText(project.updatedAt, locale)}
                  coverUrl={project.coverUrl}
                  href={directorProjectHref(project)}
                  onNavigate={guardNavigate}
                  onMenuAction={
                    list.canManage
                      ? (action) => list.onMenuAction(project, action)
                      : undefined
                  }
                  isRenaming={list.renamingId === project.id}
                  isRenameSubmitting={list.renameSubmittingId === project.id}
                  onRenameSubmit={(next) => list.submitRename(project, next)}
                  onRenameCancel={list.cancelRename}
                />
              );
            })}

        {examples.map((example) => (
          <DirectorProjectCard
            key={example.slug}
            layout="grid"
            title={example.title}
            badge="Example"
            coverUrl={assetUrl(example.coverKey)}
            href={
              DIRECTOR_EXAMPLES[example.slug]
                ? `/suite/director/example/${example.slug}`
                : undefined
            }
            onNavigate={guardNavigate}
          />
        ))}

        {list.loadingMore
          ? SKELETONS.slice(0, 4).map((key) => (
              <DirectorProjectCardSkeleton key={`more-${key}`} layout="grid" />
            ))
          : null}
      </div>

      <div ref={sentinelRef} aria-hidden className="h-px w-full" />

      <AssetConfirmDialog
        open={Boolean(list.deleteTarget)}
        onOpenChange={(open) => {
          if (!open) list.cancelDelete();
        }}
        title={deleteCopy.title}
        description={deleteCopy.description}
        confirmLabel={list.deleting ? 'Deleting...' : 'Delete'}
        cancelLabel="Cancel"
        destructive
        onConfirm={list.confirmDelete}
      />
    </div>
  );
}
