'use client';

import { useEffect, useState } from 'react';
import type { Connection } from '@xyflow/react';
import { X } from 'lucide-react';

import type { CanvasNode } from '@/shared/contracts/director-canvas';
import {
  CreativeEntityVersion,
  DirectorShotSpecRevision,
  type DirectorEntityBinding,
} from '@/shared/contracts/director-shot-spec';

import { studioNodeContent, type StudioProjection } from './studio-types';
import { canvasRequest, type StudioCanvasApi } from './use-studio-canvas';

export function StudioBindingDialog({
  connection,
  nodes,
  source,
  canvas,
  onClose,
  onEditSpec,
}: {
  connection: Connection;
  nodes: CanvasNode[];
  source: StudioProjection;
  canvas: StudioCanvasApi;
  onClose: () => void;
  onEditSpec: (shotId: string) => void;
}) {
  const from = nodes.find((node) => node.id === connection.source);
  const to = nodes.find((node) => node.id === connection.target);
  const [revision, setRevision] = useState<DirectorShotSpecRevision | null>(
    null
  );
  const [versions, setVersions] = useState<CreativeEntityVersion[]>([]);
  const [versionId, setVersionId] = useState('');
  const [appearanceId, setAppearanceId] = useState('');
  const [views, setViews] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const entityId = from?.type === 'entity' ? from.ref.entityId : null;
  const shotId = to?.type === 'shot' ? to.ref.shotId : null;
  useEffect(() => {
    if (!entityId || !shotId) return;
    setLoaded(false);
    setError(null);
    let alive = true;
    void Promise.all([
      canvasRequest<{ current: DirectorShotSpecRevision | null }>(
        `/api/director/shots/${shotId}/spec`
      ),
      canvasRequest<{
        currentRevisionId: string | null;
        versions: CreativeEntityVersion[];
      }>(`/api/creative-entities/${entityId}/versions`),
    ])
      .then(([shot, entity]) => {
        if (!alive) return;
        setRevision(shot.current);
        setVersions(entity.versions);
        const version =
          entity.versions.find(
            (item) => item.id === entity.currentRevisionId
          ) ?? entity.versions[0];
        setVersionId(version?.id ?? '');
        setAppearanceId(version?.spec.appearances[0]?.id ?? '');
        setViews(
          version?.spec.appearances[0]?.referenceViews.map((view) => view.id) ??
            []
        );
      })
      .catch((failure) => {
        if (alive) setError(String(failure.message));
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [entityId, shotId]);
  if (!from || !to || from.type !== 'entity' || to.type !== 'shot') return null;
  const version = versions.find((item) => item.id === versionId);
  const appearance = version?.spec.appearances.find(
    (item) => item.id === appearanceId
  );
  const submit = async () => {
    if (!revision || !version || !appearance || !views.length) return;
    setBusy(true);
    setError(null);
    const binding: DirectorEntityBinding = {
      entityId: from.ref.entityId,
      entityVersionId: version.id,
      appearanceId,
      referenceViewIds: views,
    };
    const spec = { ...revision.spec };
    if (connection.targetHandle === 'character')
      spec.cast = [
        ...spec.cast.filter((item) => item.entityId !== binding.entityId),
        binding,
      ];
    else if (connection.targetHandle === 'location') spec.location = binding;
    else
      spec.props = [
        ...spec.props.filter((item) => item.entityId !== binding.entityId),
        binding,
      ];
    const ok = await canvas.command({
      action: 'bind-shot-reference',
      expectedRevision: canvas.snapshot!.revision,
      sourceNodeId: from.id,
      targetNodeId: to.id,
      baseShotSpecRevisionId: revision.id,
      spec,
    });
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Bind shot reference"
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-white/10 bg-[#232323] p-5 text-sm text-white">
        <header className="flex justify-between font-medium">
          <span>Bind {studioNodeContent(from, source).title}</span>
          <button onClick={onClose} aria-label="Close binding">
            <X size={18} />
          </button>
        </header>
        {!loaded ? (
          <p>Loading versions…</p>
        ) : !revision ? (
          <>
            <p>
              Save a production specification for this shot before binding
              references.
            </p>
            <button
              className="rounded-lg bg-white/10 px-3 py-2"
              onClick={() => {
                onEditSpec(to.ref.shotId);
                onClose();
              }}
            >
              Edit shot specification
            </button>
          </>
        ) : (
          <>
            <label className="block">
              Version
              <select
                aria-label="Reference version"
                className="mt-1 w-full rounded bg-[#131313] p-2"
                value={versionId}
                onChange={(event) => {
                  const next = versions.find(
                    (item) => item.id === event.target.value
                  );
                  setVersionId(event.target.value);
                  setAppearanceId(next?.spec.appearances[0]?.id ?? '');
                  setViews(
                    next?.spec.appearances[0]?.referenceViews.map(
                      (view) => view.id
                    ) ?? []
                  );
                }}
              >
                {versions.map((item) => (
                  <option key={item.id} value={item.id}>
                    Version {item.revision}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Appearance
              <select
                aria-label="Reference appearance"
                className="mt-1 w-full rounded bg-[#131313] p-2"
                value={appearanceId}
                onChange={(event) => {
                  setAppearanceId(event.target.value);
                  setViews(
                    version?.spec.appearances
                      .find((item) => item.id === event.target.value)
                      ?.referenceViews.map((view) => view.id) ?? []
                  );
                }}
              >
                {version?.spec.appearances.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-3 gap-2">
              {appearance?.referenceViews.map((view) => (
                <label key={view.id} className="space-y-1">
                  <img
                    src={view.url}
                    alt={view.angle}
                    className="aspect-square rounded object-cover"
                  />
                  <span className="flex gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={views.includes(view.id)}
                      onChange={(event) =>
                        setViews((old) =>
                          event.target.checked
                            ? [...old, view.id]
                            : old.filter((id) => id !== view.id)
                        )
                      }
                    />
                    {view.angle}
                  </span>
                </label>
              ))}
            </div>
            <button
              onClick={() => void submit()}
              disabled={busy || !views.length}
              className="w-full rounded-lg bg-[#d5f9a5] px-3 py-2 font-medium text-black disabled:opacity-40"
            >
              {busy ? 'Saving…' : 'Save reference binding'}
            </button>
          </>
        )}
        {error || canvas.error ? (
          <p role="alert" className="text-red-300">
            {error || canvas.error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
