'use client';

/**
 * 扣费确认门卡(`spend_confirm_gate`;ADR 0010 §5/§7,设计稿 §7,M6)。
 *
 * §8):任务清单 + 预计消耗 + 「确认后会立刻执行,期间无法取消」+
 * [确认][稍等一下] + 工作区级免确认 checkbox 位。几何沿用本仓提问卡/积分闸
 *
 * 资金纪律(M6 只做提议侧):确认/稍等都只是走现有 `ctx.onAnswer(askId, …)`
 * 报价快照的核销(confirm/dismiss)与真正的付费(acceptJob /
 * createProductionRun)全在服务端门接线层(M4)—— 确认前这条路径上不发生
 * 任何扣费,卡面数字来自快照时冻结的 `items[].credits` / `totalCredits`
 * (**上限口径**:实扣可低于报价,不高于;`estimable:false` 变体不显示
 * 合计金额,显示「暂时无法准确预估积分」)。
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';

import { createUiBlockSubmission } from '@/shared/blocks/agent-chat/ui-block-submission';
import type { AgentSpendConfirmGateBlock } from '@/shared/contracts/agent-chat';

import { useDirectorStudioT } from './director-studio-i18n';

/**
 * 上行动作词表 —— 服务端门接线(M4)按 `resumePayload.action` 核销报价:
 * - `confirm_spend` → `confirmDirectorSpendQuote` 后命令层执行付费;
 * - `dismiss_spend` → `dismissDirectorSpendQuote`,supervisor 收到拒绝继续规划。
 *
 * `resumePayload.values` 另带 `kind`、`quote`(quoteId,缺省时服务端按 askId
 * 回查 `getDirectorSpendQuoteByAskId`)、`auto_confirm`(免确认 checkbox)。
 */
export const SPEND_GATE_CONFIRM_ACTION = 'confirm_spend';
export const SPEND_GATE_DISMISS_ACTION = 'dismiss_spend';

function formatCredits(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(
    value
  );
}

/** 能免确认的三类(其余类型如 world 不给「不再提醒」)。 */
const SKIPPABLE_MEDIA_TYPES = ['image', 'video', 'audio'] as const;

const PRIMARY_BUTTON_CLASS =
  'flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#fb23c2] text-[13px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-default disabled:opacity-50';

const SECONDARY_BUTTON_CLASS =
  'flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[#2D2D2D] bg-transparent text-[13px] font-semibold text-[#edeef0] transition-colors hover:border-white/[0.2] disabled:cursor-default disabled:opacity-50';

export function DirectorSpendConfirmCard({
  block,
  answered,
  busy,
  onAnswer,
}: {
  block: AgentSpendConfirmGateBlock;
  /** 已被后续用户消息认领(卡终止回合,之后的用户消息意味着这卡过去了)。 */
  answered: boolean;
  /** 回合还在跑:钮只读,但**不**置灰成已答的样子。 */
  busy?: boolean;
  onAnswer: (submission: ReturnType<typeof createUiBlockSubmission>) => void;
}) {
  const [pending, setPending] = useState<'confirm' | 'dismiss' | null>(null);
  /** 「不要再提醒我」:勾选后随确认上行 `auto_confirm: true`,服务端按本批
      媒体类型打开本项目对应的免确认开关;阈值与可预估判定在服务端。 */
  const [autoConfirm, setAutoConfirm] = useState(false);

  const t = useDirectorStudioT();
  const locked = answered || busy === true || pending !== null;
  /* 「本工作区后续的{图片}生成任务」:只列能免确认的三类,按出现顺序。 */
  const typeLabel = (block.mediaTypes ?? [])
    .filter((type): type is (typeof SKIPPABLE_MEDIA_TYPES)[number] =>
      (SKIPPABLE_MEDIA_TYPES as readonly string[]).includes(type)
    )
    .map((type) => t(`mediaTypes.${type}`))
    .join(t('spend.typeSeparator'));
  const task =
    block.kind === 'production_run'
      ? t('spend.productionTask')
      : (block.task ?? typeLabel);
  const spec = block.videoSpec
    ? [
        block.videoSpec.model,
        block.videoSpec.resolution,
        ...(block.videoSpec.aspectRatio
          ? [t('spend.aspect', { ratio: block.videoSpec.aspectRatio })]
          : []),
      ].join(' · ')
    : null;
  /* 整批制作没有「不再提醒」开关;不认识的类型(如 world)也不给勾。 */
  const canSkip = block.kind === 'spend' && typeLabel.length > 0;

  const submit = (action: string, displayText: string) => {
    if (locked) return;
    setPending(action === SPEND_GATE_CONFIRM_ACTION ? 'confirm' : 'dismiss');
    onAnswer(
      createUiBlockSubmission(
        [
          `Action: ${action}`,
          `kind: ${block.kind}`,
          ...(block.quoteId ? [`quote: ${block.quoteId}`] : []),
          `auto_confirm: ${autoConfirm && canSkip ? 'true' : 'false'}`,
        ].join('\n'),
        { displayText }
      )
    );
  };

  return (
    <div className="w-full max-w-[560px] rounded-[16px] border border-[#2D2D2D] bg-[#0f1011] p-4 text-[13px] leading-6 text-[#edeef0]">
      <p className="m-0">
        {spec
          ? t('spend.titleWithSpec', { spec, task })
          : t('spend.title', { task })}
      </p>
      <ol className="m-0 list-none p-0">
        {block.items.map((item, index) => (
          <li key={`${item.label}:${index}`}>
            {index + 1}. {item.label}
          </li>
        ))}
      </ol>
      <p className="m-0 mt-3">{t('spend.warning')}</p>
      <p className="m-0 mt-3">
        {block.estimable === false
          ? t('spend.unestimable')
          : t('spend.estimate', {
              credits: formatCredits(block.totalCredits),
            })}
      </p>

      {answered ? null : (
        <>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              disabled={locked}
              onClick={() =>
                submit(SPEND_GATE_CONFIRM_ACTION, t('spend.confirmed'))
              }
              className={PRIMARY_BUTTON_CLASS}
            >
              {pending === 'confirm' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : null}
              {t('spend.confirm')}
            </button>
            <button
              type="button"
              disabled={locked}
              onClick={() => submit(SPEND_GATE_DISMISS_ACTION, t('spend.wait'))}
              className={SECONDARY_BUTTON_CLASS}
            >
              {pending === 'dismiss' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : null}
              {t('spend.wait')}
            </button>
          </div>
          {canSkip ? (
            <label className="mt-3 flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={autoConfirm}
                disabled={locked}
                onChange={(event) => setAutoConfirm(event.target.checked)}
                className="mt-1 size-3.5 shrink-0 accent-[#fb23c2]"
              />
              <span>
                <span className="block text-[13px] text-[#edeef0]">
                  {t('spend.skipLabel', { types: typeLabel })}
                </span>
                <span className="block text-[11px] leading-5 text-[#8a9095]">
                  {t('spend.skipHint')}
                </span>
              </span>
            </label>
          ) : null}
        </>
      )}
    </div>
  );
}
