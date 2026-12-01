import { Link } from '@/core/i18n/navigation';
import { SmartIcon } from '@/shared/blocks/common/smart-icon';
import { Button } from '@/shared/components/ui/button';
import type { Button as ButtonConfig } from '@/shared/types/blocks/common';

/** Renders a config button as a link styled like a button. */
export function LinkButton({ button, fallbackVariant = 'default' }: { button: ButtonConfig; fallbackVariant?: ButtonConfig['variant'] }) {
  return (
    <Button asChild variant={button.variant ?? fallbackVariant} size={button.size ?? 'sm'} onClick={button.onClick}>
      <Link href={button.url ?? ''} target={button.target ?? '_self'} className="flex items-center gap-2">
        {button.icon ? <SmartIcon name={button.icon as string} /> : null}
        {button.title}
      </Link>
    </Button>
  );
}
