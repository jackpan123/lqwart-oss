/**
 * 项目域工具(M2 从 director-agent-turn.ts 原样抽取):
 * get_project_state / find_models / set_project_settings / story_commands /
 * set_episode_meta / read_series_script。
 */
import { z } from 'zod';

import {
  DirectorAspectRatio,
  DirectorRenderTier,
} from '@/shared/contracts/director';
import { searchDirectorModels } from '@/shared/lib/director-model-search';
import { sourceScriptScenes } from '@/shared/lib/director-source-scenes';

import {
  getDirectorSeriesDoc,
  patchDirectorEpisodeMeta,
  patchDirectorStoryRenderLock,
  renameDirectorStory,
} from '../director';
import {
  readDirectorProjectState,
  type DirectorProjectState,
} from '../director-media-tools';
import { readDirectorSeriesScript } from '../director-series-script';
import {
  DirectorStoryCommand,
  runDirectorStoryCommands,
} from '../director-story-commands';
import {
  fail,
  progressSchema,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

/** 项目快照(工具返回值与 system 上下文共用一份压缩口径,省 token)。 */
function compactBoard(state: DirectorProjectState) {
  return {
    story: {
      id: state.story.id,
      title: state.story.title,
      aspectRatio: state.story.aspectRatio,
      renderTier: state.story.renderTier,
    },
    /* 剧集的一集才带:剧名 / bible / 各集 recap+cliffhanger(0107,S1)。 */
    ...(state.series ? { series: state.series } : {}),
    creditsAvailable: state.credits.available,
    scenes: state.scenes.map((scene) => ({
      id: scene.id,
      index: scene.index,
      description: scene.description,
      ...(scene.productionPlan ? { productionPlan: scene.productionPlan } : {}),
      playbackReview: scene.playbackReview,
      shots: scene.shots.map((shot) => ({
        id: shot.id,
        label: shot.label,
        title: shot.title,
        versions: shot.versionCount,
        media: shot.activeVersion
          ? {
              versionId: shot.activeVersion.id,
              type: shot.activeVersion.type,
              url: shot.activeVersion.url,
              durationMs: shot.activeVersion.durationMs,
              width: shot.activeVersion.width,
              height: shot.activeVersion.height,
            }
          : null,
        /* 终态失败的尝试(引擎 + 错误码),钱已退。导演据此把「旧引擎的失败」
           与「当前 settings 指定的引擎」分开,不被历史失败挡停。省 token:
           没有失败就不带这个键。 */
        ...(shot.failedAttempts.length > 0
          ? { failedAttempts: shot.failedAttempts }
          : {}),
      })),
    })),
    timeline: {
      totalMs: state.timeline.totalMs,
      clips: state.timeline.clips.map((clip) => ({
        id: clip.id,
        track: clip.track,
        kind: clip.kind,
        startMs: clip.startMs,
        endMs: clip.endMs,
        sourceInMs: clip.sourceInMs,
        sourceOutMs: clip.sourceOutMs,
        speed: clip.speed,
        shotId: clip.shotId,
        text: clip.text,
        url: clip.resourceUrl,
        volume: clip.volume,
      })),
    },
  };
}

export function createGetProjectStateTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({ progress: progressSchema });
  return {
    name: 'get_project_state',
    description:
      'Read the current project: story settings, credit balance, every scene and shot with its active media and real duration, and every timeline clip with real startMs/endMs. Call this first, then when you need a fresh full snapshot or before final delivery; do not re-read unchanged state after every edit. Use find_models for the full executable catalogue.',
    parameters,
    execute: async () => {
      const state = await readDirectorProjectState(ctx.userId, ctx.storyId);
      if (!state) return fail('not_found', 'story not found');
      return { ok: true as const, ...compactBoard(state) };
    },
  };
}

export function createFindModelsTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    capability: z.enum([
      'videoTextToVideo',
      'videoImageToVideo',
      'image',
      'voiceover',
      'lipSync',
      'music',
    ]),
    query: z.string().max(120).default(''),
    offset: z.number().int().min(0).max(1000).default(0),
    progress: progressSchema,
  });
  return {
    name: 'find_models',
    description:
      'Search the FULL executable model catalogue, including models omitted from the system shortlist. Match a user-requested name or exact slug before selecting an alternative. Returns up to 8 entries with catalogue credits/unit and video duration/resolution limits; use nextOffset for more. Catalogue credits are base rates, not a final job quote. No media is generated.',
    parameters,
    execute: async ({ capability, query, offset }) => {
      const { pools, state0 } = ctx;
      const catalog = {
        videoTextToVideo: pools.t2v,
        videoImageToVideo: pools.i2v,
        image: state0.catalog.image,
        voiceover: state0.catalog.ttsModels,
        lipSync: state0.catalog.lipsync,
        music: state0.catalog.music ? [state0.catalog.music] : [],
      };
      return {
        ok: true as const,
        capability,
        ...searchDirectorModels<{ slug: string; name: string }>(
          catalog[capability],
          query,
          offset
        ),
      };
    },
  };
}

