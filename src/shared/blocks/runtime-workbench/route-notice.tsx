'use client';

/**
 * 深链提示条 —— 「你点的那个模型退役了 / 现在用不了,已经把你带到默认模型」。
 *
 * 两条纪律:
 *
 * ① **只认白名单里的两个值**。这个值最终来自 URL 上的 `?model_notice=`,是用户
 *   可控输入;把它当文案渲染出去就是一个「让别人替我们说话」的入口(钓鱼文案、
 *   假客服链接)。认不出来的值一个字都不显示 —— 连「未知提示」都不显示。
 *
 * ② **不挡面板**。它是一条可关掉的横幅,不是模态:用户点进来是要干活的,一个
 *   必须先关掉的弹层只会被无意识地点掉,连看都不会看。
 */
import { useState } from 'react';

export type RouteNoticeKind = 'retired' | 'unavailable';

const NOTICE_TEXT: Record<RouteNoticeKind, string> = {
  retired:
    'That model has been retired. You are looking at the current default instead.',
  unavailable:
    'That model is not available right now. You are looking at the current default instead.',
};

const isRouteNoticeKind = (value: unknown): value is RouteNoticeKind =>
  value === 'retired' || value === 'unavailable';

export function RouteNotice({ notice }: { notice?: string }) {
  const [dismissed, setDismissed] = useState(false);

  if (!isRouteNoticeKind(notice) || dismissed) return null;

  return (
    <div
      data-route-notice={notice}
      role="status"
      className="flex items-start justify-between gap-3 rounded-xl border border-amber-400/25 bg-amber-400/5 px-3 py-2 text-xs text-amber-100/80"
    >
      <span>{NOTICE_TEXT[notice]}</span>
      <button
        type="button"
        data-route-notice-dismiss={notice}
        onClick={() => setDismissed(true)}
        aria-label="Dismiss notice"
        className="shrink-0 rounded-full px-2 text-amber-100/60 hover:text-amber-100"
      >
        ×
      </button>
    </div>
  );
}

export default RouteNotice;
