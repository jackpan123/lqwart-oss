'use client';

/**
 * 签名 `{title, action, onMore}`;我们此前是各区块自己写一行 flex。
 *
 * 两个易漏的细节:
 * - h2 有窄屏档(20px/22px)与宽屏档(26px/40px),我们此前恒 22px;
 * - `More →` 的箭头单独套 `font-sans` —— Bricolage Grotesque 里 `→` 的字形
 *
 * 命名带 `director-project-` 前缀只是当前的文件归属;它没有任何 Director
 * 语义,装配阶段可以直接搬去 `blocks/common` 给 Quick Starts 一起用。
 */
import type { ReactNode } from 'react';

import { Link } from '@/core/i18n/navigation';
import { useAppContext } from '@/shared/contexts/app';

import { IconAddFill } from './director-project-icons';

/**
 * 一条**真建空项目**的路由;我们的对应路由是 `/suite/director/new`
 * (空镜头我们在建 story 时就播种了,不需要那个查询参数)。
 *
 * 「能不能建」等价于「登录没」,未登录整颗不渲染。
 *
 * 用 `<Link prefetch={false}>`:预取只会取到 `/suite/director/new` 那张空壳
 * 客户端页(项目在它的 effect 里才建),但没必要为一次性跳转多拉一次载荷。
 */
export function DirectorCreateNewButton() {
  const { user } = useAppContext();
  if (!user) return null;
  return (
    <Link
      href="/suite/director/new"
      prefetch={false}
      className="hidden h-9 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-white pr-[16px] pl-[14px] text-[13px] font-bold text-[#0b0c0e] transition-colors hover:bg-white/90 md:inline-flex"
    >
      <IconAddFill className="size-4" />
      Create New
    </Link>
  );
}

export function DirectorProjectSectionHeader({
  title,
  action,
  moreHref,
}: {
  title: string;
  /** 标题右侧紧挨着的按钮(这里是 `Create New`);无权限时传 null。 */
  action?: ReactNode;
  /** 右端的 `More →`;不给就不渲染。 */
  moreHref?: string;
}) {
  return (
    <div className="flex w-full items-center justify-between gap-[8px] px-[8px]">
      <div className="flex min-w-0 items-center gap-[8px] md:gap-[12px]">
        <h2 className="font-display truncate text-[20px] leading-[22px] font-semibold tracking-[-0.12px] text-white md:text-[26px] md:leading-[40px]">
          {title}
        </h2>
        {action}
      </div>
      {moreHref ? (
        <Link
          href={moreHref}
          prefetch
          className="font-display shrink-0 cursor-pointer text-[12px] leading-[16px] font-semibold tracking-[-0.12px] whitespace-nowrap text-[#b0b4ba] transition-colors hover:text-white md:text-[16px] md:leading-[40px]"
        >
          More <span className="font-sans">→</span>
        </Link>
      ) : null}
    </div>
  );
}
