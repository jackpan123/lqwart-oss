'use client';

/**
 * Create Voice 弹窗(`/suite/audio?create-voice=true`)。
 *
 *   choose  800×400,标题渐变字 + 两张路径卡(Clone your voice / Design a voice)
 *   design  「‹ Design a voice」头 + 描述 textarea + 底部数量步进(1–4)+
 *           Generate previews ✦N;生成后右侧出 Voice 栏(勾选 + 试听 + 命名)
 *           + Save N to Library
 *
 * ## Design a voice 的链路(0042)
 *
 * 提交 = 扇出 N 个 job(formId `design-voice:{modelSlug}`,每个 job 一条音色,
 * `custom_voice_id` 由 executor 写进 user_voice(status='preview'),弹窗轮询
 * GET /api/voices?jobIds= 把候选行捞回来;勾选 + Save = PATCH 转 'saved',
 * 之后出现在 My Voice 与 MiniMax Speech 的音色选择器里。
 *
 * ✦250/条是它把 MiniMax 音色绑定费递延到保存,我们的成本在生成那一刻已经
 * 发生,保存只是一次 DB 写,标一个价是骗人。
 *
 * ## 开关走 URL(`?create-voice=true`)的理由与 useSearchParams 的 Suspense
 * 陷阱见 git 历史,不复述。
 */
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  FileText,
  Mic,
  Pause,
  Play,
  Upload,
  X,
} from 'lucide-react';

import { usePathname, useRouter } from '@/core/i18n/navigation';
import { creationFormId } from '@/config/tools/form-id';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { useAppContext } from '@/shared/contexts/app';
import type { UserVoiceItem } from '@/shared/models/user-voices';

import { audioToolHrefBySlug, CREATE_VOICE_PARAM } from './data';
import { ChevronLeftIcon } from './icons';
import { EnhanceIcon } from '@/shared/blocks/image-suite/suite-icons';
import type { AudioToolModel } from './tool-model';

function CloseIcon() {
  return (
    <X size={20} className="size-5" aria-hidden />
  );
}

function PlayGlyph({ playing }: { playing: boolean }) {
  return playing ? (
    <Pause size={12} fill="currentColor" strokeWidth={0} aria-hidden />
  ) : (
    <Play size={12} fill="currentColor" strokeWidth={0} aria-hidden />
  );
}

const CARD_SHELL =
  'flex w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-[8px] rounded-[16px] !border !border-solid !border-[rgba(214,225,255,0.02)] !bg-[rgba(216,244,246,0.04)] p-[8px] text-center transition-colors hover:!bg-[rgba(211,237,248,0.11)]';

/**
 * 我们的品牌词 —— 结构同款,主语不能是别家。
 */
const PREVIEW_SCRIPT =
  "Hello! This is a short preview of the voice you just designed.";

const MAX_PREVIEWS = 4;

type Candidate = {
  jobId: string;
  status: 'generating' | 'ready' | 'failed';
  voice?: UserVoiceItem;
  checked: boolean;
  name: string;
};

