'use client';

/**
 * 目标市场(美国,固定)+ 视频受众分类(女频/男频)+ 改编强度(轻度 0–3 处 /
 * 中度 3–6 处 / 深度全局结构 / 不改写仅本地化)→「创建改编任务」。
 *
 * 执行(改编要求写进剧集设定圣经,每集规划都会读到;对白锁英语),按对话
 * 计费,不另收一单。
 */
import { useState } from 'react';
import { ChevronDown, Globe, PenLine, UserRound, X } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';

import { useDirectorStudioT } from './director-studio-i18n';

export const DIRECTOR_ADAPT_AUDIENCES = ['female', 'male'] as const;
export type DirectorAdaptAudience = (typeof DIRECTOR_ADAPT_AUDIENCES)[number];
export const DIRECTOR_ADAPT_INTENSITIES = [
  'light',
  'medium',
  'deep',
  'none',
] as const;
export type DirectorAdaptIntensity =
  (typeof DIRECTOR_ADAPT_INTENSITIES)[number];

export interface DirectorAdaptSettings {
  market: 'us';
  audience: DirectorAdaptAudience;
  intensity: DirectorAdaptIntensity;
}

const INTENSITY_RULE: Record<DirectorAdaptIntensity, string> = {
  light:
    'Light adaptation: change 0–3 key plot points where they would not land with the target audience; keep everything else.',
  medium:
    'Medium adaptation: change 3–6 key plot points to fit the target market and audience; keep the core premise and character arcs.',
  deep: 'Deep adaptation: restructure the story globally for the target market and audience; keep the core premise.',
  none: 'No rewrite: keep the plot, scenes and beats exactly; only localize elements (names, places, food, holidays, institutions, idioms, currency) for the target market.',
};

/** 写进剧集设定圣经的改编要求(英文,规划层提示词是英文)。 */
export function directorAdaptBible(settings: DirectorAdaptSettings): string {
  const audience =
    settings.audience === 'female'
      ? 'female-oriented short drama (romance, emotional payoff, relationships)'
      : 'male-oriented short drama (power fantasy, revenge, rising status)';
  return [
    'OVERSEAS ADAPTATION (改编出海) — applies to every episode of this series.',
    'Target market: United States. Audience: ' + audience + '.',
    INTENSITY_RULE[settings.intensity],
    'Localize every element for US viewers: American names, US settings and institutions, local food, holidays, money and slang. Characters, locations and visuals must look like they belong in the US.',
    'All dialogue, narration and on-screen text are in natural American English.',
    settings.intensity === 'none'
      ? 'Before producing, list the localized replacements (original → US version) in one short message.'
      : 'Before writing, propose the adaptation (which plot points change and how, plus the localized replacements) and let the user confirm or edit it with ask_choice; then write from the confirmed adaptation.',
  ].join('\n');
}

export function DirectorAdaptDialog({
  open,
  script,
  busy,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  script: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (settings: DirectorAdaptSettings) => void;
}) {
  const t = useDirectorStudioT();
  const [audience, setAudience] = useState<DirectorAdaptAudience>('female');
  const [intensity, setIntensity] = useState<DirectorAdaptIntensity>('none');
  const [expanded, setExpanded] = useState(false);

  const field =
    'relative flex h-[52px] items-center gap-2.5 rounded-[12px] border border-white/10 bg-white/[0.03] px-3';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[calc(100vh-48px)] w-[calc(100vw-32px)] max-w-[440px] flex-col gap-0 rounded-[20px] border-white/10 bg-[#1a1a1a] p-0 text-white sm:max-w-[440px]"
      >
        <div className="flex items-center justify-between px-6 pt-5">
          <DialogTitle className="m-0 text-[22px] font-bold">
            {t('adapt.title')}
          </DialogTitle>
          <button
            type="button"
            aria-label={t('adapt.close')}
            onClick={() => onOpenChange(false)}
            className="flex size-8 cursor-pointer items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-6 pt-3 pb-6">
          <p
            className={`m-0 text-[13px] leading-[1.6] whitespace-pre-wrap text-white/75 ${
              expanded ? '' : 'line-clamp-4'
            }`}
          >
            {script}
          </p>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="mt-3 h-8 cursor-pointer rounded-[8px] bg-white/[0.06] px-3 text-[12px] text-white/70 hover:text-white"
          >
            {expanded ? t('adapt.collapse') : t('adapt.viewScript')}
          </button>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className={field}>
              <Globe className="size-4 shrink-0 text-white/60" />
              <span className="flex flex-col">
                <span className="text-[11px] text-white/45">
                  {t('adapt.market')}
                </span>
                <span className="text-[13px] font-semibold">
                  {t('adapt.marketUs')}
                </span>
              </span>
            </div>
            <label className={field}>
              <UserRound className="size-4 shrink-0 text-white/60" />
              <span className="flex flex-1 flex-col">
                <span className="text-[11px] text-white/45">
                  {t('adapt.audience')}
                </span>
                <select
                  aria-label={t('adapt.audience')}
                  value={audience}
                  onChange={(e) =>
                    setAudience(e.target.value as DirectorAdaptAudience)
                  }
                  className="cursor-pointer appearance-none bg-transparent text-[13px] font-semibold outline-none"
                >
                  {DIRECTOR_ADAPT_AUDIENCES.map((key) => (
                    <option key={key} value={key} className="bg-[#1a1a1a]">
                      {t(`adapt.audiences.${key}`)}
                    </option>
                  ))}
                </select>
              </span>
              <ChevronDown className="pointer-events-none size-4 text-white/50" />
            </label>
            <label className={`${field} col-span-2`}>
              <PenLine className="size-4 shrink-0 text-white/60" />
              <span className="flex flex-1 flex-col">
                <span className="text-[11px] text-white/45">
                  {t('adapt.intensity')}
                </span>
                <select
                  aria-label={t('adapt.intensity')}
                  value={intensity}
                  onChange={(e) =>
                    setIntensity(e.target.value as DirectorAdaptIntensity)
                  }
                  className="cursor-pointer appearance-none bg-transparent text-[13px] font-semibold outline-none"
                >
                  {DIRECTOR_ADAPT_INTENSITIES.map((key) => (
                    <option key={key} value={key} className="bg-[#1a1a1a]">
                      {t(`adapt.intensities.${key}`)} ·{' '}
                      {t(`adapt.intensityHints.${key}`)}
                    </option>
                  ))}
                </select>
              </span>
              <ChevronDown className="pointer-events-none size-4 text-white/50" />
            </label>
          </div>
          <p className="m-0 mt-4 text-[12px] leading-[1.6] text-white/45">
            {t('adapt.hint')}
          </p>
          <div className="mt-6 flex justify-end">
            <button
              type="button"
              disabled={busy || !script.trim()}
              onClick={() => onSubmit({ market: 'us', audience, intensity })}
              className="h-10 cursor-pointer rounded-full bg-[#fb23c2] px-6 text-[14px] font-semibold text-white hover:brightness-110 disabled:cursor-default disabled:bg-white/10 disabled:text-white/40"
            >
              {busy ? t('entry.creating') : t('adapt.submit')}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
