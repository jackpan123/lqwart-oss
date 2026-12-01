'use client';

/**
 * ```
 * <QuickStartDialogProvider>                       ← 弹窗中枢（?quickStart= 深链 / 草稿）
 *   <div data-testid="story-page"
 *        className="relative flex h-full w-full flex-col overflow-hidden">
 *     <div ref={k} className="isolate flex h-full w-full flex-col overflow-y-auto">
 *       <Hero chatboxAnchorRef={N}/>              ← 满宽，在内容带之外
 *       <div className="mx-auto flex w-full max-w-[1800px] flex-col
 *                       items-center gap-[40px] pt-[40px] pb-[80px]">
 *         {hasProjects ? [Projects, QuickStarts] : [QuickStarts, Projects]}
 *         <Inspirations/>
 *       </div>
 *     </div>
 *     {Quick Start 列表覆盖层}                     ← 移动端 portal 到 body
 *     <FloatingComposer mainInView={L}/>          ← hero 出屏才现身
 *   </div>
 * </QuickStartDialogProvider>
 * ```
 *
 * 这一版换掉的四件事（旧壳是 `<div className="pb-24">` 四块直排）：
 *
 *    IntersectionObserver、Inspirations 胶囊的滚动观察、以及吸顶头的定位。
 *    以前滚动条在 app-shell 里，`absolute bottom-0` 的浮层没有参照物、
 *    观察器也没有正确的 root。
 * 2. **内容带**：`max-w-[1800px]` 居中 + 区块间 40px + 上 40 下 80
 *    有项目（或还在加载）时 Projects 在前，**已加载且零项目**才把 Quick Starts
 * 4. **Quick Start 列表覆盖层由页面托管**：桌面 `absolute inset-0 z-40`
 *    （只盖页面区，不盖侧栏/顶栏），移动端 `fixed inset-0 z-30` + portal 到
 *    body；`?quickStartList` 深链在这里消费掉再把参数抹回去。
 *
 * 验收与回归有稳定抓手。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { createPortal } from 'react-dom';

import { StudioProjects } from '@/shared/blocks/studio/studio-projects';
import type { CommunityPost } from '@/shared/contracts/community';
import { useIsMobile } from '@/shared/hooks/use-mobile';
import { cn } from '@/shared/lib/utils';

import { QUICK_START_SEEDS } from './data';
import {
  createDirectorComposerStore,
  DirectorComposerContext,
  useDirectorComposerDraftSync,
} from './director-composer-store';
import { DirectorFloatingComposer } from './director-floating-composer';
import { DirectorHero, type DirectorHeroHandle } from './director-hero';
import { DirectorInspirations } from './director-inspirations';
import { useDirectorProjects } from './director-project-actions';
import { DirectorProjectsRow } from './director-projects-row';
import { QuickStartDialogProvider } from './quick-start-dialog-provider';
import { QuickStartListPage, QuickStarts } from './quick-starts';
import { toStoryType } from './story-types';
import { takeDirectorFeedSeed } from './use-category-feed';

export function DirectorHome() {
  const search = useSearchParams();
  if (
    !search.has('quickStart') &&
    !search.has('quickStartList') &&
    !search.has('category')
  )
    return <StudioProjects />;
  /* 弹窗中枢包在最外层：Quick Starts 的卡、移动 carousel、列表覆盖层三处
     入口都走 `useOpenQuickStartDialog()`，不用一层层穿 props。 */
  return (
    <QuickStartDialogProvider>
      <DirectorStoryPage />
    </QuickStartDialogProvider>
  );
}

