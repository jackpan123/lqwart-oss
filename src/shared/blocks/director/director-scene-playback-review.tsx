'use client';

// Owner-requested playback acceptance, separate from the reference preview layout.
import { useEffect, useState } from 'react';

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
  DirectorSceneReviewInput,
  type DirectorSceneReviewState,
} from '@/shared/contracts/director-scene-review';

const CHECKS = [
  ['lipSync', '口型', '说话时口型匹配，停顿及倾听时没有无故说话。'],
  ['appearance', '人物外貌', '脸型、发型、服装在镜头之间一致。'],
  ['posture', '站坐', '站立、坐下与起身有连续动作或合理转场。'],
  ['sceneContinuity', '场景连续性', '人物方位、视线、道具与空间衔接一致。'],
] as const;
type CheckKey = (typeof CHECKS)[number][0];
type Draft = Record<CheckKey, { result: '' | 'pass' | 'fail'; notes: string }>;
const emptyDraft = (): Draft =>
  Object.fromEntries(
    CHECKS.map(([key]) => [key, { result: '', notes: '' }])
  ) as Draft;
const STATUS = {
  unreviewed: '未验收',
  passed: '四项通过',
  failed: '有未通过项目',
  stale: '修改后待复验',
} as const;
interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { message?: string; code?: string };
}
interface ExportChoice {
  export: DirectorExport;
  shareUrl: string;
}
const fieldClass =
  'w-full rounded-lg border border-white/15 bg-[#1b1d1f] px-3 py-2 text-[13px] text-white';

async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: 'no-store' });
  const value = (await response.json()) as Envelope<T>;
  if (!response.ok || !value.success || !value.data)
    throw new Error(value.error?.message ?? '读取失败，请重试。');
  return value.data;
}

