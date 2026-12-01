import type { SVGProps } from 'react';
import { ChevronRight, CircleHelp, LayoutGrid, List } from 'lucide-react';

type Props = SVGProps<SVGSVGElement> & { size?: number };

/** Small glyphs used by the suite header and tool picker (Lucide). */
export function SuiteArrowRight({ size = 16, ...props }: Props) {
  return <ChevronRight size={size} aria-hidden="true" {...props} />;
}

export function SuiteListView({ size = 16, ...props }: Props) {
  return <List size={size} aria-hidden="true" {...props} />;
}

export function SuiteGridView({ size = 16, ...props }: Props) {
  return <LayoutGrid size={size} aria-hidden="true" {...props} />;
}

export function SuiteQuestionMark({ size = 16, ...props }: Props) {
  return <CircleHelp size={size} aria-hidden="true" {...props} />;
}
