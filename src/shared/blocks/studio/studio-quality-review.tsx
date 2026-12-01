'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  productionButtonClass as buttonClass,
  productionInputClass as inputClass,
} from '@/shared/blocks/director/director-versioned-draft';
import { useStudioCopy } from '@/shared/blocks/studio/studio-copy';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type {
  DirectorBoard,
  DirectorExport,
} from '@/shared/contracts/director';
import {
  DirectorQualityReviewInput,
  type DirectorQualityManualChecks,
  type DirectorQualityShotWindow,
  type DirectorQualityState,
} from '@/shared/contracts/director-quality';

import { clearStudioRequestKey, studioRequestKey } from './studio-request-key';
import { canvasRequest, CanvasRequestError } from './use-studio-canvas';

const CHECKS: Array<[keyof DirectorQualityManualChecks, string]> = [
  ['identity', 'Identity'],
  ['wardrobe', 'Wardrobe'],
  ['sceneProps', 'Scene & props'],
  ['action', 'Action'],
  ['speaker', 'Speaker'],
  ['voice', 'Voice'],
  ['lipSync', 'Lip sync'],
  ['subtitles', 'Subtitles'],
];
type ChecksDraft = Record<
  keyof DirectorQualityManualChecks,
  { result: '' | 'pass' | 'fail' | 'unknown'; notes: string }
>;
type ShotDraft = {
  checks: ChecksDraft;
  checkpoints: [number | null, number | null, number | null];
  full: boolean;
};
const emptyShot = (): ShotDraft => ({
  checks: Object.fromEntries(
    CHECKS.map(([key]) => [key, { result: '', notes: '' }])
  ) as ChecksDraft,
  checkpoints: [null, null, null],
  full: false,
});
export function qualityCheckpointTimes(
  shot: DirectorQualityShotWindow
): [number, number, number] {
  const duration = shot.endMs - shot.startMs;
  return [
    Math.round(shot.startMs + duration / 6),
    Math.round(shot.startMs + duration / 2),
    Math.round(shot.startMs + (duration * 5) / 6),
  ];
}

