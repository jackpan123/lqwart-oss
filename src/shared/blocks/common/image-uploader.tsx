'use client';

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { ImagePlus, RefreshCw, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { cn } from '@/shared/lib/utils';

export type UploadStatus = 'idle' | 'uploading' | 'uploaded' | 'error';

/** What onChange reports for each slot. */
export interface ImageUploaderValue {
  id: string;
  preview: string;
  url?: string;
  status: UploadStatus;
  size?: number;
}

interface ImageUploaderProps {
  allowMultiple?: boolean;
  maxImages?: number;
  maxSizeMB?: number;
  title?: string;
  emptyHint?: string;
  className?: string;
  /** Already-stored image URLs to start with (and to follow when they change). */
  defaultPreviews?: string[];
  /** Also record uploads in the user's upload history (lets other features verify ownership of the URL). */
  history?: boolean;
  onChange?: (items: ImageUploaderValue[]) => void;
}

/** A slot plus the token of its latest upload, so a slower earlier upload cannot overwrite a newer file. */
type Slot = ImageUploaderValue & { token?: string };

async function uploadImage(file: File, history: boolean): Promise<string> {
  const body = new FormData();
  body.append('files', file);
  if (history) body.append('history', '1');
  const res = await fetch('/api/storage/upload-image', { method: 'POST', body });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const url: string | undefined = json?.data?.urls?.[0];
  if (json?.code !== 0 || !url) throw new Error(json?.message || 'Upload failed');
  return url;
}

const slotsFromUrls = (urls: string[] = []): Slot[] =>
  urls.map((url, i) => ({ id: `saved-${i}-${url}`, preview: url, url, status: 'uploaded' }));

const uploadedUrls = (slots: Slot[]) => slots.filter((s) => s.status === 'uploaded' && s.url).map((s) => s.url!);

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

const releasePreview = (slot?: Slot) => {
  if (slot?.preview.startsWith('blob:')) URL.revokeObjectURL(slot.preview);
};

function readableSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const newToken = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * Image picker that uploads as soon as files are chosen, pasted or dropped.
 * When full, new files replace the last slots; each slot can also be replaced
 * or removed on its own.
 */
export function ImageUploader({
  allowMultiple = false,
  maxImages = 1,
  maxSizeMB = 10,
  title,
  emptyHint,
  className,
  defaultPreviews,
  history = false,
  onChange,
}: ImageUploaderProps) {
  const t = useTranslations('common.uploader');
  const [slots, setSlots] = useState<Slot[]>(() => slotsFromUrls(defaultPreviews));
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<string | null>(null);
  const dragDepth = useRef(0);
  const reported = useRef(false);
  const notify = useRef(onChange);
  const lastDefaults = useRef<string[]>(defaultPreviews ?? []);

  const capacity = allowMultiple ? maxImages : 1;
  const maxBytes = maxSizeMB * 1024 * 1024;

  useEffect(() => {
    notify.current = onChange;
  }, [onChange]);

  // Report every change after the first render.
  useEffect(() => {
    if (!reported.current) {
      reported.current = true;
      return;
    }
    notify.current?.(slots.map(({ token: _token, ...value }) => value));
  }, [slots]);

  // Follow the parent only when the URLs it passes actually change (parents often pass a fresh array each render).
  useEffect(() => {
    const next = defaultPreviews ?? [];
    if (sameList(next, lastDefaults.current)) return;
    lastDefaults.current = next;
    setSlots((current) => (sameList(uploadedUrls(current), next) ? current : slotsFromUrls(next)));
  }, [defaultPreviews]);

  // Free blob previews when the component goes away.
  const latest = useRef(slots);
  useEffect(() => {
    latest.current = slots;
  }, [slots]);
  useEffect(() => () => latest.current.forEach(releasePreview), []);

  const resetPicker = () => {
    if (picker.current) picker.current.value = '';
  };

  /** Starts uploading `file` into slot `id` (which must already exist). */
  const startUpload = (id: string, file: File) => {
    const token = newToken();
    setSlots((current) =>
      current.map((slot) => {
        if (slot.id !== id) return slot;
        releasePreview(slot);
        return { id, preview: URL.createObjectURL(file), size: file.size, status: 'uploading', token };
      })
    );
    uploadImage(file, history)
      .then((url) =>
        setSlots((current) =>
          current.map((slot) => {
            if (slot.id !== id || slot.token !== token) return slot;
            releasePreview(slot);
            return { ...slot, preview: url, url, status: 'uploaded' };
          })
        )
      )
      .catch((error: unknown) => {
        toast.error(t('failed', { reason: error instanceof Error ? error.message : '' }));
        setSlots((current) =>
          current.map((slot) => (slot.id === id && slot.token === token ? { ...slot, status: 'error' } : slot))
        );
      })
      .finally(resetPicker);
  };

  const acceptable = (file: File) => {
    if (!file.type?.startsWith('image/')) {
      toast.error(t('not_image', { name: file.name }));
      return false;
    }
    if (file.size > maxBytes) {
      toast.error(t('too_large', { name: file.name, max: maxSizeMB }));
      return false;
    }
    return true;
  };

  const takeFiles = (incoming: File[]) => {
    const files = incoming.filter(acceptable);
    resetPicker();
    if (!files.length) return;

    const target = replaceTarget.current;
    replaceTarget.current = null;
    if (target) return startUpload(target, files[0]);

    const free = Math.max(0, capacity - slots.length);
    if (free === 0) {
      // Full: newest files replace the last slots, working backwards.
      const tail = slots.slice(-Math.min(files.length, slots.length)).reverse();
      tail.forEach((slot, i) => startUpload(slot.id, files[i]));
      return;
    }

    const added = files.slice(0, free);
    if (files.length > free) toast.message(t('only_first', { count: added.length }));
    const fresh: Slot[] = added.map((file) => ({ id: `new-${newToken()}`, preview: '', status: 'uploading' }));
    setSlots((current) => [...current, ...fresh]);
    fresh.forEach((slot, i) => startUpload(slot.id, added[i]));
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => !!file);
    if (!files.length) return;
    event.preventDefault();
    takeFiles(files);
  };

  const dragHandlers = {
    onDragEnter: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      takeFiles(Array.from(e.dataTransfer?.files ?? []));
    },
  };

  const remove = (id: string) =>
    setSlots((current) => {
      releasePreview(current.find((slot) => slot.id === id));
      return current.filter((slot) => slot.id !== id);
    });

  const pick = (replaceId: string | null = null) => {
    replaceTarget.current = replaceId;
    picker.current?.click();
  };

  return (
    <div
      tabIndex={0}
      onPaste={onPaste}
      {...dragHandlers}
      className={cn(
        'relative rounded-xl focus:outline-none',
        dragging && 'ring-primary/70 ring-offset-background ring-2 ring-offset-2',
        className
      )}
    >
      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple={allowMultiple}
        className="hidden"
        onChange={(e) => takeFiles(Array.from(e.target.files ?? []))}
      />

      {dragging ? (
        <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center rounded-xl bg-black/20 backdrop-blur-sm">
          <span className="bg-background/90 rounded-full px-4 py-1.5 text-sm font-medium">{t('drop')}</span>
        </div>
      ) : null}

      {title ? (
        <p className="mb-2 flex items-center gap-2 text-sm font-medium">
          {title}
          <span className="text-muted-foreground text-xs tabular-nums">
            {slots.length}/{capacity}
          </span>
        </p>
      ) : null}

      <ul className={cn('flex gap-3', allowMultiple && 'flex-wrap')}>
        {slots.map((slot) => (
          <li key={slot.id} className="group bg-muted/50 relative size-32 overflow-hidden rounded-lg border">
            {slot.preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={slot.preview} alt="" className="size-full object-cover" />
            ) : null}
            {slot.size ? (
              <span className="bg-background/90 text-muted-foreground absolute bottom-1.5 left-1.5 rounded px-1.5 py-0.5 text-[10px]">
                {readableSize(slot.size)}
              </span>
            ) : null}
            {slot.status === 'uploading' ? (
              <span className="absolute inset-0 grid place-items-center bg-black/55 text-xs text-white">{t('uploading')}</span>
            ) : (
              <button
                type="button"
                onClick={() => pick(slot.id)}
                aria-label={t('replace')}
                className="absolute inset-0 grid place-items-center bg-black/40 text-white opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
              >
                <RefreshCw className="size-5" />
              </button>
            )}
            {slot.status === 'error' ? (
              <span className="pointer-events-none absolute inset-x-0 top-0 bg-red-600/85 py-0.5 text-center text-[11px] text-white">
                {t('error')}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => remove(slot.id)}
              aria-label={t('remove')}
              className="bg-background/90 hover:bg-destructive hover:text-destructive-foreground absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full shadow"
            >
              <X className="size-3.5" />
            </button>
          </li>
        ))}

        {slots.length < capacity ? (
          <li>
            <button
              type="button"
              onClick={() => pick()}
              className="text-muted-foreground hover:text-foreground hover:bg-muted flex size-32 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed text-xs transition-colors"
            >
              <ImagePlus className="size-6" />
              <span className="font-medium">{t('add')}</span>
              <span>{t('limit', { max: maxSizeMB })}</span>
            </button>
          </li>
        ) : null}
      </ul>

      {emptyHint && !title ? <p className="text-muted-foreground mt-2 text-xs">{emptyHint}</p> : null}
    </div>
  );
}
