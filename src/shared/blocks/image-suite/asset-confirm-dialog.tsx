'use client';

import { useRef, useState } from 'react';

import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';

/**
 * 二次确认弹窗(testid: `asset-confirm` / `asset-confirm-accept` /
 * `asset-confirm-cancel`)。目前的两个调用方是批量删除(`asset-bulk-bar`)与
 * 删标签·文件夹(`asset-collection-view`)。
 *
 * ## 为什么只有一部分删除配这道确认(方案 §3.9)
 *
 * 单卡 Delete 是软隐藏 + 带 `Undo` 的 toast,**可撤销**,再加一道确认只会训练
 * 用户闭着眼点「确定」——那样真正危险的那次也会被闭眼点掉。这里挡的是另外两
 * 类:批量删除的代价按选中数放大,删标签/文件夹则根本不可撤销(资产还在,但那
 * 批归属关系没了)。**不可撤销、或代价按批量放大**,是本仓库出确认框的唯一判据。
 *
 * ## 为什么走 Radix Dialog 而不是本目录那种内联面板
 *
 * suite 目录今天那些「弹层」其实是非模态内联面板、`role="dialog"` 是错标的,
 * 全目录零 Escape、零焦点陷阱。确认框必须真的挡住背后的网格:Tab 不能跑到背后
 * 那张正要被删的卡片上,Esc 必须等价于 Cancel。这三件事(焦点陷阱 / Esc /
 * `aria-modal`)都由 `components/ui/dialog.tsx` 给,它已随 `sign-modal` 进了每个
 * (app) 路由的 bundle,零新增体积。
 *
 * ## 三条不显眼但必要的决定
 *
 * 1. **默认焦点在 Cancel**:破坏性动作的默认回车不该是「执行」。Radix 默认聚焦
 *    内容里第一个可聚焦元素,DOM 顺序恰好也是 Cancel 在前;这里仍显式聚焦,免得
 *    将来有人调了按钮顺序就把默认回车悄悄变成删除。
 * 2. **本组件不自己关窗、也不做 in-flight 态**:两个调用方都在自己的 `onConfirm`
 *    里同步关窗并各自负责后续 toast(bulk-bar 关完弹 Undo、collection-view 关完
 *    等 `runDelete`)。组件再关一次就是第二处真相,两处早晚漂移。
 * 3. **`fired` 闸不是多余的**:Radix 关闭带退场动画,那 ~200ms 里内容仍然挂载且
 *    可点 —— 双击 Confirm 会把同一批删除发第二遍。闸门在 `open` 由关变开时复位。
 *
 * ## e2e 地雷(方案 §3.7)
 *
 * 零 `role="alert"`(`asset-library.tsx` 与 `edit-image-workbench.tsx` 已有三处,
 * 那些没 scope 的 `getByRole('alert')` 会互撞)、零 `<a>`。`DialogTitle` 渲染的是
 * `<h2>`,所以 `title` **绝不能恰好等于 `Image`**(会撞 `image-suite.spec.ts:31`)
 * —— 现有两处传的都是 `Delete …?`,自然满足。
 */

/**
 * 与 `asset-bulk-bar.tsx` 的 `AssetBulkConfirmProps`、`asset-collection-view.tsx`
 * 的同名本地类型**结构兼容**:那两个文件先落地,各自声明了最小形状,装配层把本
 * 组件直接塞进去即可(形状对不上会在装配点当场 tsc 红)。因此这里的必填项只能是
 * 两边的交集 `{open, onOpenChange, title, onConfirm}`,其余一律可选 —— 多要一个
 * 必填 prop 就等于逼装配层写适配器。
 *
 * 装配层同时 import 本类型与 `asset-collection-view` 的同名类型时要起别名。
 */
export interface AssetConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 一句问句,例如 `Delete 18 items?`。它是弹窗的可访问名。 */
  title: string;
  /** 后果说明。缺省时按下面的注释走 Radix 的「无描述」逃生口。 */
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** 危险动作:确认钮走红色。删除类一律传 true。 */
  destructive?: boolean;
  /** 关窗与后续提示都归调用方(见头注第 2 条)。 */
  onConfirm: () => void | Promise<void>;
}

export function AssetConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
}: AssetConfirmDialogProps) {
  const formCopy = useSharedFormCopy();
  const cancelRef = useRef<HTMLButtonElement>(null);

  /*
   * 「关 → 开」的那一帧复位闸门。在渲染期比对上一帧的 `open` 而不是写
   * useEffect:effect 里 setState 会多渲一帧旧值,而且会撞
   * `react-hooks/set-state-in-effect`。这是 React 官方的「随 prop 变化调整
   * state」写法,同帧内重跑渲染,不产生可见中间态(与 `asset-collection-dialog`
   * 同一手法)。
   */
  const [wasOpen, setWasOpen] = useState(open);
  const [fired, setFired] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setFired(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="asset-confirm"
        showCloseButton={false}
        /*
         * 没有描述时才把 `aria-describedby` 显式置空 —— 那是 Radix 给的逃生口
         * (它找不到 `DialogDescription` 就会刷控制台告警),不是掩盖问题。
         *
         * 必须写成条件展开而不是 `aria-describedby={description ? … : undefined}`:
         * 后者无论哪一支,这个 key 都实实在在存在于 props 上,而 Radix 是
         * `aria-describedby={descriptionId} {...props}` 的顺序 —— 一个值为
         * undefined 的 key 照样会把它自己接好的那根线覆盖掉,于是有描述时反而
         * 读屏读不到后果说明。
         */
        {...(description ? {} : { 'aria-describedby': undefined })}
        // 与建集合弹窗同一张脸:高斯模糊背景而不是纯黑遮罩。
        overlayClassName="bg-[rgba(9,9,10,0.7)] backdrop-blur-[30px]"
        className="flex w-[400px] max-w-[calc(100%-2rem)] flex-col gap-0 rounded-[20px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-5 text-[#edeef0] sm:max-w-[400px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <DialogTitle className="text-[16px] leading-6 font-semibold text-[#edeef0]">
          {formCopy(title)}
        </DialogTitle>
        {/*
          描述这句话是用户按下 Delete 之前唯一能读到的后果说明,所以它可见、
          不是 sr-only。没传描述时整段不渲染(上面已经关掉 Radix 的告警)。
        */}
        {description ? (
          <DialogDescription className="mt-2 text-[13px] leading-5 text-[#b0b4ba]">
            {description}
          </DialogDescription>
        ) : null}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            data-testid="asset-confirm-cancel"
            onClick={() => onOpenChange(false)}
            className="h-8 cursor-pointer rounded-[10px] px-3.5 text-[13px] font-medium text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-[#edeef0]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid="asset-confirm-accept"
            onClick={() => {
              if (fired) return;
              setFired(true);
              void onConfirm();
            }}
            /*
             * 危险态复用调色板里已有的那支红(`#ff6b81`,与集合弹窗的错误文案
             * 同色),不另开第二支 —— 一个界面里两种「红」会让用户去猜它们的
             * 区别。深字压在亮底上,与主按钮(白底 `#111113` 字)同构。
             */
            className={
              destructive
                ? 'h-8 cursor-pointer rounded-[10px] bg-[#ff6b81] px-3.5 text-[13px] font-medium text-[#1b1d1f] transition-opacity hover:opacity-90'
                : 'h-8 cursor-pointer rounded-[10px] bg-[#edeef0] px-3.5 text-[13px] font-medium text-[#111113] transition-opacity hover:opacity-90'
            }
          >
            {confirmLabel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
