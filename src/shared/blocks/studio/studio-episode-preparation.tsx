'use client';

import { useEffect, useState } from 'react';

import { ImageUploader } from '@/shared/blocks/common/image-uploader';
import { useStudioCopy } from '@/shared/blocks/studio/studio-copy';
import { PRODUCTION_CREDITS_REQUIRED } from '@/shared/contracts/director-credit-resume';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import {
  costumeReviewDefect,
  RECAST_REVIEW_MODELS,
  savedCostumeReworkAllowance,
  type RecastProgress,
  type RecastReviewRecord,
} from '@/shared/contracts/director-reference-recast';

type Saved = {
  id: string;
  inputHash: string;
  state: string;
  error: string | null;
  runId: string | null;
  manifest: EpisodePreparationInput;
  progress: {
    assets?: Record<string, { jobId: string; url?: string }>;
    entities?: Record<string, unknown>;
    recast?: RecastProgress;
  };
};
export function StudioEpisodePreparation({
  storyId,
  onChanged,
  onPreparationActiveChange,
}: {
  storyId: string;
  onChanged?: () => void;
  onPreparationActiveChange?: (active: boolean) => void;
}) {
  const copy = useStudioCopy();
  const endpoint = `/api/director/stories/${storyId}/episode-preparation`;
  const [saved, setSaved] = useState<Saved | null>(null),
    [plan, setPlan] = useState<EpisodePreparationInput | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [repairKey, setRepairKey] = useState(''),
    [repairPrompt, setRepairPrompt] = useState(''),
    [drafts, setDrafts] = useState<
      Array<{ entityKey: string; refs: string[]; brief: string }>
    >([]),
    [draftEntity, setDraftEntity] = useState(''),
    [draftRefs, setDraftRefs] = useState<string[]>([]),
    [draftPicked, setDraftPicked] = useState<string[]>([]),
    [uploads, setUploads] = useState<Array<{ id: string; url: string }>>([]),
    [draftBrief, setDraftBrief] = useState(''),
    [recastRequestId, setRecastRequestId] = useState(''),
    [recastRequestSent, setRecastRequestSent] = useState(false),
    // Briefs are scoped by entityKey:appearanceKey. A blank editor for one
    // look must never inherit another look's text, validity or request id.
    [versionBriefs, setVersionBriefs] = useState<Record<string, string>>({}),
    [versionSaveRequest, setVersionSaveRequest] = useState<{
      key: string;
      requestId: string;
      brief: string;
      version: number;
      candidateIndex: number;
      jobId: string;
      url: string;
    } | null>(null),
    [versionStartRequest, setVersionStartRequest] = useState<{
      key: string;
      requestId: string;
      version: number;
      draftRequestId: string;
      candidateIndex: number;
      jobId: string;
      url: string;
    } | null>(null),
    [notice, setNotice] = useState('');
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const response = await fetch('/api/assets/uploads?limit=12');
        const body = await response.json();
        if (live && response.ok)
          setUploads(
            (body.data?.items ?? []).filter(
              (item: { contentType?: string; url?: string }) =>
                item.url && item.contentType?.startsWith('image/')
            )
          );
      } catch {}
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const response = await fetch(endpoint);
        const body = await response.json();
        if (live && response.ok) {
          if (
            body.data &&
            !EpisodePreparationInput.safeParse(body.data.manifest).success
          ) {
            setError(
              'The saved episode plan could not be read. Reload before starting.'
            );
            return;
          }
          setSaved(body.data ?? null);
          onPreparationActiveChange?.(
            ['preparing', 'failed'].includes(body.data?.state)
          );
        }
      } catch {}
    };
    void read();
    const timer = setInterval(() => void read(), 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [endpoint, onPreparationActiveChange]);
  const newRequestId = () =>
    (
      globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2)}`
    ).replace(/[^a-zA-Z0-9]/g, '');
  async function send(
    method: 'POST' | 'PATCH',
    body: unknown
  ): Promise<boolean> {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(endpoint, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          result.error?.message ??
            result.message ??
            'Unable to save episode production.'
        );
      setSaved(result.data);
      if (typeof result.data?.recovery?.message === 'string')
        setNotice(result.data.recovery.message);
      if (typeof result.data?.costumeRework?.message === 'string')
        setNotice(result.data.costumeRework.message);
      if (typeof result.data?.costumeVersion?.message === 'string')
        setNotice(result.data.costumeVersion.message);
      onPreparationActiveChange?.(
        ['preparing', 'failed'].includes(result.data?.state)
      );
      setPlan(null);
      onChanged?.();
      return true;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Unable to save episode production.'
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  const characters =
    saved?.manifest.entities.filter((entity) => entity.kind === 'character') ??
    [];
  const draftRefUrls = [...new Set([...draftRefs, ...draftPicked])].slice(0, 4);
  const recastReviews = saved?.progress.recast
    ? Object.entries(saved.progress.recast.characters).flatMap(
        ([entityKey, state]) => [
          ...Object.entries(state.reviews ?? {}).map(([key, review]) => ({
            label: `${entityKey}:${key}`,
            review,
          })),
          ...Object.entries(state.appearances ?? {}).flatMap(
            ([appearanceKey, appearance]) =>
              Object.entries(appearance.reviews ?? {}).map(([key, review]) => ({
                label: `${entityKey}:${appearanceKey}:${key}`,
                review,
              }))
          ),
        ]
      )
    : [];
  /** Saved receipts that have not settled yet (valid ones recover for free). */
  const receiptReviews = recastReviews.filter(
    ({ review }) =>
      review.status !== 'complete' && Boolean(review.request && review.receipt)
  );
  /** Only a known unusable report may be authorized for one corrected call. */
  const retryableReviews = receiptReviews.filter(
    ({ review }) =>
      !review.costExceeded &&
      !review.retryAuthorizedAt &&
      !(review.attempt && review.attempt >= 2) &&
      (!review.failureKind || review.failureKind === 'unusable_report')
  );
  /** A receipt with no known classification may still settle for free. */
  const settleableReviews = receiptReviews.filter(
    ({ review }) => !review.failureKind && !review.costExceeded
  );
  const authorizedReviews = receiptReviews.filter(
    ({ review }) => !review.costExceeded && Boolean(review.retryAuthorizedAt)
  );
  const reviewState = (review?: RecastReviewRecord) => {
    if (review?.report) return `${review.report.score}/10`;
    if (review?.retryAuthorizedAt) return 'review queued';
    if (review?.failureKind === 'unusable_report') return 'review unavailable';
    return review?.status ?? 'pending';
  };
  return (
    <section
      aria-label={copy('Whole episode production')}
      className="mb-5 rounded-2xl border border-white/15 bg-white/[0.03] p-4 text-white"
    >
      <h2 className="text-sm font-semibold">
        {copy('Whole episode production')}
      </h2>
      <p className="mt-2 text-xs leading-5 text-white/60">
        {copy(
          'Prepare the complete episode, reuse approved characters and shots, and review voices, lip sync and continuity before final delivery. Production continues on the server when you close this page.'
        )}
      </p>
      {saved ? (
        <div className="mt-3 text-xs leading-6">
          <p>
            {saved.manifest.shots.length} {copy(" shots ·")}{' '}
            {saved.manifest.dialogue.length} {copy(" dialogue lines")}
          </p>
          <p>
            {saved.state === 'preparing'
              ? `Preparing cast and sets: ${Object.keys(saved.progress.entities ?? {}).length} / ${saved.manifest.entities.length}`
              : saved.state === 'running'
                ? copy(
                    'Preparation complete. Follow generation and quality review below.'
                  )
                : saved.state === 'failed'
                  ? copy('Preparation paused')
                  : copy('Preparation cancelled')}
          </p>
          {saved.error ? (
            <p role="alert" className="text-amber-300">
              {saved.error}
            </p>
          ) : null}
          {saved.error === PRODUCTION_CREDITS_REQUIRED ? (
            <p>
              {copy('Progress is saved.')}{' '}
              <a href="/pricing" className="underline">
                {copy('Buy credits')}
              </a>{' '}
              {copy(
                'to continue automatically with the same models and quality.'
              )}
            </p>
          ) : null}
          {saved.state === 'failed' &&
          !saved.runId &&
          saved.error !== PRODUCTION_CREDITS_REQUIRED &&
          (!saved.progress.recast || saved.progress.recast.completedAt) ? (
            <details className="mt-3">
              <summary>{copy('Correct a prepared reference')}</summary>
              <p>
                {copy(
                  'Regenerate only the selected reference within the saved budget. Other references and approved shots are preserved.'
                )}
              </p>
              <label className="block">
                {copy('Reference to correct')}
                <select
                  aria-label={copy('Reference to correct')}
                  value={repairKey}
                  disabled={busy}
                  className="block w-full rounded border border-white/20 bg-black p-2"
                  onChange={(event) => setRepairKey(event.target.value)}
                >
                  <option value="">{copy('Choose a reference')}</option>
                  {saved.manifest.entities.flatMap((entity) =>
                    entity.appearances
                      .filter(
                        (a) =>
                          a.prompt &&
                          saved.progress.assets?.[`${entity.key}:${a.key}`]?.url
                      )
                      .map((a) => (
                        <option
                          key={`${entity.key}:${a.key}`}
                          value={`${entity.key}:${a.key}`}
                        >
                          {entity.name} · {a.description}
                        </option>
                      ))
                  )}
                </select>
              </label>
              {repairKey && saved.progress.assets?.[repairKey]?.url ? (
                <a
                  href={saved.progress.assets[repairKey].url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {copy('View current reference')}
                </a>
              ) : null}
              <label className="mt-2 block">
                {copy('Correction instructions')}
                <textarea
                  aria-label={copy('Correction instructions')}
                  value={repairPrompt}
                  onChange={(event) => setRepairPrompt(event.target.value)}
                  maxLength={4000}
                  disabled={busy}
                  className="block w-full rounded border border-white/20 bg-black p-2"
                />
              </label>
              <button
                disabled={busy || !repairKey || !repairPrompt.trim()}
                className="mt-2 rounded-lg border border-white/20 px-3 py-2"
                onClick={() => {
                  const [entityKey, appearanceKey] = repairKey.split(':');
                  void send('PATCH', {
                    action: 'repair_reference',
                    expectedHash: saved.inputHash,
                    entityKey,
                    appearanceKey,
                    prompt: repairPrompt,
                  });
                }}
              >
                {copy('Correct reference within episode budget')}
              </button>
            </details>
          ) : null}
          {characters.length ? (
            <details className="mt-3">
              <summary>
                {copy('Recast a character from your own visual reference')}
              </summary>
              <p className="mt-2">
                {copy(
                  'Upload the look you want and describe the direction. The platform generates three candidates, has two independent visual models review every candidate, and only continues when both reviewers pass the same candidate. Production resumes in the same saved budget.'
                )}
              </p>
              <label className="mt-2 block">
                {copy('Character')}
                <select
                  aria-label={copy('Character to recast')}
                  value={draftEntity}
                  disabled={busy}
                  className="block w-full rounded border border-white/20 bg-black p-2"
                  onChange={(event) => setDraftEntity(event.target.value)}
                >
                  <option value="">{copy('Choose a character')}</option>
                  {characters.map((entity) => (
                    <option key={entity.key} value={entity.key}>
                      {entity.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="mt-2">
                <ImageUploader
                  key={drafts.length}
                  allowMultiple
                  history
                  maxImages={4}
                  maxSizeMB={10}
                  emptyHint="Upload 1–4 reference images from your own library"
                  onChange={(items) =>
                    setDraftRefs(
                      items
                        .filter(
                          (item) => item.status === 'uploaded' && item.url
                        )
                        .map((item) => item.url as string)
                    )
                  }
                />
                {uploads.length ? (
                  <div className="mt-2">
                    <p className="text-white/60">
                      {copy('Or pick an image you already uploaded')}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {uploads.map((item) => {
                        const active = draftPicked.includes(item.url);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            aria-label={`Use upload ${item.id}`}
                            aria-pressed={active}
                            disabled={busy}
                            className={`rounded border p-0.5 ${
                              active ? 'border-emerald-300' : 'border-white/15'
                            }`}
                            onClick={() =>
                              setDraftPicked((previous) =>
                                active
                                  ? previous.filter((url) => url !== item.url)
                                  : draftRefUrls.length >= 4
                                    ? previous
                                    : [...previous, item.url]
                              )
                            }
                          >
                            <img
                              src={item.url}
                              alt=""
                              className="h-14 w-14 rounded object-cover"
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
              <label className="mt-2 block">
                {copy('Visual direction')}
                <textarea
                  aria-label={copy('Recast visual direction')}
                  value={draftBrief}
                  maxLength={2000}
                  disabled={busy}
                  placeholder={copy(
                    'Age, temperament, styling and the look this character must have.'
                  )}
                  className="block w-full rounded border border-white/20 bg-black p-2"
                  onChange={(event) => setDraftBrief(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={
                  busy ||
                  !draftEntity ||
                  !draftRefUrls.length ||
                  !draftBrief.trim()
                }
                className="mt-2 rounded-lg border border-white/20 px-3 py-2"
                onClick={() => {
                  if (drafts.some((draft) => draft.entityKey === draftEntity)) {
                    setError(
                      'This character is already in the recast revision. Remove it first.'
                    );
                    return;
                  }
                  if (!recastRequestId || recastRequestSent) {
                    setRecastRequestId(newRequestId());
                    setRecastRequestSent(false);
                  }
                  setDrafts((previous) => [
                    ...previous,
                    {
                      entityKey: draftEntity,
                      refs: draftRefUrls,
                      brief: draftBrief.trim(),
                    },
                  ]);
                  setDraftEntity('');
                  setDraftRefs([]);
                  setDraftPicked([]);
                  setDraftBrief('');
                  setError('');
                }}
              >
                {copy('Add character to this recast')}
              </button>
              {drafts.length ? (
                <div className="mt-3 space-y-2">
                  <p className="font-semibold">
                    {copy('Characters in this revision (')}
                    {drafts.length})
                  </p>
                  {drafts.map((draft) => (
                    <div
                      key={draft.entityKey}
                      className="flex items-center justify-between rounded border border-white/10 p-2"
                    >
                      <span>
                        {characters.find(
                          (entity) => entity.key === draft.entityKey
                        )?.name ?? draft.entityKey}{' '}
                        · {draft.refs.length} {copy(" reference")}
                        {draft.refs.length === 1 ? '' : 's'}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${draft.entityKey}`}
                        disabled={busy}
                        className="text-white/70 underline"
                        onClick={() => {
                          const remaining = drafts.filter(
                            (entry) => entry.entityKey !== draft.entityKey
                          );
                          setDrafts(remaining);
                          if (remaining.length === 0) {
                            setRecastRequestId('');
                            setRecastRequestSent(false);
                          } else if (recastRequestSent) {
                            setRecastRequestId(newRequestId());
                            setRecastRequestSent(false);
                          }
                        }}
                      >
                        {copy('Remove')}
                      </button>
                    </div>
                  ))}
                  <button
                    disabled={busy}
                    className="rounded-lg bg-white px-3 py-2 text-black disabled:opacity-50"
                    onClick={() => {
                      const requestId = recastRequestId || newRequestId();
                      if (!recastRequestId) setRecastRequestId(requestId);
                      setRecastRequestSent(true);
                      void send('PATCH', {
                        action: 'recast_character',
                        schemaVersion: 1,
                        requestId,
                        expectedHash: saved.inputHash,
                        characters: drafts.map((draft) => ({
                          entityKey: draft.entityKey,
                          appearanceKey: characters.find(
                            (entity) => entity.key === draft.entityKey
                          )?.appearances[0]?.key,
                          referenceUrls: draft.refs,
                          styleBrief: draft.brief,
                          candidateCount: 3,
                        })),
                      }).then((ok) => {
                        if (ok) {
                          setDrafts([]);
                          setRecastRequestId('');
                          setRecastRequestSent(false);
                        }
                      });
                    }}
                  >
                    {copy("Recast ")}
                    {drafts.length} {copy(" character")}
                    {drafts.length === 1 ? '' : 's'}{' '}
                    {copy(" within the saved episode budget")}
                  </button>
                </div>
              ) : null}
            </details>
          ) : null}
          {saved.progress.recast ? (
            <div className="mt-3 space-y-3">
              <p className="font-semibold">
                {copy("Cast revision ")}
                {saved.progress.recast.revision}
                {saved.progress.recast.completedAt ? ' · accepted' : ''}
              </p>
              {Object.entries(saved.progress.recast.characters).map(
                ([key, state]) => {
                  const entity = saved.manifest.entities.find(
                    (entry) => entry.key === key
                  );
                  const selectedFace = state.candidates.find(
                    (candidate) =>
                      candidate.index === state.selection?.candidateIndex &&
                      Boolean(candidate.url)
                  );
                  const generated = state.candidates.filter(
                    (candidate) => candidate.url
                  ).length;
                  const reviewed = Object.values(state.reviews).filter(
                    (review) => review.status === 'complete'
                  ).length;
                  const stage = state.selection
                    ? 'Selected'
                    : state.failedReason
                      ? 'Stopped'
                      : `Generating ${generated}/${state.candidateCount} · reviews ${reviewed}/${generated * 2}`;
                  return (
                    <div
                      key={key}
                      className="rounded-lg border border-white/10 p-2"
                    >
                      <p>
                        {entity?.name ?? key}
                        <span className="ml-2 text-white/60">{stage}</span>
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {Array.from({ length: state.candidateCount }).map(
                          (_, index) => {
                            const candidate = state.candidates[index];
                            const primary = state.reviews[`${index}:primary`],
                              secondary = state.reviews[`${index}:secondary`];
                            return (
                              <div
                                key={index}
                                className="w-28 text-[10px] leading-4"
                              >
                                {candidate?.url ? (
                                  <a
                                    href={candidate.url}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    <img
                                      src={candidate.url}
                                      alt={`Candidate ${index + 1}`}
                                      className="h-32 w-24 rounded object-cover"
                                    />
                                  </a>
                                ) : (
                                  <div className="flex h-32 w-24 items-center justify-center rounded bg-white/5 px-1 text-center">
                                    {candidate?.error
                                      ? `Failed: ${candidate.error}`
                                      : candidate
                                        ? 'Generating…'
                                        : 'Queued'}
                                  </div>
                                )}
                                <p>
                                  {RECAST_REVIEW_MODELS.primary}:{' '}
                                  {reviewState(primary)}
                                </p>
                                <p>
                                  {RECAST_REVIEW_MODELS.secondary}:{' '}
                                  {reviewState(secondary)}
                                </p>
                              </div>
                            );
                          }
                        )}
                      </div>
                      {state.selection ? (
                        <p className="mt-2 text-emerald-300">
                          {copy('Selected candidate')}{' '}
                          {state.selection.candidateIndex + 1} —{' '}
                          {state.selection.reason}
                        </p>
                      ) : null}
                      {state.selection && entity ? (
                        <div className="mt-2 space-y-2">
                          {entity.appearances
                            .filter(
                              (costume) => costume.key !== state.appearanceKey
                            )
                            .map((costume) => {
                              const look = state.appearances?.[costume.key];
                              const versionKey = `${key}:${costume.key}`;
                              const versionText =
                                versionBriefs[versionKey] ?? '';
                              const defect = look
                                ? costumeReviewDefect(look.reviews)
                                : null;
                              const allowance = savedCostumeReworkAllowance(
                                saved.manifest
                              );
                              const used = look?.imageReworks ?? 0;
                              const repairing =
                                saved.state === 'preparing' &&
                                (Boolean(look?.reworkAuthorizedAt) ||
                                  (used > 0 && !look?.approved));
                              const paused =
                                saved.state === 'failed' && !look?.approved;
                              const canRepair =
                                saved.state === 'failed' &&
                                saved.error !== PRODUCTION_CREDITS_REQUIRED &&
                                !look?.reworkAuthorizedAt &&
                                Boolean(look?.failedReason) &&
                                defect?.eligible === true &&
                                allowance > used &&
                                !look?.approved;
                              const status = look?.approved
                                ? 'Approved'
                                : repairing
                                  ? `Repairing look · attempt ${Math.max(used, 1)}${allowance ? ` of ${allowance}` : ''}`
                                  : look?.failedReason
                                    ? defect?.eligible
                                      ? `Repair stopped · ${used} of ${allowance} repairs used`
                                      : 'Repair unavailable'
                                    : paused
                                      ? 'Repair paused'
                                      : look?.url
                                        ? 'Checking look'
                                        : 'Generating look';
                              return (
                                <div
                                  key={costume.key}
                                  className="rounded-lg border border-white/10 p-2"
                                >
                                  <p>
                                    {copy('Look “')}
                                    {costume.key}”
                                    <span className="ml-2 text-white/60">
                                      {status}
                                    </span>
                                  </p>
                                  <div className="mt-2 flex flex-wrap gap-2">
                                    {look?.url ? (
                                      <a
                                        href={look.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="w-28 text-[10px] leading-4"
                                      >
                                        <img
                                          src={look.url}
                                          alt={`${costume.key} current look`}
                                          className="h-32 w-24 rounded object-cover"
                                        />
                                        <span>{copy('Current look')}</span>
                                      </a>
                                    ) : null}
                                    {(look?.history ?? []).map(
                                      (earlier, index) => (
                                        <a
                                          key={`${earlier.jobId}:${index}`}
                                          href={earlier.url}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="w-28 text-[10px] leading-4"
                                        >
                                          <img
                                            src={earlier.url}
                                            alt={`${costume.key} earlier look ${index + 1}`}
                                            className="h-32 w-24 rounded object-cover opacity-70"
                                          />
                                          <span>
                                            {copy("Earlier look ")}
                                            {index + 1}
                                          </span>
                                        </a>
                                      )
                                    )}
                                  </div>
                                  <p className="mt-1 text-[10px] text-white/60">
                                    {copy('Reviewer 1:')}{' '}
                                    {reviewState(look?.reviews?.primary)}{' '}
                                    {copy(" · Reviewer 2:")}{' '}
                                    {reviewState(look?.reviews?.secondary)}
                                  </p>
                                  {defect?.eligible ? (
                                    <p className="text-[10px] text-amber-200">
                                      {copy('Failed:')}{' '}
                                      {defect.failedChecks
                                        .map((check) => check.key)
                                        .join(', ')}
                                    </p>
                                  ) : null}
                                  {look?.failedReason ? (
                                    <p className="mt-1 text-amber-300">
                                      {look.failedReason}
                                    </p>
                                  ) : null}
                                  {paused && !look?.failedReason ? (
                                    <p className="mt-1 text-white/60">
                                      {saved.error ===
                                      PRODUCTION_CREDITS_REQUIRED
                                        ? copy(
                                            'Look repair paused for credits. The selected face, earlier looks and all costs are saved.'
                                          )
                                        : copy(
                                            'Look repair paused. The selected face, earlier looks and all costs are saved.'
                                          )}
                                    </p>
                                  ) : null}
                                  {saved.state === 'failed' &&
                                  look?.failedReason &&
                                  defect?.eligible &&
                                  allowance > 0 &&
                                  used >= allowance ? (
                                    <p className="mt-1 text-white/60">
                                      {copy(
                                        'Repair limit reached. The selected face, earlier looks and all costs are saved.'
                                      )}
                                    </p>
                                  ) : null}
                                  <p className="mt-1 text-[10px] text-white/50">
                                    {copy("Look version ")}
                                    {look?.version ?? 1} · {used} {copy("of ")}
                                    {allowance} {copy(" repairs used")}
                                  </p>
                                  {(look?.versionHistory ?? []).length ? (
                                    <div className="mt-2 space-y-1 rounded border border-white/10 p-2">
                                      <p className="text-[10px] text-white/50">
                                        {copy(
                                          'Earlier versions are kept as immutable history. Their images, reviews and costs are never reset.'
                                        )}
                                      </p>
                                      {(look?.versionHistory ?? []).map(
                                        (earlier) => (
                                          <div
                                            key={earlier.version}
                                            className="text-[10px] text-white/70"
                                          >
                                            <p>
                                              {copy("Version ")}
                                              {earlier.version} ·{' '}
                                              {earlier.status} ·{' '}
                                              {earlier.state.imageReworks ?? 0}{' '}
                                              {copy("of ")}
                                              {earlier.allowance}{' '}
                                              {copy(" repairs used")}
                                            </p>
                                            <p className="text-white/50">
                                              {earlier.brief ??
                                                copy('Original costume brief')}
                                            </p>
                                            <div className="mt-1 flex flex-wrap gap-1">
                                              {earlier.state.url ? (
                                                <a
                                                  href={earlier.state.url}
                                                  target="_blank"
                                                  rel="noreferrer"
                                                >
                                                  <img
                                                    src={earlier.state.url}
                                                    alt={`${costume.key} version ${earlier.version} look`}
                                                    className="h-16 w-12 rounded object-cover opacity-80"
                                                  />
                                                </a>
                                              ) : null}
                                              {(
                                                earlier.state.history ?? []
                                              ).map((image, index) => (
                                                <a
                                                  key={`${earlier.version}:${image.jobId}:${index}`}
                                                  href={image.url}
                                                  target="_blank"
                                                  rel="noreferrer"
                                                >
                                                  <img
                                                    src={image.url}
                                                    alt={`${costume.key} version ${earlier.version} earlier look ${index + 1}`}
                                                    className="h-16 w-12 rounded object-cover opacity-60"
                                                  />
                                                </a>
                                              ))}
                                            </div>
                                          </div>
                                        )
                                      )}
                                    </div>
                                  ) : null}
                                  {look?.draft ? (
                                    <div className="mt-2 rounded-lg border border-sky-300/40 p-2">
                                      <p className="text-sky-200">
                                        {copy("Version ")}
                                        {look.draft.version}{' '}
                                        {copy(" saved · not started")}
                                      </p>
                                      <p className="mt-1 text-[10px] text-white/60">
                                        {copy("0 of ")}
                                        {look.draft.allowance}{' '}
                                        {copy(
                                          " repairs allowed for this version. Saving did not generate, submit or charge. The selected face and every earlier attempt and cost are kept."
                                        )}
                                      </p>
                                      <p className="mt-1 text-[10px] text-white/70">
                                        {look.draft.brief}
                                      </p>
                                      <div className="mt-2 flex flex-wrap gap-2">
                                        <button
                                          disabled={busy || !selectedFace}
                                          className="rounded-lg border border-white/20 px-3 py-2"
                                          onClick={() => {
                                            void (async () => {
                                              let start =
                                                versionStartRequest?.key ===
                                                  versionKey &&
                                                versionStartRequest.version ===
                                                  look.draft!.version &&
                                                versionStartRequest.draftRequestId ===
                                                  look.draft!.requestId &&
                                                versionStartRequest.candidateIndex ===
                                                  look.draft!.identity
                                                    .candidateIndex &&
                                                versionStartRequest.jobId ===
                                                  look.draft!.identity.jobId &&
                                                versionStartRequest.url ===
                                                  look.draft!.identity.url
                                                  ? versionStartRequest
                                                  : null;
                                              if (!start) {
                                                start = {
                                                  key: versionKey,
                                                  requestId: newRequestId(),
                                                  version: look.draft!.version,
                                                  draftRequestId:
                                                    look.draft!.requestId,
                                                  candidateIndex:
                                                    look.draft!.identity
                                                      .candidateIndex,
                                                  jobId:
                                                    look.draft!.identity.jobId,
                                                  url: look.draft!.identity.url,
                                                };
                                                setVersionStartRequest(start);
                                              }
                                              const ok = await send('PATCH', {
                                                action: 'start_costume_version',
                                                requestId: start.requestId,
                                                expectedHash: saved.inputHash,
                                                expectedRevision:
                                                  saved.progress.recast
                                                    ?.revision ?? 0,
                                                entityKey: key,
                                                appearanceKey: costume.key,
                                                version: look.draft!.version,
                                                draftRequestId:
                                                  look.draft!.requestId,
                                                identity: {
                                                  candidateIndex:
                                                    look.draft!.identity
                                                      .candidateIndex,
                                                  jobId:
                                                    look.draft!.identity.jobId,
                                                  url: look.draft!.identity.url,
                                                },
                                              });
                                              if (ok)
                                                setVersionStartRequest(null);
                                            })();
                                          }}
                                        >
                                          {copy('Start costume version')}
                                        </button>
                                        <button
                                          disabled={busy}
                                          className="rounded-lg border border-white/20 px-3 py-2"
                                          onClick={() => {
                                            void send('PATCH', {
                                              action: 'discard_costume_version',
                                              expectedHash: saved.inputHash,
                                              expectedRevision:
                                                saved.progress.recast
                                                  ?.revision ?? 0,
                                              entityKey: key,
                                              appearanceKey: costume.key,
                                              version: look.draft!.version,
                                              draftRequestId:
                                                look.draft!.requestId,
                                            });
                                          }}
                                        >
                                          {copy('Discard draft')}
                                        </button>
                                      </div>
                                    </div>
                                  ) : saved.state === 'failed' &&
                                    saved.error !==
                                      PRODUCTION_CREDITS_REQUIRED &&
                                    selectedFace &&
                                    look?.failedReason &&
                                    (defect?.eligible === true ||
                                      look?.qualityFailure === true) &&
                                    allowance > 0 &&
                                    used >= allowance &&
                                    !look?.reworkAuthorizedAt &&
                                    !look?.approved ? (
                                    <div className="mt-2 rounded-lg border border-white/10 p-2">
                                      <p className="text-white/80">
                                        {copy(
                                          'Start a new face-preserving costume version'
                                        )}
                                      </p>
                                      <p className="mt-1 text-[10px] text-white/50">
                                        {copy(
                                          'The selected face, earlier looks, all'
                                        )}{' '}
                                        {used}
                                        {copy('-of-')}
                                        {allowance}{' '}
                                        {copy(
                                          " repair records, reservations and costs stay in history. Saving only persists a paused draft; it does not generate, submit or charge."
                                        )}
                                      </p>
                                      <label className="mt-2 block text-[10px] text-white/60">
                                        {copy('New costume-only brief')}
                                        <textarea
                                          aria-label={`New costume brief for ${costume.key}`}
                                          className="mt-1 min-h-20 w-full rounded border border-white/10 bg-black/20 p-2 text-xs text-white"
                                          value={versionText}
                                          placeholder={copy(
                                            'Describe only the costume change. The selected face and identity stay unchanged.'
                                          )}
                                          maxLength={2000}
                                          onChange={(event) =>
                                            setVersionBriefs((current) => ({
                                              ...current,
                                              [versionKey]: event.target.value,
                                            }))
                                          }
                                        />
                                      </label>
                                      <button
                                        disabled={
                                          busy || versionText.trim().length < 8
                                        }
                                        className="mt-2 rounded-lg border border-white/20 px-3 py-2"
                                        onClick={() => {
                                          void (async () => {
                                            const brief = versionText.trim();
                                            const version = look?.version ?? 1;
                                            let save =
                                              versionSaveRequest?.key ===
                                                versionKey &&
                                              versionSaveRequest.brief ===
                                                brief &&
                                              versionSaveRequest.version ===
                                                version &&
                                              versionSaveRequest.candidateIndex ===
                                                selectedFace.index &&
                                              versionSaveRequest.jobId ===
                                                selectedFace.jobId &&
                                              versionSaveRequest.url ===
                                                selectedFace.url
                                                ? versionSaveRequest
                                                : null;
                                            if (!save) {
                                              save = {
                                                key: versionKey,
                                                requestId: newRequestId(),
                                                brief,
                                                version,
                                                candidateIndex:
                                                  selectedFace.index,
                                                jobId: selectedFace.jobId,
                                                url: selectedFace.url!,
                                              };
                                              setVersionSaveRequest(save);
                                            }
                                            const ok = await send('PATCH', {
                                              action: 'save_costume_version',
                                              requestId: save!.requestId,
                                              expectedHash: saved.inputHash,
                                              expectedRevision:
                                                saved.progress.recast
                                                  ?.revision ?? 0,
                                              expectedVersion: version,
                                              entityKey: key,
                                              appearanceKey: costume.key,
                                              brief,
                                              identity: {
                                                candidateIndex:
                                                  selectedFace.index,
                                                jobId: selectedFace.jobId,
                                                url: selectedFace.url!,
                                              },
                                            });
                                            if (ok) {
                                              setVersionSaveRequest(null);
                                              setVersionBriefs((current) => ({
                                                ...current,
                                                [versionKey]: '',
                                              }));
                                            }
                                          })();
                                        }}
                                      >
                                        {copy('Save new look version')}
                                      </button>
                                      {versionText.trim() ? (
                                        <button
                                          disabled={busy}
                                          className="mt-2 ml-2 rounded-lg border border-white/20 px-3 py-2"
                                          onClick={() => {
                                            setVersionBriefs((current) => ({
                                              ...current,
                                              [versionKey]: '',
                                            }));
                                            setVersionSaveRequest(null);
                                            setNotice(
                                              'Local look draft cleared. Nothing was saved, generated or charged.'
                                            );
                                          }}
                                        >
                                          {copy('Cancel local draft')}
                                        </button>
                                      ) : null}
                                    </div>
                                  ) : null}
                                  {canRepair ? (
                                    <button
                                      disabled={busy}
                                      className="mt-2 rounded-lg border border-white/20 px-3 py-2"
                                      onClick={() =>
                                        void send('PATCH', {
                                          action: 'repair_costume',
                                          expectedHash: saved.inputHash,
                                          expectedRevision:
                                            saved.progress.recast?.revision ??
                                            0,
                                          entityKey: key,
                                          appearanceKey: costume.key,
                                        })
                                      }
                                    >
                                      {copy('Repair this look')}
                                    </button>
                                  ) : null}
                                </div>
                              );
                            })}
                        </div>
                      ) : null}
                      {state.failedReason ? (
                        <p className="mt-2 text-amber-300">
                          {state.failedReason}
                        </p>
                      ) : null}
                    </div>
                  );
                }
              )}
            </div>
          ) : null}
          {saved.state === 'failed' &&
          saved.progress.recast &&
          (retryableReviews.length ||
            settleableReviews.length ||
            authorizedReviews.length) ? (
            <div className="mt-2 rounded-lg border border-amber-300/40 p-2">
              <p className="text-amber-200">
                {retryableReviews.length
                  ? copy(
                      'A review did not return usable results. Keep these candidates and retry the review once within the saved limit.'
                    )
                  : authorizedReviews.length
                    ? copy(
                        'The visual review is ready to resume. The current candidates and saved limit are preserved.'
                      )
                    : copy(
                        'Saved review results can be recovered without another review call.'
                      )}
              </p>
              <button
                disabled={busy}
                className="mt-2 rounded-lg border border-white/20 px-3 py-2"
                onClick={() =>
                  void send('PATCH', {
                    action: 'recover_reviews',
                    expectedHash: saved.inputHash,
                    expectedRevision: saved.progress.recast?.revision ?? 0,
                  })
                }
              >
                {copy('Resume visual review')}
              </button>
            </div>
          ) : null}
          {saved.state === 'failed' && saved.progress.recast ? (
            <button
              disabled={busy}
              className="mt-2 mr-2 rounded-lg border border-white/20 px-3 py-2"
              onClick={() =>
                void send('PATCH', {
                  action: 'reconcile_reviews',
                  expectedHash: saved.inputHash,
                })
              }
            >
              {copy('Mark abandoned reviews terminal (no refund)')}
            </button>
          ) : null}
          {saved.state === 'failed' ? (
            <button
              disabled={busy}
              onClick={() => void send('PATCH', { action: 'resume' })}
              className="mt-2 rounded-lg border border-white/20 px-3 py-2"
            >
              {copy('Resume saved preparation')}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="mt-3 space-y-3 text-xs">
          <label className="block">
            {copy('Import episode production plan')}
            <input
              aria-label={copy('Episode production plan')}
              type="file"
              accept="application/json,.json"
              disabled={busy}
              className="mt-2 block"
              onChange={async (event) => {
                setError('');
                try {
                  const file = event.target.files?.[0];
                  if (file) {
                    if (file.size > 2000000)
                      throw new Error('Plan exceeds 2 MB.');
                    setPlan(
                      EpisodePreparationInput.parse(
                        JSON.parse(await file.text())
                      )
                    );
                  }
                } catch (e) {
                  setPlan(null);
                  setError(
                    e instanceof Error ? e.message : 'Invalid episode plan.'
                  );
                }
              }}
            />
          </label>
          {plan ? (
            <>
              <p>
                {plan.scenes.length} {copy(" scenes · ")}
                {plan.shots.length} {copy(" shots ·")} {plan.dialogue.length}{' '}
                {copy(" dialogue lines")}
              </p>
              <p>
                {copy(
                  'Uses the selected production quality. If credits run out, progress is saved and production continues after you buy credits.'
                )}
              </p>
              <button
                disabled={busy}
                className="rounded-lg bg-white px-3 py-2 text-black disabled:opacity-50"
                onClick={() => void send('POST', plan)}
              >
                {busy ? 'Saving…' : copy('Save and produce complete episode')}
              </button>
            </>
          ) : null}
        </div>
      )}
      {notice ? (
        <p role="status" className="mt-2 text-xs text-amber-200">
          {copy(notice)}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-red-300">
          {copy(error)}
        </p>
      ) : null}
    </section>
  );
}
