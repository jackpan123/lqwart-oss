'use client';

import { useRef, useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  ASSET_TAXON_MAX_PER_USER,
  ASSET_TAXON_NAME_MAX,
} from '@/shared/contracts/asset-mutations';
import type {
  AssetCollectionFailure,
  AssetCollectionKind,
  AssetCollectionWriteResult,
} from '@/shared/hooks/use-asset-collections';

/** 一个族的全部名词形态。文案里出现族名的地方一律从这里取,不散落字面量。 */
export const COLLECTION_NOUNS: Record<
  AssetCollectionKind,
  { singular: string; plural: string; lower: string }
> = {
  label: { singular: 'Label', plural: 'Labels', lower: 'label' },
  folder: { singular: 'Folder', plural: 'Folders', lower: 'folder' },
};

/**
 * 失败 → 英文文案。每条都带**下一步动作**(换个名字 / 先删几个 / 过一秒再试),
 * 这正是 hook 把八种失败分开的全部意义:一句 "Something went wrong" 不能让
 * 用户做任何事。`failed` 是唯一的兜底桶。
 */
export const COLLECTION_FAILURE_COPY: Record<
  AssetCollectionFailure,
  (kind: AssetCollectionKind) => string
> = {
  duplicate_name: (kind) =>
    `You already have a ${COLLECTION_NOUNS[kind].lower} with this name.`,
  limit_reached: (kind) =>
    `You can keep up to ${ASSET_TAXON_MAX_PER_USER} ${COLLECTION_NOUNS[kind].plural.toLowerCase()}. Delete a few first.`,
  name_too_long: (kind) =>
    `${COLLECTION_NOUNS[kind].singular} names are limited to ${ASSET_TAXON_NAME_MAX} characters.`,
  empty_name: () => 'Enter a name.',
  not_found: (kind) => `This ${COLLECTION_NOUNS[kind].lower} is already gone.`,
  rate_limited: () => 'That was quick — try again in a second.',
  unauthenticated: () => 'Sign in to continue.',
  failed: (kind) =>
    `Could not save the ${COLLECTION_NOUNS[kind].lower}. Try again.`,
};

