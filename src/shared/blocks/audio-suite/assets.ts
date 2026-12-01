/**
 * Audio 域自有素材(不是工具卡那批 —— 那批走 ai-tools/assets.ts 的反查表)。
 *
 * 图片而不是图标,DOM 里只留 `blob:` URL 抓不到源文件;这一张是 2026-08-17 从
 * 镜像进 R2 的,键与 `home-assets:upload` 那批同一个桶、同一个前缀。
 *
 * **不拼 URL 不猜文件名**(#102 教训):新增一张就在这里显式登记一条。
 */
import { appHomeAsset } from '@/shared/blocks/home/assets';

/** Voice Library 入口卡中部的 96×40 图(源文件 384×160 webp)。 */
export const VOICE_LIBRARY_ENTRY_IMAGE = appHomeAsset(
  'audio/voice-library.webp'
);

/**
 * 音频投放区「已选态」波形瓦片的封面底图(1792×576 webp)。
 *
 * `UPLOAD_IMAGE_CONFIG.audioCover`),2026-09-01 从其 CDN 原址取回后按
 * 展示性资源方针转存进我们 R2(禁止热链外站,方针 2026-08-19)。
 */
export const AUDIO_UPLOAD_COVER_IMAGE = appHomeAsset(
  'audio/upload-cover.webp'
);
