/**
 * POST /api/assets/upload —— 把用户文件写进资产库(media_asset,source='upload')。
 *
 * ## 为什么是新端点,而不是复用两条现成路径
 *
 * - 不是 `POST /api/assets/uploads`:那条 URL 的 GET 读的是另一张表
 *   (asset_upload,Image History 的 Uploads 页签),同 URL 两 verb 两张表会让
 *   「POST 完立刻 GET」拿不到刚建的东西。
 * - 不扩展 legacy `/api/storage/upload-image`:它是**全局** `{md5}.{ext}`
 *   内容寻址(表单/头像/参考图共用),而 media_asset 有 `uq_media_asset_r2_key`
 *   全表唯一索引 —— 全局 key 下跨用户传同一份字节,第二个用户永远建不了自己的
 *   行。库上传必须按用户命名空间:`library/{userId}/{md5}.{ext}`,同用户内容
 *   寻址免费幂等,跨用户各存一份(可接受的小冗余)。
 *
 * ## 顺序不可交换:先 PUT R2 成功,再 INSERT 行
 *
 * 孤儿扫描(executor/reconciler.ts)会对 STORED+user+行龄 10min–24h 的行 HEAD
 * 其 r2_key,行在对象不在 = 10 分钟后进 dlq_record。倒过来写的第一个症状在
 * 十分钟后、且出现在另一个服务的死信里 —— 这里不给它任何机会。
 *
 * ## 逐文件串行,部分成功回 200
 *
 * 串行限住 worker 内存(25MB×10 并行会顶到天花板);三张成了两张,成功的两张
 * 不该被整批 4xx 抹掉,失败逐文件带 reason 让 UI 分开说。
 */
import {
  ASSET_UPLOAD_ACCEPTED_AUDIO_TYPES,
  ASSET_UPLOAD_ACCEPTED_TYPES,
  ASSET_UPLOAD_ACCEPTED_VIDEO_TYPES,
  ASSET_UPLOAD_DURATIONS_FIELD,
  ASSET_UPLOAD_MAX_BYTES,
  ASSET_UPLOAD_MAX_FILES,
  ASSET_UPLOAD_MAX_VIDEO_BYTES,
  parseUploadDurations,
  type AssetUploadResult,
  type AssetUploadSkipReason,
} from '@/shared/contracts/asset-uploads';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  IMAGE_HEADER_PROBE_BYTES,
  readImageDimensions,
} from '@/shared/lib/image-dimensions';
import { md5OfBlob } from '@/shared/lib/md5-stream';
import { recordUploads } from '@/shared/models/asset-upload';
import { getLibraryAsset } from '@/shared/models/media-asset';
import { recordUploadedAsset } from '@/shared/models/media-asset-upload';
import { getActiveOwner, getSignUser } from '@/shared/models/user';
import { getStorageService } from '@/shared/services/storage';

/** 白名单各型的扩展名。白名单外的根本走不到这里。 */
const EXT_OF: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  // 视频三型(2026-08-19,Video History 的 Upload Videos 磁贴)。
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  // 音频四型(2026-09-08,Director 音频导入浮层的 Upload Audio 磁贴)。
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/webm': 'weba',
};

const ACCEPTED = new Set<string>([
  ...ASSET_UPLOAD_ACCEPTED_TYPES,
  ...ASSET_UPLOAD_ACCEPTED_VIDEO_TYPES,
  ...ASSET_UPLOAD_ACCEPTED_AUDIO_TYPES,
]);

