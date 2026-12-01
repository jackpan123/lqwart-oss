'use client';

import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';

import { CreativeEntityVersionEditor } from '@/shared/blocks/creative-entity/creative-entity-version-editor';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import type { DirectorShot } from '@/shared/contracts/director';
import {
  CreativeEntityVersion,
  DirectorShotSpec,
  DirectorShotSpecRevision,
  type DirectorEntityBinding,
} from '@/shared/contracts/director-shot-spec';

import {
  productionButtonClass as buttonClass,
  productionInputClass as inputClass,
  ProductionDraftFeedback,
  useProductionDraft,
} from './director-versioned-draft';

const shotList = z.object({
  current: DirectorShotSpecRevision.nullable(),
  versions: z.array(DirectorShotSpecRevision),
});
const entityList = z.object({
  currentRevisionId: z.string().nullable(),
  versions: z.array(CreativeEntityVersion),
});
const decodeList = (data: unknown) => shotList.parse(data);
const decodeRevision = (data: unknown) => DirectorShotSpecRevision.parse(data);
const validate = (spec: DirectorShotSpec) => {
  if (!spec.action.trim()) return 'Describe what happens in this shot.';
  if (Object.values(spec.camera).some((value) => !value.trim()))
    return 'Fill in the camera framing, angle and movement.';
  if (
    !Number.isFinite(spec.targetDurationMs) ||
    spec.targetDurationMs < 500 ||
    spec.targetDurationMs > 60_000
  )
    return 'Choose a duration between 0.5 and 60 seconds.';
  if (
    [
      ...spec.cast,
      ...spec.props,
      ...(spec.location ? [spec.location] : []),
    ].some((binding) => !binding.referenceViewIds.length)
  )
    return 'Choose at least one reference view for every selected asset.';
  if (spec.continuity.mode === 'frame' && !spec.continuity.sourceVersionId)
    return 'Choose a saved continuity frame, or use independent composition.';
  const result = DirectorShotSpec.safeParse(spec);
  return result.success
    ? null
    : 'Some shot details are incomplete. Check the selected assets and camera settings.';
};
type EntityVersions = {
  currentRevisionId: string | null;
  versions: CreativeEntityVersion[];
  error?: string;
};

function bindingFrom(
  entityId: string,
  version: CreativeEntityVersion,
  appearanceId?: string
): DirectorEntityBinding {
  const appearance =
    version.spec.appearances.find((item) => item.id === appearanceId) ??
    version.spec.appearances[0];
  return {
    entityId,
    entityVersionId: version.id,
    appearanceId: appearance.id,
    referenceViewIds: appearance.referenceViews.map((view) => view.id),
  };
}

