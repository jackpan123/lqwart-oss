'use client';

/**
 * Audio Model 选择浮层 —— voice-over 点「Audio Model」行后**整块替换**右面板
 *
 * 一句描述,当前模型行常亮。选中即切换 —— 由调用方决定切换语义(voice-over
 *
 * 未上架的档(registry 投影 null)**列出来但禁用**:藏掉会让人以为我们只有
 * 一个模型,禁用 + 原价签缺席才是「暂缺」的真实表达。
 */
import type { ReactNode } from 'react';

import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';

import { X } from 'lucide-react';
export type ModelChoice = {
  /** 切换落点的标识(voice-over 用 URL 段)。 */
  key: string;
  name: string;
  description: string;
  popular?: boolean;
  /** 48px 槽里的 24px 图标。 */
  icon: ReactNode;
  /** false = 这一档未上架(registry 投影 null),禁用不可选。 */
  available: boolean;
};

function CloseIcon() {
  return (
    <X size={16} aria-hidden />
  );
}

export function ModelSelectOverlay({
  title = 'Audio Model',
  choices,
  activeKey,
  onPick,
  onClose,
}: {
  title?: string;
  choices: ModelChoice[];
  activeKey: string;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[20px] border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.3)]">
      <div className="flex h-[56px] shrink-0 items-center gap-[8px] px-[19px]">
        <h3 className="min-w-0 flex-1 truncate font-sans text-[16px] leading-[24px] font-semibold text-white">
          {formCopy(title)}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label={formCopy(`Close ${title.toLowerCase()} picker`)}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] !border-0 !bg-transparent text-[#b0b4ba] transition-colors hover:!bg-[rgba(221,234,248,0.08)]"
        >
          <CloseIcon />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-[4px] overflow-y-auto px-[12px] pb-[12px]">
        {choices
          .filter((choice) => choice.available)
          .map((choice) => {
            const active = choice.key === activeKey;
            return (
              <button
                key={choice.key}
                type="button"
                disabled={!choice.available}
                onClick={() => onPick(choice.key)}
                className={`flex w-full cursor-pointer items-center gap-[12px] rounded-[16px] !border-0 px-[12px] py-[10px] text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  active
                    ? '!bg-[rgba(211,237,248,0.11)]'
                    : '!bg-transparent hover:!bg-[rgba(221,234,248,0.06)]'
                }`}
              >
                <span className="flex size-[48px] shrink-0 items-center justify-center overflow-hidden rounded-[12px] bg-[rgba(214,225,255,0.04)] p-[8px] text-[#edeef0]">
                  <span className="relative flex size-[24px] shrink-0 items-center justify-center overflow-hidden">
                    {choice.icon}
                  </span>
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                  <span className="flex items-center gap-[8px]">
                    <span className="truncate text-[14px] leading-[20px] font-semibold text-white">
                      {choice.name}
                    </span>
                    {choice.popular ? (
                      <span className="shrink-0 rounded-[6px] bg-[rgba(255,196,84,0.16)] px-[6px] py-[2px] text-[10px] leading-[14px] font-semibold text-[#ffc454]">
                        {formCopy('Popular')}
                      </span>
                    ) : null}
                    {!choice.available ? (
                      <span className="shrink-0 rounded-[6px] bg-[rgba(221,234,248,0.08)] px-[6px] py-[2px] text-[10px] leading-[14px] font-medium text-[#696e77]">
                        {formCopy('Unavailable')}
                      </span>
                    ) : null}
                  </span>
                  <span className="line-clamp-1 text-[12px] leading-[16px] text-[#696e77]">
                    {formCopy(choice.description)}
                  </span>
                </span>
              </button>
            );
          })}
      </div>
    </div>
  );
}
