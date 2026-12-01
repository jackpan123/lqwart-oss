import { setRequestLocale } from 'next-intl/server';

import { HomeLanding } from '@/shared/blocks/home-landing/home-landing';
import { getMetadata } from '@/shared/lib/seo';

export const revalidate = 3600;
/*
 * 空的 generateStaticParams 让这条路由进 prerender-manifest.dynamicRoutes、成为 ISR 路由。
 * 没有它,`[locale]` 动态段会让 Next 把页面当纯动态渲染,上面的 revalidate 形同虚设
 * (#583 上线后实测:缓存层就绪,但首页/博客从不写入,只有带 generateStaticParams 的
 * docs 命中 x-opennext-cache: HIT)。返回 [] = 构建期不预渲染任何参数,全部按需生成
 * 后写入 R2 增量缓存,由缓存拦截直接回。前提:本页及其数据层不读 cookies()/headers()
 * (否则重蹈 #114 的 DYNAMIC_SERVER_USAGE);定价页读会话,因此**不**加。
 */
export function generateStaticParams() {
  return [];
}


// 根布局不再兜底 canonical(见 seo.ts),首页自己声明。
export const generateMetadata = getMetadata({ canonicalUrl: '/' });

export default async function LandingPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <HomeLanding />;
}