function BindingFields({
  binding,
  entity,
  versions,
  onChange,
  onRemove,
}: {
  binding: DirectorEntityBinding;
  entity?: CreativeEntity;
  versions?: EntityVersions;
  onChange: (binding: DirectorEntityBinding) => void;
  onRemove: () => void;
}) {
  const version = versions?.versions.find(
    (item) => item.id === binding.entityVersionId
  );
  const appearance = version?.spec.appearances.find(
    (item) => item.id === binding.appearanceId
  );
  const name = entity?.name ?? 'Unavailable asset';
  return (
    <fieldset className="space-y-3 rounded-lg border border-white/10 p-3">
      <legend className="px-1 text-sm font-medium">{name}</legend>
      {!version ? (
        <p role="alert" className="text-sm text-amber-200">
          {versions?.error ||
            'This version is unavailable. Reload assets or choose another version.'}
        </p>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <label className="space-y-1 text-sm">
          Version
          <select
            aria-label={`${name} version`}
            className={inputClass}
            value={binding.entityVersionId}
            onChange={(event) => {
              const next = versions?.versions.find(
                (item) => item.id === event.target.value
              );
              if (next) onChange(bindingFrom(binding.entityId, next));
            }}
          >
            {!version ? (
              <option value={binding.entityVersionId}>
                Unavailable version
              </option>
            ) : null}
            {versions?.versions.map((item) => (
              <option key={item.id} value={item.id}>
                Version {item.revision}
                {item.id === versions.currentRevisionId ? ' (current)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          Appearance
          <select
            aria-label={`${name} appearance`}
            className={inputClass}
            value={binding.appearanceId}
            disabled={!version}
            onChange={(event) => {
              if (version)
                onChange(
                  bindingFrom(binding.entityId, version, event.target.value)
                );
            }}
          >
            {!appearance ? (
              <option value={binding.appearanceId}>Choose appearance</option>
            ) : null}
            {version?.spec.appearances.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`${buttonClass} self-end`}
          aria-label={`Remove ${name} from shot`}
          onClick={onRemove}
        >
          Remove
        </button>
      </div>
      {appearance ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {appearance.referenceViews.map((view, index) => (
            <label key={view.id} className="space-y-1 text-xs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={view.url}
                alt={`${name}, ${view.angle.replaceAll('_', ' ')}`}
                className="aspect-square w-full rounded-lg bg-black object-contain"
              />
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={`${name} reference ${index + 1}`}
                  checked={binding.referenceViewIds.includes(view.id)}
                  onChange={(event) =>
                    onChange({
                      ...binding,
                      referenceViewIds: event.target.checked
                        ? [...binding.referenceViewIds, view.id]
                        : binding.referenceViewIds.filter(
                            (id) => id !== view.id
                          ),
                    })
                  }
                />
                {view.angle === 'other'
                  ? 'Other / unspecified'
                  : view.angle.replaceAll('_', ' ')}
              </span>
            </label>
          ))}
        </div>
      ) : null}
    </fieldset>
  );
}

export function DirectorShotSpecEditor({
  shot,
  entities,
  sceneShots,
  aspectRatio,
  onClose,
  onSaved,
}: {
  shot: DirectorShot;
  entities: CreativeEntity[];
  sceneShots: DirectorShot[];
  aspectRatio?: string | null;
  onClose: () => void;
  onSaved?: (revision: DirectorShotSpecRevision) => void;
}) {
  const initialSpec = useMemo<DirectorShotSpec>(
    () => ({
      schemaVersion: 1,
      cast: [],
      location: null,
      props: [],
      camera: {
        framing: 'Medium shot',
        angle: 'Eye level',
        movement: 'Static',
      },
      action: '',
      targetDurationMs: 5000,
      aspectRatio: DirectorShotSpec.shape.aspectRatio.safeParse(aspectRatio)
        .success
        ? (aspectRatio as DirectorShotSpec['aspectRatio'])
        : '16:9',
      continuity: { mode: 'independent' },
    }),
    [aspectRatio]
  );
  const form = useProductionDraft({
    url: `/api/director/shots/${shot.id}/spec`,
    initialSpec,
    method: 'PATCH',
    decodeList,
    decodeRevision,
    validate,
    onSaved,
  });
  const [assetVersions, setAssetVersions] = useState<
    Record<string, EntityVersions>
  >({});
  const [assetsLoading, setAssetsLoading] = useState(true);
  const [assetsRefresh, setAssetsRefresh] = useState(0);
  const [assetMessage, setAssetMessage] = useState<string | null>(null);
  const [editingEntity, setEditingEntity] = useState<CreativeEntity | null>(
    null
  );
  const entityKey = JSON.stringify(entities.map((entity) => entity.id).sort());
  useEffect(() => {
    let active = true;
    setAssetsLoading(true);
    void Promise.all(
      (JSON.parse(entityKey) as string[]).map(async (id) => {
        try {
          const response = await fetch(`/api/creative-entities/${id}/versions`);
          const payload = await response.json();
          if (!response.ok || !payload.success)
            throw new Error(
              payload.error?.message || 'Could not load asset versions.'
            );
          return [id, entityList.parse(payload.data)] as const;
        } catch (cause) {
          return [
            id,
            {
              currentRevisionId: null,
              versions: [],
              error:
                cause instanceof Error
                  ? cause.message
                  : 'Could not load asset versions.',
            },
          ] as const;
        }
      })
    ).then((entries) => {
      if (active) {
        setAssetVersions(Object.fromEntries(entries));
        setAssetsLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [entityKey, assetsRefresh]);
  const frames = sceneShots.flatMap((item, index) =>
    item.versions
      .filter((version) => version.type === 'image')
      .map((version) => ({
        ...version,
        label: `${item.title || `Shot ${index + 1}`} · ${new Date(version.createdAt).toLocaleString()}`,
      }))
  );

  const addBinding = (
    entityId: string,
    role: 'cast' | 'location' | 'props'
  ) => {
    if (!entityId) return;
    const available = assetVersions[entityId];
    const version = available?.versions.find(
      (item) => item.id === available.currentRevisionId
    );
    if (!version) {
      setAssetMessage(
        `${entities.find((entity) => entity.id === entityId)?.name || 'This asset'} needs a saved version. Open its asset versions below, then select it again.`
      );
      return;
    }
    setAssetMessage(null);
    const binding = bindingFrom(entityId, version);
    form.setDraft((previous) => ({
      ...previous,
      [role]: role === 'location' ? binding : [...previous[role], binding],
    }));
  };
  const editBinding = (
    role: 'cast' | 'props',
    index: number,
    binding: DirectorEntityBinding | null
  ) =>
    form.setDraft((previous) => ({
      ...previous,
      [role]: binding
        ? previous[role].map((item, i) => (i === index ? binding : item))
        : previous[role].filter((_, i) => i !== index),
    }));

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) form.requestChange(onClose);
        }}
      >
        <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden border-white/15 bg-[#111214] text-[#edeef0] sm:max-w-3xl">
          <DialogTitle>
            {shot.title || 'Shot'} · Production specification
          </DialogTitle>
          <DialogDescription className="text-[#a0a4ac]">
            Choose the cast, references and action before generating a starting
            frame. Saving a change keeps existing footage in history.
          </DialogDescription>
          <div className="min-h-0 space-y-5 overflow-y-auto pr-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-[#a0a4ac]">
                {form.current
                  ? `Current specification ${form.current.revision}`
                  : 'No saved specification'}
              </span>
              {form.dirty ? (
                <span className="text-xs text-amber-200">Unsaved changes</span>
              ) : null}
              <button
                type="button"
                className={buttonClass}
                disabled={form.loading || form.saving}
                onClick={form.reload}
              >
                Reload latest
              </button>
              <select
                aria-label="Shot specification history"
                className={`${inputClass} w-auto`}
                value=""
                disabled={form.loading || form.saving}
                onChange={(event) => form.loadVersion(event.target.value)}
              >
                <option value="">Load a saved specification…</option>
                {form.versions.map((version) => (
                  <option key={version.id} value={version.id}>
                    Version {version.revision}
                    {version.id === form.current?.id ? ' (current)' : ''}
                  </option>
                ))}
              </select>
            </div>
            {form.loading ? (
              <p role="status">Loading shot specification…</p>
            ) : null}
            <fieldset
              disabled={form.loading || form.saving || !form.loaded}
              className="space-y-5 disabled:opacity-60"
            >
              <details className="rounded-lg border border-white/10 p-3">
                <summary className="cursor-pointer text-sm">
                  Manage attached asset versions
                </summary>
                <div className="mt-3 flex flex-wrap gap-2">
                  {entities.map((entity) => (
                    <button
                      key={entity.id}
                      type="button"
                      className={buttonClass}
                      onClick={() => setEditingEntity(entity)}
                    >
                      {entity.name} · Versions
                    </button>
                  ))}
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={assetsLoading}
                    onClick={() => setAssetsRefresh((value) => value + 1)}
                  >
                    Reload assets
                  </button>
                </div>
                <p className="mt-2 text-xs text-[#a0a4ac]">
                  Add characters, locations or objects to this story in
                  Characters & World.
                </p>
              </details>
              {assetMessage ? (
                <p role="alert" className="text-sm text-amber-200">
                  {assetMessage}
                </p>
              ) : null}
              {Object.entries(assetVersions)
                .filter(([, value]) => value.error)
                .map(([id, value]) => (
                  <p key={id} role="alert" className="text-sm text-amber-200">
                    {entities.find((entity) => entity.id === id)?.name}:{' '}
                    {value.error}
                  </p>
                ))}
              {(['cast', 'props'] as const).map((role) => (
                <section key={role} className="space-y-3">
                  <h3 className="font-semibold">
                    {role === 'cast' ? 'Cast' : 'Props'}
                  </h3>
                  {form.draft[role].map((binding, index) => (
                    <BindingFields
                      key={binding.entityId}
                      binding={binding}
                      entity={entities.find(
                        (entity) => entity.id === binding.entityId
                      )}
                      versions={assetVersions[binding.entityId]}
                      onChange={(next) => editBinding(role, index, next)}
                      onRemove={() => editBinding(role, index, null)}
                    />
                  ))}
                  <select
                    aria-label={role === 'cast' ? 'Add character' : 'Add prop'}
                    className={inputClass}
                    value=""
                    disabled={assetsLoading || form.draft[role].length >= 12}
                    onChange={(event) => addBinding(event.target.value, role)}
                  >
                    <option value="">
                      {assetsLoading
                        ? 'Loading asset versions…'
                        : role === 'cast'
                          ? 'Add character…'
                          : 'Add prop…'}
                    </option>
                    {entities
                      .filter(
                        (entity) =>
                          (role === 'cast'
                            ? entity.kind === 'character'
                            : entity.kind === 'object' ||
                              entity.kind === 'style') &&
                          !form.draft[role].some(
                            (binding) => binding.entityId === entity.id
                          )
                      )
                      .map((entity) => (
                        <option key={entity.id} value={entity.id}>
                          {entity.name}
                          {assetVersions[entity.id]?.currentRevisionId
                            ? ''
                            : ' (needs a version)'}
                        </option>
                      ))}
                  </select>
                </section>
              ))}
              <section className="space-y-3">
                <h3 className="font-semibold">Location</h3>
                {form.draft.location ? (
                  <BindingFields
                    binding={form.draft.location}
                    entity={entities.find(
                      (entity) => entity.id === form.draft.location?.entityId
                    )}
                    versions={assetVersions[form.draft.location.entityId]}
                    onChange={(next) =>
                      form.setDraft((previous) => ({
                        ...previous,
                        location: next,
                      }))
                    }
                    onRemove={() =>
                      form.setDraft((previous) => ({
                        ...previous,
                        location: null,
                      }))
                    }
                  />
                ) : (
                  <select
                    aria-label="Choose location"
                    className={inputClass}
                    value=""
                    disabled={assetsLoading}
                    onChange={(event) =>
                      addBinding(event.target.value, 'location')
                    }
                  >
                    <option value="">Choose location…</option>
                    {entities
                      .filter(
                        (entity) =>
                          entity.kind === 'world' ||
                          entity.kind === 'background'
                      )
                      .map((entity) => (
                        <option key={entity.id} value={entity.id}>
                          {entity.name}
                          {assetVersions[entity.id]?.currentRevisionId
                            ? ''
                            : ' (needs a version)'}
                        </option>
                      ))}
                  </select>
                )}
              </section>
              <section className="space-y-3">
                <h3 className="font-semibold">Camera & action</h3>
                <div className="grid gap-3 sm:grid-cols-3">
                  {(['framing', 'angle', 'movement'] as const).map((field) => (
                    <label key={field} className="space-y-1 text-sm capitalize">
                      {field}
                      <input
                        aria-label={`Camera ${field}`}
                        className={inputClass}
                        maxLength={2000}
                        value={form.draft.camera[field]}
                        onChange={(event) =>
                          form.setDraft((previous) => ({
                            ...previous,
                            camera: {
                              ...previous.camera,
                              [field]: event.target.value,
                            },
                          }))
                        }
                      />
                    </label>
                  ))}
                </div>
                <label className="block space-y-1 text-sm">
                  Starting frame state
                  <textarea
                    aria-label="Starting frame state"
                    className={inputClass}
                    rows={3}
                    maxLength={2000}
                    value={form.draft.initialState ?? ''}
                    onChange={(event) =>
                      form.setDraft((previous) => ({
                        ...previous,
                        initialState: event.target.value || undefined,
                      }))
                    }
                  />
                  <span className="block text-xs text-white/50">
                    Describe one still moment before motion begins: pose,
                    clothing, framing and visible props. Put later movements in
                    Action below. Leave blank to use the existing action
                    description.
                  </span>
                </label>
                <label className="block space-y-1 text-sm">
                  Action
                  <textarea
                    className={inputClass}
                    rows={3}
                    maxLength={2000}
                    value={form.draft.action}
                    onChange={(event) =>
                      form.setDraft((previous) => ({
                        ...previous,
                        action: event.target.value,
                      }))
                    }
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 text-sm">
                    Duration (seconds)
                    <input
                      className={inputClass}
                      type="number"
                      min={0.5}
                      max={60}
                      step={0.5}
                      value={form.draft.targetDurationMs / 1000}
                      onChange={(event) =>
                        form.setDraft((previous) => ({
                          ...previous,
                          targetDurationMs: Math.round(
                            Number(event.target.value) * 1000
                          ),
                        }))
                      }
                    />
                  </label>
                  <label className="space-y-1 text-sm">
                    Aspect ratio
                    <select
                      className={inputClass}
                      value={form.draft.aspectRatio}
                      onChange={(event) =>
                        form.setDraft((previous) => ({
                          ...previous,
                          aspectRatio: event.target
                            .value as DirectorShotSpec['aspectRatio'],
                        }))
                      }
                    >
                      {DirectorShotSpec.shape.aspectRatio.options.map(
                        (ratio) => (
                          <option key={ratio} value={ratio}>
                            {ratio}
                          </option>
                        )
                      )}
                    </select>
                  </label>
                </div>
              </section>
              <section className="space-y-3">
                <h3 className="font-semibold">Continuity</h3>
                <label className="block space-y-1 text-sm">
                  Reference mode
                  <select
                    className={inputClass}
                    value={form.draft.continuity.mode}
                    onChange={(event) =>
                      form.setDraft((previous) => ({
                        ...previous,
                        continuity:
                          event.target.value === 'frame'
                            ? { mode: 'frame', sourceVersionId: '' }
                            : { mode: 'independent' },
                      }))
                    }
                  >
                    <option value="independent">Independent composition</option>
                    <option value="frame">
                      Use a saved frame from this scene
                    </option>
                  </select>
                </label>
                {form.draft.continuity.mode === 'frame' ? (
                  <label className="block space-y-1 text-sm">
                    Continuity frame
                    <select
                      className={inputClass}
                      value={form.draft.continuity.sourceVersionId}
                      onChange={(event) =>
                        form.setDraft((previous) => ({
                          ...previous,
                          continuity: {
                            mode: 'frame',
                            sourceVersionId: event.target.value,
                          },
                        }))
                      }
                    >
                      <option value="">Choose a saved image…</option>
                      {frames.map((frame) => (
                        <option key={frame.id} value={frame.id}>
                          {frame.label}
                        </option>
                      ))}
                    </select>
                    {frames.length === 0 ? (
                      <span className="text-xs text-amber-200">
                        This scene has no saved image yet. Generate or import a
                        frame first, or use independent composition.
                      </span>
                    ) : null}
                  </label>
                ) : null}
              </section>
            </fieldset>
          </div>
          <div className="space-y-3 border-t border-white/10 pt-3">
            <ProductionDraftFeedback {...form} />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={buttonClass}
                disabled={form.saving}
                onClick={() => form.requestChange(onClose)}
              >
                Close
              </button>
              <button
                type="button"
                className={`${buttonClass} bg-[#edeef0] !text-[#111113] hover:bg-white`}
                disabled={
                  !form.loaded ||
                  form.loading ||
                  form.saving ||
                  form.conflict ||
                  (!form.dirty && Boolean(form.current))
                }
                onClick={() => void form.save()}
              >
                {form.saving ? 'Saving…' : 'Save shot specification'}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {editingEntity ? (
        <CreativeEntityVersionEditor
          key={editingEntity.id}
          entity={editingEntity}
          onClose={() => setEditingEntity(null)}
          onSaved={() => setAssetsRefresh((value) => value + 1)}
        />
      ) : null}
    </>
  );
}
