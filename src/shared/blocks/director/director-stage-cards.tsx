'use client';

/**
 * - `choice`:每个阶段收尾的固定选项门(「满意，请继续 / 我要修改」等),
 * - `film_settings`:艺术总监开场卡「影片比例 + 对白语言 → 确认并继续」,
 *   提交后聊天里显示「信息已确认」。
 * - `storyboard_plan`:分镜师的「分镜方案」卡(模型 + 联动分辨率 + 多图参考/
 *   宫格图 → 确认并继续),提交后同样显示「信息已确认」。
 *
 * 2026-10-22 聊天全文)。
 */
import { useState } from 'react';
import { BookOpen, Check, ChevronDown, Undo2 } from 'lucide-react';

import { createUiBlockSubmission } from '@/shared/blocks/agent-chat/ui-block-submission';
import {
  STORYBOARD_PLAN_MODES,
  type AgentChoiceBlock,
  type AgentFilmSettingsBlock,
  type AgentStoryboardPlanBlock,
  type AgentUiBlockSubmission,
} from '@/shared/contracts/agent-chat';

import { useDirectorStudioT } from './director-studio-i18n';

export const CHOICE_ACTION = 'choose';
export const FILM_SETTINGS_ACTION = 'confirm_film_settings';
export const STORYBOARD_PLAN_ACTION = 'confirm_storyboard_plan';

const MODE_COPY = { multi_ref: 'multiRef', grid: 'grid' } as const;


const CONFIRM_BUTTON_CLASS =
  'mt-4 flex h-11 w-full cursor-pointer items-center justify-center rounded-full bg-[#fb23c2] text-[15px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-default disabled:opacity-40';

function tileClass(selected: boolean): string {
  return `flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[14px] border text-[14px] transition-colors disabled:cursor-default ${
    selected
      ? 'border-[#edeef0] bg-white/[0.06] text-[#edeef0]'
      : 'border-transparent bg-white/[0.04] text-[#8a9095] hover:text-[#edeef0]'
  }`;
}

/* ------------------------------------------------------------------ */
/* 固定选项门                                                          */
/* ------------------------------------------------------------------ */

