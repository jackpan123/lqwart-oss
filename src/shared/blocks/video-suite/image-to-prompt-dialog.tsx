'use client';

/**
 * Image to Prompt 弹框(提示词框底下那颗 Prompt from Image 钮点开的,账本
 *
 * - 880×606 居中,r20,标题「Image to Prompt」+ 右上 32 见方关闭钮;
 * - 左半「Upload an image」卡:虚线投放区(44 圆里 Gallery 图标叠 + 角标、
 *   「Upload or choose an image」/「Click or drag to upload / choose from History」),
 *   有图态 = 同图 object-cover 底衬 + `backdrop-blur-[40px] bg-black/65` +
 *   object-contain 原图,hover 右上 Expand preview / Replace / Remove 三颗;
 * - 右半:空态是扫描图标 +「Upload an image to generate a prompt」,选图后立刻
 *   反推(「Generating prompt...」),结果是一段 13/20 的正文;
 * - 底部「Use Prompt」:无图禁用(aria-label 带「upload an image first」),
 *   点了**整段替换**提示词框并关弹框;弹框每次打开都是空态,不记上一次。
 *
 * 由宿主渲染后从 `historyPanel` 递进来,挂在这层 fixed 遮罩里靠右 —— 否则它
 * (右栏里的 absolute z-20)会被这层 z-50 的遮罩盖住。
 */
import { useRef, useState } from 'react';
import { X } from 'lucide-react';

import { AddIcon, GalleryIcon } from '@/shared/blocks/image-suite/suite-icons';

import { HoverActions } from './fields';
import { ScanFrameIcon } from './icons';

