'use client';

/**
 * 我们此前把导出状态**塞进顶栏行内**:失败是一行红字 `Export failed`,完成
 * 是一颗常驻的 `Download` 钮 —— 既挤顶栏,又没有进度感(点了 Export 之后
 * 标题 + 进度条,完成后变成「点这里重下」,右侧 X 只关卡片、不撤单。
 *
 *   容器 "pointer-events-none absolute inset-x-0 top-full z-40 flex justify-end px-4"
 *        + animate-in fade-in-0 slide-in-from-top-3(duration-300 ease-in-out)
 *   卡框 "pointer-events-auto w-full max-w-[378px] min-w-0 rounded-2xl p-1
 *        bg-[rgba(252,2,165,0.19)] shadow-[0_9px_64px_rgba(0,0,0,0.45)]"
 *   卡   "flex w-full items-center gap-3 rounded-xl bg-white p-3"
 *   进度 "h-full rounded-[100px] bg-[linear-gradient(90deg,#FBDAF2_2.02%,#FF3DCC_97.13%)]
 *        transition-[width] duration-500 ease-out",公式 1-exp(-(now-startedAt)/est)
 *
 * 定位说明:本卡故意用 `absolute inset-x-0 top-full`,而**包裹它的 Export 钮
 * 那层不带 position** —— 于是包含块正是 tab 栏根(`director-tab-bar` 那层是
 *
 * done 态多一颗我们自加的 `Copy caption`(2026-10-12 微短剧发行流:复制
 */
import { useEffect, useState } from 'react';
import { Copy, X } from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@/shared/lib/utils';

import { useDirectorStudioT } from './director-studio-i18n';

/** 进度估时:分辨率越高越慢(纯观感用,真进度后端没有回传)。 */
const ESTIMATE_MS: Record<string, number> = {
  '480p': 45_000,
  '720p': 75_000,
  '768p': 82_000,
  '1080p': 120_000,
};

export function DirectorExportStatusCard({
  status,
  resolution,
  isRoughCut,
  startedAt,
  thumbnailUrl,
  errorMessage,
  caption,
  onRetryDownload,
  onPlaybackReview,
  onDismiss,
}: {
  status: 'queued' | 'running' | 'done' | 'failed';
  resolution: string;
  isRoughCut?: boolean;
  startedAt: number;
  thumbnailUrl?: string | null;
  errorMessage?: string | null;
  /** 微短剧发布建议文案;null = 标题还没拉到,Copy caption 暂不出现。 */
  caption?: string | null;
  onRetryDownload?: () => void;
  onPlaybackReview?: () => void;
  onDismiss: () => void;
}) {
  const t = useDirectorStudioT();
  const running = status === 'queued' || status === 'running';
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [running]);

  const estimate = Math.max(1000, ESTIMATE_MS[resolution] ?? 75_000);
  const ratio = running
    ? 1 - Math.exp(-Math.max(0, now - startedAt) / estimate)
    : 1;

  return (
    <div
      data-testid="export-status-overlay"
      className={cn(
        'pointer-events-none absolute inset-x-0 top-full z-40 flex justify-end px-4',
        'animate-in fade-in-0 slide-in-from-top-3 duration-300 ease-in-out',
        'motion-reduce:animate-none'
      )}
    >
      <div
        className={cn(
          'pointer-events-auto w-full max-w-[378px] min-w-0 rounded-2xl p-1',
          'bg-[rgba(252,2,165,0.19)] shadow-[0_9px_64px_rgba(0,0,0,0.45)]'
        )}
      >
        <div className="flex w-full items-center gap-3 rounded-xl bg-white p-3">
          <span className="relative size-10 shrink-0 overflow-hidden rounded-[4px] bg-[#f1f2f4]">
            {thumbnailUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={thumbnailUrl}
                alt=""
                className="absolute inset-0 size-full object-cover"
              />
            ) : null}
          </span>

          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] leading-5 font-semibold text-[#0c0d0e]">
              {status === 'failed'
                ? t('exportStatus.failed')
                : running
                  ? t('exportStatus.running')
                  : isRoughCut
                    ? t('exportStatus.roughCut')
                    : t('exportStatus.done')}
            </p>
            {status === 'failed' ? (
              <p className="truncate text-[12px] leading-4 text-[#8b8d98]">
                {errorMessage || t('exportStatus.error')}
              </p>
            ) : running ? (
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-[100px] bg-[#eceef1]">
                <div
                  className="h-full rounded-[100px] bg-[linear-gradient(90deg,#FBDAF2_2.02%,#FF3DCC_97.13%)] transition-[width] duration-500 ease-out"
                  style={{ width: `${Math.round(ratio * 100)}%` }}
                />
              </div>
            ) : (
              <>
                <p className="truncate text-[12px] leading-4 text-[#8b8d98]">
                  {t('exportStatus.downloadHint')}{' '}
                  <button
                    type="button"
                    onClick={onRetryDownload}
                    className="cursor-pointer font-semibold text-[#fb23c2] underline underline-offset-2"
                  >
                    {t('exportStatus.download')}
                  </button>
                </p>
                {onPlaybackReview ? (
                  <button
                    type="button"
                    onClick={onPlaybackReview}
                    className="mt-1.5 rounded-md border border-black/[0.08] px-2 py-1 text-[11px] font-semibold text-[#0c0d0e] hover:bg-black/[0.06]"
                  >
                    {t('editor.qualityReview')}
                  </button>
                ) : null}
                {caption ? (
                  <button
                    type="button"
                    data-testid="copy-caption"
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(caption)
                        .then(() => toast.success(t('exportStatus.copied')))
                        .catch(() => toast.error(t('exportStatus.copyFailed')));
                    }}
                    className="mt-1.5 flex cursor-pointer items-center gap-1 rounded-md border border-black/[0.08] px-2 py-1 text-[11px] leading-4 font-semibold text-[#0c0d0e] transition-colors hover:bg-black/[0.06]"
                  >
                    <Copy size={11} />
                    {t('exportStatus.copyCaption')}
                  </button>
                ) : null}
              </>
            )}
          </div>

          <button
            type="button"
            aria-label={t('exportStatus.dismiss')}
            onClick={onDismiss}
            className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#8b8d98] transition-colors hover:bg-black/[0.06] hover:text-[#0c0d0e]"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
