import 'server-only';

import { and, desc, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorExport,
  directorQualityReview,
  directorStory,
} from '@/config/db/schema';
import { DirectorExportInput } from '@/shared/contracts/director';
import {
  DirectorQualityReview,
  DirectorQualityReviewInput,
  type DirectorQualityShotWindow,
  type DirectorQualityState,
} from '@/shared/contracts/director-quality';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';
import { getUuid } from '@/shared/lib/hash';

import { directorVoiceRequiresCaptions } from './director-quality-dialogue';
import {
  directorQualityFingerprint,
  readDirectorQualitySnapshot,
  type DirectorQualitySnapshot,
} from './director-quality-snapshot';

export class DirectorQualityRequiredError extends Error {
  constructor(
    message = 'Final export requires playback approval for this exact cut. Render a preview, inspect every shot and save the quality review.'
  ) {
    super(message);
    this.name = 'DirectorQualityRequiredError';
  }
}

type ExportRow = {
  id: string;
  storyId: string;
  status: string;
  outputKey: string | null;
  snapshot: unknown;
  format: unknown;
  inputFingerprint: string | null;
};

export async function ownedDirectorQualityExport(
  userId: string,
  storyId: string,
  exportId?: string
): Promise<ExportRow | null> {
  const [row] = await db()
    .select({
      id: directorExport.id,
      storyId: directorExport.storyId,
      status: directorExport.status,
      outputKey: directorExport.outputKey,
      snapshot: directorExport.snapshot,
      format: directorExport.format,
      inputFingerprint: directorExport.inputFingerprint,
    })
    .from(directorExport)
    .innerJoin(
      directorStory,
      and(
        eq(directorStory.id, directorExport.storyId),
        eq(directorStory.userId, directorExport.userId)
      )
    )
    .where(
      and(
        eq(directorExport.userId, userId),
        eq(directorExport.storyId, storyId),
        isNull(directorStory.deletedAt),
        exportId
          ? eq(directorExport.id, exportId)
          : eq(directorExport.status, 'done')
      )
    )
    .orderBy(desc(directorExport.createdAt), desc(directorExport.id))
    .limit(1);
  return row ?? null;
}

export function directorQualityShotWindows(
  snapshot: DirectorQualitySnapshot
): DirectorQualityShotWindow[] {
  return (snapshot.directorQuality?.shots ?? [])
    .map((shot, index) => ({
      ...shot,
      clipId: shot.clipId ?? `legacy:${shot.shotId}:${shot.versionId}:${index}`,
    }))
    .sort((a, b) => a.startMs - b.startMs || a.clipId.localeCompare(b.clipId));
}

