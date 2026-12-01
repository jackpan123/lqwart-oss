import type { Metadata } from 'next';
import { modelNoticeFromSearchParams } from '@/platform/runtime/model-route';
import { setRequestLocale } from 'next-intl/server';

import { CreateVideoEntry } from '@/shared/blocks/runtime-workbench/create-video-entry';

/*
 * 不做静态生成:(app)/layout.tsx 服务端读 cookies()(#110 侧栏折叠 SSR),
 * 整棵布局树只能动态渲染;generateStaticParams + revalidate 会让本页在生产按
 * SSG/ISR 渲染,运行时撞 cookies() 直接 500(digest: DYNAMIC_SERVER_USAGE,
 * 本地 dev 无此语义所以看不出来)。对不上的 model 段由 <CreateVideoEntry>
 * 落裸路由那一面(LQW-150)。
 */

export const metadata: Metadata = {
  title: 'Text to Video | lqwart',
  description:
    'Describe a shot in words and get a short video back, with your own reference assets mixed in.',
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; model: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  /*
   * 本页只解析段与查询串,一条分支都不判 —— 灰度闸、老面/新面、深链解析全在
   * <CreateVideoEntry> 里(裸页走同一个入口)。两处各判一遍的结果是「裸页与
   * 深链走上两套灰度语义」,而这种偏差不会报错。
   *
   * `model_notice` 是用户可控输入,先过白名单再往下传。
   */
  const query = await searchParams;
  return (
    <CreateVideoEntry
      locale={locale}
      requestedModel={model}
      modelNotice={modelNoticeFromSearchParams(query.model_notice)}
    />
  );
}
