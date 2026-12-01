import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * shared/blocks/icons/oa),两者的调用面都只有 size/className。
 */
export type SidebarIcon = ComponentType<{ size?: number; className?: string }>;

export type SidebarItem = {
  label: string;
  href: string;
  icon?: SidebarIcon;
  iconActive?: SidebarIcon;
  badge?: 'NEW';
  /**
   * 卡片型侧栏项(CHAT 组)的副标题 —— 常态藏着,hover 才淡入
   * (渲染见 app-sidebar 的 AgentCard)。普通行不给这个字段。
   */
  subtitle?: string;
  chevron?: boolean;
  /** pinned tools 左侧的方形缩略图 URL(镜像在自有 CDN 上)。 */
  thumb?: string;
};

export type SidebarGroup = {
  label: string;
  /** 'create-grid': first item is a full row, the rest render in a 2-col grid */
  layout?: 'create-grid';
  items: SidebarItem[];
};

export type ToolItem = {
  label: string;
  href: string;
};

export type ToolGroup = {
  key: string;
  label: string;
  icon: LucideIcon;
  items: ToolItem[];
};

export type SuiteTool = {
  title: string;
  description: string;
  href: string;
  image: string;
  badge?: 'NEW';
  /**
   * 这张卡代表的**工具 slug**,只在 `href` 指向的不是该工具的工作台时才写。
   *
   * 侧栏钉选行的缩略图是按 slug 从 SUITE_TOOLS 借的,默认取 `href` 尾段 ——
   * 对绝大多数卡这就是对的。但 Text to Video 的 href 是营销落地页
   * `/ai-video-generator`(它有自己的 SEO 位置,不该 302 走),尾段跟工具 slug
   * `create-video` 对不上,于是那行借不到图、掉成灰占位块。给这类卡显式写
   * `toolSlug`,把「链接去哪」和「这是哪个工具」两件事分开。
   */
  toolSlug?: string;
};

