'use client';

/**
 * Choose a character —— Quick Starts 后四张卡(Character Image / Character
 *
 * 列的是 kind='character' 的实体;点选一个就 stash handoff 并跳目标工具面
 * (载荷形状由 CHARACTER_USE_TARGETS 定,与库页 Use ⌄ 同一份词表)。
 * 空库时给「先建角色」的引导。
 */

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { Loader2 } from 'lucide-react';

import { useRouter } from '@/core/i18n/navigation';
import { stashHandoff } from '@/shared/blocks/image-suite/handoff';
import { CreativeEntity } from '@/shared/contracts/creative-entities';
import { itemEnvelope } from '@/shared/contracts/http-envelope';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { z } from 'zod';

import type { CharacterUseTarget } from './data';

const ListEnvelope = itemEnvelope(
  z.object({ entities: z.array(CreativeEntity) })
);

export function CharacterPickerDialog({
  target,
  onClose,
  onCreateInstead,
}: {
  /** 非 null 即打开;决定选中后跳哪个工具面。 */
  target: CharacterUseTarget | null;
  onClose: () => void;
  /** 空库引导:去建角色(宿主开三选一)。 */
  onCreateInstead: () => void;
}) {
  const router = useRouter();
  const [entities, setEntities] = useState<CreativeEntity[] | null>(null);

  const open = target !== null;

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/creative-entities?kind=character');
      const parsed = ListEnvelope.safeParse(await res.json());
      setEntities(parsed.success ? parsed.data.data.entities : []);
    } catch {
      setEntities([]);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setEntities(null);
      void load();
    }
  }, [open, load]);

  if (!target) return null;

  const pick = (entity: CreativeEntity) => {
    stashHandoff(target.build(entity));
    onClose();
    router.push(target.href);
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        data-testid="character-picker-dialog"
        className="sm:max-w-[680px] max-h-[80vh] max-w-[680px] gap-0 overflow-y-auto rounded-[16px] border-[rgba(214,225,255,0.1)] bg-[#17181a] p-6 text-[#edeef0]"
      >
        <DialogTitle className="text-center font-display text-[24px] font-bold">
          <span className="bg-[linear-gradient(90deg,#ff3bcd,#ff87e2)] bg-clip-text text-transparent">
            Choose
          </span>{' '}
          a character
        </DialogTitle>
        <DialogDescription className="mt-1 text-center text-[13px] text-[#9ba1a6]">
          Create a character first, then bring them into your images, videos,
          and all kinds of creative projects.
        </DialogDescription>

        {entities === null ? (
          <div className="flex h-[200px] items-center justify-center">
            <Loader2 size={18} className="animate-spin text-[#5c6166]" />
          </div>
        ) : entities.length === 0 ? (
          <div className="flex h-[200px] flex-col items-center justify-center gap-3">
            <p className="text-[13px] text-[#9ba1a6]">
              No characters yet — create one first.
            </p>
            <button
              type="button"
              data-testid="character-picker-create"
              onClick={onCreateInstead}
              className="h-9 cursor-pointer rounded-full bg-[#fb23c2] px-4 text-[13px] font-semibold text-white transition-all hover:brightness-110"
            >
              Create Character
            </button>
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-4 gap-3 max-sm:grid-cols-2">
            {entities.map((entity) => (
              <button
                key={entity.id}
                type="button"
                data-testid="character-picker-item"
                onClick={() => pick(entity)}
                className="group flex cursor-pointer flex-col gap-1.5"
              >
                <span className="relative block aspect-[3/4] overflow-hidden rounded-[12px] border border-transparent bg-[#101112] transition-colors group-hover:border-[#ff3bcd]">
                  {entity.thumbUrl && (
                    <Image
                      src={entity.thumbUrl}
                      alt=""
                      fill
                      unoptimized
                      sizes="150px"
                      className="object-cover"
                    />
                  )}
                </span>
                <span className="truncate text-center text-[12px] text-[#9ba1a6] group-hover:text-white">
                  {entity.name}
                </span>
              </button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
