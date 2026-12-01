'use client';

import { useEffect, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import { RiLinkedinFill, RiTwitterXFill } from 'react-icons/ri';

import { cn } from '@/shared/lib/utils';

/**
 * 文章页右栏分享:X(intent/tweet 带 url+text)、LinkedIn(share-offsite)、
 * 复制链接;复制后 11px 提示淡入 2 秒。三颗 40px 圆钮,边 rgba(214,225,255,.1)。
 */
export function BlogShareRail({
  url,
  title,
  labels,
}: {
  url: string;
  title: string;
  labels: {
    x: string;
    linkedin: string;
    copy: string;
    copied: string;
    copyFailed: string;
  };
}) {
  const [status, setStatus] = useState('');
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    []
  );

  const flash = (text: string) => {
    setStatus(text);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setStatus(''), 2000);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      flash(labels.copied);
    } catch {
      flash(labels.copyFailed);
    }
  };

  const encodedUrl = encodeURIComponent(url);
  const encodedTitle = encodeURIComponent(title);
  const button =
    'flex h-[40px] w-[40px] items-center justify-center rounded-full border border-[rgba(214,225,255,0.1)] text-[rgba(255,255,255,0.4)] transition-colors hover:border-[rgba(255,255,255,0.25)] hover:text-white';

  return (
    <div
      className="flex flex-col items-center gap-[12px]"
      data-testid="blog-share"
    >
      <a
        href={`https://twitter.com/intent/tweet?url=${encodedUrl}&text=${encodedTitle}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={labels.x}
        title={labels.x}
        className={button}
      >
        <RiTwitterXFill size={14} aria-hidden="true" />
      </a>
      <a
        href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={labels.linkedin}
        title={labels.linkedin}
        className={button}
      >
        <RiLinkedinFill size={14} aria-hidden="true" />
      </a>
      <button
        type="button"
        onClick={copy}
        aria-label={labels.copy}
        title={labels.copy}
        className={cn(button, 'cursor-pointer')}
      >
        <Link2 size={16} aria-hidden="true" />
      </button>
      <span
        className={cn('blog-share-status', status && 'is-visible')}
        role="status"
        aria-live="polite"
      >
        {status}
      </span>
    </div>
  );
}
