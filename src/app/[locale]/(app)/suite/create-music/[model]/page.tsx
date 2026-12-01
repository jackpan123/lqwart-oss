import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { audioToolBySlug } from '@/shared/blocks/audio-suite/data';
import { MusicWorkbench } from '@/shared/blocks/audio-suite/music-workbench';
import { loadAudioToolModelVariants } from '@/shared/blocks/audio-suite/tool-model';

/*
 * (`/suite/create-music/lyria-3`),裸路由只是回落壳。两边渲染同一个
 * <MusicWorkbench>,本页只多做一件事:校验段。
 *
 * 段不对就 404,不是「忽略段照常渲染」:那样 URL 会一直挂着一个我们根本不认的模型名,
 * 分享出去的链接自带一句谎。校验源是 data.ts 里那条声明(audio 没有模型池可查:内核
 * 没有 audio lane,registry 里一条音频模型都没有,所以能对的只有登记的默认段)。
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
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = audioToolBySlug('create-music');
  if (!tool || model !== tool.defaultModel) {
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
