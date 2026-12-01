'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Lightbulb,
  Palette,
  Pencil,
  Plus,
  Search,
  Smile,
  X,
  Zap,
} from 'lucide-react';
import { useLocale } from 'next-intl';

import type { AgentComposerToolbarApi } from '@/shared/blocks/agent-chat/composer';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  DIRECTOR_PROMPT_TEMPLATES,
  DIRECTOR_SKILLS,
  DIRECTOR_TEMPLATE_CATEGORIES,
  directorTemplateStyleImage,
  type DirectorPromptTemplate,
  type DirectorSkillId,
  type DirectorTemplateCategory,
} from '@/shared/contracts/director-composer-presets';
import type { DirectorPersonalPreset } from '@/shared/contracts/director-personal-presets';
import {
  DIRECTOR_STYLES,
  directorStyleById,
} from '@/shared/contracts/director-styles';
import { cn } from '@/shared/lib/utils';

import { DirectorAssetLibrary } from './director-asset-library';
import { DirectorModelPicker } from './director-model-picker';
import {
  DirectorPersonalPresetEditor,
  useDirectorPersonalPresets,
} from './director-personal-presets';
import { useDirectorStudioT } from './director-studio-i18n';
import { DirectorStylePicker } from './director-style-picker';

const CHIP =
  'flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-1.5 text-[12px] leading-4 font-medium text-[#b0b4ba] transition-colors hover:bg-white/[0.06] hover:text-white disabled:cursor-default disabled:opacity-50';
const CHIP_ACTIVE = 'bg-white/[0.08] text-white';
const SKILL_GREEN = 'text-[#b5f84a]';

const RECENT_TEMPLATES_KEY = 'lqwart:director:recent-templates';

function readRecentTemplates(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_TEMPLATES_KEY);
    const ids = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function rememberTemplate(id: string) {
  try {
    const next = [id, ...readRecentTemplates().filter((x) => x !== id)].slice(
      0,
      24
    );
    window.localStorage.setItem(RECENT_TEMPLATES_KEY, JSON.stringify(next));
  } catch {
    /* 浏览器存储不可用时只是没有「最近使用」。 */
  }
}

