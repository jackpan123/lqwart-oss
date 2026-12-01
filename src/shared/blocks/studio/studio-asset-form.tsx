'use client';

import { useState } from 'react';

import { isToolAvailable } from '@/config/tools/availability';
import { audioToolBySlug } from '@/shared/blocks/audio-suite/data';
import { MusicFormPanel } from '@/shared/blocks/audio-suite/music-form-panel';
import { SoundEffectFormPanel } from '@/shared/blocks/audio-suite/sound-effect-form-panel';
import { VoiceOverFormPanel } from '@/shared/blocks/audio-suite/voice-over-form-panel';
import { CreationFormPanel } from '@/shared/blocks/image-suite/creation-form-panel';
import { toolBySlug } from '@/shared/blocks/image-suite/data';
import { useStudioCopy } from '@/shared/blocks/studio/studio-copy';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoFormPanel } from '@/shared/blocks/video-suite/video-form-panel';
import type { CanvasNode } from '@/shared/contracts/director-canvas';
import { directorDefaultModel } from '@/shared/contracts/director-model-policy';

import { DirectorFormCopyProvider } from './shared-form-copy';
import type { StudioCatalog } from './studio-types';

export function StudioAssetForm({
  node,
  catalog,
  initialInput,
  onSubmit,
  onClose,
  error,
  disabled,
  onUploadFile,
  onDraftChange,
}: {
  node: Extract<CanvasNode, { type: 'asset' }>;
  catalog: StudioCatalog;
  initialInput?: Record<string, unknown>;
  onSubmit: (
    input: Record<string, unknown>,
    meta: { formId: string; credits: number }
  ) => Promise<boolean>;
  onClose: () => void;
  error?: string | null;
  disabled?: boolean;
  onUploadFile: (file: File) => Promise<string>;
  onDraftChange: (
    draft: import('./use-form-draft-publisher').StudioFormDraft
  ) => void;
}) {
  const copy = useStudioCopy();
  const [audioTool, setAudioTool] = useState(
    () => node.data.form?.formId.split(':')[0] || 'create-voice-over'
  );
  const shared = {
    onUploadFile,
    onDraftChange,
    mode: 'chat' as const,
    initialInput: initialInput ?? node.data.form?.values,
    initialModelSlug:
      node.data.form?.formId.split(':')[1] ??
      (node.data.mediaKind === 'video'
        ? directorDefaultModel(catalog.videos, 'video')?.slug
        : node.data.mediaKind === 'image'
          ? directorDefaultModel(catalog.images, 'image')?.slug
          : catalog.voices.find((model) => model !== null)?.slug),
    onSubmit,
    onClose,
    submitError: error,
  };
  return (
    <DirectorFormCopyProvider>
      <div
        className="relative flex min-h-[460px] flex-col"
        aria-busy={disabled}
      >
        {disabled ? (
          <p className="px-4 py-3 text-xs text-amber-200">
            {copy('Stop the active production run before generating manually.')}
          </p>
        ) : null}
        <div
          inert={disabled}
          className={disabled ? 'pointer-events-none opacity-50' : 'contents'}
        >
          {node.data.mediaKind === 'image' ? (
            <CreationFormPanel
              {...shared}
              tool={toolBySlug('create-image')!}
              models={catalog.images}
            />
          ) : node.data.mediaKind === 'video' ? (
            <VideoFormPanel
              {...shared}
              tool={videoToolBySlug('create-video')!}
              models={catalog.videos}
              startFrameModels={catalog.startFrameVideos}
            />
          ) : (
            <>
              <div className="flex gap-1 border-b border-white/10 p-2">
                {[
                  ['create-music', 'Music'],
                  ['create-voice-over', 'Voice'],
                  ['create-sound-effect', 'Sound effects'],
                ]
                  .filter(([key]) => isToolAvailable(key))
                  .map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setAudioTool(key)}
                      className={`rounded-md px-3 py-2 text-xs ${audioTool === key ? 'bg-white/15' : 'text-white/60'}`}
                    >
                      {copy(label)}
                    </button>
                  ))}
              </div>
              {!isToolAvailable(audioTool) ? (
                <p className="p-4 text-sm text-white/60">
                  {copy(
                    'This tool has been retired. Your saved draft is preserved.'
                  )}
                </p>
              ) : audioTool === 'create-voice-over' ? (
                <VoiceOverFormPanel
                  key={audioTool}
                  {...shared}
                  tool={audioToolBySlug(audioTool)!}
                  initialInput={
                    node.data.form &&
                    !node.data.form.formId.startsWith(`${audioTool}:`)
                      ? undefined
                      : shared.initialInput
                  }
                  initialModelSlug={
                    node.data.form &&
                    !node.data.form.formId.startsWith(`${audioTool}:`)
                      ? undefined
                      : shared.initialModelSlug
                  }
                  models={catalog.voices}
                />
              ) : audioTool === 'create-sound-effect' ? (
                <SoundEffectFormPanel
                  key={audioTool}
                  {...shared}
                  tool={audioToolBySlug(audioTool)!}
                  model={catalog.soundEffect}
                />
              ) : (
                <MusicFormPanel
                  key={audioTool}
                  {...shared}
                  tool={audioToolBySlug('create-music')!}
                  model={catalog.music[0] ?? null}
                  fullModel={catalog.music[1]}
                />
              )}
            </>
          )}
        </div>
      </div>
    </DirectorFormCopyProvider>
  );
}
