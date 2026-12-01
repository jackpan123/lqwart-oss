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
 * `/suite/chat` —— Agent Ori 的空态入口(还没有会话)。
 *
 * 与 `chat/[sessionId]/page.tsx` **只差一个 initialSessionId**;两页都只剩
 * 「取用户 + 取模型供给 + 渲染壳」,左右栏怎么拼、事件怎么桥全在
 * ori-chat-shell.tsx(批⑥把它抽出来了,此前两页各拼一份、改一处得同步另一处)。
 *
 * 取用户只为右栏首次引导气泡的 localStorage 键要带 userId —— 未登录就不传,
 * 气泡不出。本页本来就是动态渲染(见下),多读一次 session 不改变渲染方式。
 *
 * 模型供给(批⑦ create-image,批⑩ 扩到六面):确认卡的 `Change settings` 在
 * 聊天列上盖的是该工具的表单面板,它要与该工具 /suite 页**同一份**模型供给 ——
 * 逐条照那些页自己的 RSC 写法取(create-image/[model]、create-video-entry 的
 * 老面、animate-video、create-voice-over、create-music、create-sound-effect),
 * 并行取齐后装成 `OriSettingsCatalogs` 下传,不让客户端另打一条端点。
 *
 * 服务端读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能动态渲染;
 * generateStaticParams + revalidate 会让本页在生产按 SSG/ISR 渲染,运行时撞
 * cookies() 直接 500(DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 *
 * 边缘缓存:`/suite` 前缀已在 middleware 的 APP_SHELL_PREFIXES 里,本页跟着
 * 走 no-store,不用另外登记(那张表是 opt-in 白名单,漏了只在生产炸)。
 */

export const metadata: Metadata = {
  title: 'Chat | lqwart',
  description:
    'Describe what you want and the agent makes it — video, image, and audio, in one conversation.',
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  /** `?starter={id}`:从别处(首页 / 深链)带一条建议 chip 进来预填(批⑧)。 */
  searchParams: Promise<{ starter?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const starterParam = Array.isArray(query.starter)
    ? query.starter[0]
    : query.starter;
  const initialStarterId =
    typeof starterParam === 'string' && starterParam.length > 0
      ? starterParam.slice(0, 80)
      : null;
  /*
   * 任一条目录取不到都不许把整页打成 500:模型供给只给「Change settings」那层
   * 表单用,聊天本身不依赖它。冷缓存两次失败会 throw(model-catalog.ts),视频
   * 目录查库失败直接 throw,这里逐条吞成空供给 —— 空供给时盖层照常打开、只是
   * 没有模型可选,比整个 /suite/chat 白屏强得多。音频两条 loader 自己已吞异常
   * 回 null,`.catch` 只是同一条纪律写全。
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
      initialSessionId={null}
      initialStarterId={initialStarterId}
      userId={user?.id}
      catalogs={catalogs}
    />
  );
}
