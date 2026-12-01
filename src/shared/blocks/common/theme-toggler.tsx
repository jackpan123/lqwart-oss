'use client';

import { useEffect, useState } from 'react';

import { AnimatedThemeToggler } from '@/shared/components/magicui/animated-theme-toggler';

/** Light/dark switch. Rendered after mount so the icon reflects the stored theme. */
export function ThemeToggler({ className }: { className?: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready ? <AnimatedThemeToggler className={className} /> : null;
}
