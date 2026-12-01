'use client';

/**
 * 候选画廊 —— Describe / Build 提交后的「Select a version to set as your
 * 三动作 More like this / ✎ 编辑 / Set as Character + 底部编辑条 + 点卡
 * 全屏预览)。
 *
 * 生成走 create-image 的统一提交总线(formId = `create-image:{canonicalId}`),
 * 追单用 useGenerationJob;完成后 assetRefs(r2Key)经 assetUrl 拼公开域 URL
 * 直接展示 —— 这些 URL 是永久的(媒体域 公开桶),选中一张
 * 「Set as Character」时可以放心存进实体 refs,不存在签名过期问题。
 *
 * `w({generateResourceIds:[...旧, ...新]})`,旧候选一直在。所以这里把
 * 「单值 activeJobId」改成 jobs 数组:每单一个 JobTracker(useGenerationJob
 * 是单 job hook,数组长度可变没法在一个组件里循环调),把状态回报进
 * More like this 固定 4 张(image-variation 的 imageCounts:4)、✎ Apply
 * 固定 1 张(refine 的 imageCounts:1),价签随之 credits×4 / credits×1。
 *
 * (Generation Error / Credits refunded),成功与失败可以同屏并存。
 *
 * character」+ Apply):以选中图作 i2i 参考、编辑指令作 prompt再提交一单。
 * hover 不压暗别的卡)。
 *
 * 定稿三元组(Name + Voice + Background Story)在 FinalizeDialog 里收,
 * POST /api/creative-entities 建实体;建成不再跳库页,切庆祝页
 */
import { useEffect, useState } from 'react';
import Image from 'next/image';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pencil,
  Plus,
  TriangleAlert,
  X,
  Zap,
} from 'lucide-react';

import { VoiceSelectDialog } from '@/shared/blocks/audio-suite/voice-select-dialog';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  CreativeEntity,
  type CharacterCreationSource,
} from '@/shared/contracts/creative-entities';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { useGenerationJob } from '@/shared/hooks/use-generation-job';
import { cn } from '@/shared/lib/utils';

import { SpotlightCelebration } from './spotlight-celebration';
import { submitCandidates, submitErrorMessage } from './submit-candidates';

const EntityEnvelope = itemEnvelope(CreativeEntity);

const MORE_LIKE_THIS_COUNT = 4;
const EDIT_APPLY_COUNT = 1;

export interface CandidateSeed {
  /** 生成用的模型(More like this / 编辑条沿用同一模型再提交)。 */
  canonicalId: string;
  /** 原始生成 prompt(More like this 沿用,加参考图)。 */
  prompt: string;
  count: number;
  /** 模型单价(More like this ✦=credits×4,Apply ✦=credits×1)。 */
  credits: number;
  /** Build 的 Nano Banana Pro 对位请求使用 2K。 */
  resolutionTier?: '2k';
  /** 最终 createCharacter 保存的创建来源。 */
  source:
    | Extract<CharacterCreationSource, { flowType: 'form' }>
    | Pick<
        Extract<CharacterCreationSource, { flowType: 'description' }>,
        'flowType' | 'shortDescription'
      >;
}

interface JobSlot {
  jobId: string;
  /** 这一单提交的张数(骨架格数;完成后以实际产物数为准)。 */
  count: number;
}

interface JobView {
  status: 'pending' | 'generating' | 'completed' | 'failed' | 'idle';
  urls: string[];
}

/**
 * 单 job 的状态跟踪器:useGenerationJob 是单 job hook,jobs 数组长度可变,
 * 只能一单挂一个空渲染组件把视图回报给宿主(网格由宿主统一平铺)。
 */
function JobTracker({
  jobId,
  onView,
}: {
  jobId: string;
  onView: (jobId: string, view: JobView) => void;
}) {
  const job = useGenerationJob(jobId);
  const urls = job.assetRefs
    .map((ref) => assetUrl(ref))
    .filter((url): url is string => Boolean(url));
  const signature = `${job.status}:${urls.join('|')}`;
  useEffect(() => {
    onView(jobId, { status: job.status, urls });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- signature 已覆盖 status+urls
  }, [jobId, signature]);
  return null;
}

type Cell =
  | { kind: 'image'; url: string }
  | { kind: 'pending' }
  | { kind: 'error' };