export function ImageToPromptDialog({
  image,
  uploading = false,
  prompt,
  generating,
  error,
  onClose,
  onUploadFiles,
  onPickHistory,
  onRemove,
  onPreview,
  onUse,
  historyPanel,
}: {
  image: string | null;
  uploading?: boolean;
  prompt: string | null;
  generating: boolean;
  error: string | null;
  onClose: () => void;
  onUploadFiles: (files: FileList | null) => void;
  onPickHistory: () => void;
  onRemove: () => void;
  onPreview: () => void;
  onUse: (prompt: string) => void;
  historyPanel?: React.ReactNode;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const canUse = Boolean(prompt) && !generating;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60"
      data-testid="image-to-prompt-overlay"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Image to Prompt"
        className="fixed top-1/2 left-1/2 flex max-h-[calc(100%-32px)] w-[calc(100%-32px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[20px] bg-[#121314] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)] md:w-full md:max-w-[880px]"
      >
        <div className="flex h-14 shrink-0 items-center justify-between px-5">
          <h2 className="text-[16px] leading-6 font-semibold text-[#edeef0]">
            Image to Prompt
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white [&_svg]:size-5"
          >
            <X />
          </button>
        </div>

        <div className="flex h-[calc(100vh-100px)] flex-col gap-1 px-2 pb-2 md:h-[550px] md:flex-row">
          {/* 左:Upload an image */}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[16px] bg-[#242729]">
            <div className="flex shrink-0 items-center py-3 pr-1 pl-4">
              <span className="text-[14px] leading-5 font-semibold text-[#edeef0]">
                Upload an image
              </span>
            </div>
            <div className="min-h-0 flex-1 px-1 pb-1">
              <div className="relative size-full">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => {
                    onUploadFiles(event.target.files);
                    event.target.value = '';
                  }}
                />
                {image ? (
                  <div className="group relative flex size-full items-center justify-center overflow-clip rounded-[12px] bg-[#101112]">
                    <div className="relative size-full">
                      <div className="pointer-events-none absolute inset-0 rounded-[12px]">
                        <div className="absolute inset-0 rounded-[12px] bg-[#101112]" />
                        {/* eslint-disable-next-line @next/next/no-img-element -- 底衬是同一张已选图,任意来源域 */}
                        <img
                          src={image}
                          alt=""
                          aria-hidden
                          className="absolute size-full max-w-none rounded-[12px] object-cover"
                        />
                      </div>
                      <div className="relative flex size-full min-h-0 min-w-0 flex-1 items-center justify-center overflow-clip rounded-[12px] bg-black/65 backdrop-blur-[40px]">
                        {/* eslint-disable-next-line @next/next/no-img-element -- 已选图任意来源域 */}
                        <img
                          src={image}
                          alt="Image to prompt source"
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                    </div>
                    <HoverActions
                      onPreview={onPreview}
                      onReplace={() => fileRef.current?.click()}
                      onClear={onRemove}
                      replaceLabel="Replace"
                      clearLabel="Remove"
                    />
                  </div>
                ) : (
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Upload or choose an image"
                    onClick={() => !uploading && fileRef.current?.click()}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        if (!uploading) fileRef.current?.click();
                      }
                    }}
                    onDragOver={(event) => {
                      event.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(event) => {
                      event.preventDefault();
                      setDragOver(false);
                      if (!uploading) onUploadFiles(event.dataTransfer.files);
                    }}
                    className={`flex size-full cursor-pointer flex-col items-center justify-center gap-3 overflow-clip rounded-[12px] border border-dashed bg-[#101112] px-2 text-center transition-colors duration-300 ${
                      dragOver
                        ? 'border-white/50 bg-white/5'
                        : 'border-[#d3edf8]/[0.11] hover:border-white/30'
                    }`}
                  >
                    <span className="relative size-11 shrink-0 rounded-full">
                      <span className="absolute inset-0 rounded-full bg-[#696e77]/10" />
                      <GalleryIcon className="absolute top-3 left-3 size-5 text-white" />
                      <span className="absolute top-[26px] left-8 flex size-6 items-center justify-center overflow-clip rounded-full bg-[#101112] text-white">
                        <AddIcon className="size-4" />
                      </span>
                    </span>
                    <span className="flex w-full flex-col items-center gap-[2px]">
                      <p className="text-[13px] leading-5 font-medium text-white">
                        {uploading ? 'Uploading…' : 'Upload or choose an image'}
                      </p>
                      <p className="text-[12px] leading-4 text-[#696e77]">
                        Click or drag to upload / choose from{' '}
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onPickHistory();
                          }}
                          className="cursor-pointer text-[#b0b4ba] underline underline-offset-2 transition-colors hover:text-white"
                        >
                          History
                        </button>
                      </p>
                    </span>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 右:生成的提示词 */}
          <section className="flex min-w-0 flex-1 flex-col gap-2 rounded-[12px] bg-[#242729] p-1">
            <div className="flex-1 overflow-y-auto p-2">
              {prompt && !generating ? (
                <p
                  data-testid="image-to-prompt-result"
                  className="text-[13px] leading-5 whitespace-pre-wrap text-[#d5d8dc]"
                >
                  {prompt}
                </p>
              ) : (
                <div className="flex h-full items-center justify-center">
                  <div className="flex flex-col items-center gap-3 text-[#9ba1a6]">
                    <ScanFrameIcon
                      size={32}
                      className={generating ? 'animate-pulse' : undefined}
                    />
                    <span className="text-center text-[14px]">
                      {generating
                        ? 'Generating prompt...'
                        : (error ?? 'Upload an image to generate a prompt')}
                    </span>
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              aria-label={
                canUse ? 'Use Prompt' : 'Use Prompt (upload an image first)'
              }
              disabled={!canUse}
              onClick={() => prompt && onUse(prompt)}
              className={`h-9 w-full rounded-[12px] text-[13px] font-medium transition-colors ${
                canUse
                  ? 'cursor-pointer bg-[#edeef0] text-[#121314] hover:opacity-90'
                  : 'cursor-not-allowed bg-white/[0.06] text-[#9ba1a6]'
              }`}
            >
              Use Prompt
            </button>
          </section>
        </div>
      </div>

      {historyPanel && (
        <div className="absolute inset-y-0 right-0 w-[min(816px,100%)]">
          {historyPanel}
        </div>
      )}
    </div>
  );
}
