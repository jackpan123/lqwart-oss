'use client';

/**
 * Auto 模式(「Run to the end」)的缩略图砖(批⑤)。
 *
 * 确认卡,聊天里落的是一枚 96×96 的方砖 —— 出图前是深色底 + 居中一个小 logo
 * 的占位,出图后变成结果缩略图、点开预览;砖**不带标题**,标题在工序组那一行。
 * 进度画在砖里:小号进度环 + 秒数。
 *
 * ## 与 Ask 模式追单卡(ori-generation-card.tsx 的 GenerationTracker)的关系
 *
 * 同一条 job 订阅链路(`useGenerationJob`)、同一套终态语义(SUCCEEDED 却 0
 * 产物 = 失败),只是壳不同:那张是带标题与价钱的卡,这枚是裸砖。没有把两者
 * 合成一个组件 —— 追单卡的壳是「确认后原地变身」的一半,砖是另一种事件流
 * 里的东西,硬合会让两边都长出一堆 `variant` 分支。
 *
 * ## 两阶段:先有砖,后有 jobId
 *
 * 服务端只在下单**成功之后**才连发 `generation_starting`(砖)与
 * `generation_submitted`(jobId)—— 提交失败根本不出砖,退回的是确认卡。
 * 所以占位态只覆盖两条事件之间的空窗,以及 submitted 那条 payload 解析失败
 * 的异常;那一瞬画成 BrandMark 占位。
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Clock,
  Globe,
  Image as ImageIcon,
  Play,
  type LucideIcon,
} from 'lucide-react';

import { BrandMark } from '@/shared/blocks/common/brand-mark';
import { assetUrl, videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';
import { executionErrorCopy } from '@/shared/blocks/image-suite/execution-errors';
import { useAppContext } from '@/shared/contexts/app';
import type {
  OriGenerationMediaType,
  OriGenerationStartingBlock,
} from '@/shared/contracts/ori';
import {
  useGenerationJob,
  type GenerationJobView,
} from '@/shared/hooks/use-generation-job';

/*
 * 暗色主题下 CSS 变量的实读值:生成中绿 #1dda68、排队绿 #46fea5d4、
 * 环底轨 rgba(214,225,255,.2)。
 */
const GENERATING_GREEN = '#1dda68';
const QUEUED_GREEN = '#46fea5d4';
const RING_TRACK = 'rgba(214, 225, 255, 0.2)';

/**
 * 退化态(取不到帧 / 拼不出 URL)用的图标,按媒体类型分派。写成
 * `Record<OriGenerationMediaType, …>`:契约加一种产物时这里编译期红,而不是
 * 线上安静地给图片砖画一颗播放钮。
 */
const MEDIA_ICON: Record<OriGenerationMediaType, LucideIcon> = {
  image: ImageIcon,
  video: Play,
  audio: AudioLines,
  world: Globe,
};

/**
 * 圆角写死 `rounded-[8px]` 而不是 `rounded-lg`:本仓的 Tailwind 主题把
 */
const CELL_CLASS =
  'relative size-[96px] shrink-0 overflow-hidden rounded-[8px] border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f]';

/**
 * 小号进度环(24px):generation-cell.tsx 的 SpinnerRing 缩到砖能装下的尺寸。
 *
 * 弧长定死 1/4 圈、**不随进度增长**:后端不产进度值,画成进度条就是在编一个
 * 我们没有的数。秒数压在环心,11px 是这个尺寸下还能读的最小字号。
 */
function MiniRing({ seconds }: { seconds: number }): ReactElement {
  return (
    <div className="relative size-6">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="absolute inset-0 size-full"
      >
        <circle
          cx="12"
          cy="12"
          r="10"
          fill="none"
          stroke={RING_TRACK}
          strokeWidth="2"
        />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="absolute inset-0 size-full animate-spin"
      >
        {/* 周长 2π×10 ≈ 62.8:15.7 实 / 47.1 空 = 1/4 弧。 */}
        <circle
          cx="12"
          cy="12"
          r="10"
          fill="none"
          stroke={GENERATING_GREEN}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="15.7 47.1"
          transform="rotate(-90 12 12)"
        />
      </svg>
      {/* 秒表对读屏 aria-hidden:每秒变一次的数字会被逐秒重播。 */}
      <div
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center"
      >
        <span
          className="text-[11px] leading-none font-semibold tabular-nums"
          style={{ color: GENERATING_GREEN }}
        >
          {seconds}
        </span>
      </div>
    </div>
  );
}

function PlaceholderCell(): ReactElement {
  return (
    <div className={`${CELL_CLASS} flex items-center justify-center`}>
      <BrandMark size={22} className="text-white/30" />
    </div>
  );
}

