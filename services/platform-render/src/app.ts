/**
 * platform-render 路由面(P6)。
 *
 * 鉴权与 executor 同款:进程内不校验 —— Cloud Run
 * --no-allow-unauthenticated + Cloud Tasks OIDC(task-invoker 服务账号 的
 * run.invoker)在平台层收口。HTTP 纪律同款:2xx 仅「已安全收尾/幂等
 * 吸收」;4xx 仅确定性坏载荷;依赖未配置 = 503。
 * /healthz 被 *.run.app 前端保留拦截,探活一律 /livez(executor 同坑)。
 */
import type { KernelDb } from '@/platform/kernel/accept';
import { Hono } from 'hono';

import { log } from '../../shared/logger';
import type { MediaStore } from '../../shared/r2';
import { prepareLipSyncInput } from './lipsync';
import { prepareLipSyncAudio } from './lipsync-audio';
import { REVIEW_MODELS, runProductionReview } from './production-review';
import { renderExport, type RenderDeps } from './render';

const SERVICE = 'platform-render';

export interface RenderAppDeps {
  db: KernelDb | null;
  media: MediaStore | null;
  /**
   * media 是否真能写(R2 四 env 齐备)。lazyMediaStore 懒构造 → media
   * 永不为 null,`if(!media)` 是死门;R2 缺配会跑完整段 ffmpeg 才在 put
   * 炸、把单永久标 failed(审查实锤)。预检门放在渲染前 503,让 Cloud
   * Tasks 重投等 env 补齐。fs 模式恒 true。
   */
  mediaReady: boolean;
  run: RenderDeps['run'];
  tmpDir: string;
  readFile: RenderDeps['readFile'];
  removeFile: RenderDeps['removeFile'];
}

/** 载荷只收引用(手册 §7:媒体与完整参数绝不进队)。 */
function exportIdOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const id = (body as { exportId?: unknown }).exportId;
  return typeof id === 'string' && /^dex_[0-9a-f-]{8,64}$/.test(id) ? id : null;
}

export function createRenderApp(deps: RenderAppDeps): Hono {
  const app = new Hono();

  app.get('/livez', (c) => c.json({ ok: true }));

  app.post('/tasks/production-review', async (c) => {
    if (
      !deps.db ||
      !deps.media ||
      !deps.mediaReady ||
      !process.env.OPENROUTER_API_KEY
    )
      return c.json({ error: 'review_not_configured' }, 503);
    const body = await c.req.json().catch(() => null);
    if (
      typeof body?.stepId !== 'string' ||
      !/^ps_[0-9a-f-]{8,64}$/.test(body.stepId) ||
      !Object.hasOwn(REVIEW_MODELS, body?.phase ?? '')
    )
      return c.json({ error: 'bad_review_reference' }, 400);
    const result = await runProductionReview(
      { ...deps, db: deps.db, media: deps.media },
      body.stepId,
      body.phase,
      process.env.OPENROUTER_API_KEY
    );
    return c.json(result, result.outcome === 'retry' ? 503 : 200);
  });

  app.post('/tasks/prepare-lipsync', async (c) => {
    if (!deps.db || !deps.media || !deps.mediaReady)
      return c.json({ error: 'preparation_not_configured' }, 503);
    const body = await c.req.json().catch(() => null);
    const versionId = body?.versionId;
    if (
      typeof versionId !== 'string' ||
      !/^(dsv_|pv_)[0-9a-f-]{8,64}$/.test(versionId)
    )
      return c.json({ error: 'bad_task_payload' }, 400);
    if (
      body.audioRequestKey !== undefined &&
      (typeof body.audioRequestKey !== 'string' ||
        !/^[a-f0-9]{32}$/.test(body.audioRequestKey))
    )
      return c.json({ error: 'bad_audio_request' }, 400);
    try {
      if (body.audioRequestKey)
        return c.json(
          await prepareLipSyncAudio(
            { ...deps, db: deps.db, media: deps.media },
            versionId,
            body.audioRequestKey,
            process.env.NEXT_PUBLIC_MEDIA_BASE_URL || ''
          )
        );
      return c.json(
        await prepareLipSyncInput(
          { ...deps, db: deps.db, media: deps.media },
          versionId,
          process.env.NEXT_PUBLIC_MEDIA_BASE_URL || ''
        )
      );
    } catch {
      return c.json({ error: 'preparation_crashed' }, 503);
    }
  });

  app.post('/tasks/render-export', async (c) => {
    if (!deps.db) return c.json({ error: 'db_not_configured' }, 503);
    // R2 未配 → 503 重投(而非跑完 ffmpeg 才在 put 炸并永久标 failed)。
    if (!deps.media || !deps.mediaReady) {
      return c.json({ error: 'media_not_configured' }, 503);
    }

    const exportId = exportIdOf(await c.req.json().catch(() => null));
    if (!exportId) return c.json({ error: 'bad_task_payload' }, 400);

    try {
      const outcome = await renderExport(
        {
          db: deps.db,
          media: deps.media,
          run: deps.run,
          tmpDir: deps.tmpDir,
          readFile: deps.readFile,
          removeFile: deps.removeFile,
        },
        exportId
      );
      /*
       * failed 也回 200:失败已落库收尾(用户可见),Cloud Tasks 重投不会
       * 让一条注定失败的单变好,只会烧重复渲染;absorbed 同理。
       */
      return c.json({ outcome: outcome.outcome });
    } catch (err) {
      log.error('render task crashed', {
        service: SERVICE,
        exportId,
        error: String(err).slice(0, 300),
      });
      return c.json({ error: 'render_crashed' }, 503);
    }
  });

  return app;
}