/** These inspect timing and real renderer probe evidence, never visual identity. */
export function inspectDirectorQualityTechnical(
  snapshot: DirectorQualitySnapshot,
  formatValue: unknown
): DirectorQualityState['technical'] {
  const checks: DirectorQualityState['technical'] = [];
  const add = (
    id: string,
    result: 'pass' | 'fail' | 'unknown',
    notes: string,
    timeMs?: number
  ) =>
    checks.push({
      id,
      result,
      notes,
      ...(timeMs === undefined ? {} : { timeMs }),
    });
  const videos = [...snapshot.video].sort(
    (a, b) => a.timelineStartMs - b.timelineStartMs
  );
  let covered = 0;
  let gap: number | undefined;
  for (const clip of videos) {
    const duration = directorClipDurationMs(clip, 0);
    if (clip.timelineStartMs > covered + 50 && gap === undefined) gap = covered;
    if (!Number.isFinite(duration) || duration <= 0)
      gap ??= clip.timelineStartMs;
    covered = Math.max(covered, clip.timelineStartMs + duration);
  }
  add(
    'pictureCoverage',
    videos.length && gap === undefined ? 'pass' : 'fail',
    gap === undefined
      ? 'Video timeline has no uncovered interval.'
      : 'Video timeline has an uncovered or invalid interval.',
    gap
  );
  add(
    'movingPicture',
    snapshot.isRoughCut ? 'fail' : 'pass',
    snapshot.isRoughCut
      ? 'This preview contains still holds. Complete the selected videos before final export.'
      : 'No deliberate still hold appears in the selected cut.'
  );
  const shots = directorQualityShotWindows(snapshot);
  const completeCoverage =
    shots.length === snapshot.video.length &&
    new Set(shots.map((shot) => shot.clipId)).size === shots.length &&
    shots.every((shot) => shot.endMs > shot.startMs);
  add(
    'shotCoverage',
    snapshot.directorQuality?.version !== 2
      ? 'unknown'
      : completeCoverage && shots.length
        ? 'pass'
        : 'fail',
    snapshot.directorQuality?.version !== 2
      ? 'Legacy preview lacks complete clip provenance. Render a new preview.'
      : completeCoverage
        ? 'Every rendered video clip, including inserted assets, has its own playback review window.'
        : 'Some rendered video clips have no individual playback review window.'
  );
  const staleSpecs =
    snapshot.directorQuality?.selectedVersions.filter(
      (selected) =>
        selected.currentSpecRevisionId &&
        selected.currentSpecRevisionId !== selected.versionSpecRevisionId
    ) ?? [];
  add(
    'shotSpecification',
    snapshot.directorQuality?.version !== 2
      ? 'unknown'
      : staleSpecs.length
        ? 'fail'
        : 'pass',
    staleSpecs.length
      ? `Selected videos do not match the current shot specification: ${staleSpecs.map((shot) => shot.shotId).join(', ')}. Generate or select a video from the current visual specification.`
      : 'Selected video versions match their current visual shot specification. Dialogue voice revisions are checked separately.'
  );
  const dialogue = snapshot.directorQuality?.dialogue ?? [];
  const dirtyAudio = dialogue.filter(
    (line) =>
      !line.currentAudioRevisionId ||
      line.currentAudioRevisionId !== line.placedAudioRevisionId ||
      !line.immutableMatch ||
      !line.sourceMatches
  );
  const dirtyPlacement = dialogue.filter(
    (line) => !line.placementCurrent || !line.lipsyncCurrent
  );
  add(
    'dialogueInputs',
    dirtyAudio.length ? 'fail' : 'pass',
    dirtyAudio.length
      ? `Dialogue recordings need an explicit audio rework for lines: ${dirtyAudio.map((line) => line.lineId).join(', ')}. Update their audio and required lip sync; the visual shot specification can stay unchanged.`
      : 'Persisted dialogue recordings match their current immutable voice and text inputs.'
  );
  add(
    'dialoguePlacement',
    dirtyPlacement.length ? 'fail' : 'pass',
    dirtyPlacement.length
      ? `Dialogue placement, captions or lip-sync requirements changed for lines: ${dirtyPlacement.map((line) => line.lineId).join(', ')}. Update those dependent edits before reviewing.`
      : 'Dialogue placement and caption requirements match the selected cut.'
  );
  const audio = [...snapshot.vo, ...snapshot.bgm];
  const invalidAudio = audio.find(
    (clip) =>
      directorClipDurationMs(clip, 0) <= 0 ||
      clip.timelineStartMs + directorClipDurationMs(clip, 0) > covered + 100
  );
  add(
    'audioTiming',
    invalidAudio ? 'fail' : 'pass',
    invalidAudio
      ? 'An audio window is unknown, empty or extends beyond the picture.'
      : 'Audio windows fit the picture timeline.',
    invalidAudio?.timelineStartMs
  );
  const uncoveredVoice = snapshot.vo.find((voice) => {
    if (
      !directorVoiceRequiresCaptions(voice, snapshot.directorQuality?.dialogue)
    )
      return false;
    let until = voice.timelineStartMs;
    const end = until + directorClipDurationMs(voice, 0);
    for (const caption of [...snapshot.captions].sort(
      (a, b) => a.timelineStartMs - b.timelineStartMs
    )) {
      if (
        caption.timelineStartMs <= until + 100 &&
        caption.timelineStartMs + caption.durationMs > until
      )
        until = caption.timelineStartMs + caption.durationMs;
    }
    return until < end - 100;
  });
  add(
    'captionTiming',
    uncoveredVoice ? 'fail' : 'pass',
    uncoveredVoice
      ? 'Captions do not cover a dialogue window.'
      : snapshot.vo.some(
            (voice) =>
              !directorVoiceRequiresCaptions(
                voice,
                snapshot.directorQuality?.dialogue
              )
          )
        ? 'Required dialogue windows are covered. Explicit no-subtitle production windows are exempt; manually confirm that the presence or absence of subtitles matches the chosen setting.'
        : 'Dialogue windows are covered by captions; wording and readability require manual review.',
    uncoveredVoice?.timelineStartMs
  );
  const format = (formatValue ?? {}) as Record<string, unknown>;
  const probe = format.technicalEvidence as
    | {
        version?: number;
        source?: string;
        durationMs?: number;
        width?: number;
        height?: number;
        videoStreams?: number;
        audioStreams?: number;
        outputBytes?: number;
        checkedAt?: string;
        expectedAudio?: boolean;
      }
    | undefined;
  if (probe?.version !== 1 || probe.source !== 'ffprobe' || !probe.checkedAt) {
    add(
      'outputProbe',
      'unknown',
      'No measured output probe is available. Render a new preview.'
    );
  } else {
    const expectedEnd = Math.max(
      covered,
      ...snapshot.captions.map(
        (clip) => clip.timelineStartMs + clip.durationMs
      ),
      0
    );
    const soundExpected = probe.expectedAudio;
    const valid =
      typeof probe.durationMs === 'number' &&
      Math.abs(probe.durationMs - expectedEnd) <= 1000 &&
      probe.width === snapshot.format.width &&
      probe.height === snapshot.format.height &&
      (probe.videoStreams ?? 0) > 0 &&
      (probe.outputBytes ?? 0) > 0 &&
      typeof soundExpected === 'boolean' &&
      (!soundExpected || (probe.audioStreams ?? 0) > 0);
    add(
      'outputProbe',
      valid ? 'pass' : 'fail',
      `Measured preview: ${probe.durationMs ?? '?'} ms, ${probe.width ?? '?'}×${probe.height ?? '?'}, ${probe.videoStreams ?? 0} video and ${probe.audioStreams ?? 0} audio streams. This verifies container/timing, not identity or lip sync.`
    );
  }
  return checks;
}

