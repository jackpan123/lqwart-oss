/**
 * GET /api/director/exports/assets/download?storyId=…&ref=… —— 单个素材的
 * 同源转发下载(「Download Assets」逐项打这条,与 assets/[id]/download 同形)。
 *
 * 为什么不打 zip:本仓已有的结论(见 api/assets/[id]/download 头注)——
 * Worker 的 CPU 预算,还没有断点续传。代价是 Chrome 会问一次"允许下载多个
 * 文件",可以接受。
 *
 * 为什么不收 URL:`ref` 是 `version:{id}` / `clip:{id}`,上游 URL 由服务端
 * 从**该用户的**板与时间线里解析 —— 越权拿不到,SSRF 面为零。
 */
import { errorJson } from '@/shared/lib/bff-envelope';
import { getDirectorBoard } from '@/shared/models/director-board';
import { listDirectorClips } from '@/shared/models/director-clip';
import { getSignUser } from '@/shared/models/user';
import { MEDIA_ORIGIN } from '@/shared/lib/media-origin';


function trusted(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      `${parsed.protocol}//${parsed.host}` === MEDIA_ORIGIN
    );
  } catch {
    return false;
  }
}

const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
};

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const params = new URL(request.url).searchParams;
    const storyId = params.get('storyId');
    const ref = params.get('ref');
    if (!storyId || !ref) return errorJson('validation', 'storyId and ref required');

    const cut = ref.indexOf(':');
    const kind = cut > 0 ? ref.slice(0, cut) : '';
    const id = cut > 0 ? ref.slice(cut + 1) : '';
    if (!id || (kind !== 'version' && kind !== 'clip')) {
      return errorJson('validation', 'bad ref');
    }

    let url: string | null = null;
    let fallbackName = id;
    if (kind === 'version') {
      const board = await getDirectorBoard(user.id, storyId);
      if (!board) return errorJson('validation', 'story not found');
      outer: for (const scene of board.scenes) {
        for (const shot of scene.shots) {
          const version = shot.versions.find((v) => v.id === id);
          if (version) {
            url = version.resourceUrl;
            fallbackName = version.id;
            break outer;
          }
        }
      }
    } else {
      const clips = await listDirectorClips(user.id, storyId);
      if (!clips) return errorJson('validation', 'story not found');
      const clip = clips.find((c) => c.id === id);
      url = clip?.resourceUrl ?? null;
      fallbackName = id;
    }

    if (!url || !trusted(url)) return errorJson('validation', 'asset not found');

    const upstream = await fetch(url);
    if (!upstream.ok || !upstream.body) {
      return errorJson('internal', 'asset unavailable');
    }

    const path = new URL(url).pathname;
    const dot = path.lastIndexOf('.');
    const ext = dot > 0 ? path.slice(dot).toLowerCase() : '';
    const requested = params.get('filename');
    /* 文件名只收"安全片段":路径分隔符与控制字符一律剔掉,别让它写出目录。 */
    const safe = requested
      ? requested.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80)
      : '';
    const filename = safe || `${fallbackName}${ext}`;

    const headers = new Headers({
      'content-type':
        CONTENT_TYPES[ext] ??
        upstream.headers.get('content-type') ??
        'application/octet-stream',
      'content-disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'cache-control': 'private, no-store',
    });
    const length = upstream.headers.get('content-length');
    if (length && !upstream.headers.get('content-encoding')) {
      headers.set('content-length', length);
    }
    // 流转发,不进内存:Worker 是 128MB 的硬墙。
    return new Response(upstream.body, { status: 200, headers });
  } catch (err) {
    console.error('[api/director/exports/assets/download] failed', err);
    return errorJson('internal', 'download failed');
  }
}
