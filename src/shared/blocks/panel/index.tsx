import type { ReactNode } from 'react';

import { LinkButton } from '@/shared/blocks/dashboard/link-button';
import { Badge } from '@/shared/components/ui/badge';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { cn } from '@/shared/lib/utils';
import type { Button } from '@/shared/types/blocks/common';

/** Summary card: title with an optional badge, body, and a footer of link buttons. */
export function PanelCard({
  title,
  label,
  description,
  content,
  buttons = [],
  children,
  className,
}: {
  title?: string;
  label?: string;
  description?: string;
  content?: string;
  buttons?: Button[];
  children?: ReactNode;
  className?: string;
}) {
  const body = content ?? children;
  return (
    <Card className={cn('overflow-hidden', buttons.length > 0 && 'pb-0', className)}>
      {title || description ? (
        <CardHeader>
          <CardTitle className="flex items-start justify-between gap-2">
            <span>{title}</span>
            {label ? (
              <Badge variant="outline" className="rounded-md">
                {label}
              </Badge>
            ) : null}
          </CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeader>
      ) : null}
      {body ? <CardContent className="text-muted-foreground">{body}</CardContent> : null}
      {buttons.length ? (
        <CardFooter className="bg-muted gap-3 py-4">
          {buttons.map((button, i) => (
            <LinkButton key={i} button={{ size: 'default', ...button }} />
          ))}
        </CardFooter>
      ) : null}
    </Card>
  );
}
