'use client';

import { useEffect, useRef, useState } from 'react';
import { Clock, TriangleAlert, X, Zap } from 'lucide-react';

import {
  useGenerationJob,
  type GenerationJobView,
} from '@/shared/hooks/use-generation-job';

/*
 * 截图取色):
 *   --color-text-icon-brand-secondary-default        → #1dda68  (Generating)
 *   --color-text-icon-success-default                → #46fea5d4(Queued)
 *   --color-background-container-panel-surface-raised→ #1b1d1f  (占位卡底)
 */
const GENERATING_GREEN = '#1dda68';
const QUEUED_GREEN = '#46fea5d4';
const CELL_BG = '#1b1d1f';
const RING_TRACK = 'rgba(214, 225, 255, 0.2)';

/**
 * 超时提示(LQW-173):本地计时过了「预估 × 1.75」还没终态就说一声。
 * 后端不产 eta(RECONCILING 也映射成 generating),用户只看到一直转圈,
 * 分不清是慢还是挂了。预估值由调用方传入,组件里不按 suite 分叉。
 */
export const SLOW_FACTOR = 1.75;
const DEFAULT_ESTIMATED_SECONDS = 60;
export const SLOW_CELL_HINT =
  "Taking longer than usual. Safe to leave — it'll land in your library.";

/**
 * 弧挂 `animate-spin` 匀速转,秒表数字压在圆心。
 *
 * 为 `31.4 94.2`(周长 2π×20 ≈ 125.6,即 1/4 实、3/4 空),而我们后端也确实
 * 不产进度值(`use-generation-job` 的 `progress` 在 W2 恒 undefined)——
 * 画成进度条就是在编一个我们没有的数,转到 90% 卡住比不转更伤。
 */
function SpinnerRing({ seconds }: { seconds: number }) {
  return (
    <div className="relative size-12">
      <svg
        aria-hidden="true"
        viewBox="0 0 48 48"
        className="absolute inset-0 size-full"
      >
        <circle
          cx="24"
          cy="24"
          r="20"
          fill="none"
          stroke={RING_TRACK}
          strokeWidth="4"
        />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 48 48"
        className="absolute inset-0 size-full animate-spin"
      >
        <circle
          cx="24"
          cy="24"
          r="20"
          fill="none"
          stroke={GENERATING_GREEN}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray="31.4 94.2"
          transform="rotate(-90 24 24)"
        />
      </svg>
      {/*
        秒表对屏幕阅读器 aria-hidden:整格是 role="status",数字每秒一变会让
        读屏软件每秒重播一遍。状态词与模型名才是要播的内容。
      */}
      <div
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center"
      >
        <span
          className="text-[11px] leading-4 font-semibold"
          style={{ color: GENERATING_GREEN }}
        >
          {seconds}s
        </span>
      </div>
    </div>
  );
}

/**
 * + ⚡Generating,完成后原位被真资产卡取代)。一次 multi-model 提交最多 4 个
 * job,每个 job 一个实例 —— useGenerationJob 按 jobId 订阅,天然一格一订阅。
 *
 * 后端不产 progress/eta,用户能拿到的只有「排上了没」与「转了多久」两件事,
 * 两态若共用同一个静止圆圈,这两件事就都读不出来了。
 *
 * 终态处理在父层(workbench):completed → 移除本格 + 刷资产库(新产物以
 * 完整资产卡出现,带菜单/详情/收藏,而不是一张裸 img);failed → 父层把本格
 * 换成 FailedGenerationCell(本组件随之卸载,订阅停止)。
 */
