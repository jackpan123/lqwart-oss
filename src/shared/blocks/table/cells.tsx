import type { ReactNode } from 'react';
import { useLocale } from 'next-intl';

import { Link } from '@/core/i18n/navigation';
import { Avatar, AvatarFallback, AvatarImage } from '@/shared/components/ui/avatar';
import { Badge } from '@/shared/components/ui/badge';
import { cn } from '@/shared/lib/utils';
import type { TableColumn } from '@/shared/types/blocks/table';

import { ActionsCell, CopyCell } from './interactive-cells';

const pad = (n: number) => String(n).padStart(2, '0');

/** Formats with the YYYY / MM / DD / HH / mm / ss tokens (local time). */
export function formatPattern(date: Date, pattern: string): string {
  const parts: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    MM: pad(date.getMonth() + 1),
    DD: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds()),
  };
  return pattern.replace(/YYYY|MM|DD|HH|mm|ss/g, (token) => parts[token]);
}

const RELATIVE_STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

/** "3 hours ago" style text in the given locale. */
export function relativeTime(date: Date, locale: string, now = Date.now()): string {
  const seconds = Math.round((date.getTime() - now) / 1000);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  for (const [unit, size] of RELATIVE_STEPS) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(seconds, 'second');
}

function TimeCell({ value, format }: { value: string | number | Date; format?: string }) {
  const locale = useLocale();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return <>{String(value)}</>;
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString(locale)}>
      {format ? formatPattern(date, format) : relativeTime(date, locale)}
    </time>
  );
}

type CellUser = { name?: string | null; email?: string | null; image?: string | null };

function UserCell({ user, className }: { user: CellUser; className?: string }) {
  const name = user.name || user.email || '';
  return (
    <Link
      href={`/admin/users?email=${encodeURIComponent(user.email ?? '')}`}
      className={cn('flex items-center gap-2 hover:underline', className)}
    >
      <Avatar className="size-7">
        <AvatarImage src={user.image || ''} alt={name} />
        <AvatarFallback>{name.charAt(0).toUpperCase() || '?'}</AvatarFallback>
      </Avatar>
      <span>{name}</span>
    </Link>
  );
}

function JsonCell({ value }: { value: unknown }) {
  let text = typeof value === 'string' ? value : JSON.stringify(value);
  try {
    text = JSON.stringify(typeof value === 'string' ? JSON.parse(value) : value, null, 2);
  } catch {
    // not JSON: show as-is
  }
  return <pre className="max-h-48 max-w-md overflow-auto text-xs whitespace-pre-wrap">{text}</pre>;
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * Renders one table cell. `value` is the row field named by the column;
 * `content` is the column callback's result (or the value when there is none).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function renderCell(column: TableColumn, row: any): ReactNode {
  const value = column.name ? row?.[column.name] : undefined;
  const content = column.callback ? column.callback(row) : value;
  const meta = column.metadata ?? {};

  switch (column.type) {
    case 'image':
      if (isEmpty(value)) break;
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={String(value)}
          alt=""
          loading="lazy"
          width={meta.width ?? 40}
          height={meta.height ?? 40}
          className="shrink-0 rounded-md object-cover"
          style={{ width: meta.width ?? 40, height: meta.height ?? 40 }}
        />
      );
    case 'time':
      if (isEmpty(value)) break;
      return <TimeCell value={value} format={meta.format} />;
    case 'label':
      if (isEmpty(value)) break;
      return <Badge variant={meta.variant ?? 'secondary'}>{String(value)}</Badge>;
    case 'copy':
      if (isEmpty(value)) break;
      return (
        <CopyCell text={String(value)} message={meta.message}>
          {content}
        </CopyCell>
      );
    case 'dropdown':
      if (isEmpty(content)) break;
      return <ActionsCell items={content} />;
    case 'user':
      if (isEmpty(value)) break;
      return <UserCell user={value} />;
    case 'json_preview':
      if (isEmpty(value)) break;
      return <JsonCell value={value} />;
    default:
      if (!isEmpty(content)) return content;
  }
  return column.placeholder ?? null;
}
