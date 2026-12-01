import type { CSSProperties, ReactNode } from 'react';

import { SidebarInset, SidebarProvider } from '@/shared/components/ui/sidebar';
import type { Sidebar } from '@/shared/types/blocks/dashboard';

import { AdminSidebar } from './sidebar';

const LAYOUT_VARS = {
  '--sidebar-width': 'calc(var(--spacing) * 72)',
  '--header-height': 'calc(var(--spacing) * 14)',
} as CSSProperties;

/** Admin shell: collapsible sidebar plus the page content. */
export function DashboardLayout({ children, sidebar }: { children: ReactNode; sidebar: Sidebar }) {
  return (
    <SidebarProvider style={LAYOUT_VARS}>
      {sidebar ? <AdminSidebar config={sidebar} variant={sidebar.variant ?? 'inset'} /> : null}
      <SidebarInset>{children}</SidebarInset>
    </SidebarProvider>
  );
}
