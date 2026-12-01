'use client';

import { useRouter } from '@/core/i18n/navigation';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';

import {
  AssetAnchoredPopover,
  type AssetPopoverAnchor,
} from './asset-anchored-popover';
import {
  assetFlowsFor,
  assetFlowAvailable,
  runAssetFlow,
} from './asset-flows';

/**
 * 资产卡右下角 `Use ⌄` 的八项跨工具菜单(image-suite-spec §三.3.4)。
 *
 * 这是把九个工具面串成工作流的枢纽。每一项都**带着这张图/这套参数**跳过去
 * (asset-flows 的 handoff),目标工作台 mount 时回填 —— 不再是裸跳转。
 * `Image to video` 属视频域(本仓未落地),渲染成禁用项而不是拼一个会 404
 * 的链接;非图片资产整表禁用(给 mp3 摆 Upscale image 只会把用户扔进图片
 * 工具)。
 *
 * ## 必须走 fixed 底座,不能用 absolute(2026-08-15 生产 bug)
 *
 * 这里原先是 `absolute right-1.5 bottom-9`,而卡片根是 `overflow-hidden` ——
 * 八项菜单 262px 高、卡片只有 231px,顶上的 `Image to video` 与 `Edit Image`
 * **被卡片裁掉**,DOM 里在、屏幕上没有。故障形态特别隐蔽:菜单看着完好无损
 * (圆角、边框、阴影都在,只是短了一截),用户不会觉得「这里坏了」,只会以为
 * 我们没做这两个功能;卡片越矮裁得越狠,而卡片高度由 justified 装箱按图片
 * 长宽比算出来,同一张菜单在不同图上少几项完全随机。
 *
 * `AssetAnchoredPopover` 就是为这件事造的(它的头注写了 fixed 的完整理由),
 * 隔壁 `⋮` 菜单一直用它、一直没事。side/align 与旧值等价:`bottom-9` = 按钮
 * 上方 6px 缝 → `side="top"`(底座的 ANCHOR_GAP 正是 6),`right-1.5` 与 Use
 * 按钮同一条右边线 → `align="end"`。放不下时底座会翻转或内部滚动,总之不会
 * 再有「安静少两项」这种结果。
 */
export function AssetUseMenu({
  item,
  anchor,
  onClose,
  onGrabFrame,
}: {
  item: AssetLibraryItem;
  /** `Use ⌄` 按钮本身;fixed 浮层靠它的 rect 定位。 */
  anchor: AssetPopoverAnchor;
  onClose: () => void;
  /**
   * 开抽帧器。**由卡片那一层持有**,不是这里 —— 本组件的挂载受
   * `useMenuOpen` 控制,点完菜单项它自己就被卸载了,弹层挂在这里会跟着一起
   * 消失(2026-08-17 线上实测:菜单收起、弹层没出来)。
   */
  onGrabFrame?: () => void;
}) {
  const router = useRouter();

  return (
    <AssetAnchoredPopover
      anchor={anchor}
      onClose={onClose}
      testId="asset-use-menu"
      side="top"
      align="end"
      role="menu"
      ariaLabel="Use this asset"
      className="w-[196px] py-1"
    >
      {/*
        词表按资产类型取(2026-08-17 修):视频资产此前拿到的是图片域那八项
        且整表禁用 —— 一段视频的 Use 菜单写着 `Edit Image` / `Expand image`,
        Grab a frame / Upscale video 四项。
      */}
      {assetFlowsFor(item.kind).map((entry) => {
        const available = assetFlowAvailable(item, entry);

        if (!available) {
          return (
            <span
              key={entry.label}
              role="menuitem"
              aria-disabled="true"
              title={
                entry.kind === 'none' ? 'Not available yet' : undefined
              }
              className="block cursor-not-allowed px-3 py-1.5 text-[13px] text-[#5c6166]"
            >
              {entry.label}
            </span>
          );
        }

        return (
          <button
            key={entry.label}
            type="button"
            role="menuitem"
            onClick={() => {
              /*
               * 在浏览器里完成,见 grab-frame-dialog 的头注)。
               */
              if (entry.kind === 'grabFrame') {
                onClose();
                onGrabFrame?.();
                return;
              }
              onClose();
              void runAssetFlow(item, entry).then((href) => {
                if (href) router.push(href);
              });
            }}
            className="block w-full cursor-pointer px-3 py-1.5 text-left text-[13px] text-[#edeef0] transition-colors hover:bg-white/[0.06]"
          >
            {entry.label}
          </button>
        );
      })}
    </AssetAnchoredPopover>
  );
}