export function DirectorChoiceCard({
  block,
  answered,
  busy,
  onAnswer,
  onViewScript,
}: {
  block: AgentChoiceBlock;
  answered: boolean;
  busy?: boolean;
  onAnswer: (submission: AgentUiBlockSubmission) => void;
  /** 剧本阶段的门:给「查看剧本全文」入口,让用户先读剧情再判断。 */
  onViewScript?: () => void;
}) {
  const t = useDirectorStudioT();
  const [picked, setPicked] = useState<string | null>(null);
  const locked = answered || busy === true || picked !== null;
  const choose = (option: string) => {
    if (locked) return;
    setPicked(option);
    onAnswer(
      createUiBlockSubmission(`Action: ${CHOICE_ACTION}\nchoice: ${option}`, {
        displayText: option,
      })
    );
  };
  return (
    <div className="w-full max-w-[560px] text-[14px] leading-6 text-[#edeef0]">
      <p className="m-0">{block.question}</p>
      {onViewScript ? (
        <button
          type="button"
          onClick={onViewScript}
          className="mt-3 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] border border-dashed border-white/20 text-[14px] text-[#edeef0] transition-colors hover:bg-white/[0.06]"
        >
          <BookOpen size={16} />
          {t('scriptView.open')}
        </button>
      ) : null}
      <div className="mt-3 flex flex-col gap-2.5">
        {block.options.map((option, index) => (
          <button
            key={option}
            type="button"
            disabled={locked}
            onClick={() => choose(option)}
            className={`h-11 w-full cursor-pointer rounded-[12px] border text-[14px] transition-colors disabled:cursor-default ${
              picked === option || (picked === null && index === 0 && !locked)
                ? 'border-[#8a9095] bg-white/[0.04] text-[#edeef0]'
                : 'border-transparent bg-white/[0.06] text-[#b0b4ba] hover:text-[#edeef0]'
            } ${locked && picked !== option ? 'opacity-60' : ''}`}
          >
            {option}
          </button>
        ))}
      </div>
      {block.hint ? (
        <p className="m-0 mt-3 text-[13px] text-[#b0b4ba]">{block.hint}</p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 艺术总监开场卡:影片比例 + 对白语言                                   */
/* ------------------------------------------------------------------ */

function AspectGlyph({ ratio }: { ratio: string }) {
  const [w, h] = ratio.split(':').map(Number);
  const scale = 18 / Math.max(w || 1, h || 1);
  return (
    <span
      aria-hidden
      className="block rounded-[3px] border-2 border-current"
      style={{
        width: Math.max(8, Math.round((w || 1) * scale * 1.4)),
        height: Math.max(8, Math.round((h || 1) * scale * 1.4)),
      }}
    />
  );
}

export function DirectorFilmSettingsCard({
  block,
  answered,
  busy,
  onAnswer,
}: {
  block: AgentFilmSettingsBlock;
  answered: boolean;
  busy?: boolean;
  onAnswer: (submission: AgentUiBlockSubmission) => void;
}) {
  const t = useDirectorStudioT();
  const languageLabel = (code: string) =>
    t.has(`languages.${code}` as never)
      ? t(`languages.${code}` as never)
      : code;
  const [aspect, setAspect] = useState(
    block.defaultAspectRatio ?? block.aspectRatios[0]
  );
  const [language, setLanguage] = useState(
    block.defaultLanguage ?? block.languages[0]
  );
  const [sent, setSent] = useState(false);
  const locked = answered || busy === true || sent;
  const inline = block.languages.slice(0, 3);
  const more = block.languages.slice(3);

  const submit = () => {
    if (locked) return;
    setSent(true);
    onAnswer(
      createUiBlockSubmission(
        `Action: ${FILM_SETTINGS_ACTION}\naspect_ratio: ${aspect}\ndialogue_language: ${language}`,
        { displayText: t('filmSettings.confirmed') }
      )
    );
  };

  return (
    <div className="w-full max-w-[560px]">
      <p className="m-0 text-[15px] font-semibold text-[#edeef0]">
        {t('filmSettings.ratio')}
      </p>
      <div
        className="mt-3 grid gap-2.5"
        style={{
          gridTemplateColumns: `repeat(${block.aspectRatios.length}, minmax(0, 1fr))`,
        }}
      >
        {block.aspectRatios.map((ratio) => (
          <button
            key={ratio}
            type="button"
            disabled={locked}
            aria-pressed={aspect === ratio}
            onClick={() => setAspect(ratio)}
            className={`${tileClass(aspect === ratio)} h-[86px]`}
          >
            <AspectGlyph ratio={ratio} />
            {ratio}
          </button>
        ))}
      </div>
      <p className="m-0 mt-4 text-[15px] font-semibold text-[#edeef0]">
        {t('filmSettings.language')}
      </p>
      <div className="mt-3 flex gap-2.5">
        {inline.map((lang) => (
          <button
            key={lang}
            type="button"
            disabled={locked}
            aria-pressed={language === lang}
            onClick={() => setLanguage(lang)}
            className={`${tileClass(language === lang)} h-10 flex-1`}
          >
            {languageLabel(lang)}
          </button>
        ))}
        {more.length > 0 ? (
          <label
            className={`${tileClass(more.includes(language))} relative h-10 w-12 shrink-0`}
          >
            {more.includes(language) ? (
              <span className="text-[12px]">{language}</span>
            ) : (
              <ChevronDown size={16} />
            )}
            <select
              aria-label={t('filmSettings.moreLanguages')}
              disabled={locked}
              value={more.includes(language) ? language : ''}
              onChange={(event) => setLanguage(event.target.value)}
              className="absolute inset-0 cursor-pointer opacity-0"
            >
              <option value="" disabled>
                更多
              </option>
              {more.map((lang) => (
                <option key={lang} value={lang}>
                  {languageLabel(lang)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {answered ? null : (
        <button
          type="button"
          disabled={locked}
          onClick={submit}
          className={CONFIRM_BUTTON_CLASS}
        >
          {t('filmSettings.confirm')}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 分镜方案卡:模型 + 分辨率 + 多图参考/宫格图                           */
/* ------------------------------------------------------------------ */

export function DirectorStoryboardPlanCard({
  block,
  answered,
  busy,
  onAnswer,
}: {
  block: AgentStoryboardPlanBlock;
  answered: boolean;
  busy?: boolean;
  onAnswer: (submission: AgentUiBlockSubmission) => void;
}) {
  /*
   * 多图参考只列能按参考图直接出段视频的模型(LQW-326);没有这样的模型时默认
   * 落到宫格图,多图参考那一项不可选。宫格图每镜从分镜图(首帧)出视频,只列
   * 图生视频模型 —— 只能文生的模型画完分镜图也出不了片;没有这样的模型时宫格
   * 图不可选。整卡都不带 imageResolutions 的是旧卡,宫格图照旧列全部。
   */
  const multiRefModels = block.models.filter(
    (entry) => (entry.referenceResolutions?.length ?? 0) > 0
  );
  const multiRefAvailable = multiRefModels.length > 0;
  const gridModels = block.models.some(
    (entry) => entry.imageResolutions !== undefined
  )
    ? block.models.filter((entry) => (entry.imageResolutions?.length ?? 0) > 0)
    : block.models;
  const gridAvailable = gridModels.length > 0;
  type PlanModel = AgentStoryboardPlanBlock['models'][number];
  const modelsFor = (planMode: string) =>
    planMode === 'multi_ref' ? multiRefModels : gridModels;
  const resolutionsFor = (entry: PlanModel, planMode: string) =>
    planMode === 'multi_ref'
      ? (entry.referenceResolutions ?? entry.resolutions)
      : entry.imageResolutions?.length
        ? entry.imageResolutions
        : entry.resolutions;
  const pickDefault = (planMode: string) => {
    const list = modelsFor(planMode);
    return (
      list.find((entry) => entry.slug === block.defaultModelSlug) ?? list[0]
    );
  };
  const snapResolution = (
    entry: PlanModel,
    planMode: string,
    wanted: string | undefined
  ) => {
    const options = resolutionsFor(entry, planMode);
    return wanted && options.includes(wanted) ? wanted : options[0];
  };
  const initialMode: string = multiRefAvailable
    ? STORYBOARD_PLAN_MODES[0]
    : STORYBOARD_PLAN_MODES[1];
  const initialModel = pickDefault(initialMode);
  const [mode, setMode] = useState<string>(initialMode);
  const [modelSlug, setModelSlug] = useState(initialModel.slug);
  const visibleModels = modelsFor(mode);
  const model =
    visibleModels.find((entry) => entry.slug === modelSlug) ?? initialModel;
  const [resolution, setResolution] = useState(
    snapResolution(initialModel, initialMode, block.defaultResolution)
  );
  const t = useDirectorStudioT();
  const [sent, setSent] = useState(false);
  const locked = answered || busy === true || sent;

  const pickModel = (slug: string) => {
    const next = visibleModels.find((entry) => entry.slug === slug);
    if (!next) return;
    setModelSlug(slug);
    /* 分辨率随模型联动:新模型没有当前档就落到它的第一档。 */
    setResolution(snapResolution(next, mode, resolution));
  };

  const pickMode = (next: string) => {
    if (next === 'multi_ref' && !multiRefAvailable) return;
    if (next === 'grid' && !gridAvailable) return;
    setMode(next);
    /* 换方案时模型不在新列表里就回到默认模型,清晰度随之联动。 */
    const list = modelsFor(next);
    const nextModel =
      list.find((entry) => entry.slug === model.slug) ?? pickDefault(next);
    setModelSlug(nextModel.slug);
    setResolution(snapResolution(nextModel, next, resolution));
  };

  const submit = () => {
    if (locked) return;
    setSent(true);
    onAnswer(
      createUiBlockSubmission(
        `Action: ${STORYBOARD_PLAN_ACTION}\nmodel: ${model.slug}\nresolution: ${resolution}\nmode: ${mode}`,
        { displayText: t('filmSettings.confirmed') }
      )
    );
  };

  return (
    <div className="w-full max-w-[560px] rounded-[16px] border border-[#2D2D2D] bg-[#0f1011] p-4">
      <label className="relative flex h-11 items-center rounded-[12px] bg-white/[0.06] px-3 text-[14px] text-[#edeef0]">
        <span className="min-w-0 flex-1 truncate">{model.name}</span>
        <ChevronDown size={16} className="shrink-0 text-[#8a9095]" />
        <select
          aria-label={t('storyboardPlan.model')}
          disabled={locked}
          value={model.slug}
          onChange={(event) => pickModel(event.target.value)}
          className="absolute inset-0 cursor-pointer opacity-0"
        >
          {visibleModels.map((entry) => (
            <option key={entry.slug} value={entry.slug}>
              {entry.name}
            </option>
          ))}
        </select>
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        {resolutionsFor(model, mode).map((value) => (
          <button
            key={value}
            type="button"
            disabled={locked}
            aria-pressed={resolution === value}
            onClick={() => setResolution(value)}
            className={`${tileClass(resolution === value)} h-9 min-w-[64px] px-3`}
          >
            {value}
          </button>
        ))}
      </div>
      <p className="m-0 mt-4 text-[14px] font-semibold text-[#edeef0]">
        {t('storyboardPlan.plan')}
      </p>
      <div className="mt-2 flex flex-col gap-2.5">
        {STORYBOARD_PLAN_MODES.map((id) => (
          <button
            key={id}
            type="button"
            disabled={
              locked ||
              (id === 'multi_ref' && !multiRefAvailable) ||
              (id === 'grid' && !gridAvailable)
            }
            aria-pressed={mode === id}
            onClick={() => pickMode(id)}
            className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-[12px] border px-4 py-3 text-left transition-colors disabled:cursor-default ${
              mode === id
                ? 'border-[#edeef0] bg-white/[0.06]'
                : 'border-transparent bg-white/[0.04]'
            }`}
          >
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold text-[#edeef0]">
                {t(`storyboardPlan.${MODE_COPY[id]}Title`)}
              </span>
              <span className="block text-[12px] text-[#8a9095]">
                {t(`storyboardPlan.${MODE_COPY[id]}Description`)}
              </span>
            </span>
            {mode === id ? (
              <Check size={16} className="shrink-0 text-[#edeef0]" />
            ) : null}
          </button>
        ))}
      </div>
      {answered ? null : (
        <button
          type="button"
          disabled={locked}
          onClick={submit}
          className={CONFIRM_BUTTON_CLASS}
        >
          {t('filmSettings.confirm')}
        </button>
      )}
    </div>
  );
}

/**
 * 已答的阶段卡下,点开先确认 —— 之后的对话会被收起,积分与素材不回滚。
 */
export function DirectorRewindButton({
  disabled,
  onRewind,
}: {
  disabled?: boolean;
  onRewind: () => Promise<boolean>;
}) {
  const t = useDirectorStudioT();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!confirming) {
    return (
      <button
        type="button"
        disabled={disabled}
        title={t('rewind.hint')}
        onClick={() => {
          setFailed(false);
          setConfirming(true);
        }}
        className="mt-2 inline-flex cursor-pointer items-center gap-1 text-[12px] text-white/45 transition-colors hover:text-white/80 disabled:cursor-default disabled:opacity-40"
      >
        <Undo2 className="size-3.5" />
        {t('rewind.button')}
      </button>
    );
  }
  return (
    <div className="mt-2 rounded-[12px] border border-white/10 bg-white/[0.04] p-3 text-[13px] text-white/80">
      <p>{t('rewind.confirm')}</p>
      {failed ? (
        <p className="mt-1 text-[12px] text-[#ff8a8a]">{t('rewind.failed')}</p>
      ) : null}
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="h-8 cursor-pointer rounded-full px-3 text-white/60 hover:text-white"
        >
          {t('rewind.cancel')}
        </button>
        <button
          type="button"
          disabled={pending || disabled}
          onClick={async () => {
            setPending(true);
            const ok = await onRewind();
            setPending(false);
            if (ok) setConfirming(false);
            else setFailed(true);
          }}
          className="h-8 cursor-pointer rounded-full bg-[#fb23c2] px-3 font-semibold text-white disabled:cursor-default disabled:opacity-40"
        >
          {t('rewind.ok')}
        </button>
      </div>
    </div>
  );
}
