/**
 * GET /api/jobs/[id]/events —— W2 轨B2:SSE 进度推送端点(读侧薄壳)。
 *
 * 职责链:session 门 → owner 校验(getJobBundle,PG 权威)→ 交给
 * ./stream.ts 的流逻辑。鉴权失败返回 JSON ErrorEnvelope(非 SSE):
 * 401 未登录;job 不存在与 owner 不符同为 404 not_found 同形信封——
 * 不向非属主泄露存在性(与 GET /api/jobs/[id] 同纪律)。
 *
 * 响应头:text/event-stream + no-store + x-accel-buffering: no(禁代理
 * 缓冲);connection: keep-alive 属 hop-by-hop 头,由 Next/运行时自动
 * 处理,不手写(HTTP/2 面手写反而违规)。
 */
import { errorJson } from '@/shared/lib/bff-envelope';
import { cacheFromEnv } from '@/shared/lib/cache/port';
import { getJobBundle } from '@/shared/lib/platform-client';
import { canUserAccessOwner, getSignUser } from '@/shared/models/user';

import { createJobEventsStream } from './stream';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    const { id } = await params;
    const bundle = await getJobBundle(id);
    if (!bundle || !(await canUserAccessOwner(user.id, bundle.job))) {
      return errorJson('not_found', 'job not found');
    }

    const stream = createJobEventsStream(
      {
        jobId: id,
        bundle,
        lastEventId: request.headers.get('last-event-id'),
        signal: request.signal,
      },
      { cache: cacheFromEnv(process.env), getBundle: getJobBundle }
    );

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      },
    });
  } catch (err) {
    console.error('[api/jobs/:id/events] stream setup failed', err);
    return errorJson('internal', 'job events failed');
  }
}
