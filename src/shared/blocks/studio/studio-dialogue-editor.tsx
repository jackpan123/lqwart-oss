'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';

import { CreativeEntityVersionEditor } from '@/shared/blocks/creative-entity/creative-entity-version-editor';
import {
  productionButtonClass as buttonClass,
  productionInputClass as inputClass,
} from '@/shared/blocks/director/director-versioned-draft';
import { useStudioCopy } from '@/shared/blocks/studio/studio-copy';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import type { DirectorBoard } from '@/shared/contracts/director';
import {
  DialogueSave,
  type DialogueLineInput,
  type DialogueSnapshot,
} from '@/shared/contracts/director-dialogue';
import type { CreativeEntityVersion } from '@/shared/contracts/director-shot-spec';

import { canvasRequest, CanvasRequestError } from './use-studio-canvas';

const editableLine = (line: DialogueLineInput): DialogueLineInput => ({
  id: line.id,
  shotId: line.shotId,
  entityId: line.entityId,
  entityVersionId: line.entityVersionId,
  locale: line.locale,
  text: line.text,
  captionText: line.captionText ?? line.text,
  speed: line.speed,
  ...(line.performance ? { performance: line.performance } : {}),
  ...(line.emotion ? { emotion: line.emotion } : {}),
  offsetMs: line.offsetMs,
  lipsync: line.lipsync,
});

export function dialogueChangeKind(
  before: DialogueLineInput | undefined,
  after: DialogueLineInput | undefined
) {
  if (!before || !after) return 'audio' as const;
  const audioKeys = [
    'entityId',
    'entityVersionId',
    'locale',
    'text',
    'speed',
    'performance',
    'emotion',
  ] as const;
  if (audioKeys.some((key) => before[key] !== after[key]))
    return 'audio' as const;
  if (
    before.shotId !== after.shotId ||
    before.lipsync !== after.lipsync ||
    before.offsetMs !== after.offsetMs
  )
    return 'placement' as const;
  return 'captions' as const;
}

