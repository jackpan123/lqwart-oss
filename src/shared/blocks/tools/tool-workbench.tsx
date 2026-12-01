'use client';

import Image from 'next/image';
import { useRef, useState } from 'react';
import {
  AudioLines,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  Globe,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tag,
  UserRound,
  Video,
  type LucideIcon,
} from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { JobSubmitResult, type JobSubmitRequest } from '@/shared/contracts/jobs';
import { useAppContext } from '@/shared/contexts/app';
import { useGenerationJob } from '@/shared/hooks/use-generation-job';
import { useJobAssets } from '@/shared/hooks/use-job-assets';

import { communityThumb } from './data';
import { formRouteFor, isToolWired } from './form-route';
import type { ToolConfig, ToolGroupKey } from './types';

type DockKey = NonNullable<ToolConfig['dockKey']>;

// —— 轨C:真实生成提交路径开关(Next 构建期内联;关闭时本组件与纯 mock 零差异)——
const GENERATION_V2 = process.env.NEXT_PUBLIC_GENERATION_V2 === '1';

const SubmitEnvelope = itemEnvelope(JobSubmitResult);

/** 错误信封 code → 中文可重试文案(unauthenticated 另触发登录弹窗)。 */
const SUBMIT_ERROR_COPY: Record<string, string> = {
  unauthenticated: '请先登录后再生成',
  insufficient_credits: '积分不足，请充值后再试',
  accepts_disabled: '系统维护中，请稍后再试',
  rate_limited: '请求太频繁，请稍后再试',
};
const SUBMIT_ERROR_FALLBACK = '生成请求失败，请稍后再试';
/** FormRoute 表外工具:UI 已禁用 Generate,此文案只在第二道门被击中时出现。 */
const SUBMIT_ERROR_NOT_WIRED = '该工具尚未接入生成后端';

const DOCK_ENTRIES: {
  key: DockKey;
  label: string;
  href: string;
  icon: LucideIcon;
}[] = [
  { key: 'video', label: 'Video', href: '/ai-video-generator', icon: Video },
  {
    key: 'image',
    label: 'Image',
    href: '/suite/image',
    icon: ImageIcon,
  },
  { key: 'character', label: 'Character', href: '/suite/character', icon: UserRound },
  { key: 'world', label: 'World', href: '/world', icon: Globe },
  {
    key: 'audio',
    label: 'Audio',
    href: '/ai-music-generator',
    icon: AudioLines,
  },
];

const GROUP_TO_DOCK: Record<ToolGroupKey, DockKey> = {
  video: 'video',
  image: 'image',
  audio: 'audio',
  world: 'world',
  character: 'character',
};

const GROUP_ICONS: Record<ToolGroupKey, LucideIcon> = {
  video: Video,
  image: ImageIcon,
  audio: AudioLines,
  world: Globe,
  character: UserRound,
};

const IDLE_PILLS: { label: string; icon: LucideIcon }[] = [
  { label: 'Labels', icon: Tag },
  { label: 'Folders', icon: Folder },
];

const TOOLBAR_MEDIA_BUTTONS: { label: string; icon: LucideIcon }[] = [
  { label: 'Images', icon: ImageIcon },
  { label: 'Videos', icon: Video },
  { label: 'Audio', icon: AudioLines },
];

const TOOLBAR_ACTION_BUTTONS: { label: string; icon: LucideIcon }[] = [
  { label: 'Starred', icon: Star },
  { label: 'Grid view', icon: LayoutGrid },
  { label: 'Filters', icon: SlidersHorizontal },
  { label: 'Search', icon: Search },
];

