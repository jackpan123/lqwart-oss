'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Brush,
  Film,
  FolderOpen,
  Hand,
  ImageIcon,
  MousePointer2,
  Music2,
  Plus,
  Settings2,
  Type,
  Upload,
} from 'lucide-react';

import { useDirectorStudioT } from '@/shared/blocks/director/director-studio-i18n';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';

import {
  DEFAULT_SHORTCUTS,
  parseShortcuts,
  SHORTCUT_GROUPS,
  shortcutChord,
  shortcutLabel,
  type CanvasShortcuts,
  type ShortcutAction,
} from './studio-shortcuts';

export type PipelinePreferences = {
  focusSelection: boolean;
  focusNew: boolean;
  grid: boolean;
  connections: boolean;
  snap: boolean;
  wheel: 'pan' | 'zoom';
  inputFontSize: 'small' | 'medium' | 'large';
  shortcuts: CanvasShortcuts;
};
export const DEFAULT_PIPELINE_PREFERENCES: PipelinePreferences = {
  focusSelection: false,
  focusNew: false,
  grid: false,
  connections: true,
  snap: false,
  wheel: 'pan',
  inputFontSize: 'medium',
  shortcuts: DEFAULT_SHORTCUTS,
};
export function usePipelinePreferences() {
  const [preferences, setPreferences] = useState(DEFAULT_PIPELINE_PREFERENCES);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem('lqwart:director:canvas-preferences') || '{}'
      );
      setPreferences(
        Object.fromEntries(
          Object.entries(DEFAULT_PIPELINE_PREFERENCES).map(([key, value]) => [
            key,
            key === 'shortcuts'
              ? parseShortcuts(saved[key])
              : typeof saved[key] === typeof value &&
                  (key !== 'wheel' || ['pan', 'zoom'].includes(saved[key]))
                ? saved[key]
                : value,
          ])
        ) as PipelinePreferences
      );
    } catch {
      /* defaults */
    }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded)
      try {
        localStorage.setItem(
          'lqwart:director:canvas-preferences',
          JSON.stringify(preferences)
        );
        window.dispatchEvent(new Event('director:canvas-preferences'));
      } catch {
        /* optional preference */
      }
  }, [loaded, preferences]);
  return [preferences, setPreferences] as const;
}
const round =
  'flex size-9 items-center justify-center rounded-full border border-white/10 bg-[#202020] text-white/75 hover:bg-white/15 disabled:opacity-40';