export function CreateVoiceDialog({
  designModel = null,
}: {
  /** registry 投影(audio.voice_design);null = Design a voice 未上架。 */
  designModel?: AudioToolModel | null;
}) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { user, setIsShowSignModal } = useAppContext();

  const open = searchParams.get(CREATE_VOICE_PARAM) === 'true';

  const [view, setView] = useState<'choose' | 'design'>('choose');
  const [description, setDescription] = useState('');
  const [count, setCount] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  useEffect(
    () => () => {
      audioRef.current?.pause();
      if (audioRef.current) audioRef.current.src = '';
      audioRef.current = null;
    },
    []
  );

  const close = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete(CREATE_VOICE_PARAM);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  };

  const goVoiceClone = () => {
    router.push(audioToolHrefBySlug('voice-clone'));
  };

  /**
   * 轮询在跑的候选:job 终态 + user_voice 行两边都要 ——
   * SUCCEEDED 但音色行还没查到时继续等(persist 与轮询之间有一拍)。
   */
  useEffect(() => {
    const pending = candidates.filter((item) => item.status === 'generating');
    if (pending.length === 0) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const jobIds = pending.map((item) => item.jobId);
        const [voicesRes, ...jobResults] = await Promise.all([
          fetch(`/api/voices?jobIds=${jobIds.join(',')}`).then((res) =>
            res.json()
          ) as Promise<{ data?: (UserVoiceItem & { id: string })[] }>,
          ...jobIds.map((id) =>
            fetch(`/api/jobs/${id}`)
              .then((res) => res.json())
              .catch(() => null)
          ),
        ]);
        if (cancelled) return;
        const voiceRows = voicesRes.data ?? [];
        setCandidates((prev) => {
          /*
           * /api/voices?jobIds= 反查不回 jobId 本身,按下标对位不可靠 ——
           * 靠唯一插入序:把还没被认领的行**按序**派给还在等的候选。
           * claimed 集必须在整轮 map 之外维护,否则两个生成中的候选会在
           * 同一拍里认领同一条行(各自看到同样的「未认领」快照)。
           */
          const claimed = new Set(
            prev
              .filter((c) => c.voice)
              .map((c) => (c.voice as UserVoiceItem).id)
          );
          return prev.map((item) => {
            if (item.status !== 'generating') return item;
            const fresh = voiceRows.find((row) => !claimed.has(row.id));
            if (fresh) {
              claimed.add(fresh.id);
              return {
                ...item,
                status: 'ready' as const,
                voice: fresh,
                checked: false,
              };
            }
            const jobIndex = jobIds.indexOf(item.jobId);
            const jobView = jobResults[jobIndex] as {
              data?: { state?: string };
            } | null;
            const state = jobView?.data?.state;
            if (
              state === 'FAILED' ||
              state === 'CANCELLED' ||
              state === 'EXPIRED'
            ) {
              return { ...item, status: 'failed' as const };
            }
            return item;
          });
        });
      } catch {
        /* 单拍失败不终止轮询 —— 下一拍再试。 */
      }
    };
    const timer = setInterval(() => void tick(), 2_500);
    void tick();
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [candidates]);

  const generate = async () => {
    if (!designModel || submitting || description.trim().length === 0) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    setSavedNote(false);
    const formId = creationFormId('design-voice', designModel.slug);
    const created: Candidate[] = [];
    const stamp = new Date();
    const nameBase = `Voice ${stamp.toISOString().slice(0, 10)} ${String(
      stamp.getHours()
    ).padStart(2, '0')}:${String(stamp.getMinutes()).padStart(2, '0')}`;
    try {
      for (let i = 0; i < count; i += 1) {
        const res = await fetch(
          `/api/forms/creations/${encodeURIComponent(formId)}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': crypto.randomUUID(),
            },
            body: JSON.stringify({
              input: {
                tool: 'design-voice',
                prompt: description.trim(),
                toolParams: { previewText: PREVIEW_SCRIPT },
              },
            }),
          }
        );
        const payload = (await res.json()) as {
          success?: boolean;
          data?: { jobId?: string };
          error?: { code?: string };
        };
        const jobId = payload.data?.jobId;
        if (!payload.success || !jobId) {
          if (payload.error?.code === 'unauthenticated') setIsShowSignModal(true);
          setError(
            payload.error?.code === 'insufficient_credits'
              ? 'Not enough credits — top up and try again.'
              : "Couldn't start the previews — please try again shortly."
          );
          break;
        }
        created.push({
          jobId,
          status: 'generating',
          checked: false,
          name: `${nameBase} (${candidates.length + created.length + 1})`,
        });
      }
    } catch {
      setError("Couldn't start the previews — please try again shortly.");
    }
    if (created.length > 0) setCandidates((prev) => [...prev, ...created]);
    setSubmitting(false);
  };

  const togglePreviewAudio = (candidate: Candidate) => {
    const url = candidate.voice?.previewUrl;
    if (!url) return;
    if (playingId === candidate.jobId) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(url);
    audio.onended = () =>
      setPlayingId((prev) => (prev === candidate.jobId ? null : prev));
    void audio.play().catch(() => setPlayingId(null));
    audioRef.current = audio;
    setPlayingId(candidate.jobId);
  };

  const checkedCount = candidates.filter(
    (item) => item.checked && item.status === 'ready'
  ).length;

  const saveChecked = async () => {
    if (checkedCount === 0 || saving) return;
    setSaving(true);
    setError(null);
    try {
      for (const item of candidates) {
        if (!item.checked || item.status !== 'ready' || !item.voice) continue;
        await fetch('/api/voices', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: item.voice.id,
            name: item.name.trim() || item.voice.name,
            save: true,
          }),
        });
      }
      setSavedNote(true);
      setCandidates((prev) =>
        prev.map((item) =>
          item.checked && item.status === 'ready'
            ? { ...item, checked: false }
            : item
        )
      );
    } catch {
      setError("Couldn't save — please try again.");
    }
    setSaving(false);
  };

  const designUsable = designModel !== null;
  const hasCandidates = candidates.length > 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        overlayClassName="bg-[rgba(9,9,10,0.7)]"
        className={`flex h-auto max-h-[calc(100dvh-24px)] w-[calc(100vw-24px)] flex-col gap-0 overflow-hidden rounded-[20px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-0 shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)] ${
          view === 'design'
            ? 'max-w-[820px] sm:max-w-[820px] md:h-[460px]'
            : 'max-w-[800px] sm:max-w-[800px] md:h-[400px]'
        }`}
      >
        {view === 'design' ? (
          <div className="flex h-full max-h-[calc(100dvh-24px)] min-h-0 flex-col px-[16px] pt-[12px] pb-[12px]">
            <div className="flex h-[44px] shrink-0 items-center gap-[4px]">
              <button
                type="button"
                aria-label="Back"
                onClick={() => setView('choose')}
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full !border-0 !bg-transparent text-[#b0b4ba] transition-colors hover:!bg-[rgba(221,234,248,0.08)] [&_svg]:size-4"
              >
                <ChevronLeftIcon />
              </button>
              <DialogTitle className="font-sans text-[16px] leading-[24px] font-semibold text-white">
                Design a voice
              </DialogTitle>
              <DialogDescription className="sr-only">
                Generate voice previews from a text description, then save the
                ones you like to your library.
              </DialogDescription>
            </div>

            <div className="flex min-h-0 flex-1 gap-[12px] pt-[4px]">
              {/* 左:描述 + 底部动作条。 */}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col rounded-[14px] border border-[rgba(211,237,248,0.11)] bg-[#101112]">
                <textarea
                  aria-label="Voice description"
                  value={description}
                  onChange={(event) =>
                    setDescription(event.target.value.slice(0, 2_000))
                  }
                  placeholder="e.g. old British man. Calm, clear and relaxing."
                  className="min-h-[120px] w-full flex-1 resize-none !border-none !bg-transparent p-[14px] text-[13px] leading-5 text-white placeholder:text-[#696e77] focus:ring-0 focus:outline-none"
                />
                <div className="flex shrink-0 items-center justify-end gap-[8px] px-[10px] pb-[10px]">
                  <div className="flex items-center gap-[2px] rounded-[10px] border border-[rgba(211,237,248,0.11)] bg-[#16181a] px-[4px] py-[2px]">
                    <button
                      type="button"
                      aria-label="Fewer previews"
                      disabled={count <= 1}
                      onClick={() => setCount((prev) => Math.max(1, prev - 1))}
                      className="flex size-7 cursor-pointer items-center justify-center rounded-[8px] !border-0 !bg-transparent text-[15px] text-[#b0b4ba] transition-colors hover:!bg-[rgba(221,234,248,0.08)] disabled:pointer-events-none disabled:opacity-40"
                    >
                      −
                    </button>
                    <span className="min-w-[34px] text-center text-[13px] font-semibold text-white tabular-nums">
                      {count}
                      <span className="font-normal text-[#696e77]">
                        /{MAX_PREVIEWS}
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label="More previews"
                      disabled={count >= MAX_PREVIEWS}
                      onClick={() =>
                        setCount((prev) => Math.min(MAX_PREVIEWS, prev + 1))
                      }
                      className="flex size-7 cursor-pointer items-center justify-center rounded-[8px] !border-0 !bg-transparent text-[15px] text-[#b0b4ba] transition-colors hover:!bg-[rgba(221,234,248,0.08)] disabled:pointer-events-none disabled:opacity-40"
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={
                      !designUsable ||
                      submitting ||
                      description.trim().length === 0
                    }
                    onClick={() => void generate()}
                    className="inline-flex cursor-pointer items-center gap-[6px] rounded-[10px] !border-0 !bg-[#fb23c2] px-[12px] py-[8px] text-[13px] leading-[20px] font-semibold text-white shadow-[inset_0_-3px_0_0_#ed00b5] transition hover:brightness-105 disabled:!cursor-not-allowed disabled:opacity-50"
                  >
                    {submitting ? 'Generating…' : 'Generate previews'}
                    <span className="flex items-center gap-[2px]">
                      <EnhanceIcon className="size-3.5 text-white" />
                      {(designModel?.credits ?? 1) * count}
                    </span>
                  </button>
                </div>
              </div>

              {hasCandidates ? (
                <div className="flex min-h-0 w-[268px] shrink-0 flex-col rounded-[14px] border border-[rgba(211,237,248,0.11)] bg-[#141517] p-[10px]">
                  <p className="shrink-0 px-[2px] pb-[8px] text-[13px] leading-[18px] font-semibold text-white">
                    Voice
                  </p>
                  <div className="flex min-h-0 flex-1 flex-col gap-[6px] overflow-y-auto">
                    {candidates.map((item) => (
                      <div
                        key={item.jobId}
                        className={`flex flex-col gap-[6px] rounded-[10px] p-[6px] ${
                          item.checked ? 'bg-[rgba(251,35,194,0.10)]' : 'bg-[rgba(221,234,248,0.04)]'
                        }`}
                      >
                        <div className="flex items-center gap-[8px]">
                          <input
                            type="checkbox"
                            aria-label="Select this voice"
                            checked={item.checked}
                            disabled={item.status !== 'ready'}
                            onChange={() =>
                              setCandidates((prev) =>
                                prev.map((c) =>
                                  c.jobId === item.jobId
                                    ? { ...c, checked: !c.checked }
                                    : c
                                )
                              )
                            }
                            className="size-4 shrink-0 cursor-pointer accent-[#fb23c2]"
                          />
                          <button
                            type="button"
                            aria-label="Play preview"
                            disabled={item.status !== 'ready'}
                            onClick={() => togglePreviewAudio(item)}
                            className="flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] !border-0 !bg-[rgba(221,234,248,0.08)] text-white disabled:opacity-40"
                          >
                            <PlayGlyph playing={playingId === item.jobId} />
                          </button>
                          <span className="min-w-0 flex-1 truncate text-[12px] leading-[16px] text-[#b0b4ba]">
                            {item.status === 'generating'
                              ? 'Generating…'
                              : item.status === 'failed'
                                ? 'Generation failed'
                                : 'Preview ready'}
                          </span>
                        </div>
                        {item.checked ? (
                          <label className="flex items-center gap-[6px] rounded-[8px] bg-[rgba(221,234,248,0.06)] px-[8px] py-[5px]">
                            <span className="shrink-0 text-[11px] text-[#696e77]">
                              Name:
                            </span>
                            <input
                              value={item.name}
                              onChange={(event) =>
                                setCandidates((prev) =>
                                  prev.map((c) =>
                                    c.jobId === item.jobId
                                      ? { ...c, name: event.target.value }
                                      : c
                                  )
                                )
                              }
                              className="w-full min-w-0 !border-0 !bg-transparent text-[12px] leading-[16px] text-white focus:ring-0 focus:outline-none"
                            />
                          </label>
                        ) : null}
                      </div>
                    ))}
                  </div>
                  <div className="flex shrink-0 flex-col gap-[6px] pt-[8px]">
                    <button
                      type="button"
                      disabled={checkedCount === 0 || saving}
                      onClick={() => void saveChecked()}
                      className={`inline-flex w-full cursor-pointer items-center justify-center gap-[6px] rounded-[10px] !border-0 px-[12px] py-[10px] text-[13px] leading-[20px] font-semibold transition disabled:!cursor-not-allowed ${
                        checkedCount > 0
                          ? '!bg-[#fb23c2] text-white hover:brightness-105'
                          : '!bg-[rgba(221,234,248,0.08)] text-[#696e77]'
                      }`}
                    >
                      {saving
                        ? 'Saving…'
                        : `Save ${checkedCount} to Library`}
                    </button>
                    <p className="text-[11px] leading-[15px] text-[#696e77]">
                      {savedNote
                        ? 'Saved — find it under My Voice and in MiniMax Speech voices.'
                        : 'You can reuse it across future projects without paying the preview fee again.'}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>

            {error ? (
              <p className="shrink-0 pt-[8px] text-[12px] leading-[18px] text-[#ff6b6b]">
                {error}
              </p>
            ) : null}
            {!designUsable ? (
              <p className="shrink-0 pt-[8px] text-[12px] leading-[18px] text-[#696e77]">
                Voice design is not available right now — no model is live for
                it.
              </p>
            ) : null}
          </div>
        ) : (
          <div className="flex h-full max-h-[calc(100dvh-24px)] flex-col items-center overflow-y-auto px-[8px] pt-[56px] pb-[8px] md:px-[40px] md:pb-[40px]">
            <div className="flex flex-col items-center gap-[4px] text-center">
              <DialogTitle className="bg-linear-to-r from-white to-[#fb23c2] bg-clip-text font-sans text-[28px] leading-[32px] font-semibold text-transparent">
                Create Voice
              </DialogTitle>
              <DialogDescription className="text-center text-[14px] leading-[20px] text-[#b0b4ba]">
                Create and reuse voices for your characters and projects
              </DialogDescription>
            </div>

            <div className="mt-[34px] flex w-full flex-1 flex-col gap-[8px] md:flex-row">
              <div className="group flex h-[260px] w-full min-w-0 flex-col overflow-hidden md:h-[214px] md:flex-1">
                <div className="hidden h-full w-full flex-col items-center justify-center gap-[2px] rounded-[12px] border border-dashed border-[rgba(214,225,255,0.02)] bg-[#101112] p-[4px] md:hidden md:group-hover:flex">
                  <button
                    type="button"
                    onClick={goVoiceClone}
                    className="flex min-h-[72px] w-full flex-1 cursor-pointer items-center gap-[12px] rounded-[12px] !border-0 !bg-[rgba(221,234,248,0.08)] px-[12px] py-[12px] text-left transition-colors hover:!bg-[rgba(211,237,248,0.11)]"
                  >
                    <Upload className="size-[36px] shrink-0 text-[#fb23c2]" />
                    <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                      <span className="truncate text-[13px] leading-[20px] font-medium text-[#edeef0]">
                        Upload audio
                      </span>
                      <span className="truncate text-[12px] leading-[16px] text-[#696e77]">
                        Up to 90s
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={goVoiceClone}
                    className="flex min-h-[72px] w-full flex-1 cursor-pointer items-center gap-[12px] rounded-[12px] !border-0 !bg-[rgba(221,234,248,0.08)] px-[12px] py-[12px] text-left transition-colors hover:!bg-[rgba(211,237,248,0.11)]"
                  >
                    <Mic className="size-[36px] shrink-0 text-[#fb23c2]" />
                    <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                      <span className="truncate text-[13px] leading-[20px] font-medium text-[#edeef0]">
                        Record audio
                      </span>
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={goVoiceClone}
                  className={`${CARD_SHELL} h-full md:group-hover:hidden`}
                >
                  <Mic className="size-[42px] shrink-0 text-[#fb23c2]" />
                  <span className="flex w-full flex-col items-center px-[8px]">
                    <span className="w-full truncate text-[15px] leading-[24px] font-semibold tracking-[-0.08px] text-white">
                      Clone your voice
                    </span>
                    <span className="text-[12px] leading-[16px] font-medium tracking-[0.05px] text-[#696e77]">
                      Clone your voice from a recording audio
                    </span>
                  </span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setView('design')}
                className={`${CARD_SHELL} h-[260px] md:h-[214px] md:flex-1`}
              >
                <span className="flex size-[42px] items-center justify-center">
                  <FileText className="size-[42px] shrink-0 text-[#fb23c2]" />
                </span>
                <span className="flex w-full flex-col items-center px-[8px] text-center">
                  <span className="w-full truncate text-[15px] leading-[24px] font-semibold tracking-[-0.08px] text-white">
                    Design a voice
                  </span>
                  <span className="text-[12px] leading-[16px] font-medium tracking-[0.05px] text-[#696e77]">
                    Generate from a text description
                  </span>
                </span>
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="absolute top-[8px] right-[18px] flex size-10 cursor-pointer items-center justify-center rounded-[12px] !border-0 !bg-transparent text-[#696e77] transition-colors hover:!bg-[rgba(221,234,248,0.08)] hover:text-white"
        >
          <CloseIcon />
        </button>
      </DialogContent>
    </Dialog>
  );
}
