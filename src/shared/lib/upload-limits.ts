/**
 * `/api/storage/upload-media` 的单文件体积上限 —— 路由、面上 videoUpload 字段、
 * 录像弹框共用这一份(LQW-124)。
 *
 * 这是**中转通道**的上限,不是端点的:upload-media 是 Worker 中转,Cloudflare
 * Workers 的请求体有硬上限,超了是连接层报错(前端只看到没有响应体的失败)。
 * 过不了这条通道就到不了端点 —— 面上写端点的数等于许诺一个传不上去的体积。
 * LQW-123 二期换预签名直传后,各字段放回端点真值。
 *
 * 稳过,95MB 连续 503,101MB 边缘 413;通道在 100MB 上不可靠,面上再写 100MB
 * 就是许诺传不上去的体积。只降数字与文案,不做预签名直传。
 */
export const MEDIA_UPLOAD_MAX_BYTES = 60 * 1024 * 1024;

/** 同一上限的 MB 读数(限制句 / 拒收句里的那个数)。 */
export const MEDIA_UPLOAD_MAX_MB = MEDIA_UPLOAD_MAX_BYTES / (1024 * 1024);

/**
 * 端点自己比中转通道更严的体积闸(字段 `maxFileBytes` 取它,与通道上限取小)。
 * Extend Video 的 FLUX 3 面(LQW-61):fal `blackforestlabs/flux-3/extend-video`
 * 的 video_url 原话「MP4, under 50 MB and under 15 seconds」—— 超了是供应商
 * 422 终态失败,而那一单的钱已冻结;落槽时就拒。
 */
export const FLUX_EXTEND_MAX_BYTES = 50 * 1024 * 1024;

/**
 * 前端体积闸的拒收句;不超限返回 null。
 *
 * 实际生效的闸是字段自己的 `maxFileBytes` 与通道上限取小 —— 字段没写或写得
 * 更大时,也不让超过通道上限的文件白走一趟直传。
 */
export function mediaUploadSizeRejection(
  size: number,
  fieldMaxBytes?: number
): string | null {
  const cap = Math.min(fieldMaxBytes ?? Infinity, MEDIA_UPLOAD_MAX_BYTES);
  if (size <= cap) return null;
  return `This file is ${(size / (1024 * 1024)).toFixed(0)}MB — pick one under ${Math.round(cap / (1024 * 1024))}MB.`;
}