async function historyFor(
  userId: string,
  storyId: string
): Promise<DirectorQualityReview[]> {
  const rows: { payload: unknown }[] = await db()
    .select({ payload: directorQualityReview.payload })
    .from(directorQualityReview)
    .where(
      and(
        eq(directorQualityReview.userId, userId),
        eq(directorQualityReview.storyId, storyId),
        eq(directorQualityReview.subjectType, 'story'),
        eq(directorQualityReview.subjectId, storyId)
      )
    )
    .orderBy(
      desc(directorQualityReview.createdAt),
      desc(directorQualityReview.id)
    )
    .limit(100);
  return rows.flatMap((row) => {
    const parsed = DirectorQualityReview.safeParse(row.payload);
    return parsed.success ? [parsed.data] : [];
  });
}

export async function getDirectorQualityState(
  userId: string,
  storyId: string,
  exportId?: string
): Promise<DirectorQualityState | null> {
  const [story] = await db()
    .select({ id: directorStory.id })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.id, storyId),
        eq(directorStory.userId, userId),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1);
  if (!story) return null;
  const [exported, history] = await Promise.all([
    ownedDirectorQualityExport(userId, storyId, exportId),
    historyFor(userId, storyId),
  ]);
  const snapshot = readDirectorQualitySnapshot(exported?.snapshot);
  const base: DirectorQualityState = {
    storyId,
    exportId: exported?.id ?? null,
    fingerprint: null,
    status: 'unreviewed',
    current: false,
    technical: [],
    shots: [],
    review: null,
    history,
    finalGate: { allowed: false, reasons: [] },
  };
  if (
    !exported ||
    exported.status !== 'done' ||
    !exported.outputKey ||
    !snapshot
  ) {
    base.reason = 'Render a completed preview to inspect the current cut.';
    base.finalGate.reasons = [base.reason];
    return base;
  }
  const fingerprint = await directorQualityFingerprint(snapshot);
  const format = (exported.format ?? {}) as Record<string, unknown>;
  const input = DirectorExportInput.safeParse(
    format.request ?? {
      resolution: format.resolution,
      fps: format.fps,
      endCard: false,
      nextEpisodeTeaser: false,
    }
  );
  let current = false;
  if (input.success) {
    try {
      const { buildDirectorExportSnapshot } = await import('./director-export');
      const latest = await buildDirectorExportSnapshot(
        userId,
        storyId,
        input.data
      );
      current = Boolean(
        latest && (await directorQualityFingerprint(latest)) === fingerprint
      );
    } catch {
      /* An incomplete current cut cannot inherit an older approval. */
    }
  }
  const review = history.find((row) => row.fingerprint === fingerprint) ?? null;
  const technical = inspectDirectorQualityTechnical(snapshot, format);
  const status = !current ? 'stale' : (review?.status ?? 'unreviewed');
  const reasons = [
    ...(!current
      ? [
          'This preview differs from the current selected media, timing or captions. Render the current cut.',
        ]
      : []),
    ...technical
      .filter((check) => check.result !== 'pass')
      .map((check) => check.notes),
    ...(review?.status !== 'passed'
      ? [
          'Complete a playback or evidenced model audio/video review; failed and unknown observations do not approve final export.',
        ]
      : []),
  ];
  const renderSettings = input.success
    ? {
        resolution: input.data.resolution,
        fps: input.data.fps,
        aspectRatio: input.data.aspectRatio,
        endCard: input.data.endCard,
        nextEpisodeTeaser: input.data.nextEpisodeTeaser,
        fileFormat: input.data.fileFormat,
      }
    : undefined;
  return {
    ...base,
    fingerprint,
    status,
    current,
    technical,
    shots: directorQualityShotWindows(snapshot),
    review,
    finalGate: { allowed: reasons.length === 0, reasons },
    renderSettings,
    ...(reasons[0] ? { reason: reasons[0] } : {}),
  };
}

