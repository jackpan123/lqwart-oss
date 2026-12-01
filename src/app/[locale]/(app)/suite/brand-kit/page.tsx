import { setRequestLocale } from 'next-intl/server';

import { BrandKit } from '@/shared/blocks/assets/brand-kit';
import { getMetadata } from '@/shared/lib/seo';

/*
 * (app)/layout.tsx 服务端读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能
 * 动态渲染;generateStaticParams + revalidate 会让本页在生产按 SSG/ISR 渲染,
 * 运行时撞 cookies() 直接 500(DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 */

export const generateMetadata = getMetadata({
  metadataKey: 'pages.brand-kit.metadata',
  canonicalUrl: '/suite/brand-kit',
});

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <BrandKit />;
}
