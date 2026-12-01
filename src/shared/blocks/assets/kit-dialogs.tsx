'use client';

/**
 * 在此之前六个 `Add …` 槽位与左栏的 Add New / 三点菜单点下去**什么都不发生**。
 *
 * - `upload`:一块 630×120 的上传区 + 「OR / Scratch from image history」,
 *   底部左边上限、右边 Cancel 与 `Add (N)`。选完先在弹层里排队,点 Add 才真传。
 * - `value`:一格 `Add new` 加已攒的格子,点它开取色器(颜色)或字体表(字体)。
 *   保存,所以这里也逐条落库。
 **/

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import {
  Check,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  BrandKitView,
  type BrandKitItem,
  type BrandRuleKind,
} from '@/shared/contracts/asset-actions';
import { AssetUploadResult } from '@/shared/contracts/asset-uploads';
import { itemEnvelope } from '@/shared/contracts/http-envelope';
import { z } from 'zod';

import { ImageHistoryDialog } from '@/shared/blocks/image-suite/image-history-dialog';

import { BRAND_FONT_OPTIONS, BRAND_RULE_KINDS } from './data';
import type { BrandKitSlot as SlotConfig } from './types';
import { useGoogleFontPreview } from './use-google-font-preview';

const KitsEnvelope = itemEnvelope(z.object({ kits: z.array(BrandKitView) }));
const AddedEnvelope = itemEnvelope(
  z.object({ added: z.number(), kits: z.array(BrandKitView) })
);
const UploadEnvelope = itemEnvelope(AssetUploadResult);

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

/* ------------------------------------------------------------------ */
/* 共用壳                                                              */
/* ------------------------------------------------------------------ */

