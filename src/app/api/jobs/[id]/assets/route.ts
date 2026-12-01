/**
 * GET /api/jobs/[id]/assets —— 产物读面(轨A BFF)。
 *
 * 返回 itemEnvelope(JobAssetsResult):该 job 的媒体产物 + 短时预签名 GET
 * URL。前端据此渲染 <video>/<img> 与下载 —— 在此之前 UI 只拿得到 r2Key
 * 字符串,页面上写着「资产预览由后续资产 URL 服务接入」,用户看到的就是
 * 一行文件路径。本路由就是那个「后续服务」。
 *
 * 越权语义:与 /api/jobs/[id] 同款 —— job 不存在与 owner 不符**同为 404
 * not_found 同形信封**,不向非属主泄露 job 存在性。属主校验只在这里做一次
 * (上游 assets.signed 是内网 RPC,不重复判定,见其文件头注)。
 *
 * 缓存:itemJson 已恒发 no-store —— 这对本路由是硬要求(签名 URL 带时效,
 * 任何中间层缓存都会向后续请求发出已过期的链接),不是可选优化。
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getJobAssets, getJobBundle } from '@/shared/lib/platform-client';
import { canUserAccessOwner, getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    const { id } = await params;
    // 先取 bundle 判属主 —— 签名动作发生在属主确认之后,顺序不可颠倒
    // (先签再判会让越权请求也触发一次真实签名)。
    const bundle = await getJobBundle(id);
    if (!bundle || !(await canUserAccessOwner(user.id, bundle.job))) {
      return errorJson('not_found', 'job not found');
    }

    const result = await getJobAssets(id);
    return itemJson(result);
  } catch (err) {
    console.error('[api/jobs/:id/assets] read failed', err);
    return errorJson('internal', 'asset read failed');
  }
}
