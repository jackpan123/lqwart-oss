/**
 * 资产库上传写面 —— media_asset 的第三个写入方(登记与合规论证见
 * schema.postgres.ts 的 mediaAsset 头注,一式两份的短版:上传行 job_id 恒
 * NULL 不进恰一次对账;调用方**先 PUT R2 成功再调这里**,孤儿扫描 HEAD 必过)。
 *
 * 与 `asset-upload.ts`(asset_upload 表,工作台参考图历史)不是一回事:那边的
 * 上传件刻意不是资产;这边写的就是资产行,进 visibleAssetWhere 的读面,
 * 自然获得收藏/标签/文件夹/Use 菜单的全部能力。
 */
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  mediaAsset,
  mediaAssetHidden,
  mediaAssetMeta,
} from '@/config/db/schema';
import { getUuid } from '@/shared/lib/hash';

export interface RecordUploadedAssetInput {
  userId: string;
  /** 归属主体(团队工作区第二期):缺省 ('user', userId)。 */
  ownerType?: 'user' | 'organization';
  ownerId?: string;
  /** 桶内全 key(含 uploads/ 前缀,形如 uploads/library/{userId}/{md5}.{ext})——
   *  `assetUrl()` 直接可拼,且按用户命名空间,跨用户同字节不撞唯一索引。 */
  r2Key: string;
  contentType: string;
  bytes: number;
  /** 视频上传探不出宽高(worker 无解封装器),落 NULL —— 读面本就容忍。 */
  width: number | null;
  height: number | null;
  /** 毫秒;客户端上传前探的(见 asset-uploads 契约 `durations`),探不到为 null。 */
  durationMs: number | null;
  /** 原始文件名(已修剪/截断),进 meta.title 供搜索与展示。 */
  title: string | null;
}

export interface RecordUploadedAssetResult {
  assetId: string;
  /** 同用户重传同字节:行已存在,复用之(并复活可能的软删)。 */
  deduped: boolean;
}

/**
 * 把一个已落桶的上传件写成资产行。asset + meta 同事务 —— meta 掉了的话
 * source 为 NULL 的行会以 kernel 的样子混进 All Creations,而 Upload 范围里
 * 又找不到它。
 *
 * 冲突分支(onConflictDoNothing 后零行):key 含 userId + md5,冲突只可能是
 * **同用户重传同字节**。按 key 回查现行复用,并顺手删掉该用户的软隐藏行 ——
 * 用户删过又重传,语义上就该复活,否则「上传成功了但哪儿都看不见」。
 */
export async function recordUploadedAsset(
  input: RecordUploadedAssetInput
): Promise<RecordUploadedAssetResult> {
  return await db().transaction(async (tx: any) => {
    const id = getUuid();
    const inserted: { id: string }[] = await tx
      .insert(mediaAsset)
      .values({
        id,
        jobId: null,
        ownerType: input.ownerType ?? 'user',
        ownerId: input.ownerId ?? input.userId,
        r2Key: input.r2Key,
        contentType: input.contentType,
        bytes: input.bytes,
        width: input.width,
        height: input.height,
        durationMs: input.durationMs,
        state: 'STORED',
      })
      .onConflictDoNothing({ target: mediaAsset.r2Key })
      .returning({ id: mediaAsset.id });

    if (inserted.length > 0) {
      await tx.insert(mediaAssetMeta).values({
        assetId: id,
        source: 'upload',
        title: input.title,
      });
      return { assetId: id, deduped: false };
    }

    const existing: { id: string }[] = await tx
      .select({ id: mediaAsset.id })
      .from(mediaAsset)
      .where(eq(mediaAsset.r2Key, input.r2Key))
      .limit(1);
    if (existing.length === 0) {
      // 冲突说明行在,回查却没有 —— 并发删除了唯一索引里的行,当故障抛。
      throw new Error(`upload conflict row vanished for key ${input.r2Key}`);
    }
    const assetId = existing[0].id;
    /*
     * 重传同字节:行已在,但它可能是「时长功能上线前」落的(duration_ms NULL),
     * 这次客户端探到了就补上 —— **只填空、不覆盖**,已有的数不动。
     */
    if (input.durationMs !== null) {
      await tx
        .update(mediaAsset)
        .set({ durationMs: input.durationMs })
        .where(and(eq(mediaAsset.id, assetId), isNull(mediaAsset.durationMs)));
    }
    await tx
      .delete(mediaAssetHidden)
      .where(
        and(
          eq(mediaAssetHidden.userId, input.userId),
          eq(mediaAssetHidden.assetId, assetId)
        )
      );
    return { assetId, deduped: true };
  });
}
