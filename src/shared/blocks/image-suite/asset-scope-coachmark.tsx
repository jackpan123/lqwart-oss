'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import Image from 'next/image';
import { createPortal } from 'react-dom';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';

/**
 * 白卡,锚在范围胶囊正下方,side=bottom / align=center / sideOffset 8 /
 * collisionPadding 12,顶上一枚 12×6 的白箭头指向胶囊)。
 *
 * ## 只出一次,判据在 localStorage
 *
 * 账号「看过了」):
 *
 * - `lqwart:current-chat-discovery:{userId}:tooltip-shown` —— 气泡出过一次
 * - `lqwart:current-chat-discovery:{userId}:opened`        —— 用户点开过 Current chat
 *
 * 前者决定气泡还出不出;后者决定范围菜单里那枚 NEW 徽标还挂不挂。两把键分开
 * 是因为它们的触发点不同:点气泡外面只标 shown(徽标继续挂着,菜单里还能
 * 发现它),点气泡里的按钮 / 菜单里的 Current chat 才标 opened。
 * 读写都 try/catch:Safari 无痕直接抛,那时当成「没看过」出一次即可,不是错误。
 *
 * ## 走 Portal 到 body,fixed 定位
 *
 * 右栏祖先链上有 `overflow-clip`(资产库 page 变体的 pad)与 `overflow-y-auto`
 * (页面壳),本仓浮层被祖先裁掉已经栽过四次 —— 全部症状都是「安静少一块」而
 * 不是报错。资产库自己的 `AssetAnchoredPopover` 刻意不 portal(它要留在
 * `asset-library` 子树里给 e2e 定位),而这颗气泡没有那个约束,直接 portal。
 *
 * 位置是一次性量出来的视口坐标;祖先滚动 / 窗口缩放时**重定位**而不是关掉
 * (与 `AssetAnchoredPopover` 的「滚动即关」相反):它不是用户点开的菜单,
 * 而是我们主动打的一次招呼,页面一滚就消失等于没打。
 */

const COACHMARK_IMAGE =
  showcaseMediaUrl('suite/presets/ori/current-chat-coachmark.webp') ?? '';

const CARD_WIDTH = 240;
const SIDE_OFFSET = 8;
const COLLISION_PADDING = 12;
const ARROW_WIDTH = 12;
const ARROW_HEIGHT = 6;
const MIN_VIEWPORT_WIDTH = 768;

export type CurrentChatDiscoveryFlag = 'tooltip-shown' | 'opened';

function discoveryKey(userId: string, flag: CurrentChatDiscoveryFlag): string {
  return `lqwart:current-chat-discovery:${userId}:${flag}`;
}

/** 读标记。读不到(无痕 / 被禁)一律当「没有」。 */
export function readCurrentChatDiscovery(
  userId: string,
  flag: CurrentChatDiscoveryFlag
): boolean {
  try {
    return window.localStorage.getItem(discoveryKey(userId, flag)) === 'true';
  } catch {
    return false;
  }
}

/** 写标记。写不进去只是下次再出一次气泡 / 再挂一次徽标,不该打断当前操作。 */
export function markCurrentChatDiscovery(
  userId: string,
  flag: CurrentChatDiscoveryFlag
): void {
  try {
    window.localStorage.setItem(discoveryKey(userId, flag), 'true');
  } catch {
    // 见上。
  }
}

export function isCoachmarkViewport(): boolean {
  return window.innerWidth >= MIN_VIEWPORT_WIDTH;
}

interface Placement {
  left: number;
  top: number;
  /** 箭头相对卡片左沿的偏移 —— 卡片被视口边缘夹住后仍要指着胶囊中心。 */
  arrowLeft: number;
}

export function AssetScopeCoachmark({
  anchor,
  onSwitch,
  onDismiss,
}: {
  /** 范围胶囊本体(装配层从 DOM 里取);气泡的箭头指向它的水平中心。 */
  anchor: HTMLElement;
  /** 点了 `Switch to Current chat`。切范围 + 两把键都标由装配层做。 */
  onSwitch: () => void;
  /** 点了气泡外面 / Esc。装配层只标 tooltip-shown。 */
  onDismiss: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);

  const place = useCallback(() => {
    const rect = anchor.getBoundingClientRect();
    const anchorCenter = rect.left + rect.width / 2;
    const rawLeft = anchorCenter - CARD_WIDTH / 2;
    // 先夹右再夹左:窗口比卡还窄时左边界胜出(起始处不许跑到视口外)。
    const left = Math.max(
      COLLISION_PADDING,
      Math.min(rawLeft, window.innerWidth - CARD_WIDTH - COLLISION_PADDING)
    );
    // 箭头始终指胶囊中心,但不许滑出卡片圆角之外。
    const arrowLeft = Math.max(
      ARROW_WIDTH,
      Math.min(
        anchorCenter - left - ARROW_WIDTH / 2,
        CARD_WIDTH - ARROW_WIDTH * 2
      )
    );
    setPlacement({
      left,
      top: rect.bottom + SIDE_OFFSET + ARROW_HEIGHT,
      arrowLeft,
    });
  }, [anchor]);

  useLayoutEffect(() => {
    // 首帧以 visibility:hidden 渲染在 (0,0),量完再显 —— 用户看不到中间态。
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 定位就是「渲染 → 量 → 再渲染」,与 asset-anchored-popover 同一先例
    place();
    window.addEventListener('resize', place);
    // capture:滚动不冒泡,祖先滚动容器那一份只能在捕获阶段拿到。
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [place]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (cardRef.current?.contains(target)) return;
      // 点胶囊本身也算「外面」:用户去开菜单了,气泡的话已经说到,别挡着菜单。
      onDismiss();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onDismiss();
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onDismiss]);

  return createPortal(
    <div
      ref={cardRef}
      data-testid="asset-lib-scope-coachmark"
      role="dialog"
      aria-label="Current chat tip"
      style={{
        left: placement?.left ?? 0,
        top: placement?.top ?? 0,
        visibility: placement ? undefined : 'hidden',
      }}
      // z-[70]:要压过资产库自己的浮层(z-30)与 Radix Dialog(z-50)。
      className="fixed z-[70] flex w-[240px] flex-col items-end gap-1 rounded-[12px] bg-white p-1.5"
    >
      {/* 朝上的箭头:12×6 白三角,贴在卡片顶沿之外。 */}
      <svg
        aria-hidden="true"
        width={ARROW_WIDTH}
        height={ARROW_HEIGHT}
        viewBox="0 0 12 6"
        className="absolute -top-1.5 fill-white"
        style={{ left: placement?.arrowLeft ?? 0 }}
      >
        <path d="M0 6L6 0L12 6Z" />
      </svg>
      {/* unoptimized 理由与空态贴图同:R2 公开域、尺寸已是成品。 */}
      <Image
        src={COACHMARK_IMAGE}
        alt=""
        width={228}
        height={120}
        unoptimized
        className="h-[120px] w-full shrink-0 rounded-[8px] object-cover"
      />
      <p className="w-full px-1 text-[13px] leading-5 font-medium text-[#111113]">
        Want to focus? Switch here to see just this chat&apos;s creations.
      </p>
      <button
        type="button"
        data-testid="asset-lib-scope-coachmark-switch"
        onClick={onSwitch}
        className="h-8 w-full cursor-pointer rounded-[8px] bg-[#fb23c2] text-[12px] leading-[18px] font-medium text-white transition-colors hover:bg-[#e01aad]"
      >
        Switch to Current chat
      </button>
    </div>,
    document.body
  );
}
