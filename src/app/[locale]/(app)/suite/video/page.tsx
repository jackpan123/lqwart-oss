import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { VideoSuiteHome } from '@/shared/blocks/video-suite/video-suite-home';

/*
 * (app)/layout.tsx 服务端读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能
 * 动态渲染;generateStaticParams + revalidate 会让本页在生产按 SSG/ISR 渲染,
 * 运行时撞 cookies() 直接 500(DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 */

export const metadata: Metadata = {
  title: 'Video | lqwart',
  description:
    'Animate, edit, upscale and restyle video — every lqwart video tool in one place.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <VideoSuiteHome />;
}
