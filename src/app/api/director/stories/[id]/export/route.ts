/**
 * POST /api/director/stories/[id]/export —— 受理导出(P6)。
 *
 * 受理即快照(板子随后再改不影响本单);单 story 单在途(唯一索引背书,
 * 撞上返回 conflict);派发经 platform-api RPC → Cloud Tasks →
 *
 * ## 画幅(2026-09-06 收口修毕)
 *
 * body 里带 `aspectRatio`(顶栏画幅),契约已收进 `DirectorExportInput`,
 * 画布尺寸由 `exportResolution(aspect, tier)` 按**画幅 × 档位**算出来。
 * 此前这里恒查一张横版表,竖屏/方屏故事会被导成压扁的 1920×1080。
 * build 侧的真相源优先级:body 的 aspectRatio → `story.aspectRatio` → 16:9。
 */
import { DirectorExportInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { dispatchDirectorExport } from '@/shared/lib/platform-client';
import {
  createDirectorExport,
  DirectorExportIncompleteError,
  DirectorExportResolutionError,
  getLatestDirectorExport,
} from '@/shared/models/director-export';
import { DirectorQualityRequiredError } from '@/shared/models/director-quality';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = DirectorExportInput.safeParse(
      await request.json().catch(() => ({}))
    );
    if (!parsed.success) return errorJson('validation', 'invalid export input');

    const { id } = await params;
    const created = await createDirectorExport(user.id, id, parsed.data);
    if (created === null) {
      return errorJson('validation', 'nothing to export yet');
    }
    if (created === 'busy') {
      return errorJson('conflict', 'an export is already running');
    }

    /*
     * 派发失败要让单子可见地失败,而不是永远 queued:dispatch 是
     * best-effort,失败即标 failed(用户重试会建新单)。
     */
    const dispatched = await dispatchDirectorExport(created.exportId);
    if (!dispatched) {
      const { markDirectorExportFailed } = await import(
        '@/shared/models/director-export-status'
      );
      await markDirectorExportFailed(
        user.id,
        created.exportId,
        'dispatch failed'
      );
      return errorJson('internal', 'export dispatch failed');
    }

    return itemJson({ exportId: created.exportId });
  } catch (err) {
    if (err instanceof DirectorQualityRequiredError)
      return errorJson('conflict', err.message);
    if (err instanceof DirectorExportIncompleteError) {
      return errorJson('validation', err.message);
    }
    if (err instanceof DirectorExportResolutionError) {
      return errorJson('validation', err.message);
    }
    console.error('[api/director/stories/:id/export] failed', err);
    return errorJson('internal', 'export failed');
  }
}

/** GET —— story 最近一单(编辑器挂载恢复)。 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const latest = await getLatestDirectorExport(user.id, id);
    return itemJson({ export: latest });
  } catch (err) {
    console.error('[api/director/stories/:id/export] get failed', err);
    return errorJson('internal', 'export status failed');
  }
}
