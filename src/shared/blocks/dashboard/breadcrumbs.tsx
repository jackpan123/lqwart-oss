import { Fragment } from 'react';

import { Link } from '@/core/i18n/navigation';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/shared/components/ui/breadcrumb';
import type { Crumb } from '@/shared/types/blocks/common';

export function Breadcrumbs({ crumbs, className }: { crumbs: Crumb[]; className?: string }) {
  if (crumbs.length === 0) return null;
  return (
    <Breadcrumb className={className}>
      <BreadcrumbList>
        {crumbs.map((crumb, i) => (
          <Fragment key={`${crumb.url ?? ''}-${i}`}>
            <BreadcrumbItem className="hidden md:block">
              {crumb.is_active ? (
                <BreadcrumbPage>{crumb.title}</BreadcrumbPage>
              ) : (
                <Link href={crumb.url ?? ''}>{crumb.title}</Link>
              )}
            </BreadcrumbItem>
            {i < crumbs.length - 1 ? <BreadcrumbSeparator className="hidden md:block" /> : null}
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