export function CandidateGallery({
  jobId,
  count,
  seed,
  onBack,
}: {
  jobId: string;
  /** 首单提交的张数。 */
  count: number;
  /** More like this / 编辑条的再提交配方。宿主渲染本组件时应带 key={jobId}。 */
  seed: CandidateSeed;
  /** 生成失败/想改参数时回到表单。 */
  onBack: () => void;
}) {
  /*
   * jobs:本画廊里的全部生成单(首单 + More like this / Apply 追加的)。
   * 宿主换首单时用 key={jobId} 重挂本组件(React 同位复用实例,state 不会
   * 自己跟着 props 变)。
   */
  const [jobs, setJobs] = useState<JobSlot[]>([{ jobId, count }]);
  const [viewsByJob, setViewsByJob] = useState<Record<string, JobView>>({});
  const [resubmitBusy, setResubmitBusy] = useState(false);
  const [resubmitError, setResubmitError] = useState<string | null>(null);
  const [finalizing, setFinalizing] = useState<string | null>(null);
  /** 编辑条的目标图(✎ 点开;null = 编辑条收起)。 */
  const [editing, setEditing] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');
  /** 全屏预览(点卡打开;记当前下标)。 */
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  /** 建成的角色实体 → 切庆祝页。 */
  const [created, setCreated] = useState<CreativeEntity | null>(null);

  const onJobView = (id: string, view: JobView) =>
    setViewsByJob((prev) => ({ ...prev, [id]: view }));

  /*
   * 网格 = 各单格子按提交顺序平铺:完成 → 产物图;完成但没产物/失败 →
   * 按提交张数铺错误卡;进行中 → 按提交张数铺生成占位卡。
   */
  const cells: Cell[] = jobs.flatMap(({ jobId: id, count: jobCount }) => {
    const view = viewsByJob[id];
    const status = view?.status ?? 'pending';
    if (status === 'completed' && (view?.urls.length ?? 0) > 0) {
      return view!.urls.map((url) => ({ kind: 'image', url }) as Cell);
    }
    if (status === 'failed' || status === 'completed') {
      return Array.from(
        { length: jobCount },
        () => ({ kind: 'error' }) as Cell
      );
    }
    return Array.from(
      { length: jobCount },
      () => ({ kind: 'pending' }) as Cell
    );
  });
  const urls = cells
    .filter(
      (cell): cell is Extract<Cell, { kind: 'image' }> => cell.kind === 'image'
    )
    .map((cell) => cell.url);

  const moreCredits = seed.credits * MORE_LIKE_THIS_COUNT;
  const editCredits = seed.credits * EDIT_APPLY_COUNT;
  const finalCharacterSource: CharacterCreationSource | undefined = finalizing
    ? seed.source.flowType === 'description'
      ? {
          flowType: 'description',
          shortDescription: seed.source.shortDescription,
          generatedVisuals: urls,
          selectedVisual: finalizing,
        }
      : seed.source
    : undefined;

  const resubmit = async (input: {
    prompt: string;
    ref: string;
    count: number;
  }) => {
    if (resubmitBusy) return false;
    setResubmitBusy(true);
    setResubmitError(null);
    const result = await submitCandidates({
      canonicalId: seed.canonicalId,
      prompt: input.prompt,
      count: input.count,
      refs: [input.ref],
      resolutionTier: seed.resolutionTier,
    });
    setResubmitBusy(false);
    if ('jobId' in result) {
      setJobs((prev) => [...prev, { jobId: result.jobId, count: input.count }]);
      return true;
    }
    setResubmitError(submitErrorMessage(result.errorCode));
    return false;
  };

  /** More like this:以这张为参考(i2i)同 prompt 固定 4 张追加一单。 */
  const moreLikeThis = (url: string) =>
    void resubmit({
      prompt: seed.prompt,
      ref: url,
      count: MORE_LIKE_THIS_COUNT,
    });

  /** 编辑条 Apply:编辑指令作 prompt,选中图作参考,固定 1 张追加一单。 */
  const applyEdit = async () => {
    if (!editing || !instruction.trim()) return;
    const ok = await resubmit({
      prompt: instruction.trim(),
      ref: editing,
      count: EDIT_APPLY_COUNT,
    });
    if (ok) {
      setEditing(null);
      setInstruction('');
    }
  };

  if (created) {
    return (
      <SpotlightCelebration
        entity={created}
        onBackToResults={() => setCreated(null)}
      />
    );
  }

  return (
    <div className="flex w-full flex-col items-center">
      {jobs.map(({ jobId: id }) => (
        <JobTracker key={id} jobId={id} onView={onJobView} />
      ))}

      <h2 className="font-display text-center text-[26px] font-bold text-white">
        Select a version to set as your character
      </h2>
      <p className="mt-1.5 text-center text-[12px] text-[#9ba1a6]">
        All creations are saved to your generation history
      </p>

      <div className="mt-6 flex w-full items-center gap-2.5">
        <button
          type="button"
          aria-label="Back"
          onClick={onBack}
          className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14]"
        >
          <ChevronLeft size={15} />
        </button>
        <span className="text-[14px] font-bold text-white">Back</span>
      </div>

      <div className="mt-4 grid w-full grid-cols-4 gap-4 max-lg:grid-cols-2">
        {cells.map((cell, index) =>
          cell.kind === 'image' ? (
            <div
              key={`${cell.url}:${index}`}
              data-testid="character-candidate"
              role="button"
              tabIndex={0}
              onClick={() => setLightboxIndex(urls.indexOf(cell.url))}
              onKeyDown={(event) => {
                if (event.key === 'Enter')
                  setLightboxIndex(urls.indexOf(cell.url));
              }}
              className={cn(
                'group relative w-full cursor-pointer overflow-hidden rounded-[16px] bg-[#141516] transition-opacity duration-200',
                editing &&
                  editing !== cell.url &&
                  'pointer-events-none opacity-30'
              )}
              style={{ aspectRatio: '2 / 3' }}
            >
              <Image
                src={cell.url}
                alt={`Candidate ${index + 1}`}
                fill
                unoptimized
                sizes="(max-width: 1024px) 50vw, 25vw"
                className="object-cover"
              />
              <span className="absolute inset-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                <span className="absolute top-3 right-3 flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="character-candidate-more"
                    disabled={resubmitBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      moreLikeThis(cell.url);
                    }}
                    className="flex h-8 cursor-pointer items-center gap-1 rounded-[8px] bg-[#1b1d1f]/90 px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[#1b1d1f] disabled:cursor-default disabled:opacity-60"
                  >
                    {resubmitBusy && (
                      <Loader2 size={11} className="animate-spin" />
                    )}
                    More like this ✦{moreCredits}
                  </button>
                  <button
                    type="button"
                    aria-label="Edit this candidate"
                    data-testid="character-candidate-edit"
                    onClick={(event) => {
                      event.stopPropagation();
                      setEditing(cell.url);
                    }}
                    className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] bg-[#1b1d1f]/90 text-white transition-colors hover:bg-[#1b1d1f]"
                  >
                    <Pencil size={13} />
                  </button>
                </span>
                <button
                  type="button"
                  data-testid="character-candidate-set"
                  onClick={(event) => {
                    event.stopPropagation();
                    setFinalizing(cell.url);
                  }}
                  className="absolute inset-x-2.5 bottom-2.5 h-9 cursor-pointer rounded-[8px] bg-[#fb23c2] text-[13px] font-semibold text-white transition-all hover:brightness-110"
                >
                  Set as Character
                </button>
              </span>
            </div>
          ) : cell.kind === 'error' ? (
            <div
              key={index}
              data-testid="character-candidate-error"
              className="flex w-full flex-col items-center justify-center gap-2 rounded-[16px] bg-[#141516]"
              style={{ aspectRatio: '2 / 3' }}
            >
              <TriangleAlert size={32} className="text-[#ff6b81]" />
              <span className="text-[13px] font-semibold text-white">
                Generation Error
              </span>
              <span className="text-[12px] text-[#9ba1a6]">
                Credits refunded
              </span>
            </div>
          ) : (
            /* 生成中占位卡:粉描边 + 外发光 + 品红渐变底 + ⚡Generating…*/
            <div
              key={index}
              data-testid="character-candidate"
              className="relative w-full overflow-hidden rounded-[16px] border-2 border-[#fb23c2] shadow-[0_0_28px_rgba(251,35,194,0.45)]"
              style={{
                aspectRatio: '2 / 3',
                backgroundImage:
                  'radial-gradient(120% 100% at 62% 0%, #d81fb0 0%, #6d1356 46%, #2a0c22 100%)',
              }}
            >
              <span className="absolute inset-0 flex items-center justify-center gap-1 text-[12px] font-semibold text-[#ff5fd6]">
                <Zap size={12} fill="currentColor" />
                Generating...
              </span>
            </div>
          )
        )}
      </div>

      {resubmitError && (
        <p aria-live="polite" className="mt-3 text-[12px] text-[#ff6b81]">
          {resubmitError}
        </p>
      )}

      {/* 底部编辑条(✎ 点开):缩略图 + 指令 input + Apply + 独立 ✕。
          fixed 挂视口底 —— 宿主是普通 fixed 全屏层(无 transform),不会被
          收进祖先坐标系;Radix 弹窗里才有那个坑。 */}
      {editing && (
        <div
          data-testid="character-edit-bar"
          className="fixed bottom-6 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2"
        >
          <div className="flex items-center gap-2.5 rounded-[14px] border border-white/[0.08] bg-[#1e2022] p-2 shadow-[0_8px_40px_rgba(0,0,0,0.55)]">
            <span className="relative size-9 shrink-0 overflow-hidden rounded-[8px] bg-black">
              <Image
                src={editing}
                alt=""
                fill
                unoptimized
                sizes="36px"
                className="object-cover"
              />
            </span>
            <input
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void applyEdit();
              }}
              placeholder="Describe how you'd like to edit the character"
              aria-label="Edit instruction"
              data-testid="character-edit-instruction"
              className="w-[300px] bg-transparent text-[13px] text-[#edeef0] outline-none placeholder:text-[#5c6166]"
            />
            <button
              type="button"
              data-testid="character-edit-apply"
              disabled={resubmitBusy || !instruction.trim()}
              onClick={() => void applyEdit()}
              className="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-[10px] bg-white/[0.08] px-3.5 text-[13px] font-semibold text-white transition-colors hover:bg-white/[0.14] disabled:cursor-default disabled:opacity-50"
            >
              {resubmitBusy && <Loader2 size={13} className="animate-spin" />}
              Apply ✦{editCredits}
            </button>
          </div>
          <button
            type="button"
            aria-label="Close edit bar"
            onClick={() => {
              setEditing(null);
              setInstruction('');
            }}
            className="flex size-[52px] cursor-pointer items-center justify-center rounded-[14px] border border-white/[0.08] bg-[#1e2022] text-white transition-colors hover:bg-white/[0.08]"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {lightboxIndex !== null && urls[lightboxIndex] && (
        <CandidateLightbox
          urls={urls}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          moreCredits={moreCredits}
          busy={resubmitBusy}
          onMoreLikeThis={(url) => moreLikeThis(url)}
          onEdit={(url) => {
            setLightboxIndex(null);
            setEditing(url);
          }}
          onSetCharacter={(url) => {
            setLightboxIndex(null);
            setFinalizing(url);
          }}
        />
      )}

      <FinalizeDialog
        imageUrl={finalizing}
        characterSource={finalCharacterSource}
        onOpenChange={(open) => {
          if (!open) setFinalizing(null);
        }}
        onCreated={(entity) => {
          setFinalizing(null);
          setEditing(null);
          setCreated(entity);
        }}
      />
    </div>
  );
}

