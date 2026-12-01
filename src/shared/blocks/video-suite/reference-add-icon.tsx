import { ArrowLeftRight, Image, Music, Plus, Video } from 'lucide-react';

const KIND_GLYPH = { image: Image, video: Video, audio: Music } as const;

/** Media glyph with a small plus badge, used on the "add reference" buttons. */
export function ReferenceAddIcon({
  kind,
}: {
  kind: 'image' | 'video' | 'audio';
}) {
  const Glyph = KIND_GLYPH[kind];
  return (
    <span aria-hidden className="relative inline-flex size-[30px] shrink-0">
      <span className="absolute inset-0 flex items-center justify-center [mask-image:radial-gradient(circle_at_74%_75%,transparent_23.5%,black_24%)]">
        <Glyph className="size-[72%]" strokeWidth={1.75} />
      </span>
      <Plus
        className="absolute right-[4%] bottom-[3%] size-[46%]"
        strokeWidth={2.5}
      />
    </span>
  );
}

/** Swap glyph on the inline frame card. */
export function ReferenceFrameSwapIcon() {
  return <ArrowLeftRight className="size-4" aria-hidden />;
}
