'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';

import type { AgentComposerToolbarApi } from '@/shared/blocks/agent-chat/composer';
import { AssetAnchoredPopover } from '@/shared/blocks/image-suite/asset-anchored-popover';

import { useDirectorStudioT } from './director-studio-i18n';

type Lane = 'image' | 'video' | 'audio';
type Catalog = Record<Lane, { slug: string; name: string }[]>;
export function DirectorModelPicker({
  storyId,
  api,
}: {
  storyId: string;
  api: AgentComposerToolbarApi;
}) {
  const t = useDirectorStudioT();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [lane, setLane] = useState<Lane>('image');
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setFailed(false);
    void fetch(`/api/director/stories/${storyId}/models`, {
      signal: controller.signal,
    })
      .then((response) => response.json())
      .then((body) => {
        if (!body.success) throw new Error('catalog unavailable');
        setCatalog(body.data);
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setFailed(true);
      });
    return () => controller.abort();
  }, [open, storyId]);
  return (
    <>
      <button
        ref={trigger}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        type="button"
        disabled={api.disabled}
        className="flex h-8 shrink-0 items-center gap-1 rounded-full px-1.5 text-xs text-[#b0b4ba] hover:bg-white/5"
      >
        Agent
        <ChevronDown size={14} />
      </button>
      {open ? (
        <AssetAnchoredPopover
          anchor={trigger}
          testId="director-model-picker"
          role="dialog"
          ariaLabel="Agent"
          onClose={() => setOpen(false)}
          side="top"
          align="start"
          className="w-[340px] rounded-2xl border-white/10 bg-[#1b1b1b] p-3 text-white"
        >
          <div className="mb-3 flex gap-2">
            {(['image', 'video', 'audio'] as const).map((value) => (
              <button
                type="button"
                key={value}
                onClick={() => setLane(value)}
                className={`flex-1 rounded-full py-1.5 text-xs ${lane === value ? 'bg-white/15' : 'text-white/50'}`}
              >
                {t(`composer.models.${value}`)}
              </button>
            ))}
          </div>
          <label className="mb-2 flex items-center gap-2 rounded-lg bg-white/5 px-2">
            <Search size={14} />
            <input
              aria-label={t('composer.models.search')}
              placeholder={t('composer.models.search')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-8 w-full bg-transparent text-xs outline-none"
            />
          </label>
          <div className="max-h-72 overflow-y-auto">
            {failed ? (
              <p className="text-xs text-red-300">
                {t('composer.models.failed')}
              </p>
            ) : !catalog ? (
              <p className="text-xs text-white/50">
                {t('composer.models.loading')}
              </p>
            ) : (
              catalog[lane]
                .filter((model) =>
                  `${model.name} ${model.slug}`
                    .toLowerCase()
                    .includes(query.toLowerCase())
                )
                .map((model) => (
                  <button
                    type="button"
                    key={model.slug}
                    className="block w-full rounded-lg p-2 text-left text-sm hover:bg-white/10"
                    onClick={() => {
                      api.appendText?.(
                        t('composer.models.instruction', {
                          type: t(`composer.models.${lane}`),
                          model: model.name,
                          slug: model.slug,
                        })
                      );
                      setOpen(false);
                    }}
                  >
                    {model.name}
                  </button>
                ))
            )}
          </div>
        </AssetAnchoredPopover>
      ) : null}
    </>
  );
}
