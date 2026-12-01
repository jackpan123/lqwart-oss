import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';

/*
 * 此收敛,不破链:外部书签与 canonical 换过去之前被收录的那份都可能落在这个
 * 裸路由上。`?workflow=` / `?quickStart=` 深链要显式拼回 —— redirect 只带
 * path,查询串会丢(characters-and-worlds 先例 + suite 骨架探查结论)。
 *
 * 页面本体连同 metadata 一起搬去了新路由 —— 302 的响应体没人读。
 * `middleware.ts` APP_SHELL_PREFIXES 里的 `'/director'` **保留**:302 之前
 * 那一跳仍走中间件,摘掉会掉进「公开页」分支拿到 `public, s-maxage=3600`。
 *
 * 不做静态生成:(app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染。
 */

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') query.set(key, value);
  }
  const suffix = query.size ? `?${query.toString()}` : '';

  redirect({ href: `/suite/director${suffix}`, locale });
}
