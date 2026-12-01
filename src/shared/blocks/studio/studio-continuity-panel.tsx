'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';

import { useDirectorStudioT } from '@/shared/blocks/director/director-studio-i18n';
import type {
  ContinuityFact,
  SceneContinuity,
  SegmentContinuity,
} from '@/shared/contracts/director-continuity';
import type { DirectorScenePlan } from '@/shared/contracts/director-scene-plan';
import { segmentContinuityContext } from '@/shared/lib/director-continuity';

export function ContinuityPanel({
  storyId,
  sceneId,
  shotId,
  plan,
  onSaved,
}: {
  storyId: string;
  sceneId: string;
  shotId: string;
  plan: DirectorScenePlan;
  onSaved: () => void;
}) {
  const t = useDirectorStudioT();
  const segment = plan.shots.find((shot) => shot.shotId === shotId)?.segment;
  const [scene, setScene] = useState<SceneContinuity>(
    plan.continuity ?? { lockedFacts: [], reviewedViewUrls: [] }
  );
  const [state, setState] = useState<SegmentContinuity>(
    segment?.continuity ?? { opening: [], closing: [] }
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const draft = {
    ...plan,
    continuity: scene,
    shots: plan.shots.map((shot) =>
      shot.shotId === shotId
        ? { ...shot, segment: { ...shot.segment!, continuity: state } }
        : shot
    ),
  };
  const check = segmentContinuityContext(draft, shotId);
  const views =
    segment?.referenceImages?.filter((image) => image.role === 'scene_view') ??
    [];
  async function save() {
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch(`/api/director/scenes/${sceneId}/continuity`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storyId,
          shotId,
          expectedSavedAt: plan.savedAt,
          continuity: scene,
          segmentContinuity: state,
        }),
      });
      const body = await res.json();
      if (!res.ok)
        throw new Error(body.error?.message ?? t('continuity.saveFailed'));
      setMessage(t('continuity.saved'));
      onSaved();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : t('continuity.saveFailed')
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="mt-4 space-y-4 border-t border-white/10 pt-4 text-sm"
      aria-label={t('continuity.title')}
    >
      <div>
        <h3 className="font-medium">{t('continuity.title')}</h3>
        <p className="mt-1 text-xs leading-5 text-white/50">
          {t('continuity.hint')}
        </p>
      </div>
      <Facts
        label={t('continuity.locked')}
        value={scene.lockedFacts}
        onChange={(lockedFacts) => setScene({ ...scene, lockedFacts })}
      />
      <Facts
        label={t('continuity.opening')}
        value={state.opening}
        onChange={(opening) => setState({ ...state, opening })}
      />
      {check.opening.length > 0 && (
        <p className="text-xs text-white/50">
          {t('continuity.inherited')}:{' '}
          {check.opening.map((f) => `${f.key}: ${f.value}`).join('；')}
        </p>
      )}
      <Facts
        label={t('continuity.closing')}
        value={state.closing}
        onChange={(closing) => setState({ ...state, closing })}
      />
      <label className="grid gap-2">
        {t('continuity.transition')}
        <input
          value={state.breakReason ?? ''}
          onChange={(event) =>
            setState({ ...state, breakReason: event.target.value || undefined })
          }
          className="rounded-lg bg-white/5 px-3 py-2 outline-none"
        />
      </label>
      {views.length > 0 && (
        <div className="space-y-2">
          <p>{t('continuity.views')}</p>
          <p className="text-xs text-white/50">{t('continuity.viewsHint')}</p>
          {views.map((view) => (
            <label
              key={view.url}
              className="flex items-center gap-3 rounded-lg bg-white/5 p-2"
            >
              <a
                href={view.url}
                target="_blank"
                rel="noreferrer"
                aria-label={t('continuity.preview')}
              >
                <img
                  src={view.url}
                  alt={view.name}
                  className="h-20 w-20 rounded object-contain"
                />
              </a>
              <input
                type="checkbox"
                checked={scene.reviewedViewUrls.includes(view.url)}
                onChange={(event) =>
                  setScene({
                    ...scene,
                    reviewedViewUrls: event.target.checked
                      ? [...scene.reviewedViewUrls, view.url]
                      : scene.reviewedViewUrls.filter(
                          (url) => url !== view.url
                        ),
                  })
                }
              />
              {t('continuity.reviewed')}
            </label>
          ))}
        </div>
      )}
      <div role="status" className="text-xs leading-5 text-amber-200">
        {check.errors.length
          ? check.errors
              .map((error) => {
                const opening = error.match(
                  /^Opening state for “(.+)” differs/
                );
                if (opening)
                  return t('continuity.openingConflict', { key: opening[1] });
                const locked = error.match(
                  /^“(.+)” conflicts with the locked scene value “(.+)”\.$/
                );
                if (locked)
                  return t('continuity.lockedConflict', {
                    key: locked[1],
                    value: locked[2],
                  });
                return error;
              })
              .join(' ')
          : t('continuity.noConflicts')}
      </div>
      <p className="text-xs text-white/45">{t('continuity.notVisual')}</p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => void save()}
          className="rounded-full bg-[#fb23c2] px-4 py-2 disabled:opacity-40"
        >
          {t('continuity.save')}
        </button>
        <span role="status" className="text-xs text-white/65">
          {message}
        </span>
      </div>
    </section>
  );
}
function Facts({
  label,
  value,
  onChange,
}: {
  label: string;
  value: ContinuityFact[];
  onChange: (value: ContinuityFact[]) => void;
}) {
  const t = useDirectorStudioT();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2">{label}</legend>
      {value.map((fact, index) => (
        <div key={index} className="flex items-center gap-2">
          <input
            aria-label={`${label} ${t('continuity.key')} ${index + 1}`}
            placeholder={t('continuity.key')}
            value={fact.key}
            onChange={(e) =>
              onChange(
                value.map((f, i) =>
                  i === index ? { ...f, key: e.target.value } : f
                )
              )
            }
            className="w-1/3 rounded-lg bg-white/5 p-2 outline-none"
          />
          <input
            aria-label={`${label} ${t('continuity.value')} ${index + 1}`}
            placeholder={t('continuity.value')}
            value={fact.value}
            onChange={(e) =>
              onChange(
                value.map((f, i) =>
                  i === index ? { ...f, value: e.target.value } : f
                )
              )
            }
            className="min-w-0 flex-1 rounded-lg bg-white/5 p-2 outline-none"
          />
          <button
            type="button"
            aria-label={t('continuity.remove')}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={value.length >= 30}
        onClick={() => onChange([...value, { key: '', value: '' }])}
        className="flex items-center gap-1 text-xs text-white/55"
      >
        <Plus size={14} />
        {t('continuity.add')}
      </button>
    </fieldset>
  );
}
