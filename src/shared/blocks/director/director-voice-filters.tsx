'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useLocale } from 'next-intl';

import { cn } from '@/shared/lib/utils';

import { useDirectorStudioT } from './director-studio-i18n';
import {
  DIRECTOR_VOICE_TAXONOMY,
  voiceFilterValues,
  type DirectorCatalogVoice,
  type VoiceCatalogFilters,
} from './director-voice-catalog';

const dimensions = [
  'gender',
  'age_group',
  'languages',
  'accent',
  'emotion_eleven_labs_v4',
  'voice_styles',
  'use_cases',
] as const;

export function DirectorVoiceFilters({
  value,
  onConfirm,
  onClose,
  anchor,
  children,
  connectedVoices,
}: {
  value: VoiceCatalogFilters;
  onConfirm: (value: VoiceCatalogFilters) => void;
  onClose: () => void;
  anchor: HTMLElement | null;
  children: ReactNode;
  connectedVoices?: DirectorCatalogVoice[];
}) {
  const t = useDirectorStudioT();
  const locale = useLocale();
  const [draft, setDraft] = useState(value);
  const [active, setActive] = useState<string>('gender');
  const sections = useRef<Record<string, HTMLElement | null>>({});
  const optionsFor = (key: string) => {
    const options =
      DIRECTOR_VOICE_TAXONOMY.find((d) => d.code === key)?.options ?? [];
    if (!connectedVoices) return options;
    return [
      ...new Set(
        connectedVoices.flatMap((voice) => voiceFilterValues(voice)[key] ?? [])
      ),
    ]
      .filter(Boolean)
      .map((code) => ({
        code,
        nameI18n: options.find((option) => option.code === code)?.nameI18n ?? {
          en: code,
          zh: code,
        },
      }));
  };
  const rect = anchor?.getBoundingClientRect();
  const width = Math.min(800, window.innerWidth - 32);
  const left = Math.max(
    16,
    Math.min((rect?.right ?? 816) - 20 - width, window.innerWidth - width - 16)
  );
  const top = Math.min(
    (rect?.top ?? 88) + 112,
    Math.max(16, window.innerHeight - 300)
  );
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [onClose]);
  const jump = (key: string) => {
    setActive(key);
    sections.current[key]?.scrollIntoView({
      block: 'start',
      behavior: 'smooth',
    });
  };
  const toggle = (key: string, code: string) =>
    setDraft((current) => {
      const selected = current[key] ?? [];
      const next = {
        ...current,
        [key]: selected.includes(code)
          ? selected.filter((v) => v !== code)
          : [...selected, code],
      };
      if (key === 'languages' && !next.languages.includes('zh-CN'))
        next.accent = [];
      return next;
    });
  return (
    <div
      role="dialog"
      aria-label={t('publicActors.advanced')}
      style={{
        left,
        top,
        width,
        height: Math.min(608, window.innerHeight - top - 16),
      }}
      className="fixed z-[68] flex flex-col overflow-hidden rounded-[24px] border border-white/10 bg-[#1a1a1a] text-sm shadow-2xl"
    >
      <header className="flex h-[58px] shrink-0 items-center justify-between border-b border-white/10 px-5">
        <h2 className="font-medium text-white">{t('publicActors.advanced')}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('voiceCatalog.closeFilters')}
          className="p-1 text-[#999]"
        >
          <X size={16} />
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={t('voiceCatalog.categories')}
          className="w-[200px] shrink-0 space-y-1 overflow-y-auto border-r border-white/10 p-4 max-sm:w-[120px]"
        >
          {[...dimensions, 'settings'].map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => jump(key)}
              aria-current={active === key ? 'true' : undefined}
              className={cn(
                'block w-full rounded-xl px-4 py-3 text-left',
                active === key && 'bg-[#2b2b2b] text-white'
              )}
            >
              {t(`voiceCatalog.${key}`)}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto px-5">
          {dimensions.map((key) => (
            <section
              key={key}
              ref={(node) => {
                sections.current[key] = node;
              }}
              role="group"
              aria-label={t(`voiceCatalog.${key}`)}
              className="scroll-mt-0 border-b border-white/[0.07] py-5 last:border-0"
            >
              <h3 className="mb-3 font-medium text-white">
                {t(`voiceCatalog.${key}`)}
              </h3>
              <div className="flex flex-wrap gap-3">
                {optionsFor(key).map((option) => {
                  const names = option.nameI18n as Record<string, string>;
                  const selected = !!draft[key]?.includes(option.code);
                  return (
                    <button
                      key={option.code}
                      type="button"
                      role="checkbox"
                      aria-checked={selected}
                      disabled={
                        key === 'accent' && !draft.languages?.includes('zh-CN')
                      }
                      onClick={() => toggle(key, option.code)}
                      className={cn(
                        'rounded-full border border-transparent bg-[#242424] px-4 py-2 text-[#bbb] disabled:cursor-not-allowed disabled:opacity-35',
                        key === 'gender' &&
                          'flex w-[180px] flex-col gap-2 rounded-xl text-left',
                        selected &&
                          'border-[#e72db5] bg-[#e72db5]/10 text-[#f3b8e2]'
                      )}
                    >
                      {key === 'gender' ? (
                        <span aria-hidden="true" className="text-lg">
                          {option.code === 'female' ? '♀' : '♂'}
                        </span>
                      ) : null}
                      {names[locale] || names.zh || option.code}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          <section
            ref={(node) => {
              sections.current.settings = node;
            }}
            className="py-5"
            aria-label={t('voiceCatalog.settings')}
          >
            <h3 className="mb-3 font-medium">{t('voiceCatalog.settings')}</h3>
            {children}
          </section>
        </div>
      </div>
      <footer className="flex h-[76px] shrink-0 items-center justify-end gap-3 border-t border-white/10 px-5">
        <button
          type="button"
          disabled={!Object.values(draft).some((v) => v.length)}
          onClick={() => setDraft({})}
          className="rounded-full bg-[#292929] px-4 py-2 text-xs disabled:opacity-40"
        >
          {t('publicActors.clear')}
        </button>
        <button
          type="button"
          onClick={() => onConfirm(draft)}
          className="rounded-full bg-[#e72db5] px-5 py-2 text-white"
        >
          {t('publicActors.confirm')}
        </button>
      </footer>
    </div>
  );
}
