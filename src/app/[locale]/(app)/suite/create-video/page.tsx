import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { CreateVideoEntry } from '@/shared/blocks/runtime-workbench/create-video-entry';

export const metadata: Metadata = {
  title: 'Text to Video | lqwart',
  description:
    'Describe a shot in words and get a short video back, with your own reference assets mixed in.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  /*
   * 分支全在 <CreateVideoEntry> 里(与 [model]/page.tsx 同一个入口,判据只有
   * 一处)。灰度闸关时它就是今天这一面 —— `videoToolBySlug('create-video')` +
   * 真 t2v 模型池 + <VideoWorkbench>(卡上写的名字与价签就是提交时打的那条);
   * 闸开时它转到默认预览模型的深链。
   */
  return <CreateVideoEntry locale={locale} />;
}
