import type { ReactNode } from 'react';

/** Shared shapes for the config-driven admin/settings UI. */

export interface Image {
  src: string;
  alt?: string;
  width?: number;
  height?: number;
  className?: string;
}

export interface Brand {
  title?: string;
  description?: string;
  url?: string;
  target?: string;
  logo?: Image;
  className?: string;
}

/** A link-like item used by navs, breadcrumbs, tabs and buttons. */
export interface NavItem {
  id?: string;
  name?: string;
  title?: string;
  text?: string;
  description?: string;
  url?: string;
  target?: string;
  type?: string;
  /** Icon name (resolved by SmartIcon) or a ready element. */
  icon?: string | ReactNode;
  icon_url?: string;
  image?: Image;
  badge?: string;
  is_active?: boolean;
  is_expand?: boolean;
  children?: NavItem[];
  className?: string;
}

export interface Nav {
  id?: string;
  title?: string;
  items: NavItem[];
  className?: string;
}

export type Crumb = NavItem;
export type Tab = NavItem;

export interface Button extends NavItem {
  variant?: 'default' | 'outline' | 'ghost' | 'link' | 'destructive';
  size?: 'default' | 'sm' | 'lg' | 'icon';
  onClick?: () => void;
}

export interface UserNav extends Nav {
  show_name?: boolean;
  show_credits?: boolean;
  show_sign_out?: boolean;
}

/** Query-string driven controls above a list. */
export interface Search {
  name: string;
  title?: string;
  placeholder?: string;
  value?: string;
}

export interface FilterOption {
  label: string;
  value?: string;
}

export interface Filter {
  name: string;
  title: string;
  value?: string;
  options?: FilterOption[];
}

export interface Pagination {
  total: number;
  page: number;
  limit: number;
}
