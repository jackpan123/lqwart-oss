'use client';

/**
 * Check。每步可 Skip、可回退;已选项以胶囊落在舞台区。Check 步收可选的
 * Additional Description 与张数,Generate 后把五步选择组装成一条 prompt
 * (data.ts 的 buildPrompt),走与 Describe 相同的提交总线与候选画廊。
 *
 *   哪一步就清掉哪一步的选择 —— 此前退回 Gender 步时刚选的 Gender 胶囊
 *   还浮在舞台上;
 * - Check 步的胶囊可点:hover 头像盖 black/40+✎,点开一个 rounded-[20px]
 *   的重选浮层(标题 `Select {label}` + ✕),其余胶囊 opacity-30;
 * - 关闭(✕)时已生成过候选先弹「Leave this page?」确认。
 *
 * Age Range 剪影摄影 / Ethnicity 真人肖像),2026-08-24 已镜像进我们自己的
 * 横带:放得下就居中,放不下(Look Vibe 8 张)改左对齐并露出右侧翻页钮 ——
 * 条件切的。
 *
 * SSR chunk 打进 CF Worker(dynamic import 也挡不住,见
 * cf-worker-bundle-10mb-ceiling 记忆),基线只剩 ~1.3MB 余量,为一段装饰
 * 动画冒部署失败的险不值;要真上得先动 turbopack 条件别名(next.config,
 * 不在本文件),留给单独批次。
 */
import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';

import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import { cn } from '@/shared/lib/utils';

import { CandidateGallery } from './candidate-gallery';
import {
  AGE_RANGES,
  BUILD_MODEL_ID,
  buildFormAttributes,
  buildPrompt,
  buildVibeReferences,
  CANDIDATE_COUNT_DEFAULT,
  CANDIDATE_COUNT_MAX,
  DESCRIBE_GLOW,
  ETHNICITIES,
  GENDERS,
  LOOK_VIBES,
  type CharacterModelOption,
} from './data';
import {
  isLeaveConfirmDismissed,
  LeaveConfirmDialog,
} from './leave-confirm-dialog';
import { submitCandidates, submitErrorMessage } from './submit-candidates';

const STEPS = ['Look Vibe', 'Gender', 'Ethnicity', 'Age Range', 'Check'];

type BubbleKey = 'lookVibe' | 'gender' | 'ethnicity' | 'age';

type PickedBubble = {
  key: BubbleKey;
  label: string;
  thumb?: string;
};

/** 胶囊编辑浮层的标题词(`Select {label}`)。 */
const BUBBLE_LABELS: Record<BubbleKey, string> = {
  lookVibe: 'Look Vibe',
  gender: 'Gender',
  ethnicity: 'Ethnicity',
  age: 'Age Range',
};

const BUBBLE_SLOTS = [
  [],
  [{ left: '25%', top: '90%', rotate: -1 }],
  [
    { left: '21%', top: '90%', rotate: -1 },
    { left: '44%', top: '90%', rotate: 1 },
  ],
  [
    { left: '19%', top: '90%', rotate: -1 },
    { left: '41.5%', top: '90%', rotate: 1 },
    { left: '64%', top: '90%', rotate: -1 },
  ],
  [
    { left: '19%', top: '90%', rotate: -1 },
    { left: '41%', top: '90%', rotate: 1 },
    { left: '63%', top: '90%', rotate: -1 },
    { left: '63%', top: '70%', rotate: 1 },
  ],
] as const;

