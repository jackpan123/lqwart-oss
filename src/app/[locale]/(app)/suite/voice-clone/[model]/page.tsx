import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { audioToolBySlug } from '@/shared/blocks/audio-suite/data';
import { VoiceCloneWorkbench } from '@/shared/blocks/audio-suite/voice-clone-workbench';
import { loadAudioToolModel } from '@/shared/blocks/audio-suite/tool-model';

/*
 * 卡落的都是这一条,所以它必须存在,否则从卡进来直接 404。
 *
 * 读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能动态渲染;generateStaticParams
 * + revalidate 会让本页在生产按 SSG/ISR 渲染,运行时撞 cookies() 直接 500
 * (DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 */

export const metadata: Metadata = {
  title: 'Voice Clone | lqwart',
  description:
    'Clone a voice from a short recording, then have it read any script you write.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = audioToolBySlug('voice-clone');
  if (!tool) {
    notFound();
  }

  // 音频域没有模型池可查(内核没有 audio lane),能认的段只有 data.ts 登记的
  // 那一个。未知段 404 而不是回落渲染 —— 回落会让 `/suite/voice-clone/随便什么`
  // 都渲染出一个看着正常的面,搜索引擎和用户都分不清哪一条才是真的。
  if (model !== tool.defaultModel) {
    notFound();
  }

  /*
   * 模型与现行价来自 registry 投影(服务端),不是面里硬编码 —— 价签与内核
   * 实扣必须同源。查不到 = 这一面未上架,工作台据此把 Generate 闸死。
   */
  const toolModel = await loadAudioToolModel(tool.slug);

  return <VoiceCloneWorkbench tool={tool} model={toolModel} />;
}
