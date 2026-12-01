import Image from 'next/image';

import { Link } from '@/core/i18n/navigation';
import { cn } from '@/shared/lib/utils';

import { SUITE_TOOLS } from './data';
import type { SuiteTool } from './types';
import { CornerGlowBorder, GradientTitle, SectionHeading } from './ui';

/** Green rim, tint and inner glow that replace the corner border on hover. */
const HOVER_GLOW: React.CSSProperties = {
  border: '1.5px solid rgba(22,216,102,1)',
  background: 'rgba(22,216,102,0.10)',
  boxShadow:
    '0 -8px 24px 0 rgba(22,216,102,0.45) inset, 0 2px 6px 0 rgba(22,216,102,0.40) inset, 0 -4px 8px 0 rgba(22,216,102,0.60) inset',
};

function SuiteCard({
  tool,
  className,
}: {
  tool: SuiteTool;
  className?: string;
}) {
  return (
    <Link
      href={tool.href}
      className={cn(
        'group relative mx-auto h-full w-full max-w-[520px] cursor-pointer overflow-hidden rounded-[20px] transition-transform duration-200 active:opacity-[0.88]',
        className
      )}
    >
      <CornerGlowBorder className="transition-opacity duration-300 group-hover:opacity-0" />
      <div
        className="pointer-events-none absolute inset-0 rounded-[20px] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={HOVER_GLOW}
      />

      <div className="relative flex h-full items-start gap-1 rounded-[20px] p-2 md:flex-row-reverse md:gap-6">
        <div className="relative size-[80px] shrink-0 overflow-hidden rounded-[14px] md:size-[120px]">
          <Image
            src={tool.image}
            alt={tool.title}
            fill
            sizes="120px"
            unoptimized
            className="object-cover"
          />
        </div>
        <div className="flex h-full min-w-0 flex-1 flex-col gap-0.5 px-3 py-2 md:gap-1">
          <h3 className="font-display flex w-full items-center gap-1.5 overflow-hidden text-base leading-6 font-medium tracking-[-0.2px] whitespace-nowrap md:text-lg md:leading-7">
            <GradientTitle text={tool.title} />
            {tool.badge === 'NEW' ? (
              <span className="shrink-0 rounded-full bg-[rgba(34,255,70,0.12)] px-1.5 text-[11px] leading-4 font-bold text-[#16d866] italic">
                NEW
              </span>
            ) : null}
          </h3>
          <p className="line-clamp-2 text-[14px] leading-5 font-normal text-[#696e77] transition-colors duration-300 group-hover:text-[#8ff0b6]">
            {tool.description}
          </p>
        </div>
      </div>
    </Link>
  );
}

export function SuiteGrid() {
  return (
    <div className="flex w-full flex-col items-center gap-4 md:max-w-[1800px] md:gap-6">
      <SectionHeading title="Start with a tool" more="/suite/image" />

      {/* Mobile: paired columns in a native scroller. */}
      <div className="scrollbar-hide flex w-full gap-2 overflow-x-auto md:hidden">
        {Array.from(
          { length: Math.ceil(SUITE_TOOLS.length / 2) },
          (_, column) => (
            <div
              key={column}
              className="flex min-w-[320px] shrink-0 flex-col gap-2"
            >
              {SUITE_TOOLS.slice(column * 2, column * 2 + 2).map((tool) => (
                <SuiteCard key={tool.title} tool={tool} />
              ))}
            </div>
          )
        )}
      </div>

      {/* Desktop: two rows, extra cards clipped — the reference does the same
          when auto-fill drops the column count. */}
      <div className="hidden w-full md:grid md:max-h-[284px] md:auto-rows-[136px] md:grid-cols-[repeat(auto-fill,minmax(330px,1fr))] md:gap-3 md:overflow-hidden">
        {SUITE_TOOLS.map((tool) => (
          <SuiteCard key={tool.title} tool={tool} />
        ))}
      </div>
    </div>
  );
}
