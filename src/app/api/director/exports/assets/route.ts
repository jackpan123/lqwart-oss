/**
 * GET /api/director/exports/assets?storyId=… —— 「Download Assets」清单。
 *
 * Unused & Alternative Assets),我们此前整屏都没有。这条端点给的是**服务端
 * 解析好的清单**:每项一个不透明 `ref`(`version:{id}` / `clip:{id}`)与一个
 * 可读文件名,前端只拿 ref 去打下载端点。
 *
 * 三条纪律(与 assets/[id]/download 同源):
 * - **客户端永远不传 URL**:传的是 ref,上游 URL 由服务端从库里解析,SSRF
 *   面为零(那条"收任意 URL 的代理"是本仓明令不复用的形状)。
 * - 只认 media 域上的对象,外站 URL 直接不进清单 —— 与导出快照同一把闸。
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { directorTrackId } from '@/shared/contracts/director';
import { getDirectorBoard } from '@/shared/models/director-board';
import { listDirectorClips } from '@/shared/models/director-clip';
import { getSignUser } from '@/shared/models/user';
import { MEDIA_ORIGIN } from '@/shared/lib/media-origin';

/** 与 models/director-export.ts 同一把闸(那边没导出,这里重述一遍)。 */
export function isTrustedMediaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    return `${parsed.protocol}//${parsed.host}` === MEDIA_ORIGIN;
  } catch {
    return false;
  }
}

export type DirectorAssetGroup =
  | 'shots'
  | 'voiceovers'
  | 'music'
  | 'unused';

export interface DirectorAssetItem {
  ref: string;
  group: DirectorAssetGroup;
  filename: string;
}

/** URL 末段的扩展名(没有就按类型给个稳的)。 */
function extensionOf(url: string, fallback: string): string {
  try {
    const path = new URL(url).pathname;
    const dot = path.lastIndexOf('.');
    const ext = dot > 0 ? path.slice(dot) : '';
    return /^\.[a-z0-9]{2,5}$/i.test(ext) ? ext : fallback;
  } catch {
    return fallback;
  }
}

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const storyId = new URL(request.url).searchParams.get('storyId');
    if (!storyId) return errorJson('validation', 'storyId required');

    const [board, clips] = await Promise.all([
      getDirectorBoard(user.id, storyId),
      listDirectorClips(user.id, storyId),
    ]);
    if (!board || !clips) return errorJson('validation', 'story not found');

    const items: DirectorAssetItem[] = [];

    board.scenes.forEach((scene, si) => {
      scene.shots.forEach((shot, shi) => {
        const label = `${si + 1}.${shi + 1}`;
        shot.versions.forEach((version, vi) => {
          if (!isTrustedMediaUrl(version.resourceUrl)) return;
          const active = version.id === shot.activeVersionId;
          const ext = extensionOf(
            version.resourceUrl,
            version.type === 'image' ? '.png' : '.mp4'
          );
          items.push({
            ref: `version:${version.id}`,
            group: active ? 'shots' : 'unused',
            filename: active
              ? `shot-${label}${ext}`
              : `shot-${label}-alt${vi + 1}${ext}`,
          });
        });
      });
    });

    const voTrack = directorTrackId(storyId, 'vo');
    const bgmTrack = directorTrackId(storyId, 'bgm');
    let voIndex = 0;
    let bgmIndex = 0;
    for (const clip of clips) {
      if (clip.kind !== 'resource' || !clip.resourceUrl) continue;
      if (!isTrustedMediaUrl(clip.resourceUrl)) continue;
      const ext = extensionOf(clip.resourceUrl, '.mp3');
      if (clip.trackId === voTrack) {
        voIndex += 1;
        items.push({
          ref: `clip:${clip.id}`,
          group: 'voiceovers',
          filename: `voiceover-${voIndex}${ext}`,
        });
      } else if (clip.trackId === bgmTrack) {
        bgmIndex += 1;
        items.push({
          ref: `clip:${clip.id}`,
          group: 'music',
          filename: `music-${bgmIndex}${ext}`,
        });
      }
    }

    return itemJson({ items });
  } catch (err) {
    console.error('[api/director/exports/assets] failed', err);
    return errorJson('internal', 'asset manifest failed');
  }
}
