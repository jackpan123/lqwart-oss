import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { audioToolBySlug } from '@/shared/blocks/audio-suite/data';
import { VoiceChangerWorkbench } from '@/shared/blocks/audio-suite/voice-changer-workbench';
import { loadAudioToolModel } from '@/shared/blocks/audio-suite/tool-model';

/*
 * 裸路由**不 redirect**,直接渲染工作台 —— 与 suite/animate-video/page.tsx 同一
 * 判断:本页与 `[model]/page.tsx` 渲染的是同一个 <VoiceChangerWorkbench>,唯一
 * 差别是那边多校验一次段。既然不会漂移,就没必要让从域页/dock 进来的人先吃一次
 * 跳转。
 *
 * 读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能动态渲染;generateStaticParams
 * + revalidate 会让本页在生产按 SSG/ISR 渲染,运行时撞 cookies() 直接 500
 * (DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 */

export const metadata: Metadata = {
  title: 'Voice Changer | lqwart',
  description:
    'Re-speak an existing recording in a different voice — upload audio or video, pick a target voice, then tune stability and style.',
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
  const tool = audioToolBySlug('voice-changer');
  if (!tool) {
    notFound();
  }

  /*
   * 模型与现行价来自 registry 投影(服务端),不是面里硬编码 —— 价签与内核
   * 实扣必须同源。查不到 = 这一面未上架,工作台据此把 Generate 闸死。
   */
  const model = await loadAudioToolModel(tool.slug);

  return <VoiceChangerWorkbench tool={tool} model={model} />;
}
