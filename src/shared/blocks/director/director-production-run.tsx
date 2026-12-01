'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Play, Square } from 'lucide-react';

import { useStudioCopy } from '@/shared/blocks/studio/studio-copy';
import { StudioDialogueEditor } from '@/shared/blocks/studio/studio-dialogue-editor';
import { StudioEpisodePreparation } from '@/shared/blocks/studio/studio-episode-preparation';
import { StudioFrameCrop } from '@/shared/blocks/studio/studio-frame-crop';
import { StudioProductionStep } from '@/shared/blocks/studio/studio-production-step';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import type { DirectorBoard } from '@/shared/contracts/director';
import type { DialogueSnapshot } from '@/shared/contracts/director-dialogue';
import { directorDefaultModel } from '@/shared/contracts/director-model-policy';
import type { DirectorProductionPreflight } from '@/shared/contracts/director-production-preflight';
import {
  PRODUCTION_ACTIVE,
  type ProductionRework,
  type ProductionSnapshot,
  type ProductionStart,
} from '@/shared/contracts/director-production-run';
import {
  isUserSignalLive,
  onUserSignal,
} from '@/shared/lib/user-signal-socket';
import {
  chooseProductionResolution,
  matchResolution,
} from '@/shared/models/video-resolution';

import type { DirectorGenerationCatalog } from './director-action-panel';

const labels: Record<string, string> = {
  frame: 'Starting frame',
  frame_review: 'Review frame',
  video: 'Video',
  video_review: 'Review video',
  dialogue: 'Record dialogue',
  dialogue_review: 'Listen and review voice',
  dialogue_placement: 'Place complete dialogue',
  lipsync: 'Synchronize lips',
  lipsync_review: 'Review lip sync',
  schedule: 'Fit shots to measured dialogue',
  composition: 'Assemble episode',
  preview: 'Render review copy',
  quality_review: 'Review complete film',
  final_export: 'Deliver final film',
  pending: 'Waiting for an earlier step',
  ready: 'Ready',
  waiting_external: 'Generating',
  waiting_review: 'Ready for review',
  succeeded: 'Complete',
  failed: 'Failed',
  cancelled: 'Cancelled',
  stale: 'Specification changed',
  running: 'Producing',
  paused: 'Paused',
};

