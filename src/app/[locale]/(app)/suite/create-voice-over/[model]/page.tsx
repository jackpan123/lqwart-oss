import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import {
  audioToolBySlug,
  VOICE_OVER_VARIANTS,
  voiceOverVariantBySegment,
} from '@/shared/blocks/audio-suite/data';
import { loadAudioToolModelVariants } from '@/shared/blocks/audio-suite/tool-model';
import { VoiceOverWorkbench } from '@/shared/blocks/audio-suite/voice-over-workbench';

/*
 * 带模型段的正式入口。0042 起这一面有**四个模型段**(eleven_multilingual_v2 /
 * 同名),校验源从「必须等于 defaultModel」放宽到 VOICE_OVER_VARIANTS 查表 ——
 *
 * 段不对仍 404(URL 挂着一个我们不认的模型名 = 分享出去的链接自带一句谎)。
 *
 * `key={model}`:切模型是同一路由不同参数的客户端导航,React 会保留组件
 * state —— 而 voice/controls 是**按模型家族初始化**的,残留旧家族的音色提交
 * 到新家族的端点就是必失败的一单。按段重挂,state 从头来。
 *
 * 服务端读 cookies(),SSG/ISR 会在生产撞 DYNAMIC_SERVER_USAGE 500)。
 */

export const metadata: Metadata = {
  title: 'Create voice-over | lqwart',
  description:
    'Turn a script into natural narration — pick a voice, tune speed, stability and style, then render the voice-over.',
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; model: string }>;
  /** `?voice=`(+`voiceName=`)—— Voice Library / My Voice 点一条音色落这里。 */
  searchParams: Promise<{ voice?: string; voiceName?: string }>;
}) {
  const { locale, model } = await params;
  const { voice, voiceName } = await searchParams;
  setRequestLocale(locale);

  const tool = audioToolBySlug('create-voice-over');
  if (!tool || !voiceOverVariantBySegment(model)) {
    notFound();
  }

  // 四档一次取齐(与 VOICE_OVER_VARIANTS 逐位对应;缺席档在模型面板里禁用)。
  const models = await loadAudioToolModelVariants(tool.slug);
  const variant = voiceOverVariantBySegment(model);
  if (!variant || !models[VOICE_OVER_VARIANTS.indexOf(variant)]) notFound();

  return (
    <VoiceOverWorkbench
      key={model}
      tool={tool}
      models={models}
      activeSegment={model}
      initialVoiceId={voice}
      initialVoiceName={voiceName}
    />
  );
}
