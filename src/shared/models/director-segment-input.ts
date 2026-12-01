import 'server-only';

import { segmentVideoReferences } from '@/shared/contracts/director-scene-plan';
import { conflictingCharacterAppearance } from '@/shared/lib/director-character-identity';
import {
  segmentContinuityContext,
  withContinuityHeader,
} from '@/shared/lib/director-continuity';

import { listStoryEntities } from './creative-entity';
import { ShotSpecError } from './creative-entity-versions';
import { getDirectorBoard } from './director-board';
import { segmentReferenceImages } from './director-scene-plan';

/** The manual form and Agent share this final, free preflight before accepting a job. */
export async function prepareDirectorSegmentInput(params: {
  userId: string;
  storyId: string;
  shotId: string;
  input: Record<string, unknown>;
  referenceImages?: { field: string; max: number; aliases?: string[] };
}) {
  const board = await getDirectorBoard(params.userId, params.storyId);
  const scene = board?.scenes.find((scene) =>
    scene.shots.some((shot) => shot.id === params.shotId)
  );
  const plan = scene?.productionPlan;
  if (plan?.mode !== 'multi_ref') return params.input;
  const shot = plan.shots.find((shot) => shot.shotId === params.shotId);
  if (!shot?.segment)
    throw new ShotSpecError('Save the storyboard segment before generating.');
  const context = segmentContinuityContext(plan, params.shotId);
  if (context.errors.length) throw new ShotSpecError(context.errors.join(' '));
  const entities =
    (await listStoryEntities(params.userId, params.storyId)) ?? [];
  const live = segmentReferenceImages(
    entities,
    plan.locationAnchorId,
    shot.characters.map((c) => c.anchorId)
  );
  if (live.missing.length)
    throw new ShotSpecError(
      'A required character or scene reference is missing.'
    );
  if (!params.referenceImages)
    throw new ShotSpecError(
      'Choose a model that accepts all scene and character references.'
    );
  const references = segmentVideoReferences(
    live.images,
    params.referenceImages.max,
    plan.continuity?.reviewedViewUrls
  );
  if (!references.ok) throw new ShotSpecError(references.message);
  const prompt =
    typeof params.input.prompt === 'string'
      ? params.input.prompt
      : (shot.segment.videoPrompt ?? '');
  if (shot.characters.length && conflictingCharacterAppearance(prompt))
    throw new ShotSpecError(
      'The prompt redefines character appearance. Use the approved face, hair and wardrobe references.'
    );
  // Discard old server mapping lines and always rebuild against the current owned assets.
  const clean = prompt
    .replace(/^(?:角色参考：|场景参考：|人物一致性：|场景连续性：).*$/gm, '')
    .trim();
  const canonical = { ...params.input };
  for (const key of new Set([
    'imageUrls',
    'visualReferences',
    ...(params.referenceImages.aliases ?? []),
  ]))
    delete canonical[key];
  return {
    ...canonical,
    prompt: withContinuityHeader(
      `${references.header}\n${clean}`,
      context.header
    ),
    [params.referenceImages.field]: references.urls,
  };
}
