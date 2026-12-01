'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

import { Breadcrumbs } from '@/shared/blocks/dashboard/breadcrumbs';
import { Button } from '@/shared/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/components/ui/card';
import type { Crumb } from '@/shared/types/blocks/common';
import type { Form as FormConfig } from '@/shared/types/blocks/form';

import { Form } from './form';

/** A form inside a card, with optional breadcrumbs and a collapse toggle. */
export function FormCard({
  title,
  description,
  crumbs = [],
  form,
  className,
  collapsible = false,
  defaultCollapsed = false,
}: {
  title?: string;
  /** May contain simple trusted HTML (links, emphasis). */
  description?: string;
  crumbs?: Crumb[];
  form: FormConfig;
  className?: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const hidden = collapsible && collapsed;

  return (
    <Card className={className}>
      {crumbs.length ? <Breadcrumbs crumbs={crumbs} className="px-6" /> : null}
      {title || description || collapsible ? (
        <CardHeader>
          {title ? <CardTitle>{title}</CardTitle> : null}
          {description ? <CardDescription dangerouslySetInnerHTML={{ __html: description }} /> : null}
          {collapsible ? (
            <CardAction>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-expanded={!collapsed}
                aria-label={title}
                onClick={() => setCollapsed((value) => !value)}
              >
                {collapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
              </Button>
            </CardAction>
          ) : null}
        </CardHeader>
      ) : null}
      <CardContent hidden={hidden}>
        <Form {...form} />
      </CardContent>
    </Card>
  );
}
