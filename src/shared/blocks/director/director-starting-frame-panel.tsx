'use client';

import { useEffect, useState } from 'react';

import { CreationFormPanel } from '@/shared/blocks/image-suite/creation-form-panel';
import { toolBySlug } from '@/shared/blocks/image-suite/data';
import { DirectorFormCopyProvider } from '@/shared/blocks/studio/shared-form-copy';
import type { DirectorShot } from '@/shared/contracts/director';
import type { DirectorStartingFrameForm } from '@/shared/contracts/director-starting-frame';

import type {
  DirectorSubmitRequest,
  DirectorSubmitResult,
} from './use-director-generation';

const imageTool = toolBySlug('create-image')!;

export function DirectorStartingFramePanel({
  shot,
  sceneDescription,
  onSubmit,
  onClose,
}: {
  shot: DirectorShot;
  sceneDescription: string;
  onSubmit: (request: DirectorSubmitRequest) => Promise<DirectorSubmitResult>;
  onClose: () => void;
}) {
  const [data, setData] = useState<DirectorStartingFrameForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setData(null);
    setError(null);
    void (async () => {
      try {
        const response = await fetch(
          `/api/director/shots/${shot.id}/frame-form`,
          { signal: abort.signal, cache: 'no-store' }
        );
        const payload = await response.json();
        if (!response.ok || !payload.success)
          throw new Error(
            payload.error?.message || 'Could not load starting frame options.'
          );
        if (!abort.signal.aborted) setData(payload.data);
      } catch (cause) {
        if (!abort.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Could not load starting frame options.'
          );
      }
    })();
    return () => abort.abort();
  }, [shot.id, reload]);

  if (!data || !data.models.length)
    return (
      <div className="space-y-3 rounded-xl border border-white/10 bg-[#121314] p-4 text-sm text-white">
        <p className="font-semibold">Create starting frame</p>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p role="status">Loading starting frame options…</p>
        ) : (
          <p role="alert">
            No available image model supports all references and the aspect
            ratio in this specification.
          </p>
        )}
        {(error || data) && (
          <button
            type="button"
            onClick={() => setReload((value) => value + 1)}
            className="mr-4 underline"
          >
            Reload options
          </button>
        )}
        <button type="button" onClick={onClose} className="underline">
          Close starting frame
        </button>
      </div>
    );
  const preferred =
    data.models.find(
      (model) =>
        model.slug === imageTool.defaultModel ||
        model.routeSlug === imageTool.defaultModel
    ) ?? data.models[0];
  const referenceImages = data.references.map((ref) => ref.url);
  return (
    <div
      className="flex h-[min(620px,70dvh)] min-h-0 flex-col overflow-hidden rounded-xl border border-white/10"
      aria-label="Create starting frame"
    >
      <DirectorFormCopyProvider>
        <CreationFormPanel
          key={`${shot.id}:${data.revision?.id ?? 'legacy'}:${reload}`}
          mode="chat"
          tool={{ ...imageTool, label: 'Create starting frame' }}
          models={data.models}
          initialModelSlug={preferred.slug}
          initialInput={{
            prompt: data.revision?.spec.action || sceneDescription,
            imageUrls: referenceImages,
            aspectRatio: data.revision?.spec.aspectRatio,
            imageCount: 1,
            autoEnhancePrompt: false,
          }}
          lockedInputs={{
            imageCount: 1,
            ...(data.revision
              ? { referenceImages, aspectRatio: data.revision.spec.aspectRatio }
              : {}),
          }}
          submitLabel="Generate starting frame"
          submitError={error}
          onClose={onClose}
          onSubmit={async (input, meta) => {
            setError(null);
            const result = await onSubmit({
              tool: 'create-image',
              modelSlug: meta.slug,
              modelName: meta.modelName,
              shotId: shot.id,
              input: {
                ...input,
                toolParams: {
                  ...(input.toolParams && typeof input.toolParams === 'object'
                    ? input.toolParams
                    : {}),
                  directorExpectedShotSpecRevisionId: data.revision?.id ?? null,
                },
              },
            });
            if (result.ok) onClose();
            else setError(result.message);
            return result.ok;
          }}
        />
      </DirectorFormCopyProvider>
    </div>
  );
}