/** 在途格:排队 = 静止时钟,生成中 = 转圈 + 秒数(与 LiveGenerationCell 同义)。 */
function PendingCell({
  queued,
  seconds,
}: {
  queued: boolean;
  seconds: number;
}): ReactElement {
  return (
    <div
      role="status"
      data-phase={queued ? 'queued' : 'generating'}
      className={`${CELL_CLASS} flex items-center justify-center`}
    >
      {queued ? (
        <span aria-hidden="true" style={{ color: QUEUED_GREEN }}>
          <Clock size={20} />
        </span>
      ) : (
        <MiniRing seconds={seconds} />
      )}
      <span className="sr-only">{queued ? 'Queued' : 'Generating'}</span>
    </div>
  );
}

/** 失败格:三角 + `Failed`;人话与「已退款」放在 title 里(砖太小写不下)。 */
function FailedCell({ errorCode }: { errorCode: string | null }): ReactElement {
  return (
    <div
      role="alert"
      title={`${executionErrorCopy(errorCode)} Credits refunded`}
      className={`${CELL_CLASS} flex flex-col items-center justify-center gap-1`}
    >
      <AlertTriangle size={18} className="text-[#f2b53c]" aria-hidden="true" />
      <span className="text-[11px] leading-none font-semibold text-[#ff6b81]">
        Failed
      </span>
    </div>
  );
}

/**
 * 结果格。视频**不摆 `<video>`**(一屏几个 `<video>` 会各自拉整段 mp4,
 * asset-url.ts 头注那次实锤),走边缘取帧 + 居中小播放圆钮;取帧端点只认
 * 自己账户下的源,拿不到帧就退图标砖。音频没有画面,一格居中波形图标。
 */
function ResultCell({
  url,
  mediaType,
}: {
  url: string;
  mediaType: OriGenerationMediaType;
}): ReactElement {
  const isVideo = mediaType === 'video';
  const frame = isVideo ? videoFrameUrl(url, 192) : url;
  const [broken, setBroken] = useState(isVideo && frame === url);
  const BrokenIcon = MEDIA_ICON[mediaType];

  if (mediaType === 'audio') {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label="Open generated audio"
        className={`${CELL_CLASS} flex items-center justify-center transition-opacity hover:opacity-85`}
      >
        <AudioLines size={22} className="text-[#b0b4ba]" aria-hidden="true" />
      </a>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className={`${CELL_CLASS} block transition-opacity hover:opacity-85`}
    >
      {broken ? (
        <span className="flex size-full items-center justify-center">
          <BrokenIcon size={16} className="text-[#8a9095]" aria-hidden="true" />
        </span>
      ) : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={frame}
            alt="Generated media"
            onError={() => setBroken(true)}
            className="absolute inset-0 block size-full object-cover"
          />
          {isVideo ? (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="flex size-7 items-center justify-center rounded-full bg-black/55 text-white">
                <Play size={12} />
              </span>
            </span>
          ) : null}
        </>
      )}
    </a>
  );
}

/** 有产物键却拼不出 URL(媒体域没配)—— 退成图标砖,不摆一张必然 404 的图。 */
function IconCell({
  mediaType,
}: {
  mediaType: OriGenerationMediaType;
}): ReactElement {
  const Icon = MEDIA_ICON[mediaType];
  return (
    <div
      title="Ready — find it in your assets."
      className={`${CELL_CLASS} flex items-center justify-center`}
    >
      <Icon size={18} className="text-[#8a9095]" aria-hidden="true" />
    </div>
  );
}

/**
 * 事件桥(批⑥):砖把「这条 job 在飞 / 结了」告诉宿主,右栏资产库据此摆
 * 在途格、结了刷新。两个回调都经 ref 转发 —— `useGenerationJob` 的 onSettled
 * 是边沿触发,闭包钉在首渲染的话宿主后来换掉的处理函数收不到。
 */