export async function saveDirectorQualityReview(
  userId: string,
  storyId: string,
  inputValue: unknown
): Promise<
  | { ok: true; state: DirectorQualityState }
  | {
      ok: false;
      code: 'not_found' | 'validation' | 'conflict';
      message: string;
    }
> {
  const parsed = DirectorQualityReviewInput.safeParse(inputValue);
  if (!parsed.success)
    return {
      ok: false,
      code: 'validation',
      message:
        'Provide playback confirmation or complete model evidence, three checkpoints and all eight observations for every shot.',
    };
  const input = parsed.data;
  const state = await getDirectorQualityState(userId, storyId, input.exportId);
  if (!state)
    return { ok: false, code: 'not_found', message: 'Story not found.' };
  if (!state.current || state.fingerprint !== input.expectedFingerprint)
    return {
      ok: false,
      code: 'conflict',
      message:
        'The cut changed. Render and play the current preview before saving this review.',
    };
  const keys = new Set<string>();
  for (const shot of input.shots) {
    const candidates = state.shots.filter(
      (item) =>
        (shot.clipId ? item.clipId === shot.clipId : true) &&
        item.shotId === shot.shotId &&
        item.versionId === shot.versionId
    );
    const window = candidates.length === 1 ? candidates[0] : undefined;
    if (!window || keys.has(window.clipId))
      return {
        ok: false,
        code: 'validation',
        message:
          'Review every video clip exactly once using its timeline clip ID.',
      };
    keys.add(window.clipId);
    // Upgrade compatible old single-clip submissions to explicit clip lineage.
    shot.clipId = window.clipId;
    const third = (window.endMs - window.startMs) / 3;
    if (
      shot.checkpointsMs.some(
        (at, index) =>
          at < window.startMs + third * index ||
          at >= window.startMs + third * (index + 1)
      )
    )
      return {
        ok: false,
        code: 'validation',
        message:
          'Playback checkpoints must fall in the first, middle and final third of each shot.',
      };
  }
  if (keys.size !== state.shots.length)
    return {
      ok: false,
      code: 'validation',
      message: 'The review must include every selected shot.',
    };
  const exported = await ownedDirectorQualityExport(
    userId,
    storyId,
    input.exportId
  );
  if (!exported?.outputKey)
    return {
      ok: false,
      code: 'conflict',
      message: 'The reviewed preview is unavailable.',
    };
  if (input.modelEvidence) {
    const evidence = input.modelEvidence;
    const duration = Math.max(...state.shots.map((shot) => shot.endMs));
    const format = (exported.format ?? {}) as { fps?: number };
    const expectedFrames = (duration / 1000) * (format.fps ?? 30);
    if (
      evidence.sourceOutputKey !== exported.outputKey ||
      Math.abs(evidence.durationMs - duration) > 50 ||
      Math.abs(evidence.videoFrameCount - expectedFrames) > 1
    ) {
      return {
        ok: false,
        code: 'validation',
        message:
          'Model evidence must cover this exact exported file, its full duration and every decoded frame.',
      };
    }
  }
  const verdicts = [
    ...state.technical.map((check) => check.result),
    ...(input.modelEvidence?.reports.map((report) => report.verdict) ?? []),
    ...input.shots.flatMap((shot) =>
      Object.values(shot.checks).map((check) => check.result)
    ),
  ];
  const review: DirectorQualityReview = {
    version: 2,
    id: `dqr_${getUuid()}`,
    storyId,
    fingerprint: state.fingerprint!,
    exportId: exported.id,
    exportOutputKey: exported.outputKey,
    reviewedAt: new Date().toISOString(),
    reviewedBy: userId,
    reviewMethod: input.reviewMethod ?? 'human_playback',
    ...(input.modelEvidence ? { modelEvidence: input.modelEvidence } : {}),
    status: verdicts.includes('fail')
      ? 'failed'
      : verdicts.includes('unknown')
        ? 'unknown'
        : 'passed',
    technical: state.technical,
    shots: input.shots,
  };
  await db().transaction(async (tx: ReturnType<typeof db>) => {
    const [story] = await tx
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(
          eq(directorStory.id, storyId),
          eq(directorStory.userId, userId),
          isNull(directorStory.deletedAt)
        )
      )
      .for('update');
    if (!story)
      throw new DirectorQualityRequiredError('Story is no longer available.');
    await tx.insert(directorQualityReview).values({
      id: review.id,
      userId,
      storyId,
      subjectType: 'story',
      subjectId: storyId,
      inputFingerprint: review.fingerprint,
      status: review.status,
      payload: review,
    });
  });
  const { wakeDirectorProductionQuality } = await import(
    './director-production-run'
  );
  await wakeDirectorProductionQuality(userId, storyId).catch(
    (error: unknown) => {
      // Persisted review is authoritative; the existing run recovery scan retries wakeup.
      console.error('[director/quality] wake deferred', error);
    }
  );
  return {
    ok: true,
    state: (await getDirectorQualityState(userId, storyId, input.exportId))!,
  };
}

