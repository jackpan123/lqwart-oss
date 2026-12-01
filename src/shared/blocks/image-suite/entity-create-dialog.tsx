'use client';

/**
 * 新建物件 / 背景 / 风格(`/suite/characters-and-worlds` 的 Create Objects /
 * Backgrounds / Styles 卡,以及 create-image 参考图区 Characters & Worlds 面板的
 *
 *   ┌ ‹  Create Object                                   × ┐
 *   │ ┌────────────────────────────┬───────────────────┐ │
 *   │ │  (黑底上传区)               │ Name              │ │
 *   │ │  ▢ ▣ ▢                     │ [Enter object …]  │ │
 *   │ │  Add Object Image          │                   │ │
 *   │ │  Click or drag … History   │      [✨ Create]  │ │
 *   │ └────────────────────────────┴───────────────────┘ │
 *   └──────────────────────────────────────────────────────┘
 *
 * 920 宽、左 2/3 右 1/3、外框 #121314 圆角 10、内框 #242729 圆角 16。一张图 +
 * World 弹窗,这里只做兜底(参考图面板的 Create 仍可能以 character 打开)。
 *
 * 参考图**先上传落桶再入库**:实体的 refs 最终会作为 `visualReferences` 提交
 * 给生图端点,供应商必须能公网取到。存一个 blob: URL 进库,今天看着好好的,
 * 明天刷新页面就全成了死链。
 */

import { useRef, useState, type DragEvent } from 'react';
import { ChevronLeft, ImagePlus, Loader2, X } from 'lucide-react';

import { OaCloseBold, OaSparkles } from '@/shared/blocks/icons/oa';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  CreativeEntity,
  type CreativeEntityKind,
} from '@/shared/contracts/creative-entities';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { cn } from '@/shared/lib/utils';

import { ImageHistoryDialog } from './image-history-dialog';

const EntityEnvelope = itemEnvelope(CreativeEntity);

const COPY: Record<
  CreativeEntityKind,
  { title: string; upload: string; placeholder: string }
> = {
  character: {
    title: 'Create Character',
    upload: 'Add Character Image',
    placeholder: 'Enter character name',
  },
  world: {
    title: 'Create World',
    upload: 'Add World Image',
    placeholder: 'Enter world name',
  },
  object: {
    title: 'Create Object',
    upload: 'Add Object Image',
    placeholder: 'Enter object name',
  },
  background: {
    title: 'Create Background',
    upload: 'Add Background Image',
    placeholder: 'Enter background name',
  },
  style: {
    title: 'Create Style',
    upload: 'Add Style Image',
    placeholder: 'Enter style name',
  },
};

