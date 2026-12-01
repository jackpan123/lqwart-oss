/**
 * 导出状态小写面(P6):Next 侧只需要 failed 标记(派发失败当场收尾);
 * running/done/failed 的主写手是 platform-render worker(直连 DB)。
 */
import 'server-only';

import { and, eq } from 'drizzle-orm';

import { directorExport } from '@/config/db/schema';
import { db } from '@/core/db';

export async function markDirectorExportFailed(
  userId: string,
  exportId: string,
  error: string
): Promise<void> {
  await db()
    .update(directorExport)
    .set({ status: 'failed', error })
    .where(
      and(
        eq(directorExport.id, exportId),
        eq(directorExport.userId, userId)
      )
    );
}
