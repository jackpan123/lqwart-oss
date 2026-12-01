import { z } from 'zod';

import { AssetLibraryItem } from './asset-library';

/**
 * 资产库上传写面(POST /api/assets/upload)的契约。
 *
 * 与 `upload-history.ts` 不是一回事:那边是 `asset_upload` 表(工作台参考图
 * 上传件)的历史**读面**;这边是把文件写成 `media_asset` 行(source='upload')
 * 进资产库的**写面**。两链路并存,互不替代。
 */

export const ASSET_UPLOAD_MAX_FILES = 10;
export const ASSET_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
/** 视频档体积闸(2026-08-19)—— 与 /api/storage/upload-media 的 60MB 同值(LQW-160 由 100MB 降),*/
export const ASSET_UPLOAD_MAX_VIDEO_BYTES = 60 * 1024 * 1024;

/**
 * 类型白名单 = `readImageDimensions` 能解的四种。不是随手挑的:justified 网格
 * 必须有宽高比,而宽高由服务端按魔数嗅探文件头得来 —— 白名单之外的(svg/
 * heic/avif)量不出宽高,进库就是一批排不了版的行。收窄在这里顺带把
 * contentType 造假挡在 `unreadable`(嗅探不认字节,type 报什么都没用)。
 */
export const ASSET_UPLOAD_ACCEPTED_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

/**
 * 视频白名单(2026-08-19,Video History 弹层的 Upload Videos 磁贴)——
 * 与 upload-media 直传口同一组容器(fal 端点吃的格式)。视频在 worker 侧
 * 探不了宽高(没有 ffprobe),width/height 落 NULL:网格封面走 CF 实时
 * 取帧、时长角标缺位不显示,读面对 NULL 本就容忍(生成物同款兜底)。
 */
export const ASSET_UPLOAD_ACCEPTED_VIDEO_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
] as const;

/**
 * 音频白名单(2026-09-08,Director 音频导入浮层的 `Upload Audio` 磁贴)。
 *
 * ## 为什么非加不可
 *
 * `source='upload'` 的行**唯一的写入方**是 `/api/assets/upload` →
 * `recordUploadedAsset`。白名单里没有音频,就意味着资产库 `scope='upload'`
 * 这不是形态问题,是那条链断了。
 *
 * ## 与视频同款的取舍
 *
 * worker 侧没有 ffprobe,音频的时长/码率一样探不出来:width/height 落 NULL;
 * **时长自 2026-09-08 起由客户端上传前探一次随表单带上**(见下面
 * `ASSET_UPLOAD_DURATIONS_FIELD`),没带就落 NULL。读面对 NULL 本就容忍
 * (生成物同款兜底),UI 上表现为时长角标缺位 —— 比「传上去被 `invalid_type`
 * 静默跳过」好得多。
 *
 * 四型是 fal 音频端点与浏览器 `<audio>` 的交集:mpeg(mp3)/ wav / mp4(m4a)
 * / webm。**别顺手加 flac / aac** —— 前者浏览器支持面窄,后者裸 aac 容器在
 * Safari 之外解不了,加进来只会让用户传得上、播不了。
 */
export const ASSET_UPLOAD_ACCEPTED_AUDIO_TYPES = [
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/webm',
] as const;

/**
 * 表单里与 `files` 对齐的时长数组(JSON,毫秒;探不到的位置放 null),
 * 字段名 `durations`。
 *
 * worker 侧没有解封装器,音频/视频的时长只有**浏览器**能探
 * (`<audio>/<video>` 的 `loadedmetadata`,与 `probeMediaMetadataFromUrl` 同一
 * 招),所以由客户端在上传前探一次随表单带上,服务端校验后落
 * `media_asset.duration_ms`。这是展示与排轨用的元数据,不是计费依据,所以
 * 敢收客户端的数;但值域仍要闸:非有限数 / ≤0 / 超 24h 一律当没有。
 *
 * 缺这一项(老客户端、或探测失败)与从前完全同形 —— 时长落 NULL。
 */
export const ASSET_UPLOAD_DURATIONS_FIELD = 'durations';
export const ASSET_UPLOAD_MAX_DURATION_MS = 24 * 60 * 60 * 1000;

/**
 * 解析 `durations` 字段:必须是与 `files` 等长的数组,元素是数字或 null;
 * 形状不对整个字段作废(回 null),**不让整单上传失败** —— 时长是附带品。
 */
export function parseUploadDurations(
  raw: unknown,
  fileCount: number
): (number | null)[] | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== fileCount) return null;
  return parsed.map((value) =>
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= ASSET_UPLOAD_MAX_DURATION_MS
      ? Math.round(value)
      : null
  );
}

/** 逐文件失败原因 —— UI 按它出文案,不解析 message。 */
export const AssetUploadSkipReason = z.enum([
  'invalid_type',
  'too_large',
  'unreadable',
  'store_failed',
]);
export type AssetUploadSkipReason = z.infer<typeof AssetUploadSkipReason>;

/**
 * 成功体:`items` 是已入库文件的完整列表项(含同用户重传同字节的 dedup 复用),
 * 前端直接并进网格,不必再发一次列表 GET;`skipped` 逐文件带原因。
 * 部分成功仍是 200 —— 三张成了两张,成功的那两张不该被整批失败的 4xx 抹掉。
 */
export const AssetUploadResult = z.object({
  items: z.array(AssetLibraryItem),
  skipped: z.array(
    z.object({ name: z.string(), reason: AssetUploadSkipReason })
  ),
});
export type AssetUploadResult = z.infer<typeof AssetUploadResult>;
