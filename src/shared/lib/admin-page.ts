import { setRequestLocale } from 'next-intl/server';

import { requireAllPermissions } from '@/core/rbac/permission';
import type { Crumb } from '@/shared/types/blocks/common';

export const NO_PERMISSION_URL = '/admin/no-permission';

/**
 * Common start of an admin page: fixes the request locale and sends users
 * who lack any of `codes` to the no-permission page. Returns the locale.
 */
export async function openAdminPage(params: Promise<{ locale: string }>, ...codes: string[]): Promise<string> {
  const { locale } = await params;
  setRequestLocale(locale);
  if (codes.length) await requireAllPermissions({ codes, redirectUrl: NO_PERMISSION_URL, locale });
  return locale;
}

/** Re-checks permissions inside a server action (actions are callable on their own). */
export function assertAdminAction(...codes: string[]): Promise<void> {
  return requireAllPermissions({ codes });
}

export type PageQuery = { page?: string; pageSize?: string };

/** 1-based page and a page size clamped to 1..100. */
export function readPaging(query: PageQuery, defaultSize = 30): { page: number; limit: number } {
  const page = Math.max(1, Math.trunc(Number(query.page)) || 1);
  const limit = Math.min(100, Math.max(1, Math.trunc(Number(query.pageSize)) || defaultSize));
  return { page, limit };
}

/** Breadcrumbs: the last entry is the current page. */
export function crumbsOf(...steps: { title: string; url?: string }[]): Crumb[] {
  return steps.map((step, i) => (i === steps.length - 1 ? { title: step.title, is_active: true } : step));
}

/** JSON array of strings from a FormData field (how the Form block sends lists). */
export function readIdList(data: FormData, name: string): string[] {
  const raw = data.get(name);
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}
