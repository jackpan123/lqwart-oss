'use client';

/**
 * - 触发钮 `DirectorButton{variant:"solid", icon:Enhance, "Auto captions"}`;
 *   null` —— 他们的 `_` 是 text 轨存在性,我们的 captions 轨是虚拟恒在的,
 *   所以只剩「无源不渲染」这一个条件);
 * - 弹层三段:标题 "Auto captions" → "Generate captions from" + Video /
 *   Music / Voiceover 三颗来源 chip(该来源无 clip 则 disabled)→
 *   语言枚举子集,'auto' 不下发、'nb' 由方言层翻 'no');
 * - 底部 Cancel(soft)+ Generate(solid,`disabled:L||!b` —— 没在跑且
 *   选了一颗有源的 chip 才能点,跑动中字面换成 "Generating…");
 * - 流程:POST transcribe(逐 clip 一单)→ 轮询既有 /api/jobs/[id] →
 *   终态后 GET transcribe/[jobId] 拿 cue → 逐条 POST clips 落 captions 轨
 *   (N 条 cue = N 步 undo,v1 接受);
 * - 反馈:成功 `Generated N captions`;失败 clip 计进
 *
 * 浮层壳用 AssetAnchoredPopover(仓里没装 react-popover,这是既有先例底座;
 * 见该文件头注)。弹层中途被关掉**不取消**在跑的单 —— job 已经受理计费,
 * 字幕照样落轨,toast 照常出声;取消一只转写单要走内核 cancel,v1 不做。
 */
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { AssetAnchoredPopover } from '@/shared/blocks/image-suite/asset-anchored-popover';
import type { DirectorClip } from '@/shared/contracts/director';
import {
  isTerminalUiStatus,
  mapKernelState,
  type JobUiStatus,
} from '@/shared/lib/job-status-map';
import { cn } from '@/shared/lib/utils';

import {
  IconEnhance1,
  IconMusicFill,
  IconVideoFill,
  IconVoiceoverFill,
} from './director-panel-icons';
import { DirectorButton, DirectorFilterPill } from './director-panel-ui';
import type { DirectorTimelineApi } from './use-director-timeline';

const LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Auto', triggerLabel: 'Auto detect' },
  { value: 'en', label: 'English' },
  { value: 'zh', label: '中文' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'pt', label: 'Português' },
  { value: 'ru', label: 'Русский' },
  { value: 'ar', label: 'العربية' },
  { value: 'hi', label: 'हिन्दी' },
  { value: 'it', label: 'Italiano' },
  { value: 'nl', label: 'Nederlands' },
  { value: 'sv', label: 'Svenska' },
  { value: 'da', label: 'Dansk' },
  { value: 'nb', label: 'Norsk bokmål' },
  { value: 'fi', label: 'Suomi' },
  { value: 'pl', label: 'Polski' },
  { value: 'tr', label: 'Türkçe' },
  { value: 'th', label: 'ไทย' },
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'ms', label: 'Bahasa Melayu' },
  { value: 'tl', label: 'Filipino' },
];

type SourceKey = 'video' | 'music' | 'vo';

/** 服务端回执里的一条 cue(时间轴毫秒,已按 clip 窗口偏移)。 */
interface TranscriptCue {
  startMs: number;
  endMs: number;
  text: string;
}

const POLL_INTERVAL_MS = 2_000;
/** 转写多是秒级单;10 分钟硬闸兜底「job 卡住」(超时按失败计,费用内核侧走超时链)。 */
const POLL_DEADLINE_MS = 600_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 轮询既有 /api/jobs/[id] 到 UI 终态(与 useJobPoll 同一条映射)。 */
async function waitJobTerminal(jobId: string): Promise<JobUiStatus> {
  const deadline = Date.now() + POLL_DEADLINE_MS;
  for (;;) {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
        cache: 'no-store',
      });
      const payload = (await res.json()) as { data?: { state?: string } };
      const state = payload?.data?.state;
      if (typeof state === 'string') {
        const status = mapKernelState(state);
        if (isTerminalUiStatus(status)) return status;
      }
    } catch {
      /* 网络抖动:下一拍再试,终态只能由内核判定。 */
    }
    if (Date.now() > deadline) return 'generating';
    await sleep(POLL_INTERVAL_MS);
  }
}

