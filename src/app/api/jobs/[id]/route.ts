/**
 * GET /api/jobs/[id] —— 轨A BFF 查询面(SSE 断连时的轮询回退;
 * 进度推送端点 /api/jobs/[id]/events 归 SSE 轨,本文件不建)。
 *
 * 返回 itemEnvelope(JobSnapshot):JobBundle → JobSnapshot 投影唯一走
 * 契约的 toJobSnapshot(单一投影点,防两面漂移)。
 *
 * 越权语义:job 不存在与 owner 不符**同为 404 not_found 同形信封**——
 * 不向非属主泄露 job 存在性(手册卷7-08 读面纪律)。
 */
import { toJobSnapshot } from '@/shared/contracts/job-progress';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getJobBundle } from '@/shared/lib/platform-client';
import { canUserAccessOwner, getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  /*
   * LQW-231:jobId 在 try 外先取,catch 的日志行带上它 —— 线上对日志时能按
   * 单号(与 cf-ray)对上是哪一单、卡在哪一段(auth / upstream)。
   * 注:QA 见到的「Cloudflare 503 页」是 1102 exceededMemory(Workers 分析
   * 逐分钟对上),Worker 进程被整体回收,这里的 catch 接不到;本路由自己能
   * 兜住的错(上游非 2xx / 超时 / 解析失败)一律回 500 JSON 信封。
   */
  let jobId: string | undefined;
  let stage: 'auth' | 'upstream' | 'owner' = 'auth';
  try {
    const { id } = await params;
    jobId = id;
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    stage = 'upstream';
    const bundle = await getJobBundle(id);
    stage = 'owner';
    if (!bundle || !(await canUserAccessOwner(user.id, bundle.job))) {
      return errorJson('not_found', 'job not found');
    }

    return itemJson(toJobSnapshot(bundle, Date.now()));
  } catch (err) {
    console.error('[api/jobs/:id] read failed', { jobId, stage }, err);
    return errorJson('internal', 'job read failed');
  }
}
