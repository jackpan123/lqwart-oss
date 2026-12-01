'use client';

/**
 * 此能力,换成一句话创作);上传框支持拖拽、选择文件或直接粘贴(docx/txt/md,
 * ≤10 万字);底栏「风格 ⌄ · 比例 ⌄」+「一键成片」(有剧本后高亮)。
 *
 * 开 Run to the end、锁定所选画幅,再进编辑器自动发出开场消息,导演团队按
 * 阶段把剧本拍成片。
 */
import { useRef, useState, type DragEvent } from 'react';
import {
  ChevronDown,
  Clapperboard,
  FileText,
  LayoutGrid,
  Upload,
  X,
} from 'lucide-react';

import { Link, useRouter } from '@/core/i18n/navigation';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { useAppContext } from '@/shared/contexts/app';
import { DIRECTOR_EPISODE_SECONDS_DEFAULT } from '@/shared/contracts/director-episode-duration';
import {
  DIRECTOR_SERIES_EPISODES_MAX,
  DIRECTOR_SERIES_SCRIPT_TEXT_MAX,
} from '@/shared/contracts/director-script';
import { directorStyleById } from '@/shared/contracts/director-styles';
import { readScriptFileText } from '@/shared/lib/script-file-text';

import {
  directorAdaptBible,
  DirectorAdaptDialog,
  type DirectorAdaptSettings,
} from './director-adapt-dialog';
import {
  DirectorSourceVideoUpload,
  type DirectorSourceVideo,
} from './director-source-video-upload';
import { useDirectorStudioT } from './director-studio-i18n';
import { DirectorStylePicker } from './director-style-picker';

const RATIOS = ['16:9', '9:16'] as const;

/** 剧本里能数出几集就按几集建(「第N集」/「Episode N」标题),数不出按 1 集。 */
export function countScriptEpisodes(script: string): number {
  const marks = new Set(
    Array.from(
      script.matchAll(
        /第\s*([一二三四五六七八九十百零〇两\d]+)\s*集|\bEpisode\s+(\d+)\b/gi
      ),
      (match) => match[1] ?? match[2]
    )
  );
  return Math.min(Math.max(marks.size, 1), DIRECTOR_SERIES_EPISODES_MAX);
}

type Tab = 'script' | 'video' | 'prompt' | 'canvas';