async function fetchTranscriptCues(
  storyId: string,
  jobId: string
): Promise<TranscriptCue[] | null> {
  try {
    const res = await fetch(
      `/api/director/stories/${encodeURIComponent(storyId)}/transcribe/${encodeURIComponent(jobId)}`,
      { cache: 'no-store' }
    );
    const payload = (await res.json()) as {
      success?: boolean;
      data?: { cues?: TranscriptCue[] };
    };
    if (!payload.success || !Array.isArray(payload.data?.cues)) return null;
    return payload.data.cues;
  } catch {
    return null;
  }
}

export function AutoCaptionsPopover({
  storyId,
  clips,
  createClip,
}: {
  storyId: string;
  clips: DirectorClip[];
  createClip: DirectorTimelineApi['createClip'];
}) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<SourceKey | null>(null);
  const [language, setLanguage] = useState('auto');
  const [generating, setGenerating] = useState(false);
  /* DirectorButton 的 props 不带 ref;锚定在包它的 span 上(真实盒,
     display:contents 量不出 rect —— 浮层定位要用)。 */
  const triggerRef = useRef<HTMLSpanElement>(null);
  const pendingRequest = useRef<{ material: string; id: string } | null>(null);

  const sources = useMemo(
    () => [
      {
        key: 'video' as const,
        label: 'Video',
        icon: IconVideoFill,
        clips: clips.filter(
          (c) => c.kind === 'shot' && c.trackId.endsWith(':video')
        ),
      },
      {
        key: 'music' as const,
        label: 'Music',
        icon: IconMusicFill,
        clips: clips.filter(
          (c) => c.kind === 'resource' && c.trackId.endsWith(':bgm')
        ),
      },
      {
        key: 'vo' as const,
        label: 'Voiceover',
        icon: IconVoiceoverFill,
        clips: clips.filter(
          (c) => c.kind === 'resource' && c.trackId.endsWith(':vo')
        ),
      },
    ],
    [clips]
  );
  if (sources.every((s) => s.clips.length === 0)) return null;

  const selected = sources.find((s) => s.key === source) ?? null;
  const canGenerate =
    !generating &&
    Boolean(
      selected && selected.clips.length > 0 && selected.clips.length <= 24
    );

  const run = async () => {
    if (!selected || selected.clips.length === 0 || generating) return;
    setGenerating(true);
    let failed = 0;
    let created = 0;
    const material = JSON.stringify({
      storyId,
      language,
      clips: selected.clips.map((clip) => clip.id),
    });
    if (pendingRequest.current?.material !== material) {
      pendingRequest.current = { material, id: crypto.randomUUID() };
    }
    try {
      const res = await fetch(
        `/api/director/stories/${encodeURIComponent(storyId)}/transcribe`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            sources: selected.clips.map((c) => ({ clipId: c.id })),
            requestId: pendingRequest.current.id,
            ...(language !== 'auto' ? { language } : {}),
          }),
        }
      ).catch(() => null);
      const payload = res
        ? ((await res.json().catch(() => null)) as {
            success?: boolean;
            data?: {
              jobs?: { clipId: string; jobId: string }[];
              failed?: string[];
            };
          } | null)
        : null;
      if (!payload?.success || !payload.data) {
        /* 整个提交挂了(网络/500):这批 clip 全计失败,钱没扣(受理没过)。 */
        failed += selected.clips.length;
      } else {
        pendingRequest.current = null;
        failed += payload.data.failed?.length ?? 0;
        await Promise.all(
          (payload.data.jobs ?? []).map(async ({ jobId }) => {
            const status = await waitJobTerminal(jobId);
            if (status !== 'completed') {
              failed += 1;
              return;
            }
            const cues = await fetchTranscriptCues(storyId, jobId);
            if (!cues) {
              failed += 1;
              return;
            }
            /* cue 逐条落 captions 轨(N 条 = N 步 undo,v1 接受)。 */
            for (const cue of cues) {
              const clipId = await createClip({
                track: 'captions',
                kind: 'text',
                text: cue.text,
                timelineStartMs: cue.startMs,
                durationMs: cue.endMs - cue.startMs,
                speed: 1,
                volume: 1,
              });
              if (clipId) created += 1;
            }
          })
        );
      }
    } finally {
      setGenerating(false);
    }
    if (created > 0) toast.success(`Generated ${created} captions`);
    if (failed > 0) {
      toast.error(
        `Captions failed for ${failed} clip${failed > 1 ? 's' : ''}. Check the job status for any charges or refunds before trying again.`
      );
    }
    if (created === 0 && failed === 0) toast.success('Generated 0 captions');
    setOpen(false);
  };

  return (
    <>
      <span ref={triggerRef} className="flex min-w-0 flex-1">
        <DirectorButton
          variant="solid"
          icon={IconEnhance1}
          onClick={() => setOpen((v) => !v)}
          className="w-full flex-1 justify-center opacity-90 hover:opacity-100 active:opacity-80"
        >
          Auto captions
        </DirectorButton>
      </span>
      {open ? (
        <AssetAnchoredPopover
          anchor={triggerRef}
          onClose={() => setOpen(false)}
          testId="auto-captions-popover"
          side="top"
          align="start"
          role="dialog"
          ariaLabel="Auto captions"
          width={256}
        >
          <div className="flex flex-col gap-3 p-3">
            <p className="text-[13px] leading-5 font-semibold text-[#edeef0]">
              Auto captions
            </p>
            <div className="flex flex-col gap-1.5">
              <p className="text-[11px] leading-4 font-medium tracking-[0.05px] text-[#696e77]">
                Generate captions from
              </p>
              <div className="flex items-center gap-1">
                {sources.map(
                  ({ key, label, icon: Icon, clips: sourceClips }) => {
                    const active = source === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={sourceClips.length === 0 || generating}
                        aria-pressed={active}
                        onClick={() => setSource(key)}
                        className={cn(
                          'flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 rounded-[6px] py-1.5',
                          'text-[11px] leading-4 font-bold tracking-[0.1px] whitespace-nowrap',
                          'transition-colors duration-150 ease-out',
                          'disabled:cursor-not-allowed disabled:text-[rgba(217,237,255,0.36)]',
                          active
                            ? 'bg-[#edeef0] text-[#111113]'
                            : 'bg-[rgba(221,234,248,0.08)] text-[#b0b4ba] hover:bg-[rgba(217,237,254,0.15)] hover:text-[#edeef0]'
                        )}
                      >
                        <Icon className="size-3.5 shrink-0" />
                        {label}
                      </button>
                    );
                  }
                )}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-[11px] leading-4 font-medium tracking-[0.05px] text-[#696e77]">
                Select language
              </p>
              <DirectorFilterPill
                options={LANGUAGE_OPTIONS}
                value={language}
                onChange={setLanguage}
              />
            </div>
            <div className="flex items-center gap-1">
              <p className="text-[11px] leading-4 text-[#8b8d98]">
                Transcription processes and bills the full source media.
                Captions are trimmed to your clips.
              </p>
            </div>
            <div className="flex items-center gap-1">
              <DirectorButton
                variant="soft"
                onClick={() => setOpen(false)}
                className="flex-1 justify-center"
              >
                Cancel
              </DirectorButton>
              <DirectorButton
                variant="solid"
                icon={IconEnhance1}
                disabled={!canGenerate}
                onClick={() => void run()}
                className="flex-1 justify-center disabled:opacity-50"
              >
                {generating ? 'Generating…' : 'Generate'}
              </DirectorButton>
            </div>
          </div>
        </AssetAnchoredPopover>
      ) : null}
    </>
  );
}
