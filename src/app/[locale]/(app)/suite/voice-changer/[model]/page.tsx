import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { audioToolBySlug } from '@/shared/blocks/audio-suite/data';
import { VoiceChangerWorkbench } from '@/shared/blocks/audio-suite/voice-changer-workbench';
import { loadAudioToolModel } from '@/shared/blocks/audio-suite/tool-model';

/*
 * 我们的 catalog 与域页都落这一条,所以它必须存在,而不是靠裸路由兜着。
 *
 * 段与 `tool.defaultModel` 不符就 404,不「宽容地照渲染」:这一面的模型行会白纸
 * 黑字写着 `Eleven English STS v2`,拿 `/suite/voice-changer/whatever` 进来还渲染
 * 出同一块面板,等于对着 URL 撒谎。audio 域今天每个工具只有一个登记模型,等真有
 * 第二个时这里换成查表即可。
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
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = audioToolBySlug('voice-changer');
  if (!tool || model !== tool.defaultModel) {
    notFound();
  }

  /*
   * 模型与现行价来自 registry 投影(服务端),不是面里硬编码 —— 价签与内核
   * 实扣必须同源。查不到 = 这一面未上架,工作台据此把 Generate 闸死。
   */
  const toolModel = await loadAudioToolModel(tool.slug);

  return <VoiceChangerWorkbench tool={tool} model={toolModel} />;
}
