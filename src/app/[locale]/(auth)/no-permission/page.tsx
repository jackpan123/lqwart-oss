import { getTranslations } from 'next-intl/server';

import { Link } from '@/core/i18n/navigation';

export default async function NoPermission() {
  const t = await getTranslations('admin.nav');
  return (
    <div className="bg-card mx-auto flex w-full flex-col items-center gap-4 rounded-[20px] border border-white/[0.06] px-8 py-16 text-center md:max-w-md">
      <h1 className="text-foreground text-2xl font-semibold">{t('no_permission')}</h1>
      <Link href="/" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
        {t('home')}
      </Link>
    </div>
  );
}
