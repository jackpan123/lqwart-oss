import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { audioToolBySlug } from '@/shared/blocks/audio-suite/data';
import { VoiceOverWorkbench } from '@/shared/blocks/audio-suite/voice-over-workbench';
import { loadAudioToolModelVariants } from '@/shared/blocks/audio-suite/tool-model';

/*
 * 裸路由**不 redirect**,直接按默认段(eleven_multilingual_v2)渲染工作台 ——
 * 与 `[model]/page.tsx` 是同一个 <VoiceOverWorkbench>,那边多校验一次段。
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
  params: Promise<{ locale: string }>;
  /** `?voice=`(+`voiceName=`)—— Voice Library / My Voice 点一条音色落这里。 */
  searchParams: Promise<{ voice?: string; voiceName?: string }>;
}) {
  const { locale } = await params;
  const { voice, voiceName } = await searchParams;
  setRequestLocale(locale);

  const tool = audioToolBySlug('create-voice-over');
  if (!tool) {
    notFound();
  }

  const models = await loadAudioToolModelVariants(tool.slug);

  return (
    <VoiceOverWorkbench
      key={tool.defaultModel}
      tool={tool}
      models={models}
      activeSegment={tool.defaultModel}
      initialVoiceId={voice}
      initialVoiceName={voiceName}
    />
  );
}
