import type { CreditLedgerEntry } from '@/shared/contracts/credits';

/**
 * 积分流水行标题 —— Credits History 弹框与 /settings/credits「Credits Records」
 * 表共用(LQW-200)。不带 'use client':设置页是服务端组件,要能直接 import。
 * spent/refunded 行优先用库里的正式展示名(canonical_model.display_name),
 * 查不到(老数据 / 模型下架)再把 kebab 模型 id 拼成标题。
 */

/** 'gpt-image-2' -> 'GPT Image 2' (kebab model ids read as titles). */
export function titleize(slug: string): string {
  return slug
    .split('-')
    .map((word) =>
      /^\d/.test(word) || word.length <= 3
        ? word.toUpperCase().replace(/^(V\d)/, '$1')
        : word.charAt(0).toUpperCase() + word.slice(1)
    )
    .join(' ');
}

type LedgerTitleFields = Pick<
  CreditLedgerEntry,
  'kind' | 'scene' | 'description' | 'modelId' | 'capability'
> & { modelName?: string | null };

export function creditLedgerEntryTitle(entry: LedgerTitleFields): string {
  if (entry.kind === 'granted') {
    if (entry.scene === 'subscription' || entry.scene === 'renewal') {
      return 'Subscription Refill';
    }
    if (entry.scene === 'payment') return 'Credits Purchase';
    return entry.description || 'Bonus Credits';
  }
  if (entry.modelName) return entry.modelName;
  if (entry.modelId) return titleize(entry.modelId);
  if (entry.capability) return titleize(entry.capability.replace('.', ' '));
  return 'Generation';
}
