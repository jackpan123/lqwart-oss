import { getTranslations } from 'next-intl/server';

import { Empty } from '@/shared/blocks/common/empty';

export default async function AdminNoPermission() {
  const t = await getTranslations('admin.nav');
  return <Empty message={t('no_permission')} className="min-h-screen" />;
}