export function PipelineFreeTools({
  mode,
  onMode,
  onAdd,
  onUpload,
  libraryOpen,
  onLibrary,
  onEditor,
  on3D,
  onDraw,
  preferences,
  onPreferences,
  disabled,
}: {
  mode: 'select' | 'hand';
  onMode: (mode: 'select' | 'hand') => void;
  onAdd: (kind: 'image' | 'video' | 'audio' | 'text') => void;
  onUpload: () => void;
  libraryOpen: boolean;
  onLibrary: () => void;
  onEditor: () => void;
  on3D: () => void;
  onDraw: () => void;
  preferences: PipelinePreferences;
  onPreferences: (value: PipelinePreferences) => void;
  disabled: boolean;
}) {
  const t = useDirectorStudioT();
  return (
    <div className="absolute top-1/2 right-5 z-20 flex -translate-y-1/2 flex-col gap-2 rounded-full border border-white/10 bg-[#171717] p-1">
      <DropdownMenu>
        <DropdownMenuTrigger
          className={`${round} bg-[#ed28b8] text-white`}
          aria-label={t('freeCanvas.add')}
          disabled={disabled}
        >
          <Plus size={20} />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="left"
          align="start"
          className="w-48 rounded-2xl border-white/15 bg-[#232323] p-2 text-white"
        >
          <p className="px-2 py-2 text-xs text-white/50">
            {t('freeCanvas.addHeading')}
          </p>
          {(
            [
              ['image', ImageIcon],
              ['video', Film],
              ['audio', Music2],
              ['text', Type],
            ] as const
          ).map(([kind, Icon]) => (
            <DropdownMenuItem key={kind} onSelect={() => onAdd(kind)}>
              <Icon size={16} />
              {t(`freeCanvas.${kind}`)}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={on3D}>
            <Box size={16} />
            3D 导演台
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onEditor}>
            <Film size={16} />
            {t('freeCanvas.editor')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onUpload}>
            <Upload size={16} />
            {t('freeCanvas.upload')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        className={round}
        aria-label={t('freeCanvas.library')}
        aria-pressed={libraryOpen}
        onClick={onLibrary}
      >
        <FolderOpen size={17} />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={round}
          aria-label={t(
            mode === 'select' ? 'freeCanvas.select' : 'freeCanvas.hand'
          )}
        >
          {mode === 'select' ? <MousePointer2 size={18} /> : <Hand size={18} />}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="left"
          className="rounded-xl border-white/15 bg-[#232323] text-white"
        >
          <DropdownMenuItem onSelect={() => onMode('select')}>
            <MousePointer2 size={16} />
            {t('freeCanvas.select')}
            <kbd className="ml-auto pl-6 text-white/40">
              {shortcutLabel(preferences.shortcuts.select)}
            </kbd>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onMode('hand')}>
            <Hand size={16} />
            {t('freeCanvas.hand')}
            <kbd className="ml-auto pl-6 text-white/40">
              {shortcutLabel(preferences.shortcuts.hand)}
            </kbd>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
export function PipelineSettings({
  preferences,
  onPreferences,
  onDraw,
  disabled,
}: {
  preferences: PipelinePreferences;
  onPreferences: (value: PipelinePreferences) => void;
  onDraw: () => void;
  disabled: boolean;
}) {
  const t = useDirectorStudioT();
  const [open, setOpen] = useState(false);
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [shortcutError, setShortcutError] = useState('');
  const [draft, setDraft] = useState(preferences);
  const [active, setActive] = useState('preferences');
  const sections = useRef<Record<string, HTMLElement | null>>({});
  const labels: Record<string, string> = {
    preferences: t('freeCanvas.preferences'),
    editing: '编辑操作',
    tools: '工具',
    navigation: '视图与导航',
    mouse: t('freeCanvas.mouse'),
    input: '输入框',
    grouping: '分组',
    video: '视频',
  };
  return (
    <>
      <button
        className={round}
        aria-label={t('freeCanvas.settings')}
        onClick={() => {
          setDraft(preferences);
          setRecording(null);
          setShortcutError('');
          setOpen(true);
        }}
      >
        <Settings2 size={16} />
      </button>
      <button
        className={round}
        aria-label={t('freeCanvas.draw')}
        onClick={onDraw}
        disabled={disabled}
      >
        <Brush size={16} />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          onEscapeKeyDown={(event) => {
            if (recording) {
              event.preventDefault();
              setRecording(null);
              setShortcutError('');
            }
          }}
          className="flex h-[min(724px,90dvh)] max-w-[800px] flex-col gap-0 overflow-hidden rounded-[28px] border-white/10 bg-[#191919] p-0 text-white sm:max-w-[800px]"
        >
          <DialogTitle className="border-b border-white/10 px-6 py-6 text-base">
            {t('freeCanvas.settings')}
          </DialogTitle>
          <div className="flex min-h-0 flex-1">
            <nav className="w-[140px] shrink-0 space-y-1 border-r border-white/10 px-5 py-3">
              {Object.entries(labels).map(([key, label]) => (
                <button
                  key={key}
                  className={`block w-full rounded-xl px-3 py-2.5 text-left text-[13px] whitespace-nowrap ${active === key ? 'bg-white/10 text-white' : 'text-white/50'}`}
                  onClick={() => {
                    setActive(key);
                    sections.current[key]?.scrollIntoView?.({
                      block: 'start',
                      behavior: 'smooth',
                    });
                  }}
                >
                  {label}
                </button>
              ))}
            </nav>
            <div className="min-w-0 flex-1 overflow-y-auto px-5">
              {Object.entries(labels).map(([section, title]) => (
                <section
                  key={section}
                  ref={(node) => {
                    sections.current[section] = node;
                  }}
                  className="scroll-mt-4 space-y-5 border-b border-white/10 py-5"
                >
                  <h3 className="text-sm">{title}</h3>
                  {section === 'preferences' &&
                    (
                      [
                        'focusSelection',
                        'focusNew',
                        'grid',
                        'connections',
                        'snap',
                      ] as const
                    ).map((key) => (
                      <label
                        key={key}
                        className="flex items-center justify-between gap-4 text-[13px] text-white/65"
                      >
                        {t(`freeCanvas.${key}`)}
                        <input
                          className="h-5 w-9 accent-[#ed28b8]"
                          type="checkbox"
                          role="switch"
                          checked={draft[key]}
                          onChange={(e) =>
                            setDraft({ ...draft, [key]: e.target.checked })
                          }
                        />
                      </label>
                    ))}
                  {section === 'editing' && (
                    <p className="text-xs text-white/40">
                      ⌘ / Ctrl + 单击多选；拖动画布可框选。点击组合键可修改，Esc
                      取消录入。
                    </p>
                  )}
                  {section === 'tools' && (
                    <p className="text-xs text-white/40">
                      Space 短按切换手型，长按临时平移，松开恢复。
                    </p>
                  )}
                  {section === 'video' && (
                    <p className="text-xs text-white/40">
                      选中视频分镜后打开对应工具；执行操作仍需在工具内确认。
                    </p>
                  )}
                  {Object.entries(
                    SHORTCUT_GROUPS[section as keyof typeof SHORTCUT_GROUPS] ??
                      {}
                  ).map(([action, label]) => {
                    const key = action as ShortcutAction;
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-2 text-[13px] text-white/65"
                      >
                        <span>{label}</span>
                        <div className="flex items-center gap-1">
                          <button
                            className={`min-w-36 rounded-xl border px-3 py-2 text-xs ${recording === key ? 'border-pink-400 bg-pink-400/10' : 'border-white/10 bg-white/5'}`}
                            aria-label={`${label} 快捷键`}
                            onClick={() => {
                              setRecording(key);
                              setShortcutError('');
                            }}
                            onKeyDown={(event) => {
                              if (recording !== key) return;
                              event.preventDefault();
                              event.stopPropagation();
                              if (event.key === 'Escape') {
                                setRecording(null);
                                return;
                              }
                              const chord =
                                event.key === '@'
                                  ? '@'
                                  : shortcutChord(event.nativeEvent);
                              if (!chord) return;
                              if (
                                event.key === 'Tab' ||
                                (event.key === 'Enter' && section !== 'input')
                              ) {
                                setShortcutError(
                                  '请使用字母、数字、方向键或功能键。'
                                );
                                return;
                              }
                              const conflict = Object.entries(
                                draft.shortcuts
                              ).find(
                                ([other, value]) =>
                                  other !== key &&
                                  value === chord &&
                                  !(
                                    ['hand', 'temporaryHand'].includes(key) &&
                                    ['hand', 'temporaryHand'].includes(other)
                                  )
                              );
                              if (conflict) {
                                setShortcutError(
                                  '此组合键已分配给其他操作，请先清除原绑定。'
                                );
                                return;
                              }
                              const parsed = parseShortcuts({
                                ...draft.shortcuts,
                                [key]: chord,
                              });
                              if (parsed[key] !== chord) {
                                setShortcutError('不支持此组合键。');
                                return;
                              }
                              setDraft({ ...draft, shortcuts: parsed });
                              setRecording(null);
                              setShortcutError('');
                            }}
                          >
                            {recording === key
                              ? '请按快捷键…'
                              : shortcutLabel(draft.shortcuts[key]) || '未设置'}
                          </button>
                          <button
                            aria-label={`移除 ${label} 快捷键`}
                            className="p-1 text-white/40"
                            onClick={() => {
                              setDraft({
                                ...draft,
                                shortcuts: { ...draft.shortcuts, [key]: '' },
                              });
                              setRecording(null);
                              setShortcutError('');
                            }}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {section === 'mouse' && (
                    <label className="flex items-center justify-between gap-4 text-sm">
                      {t('freeCanvas.wheel')}
                      <select
                        className="rounded-lg bg-[#292929] p-2"
                        value={draft.wheel}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            wheel: e.target.value as 'pan' | 'zoom',
                          })
                        }
                      >
                        <option value="pan">{t('freeCanvas.pan')}</option>
                        <option value="zoom">{t('canvas.zoom')}</option>
                      </select>
                    </label>
                  )}
                  {section === 'input' && (
                    <label className="flex items-center justify-between text-sm">
                      输入框字号
                      <select
                        aria-label="输入框字号"
                        className="rounded-lg bg-[#292929] p-2"
                        value={draft.inputFontSize}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            inputFontSize: e.target
                              .value as PipelinePreferences['inputFontSize'],
                          })
                        }
                      >
                        <option value="small">小</option>
                        <option value="medium">中</option>
                        <option value="large">大</option>
                      </select>
                    </label>
                  )}
                </section>
              ))}
            </div>
          </div>
          {shortcutError && (
            <p role="alert" className="px-6 pt-2 text-xs text-amber-300">
              {shortcutError}
            </p>
          )}
          <footer className="flex justify-end gap-2 border-t border-white/10 p-5">
            <button
              className="rounded-full bg-white/5 px-5 py-2 text-sm text-white/60"
              onClick={() => {
                setDraft(DEFAULT_PIPELINE_PREFERENCES);
                setRecording(null);
                setShortcutError('');
              }}
            >
              {t('freeCanvas.reset')}
            </button>
            <button
              className="rounded-full bg-white/10 px-5 py-2 text-sm"
              onClick={() => setOpen(false)}
            >
              {t('freeCanvas.cancel')}
            </button>
            <button
              className="rounded-full bg-[#ed28b8] px-5 py-2 text-sm"
              onClick={() => {
                onPreferences(draft);
                setOpen(false);
              }}
            >
              {t('freeCanvas.save')}
            </button>
          </footer>
        </DialogContent>
      </Dialog>
    </>
  );
}
