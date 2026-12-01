'use client';

import { Suspense, useLayoutEffect, useState, type ReactNode } from 'react';

import { PinnedToolsProvider } from '@/shared/hooks/use-pinned-tools';

import { AppSidebar } from './app-sidebar';
import { AppTopbar } from './app-topbar';
import { MobileBottomNav } from './mobile-bottom-nav';

/**
 * (app) 外壳的客户端部分:持有侧栏折叠状态。
 *
 * 状态持久化走 **cookie**(不是 localStorage)—— 服务端布局能在首屏渲染前
 * 拉宽后由用户自己点开。
 */
export function AppShell({
  defaultCollapsed,
  children,
}: {
  defaultCollapsed: boolean;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  useLayoutEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1020) setCollapsed(true);
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `sidebar-collapsed=${next}; path=/; max-age=31536000; SameSite=Lax`;
  };

  return (
    // 钉选状态挂在外壳层:侧栏两态、All Tools 面板、页面内容里的 pin 角标
    // (如 /suite/image 九卡)共享同一份,点一下全站同步。
    <PinnedToolsProvider>
      <div className="flex min-h-0 flex-1">
        {/* data-console-covered:Director 全屏控制台盖住外壳时,把侧栏/顶栏
            设为 inert(键盘 Tab / 读屏不再走进看不见的导航);display:contents
            包一层只为挂属性,不进布局。 */}
        <div data-console-covered className="contents">
          <AppSidebar collapsed={collapsed} onToggle={toggle} />
        </div>
        {/* The topbar sits OUTSIDE the scroll container (reference structure):
            in-page sticky headers pin to top-0, right under it. */}
        <main className="flex min-w-0 flex-1 flex-col">
          {/* Suspense: the topbar reads useSearchParams (URL-driven modals). */}
          <div data-console-covered className="contents">
            <Suspense fallback={null}>
              <AppTopbar showBrand={collapsed} />
            </Suspense>
          </div>
          <div className="min-h-0 w-full flex-1 overflow-y-auto">
            {children}
          </div>
          <MobileBottomNav />
        </main>
      </div>
    </PinnedToolsProvider>
  );
}
