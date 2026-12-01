import type { LucideIcon, LucideProps } from 'lucide-react';

export type AppIconProps = Omit<LucideProps, 'ref'>;

export type IconVariant = {
  /** Default pixel size when the caller passes neither `size` nor width/height. */
  size?: number;
  /** Render the glyph filled with currentColor. */
  fill?: boolean;
  stroke?: number;
};

/**
 * Wraps a lucide-react icon (ISC licence) with app defaults: stroke 1.75,
 * `currentColor`, and `aria-hidden` unless the caller provides an aria-label.
 * Accepts the usual SVG props, so it can stand in for hand-written SVG icons.
 */
export function lucideIcon(Icon: LucideIcon, variant: IconVariant = {}) {
  function AppIcon({ size, strokeWidth, fill, ...props }: AppIconProps) {
    const labelled = props['aria-label'] != null;
    return (
      <Icon
        size={size ?? variant.size ?? 24}
        strokeWidth={strokeWidth ?? variant.stroke ?? 1.75}
        fill={fill ?? (variant.fill ? 'currentColor' : 'none')}
        aria-hidden={labelled ? undefined : true}
        {...props}
      />
    );
  }
  AppIcon.displayName = `AppIcon(${Icon.displayName ?? 'Icon'})`;
  return AppIcon;
}

/** Monogram badge (rounded square + initials) for third-party providers. */
export function MonogramBadge({
  text,
  color,
  size = 24,
  className,
}: {
  text: string;
  color: string;
  size?: number;
  className?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect width="24" height="24" rx="6" fill={color} />
      <text
        x="12"
        y="12"
        dominantBaseline="central"
        textAnchor="middle"
        fill="#fff"
        fontSize={text.length > 1 ? 10 : 13}
        fontWeight={700}
        fontFamily="system-ui, sans-serif"
      >
        {text}
      </text>
    </svg>
  );
}