/**
 * backdrop-blur 遮罩,左右圆角方钮翻页,ArrowLeft/ArrowRight/Escape 键,
 * 图内底部 More like this / ✎,图下通宽 Set as Character。
 */
function CandidateLightbox({
  urls,
  index,
  onIndexChange,
  onClose,
  moreCredits,
  busy,
  onMoreLikeThis,
  onEdit,
  onSetCharacter,
}: {
  urls: string[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  moreCredits: number;
  busy: boolean;
  onMoreLikeThis: (url: string) => void;
  onEdit: (url: string) => void;
  onSetCharacter: (url: string) => void;
}) {
  const url = urls[index];
  const prev = () => onIndexChange((index - 1 + urls.length) % urls.length);
  const next = () => onIndexChange((index + 1) % urls.length);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft')
        onIndexChange((index - 1 + urls.length) % urls.length);
      else if (event.key === 'ArrowRight')
        onIndexChange((index + 1) % urls.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, urls.length, onClose, onIndexChange]);

  return (
    <div
      data-testid="character-candidate-lightbox"
      className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-black/70 backdrop-blur-[20px]"
      onClick={onClose}
    >
      <button
        type="button"
        aria-label="Close preview"
        onClick={onClose}
        className="absolute top-4 right-5 flex size-10 cursor-pointer items-center justify-center rounded-[10px] bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14]"
      >
        <X size={16} />
      </button>

      <div
        className="flex items-center gap-4"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          aria-label="Previous"
          disabled={urls.length < 2}
          onClick={prev}
          className="flex size-10 cursor-pointer items-center justify-center rounded-[10px] bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14] disabled:cursor-default disabled:opacity-35"
        >
          <ChevronLeft size={18} />
        </button>

        <div className="flex flex-col">
          <div
            className="relative h-[min(72vh,780px)] overflow-hidden rounded-[16px] bg-[#141516]"
            style={{ aspectRatio: '2 / 3' }}
          >
            <Image
              src={url}
              alt={`Candidate ${index + 1}`}
              fill
              unoptimized
              sizes="60vh"
              className="object-cover"
            />
            <span className="absolute inset-x-3 bottom-3 flex items-center justify-center gap-1.5">
              <button
                type="button"
                data-testid="character-lightbox-more"
                disabled={busy}
                onClick={() => onMoreLikeThis(url)}
                className="flex h-8 cursor-pointer items-center gap-1 rounded-[8px] bg-[#1b1d1f]/90 px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[#1b1d1f] disabled:cursor-default disabled:opacity-60"
              >
                {busy && <Loader2 size={11} className="animate-spin" />}
                More like this ✦{moreCredits}
              </button>
              <button
                type="button"
                aria-label="Edit this candidate"
                onClick={() => onEdit(url)}
                className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] bg-[#1b1d1f]/90 text-white transition-colors hover:bg-[#1b1d1f]"
              >
                <Pencil size={13} />
              </button>
            </span>
          </div>
          <button
            type="button"
            data-testid="character-lightbox-set"
            onClick={() => onSetCharacter(url)}
            className="mt-2 h-10 w-full cursor-pointer rounded-[10px] bg-[#fb23c2] text-[13px] font-semibold text-white transition-all hover:brightness-110"
          >
            Set as Character
          </button>
        </div>

        <button
          type="button"
          aria-label="Next"
          disabled={urls.length < 2}
          onClick={next}
          className="flex size-10 cursor-pointer items-center justify-center rounded-[10px] bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14] disabled:cursor-default disabled:opacity-35"
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  );
}

