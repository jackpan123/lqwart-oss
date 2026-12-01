/**
 * Director 工具注册表与装配口(M2,2026-10-17;ADR 0010 / 设计 §6.1、§9)。
 *
 * - `DIRECTOR_TOOL_FACTORIES` 是全部工具的工厂表,键序与 legacy
 * - legacy 引擎:`assembleDirectorTools(ctx)` —— 每个定义过 `tool()` +
 *   `guardTool`(「execute 绝不 throw」的最后一道保险仍在装配处)。
 * - LangGraph 图(M3):`assembleDirectorToolDefinitions(ctx, names)` 按
 *   名称子集取 `{ name, description, parameters, execute }`,配各
 *   specialist 自己的系统提示复用同一套执行器;不需要 ai SDK 的场合
 *   不要走 `assembleDirectorTools`。
 */
import { tool, type Tool } from 'ai';

import {
  createAddAnchorViewsTool,
  createCreateAnchorsTool,
  createListAnchorsTool,
  createPresentCastReviewTool,
  createSetAnchorVersionTool,
} from './anchors';
import { unavailableDirectorToolNames } from './availability';
import {
  guardTool,
  type AssembledDirectorToolDefinition,
  type DirectorToolContext,
  type DirectorToolFactory,
} from './common';
import { createExportVideoTool } from './export';
import {
  createCheckGenerationTool,
  createGenerateDialogueTool,
  createGenerateImageTool,
  createGenerateMusicTool,
  createGenerateVideoTool,
  createGenerateVoiceoverTool,
  createLipsyncShotTool,
} from './media-generate';
import {
  createFindModelsTool,
  createGetProjectStateTool,
  createReadSeriesScriptTool,
  createSetEpisodeMetaTool,
  createSetProjectSettingsTool,
  createStoryCommandsTool,
} from './project';
import { createSetScenePlanTool } from './scene-plan';
import { createSetStoryboardSegmentsTool } from './segments';
import { createGetShotSpecTool, createSetShotSpecTool } from './shot-spec';
import { createImportSourceScriptTool } from './source-script';
import { createAnalyzeSourceVideoTool } from './source-video';
import {
  createAskChoiceTool,
  createAskFilmSettingsTool,
  createAskStoryboardPlanTool,
} from './stage-cards';
import { createTimelineCommandsTool } from './timeline';
import { createAskUserTool } from './turn-control';

/** 全部工具的工厂表。键序 = legacy `directorTools` 的对象键序,不许重排。 */
export const DIRECTOR_TOOL_FACTORIES = {
  get_project_state: createGetProjectStateTool,
  find_models: createFindModelsTool,
  set_project_settings: createSetProjectSettingsTool,
  story_commands: createStoryCommandsTool,
  set_scene_plan: createSetScenePlanTool,
  get_shot_spec: createGetShotSpecTool,
  set_shot_spec: createSetShotSpecTool,
  set_anchor_version: createSetAnchorVersionTool,
  generate_image: createGenerateImageTool,
  generate_video: createGenerateVideoTool,
  generate_voiceover: createGenerateVoiceoverTool,
  generate_dialogue: createGenerateDialogueTool,
  generate_music: createGenerateMusicTool,
  lipsync_shot: createLipsyncShotTool,
  timeline_commands: createTimelineCommandsTool,
  export_video: createExportVideoTool,
  set_episode_meta: createSetEpisodeMetaTool,
  read_series_script: createReadSeriesScriptTool,
  ask_user: createAskUserTool,
  ask_choice: createAskChoiceTool,
  ask_film_settings: createAskFilmSettingsTool,
  ask_storyboard_plan: createAskStoryboardPlanTool,
  create_anchors: createCreateAnchorsTool,
  add_anchor_views: createAddAnchorViewsTool,
  list_anchors: createListAnchorsTool,
  present_cast_review: createPresentCastReviewTool,
  check_generation: createCheckGenerationTool,
  analyze_source_video: createAnalyzeSourceVideoTool,
  /* LQW-326 多图参考分镜段;追加在表尾,不动既有键序。 */
  set_storyboard_segments: createSetStoryboardSegmentsTool,
  import_source_script: createImportSourceScriptTool,
} as const satisfies Record<string, DirectorToolFactory>;

export type DirectorToolName = keyof typeof DIRECTOR_TOOL_FACTORIES;

/**
 * 装配工具定义(默认全量;`names` 给名称子集 —— M3 specialist 的授权面)。
 * 子集也按注册表序输出,不按入参序。
 */
export function assembleDirectorToolDefinitions(
  ctx: DirectorToolContext,
  names?: readonly DirectorToolName[]
): Record<DirectorToolName, AssembledDirectorToolDefinition> {
  const wanted = names ? new Set<string>(names) : null;
  const unavailable = unavailableDirectorToolNames(ctx.state0.catalog);
  const entries = (
    Object.entries(DIRECTOR_TOOL_FACTORIES) as [
      DirectorToolName,
      DirectorToolFactory,
    ][]
  )
    .filter(
      ([name]) => (!wanted || wanted.has(name)) && !unavailable.includes(name)
    )
    .map(([name, factory]) => [name, factory(ctx)] as const);
  return Object.fromEntries(entries) as Record<
    DirectorToolName,
    AssembledDirectorToolDefinition
  >;
}

/**
 * 装配成 ai SDK 的 tools 表(legacy 回合引擎用):每个定义过 `tool()`
 */
export function assembleDirectorTools(
  ctx: DirectorToolContext,
  names?: readonly DirectorToolName[]
): Record<string, Tool> {
  const definitions = assembleDirectorToolDefinitions(ctx, names);
  return Object.fromEntries(
    Object.values(definitions).map((definition) => [
      definition.name,
      guardTool(
        tool({
          description: definition.description,
          inputSchema: definition.parameters,
          execute: definition.execute,
        })
      ),
    ])
  );
}