export function createSetProjectSettingsTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    aspectRatio: DirectorAspectRatio.optional(),
    renderTier: DirectorRenderTier.optional(),
    dialogueLanguage: z
      .string()
      .min(1)
      .max(20)
      .optional()
      .describe('Dialogue language chosen by the user, e.g. "中文" / "英文".'),
    title: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe('The film\'s title, e.g. "Shore Thing" or "Eye of the Sun".'),
    progress: progressSchema,
  });
  return {
    name: 'set_project_settings',
    description:
      "Lock the delivery format (aspectRatio and/or renderTier) and give the piece its title. Locking the format early keeps every later generation and the export consistent. The title is the FILM's name — two to four words, the way a director would title it — never the brief text. At least one field must be given.",
    parameters,
    execute: async ({ aspectRatio, renderTier, dialogueLanguage, title }) => {
      const { userId, storyId, state0 } = ctx;
      if (!aspectRatio && !renderTier && !dialogueLanguage && !title) {
        return fail(
          'invalid_input',
          'give aspectRatio, renderTier, dialogueLanguage, title, or several'
        );
      }
      let story: Awaited<ReturnType<typeof patchDirectorStoryRenderLock>> =
        null;
      if (aspectRatio || renderTier || dialogueLanguage) {
        story = await patchDirectorStoryRenderLock(userId, storyId, {
          ...(aspectRatio ? { aspectRatio } : {}),
          ...(renderTier ? { renderTier } : {}),
          ...(dialogueLanguage ? { dialogueLanguage } : {}),
        });
        if (!story) return fail('not_found', 'story not found');
        ctx.setAspectLock(story.aspectRatio);
      }
      /*
       * 片名落在 **project** 上:控制台标题栏与项目卡读的都是它
       * 恒是片名(Shore Thing / Eye of the Sun),我们此前直接拿 brief
       */
      let renamedTo: string | null = null;
      if (title) {
        /* 两张表一起写(renameDirectorStory 内部同时改 project.name):
           顶栏读 story.title、主页卡读 project.name,只写一边就是
           「主页叫 Solène: Golden Hour、顶栏还是整段 brief」(09-06 实锤)。 */
        const renamed = await renameDirectorStory(userId, storyId, title, {
          skipProjectRename: state0.series !== null,
        });
        renamedTo = renamed?.title ?? null;
      }
      return {
        ok: true as const,
        aspectRatio: story?.aspectRatio ?? ctx.getAspectLock(),
        renderTier: story?.renderTier ?? null,
        ...(renamedTo ? { title: renamedTo } : {}),
      };
    },
  };
}

export function createStoryCommandsTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    commands: z
      .string()
      .describe(
        'JSON array of command objects, e.g. [{"op":"create_scene","description":"…"}]'
      ),
    progress: progressSchema,
  });
  return {
    name: 'story_commands',
    description:
      'Edit or inspect the story board. commands = JSON array of ops: ' +
      'get_story_state | get_shot_versions {shotId} | create_scene {description?, afterSceneId?, withShot?} | ' +
      'create_shot {sceneId, beforeShotId?, afterShotId?} | update_scene {sceneId, description} | ' +
      'move_shot {shotId, sceneId?, beforeShotId?, afterShotId?} | ' +
      'switch_active_version {shotId, versionId} | duplicate_shot {shotId, versionId?} (reuse a selected source version without changing the original) | ' +
      'delete_shot {shotId} | delete_scene {sceneId}. ' +
      'Batch related ops in one call; "__CREATED_SCENE__"/"__CREATED_SHOT__" reference entities created earlier in the same batch.',
    parameters,
    execute: async ({ commands }) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(commands);
      } catch {
        return fail('invalid_input', 'commands is not valid JSON');
      }
      const list = z.array(DirectorStoryCommand).safeParse(parsed);
      if (!list.success) {
        return fail(
          'invalid_input',
          `invalid commands: ${list.error.issues[0]?.message ?? 'unknown op'}`
        );
      }
      const writesScript = list.data.some(
        (command) =>
          command.op === 'create_scene' ||
          command.op === 'update_scene' ||
          command.op === 'delete_scene'
      );
      if (writesScript) {
        const source = await getDirectorSeriesDoc(
          ctx.userId,
          ctx.state0.story.projectId
        );
        const request = ctx.userRequest ?? '';
        const requestedAdaptation =
          !/(?:不要|不用|不必|禁止|别|do not|don't)\s*(?:再)?(?:改编|改写|重写|修改|rewrite|adapt|change)/i.test(
            request
          ) &&
          /改编|改写|重写|修改剧本|修改剧情|\brewrite\b|\badapt\b|change (?:the )?(?:script|story|ending)/i.test(
            request
          );
        if (source?.fullText?.trim() && !requestedAdaptation) {
          const originalScenes = sourceScriptScenes(source.fullText);
          const altered = list.data.some(
            (command) =>
              command.op === 'delete_scene' ||
              ((command.op === 'create_scene' ||
                command.op === 'update_scene') &&
                !originalScenes.includes(command.description?.trim() ?? ''))
          );
          if (altered)
            return fail(
              'source_script_changed',
              'An original script was uploaded. Preserve complete source scenes, dialogue and ending; do not truncate, clear or delete them. Use import_source_script for a single-film source, or copy complete source scenes for this episode. Only an explicit user adaptation request permits changing the script; no scene was changed.'
            );
        }
      }
      const outcome = await runDirectorStoryCommands(
        ctx.userId,
        ctx.storyId,
        list.data
      );
      if (!outcome) return fail('not_found', 'story not found');
      return outcome;
    },
  };
}

