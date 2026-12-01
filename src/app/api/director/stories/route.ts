/**
 * POST /api/director/stories —— 入口聊天框的提交面。
 *
 * `/suite/director/{storyId}?projectId={pid}`。brief 存库,P2 编辑器壳
 * 渲染为首条消息、P4 agent 环作为首轮 user_message 消费。
 *
 * 带 `series` 载荷(micro-drama 整部剧,S3):改走建剧路径 —— 容器名 =
 * 剧名,首集由 createDirectorEpisode 建成 EP1(集号/锁/锚点/播种都在
 * 模型层),剧本全文与解析产物 upsert 进 director_series_doc(0108)。
 */
import { z } from 'zod';

import {
  DIRECTOR_BRIEF_MAX,
  DirectorProject,
  DirectorStory,
} from '@/shared/contracts/director';
import { DirectorStoryCreateWithSeries } from '@/shared/contracts/director-script';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  createDirectorSeries,
  createDirectorStory,
  DirectorCharacterReferenceError,
} from '@/shared/models/director';
import { ensureDirectorAgentSession } from '@/shared/models/director-agent';
import { ensureDirectorBoardSeed } from '@/shared/models/director-board';
import { deriveDirectorTitle } from '@/shared/models/director-title';
import { getSignUser } from '@/shared/models/user';

const CreateEnvelope = z.object({
  project: DirectorProject,
  story: DirectorStory,
});

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = DirectorStoryCreateWithSeries.safeParse(
      await request.json()
    );
    if (!parsed.success) {
      /*
       * 长度与「空」分开说。落地页的示例 chip 会灌进几千字的制片稿,
       * 超限时前端只拿到一句 `validation` —— 说成「brief 必填」会把
       * 「太长了」伪装成「你没写」,用户改不动(2026-09-05 1:1 批)。
       *
       * 2026-09-06:空 brief 现在是**合法的**,但只在带 `empty: true` 时
       * (`Create New` → `/suite/director/new` 直建空项目)。所以这句话
       * 得把两种拒因分开,不能再一句「1-10000 字」糊过去。
       */
      const tooLong = parsed.error.issues.some(
        (issue) => issue.code === 'too_big'
      );
      const invalidPlan = parsed.error.issues.some(
        (issue) => issue.path[0] === 'series'
      );
      return errorJson(
        'validation',
        invalidPlan
          ? 'invalid series plan — check episode count, duration and script preview'
          : tooLong
            ? `brief must be at most ${DIRECTOR_BRIEF_MAX} characters`
            : 'brief is required (pass empty:true to create a blank project)'
      );
    }

    /*
     * 整部剧路径(S3):带 series 载荷 = 建一部剧,不是单体 story。
     * 容器名 = 剧名(用户起的,不再打小模型起名);EP1 交给
     * createDirectorEpisode(集号分配/画幅锁继承/锚点复制/board+会话
     * 播种全在模型层),集级 brief = 入口那份结构化 brief(含整部总大纲)
     * + 第 1 集看点(解析产物的第一集)。
     */
    const series = parsed.data.series;
    if (series) {
      const seriesCreated = await createDirectorSeries(user.id, {
        brief: parsed.data.brief,
        autoMode: parsed.data.autoMode,
        entityIds: parsed.data.entityIds,
        series,
      });
      if (!seriesCreated) {
        return errorJson('validation', 'project not found or limit reached');
      }

      return itemJson(CreateEnvelope.parse(seriesCreated));
    }

    /*
     * 就是片名)。小模型 4 秒超时,失败退回 brief 头 60 字;空 brief
     * (Create New)直接 Untitled,不打模型。带 projectId 的续建不改容器名。
     */
    const title =
      parsed.data.projectId || !parsed.data.brief.trim()
        ? undefined
        : await deriveDirectorTitle(parsed.data.brief);
    const created = await createDirectorStory(user.id, {
      ...parsed.data,
      ...(title ? { title } : {}),
    });
    if (!created) {
      return errorJson('validation', 'project not found or limit reached');
    }

    // 播种 SCENE 1 + 空镜头在创建时一次做掉 —— board GET 的兜底播种
    // 在并发首访下有双种子窗口(P2 审查发现),创建时序列化就没有。
    // 播种失败不翻整单(P2 生产实证:story 已建成却回 500,用户进不了
    // 编辑器还留下孤儿项目)—— board GET 有兜底播种,这里失败只记日志。
    try {
      await ensureDirectorBoardSeed(user.id, created.story.id);
    } catch (seedErr) {
      console.warn('[api/director/stories] seed failed (non-fatal)', seedErr);
    }

    /*
     * 落地页选的 `Review each step` / `Run to the end` 在这里种进 agent 会话。
     * 不种的话它只活在 localStorage 里 —— 会话恒以默认的 Review each step 起手,
     * 用户点了「Produce the whole video without stopping」进去照样一步一问
     * (保真审查实锤)。同样非致命:种失败就退回默认模式,进得去编辑器
     * 比模式对更重要;会话的懒建口(agent GET)会兜住。
     */
    if (parsed.data.autoMode !== undefined) {
      try {
        await ensureDirectorAgentSession(
          user.id,
          created.story.id,
          parsed.data.autoMode
        );
      } catch (modeErr) {
        console.warn(
          '[api/director/stories] agent session seed failed (non-fatal)',
          modeErr
        );
      }
    }

    return itemJson(CreateEnvelope.parse(created));
  } catch (err) {
    if (err instanceof DirectorCharacterReferenceError) {
      return errorJson('validation', err.message);
    }
    console.error('[api/director/stories] create failed', err);
    return errorJson('internal', 'story create failed');
  }
}
