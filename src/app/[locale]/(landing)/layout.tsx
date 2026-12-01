import { ReactNode } from 'react';

import { LocaleDetector } from '@/shared/blocks/common';
import { MarketingFooter } from '@/shared/blocks/home-landing/marketing-footer';
import { MarketingHeader } from '@/shared/blocks/home-landing/marketing-header';

export default function LandingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="dark min-h-screen w-full bg-[#090a0a] text-[#eeedf0]">
      <LocaleDetector />
      <MarketingHeader />
      {children}
      <MarketingFooter />
    </div>
  );
}
