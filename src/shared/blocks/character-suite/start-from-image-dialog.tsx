'use client';

/**
 * Start from an image —— Create Character 三路径之一。
 *
 * 270。History 不是文件选择器的别名,而是独立的资产库入口。创建成功后与
 * Describe / Build 一样进入 Spotlight,角色实体继续保留稳定 id。
 *
 * - 没有主图:左列只有一整块主图投放区(Add Front-Facing Image + 三图标 +
 *   Click or drag to upload / choose from History),没有参考图带。
 * - 有主图:外层 flex-col gap-[4px];主图 bg-black 圆角 12、flex-1 最高 360,
 *   右上 top/right 4、gap 2 两颗 32×32 钮(Replace 重开主图文件框、Remove
 *   清主图 —— 参考图留在状态里,再放主图原样回来);下方 130 高参考图带。
 * - 参考图带:为空时是一整块「Add additional angles (up to 3)」+ Choose from
 *   History + 右上 Optional,History 进连续选模式(每选一张追加,满 3 自动关);
 *   非空时是缩略格(object-contain 黑底、右上 ✕)+ 剩余名额个空槽,每格
 *   Add additional angles / Choose from History / Optional,单选即关。
 * 提交进实体 refs 的 [主图, ...补充角度图]。‹ 返回回三选屏(onBack),✕ 才是
 */
