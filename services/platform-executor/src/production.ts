import type { KernelDb } from '@/platform/kernel/accept';
import {
  pumpProductionRun,
  reconcileProductions,
  type ProductionPorts,
} from '@/platform/production/runtime';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { Hono } from 'hono';

import * as schema from '@/config/db/schema';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { dispatchEpisodePreparation } from '@/shared/lib/platform-client';
import {
  advanceEpisodePreparation,
  resumeEpisodePreparationsWithCredits,
} from '@/shared/models/director-episode-preparation';
import {
  compileProductionMedia,
  executeProductionFree,
} from '@/shared/models/director-production-media';
import {
  compileProductionFrame,
  compileProductionVideo,
} from '@/shared/models/director-production-run';

import { enqueueAttempt } from '../../shared/dispatch';
import type { TaskBus } from '../../shared/taskbus';
import { publishProductionSignal } from './user-signals';

export interface ProductionServiceDeps {
  db: KernelDb | null;
  taskBus?: TaskBus | null;
  executorBaseUrl?: string;
}
export function productionPorts(deps: ProductionServiceDeps): ProductionPorts {
  return {
    compileVideo: compileProductionVideo,
    compileFrame: compileProductionFrame,
    compileMedia: compileProductionMedia,
    executeFree: executeProductionFree,
    assetUrl,
    enqueue: async (result) => {
      if (deps.db && deps.taskBus && deps.executorBaseUrl)
        await enqueueAttempt(
          {
            db: deps.db,
            taskBus: deps.taskBus,
            executorBaseUrl: deps.executorBaseUrl,
          },
          {
            jobId: result.job.id,
            attemptId: result.attempt.id,
            generation: result.attempt.dispatchGeneration,
          }
        );
    },
    wake: async (runId, generation, at) => {
      if (!deps.taskBus || !deps.executorBaseUrl)
        throw new Error('Production dispatch is not configured.');
      return deps.taskBus.createTask({
        taskId: `production-${runId}-${generation}`,
        url: `${deps.executorBaseUrl.replace(/\/+$/, '')}/tasks/production-run`,
        payload: { runId, generation },
        scheduleAtMs: at,
        dispatchDeadlineSeconds: 180,
      });
    },
  };
}
export function createProductionRouter(deps: ProductionServiceDeps) {
  const app = new Hono();
  app.post('/tasks/episode-preparation', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.id !== 'string' || !/^dep_[a-f0-9-]+$/.test(body.id))
      return c.json({ error: 'invalid preparation reference' }, 400);
    if (!deps.db) return c.json({ error: 'database unavailable' }, 503);
    const outcome = await advanceEpisodePreparation(body.id);
    return c.json({ outcome }, outcome === 'retry' ? 503 : 200);
  });
  app.post('/tasks/production-run', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (
      typeof body?.runId !== 'string' ||
      !Number.isInteger(body?.generation) ||
      body.generation < 0
    )
      return c.json({ error: 'invalid production reference' }, 400);
    if (!deps.db) return c.json({ error: 'database unavailable' }, 503);
    const result = await pumpProductionRun(
      deps.db,
      body.runId,
      body.generation,
      productionPorts(deps)
    );
    /* 这一棒已提交:告诉前端制作面板重拉(contracts/user-signal.ts)。不 await
       —— 信号是快路,不进 Cloud Tasks 的响应时延。 */
    void publishProductionSignal(deps.db, body.runId);
    return c.json(result);
  });
  return app;
}
export async function reconcileProductionService(deps: ProductionServiceDeps) {
  if (!deps.db) return { scanned: 0 };
  await resumeEpisodePreparationsWithCredits(deps.db);
  const pending = await deps.db
    .select({ id: schema.directorEpisodePreparation.id })
    .from(schema.directorEpisodePreparation)
    .where(
      and(
        eq(schema.directorEpisodePreparation.state, 'preparing'),
        or(
          isNull(schema.directorEpisodePreparation.leaseUntil),
          lt(schema.directorEpisodePreparation.leaseUntil, new Date())
        )
      )
    )
    .limit(20);
  for (const row of pending) await dispatchEpisodePreparation(row.id);
  return reconcileProductions(deps.db, productionPorts(deps));
}
