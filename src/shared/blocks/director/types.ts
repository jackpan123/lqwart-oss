import type { LucideIcon } from 'lucide-react';

/**
 * Quick Start 卡的形状已经迁到 `quick-start-cards.ts` 的 `QuickStartCardDef`
 * (带 type / description / 3x4 / mobile / config,单一注册表)。这里只留
 * Inspirations 胶囊与示例项目还在用的两个形状。
 */
export interface DirectorChipItem {
  key: string;
  label: string;
  icon: LucideIcon;
}

export interface DirectorExampleProject {
  slug: string;
  title: string;
  coverKey: string;
}
