import type { ReactNode } from 'react';

import type { Brand, Button, Nav } from './common';

export interface SidebarHeader {
  brand?: Brand;
  version?: string;
  show_trigger?: boolean;
}

export interface SidebarUser {
  nav?: Nav;
  show_email?: boolean;
  show_signout?: boolean;
  signin_callback?: string;
  signout_callback?: string;
}

export interface SidebarFooter {
  nav?: Nav;
  show_locale?: boolean;
  show_theme?: boolean;
}

/** Admin sidebar configuration. */
export interface Sidebar {
  header?: SidebarHeader;
  buttons?: Button[];
  main_navs?: Nav[];
  library?: ReactNode;
  bottom_nav?: Nav;
  user?: SidebarUser;
  footer?: SidebarFooter;
  variant?: 'sidebar' | 'floating' | 'inset';
  collapsible?: 'icon' | 'offcanvas' | 'none';
}

export interface Dashboard {
  sidebar?: Sidebar;
}
