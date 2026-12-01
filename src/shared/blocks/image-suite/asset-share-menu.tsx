'use client';

/**
 * 当前档带勾;不是一个「复制链接」按钮)。
 *
 * 三档语义见 contracts/asset-actions.ts。选中即写(PUT 绝对目标态),不设
 * 「保存」按钮:一个只有三个单选项的菜单再加一次确认是纯粹的多余一步。
 *
 * 公开后菜单底部长出链接行(只读输入框 + Copy)。`off` 档不显示链接 ——
 * 关掉分享还把链接摆在那里,用户会以为它还能打开(库里那条 slug 确实留着,
 * 但那是为了「关掉再打开还是同一个链接」,不是为了现在给人看)。
 *
 * 那个底座走 `position: fixed`,它的前提是「祖先链上没有建立包含块的东西」。
 * 详情弹层这条链踩的是另一个坑:`DialogContent` 自身是 `position: fixed` +
 * 菜单右缘 1724 越过弹层右缘 1580,**Copy 按钮整个落在可视区外,用户复制不到
 * 链接**(不是难看,是功能没了)。底座那句「已 grep 过资产库这条祖先链」当时
 * 是真的,但详情弹层是第一个在 Radix Dialog 内部开浮层的调用点。
 *
 * 这里的位置本来就是确定的(工具条正下方、右对齐),不需要动态测量:改成
 * 相对 `DialogContent` 的 `absolute`,它就永远在弹层内,裁不到。
 */

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, EyeOff, Globe, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import {
  AssetShareState,
  type ShareVisibility,
} from '@/shared/contracts/asset-actions';
import { itemEnvelope } from '@/shared/contracts/http-envelope';

const ShareEnvelope = itemEnvelope(AssetShareState);

const OPTIONS: {
  value: ShareVisibility;
  label: string;
  hint: string;
  icon: typeof Globe;
}[] = [
  {
    value: 'details',
    label: 'With generation details',
    hint: 'Anyone with the link sees the image, prompt and settings',
    icon: Globe,
  },
  {
    value: 'generation',
    label: 'Share generation only',
    hint: 'Anyone with the link sees the image and prompt',
    icon: Globe,
  },
  {
    value: 'off',
    label: 'Off (keep it private)',
    hint: 'Only you can open it',
    icon: EyeOff,
  },
];

/** 相对路径 → 可发出去的绝对链接。SSR 期没有 window,回落原样。 */
function absoluteUrl(path: string): string {
  if (typeof window === 'undefined') return path;
  return new URL(path, window.location.origin).toString();
}

export function AssetShareMenu({
  assetId,
  onClose,
}: {
  assetId: string;
  onClose: () => void;
}) {
  const [state, setState] = useState<AssetShareState | null>(null);
  const [pending, setPending] = useState<ShareVisibility | null>(null);
  const [copied, setCopied] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  /*
   * 点外部关闭。用 pointerdown 而不是 click:click 要等抬起,期间用户已经
   * 看到菜单赖在那里。触发钮自己也要放行 —— 它的 onClick 是 toggle,不排除
   * 的话「关掉」会被这里先关一次、再被它开回来。
   */
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest('[data-testid="asset-detail-share"]')
      ) {
        return;
      }
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [onClose]);

  // 打开就读一次当前态:菜单要显示「现在是哪一档」,猜一个默认值会让用户
  // 以为自己已经关掉了(而其实还公开着)。
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(
          `/api/assets/${encodeURIComponent(assetId)}/share`
        );
        const parsed = ShareEnvelope.safeParse(await res.json());
        if (alive && parsed.success) setState(parsed.data.data);
      } catch {
        // 读不到就停在「未知」态:下面按 state===null 渲染骨架,不假装是 off。
      }
    })();
    return () => {
      alive = false;
    };
  }, [assetId]);

  const choose = async (visibility: ShareVisibility) => {
    if (pending) return;
    setPending(visibility);
    try {
      const res = await fetch(
        `/api/assets/${encodeURIComponent(assetId)}/share`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ visibility }),
        }
      );
      const parsed = ShareEnvelope.safeParse(await res.json());
      if (!parsed.success) {
        toast.error("Couldn't update sharing");
        return;
      }
      setState(parsed.data.data);
      toast.success(
        visibility === 'off' ? 'Sharing turned off' : 'Share link is live'
      );
    } catch {
      toast.error("Couldn't update sharing");
    } finally {
      setPending(null);
    }
  };

  const copyLink = async () => {
    if (!state?.url) return;
    try {
      await navigator.clipboard.writeText(absoluteUrl(state.url));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Couldn't copy the link");
    }
  };

  return (
    <div
      ref={panelRef}
      role="menu"
      aria-label="Share this asset"
      data-testid="asset-share-menu"
      /*
       * 相对 `DialogContent`(它是 fixed,天然是定位祖先)。`top` 是工具条
       * 的高度 —— 那一条是 `py-2` + 32px 的钮 + 1px 下边框。
       * Escape 在这里截住:不截的话 Radix 会把整个详情弹层一起关掉,而用户
       * 按 Esc 的意思只是「收起这个菜单」。
       */
      className="absolute top-[53px] right-3 z-[60] w-[280px] overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#17181a] p-1 shadow-[0_8px_28px_rgba(0,0,0,0.45)]"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
    >
      {OPTIONS.map((option) => {
        const active = state?.visibility === option.value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            role="menuitemradio"
            aria-checked={active}
            data-testid={`asset-share-${option.value}`}
            disabled={pending !== null}
            onClick={() => void choose(option.value)}
            className="flex w-full cursor-pointer items-start gap-2 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:opacity-60"
          >
            <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-[#9ba1a6]">
              {pending === option.value ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Icon size={13} />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] text-[#edeef0]">
                {option.label}
              </span>
              <span className="block text-[11px] text-[#5c6166]">
                {option.hint}
              </span>
            </span>
            {active && (
              <Check size={14} className="mt-0.5 shrink-0 text-[#fb23c2]" />
            )}
          </button>
        );
      })}

      {state?.url && (
        <div className="mt-1 border-t border-white/[0.06] p-2">
          <div className="flex items-center gap-1.5">
            <input
              readOnly
              value={absoluteUrl(state.url)}
              aria-label="Share link"
              data-testid="asset-share-link"
              onFocus={(event) => event.currentTarget.select()}
              className="min-w-0 flex-1 rounded-[6px] bg-black/30 px-2 py-1.5 font-mono text-[11px] text-[#b0b4ba] outline-none"
            />
            <button
              type="button"
              aria-label="Copy share link"
              data-testid="asset-share-copy"
              onClick={() => void copyLink()}
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-[#edeef0]"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
