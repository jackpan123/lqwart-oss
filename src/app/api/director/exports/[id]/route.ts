/**
 * GET /api/director/exports/[id] —— 导出单状态(客户端 2s 轮询)。
 *
 * Reddit / Linkedin / Twitter/X)分享的是**成片本身**,不是编辑器地址。成片
 * 落在 media 域上本就公开可读,把它的直链一并回给前端,分享才是真的 ——
 * 否则那四颗钮只能复制一条别人打不开的私有编辑器链接(等于假功能)。
 * 只有 done 的单子才有(getDirectorExportOutput 自带 status='done' 的闸)。
 *
 * 2026-10-12 补 `posterUrl`(S5):worker 落片后抽一帧到确定性键
 * export/{storyId}/{exportId}.jpg(与成片并排),这里按同规则推导,不进库。
 * 早于 S5 的旧单没有这一帧,URL 会 404 —— 前端拿不拿得到都不影响成片。
 */
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorExport,
  getDirectorExportOutput,
} from '@/shared/models/director-export';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const record = await getDirectorExport(user.id, id);
    if (!record) return errorJson('validation', 'export not found');

    let shareUrl: string | null = null;
    let posterUrl: string | null = null;
    if (record.status === 'done' && record.downloadReady) {
      const output = await getDirectorExportOutput(user.id, id);
      shareUrl = output ? assetUrl(output.outputKey) : null;
      posterUrl = output
        ? assetUrl(`export/${output.storyId}/${id}.jpg`)
        : null;
    }

    return itemJson({ export: record, shareUrl, posterUrl });
  } catch (err) {
    console.error('[api/director/exports/:id] failed', err);
    return errorJson('internal', 'export status failed');
  }
}
