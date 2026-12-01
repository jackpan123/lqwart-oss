'use client';

/**
 * Edit Image 的模型选择面板。
 *
 * 而是盖在右侧资产区上的覆盖面板 —— 左缘贴 split-pane 把手,占满右区高度,
 * 点击即关。此前抬头注释记录的「居中大模态」是误采,连同挂载点一并纠正:
 * 本组件由 workbench 挂进**右区 relative 容器**做 absolute 覆盖,不再
 *
 * 双向闸不在这里:父级把已按当前模式过滤的 availableModels 传进来,本组件
 */

import { useEffect } from 'react';
import { X } from 'lucide-react';

import { ModelBrandIcon } from './provider-icons';

export type EditModelDialogEntry = {
  slug: string;
  name: string;
  tagline: string;
  provider: string;
};

export function EditModelDialog({
  open,
  models,
  selectedSlug,
  onSelect,
  onClose,
}: {
  open: boolean;
  models: readonly EditModelDialogEntry[];
  selectedSlug: string;
  onSelect: (slug: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="presentation"
      className="absolute inset-0 z-30 bg-black/50"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Model"
        data-testid="edit-model-dialog"
        /*
          2026-08-16 复量:面板**吃满整个右区**(实测 756 宽 = 右区全宽),
          不是封顶 660;圆角 20、无边框。此前那道 1px 亮边与 660 的封顶都是
          上一轮的估值。
        */
        className="flex h-full w-full flex-col overflow-hidden rounded-[20px] bg-[#1b1d1f] shadow-[8px_0_48px_0_rgba(0,0,0,0.45)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-5 pt-4 pb-2">
          <h2 className="min-w-0 flex-1 truncate text-[16px] font-semibold text-white">
            Model
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div
          role="listbox"
          aria-label="Edit model"
          className="min-h-0 flex-1 overflow-y-auto px-[15px] pb-2"
        >
          {/*
            行的五个数逐项复量:60 高、r12、内距 `8 12 8 8`、图标垫一枚 44
            见方 r12 的 rgba(221,234,248,.08) 底片、名 12/600/20 白、说明
            12/400/16 #696e77;选中垫 rgba(217,237,254,.15)。
          */}
          {models.map((entry) => (
            <button
              key={entry.slug}
              type="button"
              role="option"
              aria-selected={entry.slug === selectedSlug}
              onClick={() => {
                onSelect(entry.slug);
                onClose();
              }}
              className={`mb-0.5 flex w-full cursor-pointer items-center gap-3 rounded-[12px] py-2 pr-3 pl-2 text-left transition-colors ${
                entry.slug === selectedSlug
                  ? 'bg-[rgba(217,237,254,0.15)]'
                  : 'hover:bg-white/[0.04]'
              }`}
            >
              {/*
                底片由外面这枚 44 见方的 span 出;ModelBrandIcon 自带的那层
                (4% 白底 + p8)要关掉,否则 24 的位里只剩 8px 的图形。
              */}
              <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[rgba(221,234,248,0.08)]">
                <ModelBrandIcon
                  slug={entry.slug}
                  provider={entry.provider}
                  name={entry.name}
                  className="size-6 shrink-0 bg-transparent! p-0!"
                />
              </span>
              <span className="flex min-w-0 flex-col items-start">
                <span className="text-[12px] leading-5 font-semibold text-white">
                  {entry.name}
                </span>
                <span className="text-[12px] leading-4 text-[#696e77]">
                  {entry.tagline}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
