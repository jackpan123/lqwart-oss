import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import {
  loadAudioToolModel,
  loadAudioToolModelVariants,
} from '@/shared/blocks/audio-suite/tool-model';
import { OriChatShell } from '@/shared/blocks/ori/ori-chat-shell';
import type { OriSettingsCatalogs } from '@/shared/blocks/ori/ori-settings-panels';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';
import { getSignUser } from '@/shared/models/user';
import { fetchVideoModelCatalog } from '@/shared/models/video-catalog';

/*
 * `/suite/chat/{id}` —— 打开一条已有会话(刷新 / 分享链接 / 从别处深链)。
 *
 * 与 `../page.tsx` **只差一个 initialSessionId**,壳在 ori-chat-shell.tsx;模型
 *
 * 会话内容不在这里取:面板挂载后走 `GET /api/ori/sessions/{id}` 快照(带
 * `?after=` 增量,回合直播用的是同一条)。id 也不在服务端校验 —— 校验要查
 * 库、查了就得处理 404/403 两种服务端跳转,而客户端本来就要处理「装载失败」
 * (冷启瞬断那类事故,#363),两套判断留一套。
 *
 * 服务端读 cookies(),SSG/ISR 会让本页在生产撞 DYNAMIC_SERVER_USAGE 500。
 */

export const metadata: Metadata = {
  title: 'Chat | lqwart',
  description:
    'Describe what you want and the agent makes it — video, image, and audio, in one conversation.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; sessionId: string }>;
}) {
  const { locale, sessionId } = await params;
  setRequestLocale(locale);
  /*
   * 六面模型供给给「Change settings」盖的表单用,与各工具 /suite 页同源;任一
   * 条取不到吞成空供给,不让整页 500(理由见 ../page.tsx)。
   */
  const [
    user,
    createImage,
    createVideo,
    animateVideo,
    voiceOver,
    music,
    soundEffect,
  ] = await Promise.all([
    getSignUser(),
    fetchImageModelCatalog()
      .then((catalog) => catalog.createModels)
      .catch((err: unknown) => {
        console.error('[suite/chat] image catalogue unavailable', err);
        return [];
      }),
    /* Text to Video 的老面池 = t2v 投影(create-video-entry LEGACY_CAPABILITY)。 */
    fetchVideoModelCatalog('video.t2v').catch((err: unknown) => {
      console.error('[suite/chat] t2v catalogue unavailable', err);
      return [];
    }),
    fetchVideoModelCatalog().catch((err: unknown) => {
      console.error('[suite/chat] i2v catalogue unavailable', err);
      return [];
    }),
    loadAudioToolModelVariants('create-voice-over').catch(() => []),
    loadAudioToolModelVariants('create-music').catch(() => []),
    loadAudioToolModel('create-sound-effect').catch(() => null),
  ]);
  const catalogs: OriSettingsCatalogs = {
    'create-image': createImage,
    'create-video': createVideo,
    'animate-video': animateVideo,
    'create-voice-over': voiceOver,
    'create-music': music,
    'create-sound-effect': soundEffect,
  };

  return (
    <OriChatShell
      initialSessionId={sessionId}
      userId={user?.id}
      catalogs={catalogs}
    />
  );
}