/** Called inside the export insertion transaction with its already-built snapshot. */
export async function requireDirectorQualityApproval(
  connection: ReturnType<typeof db>,
  userId: string,
  storyId: string,
  fingerprint: string
): Promise<string> {
  // Serialize review decisions with final receipt creation. Timeline writers
  // need not take this lock: their content cannot alter the frozen snapshot.
  const [story] = await connection
    .select({ id: directorStory.id })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.id, storyId),
        eq(directorStory.userId, userId),
        isNull(directorStory.deletedAt)
      )
    )
    .for('update');
  if (!story)
    throw new DirectorQualityRequiredError('Story is no longer available.');
  const [row] = await connection
    .select({
      id: directorQualityReview.id,
      payload: directorQualityReview.payload,
    })
    .from(directorQualityReview)
    .where(
      and(
        eq(directorQualityReview.userId, userId),
        eq(directorQualityReview.storyId, storyId),
        eq(directorQualityReview.subjectType, 'story'),
        eq(directorQualityReview.subjectId, storyId),
        eq(directorQualityReview.inputFingerprint, fingerprint)
      )
    )
    .orderBy(
      desc(directorQualityReview.createdAt),
      desc(directorQualityReview.id)
    )
    .limit(1);
  const parsed = DirectorQualityReview.safeParse(row?.payload);
  if (
    !parsed.success ||
    parsed.data.status !== 'passed' ||
    parsed.data.fingerprint !== fingerprint ||
    parsed.data.technical.some((check) => check.result !== 'pass') ||
    parsed.data.shots.some((shot) =>
      Object.values(shot.checks).some((check) => check.result !== 'pass')
    )
  )
    throw new DirectorQualityRequiredError();
  const [preview] = await connection
    .select({
      status: directorExport.status,
      outputKey: directorExport.outputKey,
      snapshot: directorExport.snapshot,
    })
    .from(directorExport)
    .where(
      and(
        eq(directorExport.id, parsed.data.exportId),
        eq(directorExport.userId, userId),
        eq(directorExport.storyId, storyId)
      )
    )
    .limit(1);
  const snapshot = readDirectorQualitySnapshot(preview?.snapshot);
  if (
    preview?.status !== 'done' ||
    preview.outputKey !== parsed.data.exportOutputKey ||
    !snapshot ||
    (await directorQualityFingerprint(snapshot)) !== fingerprint
  )
    throw new DirectorQualityRequiredError(
      'The approved preview is unavailable or no longer matches its frozen review.'
    );
  return row.id;
}
