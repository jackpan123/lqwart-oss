'use client';

/**
 * 编辑角色 / 世界(`Characters & Worlds` 卡片 ⚙ 打开的弹窗)。
 *
 * (up to 3)」,右边 Name + Voice(可选)+ Background Story(可选)+ Confirm。
 * 三个补充机位」,我们把它落在同一个 refs 数组上,顺序即语义。
 *
 * 没有这两栏(世界镜头绑音色没有意义)。
 *
 * ⚠️ 弹窗内不放任何 fixed 后代(Radix Dialog 会裁掉自己的 fixed 后代,
 * #173 验收抓到过):音色选择是叠加的第二个 Dialog,不是浮层。
 */
import { useRef, useState } from 'react';
import Image from 'next/image';
import { Loader2, Plus, RefreshCw, X } from 'lucide-react';

import { VoiceSelectDialog } from '@/shared/blocks/audio-suite/voice-select-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { CreativeEntity } from '@/shared/contracts/creative-entities';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';

const EntityEnvelope = itemEnvelope(CreativeEntity);

function extraMax(kind: CreativeEntity['kind']): number {
  return kind === 'character' ? 3 : 7;
}

const KIND_TITLES: Record<CreativeEntity['kind'], string> = {
  character: 'Edit Character',
  world: 'Edit World Shot',
  object: 'Edit Object',
  background: 'Edit Background',
  style: 'Edit Style',
};

