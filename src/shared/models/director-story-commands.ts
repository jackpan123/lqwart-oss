/**
 * StoryCommands —— Director agent 的故事板命令面(P4b)。
 *
 * `__CREATED_SCENE__` / `__CREATED_SHOT__` 占位符引用本批前序命令刚建出的
 * 实体。op 词表映射到 P2/P3 已有的模型层函数 —— 这里**不**直接写 SQL,
 * agent 写板与手工编辑走同一条路,属主/软删/排序纪律自动继承。
 *
 * agent 拍片走 job 管线 + reconcile 落版,与 P3 手动路径同源。
 */
import 'server-only';

import { z } from 'zod';

import type { DirectorBoard } from '@/shared/contracts/director';

import {
  createDirectorScene,
  createDirectorShot,
  duplicateDirectorShot,
  getDirectorBoard,
  patchDirectorScene,
  patchDirectorShot,
  softDeleteDirectorScene,
  softDeleteDirectorShot,
} from './director-board';

const SCENE_PLACEHOLDER = '__CREATED_SCENE__';
const SHOT_PLACEHOLDER = '__CREATED_SHOT__';

/** 单条命令(discriminated union;未知 op 在 safeParse 层拒掉)。 */
export const DirectorStoryCommand = z.discriminatedUnion('op', [
  z.object({ op: z.literal('get_story_state') }),
  z.object({ op: z.literal('get_shot_versions'), shotId: z.string() }),
  z.object({
    op: z.literal('create_scene'),
    description: z.string().max(100000).optional(),
    afterSceneId: z.string().optional(),
    withShot: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('create_shot'),
    sceneId: z.string(),
    beforeShotId: z.string().optional(),
    afterShotId: z.string().optional(),
  }),
  z.object({
    op: z.literal('update_scene'),
    sceneId: z.string(),
    description: z.string().max(100000),
  }),
  z.object({
    op: z.literal('move_shot'),
    shotId: z.string(),
    sceneId: z.string().optional(),
    beforeShotId: z.string().nullable().optional(),
    afterShotId: z.string().nullable().optional(),
  }),
  z.object({
    op: z.literal('switch_active_version'),
    shotId: z.string(),
    versionId: z.string(),
  }),
  z.object({
    op: z.literal('duplicate_shot'),
    shotId: z.string(),
    versionId: z.string().optional(),
  }),
  z.object({ op: z.literal('delete_shot'), shotId: z.string() }),
  z.object({ op: z.literal('delete_scene'), sceneId: z.string() }),
]);
export type DirectorStoryCommand = z.infer<typeof DirectorStoryCommand>;

export interface DirectorCommandResult {
  op: string;
  ok: boolean;
  sceneId?: string;
  shotId?: string;
  error?: string;
  versions?: {
    id: string;
    type: string;
    url: string;
    active: boolean;
    metadata: unknown;
  }[];
}

/** 给 LLM 的紧凑板面(全量 board 太啰嗦,token 是钱)。 */
export function compactStoryState(board: DirectorBoard) {
  return {
    story: { id: board.story.id, title: board.story.title },
    scenes: board.scenes.map((scene, si) => ({
      id: scene.id,
      index: si + 1,
      description: scene.description,
      shots: scene.shots.map((shot, hi) => {
        const active = shot.versions.find((v) => v.id === shot.activeVersionId);
        return {
          id: shot.id,
          label: `${si + 1}.${hi + 1}`,
          versions: shot.versions.length,
          active: active
            ? { id: active.id, type: active.type, source: active.source }
            : null,
        };
      }),
    })),
  };
}

/**
 * 顺序执行一批命令。单条失败不掀桌(记 error 继续)—— agent 需要看到
 * 每条的结果来自我纠正;占位符按「本批最近一次创建」解析,解析不到时
 * 该条判失败。返回 [逐条结果, 执行后板面](板面恒重取,agent 每批都拿
 * 到最新事实)。
 */