export function AssetCollectionDialog({
  kind,
  mode,
  open,
  initialName = '',
  onOpenChange,
  onSubmit,
}: {
  kind: AssetCollectionKind;
  mode: 'create' | 'rename';
  open: boolean;
  /** `rename` 的初值;`create` 时留空。 */
  initialName?: string;
  onOpenChange: (open: boolean) => void;
  /** 直接接 `useAssetCollections().labels.create` / `.rename` 的柯里化形态。 */
  onSubmit: (name: string) => Promise<AssetCollectionWriteResult>;
}) {
  const nouns = COLLECTION_NOUNS[kind];
  const inputRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(initialName);
  const [failure, setFailure] = useState<AssetCollectionFailure | null>(null);
  const [submitting, setSubmitting] = useState(false);

  /*
   * 「关 → 开」的那一帧把输入重置回初值。
   *
   * 在渲染期比对上一帧的 open,而不是写 useEffect:effect 里 setState 会先渲染
   * 一帧旧值(用户会看到上次输入的名字闪一下)再重渲染,而且会撞
   * `react-hooks/set-state-in-effect`。这是 React 官方的「随 prop 变化调整
   * state」写法,同帧内重跑渲染,不产生可见的中间态。
   */
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(initialName);
      setFailure(null);
      setSubmitting(false);
    }
  }

  const trimmed = name.trim();
  const overLimit = trimmed.length > ASSET_TAXON_NAME_MAX;
  const canSubmit = trimmed.length > 0 && !overLimit && !submitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setFailure(null);
    const result = await onSubmit(trimmed);
    if (result.ok) {
      onOpenChange(false);
      return;
    }
    /*
     * 失败**不关弹窗**:用户刚打的名字还在框里,重名时只要改一个字就能过去。
     * 关掉再让他从头打一遍,才是真正让人放弃这个功能的做法。
     */
    setSubmitting(false);
    setFailure(result.reason);
    inputRef.current?.select();
  };

  const title =
    mode === 'create'
      ? `Create New ${nouns.singular}`
      : `Rename ${nouns.singular}`;
  const submitLabel = mode === 'create' ? 'Create' : 'Save';
  // 超长由计数条自己红着说,不必再出一行重复的错误;两者同时出现会像两个问题。
  const message = failure ? COLLECTION_FAILURE_COPY[failure](kind) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="asset-collection-dialog"
        showCloseButton={false}
        // 实测这张弹窗的背景是高斯模糊而不是纯黑遮罩。
        overlayClassName="bg-[rgba(9,9,10,0.7)] backdrop-blur-[30px]"
        className="flex w-[420px] max-w-[calc(100%-2rem)] flex-col gap-0 rounded-[20px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-5 text-[#edeef0] sm:max-w-[420px]"
        // 默认焦点给输入框并全选:改名时用户十有八九要整个换掉,直接能打字。
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
          inputRef.current?.select();
        }}
      >
        <DialogTitle className="text-[16px] leading-6 font-semibold text-[#edeef0]">
          {title}
        </DialogTitle>
        {/* Radix 缺 Description 会在控制台告警;这句同时是给读屏的上限说明。 */}
        <DialogDescription className="sr-only">
          {`Up to ${ASSET_TAXON_NAME_MAX} characters.`}
        </DialogDescription>

        <form
          className="mt-4 flex flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <input
            ref={inputRef}
            data-testid="asset-collection-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              // 用户一动手就把上一次的错误撤掉:留着它会让「改完了没有?」变成
              // 一个要靠再点一次 Create 才能回答的问题。
              if (failure) setFailure(null);
            }}
            placeholder={`${nouns.singular} name`}
            aria-label={`${nouns.singular} name`}
            aria-invalid={overLimit || failure !== null}
            aria-describedby="asset-collection-dialog-status"
            className="h-10 w-full rounded-[12px] border border-[rgba(214,225,255,0.08)] bg-[#101112] px-3 text-[14px] text-[#edeef0] placeholder:text-[#696e77] focus:border-[rgba(214,225,255,0.24)] focus:outline-none"
          />

          {/*
            两条状态共用一个 aria-live 容器,且**不是** role="alert" ——
            `asset-library.tsx` 与 `edit-image-workbench.tsx` 已经有三处 alert,
            e2e 里那些没 scope 的 getByRole('alert') 会互撞(方案 §3.7)。
          */}
          <div
            id="asset-collection-dialog-status"
            aria-live="polite"
            className="mt-1.5 flex min-h-4 items-start justify-between gap-3"
          >
            <span
              data-testid="asset-collection-error"
              className="text-[12px] leading-4 text-[#ff6b81]"
            >
              {message}
            </span>
            {/* 实测就在右下角,形如 `0/100`。 */}
            <span
              data-testid="asset-collection-count"
              className={`shrink-0 text-[12px] leading-4 tabular-nums ${
                overLimit ? 'text-[#ff6b81]' : 'text-[#696e77]'
              }`}
            >
              {`${trimmed.length}/${ASSET_TAXON_NAME_MAX}`}
            </span>
          </div>

          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              data-testid="asset-collection-cancel"
              onClick={() => onOpenChange(false)}
              className="h-8 cursor-pointer rounded-[10px] px-3.5 text-[13px] font-medium text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-[#edeef0]"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="asset-collection-submit"
              disabled={!canSubmit}
              className={
                canSubmit
                  ? 'h-8 cursor-pointer rounded-[10px] bg-[#edeef0] px-3.5 text-[13px] font-medium text-[#111113] transition-opacity hover:opacity-90'
                  : 'h-8 cursor-not-allowed rounded-[10px] bg-[rgba(221,234,248,0.08)] px-3.5 text-[13px] font-medium text-[rgba(217,237,255,0.36)]'
              }
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