/** Dialogue selects immutable character voices; saving never starts a paid job. */
export function StudioDialogueEditor({
  board,
  entities,
  disabled = false,
  onSaved,
}: {
  board: DirectorBoard;
  entities: CreativeEntity[];
  disabled?: boolean;
  onSaved: (value: DialogueSnapshot) => void;
}) {
  const copy = useStudioCopy();
  const endpoint = `/api/director/stories/${board.story.id}/dialogue`;
  const [snapshot, setSnapshot] = useState<DialogueSnapshot | null>(null);
  const [lines, setLines] = useState<DialogueLineInput[]>([]);
  const [versions, setVersions] = useState<
    Record<string, CreativeEntityVersion[]>
  >({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirm, setConfirm] = useState<'save' | 'reload' | null>(null);
  const [editingEntity, setEditingEntity] = useState<CreativeEntity | null>(
    null
  );
  const [notice, setNotice] = useState<string | null>(null);
  const characters = entities.filter((entity) => entity.kind === 'character');
  const characterIds = characters
    .map((entity) => entity.id)
    .sort()
    .join(',');
  const shots = board.scenes.flatMap((scene) => scene.shots);
  const baseline = snapshot?.lines.map(editableLine) ?? [];
  const dirty = JSON.stringify(lines) !== JSON.stringify(baseline);
  const changed = [
    ...new Set([
      ...baseline.map((line) => line.id),
      ...lines.map((line) => line.id),
    ]),
  ].filter(
    (id) =>
      JSON.stringify(baseline.find((line) => line.id === id)) !==
      JSON.stringify(lines.find((line) => line.id === id))
  );

  const reload = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await canvasRequest<DialogueSnapshot>(endpoint);
      setSnapshot(next);
      setLines(next.lines.map(editableLine));
      setConflict(false);
      setConfirm(null);
      onSaved(next);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not load dialogue.'
      );
    } finally {
      setBusy(false);
    }
  }, [endpoint, onSaved]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useEffect(() => {
    let alive = true;
    const ids = characterIds ? characterIds.split(',') : [];
    void Promise.all(
      ids.map(async (id) => {
        const result = await canvasRequest<{
          versions: CreativeEntityVersion[];
        }>(`/api/creative-entities/${id}/versions`);
        return [id, result.versions] as const;
      })
    )
      .then((items) => {
        if (alive) setVersions(Object.fromEntries(items));
      })
      .catch((cause) => {
        if (alive)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Could not load character voices.'
          );
      });
    return () => {
      alive = false;
    };
  }, [characterIds]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const patch = (id: string, change: Partial<DialogueLineInput>) => {
    setLines((current) =>
      current.map((line) => (line.id === id ? { ...line, ...change } : line))
    );
    setNotice(null);
    setConfirm(null);
  };
  const save = async () => {
    if (!snapshot || busy || disabled || conflict) return;
    const input = DialogueSave.safeParse({
      expectedRevision: snapshot.revision,
      lines,
    });
    if (!input.success) {
      setError(
        'Choose a shot, character version and language, and write each spoken line.'
      );
      setConfirm(null);
      return;
    }
    const missingVoice = lines.find(
      (line) =>
        !versions[line.entityId]
          ?.find((version) => version.id === line.entityVersionId)
          ?.spec.voices.some(
            (voice) =>
              voice.locale.toLowerCase() === line.locale.toLowerCase() &&
              voice.resolved
          )
    );
    if (missingVoice) {
      setError(
        'Each line needs an executable voice saved in the selected character version. Open Character voices to save one.'
      );
      setConfirm(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await canvasRequest<DialogueSnapshot>(endpoint, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input.data),
      });
      setSnapshot(next);
      setLines(next.lines.map(editableLine));
      setConfirm(null);
      setNotice(
        `Dialogue revision ${next.revision} saved. Existing production keeps its frozen lines until you explicitly rework them.${next.affected?.length ? ` Affected saved steps: ${next.affected.map((item) => `${item.lineId}: ${item.stages.join(', ')}`).join('; ')}.` : ''}`
      );
      onSaved(next);
    } catch (cause) {
      if (cause instanceof CanvasRequestError && cause.status === 409)
        setConflict(true);
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not save dialogue. Your draft is preserved.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label={copy('Dialogue and voices')}
      className="mb-4 rounded-2xl border border-white/15 p-4 text-white"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{copy('Dialogue & voices')}</h2>
        <span className="text-xs text-white/50">
          {snapshot
            ? `${copy('Revision')} ${snapshot.revision}`
            : copy('Loading…')}
          {dirty ? ` · ${copy('Unsaved')}` : ''}
        </span>
      </div>
      <p className="mt-2 text-xs leading-5 text-white/60">
        {copy(
          'Choose each speaker’s saved voice version and language. Visual references keep the version selected in the shot specification. New versions do not change saved dialogue until you apply them here.'
        )}
      </p>
      {characters.length === 0 ? (
        <p className="mt-3 text-xs text-amber-200">
          {copy('Bind characters in Assets before adding dialogue.')}
        </p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {characters.map((entity) => (
            <button
              key={entity.id}
              className={buttonClass}
              disabled={busy || disabled}
              onClick={() => setEditingEntity(entity)}
            >
              {entity.name} {copy(' · Character voices')}
            </button>
          ))}
        </div>
      )}
      <fieldset
        disabled={busy || disabled || !snapshot}
        className="mt-3 space-y-3 disabled:opacity-60"
      >
        {lines.map((line, index) => {
          const entityVersions = versions[line.entityId] ?? [];
          const version = entityVersions.find(
            (item) => item.id === line.entityVersionId
          );
          const voice = version?.spec.voices.find(
            (item) => item.locale.toLowerCase() === line.locale.toLowerCase()
          );
          const saved = snapshot?.lines.find(
            (item) =>
              item.id === line.id &&
              item.entityVersionId === line.entityVersionId &&
              item.locale === line.locale
          );
          return (
            <article
              key={line.id}
              className="space-y-2 rounded-xl border border-white/10 p-3"
              aria-label={`Dialogue line ${index + 1}`}
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs">
                  {copy('Line ')}
                  {index + 1}
                </strong>
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-label={`Move line ${index + 1} up`}
                    disabled={index === 0}
                    onClick={() =>
                      setLines((current) => {
                        const next = [...current];
                        [next[index - 1], next[index]] = [
                          next[index],
                          next[index - 1],
                        ];
                        return next;
                      })
                    }
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move line ${index + 1} down`}
                    disabled={index === lines.length - 1}
                    onClick={() =>
                      setLines((current) => {
                        const next = [...current];
                        [next[index], next[index + 1]] = [
                          next[index + 1],
                          next[index],
                        ];
                        return next;
                      })
                    }
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove line ${index + 1}`}
                    onClick={() =>
                      setLines((current) =>
                        current.filter((item) => item.id !== line.id)
                      )
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
              <label className="block text-xs">
                {copy('Shot')}
                <select
                  className={inputClass}
                  aria-label={`Line ${index + 1} shot`}
                  value={line.shotId}
                  onChange={(event) =>
                    patch(line.id, { shotId: event.target.value })
                  }
                >
                  <option value="">{copy('Choose a shot')}</option>
                  {shots.map((shot, i) => (
                    <option key={shot.id} value={shot.id}>
                      {shot.title || `${copy('Shot')} ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs">
                  {copy('Speaker')}
                  <select
                    className={inputClass}
                    aria-label={`Line ${index + 1} speaker`}
                    value={line.entityId}
                    onChange={(event) =>
                      patch(line.id, {
                        entityId: event.target.value,
                        entityVersionId: '',
                      })
                    }
                  >
                    <option value="">{copy('Choose character')}</option>
                    {characters.map((entity) => (
                      <option key={entity.id} value={entity.id}>
                        {entity.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  {copy('Voice version')}
                  <select
                    className={inputClass}
                    aria-label={`Line ${index + 1} voice version`}
                    value={line.entityVersionId}
                    onChange={(event) =>
                      patch(line.id, { entityVersionId: event.target.value })
                    }
                  >
                    <option value="">{copy('Choose saved version')}</option>
                    {entityVersions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {copy('Version ')}
                        {item.revision}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block text-xs">
                {copy('Language voice')}
                <select
                  className={inputClass}
                  aria-label={`Line ${index + 1} language`}
                  value={line.locale}
                  onChange={(event) =>
                    patch(line.id, { locale: event.target.value })
                  }
                >
                  <option value="">{copy('Choose language')}</option>
                  {!version?.spec.voices.some(
                    (voice) => voice.locale === line.locale
                  ) && line.locale ? (
                    <option value={line.locale}>
                      {line.locale} {copy(' · no saved voice')}
                    </option>
                  ) : null}
                  {version?.spec.voices.map((voice) => (
                    <option
                      key={voice.locale}
                      value={voice.locale}
                      disabled={!voice.resolved}
                    >
                      {voice.locale}
                      {voice.resolved ? '' : ' · voice needs a saved version'}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-[11px] break-all text-white/50">
                {voice?.resolved
                  ? `${voice.resolved.provider} · ${voice.resolved.modelSlug} · ${voice.resolved.providerVoiceId}`
                  : copy('No executable voice selected.')}
                {saved ? ` · Saved audio input ${saved.audioRevisionId}` : ''}
              </p>
              <label className="block text-xs">
                {copy('Performance requirements for review')}
                <textarea
                  aria-label={`Line ${index + 1} performance requirements`}
                  value={line.performance ?? ''}
                  onChange={(event) =>
                    patch(line.id, {
                      performance: event.target.value || undefined,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
                  placeholder={copy(
                    "Adult voice, restrained but firm; describe the scene's intended emotion."
                  )}
                />
              </label>
              <label className="block text-xs">
                {copy('MiniMax emotion')}
                <select
                  aria-label={`Line ${index + 1} emotion`}
                  value={line.emotion ?? ''}
                  onChange={(event) =>
                    patch(line.id, {
                      emotion: (event.target.value ||
                        undefined) as DialogueLineInput['emotion'],
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2"
                >
                  <option value="">{copy('Automatic from dialogue')}</option>
                  {[
                    'happy',
                    'sad',
                    'angry',
                    'fearful',
                    'disgusted',
                    'surprised',
                    'calm',
                  ].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                {copy('Spoken line')}
                <textarea
                  rows={2}
                  maxLength={500}
                  className={inputClass}
                  aria-label={`Line ${index + 1} text`}
                  value={line.text}
                  onChange={(event) =>
                    patch(line.id, {
                      text: event.target.value,
                      ...(line.captionText === line.text ||
                      line.captionText === undefined
                        ? { captionText: event.target.value }
                        : {}),
                    })
                  }
                />
              </label>
              <label className="block text-xs">
                {copy('Subtitle')}
                <textarea
                  rows={2}
                  maxLength={500}
                  className={inputClass}
                  aria-label={`Line ${index + 1} subtitle`}
                  value={line.captionText ?? line.text}
                  onChange={(event) =>
                    patch(line.id, { captionText: event.target.value })
                  }
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs">
                  {copy('Speech speed')}
                  <input
                    className={inputClass}
                    aria-label={`Line ${index + 1} speed`}
                    type="number"
                    min={0.7}
                    max={1.2}
                    step={0.05}
                    value={line.speed}
                    onChange={(event) =>
                      patch(line.id, { speed: Number(event.target.value) })
                    }
                  />
                </label>
                <label className="text-xs">
                  {copy('Offset in shot (seconds)')}
                  <input
                    className={inputClass}
                    aria-label={`Line ${index + 1} offset`}
                    type="number"
                    min={0}
                    step={0.1}
                    value={line.offsetMs / 1000}
                    onChange={(event) =>
                      patch(line.id, {
                        offsetMs: Math.round(Number(event.target.value) * 1000),
                      })
                    }
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={line.lipsync}
                  onChange={(event) =>
                    patch(line.id, { lipsync: event.target.checked })
                  }
                />{' '}
                {copy('Match this speaker’s lip movements')}
              </label>
            </article>
          );
        })}
        <button
          type="button"
          className={`${buttonClass} flex items-center gap-2`}
          disabled={!characters.length || !shots.length || lines.length >= 200}
          onClick={() =>
            setLines((current) => [
              ...current,
              {
                id: crypto.randomUUID(),
                shotId: '',
                entityId: '',
                entityVersionId: '',
                locale: 'en',
                text: '',
                captionText: '',
                speed: 1,
                offsetMs: 0,
                lipsync: true,
              },
            ])
          }
        >
          <Plus size={14} />
          {copy('Add dialogue line')}
        </button>
      </fieldset>
      {error ? (
        <p role="alert" className="mt-3 text-xs text-amber-200">
          {copy(error)}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="mt-3 text-xs text-emerald-200">
          {copy(notice)}
        </p>
      ) : null}
      {confirm ? (
        <div
          role="alertdialog"
          aria-label={
            confirm === 'save'
              ? copy('Apply dialogue changes')
              : copy('Discard dialogue draft')
          }
          className="mt-3 rounded-lg border border-amber-200/25 p-3 text-xs"
        >
          {confirm === 'reload' ? (
            <p>
              {copy('Discard this local draft and reload the saved dialogue?')}
            </p>
          ) : (
            <>
              <p>
                {copy('Save ')}
                {changed.length} {copy(' changed line')}
                {changed.length === 1 ? '' : 's'}{' '}
                {copy(' for future production:')}
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {changed.map((id) => {
                  const before = baseline.find((line) => line.id === id);
                  const after = lines.find((line) => line.id === id);
                  const label =
                    (after ?? before)?.text.slice(0, 70) || 'New line';
                  return (
                    <li key={id}>
                      {copy(label)} —{' '}
                      {dialogueChangeKind(before, after) === 'captions'
                        ? 'Update placement/subtitles and downstream preview/review.'
                        : dialogueChangeKind(before, after) === 'placement'
                          ? 'Reuse the voice; update placement and required lip sync, then preview/review.'
                          : copy(
                              'Regenerate this line’s voice and required lip sync when you request rework.'
                            )}
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-white/60">
                {copy(
                  'Saving does not start generation. Old media and reviews remain in history.'
                )}
              </p>
            </>
          )}
          <div className="mt-3 flex gap-2">
            <button
              className={buttonClass}
              disabled={busy}
              onClick={() => void (confirm === 'save' ? save() : reload())}
            >
              {confirm === 'save'
                ? copy('Confirm dialogue changes')
                : copy('Discard and reload')}
            </button>
            <button
              className={buttonClass}
              disabled={busy}
              onClick={() => setConfirm(null)}
            >
              {copy('Keep editing')}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <button
            className={buttonClass}
            disabled={!dirty || busy || disabled || conflict}
            onClick={() => setConfirm('save')}
          >
            {copy('Save dialogue')}
          </button>
          <button
            className={buttonClass}
            disabled={busy}
            onClick={() => (dirty ? setConfirm('reload') : void reload())}
          >
            {copy('Reload saved dialogue')}
          </button>
        </div>
      )}
      {editingEntity ? (
        <CreativeEntityVersionEditor
          entity={editingEntity}
          onClose={() => setEditingEntity(null)}
          onSaved={(version) => {
            setVersions((current) => ({
              ...current,
              [version.entityId]: [
                version,
                ...(current[version.entityId] ?? []).filter(
                  (item) => item.id !== version.id
                ),
              ],
            }));
          }}
        />
      ) : null}
    </section>
  );
}