export async function runDirectorStoryCommands(
  userId: string,
  storyId: string,
  commands: readonly DirectorStoryCommand[]
): Promise<{ results: DirectorCommandResult[]; state: unknown } | null> {
  let lastSceneId: string | null = null;
  let lastShotId: string | null = null;
  const results: DirectorCommandResult[] = [];

  const resolveScene = (id: string): string | null =>
    id === SCENE_PLACEHOLDER ? lastSceneId : id;
  const resolveShot = (id: string): string | null =>
    id === SHOT_PLACEHOLDER ? lastShotId : id;
  /** 锚点字段(before/after)同样吃占位符;undefined/null 原样透传。 */
  const resolveShotAnchor = (
    id: string | null | undefined
  ): string | null | undefined =>
    typeof id === 'string' ? (resolveShot(id) ?? undefined) : id;

  for (const command of commands) {
    try {
      switch (command.op) {
        case 'get_shot_versions': {
          const source = resolveShot(command.shotId);
          const board = await getDirectorBoard(userId, storyId);
          const shot = board?.scenes
            .flatMap((scene) => scene.shots)
            .find((item) => item.id === source);
          results.push(
            shot
              ? {
                  op: command.op,
                  ok: true,
                  shotId: shot.id,
                  versions: shot.versions.map((v) => ({
                    id: v.id,
                    type: v.type,
                    url: v.resourceUrl,
                    active: v.id === shot.activeVersionId,
                    metadata: v.resourceMetadata,
                  })),
                }
              : {
                  op: command.op,
                  ok: false,
                  error: 'shot not found in this story',
                }
          );
          break;
        }
        case 'get_story_state': {
          results.push({ op: command.op, ok: true });
          break;
        }
        case 'create_scene': {
          const created = await createDirectorScene(userId, storyId, {
            description: command.description,
            afterSceneId: command.afterSceneId
              ? (resolveScene(command.afterSceneId) ?? undefined)
              : undefined,
            withShot: command.withShot,
          });
          if (!created) {
            results.push({ op: command.op, ok: false, error: 'not created' });
            break;
          }
          lastSceneId = created.sceneId;
          if (created.shotId) lastShotId = created.shotId;
          results.push({
            op: command.op,
            ok: true,
            sceneId: created.sceneId,
            ...(created.shotId ? { shotId: created.shotId } : {}),
          });
          break;
        }
        case 'create_shot': {
          const sceneId = resolveScene(command.sceneId);
          if (!sceneId) {
            results.push({ op: command.op, ok: false, error: 'unknown scene' });
            break;
          }
          const shotId = await createDirectorShot(userId, sceneId, {
            beforeShotId: resolveShotAnchor(command.beforeShotId) ?? undefined,
            afterShotId: resolveShotAnchor(command.afterShotId) ?? undefined,
          });
          if (!shotId) {
            results.push({ op: command.op, ok: false, error: 'not created' });
            break;
          }
          lastShotId = shotId;
          results.push({ op: command.op, ok: true, shotId, sceneId });
          break;
        }
        case 'update_scene': {
          const sceneId = resolveScene(command.sceneId);
          const ok = sceneId
            ? await patchDirectorScene(userId, sceneId, {
                description: command.description,
              })
            : false;
          results.push(
            ok && sceneId
              ? { op: command.op, ok: true, sceneId }
              : { op: command.op, ok: false, error: 'scene not found' }
          );
          break;
        }
        case 'move_shot': {
          const shotId = resolveShot(command.shotId);
          const ok = shotId
            ? await patchDirectorShot(userId, shotId, {
                sceneId: command.sceneId
                  ? (resolveScene(command.sceneId) ?? undefined)
                  : undefined,
                beforeShotId: resolveShotAnchor(command.beforeShotId),
                afterShotId: resolveShotAnchor(command.afterShotId),
              })
            : false;
          results.push(
            ok && shotId
              ? { op: command.op, ok: true, shotId }
              : { op: command.op, ok: false, error: 'shot not found' }
          );
          break;
        }
        case 'switch_active_version': {
          const shotId = resolveShot(command.shotId);
          const ok = shotId
            ? await patchDirectorShot(userId, shotId, {
                activeVersionId: command.versionId,
              })
            : false;
          results.push(
            ok && shotId
              ? { op: command.op, ok: true, shotId }
              : { op: command.op, ok: false, error: 'shot/version not found' }
          );
          break;
        }
        case 'duplicate_shot': {
          const source = resolveShot(command.shotId);
          const board = await getDirectorBoard(userId, storyId);
          const belongsToStory = board?.scenes.some((scene) =>
            scene.shots.some((shot) => shot.id === source)
          );
          const shotId =
            source && belongsToStory
              ? await duplicateDirectorShot(userId, source, command.versionId)
              : null;
          if (shotId) lastShotId = shotId;
          results.push(
            shotId
              ? { op: command.op, ok: true, shotId }
              : {
                  op: command.op,
                  ok: false,
                  error: 'shot/version not found in this story',
                }
          );
          break;
        }
        case 'delete_shot': {
          const shotId = resolveShot(command.shotId);
          const ok = shotId
            ? await softDeleteDirectorShot(userId, shotId)
            : false;
          results.push(
            ok
              ? { op: command.op, ok: true }
              : { op: command.op, ok: false, error: 'shot not found' }
          );
          break;
        }
        case 'delete_scene': {
          const sceneId = resolveScene(command.sceneId);
          const ok = sceneId
            ? await softDeleteDirectorScene(userId, sceneId)
            : false;
          results.push(
            ok
              ? { op: command.op, ok: true }
              : { op: command.op, ok: false, error: 'scene not found' }
          );
          break;
        }
      }
    } catch (err) {
      results.push({
        op: command.op,
        ok: false,
        error: err instanceof Error ? err.message : 'command failed',
      });
    }
  }

  const board = await getDirectorBoard(userId, storyId);
  if (!board) return null;
  return { results, state: compactStoryState(board) };
}
