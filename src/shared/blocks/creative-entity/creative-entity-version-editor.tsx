'use client';

import { useMemo, useState } from 'react';
import { z } from 'zod';

import { libraryVoiceById } from '@/shared/blocks/audio-suite/voice-data';
import { VoiceSelectDialog } from '@/shared/blocks/audio-suite/voice-select-dialog';
import {
  productionButtonClass as buttonClass,
  productionInputClass as inputClass,
  ProductionDraftFeedback,
  useProductionDraft,
} from '@/shared/blocks/director/director-versioned-draft';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import {
  CreativeEntityVersion,
  CreativeEntityVersionSpec,
} from '@/shared/contracts/director-shot-spec';

type Appearance = CreativeEntityVersionSpec['appearances'][number];
const angles: {
  value: Appearance['referenceViews'][number]['angle'];
  label: string;
}[] = [
  { value: 'other', label: 'Other / unspecified' },
  { value: 'front', label: 'Front' },
  { value: 'side', label: 'Side' },
  { value: 'three_quarter', label: 'Three-quarter' },
  { value: 'back', label: 'Back' },
  { value: 'full_body', label: 'Full body' },
];
const versionList = z.object({
  currentRevisionId: z.string().nullable(),
  versions: z.array(CreativeEntityVersion),
});
function decodeList(data: unknown) {
  const value = versionList.parse(data);
  return {
    current:
      value.versions.find(
        (version) => version.id === value.currentRevisionId
      ) ?? null,
    versions: value.versions,
  };
}
const decodeRevision = (data: unknown) => CreativeEntityVersion.parse(data);
const validate = (spec: CreativeEntityVersionSpec) => {
  if (!spec.identity.description.trim())
    return 'Describe this asset’s identity.';
  const incompleteAppearance = spec.appearances.findIndex(
    (appearance) => !appearance.name.trim() || !appearance.referenceViews.length
  );
  if (incompleteAppearance >= 0)
    return `Appearance ${incompleteAppearance + 1} needs a name and at least one saved reference image.`;
  if (
    spec.voices.some(
      (voice) =>
        voice.locale.trim().length < 2 || !(voice.voiceAssetId || voice.voiceId)
    )
  )
    return 'Choose a language and a voice for each language voice.';
  if (
    new Set(spec.voices.map((voice) => voice.locale.toLowerCase().trim()))
      .size !== spec.voices.length
  )
    return 'Choose one voice per language.';
  const result = CreativeEntityVersionSpec.safeParse(spec);
  return result.success
    ? null
    : 'Some asset details are incomplete. Check the appearances, references and language voices.';
};

