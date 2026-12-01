'use client';

import { useStudioCopy } from '@/shared/blocks/studio/studio-copy';
import type { DirectorBoard } from '@/shared/contracts/director';
import { isInvalidReviewResponse } from '@/shared/contracts/director-auto-review';
import type { DialogueSnapshot } from '@/shared/contracts/director-dialogue';
import type {
  ProductionRework,
  ProductionSnapshot,
} from '@/shared/contracts/director-production-run';

const labels: Record<string, string> = {
  frame: 'Starting frame',
  frame_review: 'Review frame',
  video: 'Video',
  video_review: 'Review video',
  dialogue: 'Voice generation',
  dialogue_placement: 'Audio and subtitle placement',
  lipsync: 'Lip sync',
  lipsync_review: 'Review lip sync',
  composition: 'Assemble timeline',
  preview: 'Render preview',
  quality_review: 'Quality review',
  final_export: 'Final export',
};

export function StudioProductionStep({
  step,
  board,
  dialogue,
  busy,
  onSelect,
  onRework,
  onQualityReview,
  onCrop,
  onRepair,
}: {
  step: ProductionSnapshot['steps'][number];
  board: DirectorBoard;
  dialogue: DialogueSnapshot | null;
  busy: boolean;
  onSelect: (stepId: string) => void;
  onRework: (
    step: ProductionSnapshot['steps'][number],
    scope: ProductionRework['scope']
  ) => void;
  onQualityReview?: (exportId?: string) => void;
  onCrop?: (step: ProductionSnapshot['steps'][number]) => void;
  onRepair?: (step: ProductionSnapshot['steps'][number]) => void;
}) {
  const copy = useStudioCopy();
  const shots = board.scenes.flatMap((scene) => scene.shots);
  const shot = shots.find((shot) => shot.id === step.shotId);
  const line =
    step.subject?.type === 'dialogue_line'
      ? dialogue?.lines.find(
          (line) =>
            line.id === step.subject.id &&
            [line.audioRevisionId, line.revisionId].includes(
              step.subject.revision
            )
        )
      : null;
  const title =
    step.subject?.type === 'story'
      ? 'Episode'
      : line
        ? `Dialogue: ${line.text}`
        : step.subject?.type === 'dialogue_line'
          ? 'Dialogue · previously saved input'
          : shot?.title ||
            `Shot ${shots.findIndex((shot) => shot.id === step.shotId) + 1}`;
  const output = step.output;
  const mediaUrl =
    output?.type === 'audio' || output?.type === 'shot_version'
      ? output.url
      : step.resultUrl;
  const review = step.status === 'waiting_review';
  const queued =
    !step.jobId &&
    ['ready', 'pending'].includes(step.status) &&
    ['frame', 'video', 'dialogue', 'lipsync'].includes(step.stage);
  const reworkable =
    queued ||
    ['succeeded', 'failed', 'stale', 'waiting_review'].includes(step.status);
  const scope: ProductionRework['scope'] | null = step.stage.startsWith('frame')
    ? 'frame'
    : step.stage === 'video' || step.stage === 'video_review'
      ? 'video'
      : step.stage === 'lipsync' || step.stage === 'lipsync_review'
        ? 'lipsync'
        : step.stage === 'dialogue'
          ? 'dialogue'
          : step.stage === 'dialogue_placement'
            ? 'captions'
            : (step.stage === 'preview' || step.stage === 'final_export') &&
                step.status === 'failed'
              ? 'export'
              : null;
  return (
    <li className="rounded-lg border border-white/10 p-3">
      <p className="text-xs font-medium">
        {title} · {copy(labels[step.stage] ?? step.stage)}
      </p>
      <p className="mt-1 text-[11px] text-white/50">
        {copy(step.status.replaceAll('_', ' '))} {copy(" · Candidate ")}
        {step.candidateNo}
      </p>
      {mediaUrl ? (
        output?.type === 'audio' || step.stage === 'dialogue' ? (
          <div className="mt-2">
            <audio controls src={mediaUrl} className="w-full" />
            {output?.type === 'audio' ? (
              <p className="mt-1 text-[11px] text-white/50">
                {output.durationMs === null
                  ? copy('Duration is being verified.')
                  : `${(output.durationMs / 1000).toFixed(2)} seconds measured`}
              </p>
            ) : null}
          </div>
        ) : step.stage.startsWith('frame') ? (
          <img
            src={mediaUrl}
            alt="Starting frame candidate"
            className="mt-2 max-h-64 w-full rounded-lg object-contain"
          />
        ) : (
          <video
            src={mediaUrl}
            controls
            className="mt-2 max-h-64 w-full rounded-lg"
          />
        )
      ) : null}
      {output?.type === 'placement' ? (
        <p className="mt-2 text-xs text-white/60">
          {copy("Audio placed ")}
          {(output.startMs / 1000).toFixed(2)}–
          {(output.endMs / 1000).toFixed(2)}s
          {output.captionClipId ? ' with subtitles' : ''}.
        </p>
      ) : null}
      {output?.type === 'composition' ? (
        <p className="mt-2 text-xs text-white/60">
          {output.clipIds.length} {copy(" clips assembled.")}
        </p>
      ) : null}
      {output?.type === 'export' ? (
        <p className="mt-2 text-xs text-white/60">
          {output.purpose === 'preview'
            ? copy('Preview for review')
            : copy('Final export')}{' '}
          · {output.exportId}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        {onRepair &&
        step.stage === 'frame_review' &&
        step.status === 'failed' &&
        !isInvalidReviewResponse(step.error) &&
        step.resultVersionId &&
        mediaUrl ? (
          <button
            disabled={busy}
            onClick={() => onRepair(step)}
            className="rounded-full border border-white/20 px-3 py-2 text-xs"
          >
            {copy('Repair saved frame')}
          </button>
        ) : null}
        {onCrop &&
        reworkable &&
        step.stage.startsWith('frame') &&
        step.resultVersionId &&
        mediaUrl ? (
          <button
            disabled={busy}
            onClick={() => onCrop(step)}
            className="rounded-full border border-white/20 px-3 py-2 text-xs"
          >
            {copy('Crop saved frame')}
          </button>
        ) : null}
        {step.stage === 'video_review' &&
        step.status === 'failed' &&
        !isInvalidReviewResponse(step.error) &&
        step.resultVersionId ? (
          <button
            disabled={busy}
            onClick={() => onRework(step, 'video_review')}
            className="rounded-full border border-white/20 px-3 py-2 text-xs"
          >
            {copy('Review planned cut')}
          </button>
        ) : null}
        {step.stage === 'video_review' &&
        step.status === 'failed' &&
        isInvalidReviewResponse(step.error) ? (
          <button
            disabled={busy}
            onClick={() => onRework(step, 'video_review_retry')}
            className="rounded-full border border-white/20 px-3 py-2 text-xs"
          >
            {copy('Retry video review only')}
          </button>
        ) : null}
        {step.stage === 'frame_review' &&
        step.status === 'failed' &&
        isInvalidReviewResponse(step.error) ? (
          <button
            disabled={busy}
            onClick={() => onRework(step, 'frame_review')}
            className="rounded-full border border-white/20 px-3 py-2 text-xs"
          >
            {copy('Retry frame review only')}
          </button>
        ) : null}
        {review &&
        ['frame_review', 'video_review', 'lipsync_review'].includes(
          step.stage
        ) ? (
          <button
            disabled={busy}
            onClick={() => onSelect(step.id)}
            className="rounded-full bg-white px-3 py-2 text-xs text-black"
          >
            {step.stage === 'frame_review'
              ? copy('Use frame and generate video')
              : step.stage === 'lipsync_review'
                ? copy('Use lip-synced video')
                : copy('Use video')}
          </button>
        ) : null}
        {(step.stage === 'quality_review' || output?.type === 'export') &&
        onQualityReview ? (
          <button
            onClick={() =>
              onQualityReview(
                output?.type === 'export' ? output.exportId : undefined
              )
            }
            className="rounded-full border border-white/20 px-3 py-2 text-xs"
          >
            {output?.type === 'export' && output.purpose === 'final'
              ? copy('View final export and review')
              : copy('Open quality review')}
          </button>
        ) : null}
        {scope && reworkable ? (
          <button
            disabled={busy}
            onClick={() => onRework(step, scope)}
            className="rounded-full border border-white/20 px-3 py-2 text-xs"
          >
            {queued
              ? copy('Update queued step')
              : review
                ? copy('Reject and rework')
                : scope === 'export'
                  ? copy('Retry render')
                  : scope === 'captions'
                    ? copy('Apply saved subtitle changes')
                    : copy('Rework this step')}
          </button>
        ) : null}
      </div>
      {step.error ? (
        <p className="mt-2 text-xs text-amber-200">{step.error}</p>
      ) : null}
      {step.subject || output ? (
        <details className="mt-2 text-[10px] break-all text-white/40">
          <summary>{copy('Input and output history')}</summary>
          <p>
            {copy("Subject: ")}
            {step.subject?.type} / {step.subject?.id}
          </p>
          <p>
            {copy("Frozen input: ")}
            {step.subject?.revision}
          </p>
          <p>
            {copy("Job: ")}
            {step.jobId || copy('No paid job for this step')}
          </p>
          <p>
            {copy("Output: ")}
            {JSON.stringify(output)}
          </p>
        </details>
      ) : null}
    </li>
  );
}
