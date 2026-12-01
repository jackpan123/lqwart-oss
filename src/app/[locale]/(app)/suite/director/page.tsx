import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { DirectorHome } from '@/shared/blocks/director/director-home';

/*
 * (app)/layout.tsx 服务端读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能
 * 动态渲染;generateStaticParams + revalidate 会让本页在生产按 SSG/ISR 渲染,
 * 运行时撞 cookies() 直接 500(DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 */

/*
 * 布局契约(2026-09-05 起,别在这里加壳):
 * `relative flex h-full w-full ... overflow-hidden` + 内层
 * `isolate ... overflow-y-auto` 的两层结构,**页面自持滚动容器**。
 * 那只容器同时是三处的 root:底部浮动 composer 的 IntersectionObserver、
 * Inspirations 胶囊的滚动观察、以及吸顶标题行的定位参照。
 *
 * 所以这里只能原样放进去:
 *  - 外面再包一层 `padding` / `max-w-*` 会让 `h-full` 算错高度,浮层贴错位置;
 *  - 外面再包一层 `overflow-hidden` 会静默压掉 Inspirations 的 sticky 吸顶。
 * app-shell 那层(`min-h-0 flex-1 overflow-y-auto`)保持不变即可:本页内容
 * 恰好占满它,不会二次滚动。
 */

export const metadata: Metadata = {
  title: 'AI Video Director | lqwart',
  description:
    'Direct your next video by chatting with AI — short films, music videos, product ads, and more, from one prompt.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <DirectorHome />;
}
