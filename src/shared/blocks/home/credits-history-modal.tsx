'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Clapperboard,
  Globe,
  Image as ImageIcon,
  Music,
  ReceiptText,
  Video,
} from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { OaClose, OaCreditsGem } from '@/shared/blocks/icons/oa';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { useAppContext } from '@/shared/contexts/app';
import type { CreditLedgerEntry } from '@/shared/contracts/credits';
import { creditLedgerEntryTitle } from '@/shared/lib/credit-ledger-title';

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'spent', label: 'Spent' },
  { key: 'granted', label: 'Granted' },
  { key: 'refunded', label: 'Refunded' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const EMPTY_COPY: Record<TabKey, string> = {
  all: 'No credit activity yet.',
  spent: 'Nothing spent yet.',
  granted: 'No grants yet.',
  refunded: 'No refunds yet.',
};

function EntryIcon({ entry }: { entry: CreditLedgerEntry }) {
  const cls = 'size-4 text-[#edeef0]';
  if (entry.kind === 'granted') return <ReceiptText className={cls} />;
  const family = entry.capability?.split('.')[0];
  if (family === 'image') return <ImageIcon className={cls} />;
  if (family === 'video') return <Video className={cls} />;
  if (family === 'audio') return <Music className={cls} />;
  if (family === 'world') return <Globe className={cls} />;
  if (family === 'director') return <Clapperboard className={cls} />;
  return <ImageIcon className={cls} />;
}

function formatTime(iso: string | number | Date): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/**
 * Credits History modal. URL-driven by
 * the `creditLedger` query param (value = entry point); infinite scroll in
 * pages of 20 on a createdAt cursor.
 */
export function CreditsHistoryModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { credits, refreshCredits } = useAppContext();
  const [tab, setTab] = useState<TabKey>('all');
  const [items, setItems] = useState<CreditLedgerEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const requestSeq = useRef(0);

  const fetchPage = useCallback(
    async (forTab: TabKey, cursor: string | null) => {
      const seq = ++requestSeq.current;
      setLoading(true);
      setFailed(false);
      try {
        const resp = await fetch('/api/user/get-credit-ledger', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: forTab,
            ...(cursor ? { cursor } : {}),
          }),
        });
        const { code, data } = await resp.json();
        if (seq !== requestSeq.current) return;
        if (code !== 0) throw new Error('ledger request failed');
        setItems((prev) => (cursor ? [...prev, ...data.items] : data.items));
        setNextCursor(data.nextCursor);
      } catch {
        // A failed FIRST page must not masquerade as the empty state (cold
        // starts do this in production) — surface a retry instead. A failed
        // later page keeps the list; scrolling again retries.
        if (seq === requestSeq.current && !cursor) setFailed(true);
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    []
  );

  // Opening resets to the All tab and refreshes both feed and balance.
  useEffect(() => {
    if (!open) return;
    setTab('all');
    setItems([]);
    setNextCursor(null);
    fetchPage('all', null);
    refreshCredits();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run on open only
  }, [open]);

  const switchTab = (next: TabKey) => {
    if (next === tab) return;
    setTab(next);
    setItems([]);
    setNextCursor(null);
    fetchPage(next, null);
  };

  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    if (loading || !nextCursor) return;
    const el = event.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) {
      fetchPage(tab, nextCursor);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="bg-[rgba(9,9,10,0.7)] backdrop-blur-[30px]"
        className="data-[state=open]:slide-in-from-bottom-2 data-[state=closed]:zoom-out-[0.98] data-[state=open]:zoom-in-[0.98] flex h-full max-h-full w-full max-w-full flex-col gap-0 overflow-hidden rounded-none border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-0 [font-family:ui-sans-serif,system-ui,sans-serif] text-[#edeef0] [color-scheme:normal] shadow-[0px_12px_48px_0px_rgba(0,0,0,0.25)] outline-none sm:max-w-full md:h-[680px] md:max-h-none md:max-w-[600px] md:rounded-[24px]"
      >
        {/* Current reference: full-screen below 768px; the header itself owns
            its 40px close target and safe-area padding, not an absolute icon. */}
        <div className="flex shrink-0 items-center gap-2 py-3 pr-3 pl-5 max-md:pt-[calc(0.75rem+env(safe-area-inset-top))]">
          <DialogTitle className="min-w-0 flex-1 truncate [font-family:ui-sans-serif,system-ui,sans-serif] text-[16px] leading-6 font-bold tracking-[-0.12px] text-[#edeef0]">
            Credits History
          </DialogTitle>
          <DialogClose asChild>
            <button
              type="button"
              aria-label="Close"
              className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-[#edeef0] transition-colors hover:bg-[#ddeaf814] focus-visible:outline-none"
            >
              <OaClose size={20} />
            </button>
          </DialogClose>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 px-2 pb-2 max-md:pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          <div className="flex h-20 shrink-0 items-center gap-4 rounded-[16px] bg-[rgba(214,225,255,0.04)] p-4 shadow-[inset_0px_1px_0px_0px_rgba(221,234,248,0.08)] md:p-5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[rgba(214,225,255,0.04)]">
              <OaCreditsGem
                size={20}
                className="text-[rgba(31,254,119,0.847059)]"
              />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[24px] leading-7 font-bold tracking-tight text-[#1dda68] tabular-nums">
                {credits ? credits.availableCredits.toLocaleString() : '—'}
              </span>
              <span className="truncate text-[12px] leading-4 text-[#696e77]">
                credits remaining
              </span>
            </span>
            <Link
              href="/pricing"
              className="flex h-10 shrink-0 items-center justify-center rounded-[10px] bg-[#16d866] px-4 text-[14px] leading-5 font-medium whitespace-nowrap text-[#0c130d] transition-opacity hover:opacity-90"
            >
              Purchase Credits
            </Link>
          </div>

          <div className="scrollbar-hide flex shrink-0 items-center gap-1 overflow-x-auto px-1">
            {TABS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => switchTab(key)}
                className={
                  key === tab
                    ? 'h-8 shrink-0 cursor-pointer rounded-full bg-[#edeef0] px-3 text-[13px] font-bold text-[#111113] shadow-[inset_0px_1px_0px_0px_white] outline-none hover:bg-white'
                    : 'h-8 shrink-0 cursor-pointer rounded-full px-3 text-[13px] font-semibold text-[#edeef0] outline-none hover:bg-[#ddeaf814]'
                }
              >
                {label}
              </button>
            ))}
          </div>

          <div
            onScroll={handleScroll}
            className="min-h-0 flex-1 overflow-y-auto rounded-[16px] bg-[rgba(214,225,255,0.04)] p-5 shadow-[inset_0px_1px_0px_0px_rgba(221,234,248,0.08)]"
          >
            {items.length === 0 && failed && !loading ? (
              <div className="flex h-full flex-col items-center justify-center gap-3">
                <p className="text-[14px] font-medium text-[#edeef0]">
                  Couldn&apos;t load your history
                </p>
                <button
                  type="button"
                  onClick={() => fetchPage(tab, null)}
                  className="h-8 cursor-pointer rounded-full bg-[#edeef0] px-3.5 text-[13px] font-bold text-[#111113] transition-opacity hover:opacity-90"
                >
                  Retry
                </button>
              </div>
            ) : items.length === 0 && !loading ? (
              <div className="flex h-full flex-col items-center justify-center gap-1.5">
                <p className="text-[14px] font-medium text-[#edeef0]">
                  Nothing here yet
                </p>
                <p className="text-[12px] text-[#696e77]">{EMPTY_COPY[tab]}</p>
              </div>
            ) : (
              items.map((entry, index) => (
                <div key={entry.id}>
                  {index > 0 && (
                    <div className="my-4 h-px w-full bg-[#edeef0]/10" />
                  )}
                  <div className="flex items-center gap-4">
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[rgba(214,225,255,0.04)]">
                      <EntryIcon entry={entry} />
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[15px] leading-6 font-medium text-[#edeef0]">
                            {creditLedgerEntryTitle(entry)}
                          </span>
                          {entry.kind !== 'spent' && (
                            <span className="shrink-0 rounded-[6px] bg-[#16d866]/15 px-1.5 py-0.5 text-[10px] leading-4 font-semibold text-[#1dda68]">
                              {entry.kind === 'granted'
                                ? 'Granted'
                                : 'Refunded'}
                            </span>
                          )}
                        </span>
                        <span
                          className={
                            entry.kind === 'spent'
                              ? 'shrink-0 text-[16px] leading-6 font-semibold text-[#edeef0]'
                              : 'shrink-0 text-[16px] leading-6 font-semibold text-[#1dda68]'
                          }
                        >
                          {entry.kind === 'spent' ? '-' : '+'}
                          {entry.credits.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[12px] leading-4 font-medium text-[#696e77]">
                          {formatTime(entry.createdAt)}
                        </span>
                        {entry.kind === 'spent' && (
                          <span className="text-[12px] leading-4 text-[#696e77]">
                            1 × {entry.credits.toLocaleString()} credits
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
            {loading && (
              <div className="flex justify-center py-4">
                <span className="size-5 animate-spin rounded-full border-2 border-white/20 border-t-white/70" />
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
