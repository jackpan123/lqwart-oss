/**
 * POST /api/storage/upload-media —— 工作台的**视频/音频**直传口。
 *
 * ## 为什么不扩展 `/api/storage/upload-image`
 *
 * 那条路由已经同时服务表单、头像、参考图三种消费方,再塞进「视频还要一条
 * 100MB 的体积闸、音频又是另一组扩展名」只会让它更难读;而且它默认把上传
 * 记进 Image History(选图历史)——一段 80MB 的素材视频出现在「挑一张参考图」
 * 的弹层里是错的。两条路由共享的只有内容寻址这一个套路,复制那八行比把两种
 * 语义焊在一起便宜。
 *
 * ## 为什么是 Worker 中转而不是 R2 预签名直传
 *
 * 预签名是对的方向(省一跳、绕开 Worker 请求体上限),但它要多一条签名端点 +
 * 前端两段式上传 + CORS 配置;本轮 11 个视频面要的是「能把 video_url 交给
 * (Edit Video 100MB / Extend 200MB 的大头)。真撞到上限再换预签名 —— 那时
 * 这条路由的调用方签名不用变。
 *
 * ## 内容寻址
 *
 * `{md5}.{ext}` 与 upload-image 同款:同一段素材重复上传只占一份。**不**按
 * 用户命名空间分片 —— 那是资产库(`/api/assets/upload`)的事,它有一张带全表
 * 唯一索引的 media_asset 要伺候;这里的产物只是喂给供应商的一个 URL。
 */
import { md5OfBlob } from '@/shared/lib/md5-stream';
import { respData, respErr } from '@/shared/lib/resp';
import {
  MEDIA_UPLOAD_MAX_BYTES,
  MEDIA_UPLOAD_MAX_MB,
} from '@/shared/lib/upload-limits';
import { getUserInfo } from '@/shared/models/user';
import { getStorageService } from '@/shared/services/storage';

/**
 * 白名单。fal 那批端点吃的是 MP4/MOV/WebM 与常见音频容器
 * (2026-08-17 逐个拉 OpenAPI 时端点文档标的格式)。白名单外一律拒 ——
 * 让供应商去拒是「受理扣费 → 422 → 退款」的白折腾。
 */
const EXT_OF: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-msvideo': 'avi',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/webm': 'weba',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
};

/**
 * 单文件体积上限。Cloudflare Workers 的请求体有硬上限,超了是连接层报错
 * (前端只看到一个没有响应体的失败),所以这里先自己拒并给出人话。
 * 与面上字段、录像弹框共用 `MEDIA_UPLOAD_MAX_BYTES`(LQW-124)。
 */
const MAX_BYTES = MEDIA_UPLOAD_MAX_BYTES;

export async function POST(req: Request) {
  try {
    const user = await getUserInfo();
    if (!user) {
      return respErr('no auth, please sign in');
    }

    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return respErr('No file provided');
    }

    const ext = EXT_OF[file.type];
    if (!ext) {
      return respErr(`Unsupported media type: ${file.type || 'unknown'}`);
    }
    if (file.size > MAX_BYTES) {
      return respErr(
        `File is too large (${Math.round(file.size / 1024 / 1024)} MB). The limit is ${MEDIA_UPLOAD_MAX_MB} MB.`
      );
    }

    // 流式算 md5、File 原样交给 uploadFile:不再 arrayBuffer 复制整文件
    // (LQW-159,几十 MB 的视频曾把 isolate 顶到 1102)。
    const key = `media/${await md5OfBlob(file)}.${ext}`;

    const storageService = await getStorageService();

    // 同一段素材传第二遍:直接复用桶里那份(与 upload-image 同款)。
    if (await storageService.exists({ key })) {
      const publicUrl = storageService.getPublicUrl({ key });
      if (publicUrl) {
        return respData({
          url: publicUrl,
          key,
          contentType: file.type,
          deduped: true,
        });
      }
    }

    const result = await storageService.uploadFile({
      body: file,
      key,
      contentType: file.type,
      disposition: 'inline',
    });

    if (!result.success || !result.url) {
      console.error('[upload-media] upload failed:', result.error);
      return respErr(result.error || 'Upload failed');
    }

    return respData({
      url: result.url,
      key: result.key,
      contentType: file.type,
      deduped: false,
    });
  } catch (e) {
    console.error('upload media failed:', e);
    return respErr('upload media failed');
  }
}
