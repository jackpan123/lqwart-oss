'use client';

/**
 * 「Leave this page?」二次确认 —— Describe / Build 两条全屏流共用。
 *
 * 已经生成过候选(jobId 非空)才拦;勾选 `Don't show this again` 记一个
 *
 * localStorage 读写都包 try/catch:隐私模式/禁存储环境下按「没勾过」处理,
 * 弹窗照弹 —— 宁可多问一次,不能静默丢一批没定稿的候选。
 */
import { useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';

const DISMISS_KEY = 'character-leave-dialog-dismissed';

export function isLeaveConfirmDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function LeaveConfirmDialog({
  open,
  onStay,
  onLeave,
}: {
  open: boolean;
  onStay: () => void;
  /** 用户确认离开(勾了「不再提示」时本组件已先写入 localStorage)。 */
  onLeave: () => void;
}) {
  const [dontShowAgain, setDontShowAgain] = useState(false);

  const leave = () => {
    if (dontShowAgain) {
      try {
        window.localStorage.setItem(DISMISS_KEY, '1');
      } catch {
        // 存不进就存不进:下次还会再问,不影响本次离开。
      }
    }
    onLeave();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onStay()}>
      <DialogContent
        data-testid="character-leave-dialog"
        className="max-w-md gap-0 rounded-[16px] border-[rgba(214,225,255,0.1)] bg-[#232527] p-5 text-[#edeef0] sm:max-w-md"
      >
        <DialogTitle className="text-[16px] font-bold">
          Leave this page?
        </DialogTitle>
        <DialogDescription className="mt-2 text-[13px] leading-5 text-[#b0b4ba]">
          If you leave this page, you won&apos;t be able to set any of these as
          a character. Don&apos;t worry, all images will be saved to
          &quot;Creation History&quot;.
        </DialogDescription>

        <label className="mt-4 flex w-fit cursor-pointer items-center gap-2 text-[12px] text-[#9ba1a6]">
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(event) => setDontShowAgain(event.target.checked)}
            className="size-3.5 accent-[#fb23c2]"
          />
          Don&apos;t show this again
        </label>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            data-testid="character-leave-stay"
            onClick={onStay}
            className="h-9 cursor-pointer rounded-[9px] bg-white/[0.08] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-white/[0.14]"
          >
            Stay
          </button>
          <button
            type="button"
            data-testid="character-leave-leave"
            onClick={leave}
            className="h-9 cursor-pointer rounded-[9px] bg-[#cb28ad] px-4 text-[13px] font-semibold text-white transition-all hover:brightness-110"
          >
            Leave
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
