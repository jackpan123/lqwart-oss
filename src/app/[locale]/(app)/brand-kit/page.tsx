import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';

/*
 * Brand Kit 就指那里)。老链接在此收敛,不破链:站内引用、外部书签、
 * 以及资产弹层里那条「去品牌库」都还可能落在这个裸路由上。
 *
 * 不做静态生成:(app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染。
 */

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  redirect({ href: '/suite/brand-kit', locale });
}
