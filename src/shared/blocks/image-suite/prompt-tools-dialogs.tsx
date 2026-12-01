'use client';

import { useRef } from 'react';
import Image from 'next/image';
import { Loader2, ScanSearch, X } from 'lucide-react';

import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';

/**
 * (上传 / 从历史选),右栏生成的 prompt,底部 Use Prompt 回填主表单。
 * 纯受控展示件:上传/生成/回填的编排全在 workbench(它已持有 History 弹层
 * 与 prompt state,再造一份只会分叉)。
 *
 * ## 为什么走 Radix Dialog(LQW-164 B6)
 *
 * 此前是手写的 `<div role="dialog">`,全文件没有任何 Escape 处理,唯一的
 * 关闭入口是 X —— 与 `asset-confirm-dialog.tsx` 头注同一类问题。换成
 * `components/ui/dialog.tsx` 的 Radix Dialog 免费拿到 Esc / 焦点陷阱 /
 * `aria-modal`,且它在 `create-world-dialog.tsx` 里嵌套打开(外层也是同一套
 * Radix Dialog)时,Radix 的 dismissable-layer 栈天然只关最上面那一层,不用
 * 自己写「哪层该响应 Esc」的判断。视觉与自带 X 保留(`showCloseButton={false}`
 * + 自定义 className),不引入新依赖。
 */
export function ImageToPromptDialog({
  open,
  image,
  text,
  loading,
  uploading,
  error,
  onUploadFiles,
  onPickFromHistory,
  onUsePrompt,
  onClose,
}: {
  open: boolean;
  image: string | null;
  text: string | null;
  loading: boolean;
  uploading: boolean;
  error: string | null;
  onUploadFiles: (files: FileList | null) => void;
  onPickFromHistory: () => void;
  onUsePrompt: () => void;
  onClose: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        data-testid="image-to-prompt"
        showCloseButton={false}
        aria-describedby={undefined}
        overlayClassName="bg-black/60"
        className="flex max-h-[80vh] w-[min(880px,100%)] flex-col gap-0 rounded-[16px] border-white/10 bg-[#161718] p-0 shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)] sm:max-w-[880px]"
      >
        <div className="flex items-center justify-between px-5 py-4">
          <DialogTitle className="text-[15px] font-semibold text-white">
            {formCopy('Image to Prompt')}
          </DialogTitle>
          <button
            type="button"
            aria-label={formCopy('Close')}
            onClick={onClose}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={15} />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 px-5 pb-5 sm:grid-cols-2">
          {/* 左栏:选图 */}
          <div className="flex min-h-[320px] flex-col rounded-[12px] border border-white/[0.08] bg-[#101112]">
            <p className="px-4 pt-3 pb-2 text-[13px] font-semibold text-white">
              {formCopy('Upload an image')}
            </p>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(event) => {
                onUploadFiles(event.target.files);
                event.target.value = '';
              }}
            />
            {image ? (
              <button
                type="button"
                title={formCopy('Replace image')}
                onClick={() => fileRef.current?.click()}
                className="relative m-3 mt-0 min-h-0 flex-1 cursor-pointer overflow-hidden rounded-[10px] bg-black/40"
              >
                <Image
                  src={image}
                  alt="Selected image"
                  fill
                  sizes="420px"
                  unoptimized
                  className="object-contain"
                />
              </button>
            ) : (
              <div className="m-3 mt-0 flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-white/10 text-center">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  className="flex cursor-pointer flex-col items-center gap-2 text-[#9ba1a6] transition-colors hover:text-white disabled:cursor-wait"
                >
                  {uploading ? (
                    <Loader2 size={22} className="animate-spin" />
                  ) : (
                    <ScanSearch size={22} />
                  )}
                  <span className="text-[13px]">
                    {formCopy(
                      uploading ? 'Uploading…' : 'Upload or choose an image'
                    )}
                  </span>
                </button>
                <p className="text-[12px] text-[#5c6166]">
                  {formCopy('Click to upload / choose from')}
                  {formCopy(' ')}
                  <button
                    type="button"
                    onClick={onPickFromHistory}
                    className="cursor-pointer text-[#c9cdd1] underline underline-offset-2 hover:text-white"
                  >
                    {formCopy('History')}
                  </button>
                </p>
              </div>
            )}
          </div>

          {/* 右栏:生成的 prompt */}
          <div className="flex min-h-[320px] flex-col rounded-[12px] border border-white/[0.08] bg-[#101112]">
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {loading ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-[#9ba1a6]">
                  <Loader2 size={20} className="animate-spin" />
                  <span className="text-[13px]">
                    {formCopy('Reading the image…')}
                  </span>
                </div>
              ) : text ? (
                <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-[#edeef0]">
                  {formCopy(text)}
                </p>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-[#5c6166]">
                  <ScanSearch size={22} />
                  <span className="text-[13px]">
                    {formCopy('Upload an image to generate a prompt')}
                  </span>
                </div>
              )}
              {error && (
                <p role="alert" className="mt-3 text-[12px] text-[#ff6b81]">
                  {error}
                </p>
              )}
            </div>
            <div className="p-3 pt-0">
              <button
                type="button"
                disabled={!text || loading}
                onClick={onUsePrompt}
                className={`w-full rounded-[10px] py-2.5 text-[14px] font-semibold transition-all ${
                  text && !loading
                    ? 'cursor-pointer bg-[#edeef0] text-[#101112] hover:brightness-90'
                    : 'cursor-not-allowed bg-white/10 text-[#5c6166]'
                }`}
              >
                {formCopy('Use Prompt')}
              </button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 居中大模态 + 大号 textarea,双向绑定同一 prompt state)。
 */
export function PromptExpandDialog({
  open,
  value,
  placeholder,
  onChange,
  onClose,
}: {
  open: boolean;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onClose: () => void;
}) {
  const formCopy = useSharedFormCopy();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={formCopy('Prompt editor')}
        data-testid="prompt-expand"
        className="flex h-[min(560px,84vh)] w-[min(1080px,100%)] flex-col rounded-[16px] border border-white/10 bg-[#161718] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]"
      >
        <div className="flex items-center justify-between px-5 py-4">
          <h2 className="text-[15px] font-semibold text-white">
            {formCopy('Describe your image')}
          </h2>
          <button
            type="button"
            aria-label={formCopy('Close')}
            onClick={onClose}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={15} />
          </button>
        </div>
        <div className="min-h-0 flex-1 px-5 pb-5">
          {/* eslint-disable-next-line jsx-a11y/no-autofocus -- 打开就是为了打字 */}
          <textarea
            autoFocus
            aria-label={formCopy('Prompt')}
            placeholder={formCopy(placeholder)}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            className="h-full w-full resize-none rounded-[12px] border border-white/10 bg-black/25 p-4 text-[14px] leading-relaxed text-[#edeef0] outline-none placeholder:text-[#5c6166]"
          />
        </div>
      </div>
    </div>
  );
}