export interface OriGenerationBridge {
  /**
   * 只在**确定在飞**时调:砖等首帧真是 pending / generating(见 TrackedTiles
   * 里的判据),Ask 卡在确认受理那一刻(ori-generation-card.tsx)。挂载即报
   * 会把历史 job 当在飞塞给右栏,禁止。
   */
  onSubmitted?: (jobId: string, mediaType: OriGenerationMediaType) => void;
  /** 终态(completed / failed)恰一次。 */
  onSettled?: (jobId: string, view: GenerationJobView) => void;
  /**
   * 确认卡的三条宿主回调(批⑦)。卡自己不认识路由、不认识右栏、也拿不到
   * 数据环,这三件事都得经壳(ori-chat-shell.tsx)转手:
   * - `onChangeSettings`:点 `Change settings` —— 壳决定是在聊天列上盖表单
   *   面板(图片面)还是带参跳该工具页(其它媒体);**没接上时卡把钮置灰**,
   *   不摆一颗点了没反应的钮。
   * - `onConfirmed`:粉钮受理之后 —— 壳据此发那条右侧回执气泡
   *   (`Create image` / `Create 4 images`),让 agent 接一句。
   * - `onView`:已提交态那颗 `View` —— 壳把右栏切到 Current chat。
   */
  onChangeSettings?: (proposal: {
    proposalId: string;
    mediaType: OriGenerationMediaType;
    tool: string;
    model: string;
  }) => void;
  onConfirmed?: (confirmed: { proposalId: string; resumeText: string }) => void;
  onView?: (proposalId: string) => void;
  /**
   * 壳的在途表(只读)。已提交态的 `View` 在这一单还没结算时要置灰
   * 砖与右栏已各有一路订阅,卡再开一路就是同一 jobId 的第三条 SSE。
   */
  inFlightJobIds?: ReadonlySet<string>;
}

/** 有 jobId 之后的砖:订阅 job,按状态换格。 */
function TrackedTiles({
  jobId,
  mediaType,
  expectedCount,
  onSubmitted,
  onSettled,
}: {
  jobId: string;
  mediaType: OriGenerationMediaType;
  expectedCount: number;
} & OriGenerationBridge): ReactElement {
  const { refreshCredits } = useAppContext();
  const [settled, setSettled] = useState<GenerationJobView | null>(null);
  /* 回调经 ref 转发,且在 effect 里同步(渲染期不碰 ref,与 use-generation-job 同款)。 */
  const onSubmittedRef = useRef(onSubmitted);
  const onSettledRef = useRef(onSettled);
  useEffect(() => {
    onSubmittedRef.current = onSubmitted;
    onSettledRef.current = onSettled;
  }, [onSubmitted, onSettled]);

  const job = useGenerationJob(jobId, {
    onSettled: (view) => {
      setSettled(view);
      /* 结算价与受理时的预扣可能不同(按秒计费),终态再对一次账 —— 不刷的话
         顶栏芯片会一直显示旧余额。 */
      void refreshCredits?.();
      onSettledRef.current?.(jobId, view);
    },
  });

  /*
   * 「在飞」只在**第一帧真是 pending / generating** 时上报,不在挂载时上报:
   * 砖是历史事件,刷新页面 / 切回会话时早已完成的砖也会重挂,挂载即上报会让
   * 右栏为每条旧 job 闪一格「Generating」再立刻撤掉、还白刷一次资产库。
   * 首帧未到前 hook 一律按 pending 呈现(state 为 null),所以要等 state 落地。
   */
  const announcedRef = useRef(false);
  useEffect(() => {
    if (announcedRef.current || job.state === null) return;
    if (job.status !== 'pending' && job.status !== 'generating') return;
    announcedRef.current = true;
    onSubmittedRef.current?.(jobId, mediaType);
  }, [job.state, job.status, jobId, mediaType]);

  /*
   * 秒表从砖挂上去那一刻起算,不是从下单那一刻:砖是历史事件,刷新页面后
   * 服务端时间戳可对,编一个「真实耗时」只会更错。
   */
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (settled) return;
    const timer = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [settled]);

  if (!settled) {
    const queued = job.status === 'pending';
    return (
      <>
        {Array.from({ length: expectedCount }, (_, i) => (
          <PendingCell key={i} queued={queued} seconds={elapsed} />
        ))}
      </>
    );
  }

  /* 成功却一件产物都没有,对用户就是失败 —— 别摆一格空砖。 */
  const failed =
    settled.status === 'failed' ||
    (settled.status === 'completed' && settled.assetRefs.length === 0);
  if (failed) return <FailedCell errorCode={settled.errorCode} />;

  return (
    <>
      {settled.assetRefs.map((ref) => {
        const url = assetUrl(ref);
        return url ? (
          <ResultCell key={ref} url={url} mediaType={mediaType} />
        ) : (
          <IconCell key={ref} mediaType={mediaType} />
        );
      })}
    </>
  );
}

export function OriGenerationTile({
  block,
  jobId,
  onSubmitted,
  onSettled,
}: {
  block: OriGenerationStartingBlock;
  /** 缺席 = 提交事件还没到(或提交失败退回了确认卡),画占位。 */
  jobId?: string;
} & OriGenerationBridge): ReactElement {
  return (
    <div className="mt-4 flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-1">
        {jobId ? (
          <TrackedTiles
            jobId={jobId}
            mediaType={block.mediaType}
            expectedCount={block.expectedCount}
            onSubmitted={onSubmitted}
            onSettled={onSettled}
          />
        ) : (
          <PlaceholderCell />
        )}
      </div>
    </div>
  );
}
