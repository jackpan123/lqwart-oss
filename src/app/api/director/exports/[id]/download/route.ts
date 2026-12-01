/**
 * GET /api/director/exports/[id]/download —— 成片同源转发下载(P6)。
 *
 * 的观感是「自动下载且文件名可读」。照 assets/[id]/download 的三条纪律:
 * 上游 URL 只从库里的键拼(SSRF 面为零)、流转发不进内存(Worker 128MB
 * 硬墙)、content-disposition 双写。
 */
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { errorJson } from '@/shared/lib/bff-envelope';
import { getDirectorExportOutput } from '@/shared/models/director-export';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const output = await getDirectorExportOutput(user.id, id);
    if (!output) return errorJson('validation', 'export not ready');

    const url = assetUrl(output.outputKey);
    if (!url) return errorJson('internal', 'media base not configured');

    const upstream = await fetch(url);
    if (!upstream.ok || !upstream.body) {
      return errorJson('internal', 'export object unavailable');
    }

    const filename = `${output.storyId}.mp4`;
    const headers = new Headers({
      'content-type': 'video/mp4',
      'content-disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'cache-control': 'private, no-store',
    });
    const length = upstream.headers.get('content-length');
    if (length && !upstream.headers.get('content-encoding')) {
      headers.set('content-length', length);
    }
    return new Response(upstream.body, { status: 200, headers });
  } catch (err) {
    console.error('[api/director/exports/:id/download] failed', err);
    return errorJson('internal', 'download failed');
  }
}
