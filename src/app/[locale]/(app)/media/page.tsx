import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';

/*
 * 就指那里)。老链接在此收敛,不破链:站内引用、外部书签、以及 canonical 换
 * 过去之前被收录的那份都还可能落在这个裸路由上。
 *
 * 页面本体连同 `generateMetadata` 一起搬去了新路由 —— 302 的响应体没人读,
 * 在这里留一份 metadata 只会让两条路由各声称自己是 canonical。
 *
 * `middleware.ts:75` 的 `'/media'` **保留**:302 之前那一跳仍然走中间件,
 * 摘掉它这一跳会掉进「公开页」分支拿到 `public, s-maxage=3600`。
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

  redirect({ href: '/suite/media', locale });
}
