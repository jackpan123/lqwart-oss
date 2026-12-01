'use client';

import { useState } from 'react';
import { ArrowRight, Images, Video } from 'lucide-react';

import {
  MediaGroupCard,
  type MediaGroupKind,
} from '@/shared/blocks/agent-chat/message-cards';
import { assetUrl, videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';

import { useDirectorStudioT } from './director-studio-i18n';

/** Compact result receipt; full previews and downloads stay one click away. */
export function DirectorResultCard({
  kind,
  keys,
  model,
}: {
  kind: MediaGroupKind;
  keys: string[];
  model?: string;
}) {
  const [open, setOpen] = useState(false);
  const t = useDirectorStudioT();
  const first = assetUrl(keys[0]);
  if (kind === 'audio')
    return <MediaGroupCard kind={kind} keys={keys} model={model} />;
  const Icon = kind === 'video' ? Video : Images;
  const title = t(
    kind === 'video' ? 'chat.videoResults' : 'chat.imageResults',
    { count: keys.length }
  );
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-16 w-full items-center gap-4 overflow-hidden rounded-[18px] bg-[#232323] pr-4 text-left hover:bg-[#2a2a2a]"
        aria-label={`${title} ${t('chat.details')}`}
      >
        <span className="relative flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden bg-white/5">
          {first ? (
            <img
              src={kind === 'video' ? videoFrameUrl(first, 160) : first}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <Icon size={22} />
          )}
        </span>
        <span className="flex-1 text-base font-medium">{title}</span>
        <span className="flex items-center gap-1 text-xs text-white/50">
          {t('chat.details')}
          <ArrowRight size={13} />
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl border-white/10 bg-[#171717] text-white">
          <DialogTitle>{title}</DialogTitle>
          <MediaGroupCard kind={kind} keys={keys} model={model} />
        </DialogContent>
      </Dialog>
    </>
  );
}