export function DirectorScenePlaybackReview({
  open,
  onOpenChange,
  storyId,
  board,
  initialSceneId,
  candidateExportId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  storyId: string;
  board: DirectorBoard | null;
  initialSceneId?: string | null;
  candidateExportId?: string | null;
}) {
  const [sceneId, setSceneId] = useState('');
  const [state, setState] = useState<DirectorSceneReviewState | null>(null);
  const [choices, setChoices] = useState<ExportChoice[]>([]);
  const [exportId, setExportId] = useState('');
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [hasPlayed, setHasPlayed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [requiresRefresh, setRequiresRefresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const scene = board?.scenes.find((item) => item.id === sceneId);
  const selected = choices.find((item) => item.export.id === exportId);

  useEffect(() => {
    if (!open) return;
    setSceneId(initialSceneId ?? '');
    setState(null);
    setExportId('');
    setDraft(emptyDraft());
    setHasPlayed(false);
    setConfirmed(false);
    setError(null);
    document
      .querySelectorAll<HTMLMediaElement>('video, audio')
      .forEach((media) => {
        if (!media.paused) media.pause();
      });
  }, [open, initialSceneId]);

  useEffect(() => {
    if (!open || !sceneId) return;
    const controller = new AbortController();
    setLoading(true);
    setRequiresRefresh(false);
    setState(null);
    setChoices([]);
    setExportId('');
    setDraft(emptyDraft());
    setHasPlayed(false);
    setConfirmed(false);
    setError(null);
    void (async () => {
      try {
        const [review, latest] = await Promise.all([
          read<DirectorSceneReviewState>(
            `/api/director/scenes/${sceneId}/review`,
            controller.signal
          ),
          read<{ export: DirectorExport | null }>(
            `/api/director/stories/${storyId}/export`,
            controller.signal
          ),
        ]);
        const ids = [
          ...new Set(
            [
              candidateExportId,
              latest.export?.id,
              review.review?.exportId,
            ].filter((id): id is string => Boolean(id))
          ),
        ];
        const completed = await Promise.all(
          ids.map(async (id) => {
            try {
              const detail = await read<{
                export: DirectorExport;
                shareUrl?: string | null;
              }>(`/api/director/exports/${id}`, controller.signal);
              return detail.export.storyId === storyId &&
                detail.export.status === 'done' &&
                detail.export.downloadReady &&
                detail.shareUrl
                ? { export: detail.export, shareUrl: detail.shareUrl }
                : null;
            } catch {
              return null;
            }
          })
        );
        if (controller.signal.aborted) return;
        setState(review);
        setChoices(
          completed.filter((item): item is ExportChoice => item !== null)
        );
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error ? cause.message : '读取失败，请重试。'
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [open, sceneId, storyId, candidateExportId, refresh]);

  const changeExport = (id: string) => {
    setExportId(id);
    setHasPlayed(false);
    setConfirmed(false);
    setDraft(emptyDraft());
    setError(null);
  };
  const ready = Boolean(
    sceneId &&
      state?.sceneId === sceneId &&
      state?.fingerprint &&
      selected &&
      hasPlayed &&
      confirmed &&
      CHECKS.every(([key]) => draft[key].result && draft[key].notes.trim()) &&
      !loading &&
      !saving &&
      !requiresRefresh
  );
  const save = async () => {
    if (!ready || !state?.fingerprint) return;
    const input = DirectorSceneReviewInput.safeParse({
      exportId,
      expectedFingerprint: state.fingerprint,
      playbackConfirmed: confirmed,
      checks: draft,
    });
    if (!input.success) {
      setError('请填写四项结论与具体观察，并确认实际播放。');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/director/scenes/${sceneId}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input.data),
      });
      const result =
        (await response.json()) as Envelope<DirectorSceneReviewState>;
      if (!response.ok || !result.success || !result.data) {
        setHasPlayed(false);
        setConfirmed(false);
        if (result.error?.code === 'conflict') {
          setRequiresRefresh(true);
          setState((previous) =>
            previous ? { ...previous, status: 'stale' } : previous
          );
          throw new Error(
            '剪辑已变化，请刷新当前状态，重新导出并播放后再记录。'
          );
        }
        throw new Error(
          result.error?.message ?? '验收未保存，请刷新当前状态后重新播放。'
        );
      }
      setState(result.data);
      setHasPlayed(false);
      setConfirmed(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
    >
      <DialogContent
        className="flex max-h-[90vh] w-[90vw] max-w-[1100px] flex-col overflow-hidden rounded-2xl border-white/10 bg-[#101112] p-5 text-white sm:max-w-[1100px]"
        overlayClassName="bg-black/90"
      >
        <DialogTitle>播放验收</DialogTitle>
        <DialogDescription className="text-[#a6aab1]">
          选择已完成导出，实际播放后逐项记录观察。修改画面、对白或剪辑后需要重新验收。
        </DialogDescription>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-[12px] text-[#a6aab1]">
              验收场景
              <select
                aria-label="验收场景"
                className={fieldClass}
                value={sceneId}
                onChange={(event) => {
                  setSceneId(event.target.value);
                  setState(null);
                  setChoices([]);
                  setExportId('');
                  setDraft(emptyDraft());
                  setHasPlayed(false);
                  setConfirmed(false);
                  setError(null);
                }}
                disabled={saving}
              >
                <option value="">请选择场景</option>
                {board?.scenes.map((item, index) => (
                  <option key={item.id} value={item.id}>
                    场景 {index + 1}
                    {item.description
                      ? ` · ${item.description.slice(0, 50)}`
                      : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[12px] text-[#a6aab1]">
              已完成导出
              <select
                aria-label="已完成导出"
                className={fieldClass}
                value={exportId}
                onChange={(event) => changeExport(event.target.value)}
                disabled={!sceneId || loading || saving}
              >
                <option value="">请选择要实际播放的成片</option>
                {choices.map((item) => (
                  <option key={item.export.id} value={item.export.id}>
                    {new Date(item.export.createdAt).toLocaleString('zh-CN')} ·{' '}
                    {item.export.resolution} · {item.export.fps} fps
                    {item.export.isRoughCut ? ' · 粗剪（含静图）' : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="my-3 flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <span role="status">
              {loading
                ? '读取验收状态…'
                : state
                  ? `当前场景：${STATUS[state.status]}`
                  : '请选择场景'}
            </span>
            {sceneId ? (
              <button
                type="button"
                onClick={() => setRefresh((n) => n + 1)}
                disabled={saving || loading}
                className="rounded-lg px-2 py-1 text-[#d6d8dc] hover:bg-white/10"
              >
                刷新当前状态
              </button>
            ) : null}
          </div>
          {state && !state.fingerprint ? (
            <p className="mb-3 text-[13px] text-[#a6aab1]">
              请先为本场安排画面与时长，再进行播放验收。
            </p>
          ) : null}
          {state?.status === 'stale' ? (
            <p className="mb-3 text-[12px] text-amber-300">
              上次结论对应的素材或时间线已变化，请导出并播放当前版本后重新记录。
            </p>
          ) : null}
          {sceneId && !loading && state && !choices.length ? (
            <p className="mb-3 text-[13px] text-[#a6aab1]">
              暂无可播放的已完成导出。请先从 Export 导出当前剪辑，再回来验收。
            </p>
          ) : null}
          {selected ? (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,1fr)]">
              <div className="space-y-3">
                <video
                  key={`${sceneId}:${exportId}`}
                  data-testid="scene-review-video"
                  src={selected.shareUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-[56vh] w-full rounded-xl bg-black"
                  onPlaying={() => setHasPlayed(true)}
                  onLoadedMetadata={(event) => {
                    const start =
                      scene?.productionPlan?.sceneStartMs ??
                      state?.review?.sceneStartMs ??
                      0;
                    if (start > 0)
                      event.currentTarget.currentTime = start / 1000;
                  }}
                  onError={() => {
                    setHasPlayed(false);
                    setConfirmed(false);
                    setError('成片未能播放，请检查媒体加载后重试。');
                  }}
                />
                <label className="flex items-start gap-2 text-[13px] text-[#d6d8dc]">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    disabled={!hasPlayed || saving}
                    onChange={(event) => setConfirmed(event.target.checked)}
                    className="mt-0.5 accent-[#fb23c2]"
                  />
                  我已实际播放并检查本场画面与声音
                </label>
                {!hasPlayed ? (
                  <p className="text-[12px] text-[#8b8d98]">
                    请先点击播放器播放；打开成片或生成成功不会自动通过验收。
                  </p>
                ) : null}
              </div>
              <div className="space-y-3">
                {CHECKS.map(([key, label, help]) => (
                  <fieldset
                    key={key}
                    className="space-y-2 rounded-xl border border-white/10 p-3"
                  >
                    <legend className="px-1 text-[13px] font-semibold">
                      {label}
                    </legend>
                    <p className="text-[12px] text-[#a6aab1]">{help}</p>
                    <select
                      aria-label={`${label}结论`}
                      className={fieldClass}
                      value={draft[key].result}
                      disabled={saving}
                      onChange={(event) =>
                        setDraft((old) => ({
                          ...old,
                          [key]: {
                            ...old[key],
                            result: event.target
                              .value as Draft[CheckKey]['result'],
                          },
                        }))
                      }
                    >
                      <option value="">请选择结论</option>
                      <option value="pass">通过</option>
                      <option value="fail">未通过</option>
                    </select>
                    <textarea
                      aria-label={`${label}备注`}
                      placeholder="记录具体镜头、时间点和观察"
                      maxLength={2000}
                      rows={2}
                      className={fieldClass}
                      value={draft[key].notes}
                      disabled={saving}
                      onChange={(event) =>
                        setDraft((old) => ({
                          ...old,
                          [key]: { ...old[key], notes: event.target.value },
                        }))
                      }
                    />
                  </fieldset>
                ))}
              </div>
            </div>
          ) : null}
          {state?.review ? (
            <details className="mt-4 rounded-xl border border-white/10 p-3 text-[12px] text-[#a6aab1]">
              <summary className="cursor-pointer">
                上次记录 ·{' '}
                {new Date(state.review.reviewedAt).toLocaleString('zh-CN')}
              </summary>
              {CHECKS.map(([key, label]) => (
                <p key={key} className="mt-2 whitespace-pre-wrap">
                  {label}：
                  {state.review!.checks[key].result === 'pass'
                    ? '通过'
                    : '未通过'}{' '}
                  · {state.review!.checks[key].notes}
                </p>
              ))}
            </details>
          ) : null}
        </div>
        {error ? (
          <p role="alert" className="text-[13px] text-[#ff9da8]">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void save()}
            disabled={!ready}
            className="rounded-lg bg-[#edeef0] px-4 py-2 text-[13px] font-semibold text-[#0c0d0e] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? '正在保存…' : '保存验收记录'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