export function EntityEditDialog({
  entity,
  onOpenChange,
  onSaved,
}: {
  /** 非 null 即打开;弹窗内容随它初始化。 */
  entity: CreativeEntity | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (entity: CreativeEntity) => void;
}) {
  const [name, setName] = useState('');
  const [refs, setRefs] = useState<string[]>([]);
  const [story, setStory] = useState('');
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [voiceAssetId, setVoiceAssetId] = useState<string | null>(null);
  const [retainInLibrary, setRetainInLibrary] = useState(false);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 上传目标:'main' 换主图,'extra' 追加机位。 */
  const uploadTargetRef = useRef<'main' | 'extra'>('extra');
  const fileRef = useRef<HTMLInputElement>(null);

  // 打开时用实体快照初始化;换了实体重新初始化(render 期派生,StrictMode 幂等)。
  const [seededId, setSeededId] = useState<string | null>(null);
  if ((entity?.id ?? null) !== seededId) {
    setSeededId(entity?.id ?? null);
    setName(entity?.name ?? '');
    setRefs(entity?.refs ?? []);
    setStory(entity?.backgroundStory ?? '');
    setVoiceId(entity?.voiceId ?? null);
    setVoiceName(entity?.voiceName ?? null);
    setVoiceAssetId(entity?.voiceAssetId ?? null);
    setRetainInLibrary(false);
    setError(null);
  }

  if (!entity) return null;

  const isCharacter = entity.kind === 'character';
  const mainRef = refs[0] ?? null;
  const extras = refs.slice(1);
  const extraLimit = extraMax(entity.kind);

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const target = uploadTargetRef.current;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      const room = target === 'main' ? 1 : extraLimit - extras.length;
      Array.from(files)
        .slice(0, Math.max(1, room))
        .forEach((file) => form.append('files', file));
      form.append('history', '1');
      const res = await fetch('/api/storage/upload-image', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as { data?: { urls?: string[] } };
      const urls = payload.data?.urls ?? [];
      if (urls.length === 0) {
        setError("Those images didn't upload. Try again.");
        return;
      }
      setRefs((current) => {
        if (target === 'main') return [urls[0], ...current.slice(1)];
        return [
          current[0],
          ...[...current.slice(1), ...urls].slice(0, extraLimit),
        ].filter((url): url is string => typeof url === 'string');
      });
    } catch {
      setError("Those images didn't upload. Try again.");
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (saving) return;
    if (!name.trim() || refs.length === 0) {
      setError('Give it a name and keep at least one image.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/creative-entities/${entity.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          refs,
          thumbUrl: refs[0] ?? null,
          ...(retainInLibrary ? { saveToLibrary: true } : {}),
          ...(isCharacter
            ? {
                backgroundStory: story.trim() ? story.trim() : null,
                voiceId,
                voiceName,
                voiceAssetId,
              }
            : {}),
        }),
      });
      const payload: unknown = await res.json();
      const ok = EntityEnvelope.safeParse(payload);
      if (ok.success) {
        onSaved(ok.data.data);
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      setError(
        err.success && err.data.error.code === 'unauthenticated'
          ? 'Sign in to edit characters and worlds.'
          : "Couldn't save this. Try again."
      );
    } catch {
      setError("Couldn't save this. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="entity-edit-dialog"
        className="max-w-[760px] gap-0 rounded-[16px] border-[rgba(214,225,255,0.1)] bg-[#17181a] p-5 text-[#edeef0] sm:max-w-[760px]"
      >
        <DialogTitle className="text-[15px] font-bold">
          {KIND_TITLES[entity.kind]}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Update the name, images and details of this entity.
        </DialogDescription>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={async (event) => {
            await upload(event.target.files);
            event.target.value = '';
          }}
        />

        <div className="mt-4 flex gap-5 max-sm:flex-col">
          {/* 左:主图 + 附加机位 */}
          <div className="w-[340px] shrink-0 max-sm:w-full">
            <div className="relative flex h-[280px] items-center justify-center overflow-hidden rounded-[12px] bg-black">
              {mainRef ? (
                <Image
                  src={mainRef}
                  alt=""
                  fill
                  unoptimized
                  sizes="340px"
                  className="object-contain"
                />
              ) : (
                <span className="text-[12px] text-[#5c6166]">No image</span>
              )}
              <button
                type="button"
                aria-label="Replace image"
                disabled={uploading}
                onClick={() => {
                  uploadTargetRef.current = 'main';
                  fileRef.current?.click();
                }}
                className="absolute top-2 right-2 flex size-7 cursor-pointer items-center justify-center rounded-[8px] bg-black/70 text-white transition-colors hover:bg-black/90"
              >
                {uploading && uploadTargetRef.current === 'main' ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <RefreshCw size={13} />
                )}
              </button>
            </div>

            <div className="mt-3 rounded-[12px] border border-white/[0.06] bg-[#101112] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#edeef0]">
                  {isCharacter
                    ? `Add additional angles (up to ${extraLimit})`
                    : `Additional references (up to ${extraLimit})`}
                </span>
                <span className="rounded-[6px] bg-white/[0.07] px-1.5 py-0.5 text-[10px] text-[#9ba1a6]">
                  Optional
                </span>
              </div>
              <div className="mt-2.5 flex gap-2">
                {extras.map((src, index) => (
                  <span
                    key={`${src}-${index}`}
                    className="group relative block size-[64px] overflow-hidden rounded-[10px] bg-black"
                  >
                    <Image
                      src={src}
                      alt=""
                      fill
                      unoptimized
                      sizes="64px"
                      className="object-cover"
                    />
                    <button
                      type="button"
                      aria-label="Remove angle"
                      onClick={() =>
                        setRefs((current) => [
                          current[0],
                          ...current.slice(1).filter((_, i) => i !== index),
                        ])
                      }
                      className="absolute top-0.5 right-0.5 flex size-4.5 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition-opacity group-hover:opacity-100"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
                {extras.length < extraLimit && (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => {
                      uploadTargetRef.current = 'extra';
                      fileRef.current?.click();
                    }}
                    data-testid="entity-edit-add-angle"
                    className="flex size-[64px] cursor-pointer items-center justify-center rounded-[10px] bg-white/[0.06] text-[#9ba1a6] transition-colors hover:bg-white/[0.1] disabled:cursor-default"
                  >
                    {uploading && uploadTargetRef.current === 'extra' ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Plus size={14} />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 右:名字 / 音色 / 背景故事 */}
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[13px] font-semibold text-[#edeef0]">
              Name
            </span>
            <input
              value={name}
              maxLength={100}
              onChange={(event) => setName(event.target.value)}
              aria-label="Name"
              data-testid="entity-edit-name"
              className="mt-2 h-10 w-full rounded-[10px] border border-white/10 bg-black/20 px-3 text-[13px] text-[#edeef0] outline-none placeholder:text-[#5c6166] focus:border-[#ff3bcd]/50"
            />

            {isCharacter && (
              <>
                {!entity.librarySaved && (
                  <label className="mt-3 flex items-center gap-2 text-[12px] text-[#9ba1a6]">
                    <input
                      type="checkbox"
                      checked={retainInLibrary}
                      onChange={(event) =>
                        setRetainInLibrary(event.target.checked)
                      }
                    />
                    Save to character library for reuse
                  </label>
                )}
                <span className="mt-4 flex items-center gap-2 text-[13px] font-semibold text-[#edeef0]">
                  Voice
                  <span className="rounded-[6px] bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-normal text-[#9ba1a6]">
                    Optional
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setVoicePickerOpen(true)}
                  data-testid="entity-edit-voice"
                  className="mt-2 flex h-12 w-full cursor-pointer items-center gap-2.5 rounded-[10px] bg-white/[0.05] px-3 text-left transition-colors hover:bg-white/[0.09]"
                >
                  <span className="flex size-7 items-center justify-center rounded-full bg-white/[0.08] text-[#9ba1a6]">
                    <Plus size={14} />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[13px] font-medium text-[#edeef0]">
                      {voiceName ?? 'Add voice'}
                    </span>
                    <span className="text-[11px] text-[#9ba1a6]">
                      {voiceName
                        ? 'Tap to change'
                        : 'Select from library or your voices'}
                    </span>
                  </span>
                  {voiceName && (
                    <span
                      role="button"
                      tabIndex={0}
                      aria-label="Remove voice"
                      onClick={(event) => {
                        event.stopPropagation();
                        setVoiceId(null);
                        setVoiceName(null);
                        setVoiceAssetId(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.stopPropagation();
                          setVoiceId(null);
                          setVoiceName(null);
                          setVoiceAssetId(null);
                        }
                      }}
                      className="ml-auto flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] hover:bg-white/10 hover:text-white"
                    >
                      <X size={12} />
                    </span>
                  )}
                </button>

                <span className="mt-4 flex items-center gap-2 text-[13px] font-semibold text-[#edeef0]">
                  Background Story
                  <span className="rounded-[6px] bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-normal text-[#9ba1a6]">
                    Optional
                  </span>
                </span>
                <textarea
                  value={story}
                  maxLength={2000}
                  onChange={(event) => setStory(event.target.value)}
                  placeholder="Tell us about your character's story..."
                  aria-label="Background story"
                  data-testid="entity-edit-story"
                  className="mt-2 h-[110px] w-full resize-none rounded-[10px] border border-white/10 bg-black/20 p-3 text-[13px] text-[#edeef0] outline-none placeholder:text-[#5c6166] focus:border-[#ff3bcd]/50"
                />
              </>
            )}

            {error && (
              <p
                aria-live="polite"
                data-testid="entity-edit-error"
                className="mt-3 text-[12px] text-[#ff6b81]"
              >
                {error}
              </p>
            )}

            <div className="mt-auto pt-5">
              <button
                type="button"
                data-testid="entity-edit-confirm"
                disabled={saving || uploading}
                onClick={() => void save()}
                className="flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-[#edeef0] text-[13px] font-semibold text-[#111113] transition-all hover:brightness-90 disabled:cursor-default disabled:opacity-60"
              >
                {saving && <Loader2 size={14} className="animate-spin" />}
                Confirm
              </button>
            </div>
          </div>
        </div>

        <VoiceSelectDialog
          open={voicePickerOpen}
          selectedId={voiceId ?? ''}
          onSelect={(voice) => {
            setVoiceId(voice.id);
            setVoiceAssetId(voice.assetId ?? null);
            setVoiceName(voice.name);
          }}
          onClose={() => setVoicePickerOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
