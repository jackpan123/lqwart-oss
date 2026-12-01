/**
 * IP 安全扫描(`asset_ip_scan`)—— 详情弹层 🛡 与批量条 🛡 背后的东西。
 *
 * 拿视觉模型比对图里有没有**可识别的知识产权**:授权角色、品牌标识、
 * 受保护的美术作品、可辨认的真人。这不是法律意见,是一次尽调提示;文案与
 *
 * ## 一、收费动作的三条纪律
 *
 * 1. **先扣钱再扫**:扣失败(余额不足)就直接拒,不留「扫完了收不到钱」的口子。
 * 2. **扫失败要退**:模型调用挂了 / 超时,把这一张的钱原样退回去
 *    (`refundCredits`),行落 `failed`。用户没拿到结论就不该付钱。
 * 3. **默认复用不重收**:同一张图已有结论时直接返回旧结论、`creditsCharged: 0`。
 *    重扫要显式 `force` —— 否则用户每打开一次详情弹层就被扣一次。
 *
 * ## 二、为什么不走 job/reservation 那条内核链
 *
 * 与 `lib/fal-llm.ts` 同一理由:这是 2–5 秒的同步小调用,拉起
 * job → reservation → Cloud Tasks → executor 整条链是杀鸡用牛刀,而用户在
 * 弹层里等的就是一次同步响应。代价是它不享受内核的恰一次对账,所以上面
 * 那三条纪律必须在本文件里自证 —— 这也是扣费金额落库(credits_charged)
 * 而不是只留在 ledger 里的原因:对账时能从这一行还原。
 *
 * ## 三、可见性判据用全站那条
 *
 * 只认自有资产的 `ownedAssetWhere`)。
 */
import 'server-only';

import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import { assetIpScan, mediaAsset, mediaAssetMeta } from '@/config/db/schema';
import {
  IpFinding,
  type AssetIpScan,
  type AssetIpScanBatch,
} from '@/shared/contracts/asset-actions';
import { scanImageForIp } from '@/shared/lib/fal-llm';
import {
  consumeCredits,
  createCredit,
  CreditStatus,
  CreditTransactionType,
} from '@/shared/models/credit';
import { getUuid } from '@/shared/lib/hash';
import { visibleAssetWhere } from '@/shared/models/media-asset';

/**
 * 每张图的扫描单价(积分)。
 *
 * gemini-flash-lite 视觉调用,与图幅几乎无关,按图幅浮动只会制造一个
 * 解释不清的价格表。定价与「一张 nano-banana-2 图 = 30 分」同量级偏低,
 * 因为它不产出新资产,只给一条结论。
 */
export const IP_SCAN_CREDITS = 10;

/** 一次批量扫描最多几张 —— 与契约 `AssetIpScanInput.assetIds` 的 max 同值。 */
export const IP_SCAN_BATCH_MAX = 50;

interface ScanRow {
  assetId: string;
  status: string;
  findings: string | null;
  error: string | null;
  creditsCharged: number;
  updatedAt: Date;
}

function toContract(row: ScanRow): AssetIpScan {
  let findings: AssetIpScan['findings'] = null;
  if (row.findings !== null) {
    const parsed = IpFinding.array().safeParse(safeJson(row.findings));
    // 解析不出来当作「没有明细」而不是整条报错:结论(status)仍然有效,
    // 一条脏的 findings 不该让用户连「flagged」都看不到。
    findings = parsed.success ? parsed.data : [];
  }
  return {
    assetId: row.assetId,
    status: row.status as AssetIpScan['status'],
    findings,
    creditsCharged: row.creditsCharged,
    error: row.error,
    scannedAt: row.updatedAt.getTime(),
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 已有结论(不发起扫描、不收费)。详情弹层打开时读它。 */
export async function getAssetIpScans(
  userId: string,
  assetIds: string[]
): Promise<AssetIpScan[]> {
  const unique = [...new Set(assetIds)].filter((id) => id.length > 0);
  if (unique.length === 0) return [];

  const rows = (await db()
    .select({
      assetId: assetIpScan.assetId,
      status: assetIpScan.status,
      findings: assetIpScan.findings,
      error: assetIpScan.error,
      creditsCharged: assetIpScan.creditsCharged,
      updatedAt: assetIpScan.updatedAt,
    })
    .from(assetIpScan)
    .where(
      and(
        eq(assetIpScan.userId, userId),
        inArray(assetIpScan.assetId, unique)
      )
    )) as ScanRow[];

  return rows.map(toContract);
}

/** 扫描要的最小行:图 URL(给视觉模型)+ prompt(给模型当上下文)。 */
interface ScanTarget {
  assetId: string;
  url: string;
  prompt: string | null;
}

async function resolveScanTargets(
  userId: string,
  assetIds: string[],
  ownerId?: string
): Promise<ScanTarget[]> {
  const unique = [...new Set(assetIds)].filter((id) => id.length > 0);
  if (unique.length === 0) return [];

  const base = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(
    /\/$/,
    ''
  );
  if (!base) return [];

  const rows = (await db()
    .select({
      id: mediaAsset.id,
      r2Key: mediaAsset.r2Key,
      contentType: mediaAsset.contentType,
      prompt: mediaAssetMeta.prompt,
    })
    .from(mediaAsset)
    .leftJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, mediaAsset.id))
    .where(
      and(
        visibleAssetWhere(userId, { ownerId }),
        inArray(mediaAsset.id, unique)
      )
    )) as {
    id: string;
    r2Key: string;
    contentType: string;
    prompt: string | null;
  }[];

  return (
    rows
      // 视觉模型只吃图。视频/音频资产选进批量条时静默跳过 —— 它们不该
      // 被收费,也不该报错(用户框选一片里混了一段视频不是错误操作)。
      .filter((row) => row.contentType.startsWith('image/'))
      .map((row) => ({
        assetId: row.id,
        url: `${base}/${row.r2Key.replace(/^\//, '')}`,
        prompt: row.prompt,
      }))
  );
}