/**
 * Voice / Background Story(可选)→ Create(Creating… 中间态)。
 * 建成回调宿主切庆祝页,不再直接跳库页。
 */
export function FinalizeDialog({
  imageUrl,
  onOpenChange,
  onCreated,
  extraRefs,
  characterSource,
}: {
  imageUrl: string | null;
  onOpenChange: (open: boolean) => void;
  /** 建成回调(实体已落库)。宿主负责收弹窗、切庆祝页。 */
  onCreated: (entity: CreativeEntity) => void;
  /** 除主图外还要带上的参考图(Start from image 路径不用;预留)。 */
  extraRefs?: string[];
  characterSource?: CharacterCreationSource;
}) {
  const [name, setName] = useState('');
  const [story, setStory] = useState('');
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [voiceAssetId, setVoiceAssetId] = useState<string | null>(null);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 换了候选图重开时清空上次填了一半的表单。
  const [seeded, setSeeded] = useState<string | null>(null);
  if (imageUrl !== seeded) {
    setSeeded(imageUrl);
    setName('');
    setStory('');
    setVoiceId(null);
    setVoiceName(null);
    setVoiceAssetId(null);
    setError(null);
  }

  if (!imageUrl) return null;

  const save = async () => {
    if (saving) return;
    if (!name.trim()) {
      setError('Give your character a name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/creative-entities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'character',
          name: name.trim(),
          refs: [imageUrl, ...(extraRefs ?? [])].slice(0, 8),
          thumbUrl: imageUrl,
          ...(characterSource ? { characterSource } : {}),
          ...(story.trim() ? { backgroundStory: story.trim() } : {}),
          ...(voiceId
            ? {
                voiceId,
                voiceName: voiceName ?? undefined,
                ...(voiceAssetId ? { voiceAssetId } : {}),
              }
            : {}),
        }),
      });
      const payload: unknown = await res.json();
      const ok = EntityEnvelope.safeParse(payload);
      if (ok.success) {
        onCreated(ok.data.data);
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      setError(
        err.success && err.data.error.code === 'conflict'
          ? 'You have reached the entity limit.'
          : "Couldn't save this character. Try again."
      );
    } catch {
      setError("Couldn't save this character. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="character-finalize-dialog"
        className="max-w-[760px] gap-0 rounded-[16px] border-[rgba(214,225,255,0.1)] bg-[#232527] p-4 text-[#edeef0] sm:max-w-[760px]"
      >
        {/* 头行:‹ 返回 + 标题(Radix 自带右上 ✕)。 */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            aria-label="Back to results"
            onClick={() => onOpenChange(false)}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <ChevronLeft size={16} />
          </button>
          <DialogTitle className="text-[15px] font-bold">
            Create Character
          </DialogTitle>
        </div>
        <DialogDescription className="sr-only">
          Name your character, optionally add a voice and background story.
        </DialogDescription>

        <div className="mt-4 flex gap-4 max-sm:flex-col">
          <div className="flex w-[400px] shrink-0 items-center justify-center rounded-[12px] bg-[#191b1d] py-5 max-sm:w-full">
            <div className="relative aspect-[2/3] w-[300px] overflow-hidden rounded-[8px] bg-black">
              <Image
                src={imageUrl}
                alt=""
                fill
                unoptimized
                sizes="300px"
                className="object-cover"
              />
            </div>
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[13px] font-semibold">Name</span>
            <input
              value={name}
              maxLength={100}
              onChange={(event) => setName(event.target.value)}
              placeholder="Enter character name"
              aria-label="Name"
              data-testid="character-finalize-name"
              className="mt-2 h-10 w-full rounded-[10px] border border-white/10 bg-black/20 px-3 text-[13px] outline-none placeholder:text-[#5c6166] focus:border-[#ff3bcd]/50"
            />

            <span className="mt-4 flex items-center gap-2 text-[13px] font-semibold">
              Voice
              <span className="rounded-[6px] bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-normal text-[#9ba1a6]">
                Optional
              </span>
            </span>
            <button
              type="button"
              onClick={() => setVoicePickerOpen(true)}
              className="mt-2 flex h-12 w-full cursor-pointer items-center gap-2.5 rounded-[10px] border border-white/[0.08] bg-white/[0.04] px-3 text-left transition-colors hover:bg-white/[0.08]"
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[#9ba1a6]">
                <Plus size={13} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] font-semibold">
                  {voiceName ?? 'Add voice'}
                </span>
                {!voiceName && (
                  <span className="truncate text-[11px] text-[#9ba1a6]">
                    Select from library or your voices
                  </span>
                )}
              </span>
              {voiceName && (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label="Remove voice"
                  onClick={(event) => {
                    event.stopPropagation();
                    setVoiceId(null);
                    setVoiceName(null);
                    setVoiceAssetId(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.stopPropagation();
                      setVoiceId(null);
                      setVoiceName(null);
                      setVoiceAssetId(null);
                    }
                  }}
                  className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] hover:bg-white/10 hover:text-white"
                >
                  <X size={12} />
                </span>
              )}
            </button>

            <span className="mt-4 flex items-center gap-2 text-[13px] font-semibold">
              Background Story
              <span className="rounded-[6px] bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-normal text-[#9ba1a6]">
                Optional
              </span>
            </span>
            <div className="relative mt-2 min-h-0 flex-1">
              <textarea
                value={story}
                maxLength={2000}
                onChange={(event) => setStory(event.target.value)}
                placeholder="Tell us about your character's story..."
                aria-label="Background story"
                className="h-full min-h-[176px] w-full resize-none rounded-[10px] border border-white/10 bg-black/20 p-3 pb-9 text-[13px] outline-none placeholder:text-[#5c6166] focus:border-[#ff3bcd]/50"
              />
              <button
                type="button"
                aria-label="Clear background story"
                onClick={() => setStory('')}
                className="absolute bottom-2.5 left-2.5 flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-[#5c6166] transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <svg
                  width={13}
                  height={13}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M3 6h18" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                  <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
              </button>
            </div>

            {error && (
              <p aria-live="polite" className="mt-2 text-[12px] text-[#ff6b81]">
                {error}
              </p>
            )}

            <button
              type="button"
              data-testid="character-finalize-create"
              disabled={saving}
              onClick={() => void save()}
              className="mt-4 flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-[#cb28ad] text-[13px] font-semibold text-white transition-all hover:brightness-110 disabled:cursor-default disabled:opacity-60"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              {saving ? 'Creating…' : 'Create'}
            </button>
          </div>
        </div>

        <VoiceSelectDialog
          open={voicePickerOpen}
          selectedId={voiceId ?? ''}
          onSelect={(voice) => {
            setVoiceId(voice.id);
            setVoiceAssetId(voice.assetId ?? null);
            setVoiceName(voice.name);
          }}
          onClose={() => setVoicePickerOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