export function EntityCreateDialog({
  open,
  onOpenChange,
  onCreated,
  kind = 'character',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (entity: CreativeEntity) => void;
  /** 建哪一类。弹窗标题 / 上传区 / 占位文案随之变,落库的 kind 也是它。 */
  kind?: CreativeEntityKind;
}) {
  const [name, setName] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const copy = COPY[kind];

  // 关掉就清干净:下次打开是一张新表单,而不是上次那个填了一半的。
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setName('');
      setImage(null);
      setError(null);
      setHistoryOpen(false);
      setDragging(false);
    }
  }

  const upload = async (files: FileList | File[] | null) => {
    const file = files ? Array.from(files)[0] : null;
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('files', file);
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
      setImage(url);
    } catch {
      setError("That image didn't upload. Try again.");
    } finally {
      setUploading(false);
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    void upload(event.dataTransfer.files);
  };

  const canSave = name.trim().length > 0 && image !== null && !saving && !uploading;

  const save = async () => {
    if (!canSave || !image) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/creative-entities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, name: name.trim(), refs: [image] }),
      });
      const payload: unknown = await res.json();
      const ok = EntityEnvelope.safeParse(payload);
      if (ok.success) {
        onCreated(ok.data.data);
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      setError(
        err.success && err.data.error.code === 'unauthenticated'
          ? 'Sign in to save to your library.'
          : "Couldn't save this. Try again."
      );
    } catch {
      setError("Couldn't save this. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-testid="entity-create-dialog"
        /*
         * 默认的第一个按钮 —— 那会让 ‹ 返回钮顶着一圈焦点环出现。
         */
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          nameRef.current?.focus({ preventScroll: true });
        }}
        className="flex max-h-[90vh] w-[95vw] max-w-[920px] flex-col gap-0 overflow-hidden rounded-[10px] border-0 bg-[#121314] p-0 text-[#edeef0] outline-none sm:max-w-[920px]"
      >
        <DialogDescription className="sr-only">
          Upload one image and name it to save it to your library.
        </DialogDescription>

        <div className="flex shrink-0 items-center justify-between py-[8px] pr-[10px] pl-[8px]">
          <div className="flex items-center">
            <button
              type="button"
              aria-label="Back"
              onClick={() => onOpenChange(false)}
              className="flex size-10 cursor-pointer items-center justify-center rounded-[12px] text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.08)] hover:text-white"
            >
              <ChevronLeft size={20} />
            </button>
            <DialogTitle className="ml-[4px] text-[16px] leading-[24px] font-semibold text-white">
              {copy.title}
            </DialogTitle>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => onOpenChange(false)}
            className="flex size-10 cursor-pointer items-center justify-center rounded-[12px] text-[#696e77] transition-colors hover:bg-[rgba(221,234,248,0.08)] hover:text-white"
          >
            <OaCloseBold size={20} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-[8px] pb-[8px] md:overflow-hidden">
          <form
            className="flex min-h-0 w-full flex-col md:flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="flex min-h-0 w-full flex-col gap-[4px] rounded-[16px] border border-[rgba(214,225,255,0.04)] bg-[#242729] p-[4px] md:flex-row">
              <div className="min-h-[240px] w-full shrink-0 md:min-h-[480px] md:w-2/3">
                <div
                  role="button"
                  tabIndex={0}
                  data-testid="entity-create-upload"
                  onClick={() => fileRef.current?.click()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      fileRef.current?.click();
                    }
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                  className={cn(
                    'relative flex h-[280px] w-full cursor-pointer flex-col items-center justify-center gap-[12px] overflow-clip rounded-[12px] border bg-[#0f1011] px-[8px] outline-none transition-colors md:h-full md:max-h-[480px]',
                    dragging
                      ? 'border-[#fb23c2]'
                      : 'border-[rgba(214,225,255,0.04)] focus-visible:border-[rgba(214,225,255,0.2)]'
                  )}
                >
                  {image ? (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element -- 刚上传到桶里的图 */}
                      <img
                        src={image}
                        alt=""
                        className="absolute inset-0 size-full object-contain"
                      />
                      <button
                        type="button"
                        aria-label="Remove image"
                        onClick={(event) => {
                          event.stopPropagation();
                          setImage(null);
                        }}
                        className="absolute top-2 right-2 flex size-8 cursor-pointer items-center justify-center rounded-lg bg-[rgba(0,0,0,0.5)] text-white backdrop-blur-[6px] transition-colors hover:bg-[rgba(0,0,0,0.6)]"
                      >
                        <X size={16} />
                      </button>
                    </>
                  ) : uploading ? (
                    <Loader2 size={24} className="animate-spin text-[#b0b4ba]" />
                  ) : (
                    <>
                      <div className="flex items-center gap-1">
                        <div className="flex h-[56px] w-[56px] -rotate-12 items-center justify-center overflow-hidden rounded-[12px] bg-[rgba(221,234,248,0.08)] text-[#b0b4ba]">
                          <ImagePlus size={28} />
                        </div>
                        <div className="z-10 flex h-[72px] w-[72px] items-center justify-center overflow-hidden rounded-[16px] bg-[rgba(221,234,248,0.08)] text-[#edeef0] shadow-lg">
                          <ImagePlus size={32} />
                        </div>
                        <div className="flex h-[56px] w-[56px] rotate-12 items-center justify-center overflow-hidden rounded-[12px] bg-[rgba(221,234,248,0.08)] text-[#b0b4ba]">
                          <ImagePlus size={28} />
                        </div>
                      </div>
                      <div className="flex w-full flex-col items-center gap-[2px] text-center">
                        <p className="text-[13px] leading-[20px] font-medium text-white">
                          {copy.upload}
                        </p>
                        <p className="text-[12px] leading-[16px] font-normal text-[#696e77]">
                          <span>Click or drag to upload / choose from </span>
                          <button
                            type="button"
                            data-testid="entity-create-history"
                            onClick={(event) => {
                              event.stopPropagation();
                              setHistoryOpen(true);
                            }}
                            className="inline-block cursor-pointer leading-[16px] tracking-[0.05px] text-[#b0b4ba] underline hover:text-white"
                          >
                            History
                          </button>
                        </p>
                      </div>
                    </>
                  )}
                </div>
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
              </div>

              <div className="flex min-h-0 flex-col gap-[16px] p-[12px] md:flex-1 md:overflow-y-auto">
                <div className="flex flex-col items-start">
                  <label
                    htmlFor="entity-create-name"
                    className="flex w-full items-center px-[4px] py-[12px] text-[13px] leading-[20px] font-medium text-white"
                  >
                    Name
                  </label>
                  <div className="flex w-full flex-col gap-[4px] rounded-[8px] bg-[rgba(221,234,248,0.08)] px-[12px] py-[8px]">
                    <input
                      ref={nameRef}
                      id="entity-create-name"
                      value={name}
                      maxLength={100}
                      onChange={(event) => setName(event.target.value)}
                      placeholder={copy.placeholder}
                      data-testid="entity-create-name"
                      className="w-full bg-transparent text-[13px] leading-[20px] text-white placeholder:text-[#696e77] focus:outline-none"
                    />
                  </div>
                </div>

                {error && (
                  <p
                    aria-live="polite"
                    data-testid="entity-create-error"
                    className="px-[4px] text-[12px] text-[#ff6b81]"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  data-testid="entity-create-save"
                  disabled={!canSave}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-[8px] rounded-[12px] bg-[#fb23c2] px-[16px] pt-[8px] pb-[10px] text-[15px] leading-[24px] font-bold tracking-[-0.08px] text-white transition-all hover:brightness-105 disabled:cursor-default disabled:opacity-50 md:mt-auto"
                >
                  {saving ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <OaSparkles size={16} />
                  )}
                  Create
                </button>
              </div>
            </div>
          </form>
        </div>

        <ImageHistoryDialog
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          onPick={(src) => {
            setImage(src);
            setHistoryOpen(false);
          }}
          selectedUrls={[image]}
        />
      </DialogContent>
    </Dialog>
  );
}