async function refundCredits(
  userId: string,
  credits: number,
  assetId: string
): Promise<void> {
  if (credits <= 0) return;
  // 退款 = 一笔新的 grant(与 consume 对冲),不是把 consume 那笔改掉:
  // 账目要能逐笔回放。永不过期 —— 用户的钱因我们的故障退回来,不该带
  // 一个比原额度更短的寿命。
  await createCredit({
    id: getUuid(),
    userId,
    transactionNo: getUuid(),
    transactionType: CreditTransactionType.GRANT,
    transactionScene: 'refund',
    credits,
    remainingCredits: credits,
    description: `IP safety scan refund (${assetId})`,
    status: CreditStatus.ACTIVE,
  });
}

/**
 * 扫描一批资产。
 *
 * 逐张独立处理(扣费 → 扫 → 落行),一张失败不影响其余:批量条一次可能
 * 选了几十张,让第 7 张的供应商超时把前 6 张的结论一起丢掉是没有道理的。
 * 返回体里的 `creditsCharged` 是**实扣**总额(失败已退的不计)。
 */
export async function scanAssetsForIp(
  userId: string,
  assetIds: string[],
  /** `ownerId` = 当前归属主体(团队工作区第二期):只换可见性判据;扣费与扫描行仍按 userId。 */
  opts: { force?: boolean; ownerId?: string } = {}
): Promise<AssetIpScanBatch> {
  const targets = await resolveScanTargets(userId, assetIds, opts.ownerId);
  if (targets.length === 0) {
    return { scans: [], creditsCharged: 0, reused: 0 };
  }

  const existing = new Map(
    (await getAssetIpScans(
      userId,
      targets.map((target) => target.assetId)
    )).map((scan) => [scan.assetId, scan])
  );

  const scans: AssetIpScan[] = [];
  let creditsCharged = 0;
  let reused = 0;

  for (const target of targets) {
    const previous = existing.get(target.assetId);
    // 已有**结论**(clear/flagged)且没要求重扫 ⇒ 直接复用,不收费。
    // failed/pending 不算结论:那是上次没扫成,再点一次得真扫。
    if (
      !opts.force &&
      previous &&
      (previous.status === 'clear' || previous.status === 'flagged')
    ) {
      scans.push(previous);
      reused += 1;
      continue;
    }

    // 纪律 1:先扣钱。余额不足 ⇒ 这一张不扫,也不写行(留着下次)。
    try {
      await consumeCredits({
        userId,
        credits: IP_SCAN_CREDITS,
        scene: 'ip_safety_scan',
        description: `IP safety scan (${target.assetId})`,
      });
    } catch {
      scans.push({
        assetId: target.assetId,
        status: 'failed',
        findings: null,
        creditsCharged: 0,
        error: 'insufficient credits',
        scannedAt: Date.now(),
      });
      continue;
    }
    creditsCharged += IP_SCAN_CREDITS;

    let row: AssetIpScan;
    try {
      const findings = await scanImageForIp(target.url, target.prompt);
      row = {
        assetId: target.assetId,
        status: findings.length > 0 ? 'flagged' : 'clear',
        findings,
        creditsCharged: IP_SCAN_CREDITS,
        error: null,
        scannedAt: Date.now(),
      };
    } catch (err) {
      // 纪律 2:没给出结论就把钱退回去。
      await refundCredits(userId, IP_SCAN_CREDITS, target.assetId);
      creditsCharged -= IP_SCAN_CREDITS;
      row = {
        assetId: target.assetId,
        status: 'failed',
        findings: null,
        creditsCharged: 0,
        error: err instanceof Error ? err.message.slice(0, 200) : 'scan failed',
        scannedAt: Date.now(),
      };
    }

    await db()
      .insert(assetIpScan)
      .values({
        userId,
        assetId: row.assetId,
        status: row.status,
        creditsCharged: row.creditsCharged,
        findings: row.findings === null ? null : JSON.stringify(row.findings),
        error: row.error,
      })
      .onConflictDoUpdate({
        target: [assetIpScan.userId, assetIpScan.assetId],
        set: {
          status: row.status,
          creditsCharged: row.creditsCharged,
          findings: row.findings === null ? null : JSON.stringify(row.findings),
          error: row.error,
          updatedAt: new Date(),
        },
      });

    scans.push(row);
  }

  return { scans, creditsCharged, reused };
}
