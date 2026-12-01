import type { Button, Pagination } from './common';

/** How a column renders its value. Without a type the raw value is shown. */
export type TableColumnType = 'copy' | 'image' | 'time' | 'label' | 'dropdown' | 'user' | 'json_preview';

export interface TableColumn {
  name?: string;
  title?: string;
  type?: TableColumnType;
  /** Shown when the cell is empty. */
  placeholder?: string;
  className?: string;
  /** Type-specific options, e.g. { format } for time, { variant } for label. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metadata?: any;
  /** Derives the cell content from the whole row. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  callback?: (row: any) => any;
}

export interface Table {
  title?: string;
  columns: TableColumn[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any[];
  emptyMessage?: string;
  pagination?: Pagination;
  actions?: Button[];
}
