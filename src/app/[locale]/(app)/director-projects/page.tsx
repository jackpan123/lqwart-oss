import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';

/*
 * APP_SHELL_PREFIXES 里的 `'/director-projects'` 保留(摘掉会掉进公开页
 * 缓存分支)。不做静态生成:(app)/layout.tsx 服务端读 cookies()。
 */

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  redirect({ href: '/suite/director/projects', locale });
}