export function LiveGenerationCell({
  jobId,
  modelName,
  showModelName = true,
  estimatedSeconds = DEFAULT_ESTIMATED_SECONDS,
  onSettled,
}: {
  jobId: string;
  modelName: string;
  /**
   * 这类单的典型耗时(秒)。本地计时 ≥ 它 × 1.75 仍在途就出超时提示。
   * 缺省 60;由调用方按自己的产物类型传。
   */
  estimatedSeconds?: number;
  /**
   * Generating / Queued)。缺省 = 摆(图片面现行为)。
   */
  showModelName?: boolean;
  onSettled: (jobId: string, view: GenerationJobView) => void;
}) {
  // 回调经 ref 转发:useGenerationJob 的 onSettled 是边沿触发,闭包若钉在
  // 首渲染,父层 setState 更新后的处理函数就收不到了。
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  const job = useGenerationJob(jobId, {
    onSettled: (view) => onSettledRef.current(jobId, view),
  });

  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsed((prev) => prev + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const queued = job.status === 'pending';
  // 复用上面每秒 +1 的 elapsed,不另起计时器;计时从挂载起算(含排队)。
  const slow = elapsed >= estimatedSeconds * SLOW_FACTOR;
  const accent = queued ? QUEUED_GREEN : GENERATING_GREEN;

  return (
    <div
      role="status"
      data-testid="generation-cell"
      data-phase={queued ? 'queued' : 'generating'}
      className="flex h-full w-full flex-col items-center justify-center gap-2.5"
      style={{ backgroundColor: CELL_BG }}
    >
      {queued ? (
        <span
          aria-hidden="true"
          className="flex size-8 items-center justify-center"
          style={{ color: QUEUED_GREEN }}
        >
          <Clock size={24} />
        </span>
      ) : (
        <SpinnerRing seconds={elapsed} />
      )}
      <div className="flex max-w-full flex-col items-center gap-0.5">
        <span
          className="flex items-center justify-center gap-0.5 text-[13px] leading-5 font-semibold"
          style={{ color: accent }}
        >
          {queued ? null : <Zap size={13.5} aria-hidden="true" />}
          {queued ? 'Queued' : 'Generating'}
        </span>
        {showModelName ? (
          <span className="max-w-full truncate px-2 text-[11px] text-[#9ba1a6]">
            {modelName}
          </span>
        ) : null}
        {slow ? (
          <span
            data-testid="generation-cell-slow"
            className="max-w-full px-3 pt-0.5 text-center text-[11px] leading-snug text-[#9ba1a6]"
          >
            {SLOW_CELL_HINT}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 失败格:错误人话 + 手动关闭(不自动消失 —— 用户得看到哪个模型为什么败)。
 *
 * 1. 标题此前是**中文**「生成失败」,而全站其余文案都是英文 —— 一个中文词
 * 2. 补一行 `Credits refunded`。我们本来就退(失败单的积分预留是 RELEASED,
 *    一次,而此前唯一的出口是关掉这张卡、把表单重填一遍。
 */
export function FailedGenerationCell({
  modelName,
  message,
  onDismiss,
  onRetry,
}: {
  modelName: string;
  message: string;
  onDismiss: () => void;
  /** 给了才渲染 `Recreate`;没有重试通道的调用点不该摆一颗点了没用的钮。 */
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      data-testid="generation-cell-failed"
      className="relative flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#1a1113] px-3 text-center"
    >
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="absolute top-1.5 right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
      >
        <X size={13} />
      </button>
      <TriangleAlert size={18} className="text-[#f2b53c]" aria-hidden />
      <span className="text-[12px] font-semibold text-[#ff6b81]">
        Generation failed
      </span>
      <span className="line-clamp-3 text-[11px] leading-snug text-[#c9877e]">
        {message}
      </span>
      {/* 失败即退,这一行就是把已经发生的事说出来。 */}
      <span className="text-[11px] text-[#9ba1a6]">Credits refunded</span>
      <span className="max-w-full truncate text-[11px] text-[#696e77]">
        {modelName}
      </span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 flex h-7 cursor-pointer items-center rounded-[8px] bg-[#ddeaf8]/[0.08] px-3 text-[12px] font-medium text-[#edeef0] transition-colors hover:bg-[#ddeaf8]/[0.14]"
        >
          Recreate
        </button>
      )}
    </div>
  );
}