export function BuildWizard({
  models,
  onClose,
}: {
  models: CharacterModelOption[];
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const [vibe, setVibe] = useState<string | undefined>();
  const [gender, setGender] = useState<string | undefined>();
  const [ethnicity, setEthnicity] = useState<string | undefined>();
  const [customEthnicity, setCustomEthnicity] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState('');
  const [age, setAge] = useState<string | undefined>();
  const [additional, setAdditional] = useState('');
  const [count, setCount] = useState(CANDIDATE_COUNT_DEFAULT);
  /** Check 步正在重选哪颗胶囊(null = 显示 Additional Description 表单)。 */
  const [editingKey, setEditingKey] = useState<BubbleKey | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);

  const model = models.find((entry) => entry.canonicalId === BUILD_MODEL_ID);
  const totalCredits = (model?.credits ?? 0) * count;
  const buildParts = {
    vibe,
    gender,
    ethnicity,
    customEthnicity,
    age,
    additional,
  };
  const candidatePrompt = buildPrompt(buildParts);
  const vibeReferences = buildVibeReferences(vibe);

  /*
   * 步时 Gender 胶囊必然不在,与 Back 的清值逻辑双层对上。
   */
  const picked: PickedBubble[] = [];
  if (step >= 1 && vibe) {
    picked.push({
      key: 'lookVibe',
      label: vibe,
      thumb: LOOK_VIBES.find((entry) => entry.label === vibe)?.thumb,
    });
  }
  if (step >= 2 && gender) {
    picked.push({
      key: 'gender',
      label: gender,
      thumb: GENDERS.find((entry) => entry.label === gender)?.thumb,
    });
  }
  const pickedEthnicity = customEthnicity.trim() || ethnicity;
  if (step >= 3 && pickedEthnicity) {
    picked.push({
      key: 'ethnicity',
      label: pickedEthnicity,
      thumb: customEthnicity.trim()
        ? undefined
        : ETHNICITIES.find((entry) => entry.label === ethnicity)?.thumb,
    });
  }
  if (step >= 4 && age) {
    picked.push({
      key: 'age',
      label: age,
      thumb: AGE_RANGES.find((entry) => entry.label === age)?.thumb,
    });
  }

  const next = () => setStep((current) => Math.min(current + 1, 4));
  const back = () => {
    if (step <= 0) return;
    const target = step - 1;
    if (target === 0) setVibe(undefined);
    else if (target === 1) setGender(undefined);
    else if (target === 2) {
      setEthnicity(undefined);
      setCustomEthnicity('');
      setCustomOpen(false);
      setCustomDraft('');
    } else if (target === 3) setAge(undefined);
    setEditingKey(null);
    setStep(target);
  };

  const generate = async () => {
    if (submitting || !model) return;
    setSubmitting(true);
    setError(null);
    const result = await submitCandidates({
      canonicalId: model.canonicalId,
      prompt: candidatePrompt,
      count,
      resolutionTier: '2k',
      refs: vibeReferences,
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

  /**
   * 某一步的选项横带 —— 向导步与 Check 步的重选浮层共用同一份渲染
   * (选中即写回 state 并回调 onDone:向导里是 next,浮层里是关浮层)。
   */
  const renderOptions = (key: BubbleKey, onDone: () => void) => {
    if (key === 'lookVibe') {
      return (
        <OptionRow>
          {LOOK_VIBES.map((entry) => (
            <OptionCard
              key={entry.label}
              label={entry.label}
              thumb={entry.thumb}
              active={vibe === entry.label}
              onClick={() => {
                setVibe(entry.label);
                onDone();
              }}
            />
          ))}
        </OptionRow>
      );
    }
    if (key === 'gender') {
      return (
        <OptionRow>
          {GENDERS.map((entry) => (
            <OptionCard
              key={entry.label}
              label={entry.label}
              thumb={entry.thumb}
              active={gender === entry.label}
              onClick={() => {
                setGender(entry.label);
                onDone();
              }}
            />
          ))}
        </OptionRow>
      );
    }
    if (key === 'ethnicity') {
      return (
        <OptionRow>
          {ETHNICITIES.map((entry) => (
            <OptionCard
              key={entry.label}
              label={entry.label}
              thumb={entry.thumb}
              active={ethnicity === entry.label && !customEthnicity.trim()}
              onClick={() => {
                setEthnicity(entry.label);
                setCustomEthnicity('');
                setCustomOpen(false);
                onDone();
              }}
            />
          ))}
          {/*
            **卡面本身**换成 textarea(maxLength 100 / Describe your idea),
            卡底一颗通宽 Apply,有字才可点 —— 不再在卡下方另长小 input。
          */}
          <div className="flex shrink-0 flex-col items-center gap-1.5 px-1 pt-1 pb-2">
            {customOpen ? (
              <div className="flex h-[150px] w-[112px] flex-col gap-1.5 rounded-xl border border-[rgba(255,36,197,0.98)] bg-[#101112] p-1.5 md:h-[198px] md:w-[148px] md:rounded-2xl">
                <textarea
                  autoFocus
                  value={customDraft}
                  maxLength={100}
                  onChange={(event) => setCustomDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && customDraft.trim()) {
                      event.preventDefault();
                      setCustomEthnicity(customDraft.trim());
                      setEthnicity(undefined);
                      setCustomOpen(false);
                      onDone();
                    }
                  }}
                  placeholder="Describe your idea"
                  aria-label="Custom ethnicity"
                  className="min-h-0 w-full flex-1 resize-none rounded-[8px] bg-white/[0.04] p-2 text-[12px] text-[#edeef0] outline-none placeholder:text-[#5c6166]"
                />
                <button
                  type="button"
                  data-testid="character-build-custom-apply"
                  disabled={!customDraft.trim()}
                  onClick={() => {
                    setCustomEthnicity(customDraft.trim());
                    setEthnicity(undefined);
                    setCustomOpen(false);
                    onDone();
                  }}
                  className="h-6 w-full shrink-0 cursor-pointer rounded-[6px] bg-[#fb23c2] text-[11px] font-semibold text-white transition-all hover:brightness-110 disabled:cursor-default disabled:bg-white/[0.08] disabled:text-[#5c6166]"
                >
                  Apply
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="Custom ethnicity"
                onClick={() => {
                  setCustomDraft(customEthnicity);
                  setCustomOpen(true);
                }}
                className={cn(
                  'flex h-[150px] w-[112px] cursor-pointer items-center justify-center rounded-xl border border-[rgba(211,237,248,0.11)] bg-[#101112] text-[#9ba1a6] transition-colors hover:border-[rgba(255,36,197,0.98)] hover:bg-[rgba(252,2,165,0.19)] md:h-[198px] md:w-[148px] md:rounded-2xl',
                  customEthnicity.trim() &&
                    'border-[rgba(255,36,197,0.98)] text-white'
                )}
              >
                <Pencil size={32} />
              </button>
            )}
            <span className="text-center text-[12px] leading-4 font-medium tracking-[-0.03px] text-[#b0b4ba] md:text-[14px] md:leading-5">
              Custom
            </span>
          </div>
        </OptionRow>
      );
    }
    return (
      <OptionRow>
        {AGE_RANGES.map((entry) => (
          <OptionCard
            key={entry.label}
            label={entry.label}
            thumb={entry.thumb}
            active={age === entry.label}
            onClick={() => {
              setAge(entry.label);
              onDone();
            }}
          />
        ))}
      </OptionRow>
    );
  };

  return (
    <div
      data-testid="character-build-wizard"
      className="fixed inset-0 z-50 overflow-y-auto bg-[#0c0d0d]"
    >
      {/* 顶部紫色舞台光:与 Describe 同一张图片资产(见 data.ts 注释)。 */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 flex justify-center"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 装饰图 */}
        <img
          src={DESCRIBE_GLOW}
          alt=""
          className="h-[642px] w-[893px] max-w-none"
        />
      </div>

      <button
        type="button"
        aria-label="Close"
        data-testid="character-build-close"
        onClick={requestClose}
        className="fixed top-5 right-8 z-10 flex size-9 cursor-pointer items-center justify-center rounded-[10px] bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14]"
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
        className={cn(
          'relative mx-auto flex min-h-full w-full flex-col items-center px-6 pb-16',
          jobId ? 'max-w-[1560px] pt-10' : 'max-w-[900px] pt-5'
        )}
      >
        {jobId ? (
          <div className="w-full">
            <CandidateGallery
              // key:换单必须重挂(组件内部持有 jobs 数组,见 describe-flow)。
              key={jobId}
              jobId={jobId}
              count={count}
              seed={{
                canonicalId: model?.canonicalId ?? '',
                prompt: candidatePrompt,
                count,
                credits: model?.credits ?? 0,
                resolutionTier: '2k',
                source: {
                  flowType: 'form',
                  formAttributes: buildFormAttributes(buildParts),
                },
              }}
              onBack={() => setJobId(null)}
            />
          </div>
        ) : (
          <>
            {/* 步骤条 */}
            <div
              data-testid="character-build-progress"
              className="relative flex h-[62px] w-full max-w-[540px] items-start overflow-hidden rounded-[40px] border border-white/60 bg-white/[0.05] px-5 pt-5 md:px-10"
            >
              <div className="flex w-full items-center gap-1">
                {STEPS.map((label, index) => (
                  <div
                    key={label}
                    className={cn(
                      'relative flex items-center',
                      index > 0 && 'min-w-0 flex-1'
                    )}
                  >
                    {index > 0 && (
                      <span
                        className={cn(
                          'mx-1 h-px flex-1',
                          index <= step ? 'bg-white' : 'bg-white/[0.24]'
                        )}
                      />
                    )}
                    <span
                      className={cn(
                        'block size-2 shrink-0 rounded-full',
                        index <= step ? 'bg-white' : 'bg-white/[0.35]'
                      )}
                    />
                    <span
                      className={cn(
                        'absolute top-3.5 left-1/2 -translate-x-1/2 text-[11px] leading-4 font-semibold whitespace-nowrap',
                        index <= step ? 'text-white' : 'text-[#9ba1a6]'
                      )}
                    >
                      {label}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* 舞台:已选胶囊 */}
            <div className="mt-6 w-full max-w-[826px]">
              <div
                data-testid="character-build-bubble-stage"
                className="relative mx-auto h-[180px] w-full max-w-full overflow-hidden md:h-[270px] md:max-w-[582px]"
              >
                {picked.map((bubble, index) => {
                  const slot = BUBBLE_SLOTS[picked.length][index];
                  const editable = step === 4;
                  return (
                    <motion.div
                      key={`${bubble.key}:${bubble.label}`}
                      data-testid={`character-build-bubble-${bubble.key}`}
                      className="absolute will-change-[left,top,transform,opacity]"
                      initial={{
                        y: -260,
                        rotate: index % 2 === 0 ? -16 : 16,
                        scale: 0.78,
                        opacity: 0,
                      }}
                      animate={{
                        left: slot.left,
                        top: slot.top,
                        y: 0,
                        rotate: slot.rotate,
                        scale: 1,
                        opacity: 1,
                      }}
                      transition={{
                        type: 'spring',
                        stiffness: 135,
                        damping: 13,
                        mass: 0.82,
                      }}
                    >
                      {/*
                        hover 头像盖 black/40 + ✎;正在重选别的胶囊时本颗
                      */}
                      <button
                        type="button"
                        tabIndex={editable ? 0 : -1}
                        aria-label={
                          editable ? `Edit ${bubble.label}` : bubble.label
                        }
                        onClick={
                          editable
                            ? () =>
                                setEditingKey((current) =>
                                  current === bubble.key ? null : bubble.key
                                )
                            : undefined
                        }
                        className={cn(
                          'group/bubble flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-[40px] border border-[rgba(255,0,171,0.29)] bg-[#ffedfa] py-0.5 pr-2 pl-0.5 text-[#190d14] shadow-[0_0_15px_rgba(190,22,143,0.47),0_0_20px_rgba(190,22,143,0.42)] transition-opacity md:gap-2 md:py-1 md:pr-3 md:pl-1',
                          editable ? 'cursor-pointer' : 'cursor-default',
                          editingKey &&
                            editingKey !== bubble.key &&
                            'opacity-30'
                        )}
                      >
                        <span className="relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#33202e] text-[#ffb8e8] shadow-[inset_0_0_10px_rgba(255,0,171,0.45)] md:size-10">
                          {bubble.thumb ? (
                            // eslint-disable-next-line @next/next/no-img-element -- 胶囊缩略图
                            <img
                              src={bubble.thumb}
                              alt=""
                              className="size-full object-cover"
                            />
                          ) : (
                            <Pencil size={14} />
                          )}
                          <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_8px_rgba(255,31,192,0.75)]" />
                          {editable && (
                            <span className="absolute inset-0 z-[1] flex items-center justify-center rounded-full bg-black/40 opacity-0 transition-opacity group-hover/bubble:opacity-100">
                              <Pencil size={14} className="text-white" />
                            </span>
                          )}
                        </span>
                        <span className="text-[14px] leading-5 font-semibold whitespace-nowrap md:text-[18px] md:leading-6">
                          {bubble.label}
                        </span>
                      </button>
                    </motion.div>
                  );
                })}
              </div>
            </div>

            <div className="flex w-full max-w-[826px] justify-center">
              <svg
                width={582}
                height={1}
                viewBox="0 0 582 1"
                fill="none"
                aria-hidden
                className="max-w-full"
              >
                <rect width="582" height="1" fill="url(#build-divider-fade)" />
                <defs>
                  <linearGradient
                    id="build-divider-fade"
                    x1="0"
                    y1="0"
                    x2="582"
                    y2="0"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop stopColor="white" stopOpacity="0" />
                    <stop offset="0.5" stopColor="white" />
                    <stop offset="1" stopColor="white" stopOpacity="0" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            {/* 当前步 */}
            <div className="mt-10 w-full max-w-[826px]">
              {!(step === 4 && editingKey) && (
                <div className="relative flex h-8 items-center justify-center px-4">
                  {step > 0 && (
                    <button
                      type="button"
                      aria-label="Back"
                      onClick={back}
                      className="absolute left-0 flex size-8 cursor-pointer items-center justify-center rounded-[8px] bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14]"
                    >
                      <ChevronLeft size={15} />
                    </button>
                  )}
                  <h2 className="text-[16px] font-bold text-white">
                    {step === 4
                      ? 'Additional Description'
                      : `Select ${STEPS[step]}`}
                    {step === 4 && (
                      <span className="ml-2 rounded-[6px] bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-normal text-[#9ba1a6]">
                        Optional
                      </span>
                    )}
                  </h2>
                  {step < 4 && (
                    <button
                      type="button"
                      data-testid="character-build-skip"
                      onClick={next}
                      className="absolute right-0 h-8 cursor-pointer rounded-[8px] bg-white/[0.08] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-white/[0.14]"
                    >
                      Skip
                    </button>
                  )}
                </div>
              )}

              <div className={step === 4 ? 'mt-6' : 'mt-8'}>
                {step === 0 && renderOptions('lookVibe', next)}
                {step === 1 && renderOptions('gender', next)}
                {step === 2 && renderOptions('ethnicity', next)}
                {step === 3 && renderOptions('age', next)}
                {step === 4 && editingKey && (

                  <div
                    data-testid="character-build-bubble-editor"
                    className="mx-auto w-full max-w-[826px] rounded-[20px] border border-white/[0.08] bg-[#1b1d1f]/95 p-4 shadow-[0_8px_40px_rgba(0,0,0,0.45)]"
                  >
                    <div className="relative flex h-8 items-center justify-center">
                      <h3 className="text-[15px] font-bold text-white">
                        Select {BUBBLE_LABELS[editingKey]}
                      </h3>
                      <button
                        type="button"
                        aria-label="Close"
                        onClick={() => setEditingKey(null)}
                        className="absolute right-0 flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] transition-colors hover:bg-white/[0.08] hover:text-white"
                      >
                        <X size={15} />
                      </button>
                    </div>
                    <div className="mt-4">
                      {renderOptions(editingKey, () => setEditingKey(null))}
                    </div>
                  </div>
                )}
                {step === 4 && !editingKey && (
                  <div
                    data-testid="character-build-check-form"
                    className="mx-auto flex w-full max-w-[432px] flex-col items-center"
                  >
                    <div className="flex h-[138px] w-full flex-col rounded-2xl border border-[rgba(214,225,255,0.02)] bg-[#242729] p-1">
                      <div className="min-h-0 w-full flex-1 px-2 pt-1.5">
                        <PromptEditor
                          value={additional}
                          onChange={setAdditional}
                          placeholder="Example: short grey hair, round glasses and a small scar above one eyebrow."
                          ariaLabel="Additional description"
                          minHeight={80}
                          testId="character-build-additional"
                          className="text-[13px] text-[#edeef0]"
                        />
                      </div>
                      <button
                        type="button"
                        aria-label="Clear description"
                        onClick={() => setAdditional('')}
                        className="flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-[#5c6166] transition-colors hover:bg-white/[0.06] hover:text-white"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    <div className="mt-3 flex w-full items-center gap-2">
                      <div className="flex h-12 w-[122px] shrink-0 items-center rounded-[12px] border border-white/[0.08] bg-white/[0.06] px-1.5">
                        <button
                          type="button"
                          aria-label="Fewer candidates"
                          onClick={() => setCount((c) => Math.max(1, c - 1))}
                          className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] hover:bg-white/[0.08] hover:text-white"
                        >
                          −
                        </button>
                        <span className="w-10 text-center text-[14px] font-bold text-white">
                          {count}
                          <span className="font-normal text-[#5c6166]">
                            {' '}
                            /{CANDIDATE_COUNT_MAX}
                          </span>
                        </span>
                        <button
                          type="button"
                          aria-label="More candidates"
                          onClick={() =>
                            setCount((c) =>
                              Math.min(CANDIDATE_COUNT_MAX, c + 1)
                            )
                          }
                          className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-[#9ba1a6] hover:bg-white/[0.08] hover:text-white"
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        data-testid="character-build-generate"
                        disabled={submitting || !model}
                        onClick={() => void generate()}
                        className="flex h-12 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[12px] bg-[#fb23c2] text-[15px] font-bold text-white transition-all hover:brightness-110 disabled:cursor-default disabled:opacity-50"
                      >
                        {submitting && (
                          <Loader2 size={14} className="animate-spin" />
                        )}
                        Generate ✦{totalCredits}
                      </button>
                    </div>

                    {error && (
                      <p
                        aria-live="polite"
                        className="mt-3 text-[12px] text-[#ff6b81]"
                      >
                        {error}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * 居中,放不下才去掉 —— 溢出的 flex 容器一旦居中,左端会被顶到 scrollLeft 0
 * 窄屏靠手势滑,不给按钮)。
 */
function OptionRow({ children }: { children: React.ReactNode }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const measure = () => setOverflows(row.scrollWidth > row.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative mx-auto w-full max-w-[826px]">
      <div
        ref={rowRef}
        data-testid="character-build-option-row"
        className={cn(
          'scrollbar-hide flex gap-1 overflow-x-auto pb-2',
          !overflows && 'justify-center'
        )}
      >
        {children}
      </div>
      {overflows && (
        <button
          type="button"
          aria-label="Scroll right"
          data-testid="character-build-option-next"
          onClick={() =>
            rowRef.current?.scrollBy({ left: 324, behavior: 'smooth' })
          }
          className="absolute top-1/2 right-0 z-10 hidden translate-x-1/2 -translate-y-1/2 cursor-pointer items-center overflow-hidden rounded-full border border-[rgba(214,225,255,0.02)] bg-[rgba(221,234,248,0.08)] p-2 text-[#b0b4ba] backdrop-blur-[20px] transition-opacity hover:opacity-80 md:flex"
        >
          <ChevronRight size={24} />
        </button>
      )}
    </div>
  );
}

function OptionCard({
  label,
  thumb,
  active,
  onClick,
}: {
  label: string;
  thumb: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="character-build-option"
      className={cn(
        'relative flex shrink-0 cursor-pointer flex-col items-center gap-1.5 rounded-[20px] border border-[rgba(211,237,248,0.11)] px-1 pt-1 pb-2 transition-all hover:border-[rgba(255,36,197,0.98)] hover:bg-[rgba(252,2,165,0.19)] focus-visible:outline-none',
        active && 'border-[rgba(255,36,197,0.98)] bg-[rgba(252,2,165,0.19)]'
      )}
    >
      <span className="pointer-events-none relative block h-[150px] w-[112px] overflow-hidden rounded-xl bg-[#101112] md:h-[198px] md:w-[148px] md:rounded-2xl">
        {/* eslint-disable-next-line @next/next/no-img-element -- 装饰图 */}
        <img
          src={thumb}
          alt={label}
          decoding="async"
          className="size-full object-cover"
        />
      </span>
      <span className="flex w-full items-center justify-center px-1">
        <span className="text-center text-[12px] leading-4 font-medium tracking-[-0.03px] text-[#b0b4ba] md:text-[14px] md:leading-5">
          {label}
        </span>
      </span>
    </button>
  );
}
