import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { audioToolBySlug } from '@/shared/blocks/audio-suite/data';
import { SoundEffectWorkbench } from '@/shared/blocks/audio-suite/sound-effect-workbench';
import { loadAudioToolModel } from '@/shared/blocks/audio-suite/tool-model';

/*
 * eleven_text_to_sound_v2`),所以这一层必须存在,否则从域页/目录页点进来是 404。
 *
 * 读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能动态渲染;generateStaticParams
 * + revalidate 会让本页在生产按 SSG/ISR 渲染,运行时撞 cookies() 直接 500
 * (DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 */

export const metadata: Metadata = {
  title: 'Create Sound Effects | lqwart',
  description:
    'Describe a sound and get it rendered — whooshes, impacts, game blips and ambience, with loop and length control.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = audioToolBySlug('create-sound-effect');
  if (!tool) {
    notFound();
  }

  /*
   * 只认登记过的那一个模型段,其余一律 404。
   *
   * 这一面**没有 Audio Model 行**(实测如此),段在界面上无处可显示 —— 如果对
   * 任意段都照渲,`/suite/create-sound-effect/whatever` 会返回 200 并画出一个与
   * 地址栏所说毫无关系的面。宁可 404:与 animate-video/[model] 的判断一致。
   */
  if (model !== tool.defaultModel) {
    notFound();
  }

  /*
   * 模型与现行价来自 registry 投影(服务端),不是面里硬编码 —— 价签与内核
   * 实扣必须同源。查不到 = 这一面未上架,工作台据此把 Generate 闸死。
   */
  const toolModel = await loadAudioToolModel(tool.slug);

  return <SoundEffectWorkbench tool={tool} model={toolModel} />;
}