/** The browser observes and makes creative choices; it never advances the run. */
export function DirectorProductionRun({
  board,
  catalog,
  onChanged,
  onActiveChange,
  entities,
  onQualityReview,
}: {
  board: DirectorBoard;
  catalog: DirectorGenerationCatalog;
  onChanged?: () => void;
  onActiveChange?: (active: boolean) => void;
  entities?: CreativeEntity[];
  onQualityReview?: (exportId?: string) => void;
}) {
  const copy = useStudioCopy();
  const endpoint = `/api/director/stories/${board.story.id}/production`;
  const [preparingEpisode, setPreparingEpisode] = useState(false);
  const [snapshot, setSnapshot] = useState<ProductionSnapshot | null>(null);
  const [models, setModels] = useState<Array<{ slug: string; name: string }>>(
    []
  );
  const [imageModel, setImageModel] = useState('');
  const [videoModel, setVideoModel] = useState(
    directorDefaultModel(catalog.i2v, 'video')?.slug ?? ''
  );
  const [resolution, setResolution] = useState('720p');
  const [dialogue, setDialogue] = useState<DialogueSnapshot | null>(null);
  const [includeMedia, setIncludeMedia] = useState(false);
  const [subtitles, setSubtitles] = useState(true);
  const [automaticReview, setAutomaticReview] = useState(true);
  const reviewBudget = 10;
  const [reuseSelected, setReuseSelected] = useState(true);
  const [maxCandidates, setMaxCandidates] = useState(2);
  const [lipsyncModels, setLipsyncModels] = useState<
    Array<{ slug: string; name: string }>
  >([]);
  const [lipsyncModel, setLipsyncModel] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [rework, setRework] = useState<{
    step: ProductionSnapshot['steps'][number];
    scope: ProductionRework['scope'];
  } | null>(null);
  const [reworkBudget, setReworkBudget] = useState(2000);
  const [reworkReason, setReworkReason] = useState('');
  const [reworkImageModel, setReworkImageModel] = useState('');
  const [cropSource, setCropSource] = useState<{
    versionId: string;
    url: string;
  } | null>(null);
  const [repairSource, setRepairSource] = useState<{
    versionId: string;
    url: string;
  } | null>(null);
  const [preparedCrop, setPreparedCrop] = useState<
    ProductionRework['frameCrop'] | null
  >(null);
  const [allowAdditionalCandidate, setAllowAdditionalCandidate] =
    useState(false);
  const [busy, setBusy] = useState(false);
  const [preflighting, setPreflighting] = useState(false);
  const [preflightReport, setPreflightReport] =
    useState<DirectorProductionPreflight | null>(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const error = mutationError ?? readError;
  const requestKey = useRef<string | null>(null);
  const frozenStart = useRef<ProductionStart | null>(null);
  const frozenRework = useRef<ProductionRework | null>(null);
  const [uncertainStart, setUncertainStart] = useState(false);
  const [uncertainRework, setUncertainRework] = useState(false);
  const shots = board.scenes.flatMap((scene) => scene.shots);
  const [selection, setSelection] = useState<string[] | null>(null);
  const selected = selection ?? shots.map((shot) => shot.id);
  const video = catalog.i2v.find((model) => model.slug === videoModel);
  const selectedKey = selected.join('|');
  const preflightInputKey = useMemo(
    () =>
      JSON.stringify({
        shotIds: [...selected].sort(),
        imageModel,
        videoModel,
        resolution,
        automaticReview,
        reviewBudget,
        maxCandidates,
        reuseSelected,
        includeMedia,
        dialogueRevision: dialogue?.revision ?? null,
        lipsyncModel,
        subtitles,
      }),
    // selectedKey is the stable projection of the selected array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      selectedKey,
      imageModel,
      videoModel,
      resolution,
      automaticReview,
      reviewBudget,
      maxCandidates,
      reuseSelected,
      includeMedia,
      dialogue?.revision,
      lipsyncModel,
      subtitles,
    ]
  );
  const preflightKeyRef = useRef(preflightInputKey);
  const preflightSeq = useRef(0);
  const preflightInFlightRef = useRef<number | null>(null);
  useEffect(() => {
    preflightKeyRef.current = preflightInputKey;
    preflightSeq.current += 1;
    // Invalidation releases the old request's loading state. Its eventual
    // completion/rejection is ignored by seq/key, and its finally must not
    // clear a newer request because inFlight no longer points at it.
    preflightInFlightRef.current = null;
    setPreflighting(false);
    setPreflightReport(null);
    setPreflightError(null);
  }, [preflightInputKey]);
  const active =
    preparingEpisode ||
    (!!snapshot &&
      (PRODUCTION_ACTIVE as readonly string[]).includes(snapshot.run.status));
  useEffect(() => onActiveChange?.(active), [active, onActiveChange]);
  const refresh = useCallback(async () => {
    const response = await fetch(endpoint, { cache: 'no-store' });
    const body = await response.json();
    if (!body.success)
      throw new Error(body.error?.message ?? 'Unable to load production.');
    setSnapshot(body.data);
    setReadError(null);
  }, [endpoint]);
  useEffect(() => {
    let alive = true;
    let lastLoadAt = 0;
    const load = () => {
      lastLoadAt = Date.now();
      if (alive)
        void refresh().catch((error) => {
          if (alive) setReadError(error.message);
        });
    };
    load();
    /* 用户信号通道开着时,每一棒推进都有 `production` 信号送达(见下方
       订阅),5s 轮询降为 30s 兜底。 */
    const timer = setInterval(() => {
      if (isUserSignalLive() && Date.now() - lastLoadAt < 30_000) return;
      load();
    }, 5000);
    const storyId = board.story.id;
    let signalTimer: ReturnType<typeof setTimeout> | null = null;
    const offSignal = onUserSignal(
      (detail) => {
        if (
          detail.kind === 'signal' &&
          detail.signal.storyId &&
          detail.signal.storyId !== storyId
        ) {
          return;
        }
        if (signalTimer) return;
        signalTimer = setTimeout(() => {
          signalTimer = null;
          load();
        }, 300);
      },
      ['production']
    );
    void fetch(`${endpoint}?catalog=1`)
      .then((response) => response.json())
      .then((body) => {
        if (alive && body.success) {
          setModels(body.data);
          setImageModel(
            (value) =>
              value || directorDefaultModel(body.data, 'image')?.slug || ''
          );
        }
      })
      .catch(() => undefined);
    void fetch(`${endpoint}?catalog=media`)
      .then((response) => response.json())
      .then((body) => {
        if (alive && body.success) {
          const choices = body.data?.lipsyncModels ?? [];
          setLipsyncModels(choices);
          setLipsyncModel((value) => value || choices[0]?.slug || '');
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      clearInterval(timer);
      offSignal();
      if (signalTimer) clearTimeout(signalTimer);
    };
  }, [endpoint, refresh, board.story.id]);
  async function send(
    method: 'POST' | 'PATCH',
    body: unknown,
    path = endpoint
  ) {
    setBusy(true);
    setMutationError(null);
    try {
      const response = await fetch(path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await response.json();
      if (!payload.success) {
        if (
          method === 'POST' &&
          response.status >= 400 &&
          response.status < 500
        ) {
          if (path === endpoint) {
            frozenStart.current = null;
            requestKey.current = null;
            setUncertainStart(false);
            try {
              sessionStorage.removeItem(
                `director:production:start:${board.story.id}`
              );
            } catch {
              /* Optional browser recovery. */
            }
          } else {
            frozenRework.current = null;
            setUncertainRework(false);
            try {
              sessionStorage.removeItem(
                `director:production:rework:${board.story.id}`
              );
            } catch {
              /* Optional browser recovery. */
            }
          }
        }
        throw new Error(
          payload.error?.message ??
            payload.message ??
            'Production could not be updated.'
        );
      }
      setSnapshot(payload.data);
      onChanged?.();
      if (method === 'POST') {
        if (path === endpoint) {
          requestKey.current = null;
          frozenStart.current = null;
          setUncertainStart(false);
          try {
            sessionStorage.removeItem(
              `director:production:start:${board.story.id}`
            );
          } catch {
            /* Optional browser recovery. */
          }
        } else {
          frozenRework.current = null;
          setUncertainRework(false);
          setRework(null);
          try {
            sessionStorage.removeItem(
              `director:production:rework:${board.story.id}`
            );
          } catch {
            /* Optional browser recovery. */
          }
        }
      }
    } catch (error) {
      setMutationError(
        error instanceof Error
          ? error.message
          : 'Production could not be updated.'
      );
    } finally {
      setBusy(false);
    }
  }
  function productionStartBody(): ProductionStart {
    requestKey.current ??= crypto.randomUUID();
    return (
      frozenStart.current ?? {
        requestKey: requestKey.current,
        shotIds: selected,
        imageModelSlug: imageModel,
        videoModelSlug: videoModel,
        resolution:
          chooseProductionResolution(video?.resolutions ?? [], resolution) ??
          resolution,
        ...(automaticReview
          ? {
              autoReview: {
                budgetUsd: reviewBudget,
                maxReworksPerStage: Math.min(2, maxCandidates - 1),
              },
            }
          : {}),
        reuseSelected,
        maxCandidates,
        ...(includeMedia && dialogue
          ? {
              media: {
                dialogueRevision: dialogue.revision,
                lipsyncModelSlug: lipsyncModel,
                subtitles,
              },
            }
          : {}),
      }
    );
  }
  async function runPreflight() {
    const key = preflightInputKey;
    const seq = ++preflightSeq.current;
    preflightInFlightRef.current = seq;
    setPreflighting(true);
    setPreflightError(null);
    try {
      const response = await fetch(`${endpoint}/preflight`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(productionStartBody()),
      });
      const payload = await response.json();
      if (seq !== preflightSeq.current || key !== preflightKeyRef.current)
        return;
      if (!payload.success)
        throw new Error(
          payload.error?.message ?? 'Unable to preflight production.'
        );
      setPreflightReport(payload.data as DirectorProductionPreflight);
    } catch (error) {
      if (seq !== preflightSeq.current || key !== preflightKeyRef.current)
        return;
      setPreflightError(
        error instanceof Error ? error.message : 'Unable to preflight.'
      );
    } finally {
      // Only the request that still owns the loading state may clear it.
      if (preflightInFlightRef.current === seq) {
        preflightInFlightRef.current = null;
        setPreflighting(false);
      }
    }
  }
  function start() {
    const body = productionStartBody();
    frozenStart.current = body;
    setUncertainStart(true);
    try {
      sessionStorage.setItem(
        `director:production:start:${board.story.id}`,
        JSON.stringify(body)
      );
    } catch {
      /* Retain in-memory recovery. */
    }
    void send('POST', body);
  }
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(
        `director:production:start:${board.story.id}`
      );
      if (saved) {
        frozenStart.current = JSON.parse(saved) as ProductionStart;
        setUncertainStart(true);
      }
      const savedRework = sessionStorage.getItem(
        `director:production:rework:${board.story.id}`
      );
      if (savedRework) {
        frozenRework.current = JSON.parse(savedRework) as ProductionRework;
        setUncertainRework(true);
      }
    } catch {
      /* Optional browser recovery. */
    }
  }, [board.story.id]);
  const applyRework = () => {
    if (!snapshot || !rework) return;
    if (cropSource && !preparedCrop) return;
    frozenRework.current ??= {
      runId: snapshot.run.id,
      stepId: rework.step.id,
      requestKey: crypto.randomUUID(),
      scope: rework.scope,
      ...(snapshot?.run.fundingMode !== 'balance'
        ? { budgetLimit: reworkBudget }
        : {}),
      reason: reworkReason.trim(),
      ...(allowAdditionalCandidate ? { allowAdditionalCandidate: true } : {}),
      ...(rework.scope === 'frame' && reworkImageModel
        ? { imageModelSlug: reworkImageModel }
        : {}),
      ...(preparedCrop ? { frameCrop: preparedCrop } : {}),
      ...(repairSource ? { frameRepairVersionId: repairSource.versionId } : {}),
    };
    setUncertainRework(true);
    try {
      sessionStorage.setItem(
        `director:production:rework:${board.story.id}`,
        JSON.stringify(frozenRework.current)
      );
    } catch {
      /* Retain in-memory recovery. */
    }
    void send('POST', frozenRework.current, `${endpoint}/rework`);
  };
  const control = (
    action:
      | 'cancel'
      | 'resume'
      | 'select'
      | 'reassess'
      | 'recover_receipts'
      | 'pause_reworks',
    stepId?: string
  ) =>
    snapshot &&
    send('PATCH', {
      runId: snapshot.run.id,
      action,
      ...(stepId ? { stepId } : {}),
    });
  return (
    <>
      <StudioEpisodePreparation
        storyId={board.story.id}
        onChanged={onChanged}
        onPreparationActiveChange={setPreparingEpisode}
      />
      {entities ? (
        <StudioDialogueEditor
          board={board}
          entities={entities}
          onSaved={setDialogue}
        />
      ) : null}
      <section
        aria-label={copy('Shot production')}
        className="mb-5 rounded-2xl border border-white/15 bg-white/[0.03] p-4 text-white"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{copy('Shot production')}</h2>
          <span className="text-xs text-white/60">
            {preparingEpisode
              ? copy('Episode preparation')
              : snapshot
                ? copy(labels[snapshot.run.status] ?? snapshot.run.status)
                : copy('Ready to create')}
          </span>
        </div>
        <p className="mt-2 text-xs leading-5 text-white/60">
          {copy(
            'Use saved character and shot specifications. Review each starting frame, then generate and review its video. Approved work continues when you close this page.'
          )}
        </p>
        {!active && (
          <fieldset
            disabled={uncertainStart || uncertainRework || busy}
            className="mt-4 space-y-3 disabled:opacity-60"
          >
            <div className="flex flex-wrap gap-2">
              {shots.map((shot, index) => (
                <label
                  key={shot.id}
                  className="flex items-center gap-1 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(shot.id)}
                    onChange={(event) => {
                      requestKey.current = null;
                      setSelection(
                        event.target.checked
                          ? [...selected, shot.id]
                          : selected.filter((id) => id !== shot.id)
                      );
                    }}
                  />{' '}
                  {shot.title || `${copy('Shot')} ${index + 1}`}
                </label>
              ))}
            </div>
            <label className="block text-xs">
              {copy('Frame model')}
              <select
                aria-label={copy('Frame model')}
                value={imageModel}
                onChange={(event) => {
                  requestKey.current = null;
                  setImageModel(event.target.value);
                }}
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
              >
                {!imageModel && (
                  <option value="">
                    {copy('Flagship image model unavailable')}
                  </option>
                )}
                {models.map((model) => (
                  <option key={model.slug} value={model.slug}>
                    {model.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs">
              {copy('Video model')}
              <select
                aria-label={copy('Video model')}
                value={videoModel}
                onChange={(event) => {
                  requestKey.current = null;
                  setVideoModel(event.target.value);
                  const next = catalog.i2v.find(
                    (model) => model.slug === event.target.value
                  );
                  // Never fall through to the endpoint default (H3 was 2K).
                  setResolution(
                    chooseProductionResolution(
                      next?.resolutions ?? [],
                      resolution
                    ) ?? resolution
                  );
                }}
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
              >
                {!videoModel && (
                  <option value="">
                    {copy('Flagship video model unavailable')}
                  </option>
                )}
                {catalog.i2v.map((model) => (
                  <option key={model.slug} value={model.slug}>
                    {model.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs">
                {copy('Resolution')}
                <select
                  aria-label={copy('Production resolution')}
                  value={
                    matchResolution(video?.resolutions ?? [], resolution) ??
                    chooseProductionResolution(
                      video?.resolutions ?? [],
                      resolution
                    )
                  }
                  onChange={(event) => {
                    requestKey.current = null;
                    setResolution(event.target.value);
                  }}
                  className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
                >
                  {video?.resolutions.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={reuseSelected}
                onChange={(event) => setReuseSelected(event.target.checked)}
              />
              {copy('Reuse selected frames and videos when their inputs match')}
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={automaticReview}
                onChange={(event) => setAutomaticReview(event.target.checked)}
              />
              {copy(
                'Review sound, lip sync and character consistency automatically'
              )}
            </label>

            <label className="block text-xs">
              {copy('Maximum paid candidates per step')}
              <select
                aria-label={copy('Maximum candidates')}
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
                value={maxCandidates}
                onChange={(event) =>
                  setMaxCandidates(Number(event.target.value))
                }
              >
                {[1, 2, 3, 4, 5].map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
            </label>
            {entities ? (
              <div className="space-y-2 rounded-xl border border-white/10 p-3">
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={includeMedia}
                    onChange={(event) => setIncludeMedia(event.target.checked)}
                  />
                  {copy(
                    'Include dialogue, lip sync, quality review and final render'
                  )}
                </label>
                {includeMedia ? (
                  <>
                    <p className="text-xs text-white/60">
                      {copy('Saved dialogue revision')}{' '}
                      {dialogue?.revision ?? copy('not loaded')} ·{' '}
                      {dialogue?.lines.length ?? 0}{' '}
                      {copy(' lines. Save dialogue changes before starting.')}
                    </p>
                    <label className="block text-xs">
                      {copy('Lip sync model')}
                      <select
                        aria-label={copy('Production lip sync model')}
                        value={lipsyncModel}
                        onChange={(event) =>
                          setLipsyncModel(event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
                      >
                        {lipsyncModels.map((model) => (
                          <option key={model.slug} value={model.slug}>
                            {model.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={subtitles}
                        onChange={(event) => setSubtitles(event.target.checked)}
                      />
                      {copy('Include saved subtitles')}
                    </label>
                  </>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={start}
                disabled={
                  busy ||
                  !selected.length ||
                  !imageModel ||
                  !videoModel ||
                  (includeMedia && (!dialogue || !lipsyncModel))
                }
                className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black disabled:opacity-40"
              >
                {busy ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Play size={14} />
                )}{' '}
                {copy('Produce selected shots')}
              </button>
              <button
                onClick={() => void runPreflight()}
                disabled={
                  preflighting ||
                  busy ||
                  !selected.length ||
                  !imageModel ||
                  !videoModel
                }
                className="flex items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
              >
                {preflighting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : null}
                {copy('Check readiness & quote')}
              </button>
            </div>
            {preflightError ? (
              <p className="mt-2 text-xs text-red-300">
                {copy(preflightError)}
              </p>
            ) : null}
            {preflightReport ? (
              <div className="mt-3 rounded-lg border border-white/15 p-3 text-xs">
                <p className="font-semibold text-white">
                  {preflightReport.ok
                    ? copy('Ready to produce')
                    : copy('Not ready')}
                  {preflightReport.model
                    ? ` · ${preflightReport.model.name}`
                    : ''}
                  {preflightReport.resolution
                    ? ` · ${preflightReport.resolution}`
                    : ''}
                  {preflightReport.dimensions
                    ? ` · ${preflightReport.dimensions.width}×${preflightReport.dimensions.height}`
                    : ''}
                </p>
                <p className="mt-1 text-white/70">
                  {[
                    preflightReport.route
                      ? preflightReport.nativeMinimaxH3
                        ? copy('native MiniMax-H3 route')
                        : copy('verified video route')
                      : copy('route unavailable'),
                    preflightReport.costs.totalKnownCredits !== null
                      ? `${preflightReport.costs.totalKnownCredits} ${copy('known credits')}${preflightReport.costs.complete ? '' : ` (${copy('partial')})`}`
                      : copy('cost partially unknown'),
                    preflightReport.costs.reviewBudgetUsd !== null
                      ? `${copy('review ceiling')} $${preflightReport.costs.reviewBudgetUsd}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {preflightReport.shots.some((shot) => !shot.frameReady) ? (
                  <p className="mt-1 text-amber-200">
                    {
                      preflightReport.shots.filter((shot) => !shot.frameReady)
                        .length
                    }{' '}
                    {copy(
                      'shot(s) still need a ready starting frame or reference.'
                    )}
                  </p>
                ) : null}
                {preflightReport.lipsyncNative768 === 'unverified' ? (
                  <p className="mt-1 text-amber-200">
                    {copy(
                      'Native 768 lip-sync output is unverified; a result below the 768 short edge is rejected before acceptance.'
                    )}
                  </p>
                ) : null}
                {preflightReport.issues.length > 0 ? (
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-amber-200">
                    {preflightReport.issues.map((issue, index) => (
                      <li key={`${issue.code}:${issue.shotId ?? index}`}>
                        {copy(issue.message)}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {preflightReport.costs.notes.length > 0 ? (
                  <p className="mt-2 text-white/50">
                    {preflightReport.costs.notes.map(copy).join(' ')}
                  </p>
                ) : null}
              </div>
            ) : null}
          </fieldset>
        )}
        {uncertainStart ? (
          <div className="mt-3 rounded-lg border border-amber-200/25 p-3 text-xs">
            <p>
              {copy(
                'The start request is awaiting confirmation. Recover the same request before starting another production.'
              )}
            </p>
            <button
              disabled={busy}
              onClick={start}
              className="mt-2 rounded-full border border-white/20 px-3 py-2"
            >
              {copy('Recover production request')}
            </button>
          </div>
        ) : null}
        {snapshot && !preparingEpisode && (
          <>
            <p className="mt-3 text-xs text-white/60">
              {snapshot.run.committedCredits}{' '}
              {copy(
                ' credits used or reserved. Cancelling stops future steps. Already accepted jobs still finish and settle normally; their results stay in shot history.'
              )}
            </p>
            {snapshot.run.fundingMode === 'capped' &&
              snapshot.run.reviewBudgetUsd !== undefined && (
                <p className="text-xs text-white/60">
                  {copy('Model review: $')}
                  {(snapshot.run.reviewCommittedUsd ?? 0).toFixed(4)} / $
                  {snapshot.run.reviewBudgetUsd.toFixed(2)}{' '}
                  {copy(' committed, including outstanding reservations.')}
                </p>
              )}
            {snapshot.run.awaitingCredits && (
              <div
                role="status"
                className="my-3 rounded-lg border border-amber-300/30 p-3 text-sm"
              >
                <p>
                  {copy(
                    'Not enough credits. Your characters, voices and completed shots are saved. Buy credits to continue automatically at the same quality.'
                  )}
                </p>
                <a
                  href="/pricing"
                  className="mt-2 inline-block rounded-full bg-white px-4 py-2 text-black"
                >
                  {copy('Buy credits')}
                </a>
              </div>
            )}
            {snapshot.run.autoReworksPerStage !== undefined ? (
              snapshot.run.autoReworksPerStage === 0 ? (
                <p className="text-xs text-white/60">
                  {copy(
                    'Automatic paid reworks paused. First attempts and reviews continue; corrections use explicit scoped rework.'
                  )}
                </p>
              ) : (
                <button
                  disabled={busy || uncertainRework}
                  onClick={() => void control('pause_reworks')}
                  className="rounded-full border border-white/20 px-3 py-2 text-xs"
                >
                  {copy('Pause automatic rework')}
                </button>
              )
            ) : null}
            <button
              className="mt-3 text-xs text-white/60 underline"
              onClick={() => setShowHistory(!showHistory)}
            >
              {showHistory
                ? copy('Hide completed steps')
                : copy('Show all steps and history')}
            </button>
            <ol className="mt-3 space-y-2">
              {snapshot.steps
                .filter(
                  (step) =>
                    showHistory ||
                    [
                      'waiting_review',
                      'failed',
                      'stale',
                      'waiting_external',
                    ].includes(step.status)
                )
                .map((step) => (
                  <StudioProductionStep
                    key={step.id}
                    step={step}
                    board={board}
                    dialogue={dialogue}
                    busy={busy || uncertainStart || uncertainRework}
                    onSelect={(id) => void control('select', id)}
                    onQualityReview={onQualityReview}
                    onRepair={(step) => {
                      const url =
                        step.output?.type === 'shot_version'
                          ? step.output.url
                          : step.resultUrl;
                      if (!url || !step.resultVersionId) return;
                      setCropSource(null);
                      setPreparedCrop(null);
                      setRepairSource({ versionId: step.resultVersionId, url });
                      setRework({ step, scope: 'frame' });
                      setReworkReason('');
                      setReworkImageModel('');
                      setAllowAdditionalCandidate(false);
                      setReworkBudget(snapshot.run.budgetLimit);
                    }}
                    onCrop={(step) => {
                      setRepairSource(null);
                      const url =
                        step.output?.type === 'shot_version'
                          ? step.output.url
                          : step.resultUrl;
                      if (!url || !step.resultVersionId) return;
                      setRework({ step, scope: 'frame' });
                      setReworkReason(
                        'Reframe the saved image without another image generation.'
                      );
                      setReworkImageModel('');
                      setAllowAdditionalCandidate(false);
                      setReworkBudget(snapshot.run.budgetLimit);
                      setPreparedCrop(null);
                      setCropSource({ versionId: step.resultVersionId, url });
                    }}
                    onRework={(step, scope) => {
                      setRepairSource(null);
                      setCropSource(null);
                      setPreparedCrop(null);
                      setRework({ step, scope });
                      setReworkReason('');
                      setReworkImageModel('');
                      setAllowAdditionalCandidate(false);
                      setReworkBudget(snapshot.run.budgetLimit);
                    }}
                  />
                ))}
            </ol>
            {active && (
              <div className="mt-3 flex gap-3">
                {snapshot.run.status === 'paused' && (
                  <button
                    disabled={busy}
                    onClick={() => void control('resume')}
                    className="rounded-full border border-white/20 px-3 py-2 text-xs"
                  >
                    {copy('Resume saved run')}
                  </button>
                )}
                {snapshot.run.status === 'paused' && (
                  <button
                    disabled={busy}
                    onClick={() => void control('recover_receipts')}
                    title={copy(
                      'Read stored responses and reconcile their costs while keeping production paused. No new model or media generation.'
                    )}
                    className="rounded-full border border-white/20 px-3 py-2 text-xs"
                  >
                    {copy('Recover saved receipts only')}
                  </button>
                )}
                {snapshot.run.status === 'paused' &&
                  snapshot.steps.some(
                    (step) =>
                      step.status === 'failed' && step.stage.endsWith('_review')
                  ) && (
                    <button
                      disabled={busy}
                      onClick={() => void control('reassess')}
                      className="rounded-full border border-white/20 px-3 py-2 text-xs"
                    >
                      {copy('Reassess saved review evidence')}
                    </button>
                  )}
                <button
                  disabled={busy}
                  onClick={() => void control('cancel')}
                  className="flex items-center gap-2 rounded-full border border-white/20 px-3 py-2 text-xs"
                >
                  <Square size={12} /> {copy(' Cancel production')}
                </button>
              </div>
            )}
          </>
        )}
        {(error || snapshot?.run.error) && (
          <p role="alert" className="mt-3 text-xs text-amber-200">
            {error || snapshot?.run.error}
          </p>
        )}
        {rework ? (
          <div
            role="alertdialog"
            aria-label={copy('Confirm production rework')}
            className="mt-3 space-y-3 rounded-xl border border-amber-200/25 p-3 text-xs"
          >
            <p>
              {rework.scope === 'export'
                ? 'Retry the failed render for this '
                : `Rework ${rework.scope} for this `}
              {rework.step.subject?.type === 'dialogue_line'
                ? 'dialogue line'
                : rework.step.subject?.type === 'story'
                  ? 'episode'
                  : 'shot'}
              .{' '}
              {rework.scope === 'export'
                ? 'Only the render and its dependent review/export steps will restart.'
                : rework.scope === 'video_review_retry'
                  ? copy(
                      'Retry the invalid model report on the exact saved video or planned cut. Keep the source, cut window, shot specification, earlier reports and charges. This creates no media generation and does not waive any quality check.'
                    )
                  : rework.scope === 'video_review'
                    ? copy(
                        'Review only the exact shot window in the saved episode schedule. The full source and earlier failed reports remain saved. This submits no video generation. Both independent reviews must pass, and assembly cannot extend this reviewed window. Available only before dependent work for shots without lip sync.'
                      )
                    : rework.scope === 'frame_review'
                      ? copy(
                          'Retry the invalid model report using the same saved frame and shot specification. Keep all earlier reports and charges. Video remains blocked until both independent reviews pass.'
                        )
                      : rework.scope === 'captions'
                        ? copy(
                            'Caption-only changes reuse pictures, voice and lip sync. Timing changes can also refresh lip sync.'
                          )
                        : rework.scope === 'lipsync'
                          ? copy(
                              'The selected source video and voice are reused for a new lip-sync candidate.'
                            )
                          : rework.scope === 'dialogue'
                            ? copy(
                                'This line’s voice and its dependent placement, lip sync and renders will be refreshed.'
                              )
                            : copy(
                                'This shot and the steps that depend on it will be refreshed.'
                              )}{' '}
              {copy(
                'Other independent shots and historical media remain available.'
              )}
            </p>
            {repairSource ? (
              <div>
                <img
                  src={repairSource.url}
                  alt="Saved frame to repair"
                  className="mx-auto max-h-64 rounded"
                />
                <p>
                  {copy(
                    'Use this exact saved frame as the first editing image. Describe the defects to fix; the frozen character references and shot requirements still apply. The original stays in history and both independent frame reviews must pass again.'
                  )}
                </p>
              </div>
            ) : null}
            {cropSource ? (
              <StudioFrameCrop
                key={cropSource.versionId}
                source={cropSource}
                disabled={busy || uncertainRework}
                onPrepared={setPreparedCrop}
              />
            ) : null}
            {rework.scope === 'frame' && !cropSource ? (
              <label className="block">
                {copy('Starting-frame model')}
                <select
                  aria-label={copy('Rework image model')}
                  value={reworkImageModel}
                  onChange={(event) => setReworkImageModel(event.target.value)}
                  disabled={uncertainRework}
                  className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
                >
                  <option value="">{copy('Use episode default')}</option>
                  {models.map((model) => (
                    <option key={model.slug} value={model.slug}>
                      {model.name}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-white/60">
                  {copy(
                    'Applies to this replacement frame only. Its references, review checks and total credit limit still apply.'
                  )}
                </span>
              </label>
            ) : null}
            <label className="block">
              {copy('Reason')}
              <textarea
                aria-label={copy('Rework reason')}
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
                value={reworkReason}
                onChange={(event) => setReworkReason(event.target.value)}
                disabled={uncertainRework}
              />
            </label>
            {snapshot?.run.fundingMode !== 'balance' && (
              <label className="block">
                {copy('Total run credit limit')}
                <input
                  aria-label={copy('Rework credit limit')}
                  type="number"
                  min={snapshot?.run.committedCredits || 1}
                  max={100000}
                  value={reworkBudget}
                  disabled={uncertainRework}
                  onChange={(event) =>
                    setReworkBudget(Number(event.target.value))
                  }
                  className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
                />
              </label>
            )}
            {!cropSource &&
            ['frame', 'video', 'dialogue', 'lipsync'].includes(rework.scope) ? (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  aria-label={copy('Allow one additional candidate')}
                  checked={allowAdditionalCandidate}
                  disabled={uncertainRework}
                  onChange={(event) =>
                    setAllowAdditionalCandidate(event.target.checked)
                  }
                />
                {copy(
                  'Allow one additional candidate for this scoped rework if the normal limit is reached (maximum'
                )}{' '}
                {repairSource
                  ? 'eight for reviewed frame repairs'
                  : 'five paid candidates per stage'}
                {copy(
                  '). The total credit limit and automatic retry policy still apply. This does not approve the media.'
                )}
              </label>
            ) : null}
            <p className="text-white/60">
              {cropSource
                ? copy(
                    'Cropping uses no image-generation credits. Model review and any later video work remain within the existing budgets.'
                  )
                : rework.scope === 'export'
                  ? copy(
                      'Rendering is free. Existing pictures, voices and clips are reused; this does not submit another media generation.'
                    )
                  : rework.scope === 'video_review_retry'
                    ? copy(
                        'Only model review fees apply within the existing USD review budget. At most two explicit report retries per saved candidate; unknown transport outcomes and valid defects cannot use this action.'
                      )
                    : rework.scope === 'video_review'
                      ? copy(
                          'Only model review fees apply within the existing USD review budget. The scheduled cut must still contain the complete required action.'
                        )
                      : rework.scope === 'frame_review'
                        ? copy(
                            'This creates new model review calls within the existing USD review budget, without regenerating the frame. At most two explicit review retries per frame.'
                          )
                        : copy(
                            'This is an explicit new candidate within the run’s candidate and credit limits. A provider result still being recovered must finish before a new paid attempt.'
                          )}
            </p>
            <div className="flex gap-2">
              <button
                disabled={
                  busy ||
                  !reworkReason.trim() ||
                  (!!cropSource && !preparedCrop)
                }
                onClick={applyRework}
                className="rounded-full bg-white px-3 py-2 text-black"
              >
                {copy('Confirm scoped rework')}
              </button>
              <button
                disabled={busy || uncertainRework}
                onClick={() => setRework(null)}
                className="rounded-full border border-white/20 px-3 py-2"
              >
                {copy('Keep current candidate')}
              </button>
            </div>
          </div>
        ) : null}
        {uncertainRework && frozenRework.current ? (
          <button
            disabled={busy}
            onClick={() =>
              void send('POST', frozenRework.current, `${endpoint}/rework`)
            }
            className="mt-3 rounded-full border border-amber-200/25 px-3 py-2 text-xs"
          >
            {copy('Recover same rework request')}
          </button>
        ) : null}
      </section>
    </>
  );
}
