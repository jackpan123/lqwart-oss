'use client';

import { useState } from 'react';
import { Heart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { usePathname } from '@/core/i18n/navigation';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';

import { FEEDBACK_EMOJIS } from './assets';

/** Operator contact address; the support hint is hidden when it is not configured. */
const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? '';

type Rating = (typeof FEEDBACK_EMOJIS)[number]['key'];

/**
 * Feedback modal. URL-driven by
 * `?feedback=1`; Submit unlocks on non-empty text (a face alone does not),
 * matching the reference.
 */
export function FeedbackModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('common.topbar');
  const pathname = usePathname();
  const [rating, setRating] = useState<Rating | null>(null);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = content.trim().length > 0 && !submitting;

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setRating(null);
      setContent('');
    }
    onOpenChange(next);
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const resp = await fetch('/api/user/submit-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: content.trim(),
          ...(rating ? { rating } : {}),
          page: pathname,
        }),
      });
      const { code } = await resp.json();
      if (code !== 0) throw new Error('submit failed');
      toast(t('feedback_thanks'));
      handleOpenChange(false);
    } catch {
      toast.error(t('feedback_failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        overlayClassName="bg-[rgba(9,9,10,0.7)] backdrop-blur-[30px]"
        className="flex w-[600px] max-w-[calc(100%-2rem)] flex-col gap-0 rounded-[24px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] px-2 pt-8 pb-2 text-[#edeef0] sm:max-w-[600px]"
      >
        <DialogTitle className="text-center text-[26px] leading-9 font-bold text-[#edeef0]">
          Your{' '}
          <span className="bg-gradient-to-r from-[#ff8bd8] to-[#fb23c2] bg-clip-text text-transparent">
            feedback
          </span>{' '}
          helps us improve
        </DialogTitle>

        <div className="mt-3 px-6 text-center text-[12px] leading-4 text-[#b0b4ba]">
          <p>
            This form is for{' '}
            <span className="font-bold text-[#edeef0]">
              product feedback and feature requests only.
            </span>
          </p>
          {SUPPORT_EMAIL ? (
            <p className="mt-1">
              For technical issues or account support, please email{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="font-bold text-[#edeef0] underline">
                {SUPPORT_EMAIL}
              </a>
              .
            </p>
          ) : null}
        </div>

        <div className="mt-6 flex items-center justify-center">
          {FEEDBACK_EMOJIS.map(({ key, label, emoji }) => {
            const selected = rating === key;
            return (
              <button
                key={key}
                type="button"
                aria-label={label}
                aria-pressed={selected}
                onClick={() => setRating(selected ? null : key)}
                className="relative flex size-[88px] cursor-pointer items-center justify-center rounded-full"
              >
                {selected && (
                  <span className="absolute inset-1.5 rounded-full bg-white shadow-[0px_2px_12px_0px_rgba(0,0,0,0.35)]" />
                )}
                <span
                  aria-hidden
                  className={
                    selected
                      ? 'relative text-[52px] leading-none'
                      : 'text-[52px] leading-none opacity-30 transition-opacity hover:opacity-60'
                  }
                >
                  {emoji}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 px-2">
          <textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Tell us more about your experience."
            className="h-[240px] w-full resize-none rounded-[12px] border border-[rgba(214,225,255,0.04)] bg-[#101112] p-3 text-[14px] text-[#edeef0] placeholder:text-[#696e77] focus:outline-none"
          />
        </div>

        <div className="mt-2 flex items-center justify-between px-2 pb-1">
          <span className="flex items-center gap-1 text-[12px] text-[#696e77]">
            Built with
            <Heart className="size-3.5 fill-[#fb23c2] text-[#fb23c2]" />
            by lqwart
          </span>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className={
              canSubmit
                ? 'h-8 cursor-pointer rounded-[10px] bg-[#edeef0] px-3.5 text-[13px] font-medium text-[#111113] transition-opacity hover:opacity-90'
                : 'h-8 cursor-not-allowed rounded-[10px] bg-[rgba(221,234,248,0.08)] px-3.5 text-[13px] font-medium text-[rgba(217,237,255,0.36)]'
            }
          >
            Submit
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
