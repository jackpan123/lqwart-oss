import type { ReactNode } from 'react';

import { LocaleSelector } from '@/shared/blocks/common/locale-selector';
import { Tabs } from '@/shared/blocks/common/tabs';
import { ThemeToggler } from '@/shared/blocks/common/theme-toggler';
import { Separator } from '@/shared/components/ui/separator';
import { SidebarTrigger } from '@/shared/components/ui/sidebar';
import type {
  Button as ButtonConfig,
  Crumb,
  Filter as FilterConfig,
  Search as SearchConfig,
  Tab,
} from '@/shared/types/blocks/common';

import { Breadcrumbs } from './breadcrumbs';
import { LinkButton } from './link-button';
import { QueryFilter, QuerySearch } from './query-controls';

export { Breadcrumbs, LinkButton };

/** Top bar of an admin page: sidebar toggle, breadcrumbs, buttons, locale/theme. */
export function Header({
  crumbs = [],
  buttons = [],
  show_locale,
  show_theme,
}: {
  title?: string;
  crumbs?: Crumb[];
  buttons?: ButtonConfig[];
  show_locale?: boolean;
  show_theme?: boolean;
}) {
  return (
    <header className="flex h-(--header-height) shrink-0 items-center border-b">
      <div className="flex w-full items-center gap-2 px-4 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        {crumbs.length > 0 ? (
          <>
            <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
            <Breadcrumbs crumbs={crumbs} />
          </>
        ) : null}
        <div className="ml-auto flex items-center gap-3">
          {buttons.map((button, i) => (
            <LinkButton key={i} button={button} fallbackVariant="outline" />
          ))}
          {show_theme ? <ThemeToggler /> : null}
          {show_locale === false ? null : <LocaleSelector type="button" />}
        </div>
      </div>
    </header>
  );
}

/** Padded content area of an admin page. */
export function Main({ children }: { children: ReactNode }) {
  return <div className="@container/main flex flex-1 flex-col px-4 py-8 md:px-6">{children}</div>;
}

/** Page title row with actions, optional tabs, and query-string search/filters. */
export function MainHeader({
  title,
  description,
  tabs = [],
  filters = [],
  search,
  actions = [],
}: {
  title?: string;
  description?: string;
  tabs?: Tab[];
  filters?: FilterConfig[];
  search?: SearchConfig;
  actions?: ButtonConfig[];
}) {
  return (
    <div className="flex flex-col">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
          {description ? <p className="text-muted-foreground">{description}</p> : null}
        </div>
        <div className="flex items-center gap-2">
          {actions.map((action, i) => (
            <LinkButton key={i} button={action} />
          ))}
        </div>
      </div>
      {tabs.length > 0 ? <Tabs tabs={tabs} /> : null}
      {search || filters.length > 0 ? (
        <div className="mb-6 flex flex-wrap items-center gap-2">
          {search ? <QuerySearch search={search} /> : null}
          {filters.map((filter) => (
            <QueryFilter key={filter.name} filter={filter} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
