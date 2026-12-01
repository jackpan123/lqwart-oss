'use client';

/**
 * Nano Banana Pro,价签来自 registry 投影)+ 风格 14 选 + 张数 4~8 +
 * Generate ✦(张数 × 模型单价)。提交后原位切换成候选画廊。
 *
 * side bottom / align start / offset 8;Model 菜单 w-[200px]、Style 菜单
 * w-[220px])—— 此前两个菜单共用一个挂在工具条 left-0 的面板,点 Style
 * 菜单开在 Model 按钮底下,和触发器错开一个按钮宽。这里给每颗按钮包一层
 * relative,菜单 absolute top-full,链上无 overflow-hidden。
 */
import { useMemo, useState } from 'react';
import { ChevronDown, Loader2, Palette, Trash2, X } from 'lucide-react';

import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import {
  ModelBrandGlyph,
  modelBrandOf,
} from '@/shared/blocks/image-suite/provider-icons';
import { cn } from '@/shared/lib/utils';

import { CandidateGallery } from './candidate-gallery';
import {
  CANDIDATE_COUNT_DEFAULT,
  CANDIDATE_COUNT_MAX,
  CHARACTER_STYLES,
  DESCRIBE_GLOW,
  DESCRIBE_HEROES,
  describePrompt,
  type CharacterModelOption,
} from './data';
import {
  isLeaveConfirmDismissed,
  LeaveConfirmDialog,
} from './leave-confirm-dialog';
import { submitCandidates, submitErrorMessage } from './submit-candidates';

