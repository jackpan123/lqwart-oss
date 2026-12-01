/**
 * 上传前在浏览器里探音频/视频的时长,随表单带给 `/api/assets/upload`
 * (契约 `ASSET_UPLOAD_DURATIONS_FIELD`,见 contracts/asset-uploads.ts 那段注:
 * worker 侧没有解封装器,时长只有浏览器探得出来)。
 *
 * 与 director/use-director-board.ts 的 `probeMediaMetadataFromUrl` 同一招
 * (`loadedmetadata` 只读元数据、不碰像素,跨源也不脏),差别在这里探的是
 * **本地 File**:走 `URL.createObjectURL`,探完立刻 revoke —— 不 revoke 的话
 * 一次传 10 个 100MB 的 wav,这 1GB 会一直挂在页面上。
 *
 * 探不到就是 null,**不抛**:时长是附带品,上传不该为它失败。超时 4s —— 有些
 * 容器(尤其 webm)不把时长写在头里,浏览器要读到尾才知道,长文件等不起。
 */
import { ASSET_UPLOAD_DURATIONS_FIELD } from '@/shared/contracts/asset-uploads';

const PROBE_TIMEOUT_MS = 4000;

export function probeFileDurationMs(file: File): Promise<number | null> {
  const isAudio = file.type.startsWith('audio/');
  const isVideo = file.type.startsWith('video/');
  if ((!isAudio && !isVideo) || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise<number | null>((resolve) => {
    const url = URL.createObjectURL(file);
    const media = document.createElement(isAudio ? 'audio' : 'video');
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (value: number | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      /* 先摘 src 再 revoke:有的实现 revoke 后还会继续按旧 URL 拉一段。 */
      media.removeAttribute('src');
      media.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    timer = setTimeout(() => done(null), PROBE_TIMEOUT_MS);
    media.preload = 'metadata';
    media.onloadedmetadata = () =>
      done(
        Number.isFinite(media.duration) && media.duration > 0
          ? Math.round(media.duration * 1000)
          : null
      );
    media.onerror = () => done(null);
    media.src = url;
  });
}

/** 与 `files` 对齐的时长数组(毫秒 / null),并行探。 */
export function probeFileDurationsMs(
  files: readonly File[]
): Promise<(number | null)[]> {
  return Promise.all(files.map((file) => probeFileDurationMs(file)));
}

/**
 * 把 `files` 与它们的时长一起放进表单。两者必须来自同一个数组、同一顺序 ——
 * 服务端按下标对齐,长度不等整个时长字段作废。
 */
export async function appendUploadFiles(
  form: FormData,
  files: readonly File[]
): Promise<void> {
  const durations = await probeFileDurationsMs(files);
  files.forEach((file) => form.append('files', file));
  if (durations.some((value) => value !== null)) {
    form.append(ASSET_UPLOAD_DURATIONS_FIELD, JSON.stringify(durations));
  }
}
