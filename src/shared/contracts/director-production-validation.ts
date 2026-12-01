import type { DialogueLine } from './director-dialogue';
import type { DirectorShotSpecRevision } from './director-shot-spec';

export interface ProductionDialogueIssue {
  code:
    | 'SHOT_SPEC_MISSING'
    | 'SPEAKER_NOT_IN_SHOT'
    | 'LIPSYNC_MULTI_CHARACTER_UNSUPPORTED'
    | 'LIPSYNC_MULTIPLE_LINES_PER_SHOT';
  message: string;
  shotId: string;
  lineId?: string;
}

/**
 * The authoritative lip-sync/dialogue plan guard, shared by the real start
 * path and the read-only preflight.
 *
 * Rules:
 * - one lipsync line per on-screen shot (the current lipsync step syncs one
 *   recording to one shot);
 * - the speaking character must be in that shot's cast;
 * - a multi-character shot has no speaker-face selector yet, so lipsync on it
 *   is explicitly unsupported and must be rejected before billing.
 *
 * Non-lipsync voice-over lines are not constrained to the on-screen cast.
 */
export function validateProductionLipsyncDialogue(params: {
  specByShot: ReadonlyMap<
    string,
    Pick<DirectorShotSpecRevision, 'id' | 'spec'>
  >;
  lines: readonly DialogueLine[];
}): ProductionDialogueIssue[] {
  const issues: ProductionDialogueIssue[] = [];
  const lipsyncLines = params.lines.filter((line) => line.lipsync);

  for (const line of lipsyncLines) {
    if (
      lipsyncLines.filter((candidate) => candidate.shotId === line.shotId)
        .length > 1
    )
      issues.push({
        code: 'LIPSYNC_MULTIPLE_LINES_PER_SHOT',
        message:
          'Each on-screen shot supports one complete dialogue recording. Split this shot or use one combined line before starting lip sync.',
        shotId: line.shotId,
        lineId: line.id,
      });
  }

  for (const line of lipsyncLines) {
    const revision = params.specByShot.get(line.shotId);
    if (!revision) {
      issues.push({
        code: 'SHOT_SPEC_MISSING',
        message:
          'Save a shot specification before producing this shot and its lip sync.',
        shotId: line.shotId,
        lineId: line.id,
      });
      continue;
    }
    if (revision.spec.cast.length > 1)
      issues.push({
        code: 'LIPSYNC_MULTI_CHARACTER_UNSUPPORTED',
        message:
          'This shot has more than one on-screen character and lip sync has no speaker-face selector; it is explicitly unsupported before billing. Split the shot or use a single speaking face.',
        shotId: line.shotId,
        lineId: line.id,
      });
    if (
      !revision.spec.cast.some((member) => member.entityId === line.entityId)
    )
      issues.push({
        code: 'SPEAKER_NOT_IN_SHOT',
        message:
          'This lip-sync line is assigned to a character that is not in the shot specification.',
        shotId: line.shotId,
        lineId: line.id,
      });
  }

  return issues;
}