import { useRef, useState } from 'react';
import Image from 'next/image';
import {
  ChevronLeft,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

import { VoiceSelectDialog } from '@/shared/blocks/audio-suite/voice-select-dialog';
import { ImageHistoryDialog } from '@/shared/blocks/image-suite/image-history-dialog';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { CreativeEntity } from '@/shared/contracts/creative-entities';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';

import { DESCRIBE_GLOW } from './data';
import { SpotlightCelebration } from './spotlight-celebration';

const EntityEnvelope = itemEnvelope(CreativeEntity);

const MAX_REFERENCE_IMAGES = 3;

export function StartFromImageDialog({
  open,
  onOpenChange,
  onBack,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** ‹ 返回:回「Create a character」三选屏(缺省退化为整体关闭)。 */
  onBack?: () => void;
}) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  /** 补充角度图(最多 3 张,进实体 refs 的第 2~4 位)。 */
  const [refImages, setRefImages] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [story, setStory] = useState('');
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [voiceAssetId, setVoiceAssetId] = useState<string | null>(null);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  /** History 弹层为谁开('main' 主图 / 'refs' 补充角度;null = 关)。 */
  const [historyTarget, setHistoryTarget] = useState<'main' | 'refs' | null>(
    null
  );
  /**
   * 参考图 History 是否连续选:进入时带为空 → 每选一张追加、满 3 自动关;
   */
  const [historyContinuous, setHistoryContinuous] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingRefs, setUploadingRefs] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreativeEntity | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const refFileRef = useRef<HTMLInputElement>(null);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setImageUrl(null);
      setRefImages([]);
      setName('');
      setStory('');
      setVoiceId(null);
      setVoiceName(null);
      setVoiceAssetId(null);
      setVoicePickerOpen(false);
      setHistoryTarget(null);
      setHistoryContinuous(false);
      setError(null);
      setCreated(null);
    }
  }

  const openRefsHistory = () => {
    setHistoryContinuous(refImages.length === 0);
    setHistoryTarget('refs');
  };

  const pickRefFromHistory = (src: string) => {
    const next =
      refImages.includes(src) || refImages.length >= MAX_REFERENCE_IMAGES
        ? refImages
        : [...refImages, src];
    setRefImages(next);
    if (!historyContinuous || next.length >= MAX_REFERENCE_IMAGES) {
      setHistoryTarget(null);
    }
  };

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('files', files[0]);
      form.append('history', '1');
      const res = await fetch('/api/storage/upload-image', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as { data?: { urls?: string[] } };
      const url = payload.data?.urls?.[0];
      if (!url) {
        setError("That image didn't upload. Try again.");
        return;
      }
      setImageUrl(url);
    } catch {
      setError("That image didn't upload. Try again.");
    } finally {
      setUploading(false);
    }
  };

  /** 补充角度图上传:一次可多张,upload-image 收多个 files,满 3 截断。 */
  const uploadRefs = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const room = MAX_REFERENCE_IMAGES - refImages.length;
    if (room <= 0) return;
    setUploadingRefs(true);
    setError(null);
    try {
      const form = new FormData();
      for (const file of Array.from(files).slice(0, room)) {
        form.append('files', file);
      }
      form.append('history', '1');
      const res = await fetch('/api/storage/upload-image', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as { data?: { urls?: string[] } };
      const urls = payload.data?.urls ?? [];
      if (urls.length === 0) {
        setError("That image didn't upload. Try again.");
        return;
      }
      setRefImages((prev) => [...prev, ...urls].slice(0, MAX_REFERENCE_IMAGES));
    } catch {
      setError("That image didn't upload. Try again.");
    } finally {
      setUploadingRefs(false);
    }
  };

  const save = async () => {
    if (saving || !imageUrl || !name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/creative-entities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'character',
          name: name.trim(),
          // /api/creative-entities 本就收多 refs,candidate-gallery 的
          // extraRefs 是先例)。
          refs: [imageUrl, ...refImages],
          thumbUrl: imageUrl,
          characterSource: { flowType: 'image' },
          ...(story.trim() ? { backgroundStory: story.trim() } : {}),
          ...(voiceId
            ? {
                voiceId,
                voiceName: voiceName ?? undefined,
                ...(voiceAssetId ? { voiceAssetId } : {}),
              }
            : {}),
        }),
      });
      const payload: unknown = await res.json();
      const ok = EntityEnvelope.safeParse(payload);
      if (ok.success) {
        setCreated(ok.data.data);
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      setError(
        err.success && err.data.error.code === 'conflict'
          ? 'You have reached the entity limit.'
          : "Couldn't create this character. Try again."
      );
    } catch {
      setError("Couldn't create this character. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const closeFlow = () => {
    setCreated(null);
    onOpenChange(false);
  };

  if (created) {
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-[#0c0d0d]">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 flex justify-center"
        >
          <img
            src={DESCRIBE_GLOW}
            alt=""
            className="h-[642px] w-[893px] max-w-none"
          />
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={closeFlow}
          className="fixed top-4 right-5 z-10 flex size-10 cursor-pointer items-center justify-center rounded-[10px] bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14]"
        >
          <X size={17} />
        </button>
        <div className="relative mx-auto min-h-full w-full max-w-[1560px] px-6">
          <SpotlightCelebration entity={created} onBackToResults={closeFlow} />
        </div>
      </div>
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          data-testid="character-start-dialog"
          className="max-h-[calc(100vh-32px)] w-[calc(100%-32px)] max-w-[920px] gap-0 overflow-y-auto rounded-[16px] border-[rgba(214,225,255,0.1)] bg-[#17181a] p-[7px] text-[#edeef0] sm:max-w-[920px]"
        >
          <div className="flex h-10 items-center">
            <button
              type="button"
              aria-label="Go back"
              // 此前两颗按钮同一个动作,三选屏永远回不来。
              onClick={() => (onBack ? onBack() : onOpenChange(false))}
              className="flex size-10 cursor-pointer items-center justify-center rounded-[10px] text-[#c7cbd1] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <ChevronLeft size={17} />
            </button>
            <DialogTitle className="ml-1 text-[15px] font-bold">
              Create Character
            </DialogTitle>
            <DialogClose asChild>
              <button
                type="button"
                aria-label="Close"
                className="ml-auto flex size-10 cursor-pointer items-center justify-center rounded-[10px] text-[#7f858b] transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <X size={16} />
              </button>
            </DialogClose>
          </div>
          <DialogDescription className="sr-only">
            Start from a front-facing image and give your character a name.
          </DialogDescription>

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (event) => {
              await upload(event.target.files);
              event.target.value = '';
            }}
          />
          <input
            ref={refFileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={async (event) => {
              await uploadRefs(event.target.files);
              event.target.value = '';
            }}
          />

          <div className="mt-[13px] flex gap-4 px-[5px] pb-[5px] max-sm:flex-col">
            <div className="flex h-[462px] w-[596px] shrink-0 flex-col gap-[4px] max-sm:h-auto max-sm:w-full">
              {imageUrl ? (
                <div
                  data-testid="character-start-upload"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    void upload(event.dataTransfer.files);
                  }}
                  className="relative min-h-0 flex-1 overflow-hidden rounded-[12px] bg-black max-sm:h-[42vh] max-sm:flex-none md:max-h-[360px]"
                >
                  <Image
                    src={imageUrl}
                    alt="Front-facing"
                    fill
                    unoptimized
                    sizes="596px"
                    className="object-contain"
                  />
                  {uploading && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                      <Loader2
                        size={22}
                        className="animate-spin text-[#9ba1a6]"
                      />
                    </div>
                  )}
                  <div className="absolute top-[4px] right-[4px] z-10 flex gap-[2px]">
                    <button
                      type="button"
                      aria-label="Replace"
                      disabled={uploading}
                      onClick={() => fileRef.current?.click()}
                      className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] bg-black/65 text-white transition-colors hover:bg-black/85 disabled:cursor-default"
                    >
                      <RefreshCw size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label="Remove"
                      // 只清主图:参考图留在状态里,再放一张主图原样回来。
                      onClick={() => setImageUrl(null)}
                      className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] bg-black/65 text-white transition-colors hover:bg-black/85"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  data-testid="character-start-upload"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    void upload(event.dataTransfer.files);
                  }}
                  className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[12px] border border-dashed border-white/45 bg-[#101112] max-sm:h-[42vh] max-sm:flex-none"
                >
                  <button
                    type="button"
                    aria-label="Add Front-Facing Image"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    className="absolute inset-0 z-[1] cursor-pointer disabled:cursor-default"
                  />
                  {uploading ? (
                    <Loader2
                      size={22}
                      className="animate-spin text-[#9ba1a6]"
                    />
                  ) : (
                    <div className="pointer-events-none relative z-[2] flex flex-col items-center">
                      <span className="relative h-14 w-[116px] text-[#555a60]">
                        <span
                          data-testid="upload-image-icon"
                          className="absolute top-1 left-1 flex size-12 -rotate-6 items-center justify-center rounded-[11px] bg-[#25272a]"
                        >
                          <ImagePlus size={23} />
                        </span>
                        <span
                          data-testid="upload-image-icon"
                          className="absolute top-0 left-[34px] z-[1] flex size-12 items-center justify-center rounded-[11px] bg-[#2a2c2f]"
                        >
                          <ImagePlus size={23} />
                        </span>
                        <span
                          data-testid="upload-image-icon"
                          className="absolute top-1 right-1 flex size-12 rotate-6 items-center justify-center rounded-[11px] bg-[#25272a]"
                        >
                          <ImagePlus size={23} />
                        </span>
                      </span>
                      <span className="mt-3 text-[13px] font-semibold text-[#edeef0]">
                        Add Front-Facing Image
                      </span>
                      <span className="mt-1 flex items-center text-[11px] text-[#686e74]">
                        Click or drag to upload / choose from&nbsp;
                        <button
                          type="button"
                          data-testid="character-start-history"
                          onClick={() => setHistoryTarget('main')}
                          className="pointer-events-auto relative z-10 cursor-pointer text-[#b8bdc2] underline underline-offset-2 hover:text-white"
                        >
                          History
                        </button>
                      </span>
                    </div>
                  )}
                </div>
              )}

              {imageUrl && (
                <div
                  data-testid="character-start-angles"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    void uploadRefs(event.dataTransfer.files);
                  }}
                  className="relative h-[100px] shrink-0 md:h-[130px]"
                >
                  {refImages.length === 0 ? (
                    <>
                      <span className="pointer-events-none absolute top-2 right-2 z-10 rounded-full bg-white/[0.08] px-1.5 py-0.5 text-[10px] leading-4 text-[#9ba1a6]">
                        Optional
                      </span>
                      <button
                        type="button"
                        data-testid="character-start-angles-empty"
                        disabled={uploadingRefs}
                        onClick={() => refFileRef.current?.click()}
                        className="flex size-full cursor-pointer flex-col items-center justify-center gap-1 rounded-[12px] border border-dashed border-white/[0.13] bg-[#101112] transition-colors hover:bg-white/[0.03] disabled:cursor-default"
                      >
                        {uploadingRefs ? (
                          <Loader2
                            size={18}
                            className="animate-spin text-[#9ba1a6]"
                          />
                        ) : (
                          <>
                            <ImagePlus size={20} className="text-[#555a60]" />
                            <span className="text-[13px] font-semibold text-[#edeef0]">
                              Add additional angles (up to 3)
                            </span>
                            <span
                              role="button"
                              tabIndex={0}
                              data-testid="character-start-angles-history"
                              onClick={(event) => {
                                event.stopPropagation();
                                openRefsHistory();
                              }}
                              onKeyDown={(event) => {
                                if (
                                  event.key === 'Enter' ||
                                  event.key === ' '
                                ) {
                                  event.stopPropagation();
                                  openRefsHistory();
                                }
                              }}
                              className="cursor-pointer text-[11px] text-[#9ba1a6] underline underline-offset-2 hover:text-white"
                            >
                              Choose from History
                            </span>
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <div className="flex size-full gap-[4px]">
                      {refImages.map((url, index) => (
                        <div
                          key={url}
                          data-testid="character-start-angle"
                          className="relative min-w-0 flex-1 overflow-hidden rounded-[12px] bg-black"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- 参考图缩略 */}
                          <img
                            src={url}
                            alt={`Reference ${index + 1}`}
                            className="size-full object-contain"
                          />
                          <button
                            type="button"
                            aria-label="Remove reference"
                            onClick={() =>
                              setRefImages((prev) =>
                                prev.filter((entry) => entry !== url)
                              )
                            }
                            className="absolute top-[4px] right-[4px] flex size-8 cursor-pointer items-center justify-center rounded-[8px] bg-black/65 text-white transition-colors hover:bg-black/85"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ))}
                      {Array.from(
                        { length: MAX_REFERENCE_IMAGES - refImages.length },
                        (_, slot) => (
                          <button
                            key={`slot-${slot}`}
                            type="button"
                            data-testid="character-start-angle-slot"
                            disabled={uploadingRefs}
                            onClick={() => refFileRef.current?.click()}
                            className="relative flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-[12px] border border-dashed border-white/[0.13] bg-[#101112] text-[#9ba1a6] transition-colors hover:bg-white/[0.03] disabled:cursor-default"
                          >
                            <span className="pointer-events-none absolute top-2 right-2 rounded-full bg-white/[0.08] px-1.5 py-0.5 text-[10px] leading-4 text-[#9ba1a6]">
                              Optional
                            </span>
                            {uploadingRefs && slot === 0 ? (
                              <Loader2 size={16} className="animate-spin" />
                            ) : (
                              <>
                                <Plus size={15} />
                                <span className="px-1 text-center text-[11px] leading-4 text-[#edeef0]">
                                  Add additional angles
                                </span>
                                <span
                                  role="button"
                                  tabIndex={0}
                                  data-testid="character-start-angle-slot-history"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    openRefsHistory();
                                  }}
                                  onKeyDown={(event) => {
                                    if (
                                      event.key === 'Enter' ||
                                      event.key === ' '
                                    ) {
                                      event.stopPropagation();
                                      openRefsHistory();
                                    }
                                  }}
                                  className="cursor-pointer text-[11px] underline underline-offset-2 hover:text-white"
                                >
                                  Choose from History
                                </span>
                              </>
                            )}
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex w-[270px] min-w-0 shrink-0 flex-col max-sm:w-full">
              <span className="text-[13px] font-semibold">Name</span>
              <input
                value={name}
                maxLength={100}
                onChange={(event) => setName(event.target.value)}
                placeholder="Enter character name"
                aria-label="Name"
                data-testid="character-start-name"
                className="mt-2 h-10 w-full rounded-[8px] border-0 bg-white/[0.06] px-3 text-[13px] outline-none placeholder:text-[#5c6166] focus:ring-1 focus:ring-[#ff3bcd]/50"
              />

              <span className="mt-5 flex items-center gap-2 text-[13px] font-semibold">
                Voice
                <span className="rounded-[6px] bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-normal text-[#9ba1a6]">
                  Optional
                </span>
              </span>
              <button
                type="button"
                onClick={() => setVoicePickerOpen(true)}
                className="mt-2 flex h-12 w-full cursor-pointer items-center gap-2.5 rounded-[10px] border border-dashed border-white/[0.13] bg-white/[0.03] px-3 text-left transition-colors hover:bg-white/[0.07]"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[#d0d4d8]">
                  <Plus size={15} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[13px] font-semibold">
                    {voiceName ?? 'Add voice'}
                  </span>
                  {!voiceName && (
                    <span className="truncate text-[11px] text-[#777d83]">
                      Select from library or your voices
                    </span>
                  )}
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
                    className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] hover:bg-white/10 hover:text-white"
                  >
                    <X size={12} />
                  </span>
                )}
              </button>

              <span className="mt-5 flex items-center gap-2 text-[13px] font-semibold">
                Background Story
                <span className="rounded-[6px] bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-normal text-[#9ba1a6]">
                  Optional
                </span>
              </span>
              <div className="relative mt-2">
                <textarea
                  value={story}
                  maxLength={2000}
                  onChange={(event) => setStory(event.target.value)}
                  placeholder="Tell us about your character's story..."
                  aria-label="Background story"
                  className="h-[128px] w-full resize-none rounded-[10px] border-0 bg-white/[0.06] p-3 pb-9 text-[13px] outline-none placeholder:text-[#5c6166] focus:ring-1 focus:ring-[#ff3bcd]/50"
                />
                <button
                  type="button"
                  aria-label="Clear background story"
                  disabled={!story}
                  onClick={() => setStory('')}
                  className="absolute bottom-2.5 left-2.5 flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-[#555a60] transition-colors hover:bg-white/[0.08] hover:text-white disabled:cursor-default"
                >
                  <Trash2 size={13} />
                </button>
              </div>

              {error && (
                <p
                  aria-live="polite"
                  className="mt-2 text-[12px] text-[#ff6b81]"
                >
                  {error}
                </p>
              )}

              <button
                type="button"
                data-testid="character-start-create"
                disabled={saving || uploading || !imageUrl || !name.trim()}
                onClick={() => void save()}
                className="mt-auto flex h-[42px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[9px] bg-[#cb28ad] text-[13px] font-semibold text-white transition-all hover:brightness-110 disabled:cursor-default disabled:opacity-55"
              >
                {saving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Sparkles size={14} />
                )}
                {saving ? 'Creating…' : 'Create'}
              </button>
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

      <Dialog
        open={historyTarget !== null}
        onOpenChange={(next) => {
          if (!next) setHistoryTarget(null);
        }}
      >
        <DialogContent
          data-testid="character-start-history-dialog"
          className="max-w-[840px] gap-0 rounded-[16px] border-[rgba(214,225,255,0.1)] bg-[#17181a] p-4 text-[#edeef0] sm:max-w-[840px]"
        >
          <DialogTitle className="text-[16px] font-semibold">
            Image History
          </DialogTitle>
          <DialogDescription className="sr-only">
            {historyTarget === 'refs'
              ? 'Pick additional angle images from your history.'
              : 'Pick a front-facing image from your history.'}
          </DialogDescription>
          <div className="mt-3 flex h-[min(620px,70vh)] min-h-0 flex-col">
            <ImageHistoryDialog
              open
              embedded
              kinds={['image']}
              selectedUrls={historyTarget === 'refs' ? refImages : [imageUrl]}
              onClose={() => setHistoryTarget(null)}
              onPick={(src) => {
                if (historyTarget === 'refs') {
                  // 带为空时进来 = 连续选(满 3 自动关),空槽进来 = 选一张即关。
                  pickRefFromHistory(src);
                  return;
                }
                setImageUrl(src);
                setHistoryTarget(null);
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
