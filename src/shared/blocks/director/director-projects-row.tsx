'use client';

/**
 * 入口页「Director Projects」卡片轨。
 *
 * - 轨里**最多 10 张**真项目卡,超出时轨尾出一张「All Project →」;
 * - Example 卡只作**填充**,取 `10 - 真项目数` 张(真项目 ≥10 时一张不出);
 * - 加载中铺 4 张骨架卡,而不是空轨后突然弹一排;
 * - 卡本体、封面、hover 三段动效、⋮ 菜单、就地改名全在 `DirectorProjectCard`
 *   里,与 `/suite/director/projects` 全量页共用一份。
 *
 * (`gap-[40px] pt-[40px] pb-[80px] max-w-[1800px] mx-auto`),不是各区块的
 * `mt-*`。装配 `director-home.tsx` 时要补那层容器。
 */
import { useLocale } from 'next-intl';

import { AssetConfirmDialog } from '@/shared/blocks/image-suite/asset-confirm-dialog';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { useAppContext } from '@/shared/contexts/app';

import { EXAMPLE_PROJECTS } from './data';
import { DIRECTOR_EXAMPLES } from './example-data';
import {
  directorDeleteDialogCopy,
  useDirectorProjects,
  type DirectorProjectListState,
} from './director-project-actions';
import {
  DirectorAllProjectsCard,
  DirectorProjectCard,
  DirectorProjectCardSkeleton,
  directorProjectHref,
  directorSeriesBadge,
} from './director-project-card';
import { DirectorProjectCarousel } from './director-project-carousel';
import {
  directorProjectMeta,
  directorProjectMetaText,
} from './director-project-meta';
import {
  DirectorCreateNewButton,
  DirectorProjectSectionHeader,
} from './director-project-section-header';

const ROW_LIMIT = 10;

const SKELETONS = ['sk-1', 'sk-2', 'sk-3', 'sk-4'];

export { useDirectorProjects } from './director-project-actions';

export function DirectorProjectsRow({
  list: injectedList,
}: {
  /**
   * 由宿主持有的同一份列表状态。`director-home.tsx` 要按「有没有项目」决定
   * 那一层先知道有没有项目 —— 不注入的话两处各拉一遍同一个端点。
   */
  list?: DirectorProjectListState;
}) {
  const locale = useLocale();
  const { user, openSignModal } = useAppContext();
  /* 宿主注入了列表就不再自己拉一遍(hook 不能条件调用,用 enabled 闸)。 */
  const ownList = useDirectorProjects({ enabled: !injectedList });
  const list = injectedList ?? ownList;

  const shown = list.projects.slice(0, ROW_LIMIT);
  const overflow = list.projects.length > ROW_LIMIT;
  /*
   * 加载中同样不出 —— 否则会先铺 7 张示例,数据回来再被真卡挤走,轨会跳。
   */
  const examples = list.loaded
    ? EXAMPLE_PROJECTS.slice(
        0,
        Math.max(0, ROW_LIMIT - list.projects.length)
      )
    : [];

  /** 未登录点卡:拦住导航弹登录,而不是跳到一个必然要登录的页面。 */
  const guardNavigate = () => {
    if (user) return true;
    openSignModal();
    return false;
  };

  const deleteCopy = directorDeleteDialogCopy(list.deleteTarget);

  return (
    <section
      data-testid="story-page-my-stories"
      className="flex w-full flex-col items-center px-[16px] sm:px-[24px] lg:px-[32px]"
    >
      <div className="flex w-full flex-col gap-[24px]">
        <DirectorProjectSectionHeader
          title="Director Projects"
          moreHref="/suite/director/projects"
          action={<DirectorCreateNewButton />}
        />

        <DirectorProjectCarousel>
          {!list.loaded
            ? SKELETONS.map((key) => <DirectorProjectCardSkeleton key={key} />)
            : shown.map((project) => {
                const meta = directorProjectMeta(project.updatedAt, locale);
                return (
                  <DirectorProjectCard
                    key={project.id}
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
                    metaText={directorProjectMetaText(
                      project.updatedAt,
                      locale
                    )}
                    coverUrl={project.coverUrl}
                    href={directorProjectHref(project)}
                    onNavigate={guardNavigate}
                    onMenuAction={
                      list.canManage
                        ? (action) => list.onMenuAction(project, action)
                        : undefined
                    }
                    isRenaming={list.renamingId === project.id}
                    isRenameSubmitting={
                      list.renameSubmittingId === project.id
                    }
                    onRenameSubmit={(next) => list.submitRename(project, next)}
                    onRenameCancel={list.cancelRename}
                  />
                );
              })}

          {examples.map((example) => (
            <DirectorProjectCard
              key={example.slug}
              title={example.title}
              badge="Example"
              coverUrl={assetUrl(example.coverKey)}
              // 有种子的示例进只读示例编辑器;其余待逐个种入(P7 余项)。
              href={
                DIRECTOR_EXAMPLES[example.slug]
                  ? `/suite/director/example/${example.slug}`
                  : undefined
              }
              onNavigate={guardNavigate}
            />
          ))}

          {list.loaded && overflow ? (
            <DirectorAllProjectsCard href="/suite/director/projects" />
          ) : null}
        </DirectorProjectCarousel>
      </div>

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
    </section>
  );
}