/** Review methods remain explicit and tied to one immutable preview. */
export function StudioQualityReview({
  open,
  onOpenChange,
  board,
  candidateExportId,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  board: DirectorBoard;
  candidateExportId?: string | null;
  onChanged?: () => void;
}) {
  const copy = useStudioCopy();
  const endpoint = `/api/director/stories/${board.story.id}/quality`;
  const [state, setState] = useState<DirectorQualityState | null>(null);
  const [media, setMedia] = useState<{
    export: DirectorExport;
    shareUrl?: string | null;
  } | null>(null);
  const [draft, setDraft] = useState<Record<string, ShotDraft>>({});
  const [played, setPlayed] = useState(false);
  const [fullPlayback, setFullPlayback] = useState(false);
  const [playingClips, setPlayingClips] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [pendingExport, setPendingExport] = useState<string | null>(null);
  const [discard, setDiscard] = useState<(() => void) | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const seek = useRef<{ clipId: string; index: number; time: number } | null>(
    null
  );
  const renderBodies = useRef(new Map<string, Record<string, unknown>>());
  const dirty = Object.values(draft).some(
    (shot) =>
      shot.full ||
      shot.checkpoints.some((time) => time !== null) ||
      Object.values(shot.checks).some((check) => check.result || check.notes)
  );
  const resetViewing = () => {
    setPlayed(false);
    setFullPlayback(false);
    setPlayingClips([]);
    setDraft({});
    seek.current = null;
  };
  const load = useCallback(
    async (exportId?: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const next = await canvasRequest<DirectorQualityState>(
          `${endpoint}${exportId ? `?exportId=${encodeURIComponent(exportId)}` : ''}`
        );
        setState(next);
        setStale(false);
        resetViewing();
        const viewed = next.exportId
          ? await canvasRequest<{
              export: DirectorExport;
              shareUrl?: string | null;
            }>(`/api/director/exports/${next.exportId}`)
          : null;
        setMedia(viewed);
        if (viewed && !['done', 'failed'].includes(viewed.export.status))
          setPendingExport(viewed.export.id);
        if (!exportId) {
          const latest = await canvasRequest<{ export: DirectorExport | null }>(
            `/api/director/stories/${board.story.id}/export`
          );
          if (
            latest.export &&
            !['done', 'failed'].includes(latest.export.status)
          )
            setPendingExport(latest.export.id);
        }
        setReadError(null);
      } catch (cause) {
        setReadError(
          cause instanceof Error
            ? cause.message
            : 'Could not load the preview and review.'
        );
      } finally {
        setLoading(false);
      }
    },
    [endpoint, board.story.id]
  );
  useEffect(() => {
    if (open) {
      setNotice(null);
      setPendingExport(null);
      void load(candidateExportId);
    }
  }, [open, candidateExportId, load]);
  useEffect(() => {
    if (!open || !pendingExport) return;
    const timer = setInterval(() => {
      void canvasRequest<{ export: DirectorExport; shareUrl?: string | null }>(
        `/api/director/exports/${pendingExport}`
      )
        .then((next) => {
          setReadError(null);
          if (next.export.status === 'done') {
            setPendingExport(null);
            setMedia(next);
            void load(pendingExport);
            onChanged?.();
          } else if (next.export.status === 'failed') {
            setPendingExport(null);
            setError(next.export.error || 'Rendering failed.');
          }
        })
        .catch((cause) =>
          setReadError(
            cause instanceof Error
              ? cause.message
              : 'Could not read render status.'
          )
        );
    }, 2000);
    return () => clearInterval(timer);
  }, [open, pendingExport, load, onChanged]);
  const change = (clipId: string, patch: Partial<ShotDraft>) =>
    setDraft((current) => ({
      ...current,
      [clipId]: { ...(current[clipId] ?? emptyShot()), ...patch },
    }));
  const guard = (action: () => void) =>
    dirty ? setDiscard(() => action) : action();
  const render = async (purpose: 'preview' | 'final') => {
    if (busy || pendingExport) return;
    const slot = `quality-render:${purpose}`;
    const requestKey = studioRequestKey(board.story.id, slot);
    let body = renderBodies.current.get(requestKey);
    if (!body) {
      try {
        const saved = sessionStorage.getItem(`studio:render:${requestKey}`);
        if (saved) body = JSON.parse(saved);
      } catch {
        /* In-memory recovery still works. */
      }
    }
    body ??= {
      ...(state?.renderSettings ?? {
        resolution: '720p',
        fps: 30,
        aspectRatio: board.story.aspectRatio || '16:9',
        endCard: false,
        nextEpisodeTeaser: false,
      }),
      purpose,
      requestKey,
    };
    renderBodies.current.set(requestKey, body);
    try {
      sessionStorage.setItem(
        `studio:render:${requestKey}`,
        JSON.stringify(body)
      );
    } catch {
      /* Optional persistent recovery. */
    }
    setBusy(true);
    setError(null);
    try {
      const next = await canvasRequest<{ exportId: string }>(
        `/api/director/stories/${board.story.id}/export`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      setPendingExport(next.exportId);
      setNotice(
        `${purpose === 'preview' ? 'Preview' : 'Final export'} queued. Rendering continues after you close this page.`
      );
      renderBodies.current.delete(requestKey);
      clearStudioRequestKey(board.story.id, slot);
      try {
        sessionStorage.removeItem(`studio:render:${requestKey}`);
      } catch {
        /* Optional persistent recovery. */
      }
    } catch (cause) {
      if (
        purpose === 'final' &&
        cause instanceof CanvasRequestError &&
        cause.status === 409 &&
        (cause.message.startsWith('Final export requires playback approval') ||
          cause.message ===
            'The approved preview is unavailable or no longer matches its frozen review.')
      ) {
        // The approval gate rejects before writing an export receipt. A new
        // approved preview can therefore use a new key and its new settings.
        renderBodies.current.delete(requestKey);
        clearStudioRequestKey(board.story.id, slot);
        try {
          sessionStorage.removeItem(`studio:render:${requestKey}`);
        } catch {
          /* Optional persistent recovery. */
        }
        setStale(true);
      }
      setError(
        cause instanceof Error ? cause.message : 'Could not start render.'
      );
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (
      !state?.exportId ||
      !state.fingerprint ||
      !played ||
      !fullPlayback ||
      stale
    )
      return;
    const payload = DirectorQualityReviewInput.safeParse({
      exportId: state.exportId,
      expectedFingerprint: state.fingerprint,
      playbackConfirmed: fullPlayback,
      shots: state.shots.map((shot) => ({
        clipId: shot.clipId,
        shotId: shot.shotId,
        versionId: shot.versionId,
        checkpointsMs: draft[shot.clipId]?.checkpoints,
        fullPlaybackConfirmed: draft[shot.clipId]?.full,
        checks: draft[shot.clipId]?.checks,
      })),
    });
    if (!payload.success) {
      setError(
        'View the three checkpoints and full clip, then enter a result and observation for all eight checks in every shot. Unknown is allowed and keeps final export blocked.'
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await canvasRequest<DirectorQualityState>(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload.data),
      });
      setState(next);
      resetViewing();
      setNotice(`Review saved: ${next.status}.`);
      onChanged?.();
    } catch (cause) {
      if (cause instanceof CanvasRequestError && cause.status === 409)
        setStale(true);
      setError(
        cause instanceof Error ? cause.message : 'Review was not saved.'
      );
    } finally {
      setBusy(false);
    }
  };
  const allShots = board.scenes.flatMap((scene) => scene.shots);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy && !next) guard(() => onOpenChange(false));
      }}
    >
      <DialogContent className="flex max-h-[92dvh] max-w-[1100px] flex-col overflow-hidden border-white/15 bg-[#111214] text-white sm:max-w-[1100px]">
        <DialogTitle>{copy('Preview & quality review')}</DialogTitle>
        <DialogDescription className="text-white/60">
          {copy(
            'Render a preview, watch each shot, then record what you observed. Final export requires current technical checks and a recorded playback or model audio/video review to pass.'
          )}
        </DialogDescription>
        <div className="min-h-0 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap gap-2">
            <button
              className={buttonClass}
              disabled={busy || !!pendingExport || loading}
              onClick={() => guard(() => void render('preview'))}
            >
              {copy('Render preview')}
            </button>
            <button
              className={buttonClass}
              disabled={busy || loading}
              onClick={() => guard(() => void load())}
            >
              {copy('Reload current cut')}
            </button>
            <button
              className={buttonClass}
              disabled={
                busy || !!pendingExport || !state?.finalGate.allowed || stale
              }
              onClick={() => void render('final')}
            >
              {copy('Final export')}
            </button>
            {media?.shareUrl ? (
              <a
                className={buttonClass}
                href={`/api/director/exports/${media.export.id}/download`}
              >
                {copy('Download viewed render')}
              </a>
            ) : null}
          </div>
          {pendingExport ? (
            <p role="status" className="text-xs text-white/60">
              {copy('Rendering ')}
              {pendingExport}…
            </p>
          ) : null}
          {state?.finalGate.reasons.length ? (
            <div className="rounded-lg border border-amber-200/20 p-3 text-xs">
              <strong>{copy('Final export is waiting for:')}</strong>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {state.finalGate.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          ) : state?.finalGate.allowed ? (
            <p className="text-xs text-emerald-200">
              {copy('Current preview passed its final-export checks.')}
            </p>
          ) : null}
          {loading ? (
            <p role="status" className="text-sm">
              {copy('Loading preview…')}
            </p>
          ) : null}
          {media ? (
            <p className="text-xs text-white/60">
              {copy('Viewing')}{' '}
              {media.export.purpose === 'final'
                ? 'final export'
                : 'review preview'}{' '}
              · {media.export.id}
            </p>
          ) : null}
          {media?.shareUrl ? (
            <video
              ref={video}
              controls
              src={media.shareUrl}
              className="max-h-[42vh] w-full rounded-lg bg-black"
              onPlay={() => setPlayed(true)}
              onTimeUpdate={() => {
                if (!video.current || video.current.paused) return;
                const now = video.current.currentTime * 1000;
                const current =
                  state?.shots
                    .filter((shot) => now >= shot.startMs && now < shot.endMs)
                    .map((shot) => shot.clipId) ?? [];
                if (current.length)
                  setPlayingClips((before) => [
                    ...new Set([...before, ...current]),
                  ]);
              }}
              onSeeked={() => {
                const pending = seek.current;
                if (
                  !pending ||
                  !video.current ||
                  Math.abs(video.current.currentTime * 1000 - pending.time) >
                    400
                )
                  return;
                const previous = draft[pending.clipId] ?? emptyShot();
                const checkpoints = [
                  ...previous.checkpoints,
                ] as ShotDraft['checkpoints'];
                checkpoints[pending.index] = Math.round(
                  video.current.currentTime * 1000
                );
                change(pending.clipId, { checkpoints });
                seek.current = null;
              }}
            />
          ) : (
            <p className="text-sm text-white/60">
              {state?.reason || 'A completed preview will appear here.'}
            </p>
          )}
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              disabled={!played || busy}
              checked={fullPlayback}
              onChange={(event) => setFullPlayback(event.target.checked)}
            />
            {copy('I watched the full preview with sound.')}
          </label>
          {state ? (
            <section className="rounded-xl border border-white/10 p-3">
              <h3 className="text-sm font-semibold">
                {copy('Technical checks')}
              </h3>
              <p className="mt-1 text-xs text-white/50">
                {copy(
                  'These checks do not certify visual identity, voice quality or lip sync.'
                )}
              </p>
              <ul className="mt-2 space-y-1 text-xs">
                {state.technical.map((check) => (
                  <li key={check.id}>
                    <strong>{check.result}</strong> · {check.id}: {check.notes}
                    {check.timeMs === undefined
                      ? ''
                      : ` @ ${(check.timeMs / 1000).toFixed(2)}s`}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {state?.shots.map((shot, index) => {
            const current = draft[shot.clipId] ?? emptyShot();
            return (
              <fieldset
                key={shot.clipId}
                disabled={busy || stale || !state.current || !media?.shareUrl}
                className="space-y-3 rounded-xl border border-white/10 p-3 disabled:opacity-50"
              >
                <legend className="px-1 text-sm font-semibold">
                  {allShots.find((item) => item.id === shot.shotId)?.title ||
                    (shot.shotId
                      ? `Shot ${index + 1}`
                      : `Asset clip ${index + 1}`)}
                </legend>
                <p className="text-[11px] text-white/50">
                  {(shot.startMs / 1000).toFixed(2)}–
                  {(shot.endMs / 1000).toFixed(2)}
                  {copy('s · Version')} {shot.versionId || 'unversioned media'}
                </p>
                <div className="flex gap-2">
                  {qualityCheckpointTimes(shot).map((time, point) => (
                    <button
                      key={point}
                      className={buttonClass}
                      onClick={() => {
                        if (video.current) {
                          video.current.pause();
                          seek.current = {
                            clipId: shot.clipId,
                            index: point,
                            time,
                          };
                          video.current.currentTime = time / 1000;
                        }
                      }}
                    >
                      {copy(['First', 'Middle', 'Last'][point])}{' '}
                      {copy(' frame')}
                      {current.checkpoints[point] === null ? '' : ' ✓'}
                    </button>
                  ))}
                  <button
                    className={buttonClass}
                    onClick={() => {
                      if (video.current) {
                        video.current.currentTime = shot.startMs / 1000;
                        void video.current
                          .play()
                          .catch(() =>
                            setError(
                              'Press Play in the video controls to begin playback.'
                            )
                          );
                      }
                    }}
                  >
                    {copy('Play from shot')}
                  </button>
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={current.full}
                    disabled={!playingClips.includes(shot.clipId)}
                    onChange={(event) =>
                      change(shot.clipId, { full: event.target.checked })
                    }
                  />
                  {copy('I watched this entire shot with sound.')}
                </label>
                <div className="grid gap-3 md:grid-cols-2">
                  {CHECKS.map(([key, label]) => (
                    <label key={key} className="text-xs">
                      {copy(label)}
                      <select
                        aria-label={`Clip ${index + 1} ${copy(label)} result`}
                        className={inputClass}
                        value={current.checks[key].result}
                        onChange={(event) =>
                          change(shot.clipId, {
                            checks: {
                              ...current.checks,
                              [key]: {
                                ...current.checks[key],
                                result: event.target
                                  .value as ChecksDraft[typeof key]['result'],
                              },
                            },
                          })
                        }
                      >
                        <option value="">{copy('Choose observation')}</option>
                        <option value="pass">{copy('Pass')}</option>
                        <option value="fail">{copy('Fail')}</option>
                        <option value="unknown">
                          {copy('Unknown / cannot assess')}
                        </option>
                      </select>
                      <textarea
                        aria-label={`Clip ${index + 1} ${copy(label)} notes`}
                        className={`${inputClass} mt-1`}
                        rows={2}
                        maxLength={2000}
                        placeholder={copy(
                          'Describe what you saw or heard, with a time when useful.'
                        )}
                        value={current.checks[key].notes}
                        onChange={(event) =>
                          change(shot.clipId, {
                            checks: {
                              ...current.checks,
                              [key]: {
                                ...current.checks[key],
                                notes: event.target.value,
                              },
                            },
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
          <button
            className={buttonClass}
            disabled={
              busy ||
              !played ||
              !fullPlayback ||
              !state?.current ||
              stale ||
              !state.shots.length
            }
            onClick={() => void save()}
          >
            {copy('Save observed review')}
          </button>
          {state?.history.length ? (
            <details className="rounded-xl border border-white/10 p-3">
              <summary className="text-sm">
                {copy('Review history (')}
                {state.history.length})
              </summary>
              <ul className="mt-2 space-y-3 text-xs">
                {state.history.map((review) => (
                  <li key={review.id}>
                    <div className="flex items-center justify-between">
                      <span>
                        {new Date(review.reviewedAt).toLocaleString()} ·{' '}
                        {review.status}
                        {' · '}
                        {review.reviewMethod === 'model_audio_video'
                          ? 'Model audio/video review'
                          : copy('Human playback review')}
                      </span>
                      <button
                        className={buttonClass}
                        onClick={() => guard(() => void load(review.exportId))}
                      >
                        {copy('View this candidate')}
                      </button>
                    </div>
                    <p className="mt-1 break-all text-white/50">
                      {copy('Fingerprint ')}
                      {review.fingerprint}
                    </p>
                    {review.modelEvidence ? (
                      <ul className="mt-1 space-y-1">
                        {review.modelEvidence.reports.map((report) => (
                          <li key={report.requestId}>
                            <a
                              href={report.receiptUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="underline"
                            >
                              {report.model}: {report.verdict}
                            </a>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <details className="mt-1">
                      <summary>{copy('Recorded observations')}</summary>
                      {review.shots.map((shot) => (
                        <div key={shot.clipId ?? shot.shotId} className="mt-2">
                          <strong>
                            {allShots.find((item) => item.id === shot.shotId)
                              ?.title || `Asset clip ${shot.clipId}`}
                          </strong>
                          <ul>
                            {CHECKS.map(([key, label]) => (
                              <li key={key}>
                                {copy(label)}: {shot.checks[key].result} —{' '}
                                {shot.checks[key].notes}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </details>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {notice ? (
            <p role="status" className="text-xs text-emerald-200">
              {copy(notice)}
            </p>
          ) : null}
          {error || readError ? (
            <p role="alert" className="text-xs text-amber-200">
              {error || readError}
            </p>
          ) : null}
        </div>
        {discard ? (
          <div
            role="alertdialog"
            aria-label={copy('Discard review draft')}
            className="rounded-lg border border-amber-200/30 p-3 text-xs"
          >
            <p>{copy('Discard the unsaved viewing observations?')}</p>
            <div className="mt-2 flex gap-2">
              <button
                className={buttonClass}
                onClick={() => {
                  const action = discard;
                  setDiscard(null);
                  resetViewing();
                  action();
                }}
              >
                {copy('Discard observations')}
              </button>
              <button className={buttonClass} onClick={() => setDiscard(null)}>
                {copy('Keep reviewing')}
              </button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
