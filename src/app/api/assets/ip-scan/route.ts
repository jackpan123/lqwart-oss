/**
 * GET / POST /api/assets/ip-scan —— IP 安全扫描(详情弹层 🛡 与批量条 🛡)。
 *
 * GET  ?ids=a,b,c   读已有结论,**不发起扫描、不收费**。详情弹层打开时用它
 *                   把上次的结论显示出来(用户不必为看一眼旧结果再付一次)。
 * POST { assetIds } 真扫。收费动作,所以是 POST 而不是 GET —— 它有副作用。
 *
 * 收费与退款的三条纪律全在模型层(models/asset-ip-scan.ts §一),本文件只做
 * HTTP 翻译。批量条一次可以选很多张,上限 50 由契约 schema 拦。
 */
import {
  AssetIpScanBatch,
  AssetIpScanInput,
  type AssetIpScan,
} from '@/shared/contracts/asset-actions';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { falLlmConfigured } from '@/shared/lib/fal-llm';
import {
  getAssetIpScans,
  scanAssetsForIp,
} from '@/shared/models/asset-ip-scan';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const ids = (new URL(request.url).searchParams.get('ids') ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 50);

    const scans = await getAssetIpScans(user.id, ids);
    return itemJson(
      AssetIpScanBatch.parse({
        scans,
        creditsCharged: 0,
        reused: scans.length,
      })
    );
  } catch (err) {
    console.error('[api/assets/ip-scan] read failed', err);
    return errorJson('internal', 'ip scan lookup failed');
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    // 当前归属主体(团队工作区第二期):只换资产可见性判据,扣费与扫描行仍按人。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };

    /*
     * 供应商密钥没配时**在花钱之前**就拒,并把原因放进 details.reason ——
     * 前端据此把 🛡 置灰(同 prompt/enhance 的 `unconfigured` 约定),而不是
     * 让用户点一次、扣一次、退一次。
     */
    if (!falLlmConfigured()) {
      return errorJson('internal', 'ip safety scan has been retired', {
        details: { reason: 'retired' },
      });
    }

    const parsed = AssetIpScanInput.safeParse(await request.json());
    if (!parsed.success) {
      return errorJson('validation', 'invalid asset ids');
    }

    const result = await scanAssetsForIp(user.id, parsed.data.assetIds, {
      ...(parsed.data.force ? { force: true } : {}),
      ownerId: owner.ownerId,
    });
    if (result.scans.length === 0) {
      // 一张都没解析出来 = 全部不可见/非图片。与 /api/assets/batch 的
      // 「零命中翻 404」同纪律。
      return errorJson('not_found', 'asset not found');
    }

    const anyInsufficient = result.scans.some(
      (scan: AssetIpScan) =>
        scan.status === 'failed' && scan.error === 'insufficient credits'
    );
    if (anyInsufficient && result.creditsCharged === 0) {
      return errorJson('insufficient_credits', 'not enough credits to scan');
    }

    return itemJson(AssetIpScanBatch.parse(result));
  } catch (err) {
    console.error('[api/assets/ip-scan] scan failed', err);
    return errorJson('internal', 'ip scan failed');
  }
}