export function DirectorScriptAgentPanel() {
  const t = useDirectorStudioT();
  const router = useRouter();
  const { user, openSignModal } = useAppContext();
  const [tab, setTab] = useState<Tab>('script');
  const [script, setScript] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [sourceVideo, setSourceVideo] = useState<DirectorSourceVideo | null>(
    null
  );
  const [styleId, setStyleId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [adaptOpen, setAdaptOpen] = useState(false);
  const selectedStyle = directorStyleById(styleId);
  const [ratio, setRatio] = useState<(typeof RATIOS)[number]>('9:16');
  const [menu, setMenu] = useState<'ratio' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const acceptText = (text: string, name: string | null) => {
    if (text.length > DIRECTOR_SERIES_SCRIPT_TEXT_MAX) {
      setError(t('entry.tooLong'));
      return;
    }
    setError(null);
    setScript(text);
    setFileName(name);
  };

  const loadFile = async (file: File) => {
    try {
      const text = await readScriptFileText(file);
      if (text === null) {
        setError(t('entry.unsupported'));
        return;
      }
      if (!text.trim()) {
        setError(t('entry.noText'));
        return;
      }
      acceptText(text.trim(), file.name);
    } catch {
      setError(t('entry.readFailed'));
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void loadFile(file);
  };

  /** 建项目并进编辑器(kickoff=1 让编辑器自动把 brief 作为开场消息发出)。 */
  const createAndOpen = async (
    body: Record<string, unknown>,
    storyPatch: Record<string, unknown> = {}
  ) => {
    if (!user) {
      openSignModal('sign-in');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/director/stories', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = (await res.json().catch(() => null)) as {
        success?: boolean;
        data?: { project: { id: string }; story: { id: string } };
        error?: { code?: string };
      } | null;
      if (!payload?.success || !payload.data) {
        setError(
          payload?.error?.code === 'insufficient_credits'
            ? t('entry.noCredits')
            : t('entry.createFailed')
        );
        setBusy(false);
        return;
      }
      const { story, project } = payload.data;
      await fetch(`/api/director/stories/${story.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          aspectRatio: ratio,
          ...(styleId ? { styleId } : {}),
          ...storyPatch,
        }),
      }).catch(() => undefined);
      router.push(
        `/suite/director/${story.id}?mode=chat&projectId=${project.id}&kickoff=1`
      );
    } catch {
      setError(t('entry.createFailed'));
      setBusy(false);
    }
  };

  const seriesName = (text: string) =>
    (fileName ?? '')
      .replace(/\.[^.]+$/, '')
      .trim()
      .slice(0, 120) ||
    text.split('\n')[0].trim().slice(0, 60) ||
    t('entry.title');

  const styleLine = selectedStyle
    ? `${t('entry.style')}：${selectedStyle.name}。`
    : '';

  const seriesPayload = (text: string, name: string) => ({
    name,
    episodeCount: countScriptEpisodes(text),
    episodeSeconds: DIRECTOR_EPISODE_SECONDS_DEFAULT,
    outline: text.slice(0, 2000),
    scriptText: text,
  });

  const oneClick = () => {
    const text = script.trim();
    if (!text || busy) return;
    const name = seriesName(text);
    void createAndOpen({
      brief: t('entry.brief', { name, style: styleLine, ratio }),
      series: seriesPayload(text, name),
    });
  };

  /** 改编出海:同一键成片建剧,改编要求进设定圣经、对白锁英语。 */
  const adaptOverseas = (settings: DirectorAdaptSettings) => {
    const text = script.trim();
    if (!text || busy) return;
    const name = seriesName(text);
    void createAndOpen(
      {
        brief: t('adapt.brief', {
          name,
          style: styleLine,
          ratio,
          audience: t(`adapt.audiences.${settings.audience}`),
          intensity: t(`adapt.intensities.${settings.intensity}`),
        }),
        series: {
          ...seriesPayload(text, name),
          bible: directorAdaptBible(settings),
        },
      },
      { dialogueLanguage: 'en' }
    );
  };

  const startFromPrompt = () => {
    const text = prompt.trim();
    if (!text || busy) return;
    const styleLine = selectedStyle
      ? `\n${t('entry.style')}：${selectedStyle.name}`
      : '';
    void createAndOpen({ brief: `${text}${styleLine}` });
  };

  /** 视频转绘 · 一键出海:源视频进 brief,编剧先拆片再按所选风格重绘、英语出海。 */
  const restyleVideo = () => {
    if (!sourceVideo || busy) return;
    void createAndOpen(
      {
        brief: t('video.brief', {
          url: sourceVideo.url,
          name: sourceVideo.name,
          style: styleLine,
          ratio,
        }),
      },
      { dialogueLanguage: 'en' }
    );
  };

  const tabs: { key: Tab; icon: typeof Upload }[] = [
    { key: 'script', icon: Upload },
    { key: 'video', icon: Clapperboard },
    { key: 'prompt', icon: FileText },
    { key: 'canvas', icon: LayoutGrid },
  ];

  return (
    <section
      data-testid="director-script-agent"
      className="mx-auto mb-10 w-full max-w-[1000px]"
    >
      <div className="mb-5 text-center">
        <h2 className="m-0 text-[26px] font-bold text-white">
          {t('entry.title')}
        </h2>
        <p className="m-0 mt-2 text-[13px] text-white/50">
          {t('entry.subtitle')}
        </p>
      </div>
      <div className="rounded-[20px] bg-[#1c1c1c] p-2">
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {tabs.map(({ key, icon: Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
              className={`flex h-11 items-center justify-center gap-2 rounded-[14px] text-[14px] ${
                tab === key
                  ? 'bg-[#2a2a2a] font-semibold text-white'
                  : 'text-white/55 hover:text-white'
              }`}
            >
              <Icon size={15} />
              {t(`entry.tabs.${key}`)}
              {key === 'video' ? (
                <span className="rounded-full bg-[#d4ff3a]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#d4ff3a]">
                  {t('video.badge')}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="p-3">
          {tab === 'script' ? (
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`rounded-[16px] border border-dashed px-4 py-5 ${
                dragging ? 'border-[#fb23c2] bg-[#fb23c2]/5' : 'border-white/15'
              }`}
            >
              {/* 只有真上传了文件才换成文件卡;打字/粘贴一直留在可编辑的框里。 */}
              {fileName ? (
                <div className="flex items-center gap-3">
                  <FileText size={28} className="shrink-0 text-white/50" />
                  <div className="min-w-0 flex-1">
                    <p className="m-0 truncate text-[14px] text-white">
                      {fileName}
                    </p>
                    <p className="m-0 text-[12px] text-white/45">
                      {t('entry.chars', { count: script.length })}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={t('entry.remove')}
                    onClick={() => {
                      setScript('');
                      setFileName(null);
                    }}
                    className="flex size-8 items-center justify-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
                  >
                    <X size={15} />
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="flex h-10 items-center gap-2 rounded-full bg-white px-5 text-[14px] font-semibold text-black hover:bg-white/90"
                  >
                    <Upload size={15} />
                    {t('entry.upload')}
                  </button>
                  <p className="m-0 text-center text-[12px] text-white/40">
                    {t('entry.uploadHint')}
                  </p>
                  {script ? (
                    <p className="m-0 self-end text-[12px] text-white/45">
                      {t('entry.chars', { count: script.length })}
                    </p>
                  ) : null}
                  <textarea
                    aria-label={t('entry.pastePlaceholder')}
                    placeholder={t('entry.pastePlaceholder')}
                    rows={script ? 8 : 3}
                    value={script}
                    onChange={(event) => acceptText(event.target.value, null)}
                    className="w-full resize-none rounded-[12px] bg-black/20 px-3 py-2 text-[13px] text-white outline-none placeholder:text-white/30"
                  />
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".docx,.doc,.pdf,.txt,.md,.markdown,text/plain,text/markdown,application/pdf,application/msword"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void loadFile(file);
                      event.target.value = '';
                    }}
                  />
                </div>
              )}
            </div>
          ) : tab === 'video' ? (
            <DirectorSourceVideoUpload
              value={sourceVideo}
              onChange={setSourceVideo}
              onError={setError}
            />
          ) : tab === 'prompt' ? (
            <div className="rounded-[16px] border border-white/15 p-3">
              <textarea
                aria-label={t('entry.promptHint')}
                placeholder={t('entry.promptHint')}
                rows={4}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                className="w-full resize-none bg-transparent text-[14px] text-white outline-none placeholder:text-white/35"
              />
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 rounded-[16px] border border-white/15 px-4 py-8">
              <p className="m-0 text-[13px] text-white/50">
                {t('entry.canvasHint')}
              </p>
              <Link
                href="/suite/director/new"
                prefetch={false}
                className="flex h-10 items-center gap-2 rounded-full bg-white px-5 text-[14px] font-semibold text-black hover:bg-white/90"
              >
                <LayoutGrid size={15} />
                {t('entry.canvasStart')}
              </Link>
            </div>
          )}

          {tab !== 'canvas' ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] text-white/80 hover:bg-white/10"
              >
                {selectedStyle?.images[0] ? (
                  <img
                    src={assetUrl(selectedStyle.images[0]) ?? undefined}
                    alt=""
                    className="size-5 rounded-[4px] object-cover"
                  />
                ) : null}
                {t('entry.style')}
                {selectedStyle ? `：${selectedStyle.name}` : ''}
                <ChevronDown size={13} />
              </button>
              <DirectorStylePicker
                open={pickerOpen}
                value={styleId}
                onOpenChange={setPickerOpen}
                onChange={setStyleId}
              />
              <DirectorAdaptDialog
                open={adaptOpen}
                script={script}
                busy={busy}
                onOpenChange={setAdaptOpen}
                onSubmit={adaptOverseas}
              />
              <span className="relative">
                <button
                  type="button"
                  aria-expanded={menu === 'ratio'}
                  onClick={() => setMenu(menu === 'ratio' ? null : 'ratio')}
                  className="flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] text-white/80 hover:bg-white/10"
                >
                  {t('entry.ratio')}：{ratio}
                  <ChevronDown size={13} />
                </button>
                {menu === 'ratio' ? (
                  <span className="absolute top-10 left-0 z-10 flex flex-col gap-1 rounded-[14px] border border-white/10 bg-[#1f1f1f] p-1.5">
                    {RATIOS.map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => {
                          setRatio(value);
                          setMenu(null);
                        }}
                        className={`h-8 rounded-[8px] px-4 text-[12px] ${ratio === value ? 'bg-white/15 text-white' : 'text-white/60 hover:bg-white/10'}`}
                      >
                        {value}
                      </button>
                    ))}
                  </span>
                ) : null}
              </span>
              <span className="flex-1" />
              {tab === 'script' ? (
                <button
                  type="button"
                  disabled={!script.trim() || busy}
                  onClick={() => setAdaptOpen(true)}
                  className="mr-2 h-10 rounded-full bg-white/10 px-5 text-[14px] font-semibold text-white hover:bg-white/15 disabled:text-white/40 disabled:hover:bg-white/10"
                >
                  {t('entry.adapt')}
                </button>
              ) : null}
              {tab === 'script' ? (
                <button
                  type="button"
                  disabled={!script.trim() || busy}
                  onClick={oneClick}
                  className="h-10 rounded-full bg-[#fb23c2] px-6 text-[14px] font-semibold text-white hover:brightness-110 disabled:bg-white/10 disabled:text-white/40"
                >
                  {busy ? t('entry.creating') : t('entry.oneClick')}
                </button>
              ) : tab === 'video' ? (
                <button
                  type="button"
                  disabled={!sourceVideo || busy}
                  onClick={restyleVideo}
                  className="h-10 rounded-full bg-[#fb23c2] px-6 text-[14px] font-semibold text-white hover:brightness-110 disabled:bg-white/10 disabled:text-white/40"
                >
                  {busy ? t('entry.creating') : t('video.go')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!prompt.trim() || busy}
                  onClick={startFromPrompt}
                  className="h-10 rounded-full bg-[#fb23c2] px-6 text-[14px] font-semibold text-white hover:brightness-110 disabled:bg-white/10 disabled:text-white/40"
                >
                  {busy ? t('entry.creating') : t('entry.promptStart')}
                </button>
              )}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="m-0 mt-2 text-[12px] text-[#ff7a8a]">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
