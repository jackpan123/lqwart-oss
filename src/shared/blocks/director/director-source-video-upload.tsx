'use client';

/**
 * mp4、mov / 可拖拽)。走既有 `/api/storage/upload-media` 中转落 R2,体积上限
 */
import { useRef, useState, type DragEvent } from 'react';
import { Loader2, Upload, X } from 'lucide-react';

import {
  MEDIA_UPLOAD_MAX_BYTES,
  MEDIA_UPLOAD_MAX_MB,
} from '@/shared/lib/upload-limits';

import { useDirectorStudioT } from './director-studio-i18n';

export interface DirectorSourceVideo {
  url: string;
  name: string;
}

const VIDEO_TYPES = ['video/mp4', 'video/quicktime'];

export function DirectorSourceVideoUpload({
  value,
  onChange,
  onError,
}: {
  value: DirectorSourceVideo | null;
  onChange: (video: DirectorSourceVideo | null) => void;
  onError: (message: string | null) => void;
}) {
  const t = useDirectorStudioT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);

  const upload = async (file: File) => {
    if (!VIDEO_TYPES.includes(file.type) && !/\.(mp4|mov)$/i.test(file.name)) {
      onError(t('video.unsupported'));
      return;
    }
    if (file.size > MEDIA_UPLOAD_MAX_BYTES) {
      onError(t('video.tooLarge', { mb: MEDIA_UPLOAD_MAX_MB }));
      return;
    }
    onError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/storage/upload-media', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json().catch(() => null)) as {
        code?: number;
        data?: { url?: string };
      } | null;
      if (payload?.code !== 0 || !payload.data?.url) {
        onError(t('video.uploadFailed'));
        return;
      }
      onChange({ url: payload.data.url, name: file.name });
    } catch {
      onError(t('video.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void upload(file);
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={`rounded-[16px] border border-dashed px-4 py-5 ${
        dragging ? 'border-[#fb23c2] bg-[#fb23c2]/5' : 'border-white/15'
      }`}
    >
      {value ? (
        <div className="flex items-center gap-3">
          <video
            src={value.url}
            muted
            playsInline
            preload="metadata"
            className="h-20 w-auto max-w-[160px] shrink-0 rounded-[10px] bg-black object-contain"
          />
          <p className="m-0 min-w-0 flex-1 truncate text-[14px] text-white">
            {value.name}
          </p>
          <button
            type="button"
            aria-label={t('video.remove')}
            onClick={() => onChange(null)}
            className="flex size-8 items-center justify-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
          >
            <X size={15} />
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 py-4">
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="flex h-10 items-center gap-2 rounded-full bg-white px-5 text-[14px] font-semibold text-black hover:bg-white/90 disabled:opacity-60"
          >
            {uploading ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <Upload size={15} />
            )}
            {uploading ? t('video.uploading') : t('video.upload')}
          </button>
          <p className="m-0 text-center text-[12px] text-white/40">
            {t('video.hint', { mb: MEDIA_UPLOAD_MAX_MB })}
          </p>
          <input
            ref={inputRef}
            aria-label={t('video.upload')}
            type="file"
            accept=".mp4,.mov,video/mp4,video/quicktime"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
              event.target.value = '';
            }}
          />
        </div>
      )}
    </div>
  );
}