/** 文件名 → meta.title:修剪 + 截断;空名不硬造一个。 */
function titleOf(name: string): string | null {
  const trimmed = name.trim().slice(0, 120);
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * 只读文件头嗅探宽高;头里读不到(少数 JPEG 的大 ICC/EXIF 段把 SOF 顶到
 * 64KB 之后)才退回整读 —— 图片档本身有 25MB 闸,且修前就是整读,不会更差。
 */
async function probeImageDimensions(file: File) {
  const head = new Uint8Array(
    await file.slice(0, IMAGE_HEADER_PROBE_BYTES).arrayBuffer()
  );
  const dims = readImageDimensions(head);
  if (dims !== null || file.size <= IMAGE_HEADER_PROBE_BYTES) return dims;
  return readImageDimensions(new Uint8Array(await file.arrayBuffer()));
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }
    // 当前归属主体(团队工作区第二期):Personal 时 ownerId === user.id,行为不变。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return errorJson('validation', 'multipart form body required');
    }

    const files = formData
      .getAll('files')
      .filter((entry): entry is File => entry instanceof File);
    if (files.length === 0) {
      return errorJson('validation', 'no files provided');
    }
    if (files.length > ASSET_UPLOAD_MAX_FILES) {
      return errorJson(
        'validation',
        `at most ${ASSET_UPLOAD_MAX_FILES} files per request`
      );
    }

    /*
     * 与 files 对齐的客户端探测时长(毫秒);形状不对整个字段作废、不影响
     * 上传本身。只给探不出宽高的那两类(音频/视频)用 —— 图片没有时长。
     */
    const durations = parseUploadDurations(
      formData.get(ASSET_UPLOAD_DURATIONS_FIELD),
      files.length
    );

    const storage = await getStorageService();
    const items: AssetUploadResult['items'] = [];
    const skipped: { name: string; reason: AssetUploadSkipReason }[] = [];
    const historyRecords: {
      r2Key: string;
      url: string;
      contentType: string;
    }[] = [];

    for (const [index, file] of files.entries()) {
      const name = file.name?.trim() || 'untitled';
      const isVideo = file.type.startsWith('video/');
      /*
       * 「探不出宽高」的两类:视频与音频(worker 侧没有解封装器)。此前只有
       * 视频一类,判据就直接写成 `isVideo`;2026-09-08 加音频之后必须分开 ——
       * 拿 `isVideo` 当「要不要嗅探宽高」的判据,音频会掉进
       * `readImageDimensions` 那一支,嗅不出来就被判 `unreadable` 静默跳过,
       * 表现正是「点了上传、什么都没发生」。
       */
      const probeless = isVideo || file.type.startsWith('audio/');
      if (!ACCEPTED.has(file.type)) {
        skipped.push({ name, reason: 'invalid_type' });
        continue;
      }
      /*
       * 10 分钟,而 10 分钟 44.1kHz 立体声 wav ≈ 100MB —— 拿 25MB 卡它,用户传
       * 一段合法的长录音会被判 `too_large`。mp3/m4a 远够不着这个数,放宽只对
       * 无损格式有意义。
       */
      if (
        file.size >
        (probeless ? ASSET_UPLOAD_MAX_VIDEO_BYTES : ASSET_UPLOAD_MAX_BYTES)
      ) {
        skipped.push({ name, reason: 'too_large' });
        continue;
      }

      // 按魔数嗅探宽高,兼作真实性校验:type 报 png、字节不是 png 的过不了
      // 这关。视频探不了(worker 无解封装器),宽高落 NULL —— 网格封面走
      // CF 实时取帧,读面对 NULL 本就容忍(见 asset-uploads 契约注)。
      const dims = probeless ? null : await probeImageDimensions(file);
      if (!probeless && dims === null) {
        skipped.push({ name, reason: 'unreadable' });
        continue;
      }

      // 流式算 md5、File 原样交给 uploadFile:不整读进内存(LQW-159)。
      const key = `library/${user.id}/${await md5OfBlob(file)}.${EXT_OF[file.type]}`;
      const stored = await storage.uploadFile({
        body: file,
        key,
        contentType: file.type,
        disposition: 'inline',
      });
      if (!stored.success || !stored.key) {
        skipped.push({ name, reason: 'store_failed' });
        continue;
      }

      // R2Provider 会给 key 加 uploadPath 前缀(默认 'uploads')——落库存桶内
      // **全 key**,assetUrl() 一次拼接即得公开 URL,与生成物同一条规则。
      const fullKey = `${stored.uploadPath ?? 'uploads'}/${stored.key}`;
      const { assetId } = await recordUploadedAsset({
        userId: user.id,
        ownerType: owner.ownerType,
        ownerId: owner.ownerId,
        r2Key: fullKey,
        contentType: file.type,
        bytes: file.size,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
        durationMs: probeless ? (durations?.[index] ?? null) : null,
        title: titleOf(name),
      });

      const item = await getLibraryAsset(user.id, assetId, {
        ownerId: owner.ownerId,
      });
      if (item) items.push(item);
      // asset_upload 那条链是 Image History 的参考图历史 —— 视频不入
      // (视频档的 Uploads 页签读的是资产库 scope=upload,不是这张表)。
      if (stored.url && !isVideo) {
        historyRecords.push({
          r2Key: stored.key,
          url: stored.url,
          contentType: file.type,
        });
      }
    }

    /*
     * 顺手记入 Image History 的 Uploads 页签(asset_upload 表,另一条链路)。
     * 失败只记日志不拦响应 —— 资产已经入库,因记账失败让用户重传是更坏的结果
     * (upload-image 路由同姿态)。
     */
    if (historyRecords.length > 0) {
      try {
        await recordUploads(user.id, historyRecords);
      } catch (err) {
        console.error('[assets/upload] record upload history failed:', err);
      }
    }

    return itemJson({ items, skipped } satisfies AssetUploadResult);
  } catch (err) {
    console.error('[assets/upload] failed:', err);
    return errorJson('internal', 'upload failed');
  }
}