export function DescribeFlow({
  models,
  initial,
  onClose,
}: {
  /** 服务端投影的模型三选(带现行价);空数组 = 目录不可用,禁提交。 */
  models: CharacterModelOption[];
  /**
   * 模板 Recreate 的预填配方(prompt / 模型 / 风格)。只在 mount 时读一次
   * (state 初值)—— 宿主换配方要用 key 重挂,与 CandidateGallery 同纪律。
   */
  initial?: { prompt: string; canonicalId: string; style: string };
  onClose: () => void;
}) {
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [modelId, setModelId] = useState(
    initial?.canonicalId ?? models[0]?.canonicalId ?? ''
  );
  const [style, setStyle] = useState(
    initial?.style &&
      CHARACTER_STYLES.some((entry) => entry.label === initial.style)
      ? initial.style
      : CHARACTER_STYLES[0].label
  );
  const [count, setCount] = useState(CANDIDATE_COUNT_DEFAULT);
  const [openMenu, setOpenMenu] = useState<'model' | 'style' | null>(null);
  /**
   * 小图**跟着鼠标走**(clientX/Y+12,夹在视口内 80px 边距),不是固定位。
   */
  const [hoverStyle, setHoverStyle] = useState<{
    label: string;
    x: number;
    y: number;
  } | null>(null);
  const hoverThumb = hoverStyle
    ? CHARACTER_STYLES.find((entry) => entry.label === hoverStyle.label)?.thumb
    : null;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  /** ✕ 时的「Leave this page?」确认(已生成过候选才拦,见 leave-confirm-dialog)。 */
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);

  const model = useMemo(
    () => models.find((entry) => entry.canonicalId === modelId) ?? models[0],
    [models, modelId]
  );
  const totalCredits = (model?.credits ?? 0) * count;
  const canSubmit = prompt.trim().length > 0 && Boolean(model) && !submitting;

  const generate = async () => {
    if (!canSubmit || !model) return;
    setSubmitting(true);
    setError(null);
    const result = await submitCandidates({
      canonicalId: model.canonicalId,
      prompt: describePrompt(prompt, style),
      count,
      resolutionTier: '2k',
    });
    setSubmitting(false);
    if ('jobId' in result) {
      setJobId(result.jobId);
      return;
    }
    setError(submitErrorMessage(result.errorCode));
  };

  /** ✕:有候选在场先问一句(勾过「不再提示」直接放行)。 */
  const requestClose = () => {
    if (jobId && !isLeaveConfirmDismissed()) {
      setLeaveConfirmOpen(true);
      return;
    }
    onClose();
  };

  return (
    <div
      data-testid="character-describe-flow"
      className="fixed inset-0 z-50 overflow-y-auto bg-[#0c0d0d]"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 flex justify-center"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 装饰图,原尺寸展示 */}
        <img
          src={DESCRIBE_GLOW}
          alt=""
          className="h-[642px] w-[893px] max-w-none"
        />
      </div>

      <button
        type="button"
        aria-label="Close"
        data-testid="character-describe-close"
        onClick={requestClose}
        className="fixed top-4 right-5 z-10 flex size-10 cursor-pointer items-center justify-center rounded-[10px] bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14]"
      >
        <X size={16} />
      </button>

      <LeaveConfirmDialog
        open={leaveConfirmOpen}
        onStay={() => setLeaveConfirmOpen(false)}
        onLeave={() => {
          setLeaveConfirmOpen(false);
          onClose();
        }}
      />

      <div
        data-testid="character-describe-surface"
        className={cn(
          'relative mx-auto flex min-h-full w-full flex-col items-center px-6 pb-16',
          jobId ? 'max-w-[1560px] pt-10' : 'max-w-[768px] pt-[92px]'
        )}
      >
        {jobId ? (
          <CandidateGallery
            // key:换单必须重挂 —— 组件内部持有 activeJobId(More like this
            // 会切单),React 同位复用实例时 state 不跟 props 变。
            key={jobId}
            jobId={jobId}
            count={count}
            seed={{
              canonicalId: model?.canonicalId ?? '',
              prompt: describePrompt(prompt, style),
              count,
              credits: model?.credits ?? 0,
              resolutionTier: '2k',
              source: {
                flowType: 'description',
                shortDescription: prompt.trim(),
              },
            }}
            onBack={() => setJobId(null)}
          />
        ) : (
          <>
            <h1 className="font-display text-[27px] leading-[36px] font-bold text-white">
              Describe your character
            </h1>

            {/* eslint-disable-next-line @next/next/no-img-element -- 装饰图 */}
            <img
              src={DESCRIBE_HEROES}
              alt=""
              aria-hidden
              data-testid="character-describe-heroes"
              className="mt-6 h-auto w-[346px]"
            />

            <div
              data-testid="character-describe-editor"
              className="mt-[39px] w-full rounded-[12px] bg-[#242628] pt-[17px] pr-3 pb-[13px] pl-4"
            >
              <div className="w-full pr-1">
                <PromptEditor
                  value={prompt}
                  onChange={setPrompt}
                  placeholder="Describe your character: appearance, clothing, style and anything distinctive."
                  ariaLabel="Character description"
                  minHeight={99}
                  testId="character-describe-prompt"
                  className="text-[14px] text-[#edeef0]"
                />
              </div>

              <div className="relative mt-7 flex h-[46px] items-center gap-1.5">
                {/* 模型下拉(菜单锚在自己的按钮下,w-[200px])。 */}
                <div className="relative">
                  <button
                    type="button"
                    data-testid="character-describe-model"
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'model'}
                    onClick={() =>
                      setOpenMenu((current) =>
                        current === 'model' ? null : 'model'
                      )
                    }
                    className="flex h-8 w-[130px] cursor-pointer items-center justify-between rounded-[8px] px-2 text-[12px] font-semibold text-[#edeef0] transition-colors hover:bg-white/[0.06]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {/*
                        品牌标跟着**所选模型**走。此前这里是三根写死的彩色竖条
                        —— 照默认态(Seedream 4)的品牌标描的装饰,换到 Nano Banana
                        Pro 也纹丝不动,图标与模型对不上。品牌 key 同时挂成属性:
                        落到中性标是**静默**的,不报错,只有属性能断言。
                      */}
                      <span
                        data-testid="character-describe-model-brand"
                        data-model-brand={modelBrandOf(
                          model?.canonicalId ?? '',
                          model?.provider ?? ''
                        )}
                        aria-hidden
                        className="flex size-3.5 shrink-0 items-center justify-center"
                      >
                        <ModelBrandGlyph
                          slug={model?.canonicalId ?? ''}
                          provider={model?.provider}
                          className="size-3.5"
                        />
                      </span>
                      <span className="truncate">
                        {model?.label ?? 'Model'}
                      </span>
                    </span>
                    <ChevronDown size={12} className="text-[#9ba1a6]" />
                  </button>
                  {openMenu === 'model' && (
                    <div
                      role="listbox"
                      aria-label="Model"
                      className="absolute top-full left-0 z-10 mt-2 max-h-[260px] w-[200px] overflow-y-auto rounded-[12px] border border-white/[0.08] bg-[#1b1d1f] p-1.5 shadow-xl"
                    >
                      {models.map((entry) => (
                        <button
                          key={entry.canonicalId}
                          type="button"
                          role="option"
                          aria-selected={entry.canonicalId === model?.canonicalId}
                          onClick={() => {
                            setModelId(entry.canonicalId);
                            setOpenMenu(null);
                          }}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between rounded-[8px] px-2.5 py-2 text-left text-[13px] text-[#edeef0] transition-colors hover:bg-white/[0.07]',
                            entry.canonicalId === model?.canonicalId &&
                              'bg-white/[0.07]'
                          )}
                        >
                          {entry.label}
                          <span className="text-[11px] text-[#9ba1a6]">
                            ✦{entry.credits}/image
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* 风格下拉(菜单锚在自己的按钮下,w-[220px];hover 项的
                    示例图跟随光标,见下面的 fixed 预览块)。 */}
                <div className="relative">
                  <button
                    type="button"
                    data-testid="character-describe-style"
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'style'}
                    onClick={() =>
                      setOpenMenu((current) =>
                        current === 'style' ? null : 'style'
                      )
                    }
                    className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] px-2 text-[12px] font-semibold text-[#edeef0] transition-colors hover:bg-white/[0.06]"
                  >
                    <Palette size={13} className="text-[#9ba1a6]" />
                    {style}
                    <ChevronDown size={12} className="text-[#9ba1a6]" />
                  </button>
                  {openMenu === 'style' && (
                    <div
                      role="listbox"
                      aria-label="Style"
                      onMouseLeave={() => setHoverStyle(null)}
                      className="absolute top-full left-0 z-10 mt-2 max-h-[260px] w-[220px] overflow-y-auto rounded-[12px] border border-white/[0.08] bg-[#1b1d1f] p-1.5 shadow-xl"
                    >
                      {CHARACTER_STYLES.map((entry) => {
                        const trackCursor = (
                          event: React.MouseEvent<HTMLButtonElement>
                        ) =>
                          setHoverStyle({
                            label: entry.label,
                            x: Math.min(
                              event.clientX + 12,
                              window.innerWidth - 80
                            ),
                            y: Math.min(
                              event.clientY + 12,
                              window.innerHeight - 80
                            ),
                          });
                        return (
                          <button
                            key={entry.label}
                            type="button"
                            role="option"
                            aria-selected={entry.label === style}
                            onMouseEnter={trackCursor}
                            onMouseMove={trackCursor}
                            onClick={() => {
                              setStyle(entry.label);
                              setOpenMenu(null);
                              setHoverStyle(null);
                            }}
                            className={cn(
                              'flex w-full cursor-pointer items-center justify-between rounded-[8px] px-2.5 py-2 text-left text-[13px] text-[#edeef0] transition-colors hover:bg-white/[0.07]',
                              entry.label === style && 'bg-white/[0.07]'
                            )}
                          >
                            {entry.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  aria-label="Clear Prompt"
                  disabled={!prompt}
                  onClick={() => setPrompt('')}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#5c6166] transition-colors hover:bg-white/[0.06] hover:text-white disabled:cursor-default disabled:opacity-55"
                >
                  <Trash2 size={14} />
                </button>

                <div className="ml-auto flex items-center gap-2">
                  <div className="flex h-[46px] items-center rounded-[10px] bg-[#161719] px-1">
                    <button
                      type="button"
                      aria-label="Decrease image count"
                      onClick={() => setCount((c) => Math.max(1, c - 1))}
                      className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] hover:bg-white/[0.08] hover:text-white"
                    >
                      −
                    </button>
                    <span className="w-[46px] text-center text-[13px] font-semibold text-white">
                      {count}
                      <span className="text-[#5c6166]">
                        {' '}
                        /{CANDIDATE_COUNT_MAX}
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label="Increase image count"
                      onClick={() =>
                        setCount((c) => Math.min(CANDIDATE_COUNT_MAX, c + 1))
                      }
                      className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] hover:bg-white/[0.08] hover:text-white"
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    data-testid="character-describe-generate"
                    disabled={!canSubmit}
                    onClick={() => void generate()}
                    className="flex h-[46px] w-[145px] cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-[#cb28ad] px-4 text-[13px] font-semibold text-white transition-all hover:brightness-110 disabled:cursor-default disabled:opacity-50"
                  >
                    {submitting && (
                      <Loader2 size={14} className="animate-spin" />
                    )}
                    Generate ✦{totalCredits}
                  </button>
                </div>

                {openMenu === 'style' && hoverStyle && hoverThumb && (
                  <div
                    aria-hidden
                    style={{ left: hoverStyle.x, top: hoverStyle.y }}
                    className="pointer-events-none fixed z-20 size-16 overflow-hidden rounded-[8px] border border-white/30 bg-black shadow-[0px_8px_20px_rgba(0,0,0,0.35)]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- 示例图 */}
                    <img
                      src={hoverThumb}
                      alt=""
                      className="size-full object-cover"
                    />
                  </div>
                )}
              </div>
            </div>

            {error && (
              <p aria-live="polite" className="mt-3 text-[12px] text-[#ff6b81]">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