function KitDialogShell({
  open,
  onOpenChange,
  title,
  description,
  width = 648,
  /**
   * 弹层里有需要「探出容器」的浮层(取色器 / 字体表)时传 false。
   *
   * 就地渲染,壳一 clip 整个取色器只剩顶上一条 —— 2026-08-17 线上实点时
   * 就是这么发现的(色相条、hex 输入、按钮全被切在弹层外面)。
   */
  clip = true,
  children,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  title: string;
  description?: string;
  width?: number;
  clip?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        style={{ maxWidth: width }}

        overlayClassName="bg-[#090a0a]/70 backdrop-blur-[20px]"
        className={`gap-0 rounded-[20px] border-0 bg-[#1b1d1f]! p-0 shadow-[0px_9px_64px_rgba(0,0,0,0.6)] sm:max-w-none ${
          clip ? 'overflow-clip' : ''
        }`}
      >
        <div className="flex shrink-0 items-center py-2 pr-2.5 pl-2">
          <div className="flex min-h-10 min-w-0 flex-1 flex-col justify-center px-3">
            <DialogTitle className="min-w-0 truncate text-[16px] leading-6 font-semibold tracking-[-0.1px] text-white">
              {title}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {description ?? title}
            </DialogDescription>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => onOpenChange(false)}
            className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-transparent! text-[#b0b4ba] transition-colors hover:bg-[rgba(216,244,246,0.06)]! hover:text-white"
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function DialogFooterRow({
  hint,
  onCancel,
  onConfirm,
  confirmLabel,
  confirmDisabled,
  busy,
}: {
  hint?: string;
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel: string;
  confirmDisabled: boolean;
  busy: boolean;
}) {
  return (
    <div className="flex items-center justify-between p-5">
      <div className="min-w-0 truncate text-[12px] leading-4 font-medium tracking-[0.05px] text-[#696e77]">
        {hint ?? ''}
      </div>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex h-10 items-center justify-center rounded-[10px] bg-[rgba(221,234,248,0.08)]! px-4 text-[14px] font-medium text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.12)]!"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={confirmDisabled || busy}
          className={`inline-flex h-10 items-center justify-center gap-2 rounded-[10px] px-4 text-[14px] font-medium transition-colors ${
            confirmDisabled || busy
              ? 'cursor-not-allowed bg-[rgba(221,234,248,0.08)]! text-[rgba(217,237,255,0.36)]'
              : 'bg-[#edeef0]! text-[#111113] hover:bg-white!'
          }`}
        >
          {busy && <Loader2 size={14} className="animate-spin" />}
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 上传型:logo / brand assets / style references                       */
/* ------------------------------------------------------------------ */

type Pending = { file: File; url: string };

function UploadBody({
  config,
  kitId,
  onDone,
  onClose,
}: {
  config: SlotConfig;
  kitId: string | null;
  onDone: (kits: BrandKitView[]) => void;
  onClose: () => void;
}) {
  const [pending, setPending] = useState<Pending[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 从素材库挑的那批(已在库里,不用再传);存 id + 缩略图用于回显。 */
  const [picked, setPicked] = useState<
    { id: string; url: string; thumbUrl: string }[]
  >([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // objectURL 是手动分配的资源,组件走了要还回去,否则这一页每开一次弹层
  // 就漏一批 blob。
  useEffect(
    () => () => pending.forEach((item) => URL.revokeObjectURL(item.url)),
    [pending]
  );

  const take = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const room = (config.max ?? 10) - pending.length;
    const next = [...files]
      .slice(0, Math.max(0, room))
      .map((file) => ({ file, url: URL.createObjectURL(file) }));
    setPending((prev) => [...prev, ...next]);
    setError(null);
  };

  const total = pending.length + picked.length;

  const submit = async () => {
    if (total === 0) return;
    setBusy(true);
    setError(null);
    try {
      /*
       * 两路来源在这里合流成一串 assetId:
       * - 本地选的文件先写进资产库(两段:上传拿 id,再挂进品牌库)。不合成
       *   一个端点 —— 品牌库那条**只收 assetId 不收 URL**(models/brand-kit.ts
       *   头注),而资产库上传本来就有自己的去重与配额;
       * - 从 `image history` 挑的本来就在库里,直接用它的 id。
       */
      const assetIds = picked.map((item) => item.id);

      if (pending.length > 0) {
        const form = new FormData();
        for (const item of pending) form.append('files', item.file);
        const uploaded = UploadEnvelope.safeParse(
          await fetch('/api/assets/upload', {
            method: 'POST',
            body: form,
          }).then((res) => res.json())
        );
        if (!uploaded.success) throw new Error('upload failed');
        assetIds.push(...uploaded.data.data.items.map((item) => item.id));
      }

      if (assetIds.length === 0) throw new Error('no file accepted');

      const saved = AddedEnvelope.safeParse(
        await fetch('/api/brand-kit/items', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(kitId ? { kitId } : {}),
            items: assetIds.map((assetId) => ({ slot: config.slot, assetId })),
          }),
        }).then((res) => res.json())
      );
      if (!saved.success) throw new Error('save failed');

      onDone(saved.data.data.kits);
      onClose();
    } catch {
      setError('Upload failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-1">
        <div className="flex flex-col gap-2 px-2">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPT}
            className="hidden"
            onChange={(event) => {
              take(event.target.files);
              event.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              take(event.dataTransfer.files);
            }}
            className="flex h-[120px] w-full flex-col items-center justify-center gap-3 overflow-clip rounded-[12px] bg-[rgba(211,237,248,0.11)]! p-[10px] transition-colors hover:bg-[rgba(211,237,248,0.16)]!"
          >
            <span className="flex size-[38px] items-center justify-center rounded-full border border-[rgba(214,225,255,0.12)] bg-[rgba(216,244,246,0.04)]">
              <UploadGlyph />
            </span>
            <span className="flex flex-col items-center gap-0.5">
              <span className="text-center text-[12px] leading-4 font-medium tracking-[0.05px] text-[#b0b4ba]">
                {config.uploadHint}
              </span>
              <span className="text-center text-[11px] leading-4 font-normal text-[#696e77]">
                Support png and jpg files
              </span>
            </span>
          </button>

          {(pending.length > 0 || picked.length > 0) && (
            <div className="grid max-h-[168px] grid-cols-6 gap-2 overflow-y-auto px-0.5">
              {picked.map((item) => (
                <span
                  key={item.id}
                  className="group/cell relative block aspect-square overflow-hidden rounded-[10px] bg-[rgba(216,244,246,0.04)]"
                >
                  <Image
                    src={item.thumbUrl}
                    alt=""
                    fill
                    unoptimized
                    sizes="100px"
                    className="object-cover"
                  />
                  <button
                    type="button"
                    aria-label="Remove"
                    onClick={() =>
                      setPicked((prev) => prev.filter((p) => p.id !== item.id))
                    }
                    className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-black/60! text-white opacity-0 transition-opacity group-hover/cell:opacity-100"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}

              {pending.map((item, index) => (
                <span
                  key={item.url}
                  className="group/cell relative block aspect-square overflow-hidden rounded-[10px] bg-[rgba(216,244,246,0.04)]"
                >
                  <Image
                    src={item.url}
                    alt=""
                    fill
                    unoptimized
                    sizes="100px"
                    className="object-cover"
                  />
                  <button
                    type="button"
                    aria-label="Remove"
                    onClick={() => {
                      URL.revokeObjectURL(item.url);
                      setPending((prev) => prev.filter((_, i) => i !== index));
                    }}
                    className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-black/60! text-white opacity-0 transition-opacity group-hover/cell:opacity-100"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-center justify-center gap-2.5 py-1">
            <span className="h-px flex-1 bg-[rgba(214,225,255,0.02)]" />
            <span className="text-[12px] leading-4 tracking-[0.05px] text-[#b0b4ba]">
              OR
            </span>
            <span className="h-px flex-1 bg-[rgba(214,225,255,0.02)]" />
          </div>

          <div className="flex items-center justify-center py-1">
            <p className="text-[12px] leading-4 tracking-[0.05px] text-[#b0b4ba]">
              Scratch from{' '}
              {/*
                `Confirm (N)`)。组件本体复用工具面那个 —— 网格、灯箱、上传
              */}
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="cursor-pointer bg-transparent! text-[#fb23c2] hover:underline"
              >
                image history
              </button>
            </p>
          </div>

          {error && (
            <p className="px-1 pb-1 text-[12px] text-[#ff6369]">{error}</p>
          )}
        </div>
      </div>

      <DialogFooterRow
        hint={config.limitHint}
        onCancel={onClose}
        onConfirm={submit}
        confirmLabel={`Add (${total})`}
        confirmDisabled={total === 0}
        busy={busy}
      />

      <HistoryPickerDialog
        open={historyOpen}
        max={config.max ?? 10}
        alreadyPicked={picked}
        onOpenChange={setHistoryOpen}
        onConfirm={(chosen) => {
          // 合并而不是替换:选图器可以来回开几趟,每趟都在原有基础上加。
          setPicked((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            return [...prev, ...chosen.filter((item) => !seen.has(item.id))];
          });
          setHistoryOpen(false);
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

/**
 * 800 宽、#1b1d1f、圆角 20,标题 `Image History` + 关闭钮;内容是三页签
 * (Creations / Uploads / Favorites)加 126 见方的格子,每格左上一个 18px
 * 勾选框;底部 `Cancel` + `Confirm (N)`。
 *
 * 与工具面那个选图器的唯一区别是**点选语义**:那边点一下立刻带走,这边勾了
 * 攒着、按 Confirm 一次交。所以复用同一个组件的 `mode="multi"`,不另起一套
 * 网格与灯箱。
 *
 * `uploadsFromLibrary`:Uploads 页签必须读资产库里 `source=upload` 的那部分
 * —— 品牌库写面只收 assetId,而上传历史(asset_upload)那条链路没有 assetId。
 */
function HistoryPickerDialog({
  open,
  max,
  alreadyPicked,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  max: number;
  alreadyPicked: { id: string }[];
  onOpenChange: (next: boolean) => void;
  onConfirm: (chosen: { id: string; url: string; thumbUrl: string }[]) => void;
}) {
  const [chosen, setChosen] = useState<
    { id: string; url: string; thumbUrl: string }[]
  >([]);

  // 每次打开都清空:上一趟已经交给宿主了,再显示成选中会让人以为要重复加。
  useEffect(() => {
    if (open) setChosen([]);
  }, [open]);

  if (!open) return null;

  const room = max - alreadyPicked.length;

  return (
    <KitDialogShell
      open
      onOpenChange={onOpenChange}
      title="Image History"
      width={800}
    >
      <div className="flex h-[min(620px,70vh)] min-h-0 flex-col px-2">
        <ImageHistoryDialog
          open
          embedded
          mode="multi"
          uploadsFromLibrary
          onClose={() => onOpenChange(false)}
          onPick={() => undefined}
          selectedIds={chosen.map((item) => item.id)}
          onToggle={(entry) =>
            setChosen((prev) => {
              const hit = prev.find((item) => item.id === entry.id);
              if (hit) return prev.filter((item) => item.id !== entry.id);
              // 满了就不再收 —— 上限是弹层左下那句话许诺的。
              return prev.length >= room ? prev : [...prev, entry];
            })
          }
        />
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 p-5">
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="inline-flex h-10 items-center justify-center rounded-[10px] bg-[rgba(221,234,248,0.08)]! px-4 text-[14px] font-medium text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.12)]!"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={chosen.length === 0}
          onClick={() => onConfirm(chosen)}
          className={`inline-flex h-10 items-center justify-center rounded-[10px] px-4 text-[14px] font-medium transition-colors ${
            chosen.length === 0
              ? 'cursor-not-allowed bg-[rgba(221,234,248,0.08)]! text-[rgba(217,237,255,0.36)]'
              : 'bg-[#edeef0]! text-[#111113] hover:bg-white!'
          }`}
        >
          Confirm ({chosen.length})
        </button>
      </div>
    </KitDialogShell>
  );
}

function UploadGlyph() {
  return (
    <Upload size={16} className="text-[#b0b4ba]" aria-hidden />
  );
}

/* ------------------------------------------------------------------ */
/* 值型:color palette / typography                                     */
/* ------------------------------------------------------------------ */

function ValueBody({
  config,
  kitId,
  onDone,
  onClose,
}: {
  config: SlotConfig;
  kitId: string | null;
  onDone: (kits: BrandKitView[]) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isColor = config.slot === 'color';

  const submit = async () => {
    if (picked.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const saved = AddedEnvelope.safeParse(
        await fetch('/api/brand-kit/items', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(kitId ? { kitId } : {}),
            items: picked.map((value) => ({ slot: config.slot, value })),
          }),
        }).then((res) => res.json())
      );
      if (!saved.success) throw new Error('save failed');
      onDone(saved.data.data.kits);
      onClose();
    } catch {
      setError('Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="relative px-2">
        <div className="grid grid-cols-5 gap-2">
          <button
            type="button"
            onClick={() => setPicking(true)}
            disabled={picked.length >= (config.max ?? 30)}
            className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-[12px] bg-[rgba(216,244,246,0.04)]! transition-colors hover:bg-[rgba(216,244,246,0.08)]! disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="flex size-9 items-center justify-center rounded-full border border-[rgba(214,225,255,0.12)] bg-[rgba(216,244,246,0.04)] text-[18px] leading-none text-[#b0b4ba]">
              +
            </span>
            <span className="text-[12px] leading-4 font-medium text-[#b0b4ba]">
              Add new
            </span>
          </button>

          {picked.map((value, index) => (
            <span
              key={`${value}-${index}`}
              className="group/cell relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-[12px] bg-[rgba(216,244,246,0.04)]"
            >
              {isColor ? (
                <span
                  className="block size-full"
                  style={{ backgroundColor: value }}
                />
              ) : (
                <span
                  className="px-1 text-center text-[13px] leading-4 break-words text-white"
                  style={{ fontFamily: `'${value}', sans-serif` }}
                >
                  {value}
                </span>
              )}
              <button
                type="button"
                aria-label={`Remove ${value}`}
                onClick={() =>
                  setPicked((prev) => prev.filter((_, i) => i !== index))
                }
                className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-black/60! text-white opacity-0 transition-opacity group-hover/cell:opacity-100"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>

        {error && <p className="pt-2 text-[12px] text-[#ff6369]">{error}</p>}

        {picking &&
          (isColor ? (
            <ColorPicker
              onCancel={() => setPicking(false)}
              onPick={(hex) => {
                setPicked((prev) => [...prev, hex]);
                setPicking(false);
              }}
            />
          ) : (
            <FontPicker
              onCancel={() => setPicking(false)}
              onPick={(family) => {
                setPicked((prev) => [...prev, family]);
                setPicking(false);
              }}
            />
          ))}
      </div>

      <DialogFooterRow
        hint={config.limitHint}
        onCancel={onClose}
        onConfirm={submit}
        confirmLabel={`Add (${picked.length})`}
        confirmDisabled={picked.length === 0}
        busy={busy}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 取色器                                                              */
/* ------------------------------------------------------------------ */

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** HSV → hex。取色器面板的两个轴就是 S 与 V,色相条是 H。 */
function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(5)}${f(3)}${f(1)}`.toUpperCase();
}

function ColorPicker({
  onPick,
  onCancel,
}: {
  onPick: (hex: string) => void;
  onCancel: () => void;
}) {
  const [hue, setHue] = useState(243);
  const [sat, setSat] = useState(0.7);
  const [val, setVal] = useState(0.9);
  const [text, setText] = useState('4F46E5');
  const areaRef = useRef<HTMLDivElement>(null);

  const hex = useMemo(() => hsvToHex(hue, sat, val), [hue, sat, val]);

  // 拖动面板 / 色相条改的是 HSV,输入框里的字跟着走;反向(手打 hex)只在
  // 合法六位时才回写,免得打到一半就被纠正。
  useEffect(() => setText(hex.slice(1)), [hex]);

  const trackArea = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = areaRef.current?.getBoundingClientRect();
    if (!box) return;
    setSat(clamp01((event.clientX - box.left) / box.width));
    setVal(clamp01(1 - (event.clientY - box.top) / box.height));
  };

  const commitText = (raw: string) => {
    setText(raw.replace(/[^0-9a-fA-F]/g, '').slice(0, 6));
  };

  const typed = /^[0-9a-fA-F]{6}$/.test(text) ? `#${text.toUpperCase()}` : null;

  return (
    <div className="absolute top-full left-2 z-10 mt-2 w-[240px] rounded-[12px] border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-3 shadow-[0px_9px_40px_rgba(0,0,0,0.6)]">
      <div
        ref={areaRef}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          trackArea(event);
        }}
        onPointerMove={(event) => {
          if (event.buttons === 1) trackArea(event);
        }}
        className="relative h-[124px] w-full cursor-crosshair rounded-[6px]"
        style={{
          backgroundImage: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hue} 100% 50%))`,
        }}
      >
        <span
          className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"
          style={{ left: `${sat * 100}%`, top: `${(1 - val) * 100}%` }}
        />
      </div>

      <input
        type="range"
        min={0}
        max={359}
        value={hue}
        aria-label="Hue"
        onChange={(event) => setHue(Number(event.target.value))}
        className="mt-3 h-3 w-full cursor-pointer appearance-none rounded-full"
        style={{
          backgroundImage:
            'linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)',
        }}
      />

      <div className="mt-3 flex items-center gap-2">
        <span
          className="size-7 shrink-0 rounded-[6px] border border-white/10"
          style={{ backgroundColor: typed ?? hex }}
        />
        <div className="flex h-8 min-w-0 flex-1 items-center gap-1 rounded-[6px] bg-[rgba(216,244,246,0.04)] px-2">
          <span className="text-[13px] text-[#696e77]">#</span>
          <input
            value={text}
            aria-label="Hex color"
            onChange={(event) => commitText(event.target.value)}
            className="min-w-0 flex-1 border-0! bg-transparent! text-[13px] text-white uppercase outline-none"
          />
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-9 flex-1 rounded-[8px] bg-[rgba(221,234,248,0.08)]! text-[13px] font-medium text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.12)]!"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onPick(typed ?? hex)}
          className="h-9 flex-1 rounded-[8px] bg-[#edeef0]! text-[13px] font-medium text-[#111113] transition-colors hover:bg-white!"
        >
          Add
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 字体选择器                                                          */
/* ------------------------------------------------------------------ */

function FontPicker({
  onPick,
  onCancel,
}: {
  onPick: (family: string) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const matches = useMemo(
    () =>
      BRAND_FONT_OPTIONS.filter((family) =>
        family.toLowerCase().includes(query.trim().toLowerCase())
      ),
    [query]
  );
  useGoogleFontPreview(matches.slice(0, 24));

  return (
    <div className="absolute top-full left-2 z-10 mt-2 flex max-h-[360px] w-[268px] flex-col rounded-[12px] border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-2 shadow-[0px_9px_40px_rgba(0,0,0,0.6)]">
      <div className="flex h-9 shrink-0 items-center gap-2 rounded-[8px] bg-[rgba(216,244,246,0.04)] px-2.5">
        <Search size={14} className="shrink-0 text-[#696e77]" />
        <input
          value={query}
          autoFocus
          placeholder="Search font"
          onChange={(event) => setQuery(event.target.value)}
          className="min-w-0 flex-1 border-0! bg-transparent! text-[13px] text-white outline-none placeholder:text-[#5c6166]"
        />
      </div>

      <div className="mt-1 min-h-0 flex-1 overflow-y-auto">
        {matches.length === 0 ? (
          <p className="px-2 py-6 text-center text-[12px] text-[#5c6166]">
            No font matches “{query}”
          </p>
        ) : (
          matches.map((family) => (
            <button
              key={family}
              type="button"
              onClick={() => setSelected(family)}
              className={`flex h-9 w-full items-center justify-between rounded-[8px] px-2 text-left text-[14px] transition-colors ${
                selected === family
                  ? 'bg-[rgba(216,244,246,0.08)]! text-white'
                  : 'bg-transparent! text-[#d3d6d9] hover:bg-[rgba(216,244,246,0.06)]!'
              }`}
              style={{ fontFamily: `'${family}', sans-serif` }}
            >
              <span className="min-w-0 truncate">{family}</span>
              {selected === family && (
                <Check size={14} className="shrink-0 text-[#fb23c2]" />
              )}
            </button>
          ))
        )}
      </div>

      <div className="mt-2 flex shrink-0 gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-9 flex-1 rounded-[8px] bg-[rgba(221,234,248,0.08)]! text-[13px] font-medium text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.12)]!"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!selected}
          onClick={() => selected && onPick(selected)}
          className={`h-9 flex-1 rounded-[8px] text-[13px] font-medium transition-colors ${
            selected
              ? 'bg-[#edeef0]! text-[#111113] hover:bg-white!'
              : 'cursor-not-allowed bg-[rgba(221,234,248,0.08)]! text-[rgba(217,237,255,0.36)]'
          }`}
        >
          Save
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 规则型:brand rules                                                  */
/* ------------------------------------------------------------------ */

function RulesBody({
  kitId,
  items,
  onDone,
  onClose,
}: {
  kitId: string | null;
  items: BrandKitItem[];
  onDone: (kits: BrandKitView[]) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<BrandRuleKind | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rules = items.filter((item) => item.slot === 'rule');

  const save = async () => {
    if (!kind || text.trim().length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const saved = AddedEnvelope.safeParse(
        await fetch('/api/brand-kit/items', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(kitId ? { kitId } : {}),
            items: [{ slot: 'rule', value: text.trim(), label: kind }],
          }),
        }).then((res) => res.json())
      );
      if (!saved.success) throw new Error('save failed');
      onDone(saved.data.data.kits);
      setKind(null);
      setText('');
    } catch {
      setError('Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const drop = async (id: string) => {
    const res = KitsEnvelope.safeParse(
      await fetch(`/api/brand-kit/items/${id}`, { method: 'DELETE' }).then(
        (r) => r.json()
      )
    );
    if (res.success) onDone(res.data.data.kits);
  };

  return (
    <div className="flex flex-col gap-3 px-5 pt-1 pb-5">
      <p className="text-[13px] leading-5 font-medium text-white">
        Rules help AI follow your brand when generating videos, images and
        audios.
      </p>

      <div className="flex flex-wrap gap-2">
        {BRAND_RULE_KINDS.map((entry) => (
          <button
            key={entry.value}
            type="button"
            onClick={() => {
              setKind(entry.value);
              setText('');
            }}
            className={`inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-3 text-[13px] font-medium transition-colors ${
              kind === entry.value
                ? 'border-[#ff24c5]/[0.98]! bg-[rgba(251,35,194,0.12)]! text-white'
                : 'border-[rgba(214,225,255,0.12)]! bg-transparent! text-[#d3d6d9] hover:bg-[rgba(216,244,246,0.06)]!'
            }`}
          >
            <span className="text-[15px] leading-none">+</span>
            {entry.label}
          </button>
        ))}
      </div>

      {kind && (
        <div className="flex flex-col gap-2">
          <textarea
            value={text}
            autoFocus
            rows={3}
            placeholder="Write one rule — e.g. “always keep the logo on a solid background”."
            onChange={(event) => setText(event.target.value)}
            className="w-full resize-none rounded-[10px] border border-[rgba(214,225,255,0.12)]! bg-[rgba(216,244,246,0.04)]! px-3 py-2 text-[13px] leading-5 text-white outline-none placeholder:text-[#5c6166]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setKind(null)}
              className="h-9 rounded-[8px] bg-[rgba(221,234,248,0.08)]! px-4 text-[13px] font-medium text-[#b0b4ba]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={text.trim().length === 0 || busy}
              className={`inline-flex h-9 items-center gap-2 rounded-[8px] px-4 text-[13px] font-medium ${
                text.trim().length === 0 || busy
                  ? 'cursor-not-allowed bg-[rgba(221,234,248,0.08)]! text-[rgba(217,237,255,0.36)]'
                  : 'bg-[#edeef0]! text-[#111113] hover:bg-white!'
              }`}
            >
              {busy && <Loader2 size={13} className="animate-spin" />}
              Save
            </button>
          </div>
        </div>
      )}

      {error && <p className="text-[12px] text-[#ff6369]">{error}</p>}

      {rules.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {rules.map((rule) => (
            <div
              key={rule.id}
              className="group/rule flex items-start gap-2 rounded-[10px] bg-[rgba(216,244,246,0.04)] px-3 py-2"
            >
              <span className="mt-0.5 shrink-0 rounded-[6px] bg-[rgba(251,35,194,0.16)] px-1.5 py-0.5 text-[10px] font-semibold text-[#ff8ad4] uppercase">
                {(rule.label ?? 'custom').replace(/_/g, ' ')}
              </span>
              <span className="min-w-0 flex-1 text-[13px] leading-5 break-words text-[#d3d6d9]">
                {rule.value}
              </span>
              <button
                type="button"
                aria-label="Delete rule"
                onClick={() => void drop(rule.id)}
                className="shrink-0 bg-transparent! text-[#696e77] opacity-0 transition-opacity group-hover/rule:opacity-100 hover:text-[#ff6369]"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="h-9 rounded-[8px] bg-[rgba(221,234,248,0.08)]! px-4 text-[13px] font-medium text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.12)]!"
        >
          Done
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 对外:槽位弹层                                                       */
/* ------------------------------------------------------------------ */

export function SlotDialog({
  config,
  kitId,
  items,
  onOpenChange,
  onDone,
}: {
  config: SlotConfig | null;
  kitId: string | null;
  items: BrandKitItem[];
  onOpenChange: (next: boolean) => void;
  onDone: (kits: BrandKitView[]) => void;
}) {
  if (!config) return null;

  const close = () => onOpenChange(false);

  return (
    <KitDialogShell
      open
      onOpenChange={onOpenChange}
      title={config.dialogTitle}
      width={config.kind === 'rules' ? 576 : 648}
      clip={config.kind !== 'value'}
    >
      {config.kind === 'upload' && (
        <UploadBody
          config={config}
          kitId={kitId}
          onDone={onDone}
          onClose={close}
        />
      )}
      {config.kind === 'value' && (
        <ValueBody
          config={config}
          kitId={kitId}
          onDone={onDone}
          onClose={close}
        />
      )}
      {config.kind === 'rules' && (
        <RulesBody
          kitId={kitId}
          items={items}
          onDone={onDone}
          onClose={close}
        />
      )}
    </KitDialogShell>
  );
}

/* ------------------------------------------------------------------ */
/* 对外:kit 的新建 / 编辑                                              */
/* ------------------------------------------------------------------ */

export function KitFormDialog({
  mode,
  kit,
  onOpenChange,
  onDone,
}: {
  mode: 'create' | 'edit' | null;
  kit: BrandKitView | null;
  onOpenChange: (next: boolean) => void;
  onDone: (kits: BrandKitView[], kitId?: string) => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 每次打开都从当前 kit 重新灌一遍:上一次编辑留下的字不该出现在下一个 kit 的
  // 表单里。
  useEffect(() => {
    if (!mode) return;
    setName(mode === 'edit' ? (kit?.name ?? '') : '');
    setDescription(mode === 'edit' ? (kit?.description ?? '') : '');
    setError(null);
  }, [mode, kit]);

  const submit = useCallback(async () => {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const body = JSON.stringify({
        name: trimmed,
        description: description.trim() || (mode === 'edit' ? null : undefined),
      });
      const res = await fetch(
        mode === 'edit' && kit
          ? `/api/brand-kit/kits/${kit.id}`
          : '/api/brand-kit/kits',
        {
          method: mode === 'edit' ? 'PATCH' : 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        }
      ).then((r) => r.json());

      const parsed = KitsEnvelope.safeParse(res);
      if (!parsed.success) throw new Error('save failed');
      onDone(
        parsed.data.data.kits,
        typeof res?.data?.kitId === 'string' ? res.data.kitId : undefined
      );
      onOpenChange(false);
    } catch {
      setError('Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  }, [description, kit, mode, name, onDone, onOpenChange]);

  if (!mode) return null;

  return (
    <KitDialogShell
      open
      onOpenChange={onOpenChange}
      title={
        mode === 'edit' ? 'Edit brand kit information' : 'Create a brand kit'
      }
      width={576}
    >
      <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] leading-5 text-[#b0b4ba]">Name</span>
          <input
            value={name}
            autoFocus
            maxLength={100}
            placeholder="Brand kit 1"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit();
            }}
            className="h-11 w-full rounded-[10px] border border-[rgba(214,225,255,0.12)]! bg-[rgba(216,244,246,0.04)]! px-3 text-[14px] text-white outline-none placeholder:text-[#5c6166]"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1.5 text-[13px] leading-5 text-[#b0b4ba]">
            Description
            <span className="rounded-[5px] bg-[rgba(216,244,246,0.06)] px-1.5 py-0.5 text-[10px] font-medium text-[#696e77]">
              Optional
            </span>
          </span>
          <textarea
            value={description}
            rows={3}
            maxLength={1000}
            placeholder="Write a short description of your brand kit and how it should guide design generation."
            onChange={(event) => setDescription(event.target.value)}
            className="w-full resize-none rounded-[10px] border border-[rgba(214,225,255,0.12)]! bg-[rgba(216,244,246,0.04)]! px-3 py-2.5 text-[13px] leading-5 text-white outline-none placeholder:text-[#5c6166]"
          />
        </label>

        {error && <p className="text-[12px] text-[#ff6369]">{error}</p>}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-10 rounded-[10px] bg-[rgba(221,234,248,0.08)]! px-4 text-[14px] font-medium text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.12)]!"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={name.trim().length === 0 || busy}
            className={`inline-flex h-10 items-center gap-2 rounded-[10px] px-5 text-[14px] font-medium transition-colors ${
              name.trim().length === 0 || busy
                ? 'cursor-not-allowed bg-[rgba(221,234,248,0.08)]! text-[rgba(217,237,255,0.36)]'
                : 'bg-[#ff24c5]/[0.98]! text-white hover:bg-[#ff4ed2]!'
            }`}
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            Save
          </button>
        </div>
      </div>
    </KitDialogShell>
  );
}

/* ------------------------------------------------------------------ */
/* 对外:删除确认                                                       */
/* ------------------------------------------------------------------ */

export function DeleteKitDialog({
  kit,
  onOpenChange,
  onDone,
}: {
  kit: BrandKitView | null;
  onOpenChange: (next: boolean) => void;
  onDone: (kits: BrandKitView[]) => void;
}) {
  const [busy, setBusy] = useState(false);

  if (!kit) return null;

  const remove = async () => {
    setBusy(true);
    try {
      const parsed = KitsEnvelope.safeParse(
        await fetch(`/api/brand-kit/kits/${kit.id}`, {
          method: 'DELETE',
        }).then((r) => r.json())
      );
      if (parsed.success) onDone(parsed.data.data.kits);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KitDialogShell
      open
      onOpenChange={onOpenChange}
      title="Delete brand kit"
      width={440}
    >
      <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
        {/* 删 kit 连着删它的全部条目(库上 CASCADE),这句必须说清楚。 */}
        <p className="text-[13px] leading-5 text-[#b0b4ba]">
          “{kit.name}” and everything saved in it will be removed. This cannot
          be undone.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-10 rounded-[10px] bg-[rgba(221,234,248,0.08)]! px-4 text-[14px] font-medium text-[#b0b4ba]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void remove()}
            disabled={busy}
            className="inline-flex h-10 items-center gap-2 rounded-[10px] bg-[#e5484d]! px-5 text-[14px] font-medium text-white transition-colors hover:bg-[#ec5d62]!"
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            Delete
          </button>
        </div>
      </div>
    </KitDialogShell>
  );
}