function DirectorStoryPage() {
  const heroRef = useRef<DirectorHeroHandle>(null);
  /** 页面自己的滚动容器 —— 浮动框与吸顶头都以它为参照。 */
  const scrollRootRef = useRef<HTMLDivElement>(null);
  /** hero 输入卡的锚点：它出屏 = 浮动框现身。 */
  const chatboxAnchorRef = useRef<HTMLDivElement>(null);

  /* `useIsMobile` 水合前恒返回 false —— 服务端与首帧都走非 portal 分支，
     不必再加一道 mounted 闸（那会多一轮级联渲染）。 */
  const isMobile = useIsMobile();
  const [view, setView] = useState<'main' | 'quick-start'>('main');
  const [mainInView, setMainInView] = useState(true);

  /* 落地页 composer 的共享状态：懒初始化，整页只建一次。模块级单例不行 ——
     hero 与底部浮动框都是这一份的视图，哪边打字/挂图另一边都跟着走。 */
  const [store] = useState(createDirectorComposerStore);
  /* 草稿（跨刷新持久化）整页只此一处读写，见 store 头注。 */
  useDirectorComposerDraftSync(store);

  /*
   * 项目列表提到壳这一层：区块顺序要按「有没有项目」翻转，那就得先知道有
   * 没有。同一份状态注入给 `DirectorProjectsRow`，否则两处各拉一遍同一个
   * 端点（区块内部有 `enabled` 闸就是为这个留的）。
   */
  const projectList = useDirectorProjects();
  const hasProjects = !projectList.loaded || projectList.projects.length > 0;

  /* ---------------- 深链 ---------------- */

  /*
   * 就是 `replaceState` 而不是 router.replace —— 不想在历史里留一格）。
   * 这个 effect 必须在 `QuickStarts` 之前拿到参数：它是子组件、effect 先跑，
   * 所以区块内部那份兜底逻辑（`onMoreClick` 没传时才生效）不会与这里打架。
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('quickStartList') == null) return;
    setView('quick-start');
    params.delete('quickStartList');
    const query = params.toString();
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}`
    );
    // 只在首载消费一次。
  }, []);

  /*
   * 三条会预填 hero 的入口，优先级从高到低：
   *  1. feed 页 / 帖子详情页点「Direct this」跳回来的种子（sessionStorage，
   *     取即删）；
   *  2. `?quickStart={陌生 slug}` —— 十个正规品类由 Provider 开弹窗，认不出的
   *     旧书签退回把起句填进输入框，总比什么也不发生强；
   *  3. `?workflow=` —— 只聚焦，不填词。
   */
  useEffect(() => {
    const seed = takeDirectorFeedSeed();
    if (seed) {
      heroRef.current?.focusComposer(seed.prompt);
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const quickStart = params.get('quickStart');
    if (quickStart) {
      if (toStoryType(quickStart)) return;
      const fallback = QUICK_START_SEEDS[quickStart];
      if (fallback) heroRef.current?.focusComposer(fallback);
      return;
    }
    if (params.get('workflow')) heroRef.current?.focusComposer();
    // 只在首载消费一次深链，后续参数变化不再抢焦点。
  }, []);

  /* ---------------- 浮动框的显隐判据 ---------------- */

  useEffect(() => {
    const anchor = chatboxAnchorRef.current;
    const root = scrollRootRef.current;
    if (!anchor || !root) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setMainInView(entry.isIntersecting);
      },
      { root, threshold: 0 }
    );
    observer.observe(anchor);
    return () => observer.disconnect();
  }, []);

  /* ---------------- Inspirations 的「Direct this」 ---------------- */

  /*
   * composer 并展开底部浮动框（`fillFromStoryPostSeed`）。用户这时正停在
   * Inspirations 那一屏，浮动框就在他视线下方 —— 跳回 hero 反而要滚一大段。
   */
  const handleDirect = useCallback(
    (post: CommunityPost) => store.fillFromPostSeed(post.seed),
    [store]
  );

  const projectsRow = <DirectorProjectsRow list={projectList} />;
  const quickStarts = (
    <QuickStarts onMoreClick={() => setView('quick-start')} />
  );

  const quickStartOverlay = (
    <AnimatePresence>
      {view === 'quick-start' ? (
        <motion.div
          key="quick-start-overlay"
          className={cn(
            'bg-[#090a0a]',
            isMobile ? 'fixed inset-0 z-30' : 'absolute inset-0 z-40'
          )}
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        >
          <QuickStartListPage onBack={() => setView('main')} />
        </motion.div>
      ) : null}
    </AnimatePresence>
  );

  return (
    <DirectorComposerContext.Provider value={store}>
      <div
        data-testid="story-page"
        className="relative flex h-full w-full flex-col overflow-hidden bg-[#090a0a]"
      >
        <div
          ref={scrollRootRef}
          className="isolate flex h-full w-full flex-col overflow-y-auto"
        >
          <DirectorHero ref={heroRef} chatboxAnchorRef={chatboxAnchorRef} />
          <div className="mx-auto flex w-full max-w-[1800px] flex-col items-center gap-[40px] pt-[40px] pb-[80px]">
            {hasProjects ? (
              <>
                {projectsRow}
                {quickStarts}
              </>
            ) : (
              <>
                {quickStarts}
                {projectsRow}
              </>
            )}
            <DirectorInspirations onDirect={handleDirect} />
          </div>
        </div>

        {/* 移动端覆盖层要盖住整个视口（含侧栏抽屉），所以 portal 到 body。 */}
        {isMobile
          ? createPortal(quickStartOverlay, document.body)
          : quickStartOverlay}

        <DirectorFloatingComposer mainInView={mainInView} />
      </div>
    </DirectorComposerContext.Provider>
  );
}
