import type { ImgHTMLAttributes, ReactElement } from 'react';

/** Shared by the chat welcome and run-mode confirmation. Mirrored display asset. */
export function OriMascot({
  size = 56,
  fit = 'contain',
  className,
  decoding,
  loading,
  style,
}: {
  size?: number;
  fit?: 'contain' | 'cover';
} & Pick<
  ImgHTMLAttributes<HTMLImageElement>,
  'className' | 'decoding' | 'loading' | 'style'
>): ReactElement {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/logo.png"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      decoding={decoding}
      loading={loading}
      style={style}
      className={`shrink-0 ${fit === 'cover' ? 'object-cover' : 'object-contain'} ${className ?? ''}`}
    />
  );
}
