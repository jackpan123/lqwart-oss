import { z } from 'zod';

import { sourceScriptScenes } from '@/shared/lib/director-source-scenes';

import { getDirectorSeriesDoc } from '../director';
import {
  createDirectorScene,
  getDirectorBoard,
  patchDirectorScene,
} from '../director-board';
import { fail, progressSchema, type DirectorToolContext } from './common';

export function createImportSourceScriptTool(ctx: DirectorToolContext) {
  return {
    name: 'import_source_script',
    description:
      'Copy an uploaded single-film script verbatim onto the board, splitting at original scene headings. No rewriting, no model-authored text, no generation charge. Use before planning a faithful film from an uploaded script. Existing nonempty differing scenes are never overwritten. For a multi-episode source, read_series_script is needed to identify the episode instead.',
    parameters: z.object({ progress: progressSchema }),
    execute: async () => {
      const doc = await getDirectorSeriesDoc(
        ctx.userId,
        ctx.state0.story.projectId
      );
      if (!doc?.fullText?.trim())
        return fail('not_found', 'No original script is available.');
      if (doc.episodeCount !== 1)
        return fail(
          'episode_source_required',
          'This source spans multiple episodes. Read the original source pages for this episode; do not import the whole series as one film.'
        );
      const scenes = sourceScriptScenes(doc.fullText);
      if (scenes.length > 50 || scenes.some((text) => text.length > 100_000))
        return fail(
          'invalid_input',
          'The original script exceeds the board limits. Keep it in the script library and plan its scenes without rewriting it.'
        );
      const board = await getDirectorBoard(ctx.userId, ctx.storyId);
      if (!board) return fail('not_found', 'Story not found.');
      if (
        board.scenes.some(
          (scene, i) =>
            scene.description.trim() && scene.description.trim() !== scenes[i]
        )
      )
        return fail(
          'existing_script',
          'The board already contains a different script. Keep it; ask the user before replacing their edits.'
        );
      const result = [];
      for (const [index, description] of scenes.entries()) {
        const existing = board.scenes[index];
        const id = existing
          ? existing.id
          : (
              await createDirectorScene(ctx.userId, ctx.storyId, {
                description,
                withShot: false,
              })
            )?.sceneId;
        if (!id)
          return fail(
            'not_found',
            'Could not import this scene. Previously imported scenes are preserved; retry resumes them.'
          );
        if (existing && existing.description !== description)
          await patchDirectorScene(ctx.userId, id, { description });
        result.push({
          sceneId: id,
          number: index + 1,
          characters: description.length,
        });
      }
      return {
        ok: true,
        sourcePreserved: true,
        scenes: result,
        note: 'Original dialogue, actions and ending copied verbatim. Do not rewrite these scenes or append a beat sheet. Continue with the satisfaction card.',
      };
    },
  };
}
