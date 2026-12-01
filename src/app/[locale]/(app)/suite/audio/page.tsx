import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { AudioSuiteHome } from '@/shared/blocks/audio-suite/audio-suite-home';
import { loadAudioToolModel } from '@/shared/blocks/audio-suite/tool-model';

/*
 * 服务端读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能动态渲染;
 * generateStaticParams + revalidate 会让本页在生产按 SSG/ISR 渲染,运行时撞
 * cookies() 直接 500(DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 *
 * 本页还有第二个理由:Create Voice 弹窗由 `?create-voice=true` 驱动,内部读
 * useSearchParams —— 静态壳下那个 hook 恒返回空,弹窗深链会静默失效。
 */

export const metadata: Metadata = {
  title: 'Audio | lqwart',
  description:
    'Voice-over, music, sound effects, voice cloning and voice changing — every lqwart audio tool in one place.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  /*
   * Design a voice 弹窗要标价与提交段(registry 投影),与工作台同一条纪律:
   * 价签与内核实扣同源。查不到 = 未上架,弹窗把 Generate previews 闸死。
   */
  const designModel = await loadAudioToolModel('design-voice');

  return <AudioSuiteHome designModel={designModel} />;
}
