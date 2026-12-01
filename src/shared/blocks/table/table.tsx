import { Inbox } from 'lucide-react';

import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Table as UiTable,
} from '@/shared/components/ui/table';
import type { Table as TableConfig } from '@/shared/types/blocks/table';

import { renderCell } from './cells';

/** Config-driven data table. Columns pick a renderer through `type`. */
export function Table({ columns = [], data = [], emptyMessage }: Partial<TableConfig>) {
  return (
    <UiTable className="w-full">
      <TableHeader>
        <TableRow>
          {columns.map((column, i) => (
            <TableHead key={column.name ?? i} className={column.className}>
              {column.title}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.length === 0 ? (
          <TableRow>
            <TableCell colSpan={Math.max(columns.length, 1)}>
              <div className="text-muted-foreground flex items-center justify-center py-10">
                {emptyMessage ? <p>{emptyMessage}</p> : <Inbox className="size-8" aria-hidden />}
              </div>
            </TableCell>
          </TableRow>
        ) : (
          data.map((row, r) => (
            <TableRow key={row?.id ?? r} className="h-14">
              {columns.map((column, c) => (
                <TableCell key={column.name ?? c} className={column.className}>
                  {renderCell(column, row)}
                </TableCell>
              ))}
            </TableRow>
          ))
        )}
      </TableBody>
    </UiTable>
  );
}
