/**
 * GET /api/jobs/active?media=video —— 当前用户进行中的 job 摘要(2026-08-19)。
 *
 * 唯一消费方是工作台占位卡的断线补账(挂载时还原 trackedJobs,见
 * models/active-jobs.ts 头注)。静态段 'active' 先于动态段 [id] 匹配,
 * 与单 job 查询面并存无冲突。
 *
 * 不走 platform-api:与 /api/assets 同一条理由 —— 这是纯读面,没有签名
 * 或跨服务事务的诉求,多一跳只是多一个授权点。
 *
 * 缓存:itemJson 恒 no-store —— 占位卡要的就是「现在还在不在跑」。
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { listActiveJobs } from '@/shared/models/active-jobs';
import { getSignUser } from '@/shared/models/user';

const MEDIA_TYPES = ['image', 'video', 'audio'] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    const media = new URL(request.url).searchParams.get('media');
    if (!MEDIA_TYPES.includes(media as MediaType)) {
      return errorJson('validation', 'media must be image, video, or audio');
    }

    const jobs = await listActiveJobs({
      userId: user.id,
      mediaType: media as MediaType,
    });
    return itemJson({ jobs });
  } catch (err) {
    console.error('[api/jobs/active] read failed', err);
    return errorJson('internal', 'active jobs read failed');
  }
}