/*
 * 剧集连载元数据(S1,0107)。导出成功后、收尾语之前必调(system prompt
 * 的 SERIES 段写死):recap 喂下一集的「Story so far」,cliffhanger 喂
 * 「Previously」。bible 只在剧级设定本身变了时才带 —— 它写的是整部剧
 * 的 project.series_bible,不是本集。
 */
export function createSetEpisodeMetaTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    recap: z.string().max(2000).optional(),
    cliffhanger: z.string().max(1000).optional(),
    bible: z.string().max(4000).optional(),
    progress: progressSchema,
  });
  return {
    name: 'set_episode_meta',
    description:
      'Record this episode\'s serial metadata so the NEXT episode can continue it. Call it after export_video succeeds and before your closing line. recap = what happened in this episode (feeds the next episode\'s "Story so far"); cliffhanger = the hook this episode ends on (feeds its "Previously"). Pass bible only when the series bible itself gained or changed something — it writes the whole series, not this episode. An empty string clears a field.',
    parameters,
    execute: async ({ recap, cliffhanger, bible }) => {
      if (
        recap === undefined &&
        cliffhanger === undefined &&
        bible === undefined
      ) {
        return fail(
          'invalid_input',
          'give recap, cliffhanger, bible, or several'
        );
      }
      const story = await patchDirectorEpisodeMeta(ctx.userId, ctx.storyId, {
        ...(recap !== undefined ? { recap } : {}),
        ...(cliffhanger !== undefined ? { cliffhanger } : {}),
        ...(bible !== undefined ? { bible } : {}),
      });
      if (!story) return fail('not_found', 'story not found');
      return {
        ok: true as const,
        recap: story.recapText,
        cliffhanger: story.cliffhangerText,
        ...(bible !== undefined ? { bible: bible.trim() || null } : {}),
      };
    },
  };
}

/*
 * 整剧长剧本的按需读口(S1)。导入的全文**永不自动进上下文**(一部 80 集
 * 短剧的全文能把回合上下文灌爆):模型要么按集取 beat 表,要么按 offset
 * 分页取 ~4000 字切片,响应带 totalLength/nextOffset 供续读。
 */
export function createReadSeriesScriptTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    episode: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        '1-based episode number; returns the reviewed episode plan. Combine with offset to read source text as well.'
      ),
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Character offset into the full text; default 0.'),
    progress: progressSchema,
  });
  return {
    name: 'read_series_script',
    description:
      "Read the imported full-series script for this show, on demand — it is NEVER pulled into your context automatically. Pass episode for the reviewed {title, synopsis, sceneBeats} plus sourceTextLength/sourceRead. Scene beats are summaries, not the full screenplay. To read original dialogue/actions, also pass offset (starting at 0), then follow nextOffset. An explicit offset returns a bounded ~4000-character full-series source page even when episode is present. Source pages are not isolated to one episode; read the relevant episode's text before production. Returns {available:false} when no script was imported for this series.",
    parameters,
    execute: async ({ episode, offset }) => {
      const doc = await getDirectorSeriesDoc(
        ctx.userId,
        ctx.state0.story.projectId
      );
      if (!doc) {
        return {
          ok: true as const,
          available: false as const,
          note: 'no full-series script was imported for this series',
        };
      }
      return readDirectorSeriesScript(doc, { episode, offset });
    },
  };
}
