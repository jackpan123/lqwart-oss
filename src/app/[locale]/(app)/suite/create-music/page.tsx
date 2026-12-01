import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { audioToolBySlug } from '@/shared/blocks/audio-suite/data';
import { MusicWorkbench } from '@/shared/blocks/audio-suite/music-workbench';
import { loadAudioToolModelVariants } from '@/shared/blocks/audio-suite/tool-model';

/*
 * 裸路由**不 redirect**,直接渲染工作台 —— 与 suite/animate-video/page.tsx 同一
 * 判断:本页与 `[model]/page.tsx` 渲染的是同一个 <MusicWorkbench>,唯一差别是那边
 * 多校验一次段。既然不会漂移,就没必要让从域页/dock 进来的人先吃一次跳转。
 *
 * 读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能动态渲染;generateStaticParams
 * + revalidate 会让本页在生产按 SSG/ISR 渲染,运行时撞 cookies() 直接 500
 * (DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 */

export const metadata: Metadata = {
  title: 'Create Music | lqwart',
  description:
    'Describe a song and get music back — pick a clip or a full track, set the style, and let the model handle the rest.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  // 静态表查表,实际恒中;留 notFound 是为了给 TS 收窄,顺带保证万一有人从
  // AUDIO_TOOLS 里摘掉这一条时是 404 而不是渲染出一个没标题没标价的空面。
  const tool = audioToolBySlug('create-music');
  if (!tool) {
    notFound();
  }

  /*
   * 模型与现行价来自 registry 投影(服务端),不是面里硬编码 —— 价签与内核
   * 实扣必须同源。查不到 = 这一面未上架,工作台据此把 Generate 闸死。
   */
  /*
   * Create Music 有**两档**(Quick Clip / Full Song),各自背后是一条不同的模型
   * ——  Lyria 3 固定 30 秒,做不了 3 分钟,所以 Full Song 走 cassetteai。
   * 一次取齐两条,数组顺序 = AUDIO_TOOL_SPECS 的声明顺序(主档在前),
   * **允许某一档是 null**:那一档的 tab 自己灰掉,另一档照常可用。
   */
  const [quickModel, fullModel] = await loadAudioToolModelVariants(tool.slug);

  return (
    <MusicWorkbench tool={tool} model={quickModel ?? null} fullModel={fullModel ?? null} />
  );
}
