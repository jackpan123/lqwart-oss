import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import {
  loadAudioToolModel,
  loadAudioToolModelVariants,
} from '@/shared/blocks/audio-suite/tool-model';
import type { DirectorGenerationCatalog } from '@/shared/blocks/director/director-action-panel';
import { DirectorEditorShell } from '@/shared/blocks/director/director-editor-shell';
import {
  DEFAULT_EDIT_VIDEO_MODEL,
  DEFAULT_UPSCALE_MODEL,
} from '@/shared/blocks/image-suite/video-decor';
import {
  EMPTY_STUDIO_CATALOG,
  type StudioCatalog,
} from '@/shared/blocks/studio/studio-types';
import { fetchAudioToolModel } from '@/shared/models/audio-catalog';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';
import {
  fetchEditVideoCatalog,
  fetchUpscaleCatalog,
  fetchVideoModelCatalog,
  fetchVideoToolModels,
} from '@/shared/models/video-catalog';

/*
 * (app)/layout.tsx 服务端读 cookies(),SSG/ISR 会在生产撞
 * DYNAMIC_SERVER_USAGE 500。
 */

export const metadata: Metadata = {
  title: 'Director | lqwart',
  description: 'Direct your video project by chatting with AI.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; storyId: string }>;
}) {
  const { locale, storyId } = await params;
  setRequestLocale(locale);

  /*
   * 生成目录在 RSC 层取(video-catalog 是 server-only):Recreate 的
   * t2v/i2v 双池 + Extend 工具面单模型 + Modify 钉 Edit Video
   * 池的默认条(LQW-127:与 /suite/modify-video 裸路由同一条、同一取法;
   * 单模型投影按库行序取到 Kling O1 且不分档,面上价低于实扣)+ Upscale 钉
   * Upscale 池的 vCube 主条(LQW-45:带分辨率 × 帧率分档价与 Pro 影子条;面板的
   * 三排选项是 vCube 的字段表,所以只认这一条、不回落池首)。查不到的面
   * 在面板里呈禁用态(video-suite「查不到=不上架」同款纪律)。
   * DB 抖动不许把编辑器整页打成 500 —— 目录失败退空目录,板与聊天照常,
   * 面板呈禁用态,下次导航自愈(目录有 60s 缓存)。
   */
  let catalog: DirectorGenerationCatalog = { t2v: [], i2v: [], tools: {} };
  try {
    const [t2v, i2v, tools, editPool, upscalePool, music] = await Promise.all([
      fetchVideoModelCatalog('video.t2v'),
      fetchVideoModelCatalog('video.i2v'),
      fetchVideoToolModels(['video.extend']),
      fetchEditVideoCatalog(),
      fetchUpscaleCatalog(),
      // 素材抽屉 Music Generate 的单模型(查不到=抽屉里禁用态)。
      fetchAudioToolModel('audio.music').catch(() => null),
    ]);
    const editDefault =
      editPool.find((entry) => entry.routeSlug === DEFAULT_EDIT_VIDEO_MODEL) ??
      editPool[0];
    const upscaleVcube = upscalePool.find(
      (entry) => entry.routeSlug === DEFAULT_UPSCALE_MODEL
    );
    catalog = {
      t2v,
      i2v,
      tools: {
        edit: editDefault
          ? {
              slug: editDefault.slug,
              name: editDefault.name,
              credits: editDefault.credits,
              unit: editDefault.unit,
              creditsByVariant: editDefault.creditsByVariant,
              resolutions: [...editDefault.resolutions],
            }
          : undefined,
        extend: tools.get('video.extend'),
        upscale: upscaleVcube
          ? {
              slug: upscaleVcube.slug,
              name: upscaleVcube.name,
              credits: upscaleVcube.credits,
              unit: upscaleVcube.unit,
              creditsByVariant: upscaleVcube.creditsByVariant,
              pro: upscaleVcube.pro
                ? {
                    slug: upscaleVcube.pro.slug,
                    credits: upscaleVcube.pro.credits,
                    unit: upscaleVcube.pro.unit,
                    creditsByVariant: upscaleVcube.pro.creditsByVariant,
                  }
                : undefined,
            }
          : undefined,
      },
      music,
    };
  } catch (err) {
    console.error('[suite/director/:storyId] catalog fetch failed', err);
  }

  let studioCatalog: StudioCatalog = {
    ...EMPTY_STUDIO_CATALOG,
    videos: catalog.t2v,
    startFrameVideos: catalog.i2v,
  };
  const [images, music, voices, soundEffect] = await Promise.all([
    fetchImageModelCatalog().catch(() => null),
    loadAudioToolModelVariants('create-music'),
    loadAudioToolModelVariants('create-voice-over'),
    loadAudioToolModel('create-sound-effect'),
  ]);
  studioCatalog = {
    ...studioCatalog,
    images: images?.createModels ?? [],
    music,
    voices,
    soundEffect,
  };
  return (
    <DirectorEditorShell
      storyId={storyId}
      catalog={catalog}
      studioCatalog={studioCatalog}
    />
  );
}