export function ToolWorkbench({ tool }: { tool: ToolConfig }) {
  const appContext = useAppContext();
  const { user, setIsShowSignModal } = appContext;

  const activeDockKey = tool.dockKey ?? GROUP_TO_DOCK[tool.group];
  const ModelIcon = GROUP_ICONS[tool.group];
  const wired = isToolWired(tool.slug);

  // —— 轨C 状态(GENERATION_V2 关闭时全部闲置,不影响 mock 呈现)——
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Idempotency-Key:同一表单编辑期间复用(防双击双提交),提交成功后轮换。
  const idempotencyKeyRef = useRef<string | null>(null);

  const job = useGenerationJob(activeJobId, {
    onSettled: () => {
      // refreshCredits 由并行积分轨挂到 AppContext;未合入时为 undefined,
      // optional chaining 安全跳过(本轨不改 contexts/app.tsx)。
      (
        appContext as typeof appContext & {
          refreshCredits?: () => void | Promise<unknown>;
        }
      ).refreshCredits?.();
    },
  });
  const assets = useJobAssets(job.jobId, job.status);

  const requireSignIn = () => {
    if (!user) {
      setIsShowSignModal(true);
    }
  };

  const handleGenerate = async () => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    idempotencyKeyRef.current ??= crypto.randomUUID();
    const prompt = tool.sections
      .map((section, index) => (section.kind === 'text' ? (drafts[index] ?? '') : ''))
      .filter(Boolean)
      .join('\n\n');
    // FormRoute 查表选真模型。表外工具的 Generate 已在 UI 层禁用,此处
    // 是第二道门 —— 提交路径绝不允许回落到"随便挑个模型"。
    const route = formRouteFor(tool.slug);
    if (!route) {
      setSubmitError(SUBMIT_ERROR_NOT_WIRED);
      setSubmitting(false);
      return;
    }
    const body: JobSubmitRequest = {
      capability: route.capability,
      canonicalModelId: route.canonicalModelId,
      input: {
        prompt,
        tool: tool.slug,
        // 视频域输出参数:字段名对齐 kernel 的 parseVideoInput
        // (lanes.ts → CreateVideoJobRequest),不是随手起的键。
        ...(route.video
          ? {
              duration: route.video.durationSeconds,
              resolution: route.video.resolution,
              generate_audio: route.video.generateAudio,
            }
          : {}),
      },
    };
    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKeyRef.current,
        },
        body: JSON.stringify(body),
      });
      const payload: unknown = await res.json();
      const ok = SubmitEnvelope.safeParse(payload);
      if (ok.success) {
        idempotencyKeyRef.current = null; // 成功后轮换,下次提交生成新 key。
        setActiveJobId(ok.data.data.jobId);
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      if (err.success) {
        if (err.data.error.code === 'unauthenticated') {
          setIsShowSignModal(true);
        }
        setSubmitError(SUBMIT_ERROR_COPY[err.data.error.code] ?? SUBMIT_ERROR_FALLBACK);
      } else {
        setSubmitError(SUBMIT_ERROR_FALLBACK);
      }
    } catch {
      setSubmitError(SUBMIT_ERROR_FALLBACK);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-full">
      {/* left pane */}
      <div className="flex w-[435px] max-w-[42%] shrink-0 flex-col border-r border-white/[0.06]">
        {/* title row */}
        <div className="flex items-center gap-2 px-4 pt-4">
          <Link
            href="/home"
            aria-label="Back to home"
            className="flex size-8 items-center justify-center rounded-[8px] text-white transition-colors hover:bg-white/5"
          >
            <ChevronLeft size={16} />
          </Link>
          <span className="text-[15px] font-semibold text-white">
            {tool.label}
          </span>
          <Info size={14} className="ml-auto text-[#9ba1a6]" />
        </div>

        {/* scroll area */}
        <div className="mt-3 flex-1 space-y-3 overflow-y-auto px-4 pb-3">
          {/* model card */}
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-3 rounded-[14px] bg-white/5 p-3 text-left transition-colors hover:bg-white/10"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[linear-gradient(135deg,#ff3bcd,#a855f7)]">
              <ModelIcon size={16} className="text-white" />
            </span>
            <span className="flex flex-col">
              <span className="text-[11px] text-[#9ba1a6]">Model</span>
              <span className="text-[14px] font-semibold text-white">
                {tool.model}
              </span>
            </span>
            <ChevronRight size={16} className="ml-auto text-[#9ba1a6]" />
          </button>

          {/* input sections */}
          {tool.sections.map((section, index) => {
            if (section.kind === 'community') {
              return (
                <div
                  key={`${section.kind}-${index}`}
                  className="rounded-[14px] border border-white/[0.06] bg-[#101112] p-3"
                >
                  <div className="mb-2 text-[12px] text-[#9ba1a6]">
                    {section.title}
                  </div>
                  <div className="flex gap-1.5">
                    {Array.from({ length: 6 }, (_, thumbIndex) => (
                      <button
                        key={thumbIndex}
                        type="button"
                        onClick={requireSignIn}
                        aria-label={`${section.title} ${thumbIndex + 1}`}
                        className="relative size-[60px] shrink-0 cursor-pointer overflow-hidden rounded-[8px] border border-white/[0.06]"
                      >
                        <Image
                          src={communityThumb(tool.slug, thumbIndex)}
                          alt=""
                          fill
                          sizes="60px"
                          unoptimized
                          className="object-cover"
                        />
                        {thumbIndex >= 3 && (
                          <span className="absolute right-1 bottom-1 rounded-[4px] bg-black/70 px-1 text-[9px] text-white">
                            0:10
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              );
            }

            return (
              <div
                key={`${section.kind}-${index}`}
                className="rounded-[14px] border border-white/[0.06] bg-[#101112] p-3"
              >
                <div className="mb-2.5 text-[13px] font-semibold text-white">
                  {section.title}
                </div>
                {section.kind === 'upload' ? (
                  <button
                    type="button"
                    onClick={requireSignIn}
                    className="flex min-h-[150px] w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-[12px] border border-dashed border-white/15 bg-black/20 transition-colors hover:border-white/30"
                  >
                    <span className="text-[14px] font-semibold text-white">
                      {section.label}
                    </span>
                    <span className="text-[12px] text-[#9ba1a6]">
                      {section.hint}
                    </span>
                  </button>
                ) : (
                  /*
                    2026-08-23 换 TipTap(理由见 image-suite/prompt-editor.tsx)。
                    连带把 `GENERATION_V2` 关时的**非受控** textarea 也收进
                    `drafts` —— 受控编辑器没有「不给 value」这一档,而写进
                    drafts 对未接线态无害:那一档本来就只是不提交,打的字现在
                    还能留住。
                  */
                  <div className="w-full rounded-[12px] border border-white/10 bg-black/20 p-3 focus-within:border-white/25">
                    <PromptEditor
                      value={drafts[index] ?? ''}
                      onChange={(next) =>
                        setDrafts((prev) => ({ ...prev, [index]: next }))
                      }
                      placeholder={section.placeholder ?? ''}
                      ariaLabel={section.title}
                      minHeight={110}
                      className="text-[13px] text-[#edeef0]"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* generate footer */}
        <div className="px-4 pb-2">
          <button
            type="button"
            onClick={GENERATION_V2 ? () => void handleGenerate() : requireSignIn}
            disabled={GENERATION_V2 && (submitting || !wired)}
            style={{ background: 'linear-gradient(90deg,#a855f7,#ff3bcd)' }}
            className="flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-[14px] font-semibold text-white opacity-60 transition-opacity hover:opacity-80 disabled:cursor-not-allowed"
          >
            {GENERATION_V2 && submitting
              ? 'Generating…'
              : GENERATION_V2 && !wired
                ? 'Coming soon'
                : 'Generate'}
            <Sparkles size={16} />
          </button>
          {/* 未接线工具明说,而不是给个能点、点了扣分、产出错东西的按钮 */}
          {GENERATION_V2 && !wired && (
            <p className="mt-2 text-center text-[12px] text-white/40">
              该工具正在接入中，暂不可生成
            </p>
          )}
          {GENERATION_V2 && submitError && (
            <p
              role="alert"
              className="mt-2 text-center text-[12px] text-[#ff6b81]"
            >
              {submitError}
            </p>
          )}
        </div>

        {/* dock */}
        <div className="self-center pt-1 pb-3">
          <div className="flex items-center gap-1 rounded-full border border-white/[0.06] bg-[#101112] p-1">
            {DOCK_ENTRIES.map((entry) => {
              const Icon = entry.icon;

              if (entry.key === activeDockKey) {
                return (
                  <div
                    key={entry.key}
                    className="flex h-9 items-center gap-1.5 rounded-full bg-[#edeef0] px-3 text-[13px] font-semibold text-black"
                  >
                    <Icon size={15} />
                    {entry.label}
                  </div>
                );
              }

              return (
                <Link
                  key={entry.key}
                  href={entry.href}
                  aria-label={entry.label}
                  className="flex size-9 items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white"
                >
                  <Icon size={15} />
                </Link>
              );
            })}
          </div>
        </div>
      </div>

      {/* right pane */}
      <div className="min-w-0 flex-1 px-5 py-4">
        {/* toolbar */}
        <div className="flex items-center justify-between">
          <div className="flex gap-1.5">
            <button
              type="button"
              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[#edeef0] px-3 text-[13px] font-semibold text-[#111113]"
            >
              <LayoutGrid size={14} />
              Unsorted
              <ChevronDown size={12} />
            </button>
            {IDLE_PILLS.map((pill) => {
              const Icon = pill.icon;
              return (
                <button
                  key={pill.label}
                  type="button"
                  className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-[#edeef0] transition-colors hover:bg-white/10"
                >
                  <Icon size={14} />
                  {pill.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1">
            <div
              aria-hidden="true"
              className="relative h-1 w-16 rounded-full bg-white/15"
            >
              <div className="absolute top-1/2 right-1 size-3 -translate-y-1/2 rounded-full bg-white" />
            </div>
            <div className="mx-1.5 h-4 w-px bg-white/10" />
            {TOOLBAR_MEDIA_BUTTONS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  aria-label={item.label}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] transition-colors hover:bg-white/5"
                >
                  <Icon size={15} />
                </button>
              );
            })}
            <button
              type="button"
              className="flex h-7 cursor-pointer items-center rounded-[8px] bg-[#edeef0] px-2.5 text-[12px] font-semibold text-[#111113]"
            >
              All
            </button>
            {TOOLBAR_ACTION_BUTTONS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  aria-label={item.label}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] transition-colors hover:bg-white/5"
                >
                  <Icon size={15} />
                </button>
              );
            })}
          </div>
        </div>

        {/* generation status (轨C:仅 GENERATION_V2 且有任务时出现) */}
        {GENERATION_V2 && job.jobId && (
          <div
            data-testid="generation-status"
            className="mt-6 rounded-[14px] border border-white/[0.06] bg-[#101112] p-4"
          >
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-white">
                {job.status === 'completed'
                  ? '生成完成'
                  : job.status === 'failed'
                    ? '生成失败'
                    : job.status === 'generating'
                      ? '生成中…'
                      : '排队中…'}
              </span>
              <span className="text-[11px] text-[#9ba1a6]">
                {job.transport === 'sse'
                  ? '实时通道'
                  : job.transport === 'polling'
                    ? '轮询通道'
                    : '连接中'}
              </span>
            </div>
            {(job.status === 'pending' || job.status === 'generating') && (
              <div className="mt-3 grid grid-cols-3 gap-px">
                {Array.from({ length: 3 }, (_, cellIndex) => (
                  <div
                    key={cellIndex}
                    className="aspect-[4/3] animate-pulse bg-white/5"
                  />
                ))}
              </div>
            )}
            {job.status === 'completed' && (
              <div className="mt-3 space-y-2">
                {assets.loading && (
                  <div className="aspect-video animate-pulse rounded-[10px] bg-white/5" />
                )}
                {!assets.loading &&
                  assets.assets.map((asset) => (
                    <div key={asset.r2Key} className="space-y-1">
                      {asset.contentType.startsWith('video/') ? (
                        <video
                          src={asset.url}
                          controls
                          playsInline
                          preload="metadata"
                          className="w-full rounded-[10px] bg-black"
                        />
                      ) : (
                        // 产物尺寸由供应商决定,next/image 的 remotePatterns
                        // 对短时签名 URL 无收益,故用原生 img。
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={asset.url}
                          alt="生成结果"
                          className="w-full rounded-[10px] bg-black"
                        />
                      )}
                      <a
                        href={asset.url}
                        download
                        className="inline-block text-[11px] text-[#9ba1a6] underline-offset-2 hover:underline"
                      >
                        下载
                      </a>
                    </div>
                  ))}
                {/* 「完成但没有产物」是真异常,不能静默 —— 它意味着结算与
                    落盘不一致,值得用户看见并报给我们。 */}
                {!assets.loading &&
                  !assets.error &&
                  assets.assets.length === 0 && (
                    <div className="text-[12px] text-[#9ba1a6]">
                      已完成，但没有可显示的产物
                    </div>
                  )}
                {assets.error && (
                  <p role="alert" className="text-[12px] text-[#ff6b81]">
                    {assets.error}
                  </p>
                )}
              </div>
            )}
            {job.status === 'failed' && (
              <p className="mt-3 text-[12px] text-[#ff6b81]">
                {job.errorCode
                  ? `生成失败（${job.errorCode}），请调整后重试`
                  : '生成失败，请稍后重试'}
              </p>
            )}
          </div>
        )}

        {/* content */}
        <div className="mt-6 h-3 w-24 rounded bg-white/10" />
        <div className="mt-3 grid grid-cols-3 gap-px">
          {Array.from({ length: 6 }, (_, cellIndex) => (
            <div key={cellIndex} className="aspect-[4/3] bg-[#101112]" />
          ))}
        </div>
      </div>
    </div>
  );
}
