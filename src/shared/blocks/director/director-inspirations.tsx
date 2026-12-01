'use client';

/**
 * Inspirations —— **九段全渲染纵向堆叠**，不是 tab 切换。
 *
 * `See all` 在主页命中 9 次、九个 `<section id="category-director:{slug}">`
 * 同时在树上，胶囊是**锚点跳转**（点第 k 个 → 滚到第 k 段），不是筛选器。
 * /templates」—— 三处都是装饰，这一版全部换掉：
 *
 *   - 品类清单来自 `/api/community/categories?surface=director`（零帖的品类
 *     不渲染），不再是前端 9 条常量；
 *   - 每个品类一段，段内自拉自己的 10 条（进视口前 240px 才发请求）；
 *   - 每张卡带自己的 id（`/suite/director/feed/p/{id}`），`See all` 落到
 *     本品类的全量页；
 *   - 标题 + 胶囊行整条吸顶，段带 `scroll-mt-32` 给吸顶头让位。
 *
 * `#inspirations` 深链：命中哈希时滚过去并聚焦，且因为九段是懒加载、内容到位
 * 会把页面撑高，所以挂 ResizeObserver 追 4 秒；用户一动（滚轮/触摸/按键）
 * 立即撒手，不跟人抢滚动条。
 */
import { useEffect, useRef } from 'react';

import type { CommunityPost } from '@/shared/contracts/community';
import { cn } from '@/shared/lib/utils';

import {
  categoryIcon,
  DirectorCategorySection,
} from './director-category-section';
import { categorySectionId, useCategoryFeed } from './use-category-feed';

/** 区块锚点：feed 页返回链接 `/suite/director#inspirations` 的落点。 */
export const INSPIRATIONS_SECTION_ID = 'inspirations';
/** 懒加载撑高期间反复重滚的时长上限。 */
const HASH_CHASE_MS = 4000;

export function DirectorInspirations({
  onDirect,
}: {
  /**
   * 点卡上「Direct this」时把这条帖子的提示词灌进首页 composer。
   * 装配层（director-home）传 `(post) => heroRef.current?.focusComposer(post.seed.prompt)`；
   */
  onDirect?: (post: CommunityPost) => void;
}) {
  const { categories, activeCategoryId, scrollToCategory } =
    useCategoryFeed('director');
  const sectionRef = useRef<HTMLElement>(null);
  /* 品类没到之前整块不渲染 —— 锚点 effect 必须等到 section 真的在树上才跑，
     deps 写 [] 会在首帧（section 还是 null）空跑一次然后永不再来。 */
  const hasCategories = categories.length > 0;

  /* 带 #inspirations 进来时滚过去；懒加载撑高会把目标顶走，所以追一段时间。 */
  useEffect(() => {
    if (!hasCategories) return;
    if (window.location.hash !== `#${INSPIRATIONS_SECTION_ID}`) return;
    const node = sectionRef.current;
    if (!node) return;

    const scrollToSection = () => node.scrollIntoView();
    scrollToSection();
    node.focus({ preventScroll: true });

    let observer: ResizeObserver | undefined;
    let timer: number | undefined;
    const stop = () => {
      observer?.disconnect();
      if (timer !== undefined) window.clearTimeout(timer);
      for (const event of ['wheel', 'touchmove', 'keydown'] as const) {
        window.removeEventListener(event, stop);
      }
    };
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scrollToSection);
      observer.observe(node);
    }
    timer = window.setTimeout(stop, HASH_CHASE_MS);
    for (const event of ['wheel', 'touchmove', 'keydown'] as const) {
      window.addEventListener(event, stop, { passive: true });
    }
    return stop;
  }, [hasCategories]);

  /* 一个可见品类都没有（接口挂了 / 全是空品类）时整块不画。 */
  if (!hasCategories) return null;

  return (
    <section
      ref={sectionRef}
      id={INSPIRATIONS_SECTION_ID}
      tabIndex={-1}
      data-testid="story-page-inspirations"
      className="flex w-full scroll-mt-6 flex-col items-center px-[16px] focus:outline-none sm:px-[24px] lg:px-[32px]"
    >
      <div className="flex w-full flex-col">
        {/* 标题 + 胶囊整条吸顶：滚到第七段时还能一眼看见自己在哪、跳去哪。
            底色必须实心，否则下面的卡会从半透明处透上来。 */}
        <div className="sticky top-0 z-20 flex flex-col gap-[16px] bg-[#090a0a] pt-3 pb-6">
          <h2 className="px-[12px] text-[22px] leading-[32px] font-semibold tracking-[-0.52px] text-white sm:text-[26px] sm:leading-[40px]">
            Inspirations
          </h2>
          <div className="scrollbar-hide flex flex-nowrap items-center gap-1.5 overflow-x-auto px-[12px]">
            {categories.map((category) => {
              const Icon = categoryIcon(category.iconSlug ?? category.slug);
              const active = category.id === activeCategoryId;
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-current={active ? 'true' : undefined}
                  onClick={() => scrollToCategory(category.id)}
                  className={cn(
                    'inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full px-3 py-[10px] text-[13px] font-semibold whitespace-nowrap transition-none',
                    active
                      ? 'bg-[#edeef0] text-[#111113] shadow-[inset_0px_1px_0px_0px_white]'
                      : 'bg-linear-to-b from-[rgba(214,225,255,0.04)] to-[rgba(214,225,255,0.08)] text-[#edeef0] shadow-[inset_0px_1px_0px_0px_rgba(211,237,248,0.11)] hover:bg-white/10'
                  )}
                >
                  <span className="flex size-[18px] shrink-0 items-center justify-center">
                    <Icon className="size-4" />
                  </span>
                  <span className="shrink-0 text-center">{category.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex w-full flex-col gap-[20px]">
          {categories.map((category) => (
            <DirectorCategorySection
              key={category.id}
              category={category}
              onDirect={onDirect}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

/* 段元素 id 的拼法对外只有一处（feed 页返回时要按 id 定位）。 */
export { categorySectionId };
