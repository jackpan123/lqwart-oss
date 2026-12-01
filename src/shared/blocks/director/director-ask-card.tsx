'use client';

/**
 * Review each step 模式的核心 UI:agent 遇到真取舍时问**一次**,一张卡里可以带
 * 多题,用户翻着答完再一次性提交。
 *
 *   外框 `relative flex w-full flex-col items-start gap-2 py-2 rounded-xl
 *        border border-solid border-[#2D2D2D] shadow-[0_8px_32px_...]`
 *   头行 `flex w-full items-start justify-center gap-2.5 px-4 py-1`
 *        (左标题,右 `‹ 1/3 ›` 分页 + `×`)
 *   选项行 = 序号方块 + 文案,hover/选中有底色,整行可点
 *   底部 = `Custom…` 输入框 + 右侧 `Skip`(省略号是 U+2026 单字符)
 *
 * ## 为什么不是「一题一卡」
 *
 * 2026-09-06 之前契约一张卡只带一个问题,四个设定就是**四个回合**、扣四次
 * 对话费,而且分页钮恒 disabled(装饰墙)。契约改成 `questions[]` 之后这里
 * 跟着改:游标翻题、答案按 `question.key` 累积、**只在最后一题提交一次**。
 *
 * ## 提交
 *
 * **三元组**(`createAskQuestionsSubmission`)—— 模型读 `modelPromptText`
 * `resumePayload.answers`,服务端不必再从自然语言里把「他到底选了哪一项」
 * 解析回来(解析必错,而这一步后面每一格都要花钱)。
 *
 * 发上去让模型去猜。
 *
 * 数字键选当前题的第 n 项、`←`/`→` 换题、`Enter` 确认自定义答案。
 * 只在卡有焦点时生效 —— 挂在卡根上而不是 window,免得抢走输入框的按键。
 */
import { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

import { createAskQuestionsSubmission } from '@/shared/blocks/agent-chat/ui-block-submission';
import type {
  AgentAskAnswer,
  AgentAskQuestionsBlock,
  AgentUiBlockSubmission,
} from '@/shared/contracts/agent-chat';

/** 一题的本地作答状态:答了什么 / 是不是跳过的。 */
type Draft = { answer: string; skipped: boolean };

export function DirectorAskCard({
  block,
  answered,
  /** 回合还在跑 / 会话不可发消息:整卡只读,但**不**置灰成已答的样子。 */
  busy,
  onAnswer,
}: {
  block: AgentAskQuestionsBlock;
  answered: boolean;
  busy?: boolean;
  onAnswer: (submission: AgentUiBlockSubmission) => void;
}) {
  const questions = block.questions;
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [custom, setCustom] = useState('');
  /* `×` 只在本地收起这张卡:我们没有「已忽略」的服务端状态,而卡片消失
     后用户照样能在输入框里直接回答,agent 也照样在等 —— 假装落库反而是
     骗人。刷新页面会重新出现,这是诚实的行为。 */
  const [dismissed, setDismissed] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const locked = answered || Boolean(busy);
  const current = questions[index];
  const last = index >= questions.length - 1;
  const pagerButton =
    'flex size-5 items-center justify-center rounded-[6px] text-[#8a9095] transition-colors enabled:cursor-pointer enabled:hover:bg-white/[0.06] enabled:hover:text-white disabled:cursor-default disabled:text-[#4a4e53]';

  const submit = (final: Record<string, Draft>) => {
    const answers: AgentAskAnswer[] = [];
    for (const question of questions) {
      const draft = final[question.key];
      if (!draft || draft.skipped || !draft.answer.trim()) continue;
      answers.push({
        key: question.key,
        question: question.question,
        answer: draft.answer.trim(),
        /* custom = 这条不是从 options 里点的(自定义输入 / Skip 兜底话术)。 */
        custom: !question.options.includes(draft.answer.trim()),
      });
    }
    onAnswer(createAskQuestionsSubmission(answers));
  };

  /** 记下当前题的答案;还有下一题就翻过去,最后一题就提交。 */
  const record = (value: string, skipped: boolean) => {
    if (locked || !current) return;
    const trimmed = value.trim();
    if (!skipped && !trimmed) return;
    const next = { ...drafts, [current.key]: { answer: trimmed, skipped } };
    setDrafts(next);
    setCustom('');
    if (last) submit(next);
    else setIndex((i) => Math.min(questions.length - 1, i + 1));
  };

  const answeredCount = useMemo(
    () =>
      questions.filter((q) => drafts[q.key] && !drafts[q.key].skipped).length,
    [questions, drafts]
  );

  if (dismissed || questions.length === 0 || !current) return null;

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (locked) return;
    /* 输入框里打字时不抢按键(数字键要能打进 Custom…)。 */
    if (event.target instanceof HTMLInputElement) return;
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
      return;
    }
    if (event.key === 'ArrowRight' && !last) {
      event.preventDefault();
      setIndex((i) => Math.min(questions.length - 1, i + 1));
      return;
    }
    const digit = Number(event.key);
    if (
      Number.isInteger(digit) &&
      digit >= 1 &&
      digit <= current.options.length
    ) {
      event.preventDefault();
      record(current.options[digit - 1], false);
    }
  };

  const picked = drafts[current.key];

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={`relative flex w-full flex-col items-start gap-2 rounded-xl border border-solid border-[#2D2D2D] bg-[#0f1011] py-2 shadow-[0_8px_32px_rgba(0,0,0,0.5)] outline-none ${
        answered ? 'opacity-55' : ''
      }`}
    >
      <div className="flex w-full items-start justify-center gap-2.5 px-4 py-1">
        <p className="min-w-0 flex-1 text-[13px] leading-5 font-medium text-white">
          {current.question}
        </p>
        <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              aria-label="Previous question"
              disabled={index === 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              className={pagerButton}
            >
              <ChevronLeft size={14} />
            </button>
            <p className="text-[11px] leading-4 tracking-[0.05px] whitespace-nowrap text-[#8a9095]">
              {index + 1}/{questions.length}
            </p>
            <button
              type="button"
              aria-label="Next question"
              disabled={last}
              onClick={() =>
                setIndex((i) => Math.min(questions.length - 1, i + 1))
              }
              className={pagerButton}
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <button
            type="button"
            aria-label="Dismiss this question"
            onClick={() => setDismissed(true)}
            className="flex size-5 cursor-pointer items-center justify-center rounded-[6px] text-[#6f7479] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <div className="flex w-full flex-col gap-1 px-2">
        {current.options.map((option, optionIndex) => {
          const selected =
            picked && !picked.skipped && picked.answer === option;
          return (
            <button
              key={`${option}:${optionIndex}`}
              type="button"
              disabled={locked}
              onClick={() => record(option, false)}
              className={`flex w-full items-start gap-2.5 rounded-[10px] px-2 py-2 text-left transition-colors ${
                selected ? 'bg-white/[0.08]' : ''
              } ${locked ? 'cursor-default' : 'cursor-pointer hover:bg-white/[0.06]'}`}
            >
              <span className="mt-px flex size-5 shrink-0 items-center justify-center rounded-[6px] border border-white/[0.12] bg-white/[0.04] text-[11px] font-medium text-[#8a9095]">
                {optionIndex + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] leading-5 text-[#edeef0]">
                  {option}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {current.allowCustom || block.allowSkip ? (
        <div className="flex w-full items-center gap-2 px-4 pt-0.5">
          {current.allowCustom ? (
            <input
              value={custom}
              disabled={locked}
              onChange={(event) => setCustom(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                record(custom, false);
              }}
              placeholder="Custom…"
              aria-label="Answer in your own words"
              className="h-8 min-w-0 flex-1 rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-2.5 text-[12px] text-white transition-colors outline-none placeholder:text-[#6f7479] focus:border-white/[0.18] disabled:cursor-not-allowed disabled:opacity-60"
            />
          ) : (
            <span className="flex-1" />
          )}
          {block.allowSkip ? (
            <button
              type="button"
              disabled={locked}
              /* 跳过这一题:最后一题上跳过 = 带着已答的那几题提交
                 (一条都没答时 createAskQuestionsSubmission 会兜成一句
                 「用默认值继续」,而不是发一段空话)。 */
              onClick={() => record('', true)}
              className="flex h-8 shrink-0 cursor-pointer items-center rounded-[8px] px-3 text-[12px] font-medium text-[#b0b4ba] transition-colors hover:bg-white/[0.06] hover:text-white disabled:cursor-default disabled:opacity-50"
            >
              Skip
            </button>
          ) : null}
        </div>
      ) : null}

      {questions.length > 1 && !answered ? (
        <p className="w-full px-4 text-[11px] leading-4 text-[#6f7479]">
          {answeredCount}/{questions.length} answered
          {last ? ' · answering sends them all' : ''}
        </p>
      ) : null}
    </div>
  );
}