export function CreativeEntityVersionEditor({
  entity,
  onClose,
  onSaved,
}: {
  entity: CreativeEntity;
  onClose: () => void;
  onSaved?: (version: CreativeEntityVersion) => void;
}) {
  const refs = useMemo(
    () => [
      ...new Set([
        ...entity.refs,
        ...(entity.thumbUrl ? [entity.thumbUrl] : []),
      ]),
    ],
    [entity.refs, entity.thumbUrl]
  );
  const initialSpec = useMemo<CreativeEntityVersionSpec>(
    () => ({
      schemaVersion: 1,
      identity: {
        description: entity.description || entity.name,
        distinguishingFeatures: '',
      },
      appearances: [
        {
          id: 'original',
          name: 'Original',
          description: '',
          referenceViews: refs.slice(0, 8).map((url, index) => ({
            id: `view-${index + 1}`,
            url,
            angle: 'other',
          })),
        },
      ],
      voices: [],
    }),
    [entity.description, entity.name, refs]
  );
  const form = useProductionDraft({
    url: `/api/creative-entities/${entity.id}/versions`,
    initialSpec,
    method: 'POST',
    decodeList,
    decodeRevision,
    validate,
    onSaved,
  });
  const [voicePickerIndex, setVoicePickerIndex] = useState<number | null>(null);
  const [voiceNames, setVoiceNames] = useState<Record<string, string>>({});
  const updateAppearance = (index: number, patch: Partial<Appearance>) =>
    form.setDraft((previous) => ({
      ...previous,
      appearances: previous.appearances.map((appearance, i) =>
        i === index ? { ...appearance, ...patch } : appearance
      ),
    }));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) form.requestChange(onClose);
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden border-white/15 bg-[#111214] text-[#edeef0] sm:max-w-3xl">
        <DialogTitle>{entity.name} · Asset versions</DialogTitle>
        <DialogDescription className="text-[#a0a4ac]">
          Save identity, appearance, reference angles and language voices
          together. Existing shots keep their selected version.
        </DialogDescription>
        <div className="min-h-0 space-y-5 overflow-y-auto pr-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-[#a0a4ac]">
              {form.current
                ? `Current version ${form.current.revision}`
                : 'No saved version'}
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
              aria-label="Asset version history"
              className={`${inputClass} w-auto`}
              value=""
              disabled={form.loading || form.saving}
              onChange={(event) => form.loadVersion(event.target.value)}
            >
              <option value="">Load a saved version…</option>
              {form.versions.map((version) => (
                <option key={version.id} value={version.id}>
                  Version {version.revision}
                  {version.id === form.current?.id ? ' (current)' : ''}
                </option>
              ))}
            </select>
          </div>
          {form.loading ? <p role="status">Loading asset versions…</p> : null}
          <fieldset
            disabled={form.loading || form.saving || !form.loaded}
            className="space-y-5 disabled:opacity-60"
          >
            <section className="space-y-3">
              <h3 className="font-semibold">Identity</h3>
              <label className="block space-y-1 text-sm">
                Description
                <textarea
                  aria-label="Identity description"
                  className={inputClass}
                  rows={3}
                  maxLength={2000}
                  value={form.draft.identity.description}
                  onChange={(event) =>
                    form.setDraft((previous) => ({
                      ...previous,
                      identity: {
                        ...previous.identity,
                        description: event.target.value,
                      },
                    }))
                  }
                />
              </label>
              <label className="block space-y-1 text-sm">
                Distinguishing features
                <textarea
                  className={inputClass}
                  rows={2}
                  maxLength={2000}
                  value={form.draft.identity.distinguishingFeatures}
                  onChange={(event) =>
                    form.setDraft((previous) => ({
                      ...previous,
                      identity: {
                        ...previous.identity,
                        distinguishingFeatures: event.target.value,
                      },
                    }))
                  }
                />
              </label>
            </section>
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-semibold">Appearances & reference views</h3>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={form.draft.appearances.length >= 12}
                  onClick={() =>
                    form.setDraft((previous) => ({
                      ...previous,
                      appearances: [
                        ...previous.appearances,
                        {
                          id: `appearance-${crypto.randomUUID()}`,
                          name: `Appearance ${previous.appearances.length + 1}`,
                          description: '',
                          referenceViews: [],
                        },
                      ],
                    }))
                  }
                >
                  Add appearance
                </button>
              </div>
              {refs.length === 0 ? (
                <p role="alert" className="text-sm text-amber-200">
                  Add reference images in the asset editor first, then reopen
                  this panel.
                </p>
              ) : null}
              {form.draft.appearances.map((appearance, appearanceIndex) => (
                <fieldset
                  key={appearance.id}
                  className="space-y-3 rounded-xl border border-white/10 p-3"
                >
                  <legend className="px-1 text-sm">
                    Appearance {appearanceIndex + 1}
                  </legend>
                  <div className="flex gap-2">
                    <label className="flex-1 space-y-1 text-sm">
                      Name
                      <input
                        aria-label={`Appearance ${appearanceIndex + 1} name`}
                        className={inputClass}
                        maxLength={100}
                        value={appearance.name}
                        onChange={(event) =>
                          updateAppearance(appearanceIndex, {
                            name: event.target.value,
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className={`${buttonClass} self-end`}
                      disabled={form.draft.appearances.length === 1}
                      onClick={() =>
                        form.setDraft((previous) => ({
                          ...previous,
                          appearances: previous.appearances.filter(
                            (_, i) => i !== appearanceIndex
                          ),
                        }))
                      }
                    >
                      Remove appearance
                    </button>
                  </div>
                  <label className="block space-y-1 text-sm">
                    Clothing, hair & details
                    <textarea
                      aria-label={`Appearance ${appearanceIndex + 1} details`}
                      className={inputClass}
                      maxLength={2000}
                      rows={2}
                      value={appearance.description}
                      onChange={(event) =>
                        updateAppearance(appearanceIndex, {
                          description: event.target.value,
                        })
                      }
                    />
                  </label>
                  <p className="text-xs text-[#a0a4ac]">
                    Select saved images and label the view shown. Angles are not
                    inferred.
                  </p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {refs.map((url, refIndex) => {
                      const view = appearance.referenceViews.find(
                        (item) => item.url === url
                      );
                      return (
                        <div key={url} className="space-y-2">
                          <label className="block cursor-pointer space-y-1 text-xs">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={url}
                              alt={`Saved reference ${refIndex + 1}`}
                              className="aspect-square w-full rounded-lg bg-black object-contain"
                            />
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                aria-label={`Appearance ${appearanceIndex + 1} reference ${refIndex + 1}`}
                                checked={Boolean(view)}
                                disabled={
                                  !view && appearance.referenceViews.length >= 8
                                }
                                onChange={(event) =>
                                  updateAppearance(appearanceIndex, {
                                    referenceViews: event.target.checked
                                      ? [
                                          ...appearance.referenceViews,
                                          {
                                            id: `view-${crypto.randomUUID()}`,
                                            url,
                                            angle: 'other',
                                          },
                                        ]
                                      : appearance.referenceViews.filter(
                                          (item) => item.url !== url
                                        ),
                                  })
                                }
                              />
                              Image {refIndex + 1}
                            </span>
                          </label>
                          {view ? (
                            <select
                              aria-label={`Appearance ${appearanceIndex + 1} image ${refIndex + 1} angle`}
                              className={`${inputClass} px-1 text-xs`}
                              value={view.angle}
                              onChange={(event) =>
                                updateAppearance(appearanceIndex, {
                                  referenceViews: appearance.referenceViews.map(
                                    (item) =>
                                      item.id === view.id
                                        ? {
                                            ...item,
                                            angle: event.target
                                              .value as typeof view.angle,
                                          }
                                        : item
                                  ),
                                })
                              }
                            >
                              {angles.map((angle) => (
                                <option key={angle.value} value={angle.value}>
                                  {angle.label}
                                </option>
                              ))}
                            </select>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
            </section>
            {entity.kind === 'character' ? (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">Language voices</h3>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={form.draft.voices.length >= 20}
                    onClick={() =>
                      form.setDraft((previous) => ({
                        ...previous,
                        voices: [
                          ...previous.voices,
                          { locale: previous.voices.length ? '' : 'en' },
                        ],
                      }))
                    }
                  >
                    Add language voice
                  </button>
                </div>
                <p className="text-xs text-[#a0a4ac]">
                  Choose a library voice or one of your saved voices for each
                  language.
                </p>
                {form.draft.voices.map((voice, index) => {
                  const voiceKey = voice.voiceAssetId || voice.voiceId || '';
                  const name =
                    voiceNames[voiceKey] ||
                    libraryVoiceById(voice.voiceId)?.name ||
                    (voice.voiceAssetId
                      ? (entity.voiceAssetId === voice.voiceAssetId
                          ? entity.voiceName
                          : null) || 'Saved voice'
                      : 'Choose voice');
                  return (
                    <div key={index} className="flex flex-wrap items-end gap-2">
                      <label className="min-w-32 flex-1 space-y-1 text-sm">
                        Language
                        <input
                          aria-label={`Voice ${index + 1} language`}
                          className={inputClass}
                          placeholder="en, es, fr…"
                          maxLength={35}
                          value={voice.locale}
                          onChange={(event) =>
                            form.setDraft((previous) => ({
                              ...previous,
                              voices: previous.voices.map((item, i) =>
                                i === index
                                  ? { ...item, locale: event.target.value }
                                  : item
                              ),
                            }))
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className={buttonClass}
                        aria-label={`Choose voice for language ${index + 1}`}
                        onClick={() => setVoicePickerIndex(index)}
                      >
                        {name}
                      </button>
                      <button
                        type="button"
                        className={buttonClass}
                        aria-label={`Remove language voice ${index + 1}`}
                        onClick={() =>
                          form.setDraft((previous) => ({
                            ...previous,
                            voices: previous.voices.filter(
                              (_, i) => i !== index
                            ),
                          }))
                        }
                      >
                        Remove
                      </button>
                    </div>
                  );
                })}
              </section>
            ) : null}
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
              {form.saving ? 'Saving…' : 'Save asset version'}
            </button>
          </div>
        </div>
        <VoiceSelectDialog
          open={voicePickerIndex !== null}
          selectedId={
            voicePickerIndex !== null
              ? (form.draft.voices[voicePickerIndex]?.voiceId ?? '')
              : ''
          }
          onClose={() => setVoicePickerIndex(null)}
          onSelect={(voice) => {
            if (voicePickerIndex === null) return;
            setVoiceNames((previous) => ({
              ...previous,
              [voice.assetId || voice.id]: voice.name,
            }));
            form.setDraft((previous) => ({
              ...previous,
              voices: previous.voices.map((item, index) =>
                index === voicePickerIndex
                  ? {
                      locale: item.locale,
                      ...(voice.assetId
                        ? { voiceAssetId: voice.assetId }
                        : { voiceId: voice.id }),
                    }
                  : item
              ),
            }));
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
