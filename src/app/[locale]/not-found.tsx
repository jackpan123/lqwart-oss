import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { BrandMark } from '@/shared/blocks/common/brand-mark';
import { Button } from '@/shared/components/ui/button';

export default async function NotFoundPage() {
  const t = await getTranslations('common.not_found');
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-5 px-4 text-center">
      {/* currentColor keeps the mark visible in light and dark themes. */}
      <BrandMark size={72} className="text-foreground" />
      <h1 className="text-2xl font-medium">{t('title')}</h1>
      <Button asChild variant="outline">
        <Link href="/">
          <ArrowLeft className="size-4" />
          {t('back')}
        </Link>
      </Button>
    </main>
  );
}
