import { useEffect, useState } from 'react';

const MOBILE_MAX_WIDTH = 767;

/**
 * Whether the viewport is phone-sized. Always false during SSR and the first
 * client render, so hydration matches the server output.
 */
export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState<boolean | null>(null);
  useEffect(() => {
    const list = window.matchMedia?.(`(max-width: ${MOBILE_MAX_WIDTH}px)`);
    const sync = () => setMobile(list ? list.matches : window.innerWidth <= MOBILE_MAX_WIDTH);
    sync();
    list?.addEventListener('change', sync);
    return () => list?.removeEventListener('change', sync);
  }, []);
  return mobile ?? false;
}