export function DirectorComposerToolbar({
  api,
  skillId,
  onSkillChange,
  styleId,
  onStyleChange,
  storyId,
}: {
  api: AgentComposerToolbarApi;
  storyId: string;
  skillId: DirectorSkillId | null;
  onSkillChange: (id: DirectorSkillId | null) => void;
  styleId: string | null;
  onStyleChange: (id: string | null) => void;
}) {
  const t = useDirectorStudioT();
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const skillRootRef = useRef<HTMLDivElement>(null);
  const assetsRef = useRef<HTMLButtonElement>(null);
  const personal = useDirectorPersonalPresets(skillsOpen);
  const [editingSkill, setEditingSkill] = useState<
    DirectorPersonalPreset | 'new' | null
  >(null);
  const [customSkillName, setCustomSkillName] = useState('');

  useEffect(() => {
    if (!skillsOpen) return;
    const onDown = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        skillRootRef.current?.contains(event.target)
      ) {
        return;
      }
      setSkillsOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSkillsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [skillsOpen]);

  const style = directorStyleById(styleId);

  return (
    <div className="flex min-w-0 items-center gap-1">
      <div ref={skillRootRef} className="relative shrink-0">
        <button
          type="button"
          aria-expanded={skillsOpen}
          disabled={api.disabled}
          onClick={() => setSkillsOpen((v) => !v)}
          className={cn(
            CHIP,
            skillsOpen && CHIP_ACTIVE,
            skillId && SKILL_GREEN
          )}
        >
          <Zap size={14} className="shrink-0" />
          <span className="max-w-[58px] truncate">
            {skillId
              ? skillId.startsWith('dps_')
                ? customSkillName || t('composer.personal.skill')
                : t(`composer.skills.${skillId}.name`)
              : t('composer.skill')}
          </span>
          <ChevronDown size={14} className="shrink-0 opacity-70" />
        </button>
        {skillsOpen ? (
          <div
            role="listbox"
            aria-label={t('composer.skillAll')}
            className="absolute bottom-10 left-0 z-[60] w-[320px] max-w-[calc(100vw-32px)] rounded-2xl border border-[rgba(214,225,255,0.12)] bg-[#1B1D1F] p-2 shadow-[0_8px_64px_rgba(0,0,0,0.85)]"
          >
            <p className="m-0 px-2 pt-1 pb-2 text-[13px] font-semibold text-white">
              {t('composer.skillAll')}
            </p>
            <div className="flex max-h-[360px] flex-col gap-0.5 overflow-y-auto">
              <button
                type="button"
                onClick={() => setEditingSkill('new')}
                className="flex items-center gap-2 rounded-xl px-2 py-2 text-left text-sm text-[#b5f84a] hover:bg-white/5"
              >
                <Plus size={14} />
                {t('composer.personal.createSkill')}
              </button>
              {personal.loading ? (
                <p className="px-2 text-xs text-white/40">
                  {t('composer.personal.loading')}
                </p>
              ) : null}
              {personal.failed ? (
                <button
                  type="button"
                  onClick={personal.reload}
                  className="px-2 text-left text-xs text-rose-300"
                >
                  {t('composer.personal.failed')}
                </button>
              ) : null}
              {personal.items
                .filter((item) => item.kind === 'skill')
                .map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center rounded-xl hover:bg-white/5"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={skillId === item.id}
                      onClick={() => {
                        onSkillChange(item.id);
                        setCustomSkillName(item.title);
                        setSkillsOpen(false);
                      }}
                      className="flex-1 px-2 py-2 text-left"
                    >
                      <span className="block text-sm text-white">
                        {item.title}
                      </span>
                      <span className="line-clamp-2 text-xs text-white/40">
                        {item.description}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`${t('composer.personal.edit')} ${item.title}`}
                      onClick={() => setEditingSkill(item)}
                      className="p-2 text-white/50"
                    >
                      <Pencil size={14} />
                    </button>
                  </div>
                ))}
              {DIRECTOR_SKILLS.map((skill) => {
                const selected = skill.id === skillId;
                return (
                  <button
                    key={skill.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onSkillChange(selected ? null : skill.id);
                      setSkillsOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-start gap-2 rounded-xl px-2 py-2 text-left transition-colors hover:bg-white/[0.06]',
                      selected && 'bg-white/[0.06]'
                    )}
                  >
                    <Zap
                      size={14}
                      className={cn(
                        'mt-0.5 shrink-0',
                        selected ? SKILL_GREEN : 'text-white/50'
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] leading-5 text-[#edeef0]">
                        {t(`composer.skills.${skill.id}.name`)}
                      </span>
                      <span className="line-clamp-2 block text-[11px] leading-4 text-[#8a9095]">
                        {t(`composer.skills.${skill.id}.desc`)}
                      </span>
                    </span>
                    {selected ? (
                      <Check size={14} className={cn('mt-0.5', SKILL_GREEN)} />
                    ) : null}
                  </button>
                );
              })}
              {skillId ? (
                <button
                  type="button"
                  onClick={() => {
                    onSkillChange(null);
                    setSkillsOpen(false);
                  }}
                  className="mt-1 rounded-xl px-2 py-2 text-left text-[12px] text-[#8a9095] hover:bg-white/[0.06] hover:text-white"
                >
                  {t('composer.skillNone')}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {editingSkill ? (
        <DirectorPersonalPresetEditor
          kind="skill"
          initial={editingSkill === 'new' ? undefined : editingSkill}
          onClose={() => setEditingSkill(null)}
          onSaved={(item) => {
            personal.reload();
            onSkillChange(item.id);
            setCustomSkillName(item.title);
          }}
        />
      ) : null}

      <DirectorModelPicker storyId={storyId} api={api} />
      <button
        type="button"
        title={style ? style.name : t('composer.style')}
        aria-label={t('composer.style')}
        disabled={api.disabled}
        onClick={() => setStyleOpen(true)}
        className={cn(CHIP, style && 'text-white')}
      >
        <Palette size={14} className="shrink-0" />
      </button>

      <button
        ref={assetsRef}
        title={t('composer.assets')}
        aria-label={t('composer.assets')}
        type="button"
        disabled={api.disabled}
        onMouseDown={(event) => {
          event.preventDefault();
          setAssetsOpen((v) => !v);
        }}
        className={CHIP}
      >
        <Smile size={14} className="shrink-0" />
      </button>

      <button
        type="button"
        disabled={api.disabled}
        title={t('composer.template')}
        aria-label={t('composer.template')}
        onClick={() => setTemplatesOpen(true)}
        className={CHIP}
      >
        <Lightbulb size={14} className="shrink-0" />
      </button>

      {assetsOpen ? (
        <DirectorAssetLibrary
          storyId={storyId}
          api={api}
          anchor={assetsRef.current}
          onClose={() => setAssetsOpen(false)}
        />
      ) : null}
      <DirectorStylePicker
        open={styleOpen}
        value={styleId}
        onOpenChange={setStyleOpen}
        onChange={onStyleChange}
      />
      <DirectorTemplateDialog
        open={templatesOpen}
        onOpenChange={setTemplatesOpen}
        onPick={(prompt) => api.fillText(prompt)}
      />
    </div>
  );
}

export function DirectorTemplateDialog({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (prompt: string) => void;
}) {
  const t = useDirectorStudioT();
  const locale = useLocale();
  const lang = locale.startsWith('zh') ? 'zh' : 'en';
  const [tab, setTab] = useState<'all' | 'mine' | 'recent'>('all');
  const personal = useDirectorPersonalPresets(open);
  const [editingTemplate, setEditingTemplate] = useState<
    DirectorPersonalPreset | 'new' | null
  >(null);
  const [slotPrompt, setSlotPrompt] = useState<string | null>(null);
  const [slotValues, setSlotValues] = useState<Record<string, string>>({});
  const slots = [
    ...new Set(
      Array.from(
        (slotPrompt ?? '').matchAll(/\{\{([^{}]+)\}\}/g),
        (match) => match[1]
      )
    ),
  ];
  const personalTemplates = useMemo(
    () =>
      personal.items
        .filter((item) => item.kind === 'template')
        .map(
          (item): DirectorPromptTemplate => ({
            id: item.id,
            category: 'performance',
            styleId: '',
            title: { zh: item.title, en: item.title },
            prompt: { zh: item.content, en: item.content },
          })
        ),
    [personal.items]
  );
  const [category, setCategory] = useState<DirectorTemplateCategory | null>(
    null
  );
  const [query, setQuery] = useState('');

  const templates = useMemo(() => {
    const all = [...personalTemplates, ...DIRECTOR_PROMPT_TEMPLATES];
    const base =
      tab === 'recent'
        ? readRecentTemplates()
            .map((id) => all.find((tpl) => tpl.id === id))
            .filter((tpl): tpl is DirectorPromptTemplate => Boolean(tpl))
        : tab === 'mine'
          ? personalTemplates
          : all;
    const q = query.trim().toLowerCase();
    return base.filter(
      (tpl) =>
        (!category || tpl.id.startsWith('dps_') || tpl.category === category) &&
        (!q ||
          tpl.title.zh.toLowerCase().includes(q) ||
          tpl.title.en.toLowerCase().includes(q) ||
          tpl.prompt[lang].toLowerCase().includes(q))
    );
    // readRecentTemplates 每次打开重读
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, category, query, open, lang, personalTemplates]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(620px,calc(100vh-48px))] w-[calc(100vw-32px)] max-w-[866px] flex-col gap-0 rounded-[20px] border-white/10 bg-[#161616] p-0 text-white sm:max-w-[866px]"
      >
        <div className="flex flex-wrap items-center gap-5 border-b border-white/[0.06] px-6 py-4">
          <DialogTitle className="sr-only">
            {t('composer.templates.title')}
          </DialogTitle>
          {(['all', 'mine', 'recent'] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
              className={`text-[15px] ${tab === key ? 'font-bold text-white' : 'text-white/45 hover:text-white'}`}
            >
              {t(`composer.templates.${key}`)}
            </button>
          ))}
          <span className="flex-1" />
          <label className="flex h-9 w-[220px] items-center gap-2 rounded-full bg-white/[0.06] px-3">
            <input
              aria-label={t('composer.templates.search')}
              placeholder={t('composer.templates.search')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-white/35"
            />
            <Search size={14} className="text-white/40" />
          </label>
          <button
            type="button"
            aria-label={t('composer.templates.close')}
            onClick={() => onOpenChange(false)}
            className="flex size-7 items-center justify-center rounded-full bg-white/10 hover:bg-white/15"
          >
            <X size={14} />
          </button>
        </div>
        <div className="flex flex-wrap gap-2 px-6 pt-4">
          <button
            type="button"
            onClick={() => setEditingTemplate('new')}
            className="flex h-8 items-center gap-1 rounded-lg bg-white/10 px-3 text-xs"
          >
            <Plus size={14} />
            {t('composer.personal.createTemplate')}
          </button>
          <button
            type="button"
            aria-pressed={category === null}
            onClick={() => setCategory(null)}
            className={`h-8 rounded-[8px] border px-3 text-[12px] ${category === null ? 'border-white/60 bg-white/10 text-white' : 'border-white/15 text-white/60 hover:text-white'}`}
          >
            {t('composer.templates.categories.all')}
          </button>
          {DIRECTOR_TEMPLATE_CATEGORIES.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={category === key}
              onClick={() => setCategory(category === key ? null : key)}
              className={`h-8 rounded-[8px] border px-3 text-[12px] ${category === key ? 'border-white/60 bg-white/10 text-white' : 'border-white/15 text-white/60 hover:text-white'}`}
            >
              {t(`composer.templates.categories.${key}`)}
            </button>
          ))}
        </div>
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          {personal.loading ? (
            <p className="text-xs text-white/40">
              {t('composer.personal.loading')}
            </p>
          ) : null}
          {personal.failed ? (
            <button
              type="button"
              onClick={personal.reload}
              className="text-xs text-rose-300"
            >
              {t('composer.personal.failed')}
            </button>
          ) : null}
          {templates.length === 0 ? (
            <p className="m-0 py-16 text-center text-[13px] text-white/45">
              {t('composer.templates.empty')}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {templates.map((tpl) => {
                const image = directorTemplateStyleImage(tpl, DIRECTOR_STYLES);
                return (
                  <div key={tpl.id} className="relative">
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        rememberTemplate(tpl.id);
                        if (/\{\{[^{}]+\}\}/.test(tpl.prompt[lang])) {
                          setSlotPrompt(tpl.prompt[lang]);
                          setSlotValues({});
                        } else {
                          onPick(tpl.prompt[lang]);
                          onOpenChange(false);
                        }
                      }}
                      className="group relative block aspect-[4/5] w-full overflow-hidden rounded-[12px] bg-white/[0.04] text-left"
                    >
                      {image ? (
                        <img
                          src={assetUrl(image) ?? undefined}
                          alt=""
                          loading="lazy"
                          draggable={false}
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      ) : null}
                      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 pt-10 pb-2.5">
                        <span className="block text-[13px] leading-5 font-semibold text-white">
                          {tpl.title[lang]}
                        </span>
                        <span className="line-clamp-2 block text-[11px] leading-4 text-white/60">
                          {tpl.prompt[lang]}
                        </span>
                      </span>
                    </button>
                    {tpl.id.startsWith('dps_') ? (
                      <button
                        type="button"
                        aria-label={`${t('composer.personal.edit')} ${tpl.title[lang]}`}
                        onClick={() =>
                          setEditingTemplate(
                            personal.items.find((item) => item.id === tpl.id) ??
                              null
                          )
                        }
                        className="absolute top-2 right-2 rounded-full bg-black/60 p-2 text-white/70"
                      >
                        <Pencil size={14} />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {editingTemplate ? (
          <DirectorPersonalPresetEditor
            kind="template"
            initial={editingTemplate === 'new' ? undefined : editingTemplate}
            onClose={() => setEditingTemplate(null)}
            onSaved={() => {
              personal.reload();
              setTab('mine');
              setCategory(null);
            }}
          />
        ) : null}
        <Dialog
          open={slotPrompt !== null}
          onOpenChange={(value) => {
            if (!value) setSlotPrompt(null);
          }}
        >
          <DialogContent className="border-white/10 bg-[#171717] text-white">
            <DialogTitle>{t('composer.personal.slots')}</DialogTitle>
            <DialogDescription className="text-sm text-white/50">
              {t('composer.personal.slotHint')}
            </DialogDescription>
            <div className="rounded-xl bg-white/5 p-4 text-sm leading-9 whitespace-pre-wrap">
              {(slotPrompt ?? '')
                .split(/(\{\{[^{}]+\}\})/g)
                .map((part, index) => {
                  const slot = /^\{\{([^{}]+)\}\}$/.exec(part)?.[1];
                  return slot ? (
                    <input
                      key={index}
                      aria-label={slot}
                      placeholder={slot}
                      value={slotValues[slot] ?? ''}
                      onChange={(event) =>
                        setSlotValues((values) => ({
                          ...values,
                          [slot]: event.target.value,
                        }))
                      }
                      style={{
                        width: `${Math.max(7, Math.min(30, (slotValues[slot] || slot).length + 2))}ch`,
                      }}
                      className="mx-1 inline-block rounded-md border border-[#b5f84a]/25 bg-[#b5f84a]/10 px-2 text-[#e2efbf] outline-none focus:border-[#b5f84a]"
                    />
                  ) : (
                    <span key={index}>{part}</span>
                  );
                })}
            </div>
            <button
              type="button"
              disabled={slots.some((slot) => !slotValues[slot]?.trim())}
              onClick={() => {
                if (slotPrompt)
                  onPick(
                    slotPrompt.replace(
                      /\{\{([^{}]+)\}\}/g,
                      (_match, slot) => slotValues[slot]
                    )
                  );
                setSlotPrompt(null);
                onOpenChange(false);
              }}
              className="rounded-full bg-[#fb23c2] px-4 py-2 text-sm disabled:opacity-40"
            >
              {t('composer.personal.use')}
            </button>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
