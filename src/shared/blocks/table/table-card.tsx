import { Pagination } from '@/shared/blocks/common/pagination';
import { Tabs } from '@/shared/blocks/common/tabs';
import { LinkButton } from '@/shared/blocks/dashboard';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/shared/components/ui/card';
import type { Button, Tab } from '@/shared/types/blocks/common';
import type { Table as TableConfig } from '@/shared/types/blocks/table';

import { Table } from './table';

/** A table inside a card, with optional header buttons, tabs and pagination. */
export function TableCard({
  title,
  description,
  buttons = [],
  tabs = [],
  table,
  className,
}: {
  title?: string;
  description?: string;
  buttons?: Button[];
  tabs?: Tab[];
  table: TableConfig;
  className?: string;
}) {
  const hasHeader = Boolean(title || description || buttons.length);
  return (
    <Card className={className}>
      {hasHeader ? (
        <CardHeader className="flex flex-wrap items-center gap-2">
          <div className="flex flex-col gap-1.5">
            {title ? <CardTitle>{title}</CardTitle> : null}
            {description ? <CardDescription>{description}</CardDescription> : null}
          </div>
          {buttons.length ? (
            <div className="ml-auto flex items-center gap-2">
              {buttons.map((button, i) => (
                <LinkButton key={i} button={button} />
              ))}
            </div>
          ) : null}
        </CardHeader>
      ) : null}
      <CardContent>
        {tabs.length ? <Tabs tabs={tabs} /> : null}
        <Table {...table} />
      </CardContent>
      {table.pagination ? (
        <CardFooter>
          <Pagination {...table.pagination} />
        </CardFooter>
      ) : null}
    </Card>
  );
}
