'use client';

/**
 * - 外壳 `p-2 gap-2` 两块圆角面板;左 248 定宽,右吃剩余。
 * - 左面板 `rounded-[20px] p-1 gap-1`,底 #121314,描边 rgba(214,225,255,0.02)。
 *   标题行 40 高;Add New 与 kit 卡都是 **72 高 / rounded-2xl / 1.5px 边**,
 *   前者虚线后者实线;kit 卡缩略 57 见方 rounded-[11px]。
 * - 右面板同底同描边,`pt-[60px] px-5 pb-10 gap-5`,内容整列居中。
 * - 标题 36/600 Bricolage + `capitalize`,白 85%→45% 渐变裁字。
 * - Banner 707×141,底 #1b1d1f;插画 242 见方、`top-[-54px] right-[-9px]`
 *   (**溢出到卡外再被 overflow-clip 切掉**,所以上沿是平的)。
 * - 六个槽位卡 230×160(3 列 gap-8),1.5px 渐变描边由三层背景叠出:
 *   外层放渐变、内层 `inset-[1.5px]` 用面板底色盖住中心,只露出边。
 *
 * 数据面照旧:左栏 kit 列表与已存素材来自 `/api/brand-kit`(详情弹层的
 * `Save to Brand Kit` 存进来的图在这里看得到);六个 `Add …` 槽位仍是壳
 * (logo / 配色 / 字体各自的录入流程尚未接上,点击是登录闸)。
 */

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { Loader2, Pencil, Trash2, X } from 'lucide-react';

import {
  OaBrandKitFill,
  OaKitInfo,
  OaKitMore,
  OaKitPlus,
  OaKitPlusBold,
  OaKitSlotBackplate,
} from '@/shared/blocks/icons/oa';
import { useAppContext } from '@/shared/contexts/app';
import { BrandKitView } from '@/shared/contracts/asset-actions';
import { itemEnvelope } from '@/shared/contracts/http-envelope';
import { z } from 'zod';

import { BRAND_KIT_SLOTS } from './data';
import { DeleteKitDialog, KitFormDialog, SlotDialog } from './kit-dialogs';
import type { BrandKitSlot as SlotConfig } from './types';

const KitsEnvelope = itemEnvelope(z.object({ kits: z.array(BrandKitView) }));

/**
 * 槽位卡那 1.5px 描边的**外层**:两条对角高光(左上 135°、右下 315°),
 * 各自 6% 处最亮、20% 处淡尽 —— 所以亮的只有两个对角,不是整圈匀边。
 */
const CARD_EDGE_IDLE = [
  'linear-gradient(0deg, rgba(214,225,255,0.02), rgba(214,225,255,0.02))',
  'linear-gradient(135deg, rgba(211,237,248,0.11) 0%, rgba(255,255,255,0.1) 6.15%, rgba(255,255,255,0) 20.09%)',
  'linear-gradient(315deg, rgba(211,237,248,0.11) 0%, rgba(255,255,255,0.1) 6.82%, rgba(255,255,255,0) 18.46%)',
].join(',');

/** hover 时同一副描边换成品牌粉(同角度同断点,只换颜色)。 */
const CARD_EDGE_HOVER = [
  'linear-gradient(0deg, rgba(214,225,255,0.02), rgba(214,225,255,0.02))',
  'linear-gradient(135deg, rgb(251,35,194) 0%, rgba(251,35,194,0.3) 6.15%, rgba(251,35,194,0) 20.09%)',
  'linear-gradient(315deg, rgb(251,35,194) 0%, rgba(251,35,194,0.3) 6.82%, rgba(251,35,194,0) 18.46%)',
].join(',');

/** 内层遮罩叠在面板色之上的那道 0.04 —— 与 button 自身底色同值,合起来两层。 */
const CARD_INNER_FILL =
  'linear-gradient(rgba(216,244,246,0.04), rgba(216,244,246,0.04))';

const BANNER_GLOW =
  'radial-gradient(ellipse at 54% 50%, rgba(146,44,104,0.85) 0%, rgba(96,32,88,0.42) 44%, rgba(40,20,48,0) 72%)';

/**
 * 玻璃牌的正面:上缘近白、中段亮粉、底部压深 —— 立体感全靠这四段。
 *
 * 2026-08-16 第二轮线上复量:上一版起点只有 0.42 白、中段 0.62,叠在暗紫
 */
const GLASS_FACE =
  'linear-gradient(152deg, rgba(255,238,250,0.9) 0%, rgba(248,158,216,0.88) 30%, rgba(228,92,184,0.9) 62%, rgba(174,58,134,0.92) 100%)';
/** 牌面内的两道高光:顶边一条白线 + 外投影,合起来像有厚度。 */
const GLASS_SHADOW =
  'inset 0 1px 1px rgba(255,255,255,0.65), inset 0 -1px 2px rgba(120,10,86,0.45), 0 12px 22px -10px rgba(0,0,0,0.6)';

export function BrandKit() {
  const { user, setIsShowSignModal } = useAppContext();
  const [kits, setKits] = useState<BrandKitView[] | null>(null);
  const [activeKit, setActiveKit] = useState<string | null>(null);
  /** 打开中的槽位弹层(null = 没开)。 */
  const [slotOpen, setSlotOpen] = useState<SlotConfig | null>(null);
  const [kitForm, setKitForm] = useState<'create' | 'edit' | null>(null);
  const [deleting, setDeleting] = useState<BrandKitView | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) {
      setKits([]);
      return;
    }
    try {
      const res = await fetch('/api/brand-kit');
      const parsed = KitsEnvelope.safeParse(await res.json());
      setKits(parsed.success ? parsed.data.data.kits : []);
    } catch {
      setKits([]);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 没显式选过就落第一个 kit —— 用户只有一个 kit 时不该还要先点一下。 */
  const current =
    kits?.find((kit) => kit.id === activeKit) ?? kits?.[0] ?? null;

  /**
   * 未登录先过登录闸,登录了就执行。
   *
   * 2026-08-17 之前这里只有闸没有门:登录状态下点任何一个钮都**什么都不
   * 发生**(线上被用户逮到)。闸与动作必须成对,只写闸的那版等于按钮全是死的。
   */
  const gated = (run: () => void) => () => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    run();
  };

  /** 写操作回来的全量列表直接换 state —— 不再多发一次 GET。 */
  const applyKits = (next: BrandKitView[], focus?: string) => {
    setKits(next);
    if (focus) setActiveKit(focus);
    else if (next.length > 0 && !next.some((kit) => kit.id === activeKit)) {
      setActiveKit(next[0].id);
    }
  };

  /**
   * 主区那排格子只放**看得见的素材**(logo / 图片 / 风格参考 / 颜色 / 字体)。
   *
   * 品牌规则是几句话,不是一张图 —— 塞进方格里既排不好版,也没有入口改它;
   * 它归 `Add brand rules` 那个弹层管(在那里能读能删)。
   */
  const visualItems = (current?.items ?? []).filter(
    (item) => item.slot !== 'rule'
  );

  /** 从当前 kit 里拿掉一个条目(格子 hover 出来的那个叉)。 */
  const dropItem = async (itemId: string) => {
    const parsed = KitsEnvelope.safeParse(
      await fetch(`/api/brand-kit/items/${itemId}`, { method: 'DELETE' }).then(
        (res) => res.json()
      )
    );
    if (parsed.success) setKits(parsed.data.data.kits);
  };

  /*
    一个 kit 都没有时仍摆一格 `Brand kit 1` —— 那是**存第一张图时会被懒建
    出来**的那个 kit 的名字(models/brand-kit.ts 的 DEFAULT_KIT_NAME),
    不是编造的占位。
  */
  const rows =
    kits === null || kits.length === 0
      ? [{ id: '', name: 'Brand kit 1', items: [] }]
      : kits;

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-2 overflow-hidden p-0 md:flex-row md:p-2">
      {/* 左面板:kit 列表 */}
      <aside className="flex max-h-[40vh] w-full shrink-0 flex-col gap-1 overflow-y-auto rounded-[20px] border border-[rgba(214,225,255,0.02)] bg-[#121314] p-1 md:max-h-none md:min-h-0 md:w-[248px]">
        <div className="flex items-center justify-between px-3 py-2">
          <h2 className="text-[16px] leading-6 font-semibold tracking-[-0.1px] text-white">
            Brand kits
          </h2>
          {/*
            —— 它写的是自家模型名(Seedance / Image 2),在 lqwart 不成立,
            一句不成立的提示比没有提示更坏(同 brand-kit-panel 的取舍)。
          */}
          <span className="group/info relative flex shrink-0">
            <button
              type="button"
              aria-label="About brand kits"
              className="flex size-6 items-center justify-center rounded-[6px] bg-transparent! text-[#b0b4ba] transition-colors hover:text-white"
            >
              <OaKitInfo size={14} />
            </button>
            <span
              role="tooltip"
              className="pointer-events-none absolute top-full right-0 z-20 mt-2 w-[228px] rounded-[10px] bg-white px-3 py-2 text-[12px] leading-[18px] font-medium text-[#111113] opacity-0 shadow-[0_8px_24px_rgba(0,0,0,0.35)] transition-opacity group-hover/info:opacity-100"
            >
              Save your logos, colors, fonts and rules here — every tool in the
              suite can pull them in as references.
            </span>
          </span>
        </div>

        <button
          type="button"
          onClick={gated(() => setKitForm('create'))}
          className="flex h-[72px] shrink-0 items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-[rgba(214,225,255,0.02)]! bg-[rgba(216,244,246,0.04)]! transition-colors hover:border-[rgba(214,225,255,0.09)]! hover:bg-[rgba(216,244,246,0.06)]!"
        >
          <span className="flex size-6 items-center justify-center rounded-full border-[0.667px] border-[rgba(214,225,255,0.12)] bg-[rgba(216,244,246,0.04)]">
            <OaKitPlusBold size={14} className="text-[#b0b4ba]" />
          </span>
          <span className="text-[12px] leading-4 font-medium tracking-[0.05px] text-[#b0b4ba]">
            Add New
          </span>
        </button>

        <div className="flex flex-col gap-1">
          {rows.map((kit) => {
            const active = current?.id === kit.id || !kit.id;
            return (
              <div key={kit.id || 'default'} className="group/kit relative">
                <button
                  type="button"
                  onClick={
                    kit.id
                      ? () => setActiveKit(kit.id)
                      : gated(() => setKitForm('create'))
                  }
                  className={`flex h-[72px] w-full shrink-0 items-center gap-2 rounded-2xl border-[1.5px] p-1.5 text-left transition-colors ${
                    active
                      ? 'border-[#ff24c5]/[0.98]! bg-[rgba(221,234,248,0.08)]!'
                      : 'border-transparent! bg-[rgba(216,244,246,0.04)]! hover:bg-[rgba(216,244,246,0.06)]!'
                  }`}
                >
                  <span className="flex size-[57px] shrink-0 items-center justify-center overflow-hidden rounded-[11px] bg-[rgba(216,244,246,0.04)]">
                    <OaBrandKitFill size={16} className="text-[#b0b4ba]" />
                  </span>
                  <span className="line-clamp-2 min-w-0 flex-1 pr-10 text-[14px] leading-5 font-medium break-words text-white">
                    {kit.name}
                  </span>
                </button>

                <button
                  type="button"
                  aria-label={`More options for ${kit.name}`}
                  aria-expanded={menuFor === kit.id}
                  onClick={gated(() =>
                    setMenuFor((prev) => (prev === kit.id ? null : kit.id))
                  )}
                  className={`absolute top-1/2 right-1.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-[10px] bg-transparent! text-[#edeef0] transition-opacity hover:bg-[rgba(216,244,246,0.06)]! ${
                    menuFor === kit.id
                      ? 'opacity-100'
                      : 'opacity-0 group-hover/kit:opacity-100'
                  }`}
                >
                  <OaKitMore size={20} />
                </button>

                {/*
                  的那一格是「还没建出来的默认 kit」,它没有可编辑的实体 ——
                  点三点只把新建表单叫出来。
                */}
                {menuFor === kit.id && kit.id && (
                  <>
                    <button
                      type="button"
                      aria-label="Close menu"
                      onClick={() => setMenuFor(null)}
                      className="fixed inset-0 z-20 cursor-default bg-transparent!"
                    />
                    <div className="absolute top-[62px] right-1.5 z-30 w-[172px] overflow-hidden rounded-[12px] border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] py-1 shadow-[0_9px_40px_rgba(0,0,0,0.6)]">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuFor(null);
                          setActiveKit(kit.id);
                          setKitForm('edit');
                        }}
                        className="flex h-9 w-full items-center gap-2.5 bg-transparent! px-3 text-left text-[13px] text-[#edeef0] transition-colors hover:bg-[rgba(216,244,246,0.06)]!"
                      >
                        <Pencil size={14} className="shrink-0 text-[#b0b4ba]" />
                        Edit information
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuFor(null);
                          const target = kits?.find((k) => k.id === kit.id);
                          if (target) setDeleting(target);
                        }}
                        className="flex h-9 w-full items-center gap-2.5 bg-transparent! px-3 text-left text-[13px] text-[#ff6369] transition-colors hover:bg-[rgba(229,72,77,0.12)]!"
                      >
                        <Trash2 size={14} className="shrink-0" />
                        Delete
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {/* 右面板:空 kit 的搭建入口 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-full min-h-0 w-full flex-1 flex-col items-center gap-3 overflow-y-auto px-3 pt-2 pb-6 md:gap-5 md:rounded-[20px] md:border md:border-[rgba(214,225,255,0.02)] md:bg-[#121314] md:px-5 md:pt-[60px] md:pb-10">
          <h1 className="font-display bg-gradient-to-r from-white/85 to-white/45 bg-clip-text text-center text-[20px] leading-[1.5] font-semibold text-transparent capitalize drop-shadow-[0px_1px_1px_rgba(0,0,0,0.25)] md:text-[36px]">
            Create your Brand Kit
          </h1>

          <div className="relative hidden h-[141px] w-full max-w-[707px] shrink-0 overflow-clip rounded-[20px] bg-[#1b1d1f] md:block">
            <div
              aria-hidden
              className="absolute top-1/2 right-0 h-[280px] w-[360px] -translate-y-1/2 opacity-80 blur-[55px]"
              style={{ backgroundImage: BANNER_GLOW }}
            />

            <div className="relative flex flex-col items-start pt-[29px] pr-[250px] pb-4 pl-5">
              <p className="text-[15px] leading-6 font-bold tracking-[-0.08px] text-white">
                Bring your brand to life, across every creation
              </p>
              <p className="mt-0.5 max-w-[409px] text-[12px] leading-4 text-[#b0b4ba]">
                Add logos, color palette, brand rules and more to create in
                consistency.
              </p>
            </div>

            <BannerArt />
          </div>

          {/*
            已存进来的素材。放在六个 `Add …` 入口**之前**:用户点 Save to Brand
            Kit 之后来这一页,第一眼要看到的是自己刚存的那张图。
          */}
          {kits === null ? (
            <div className="flex w-full max-w-[706px] justify-center">
              <Loader2 size={18} className="animate-spin text-[#5c6166]" />
            </div>
          ) : (
            current &&
            visualItems.length > 0 && (
              <div
                data-testid="brand-kit-items"
                className="grid w-full max-w-[706px] shrink-0 grid-cols-4 gap-2 md:grid-cols-6"
              >
  {visualItems.map((item) => (
                  <span
                    key={item.id}
                    className="group/item relative block aspect-square overflow-hidden rounded-[12px] bg-[rgba(216,244,246,0.04)]"
                    title={item.value ?? item.label ?? undefined}
                  >
                    {item.url ? (
                      <Image
                        src={item.url}
                        alt=""
                        fill
                        unoptimized
                        sizes="120px"
                        className="object-cover"
                      />
                    ) : item.slot === 'color' ? (
                      // 颜色条目没有图,拿它的值直接铺成色块 —— 那就是它本身。
                      <span
                        className="block size-full"
                        style={{ background: item.value ?? '#2a2b2d' }}
                      />
                    ) : (
                      // 字体 / 规则:把值本身写出来。字体用它自己的 family 排,
                      // 一眼能认出选的是哪款。
                      <span
                        className="flex size-full items-center justify-center px-1.5 text-center text-[12px] leading-4 break-words text-[#d3d6d9]"
                        style={
                          item.slot === 'font' && item.value
                            ? { fontFamily: `'${item.value}', sans-serif` }
                            : undefined
                        }
                      >
                        {item.value}
                      </span>
                    )}

                    <button
                      type="button"
                      aria-label="Remove from brand kit"
                      onClick={() => void dropItem(item.id)}
                      className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-black/60! text-white opacity-0 transition-opacity group-hover/item:opacity-100 hover:bg-black/80!"
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )
          )}

          <div className="grid w-full shrink-0 grid-cols-2 gap-2 md:max-w-[706px] md:grid-cols-3">
            {BRAND_KIT_SLOTS.map((slot) => {
              const Icon = slot.icon;
              return (
                <button
                  key={slot.key}
                  type="button"
                  onClick={gated(() => setSlotOpen(slot))}
                  className="group relative flex h-40 w-full flex-col items-center justify-center gap-3 overflow-clip rounded-2xl bg-[rgba(216,244,246,0.04)]! transition-colors hover:bg-[rgba(221,234,248,0.08)]!"
                >
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 rounded-2xl group-hover:opacity-0"
                    style={{ backgroundImage: CARD_EDGE_IDLE }}
                  />
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 transition-opacity duration-200 group-hover:opacity-100"
                    style={{ backgroundImage: CARD_EDGE_HOVER }}
                  />
                  {/*
                    盖住渐变中心、只留 1.5px 边的那一层。底色必须是**不透明的
                    `[background-image:linear-gradient(surface,surface)]`)——
                    只铺 0.04 半透明的话渐变会整片透上来,对角高光从 1.5px 的
                  */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-[1.5px] rounded-[14.5px] bg-[#121314]"
                    style={{ backgroundImage: CARD_INNER_FILL }}
                  />

                  <span className="relative size-11">
                    <OaKitSlotBackplate className="absolute inset-0 size-11" />
                    <Icon
                      size={20}
                      className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[#edeef0]"
                    />
                    <OaKitPlus
                      size={16}
                      className="absolute top-[29px] left-9 text-[#edeef0]"
                    />
                  </span>
                  <span className="relative text-[13px] leading-5 font-medium text-[#edeef0]">
                    {slot.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <SlotDialog
        config={slotOpen}
        /* 没有 kit 时传 null,让服务端自己懒建默认 kit(空串会先撞一次归属校验)。 */
        kitId={current?.id || null}
        items={current?.items ?? []}
        onOpenChange={(next) => !next && setSlotOpen(null)}
        onDone={(next) => applyKits(next)}
      />

      <KitFormDialog
        mode={kitForm}
        kit={kitForm === 'edit' ? current : null}
        onOpenChange={(next) => !next && setKitForm(null)}
        onDone={(next, focus) => applyKits(next, focus)}
      />

      <DeleteKitDialog
        kit={deleting}
        onOpenChange={(next) => !next && setDeleting(null)}
        onDone={(next) => applyKits(next)}
      />
    </div>
  );
}

/**
 * CSS 摆件:一组半透明玻璃牌(规则条 / Aa / 图像)+ 一枚立在圆座上的调色板
 * + 两点星芒。
 *
 * (气泡牌 53,78 / Aa 牌 130,84 / 圆座 88,131 / 调色板 40,151 /
 * 图像牌 145,171 / 星芒 44,130 与 207,133)。
 */
function BannerArt() {
  return (
    <div aria-hidden className="absolute top-[-54px] right-[-9px] size-[242px]">
      {/* 规则条牌(左上,微微左倾) */}
      <span
        className="absolute top-[78px] left-[53px] flex h-[53px] w-[75px] -rotate-[7deg] flex-col justify-center gap-[6px] rounded-[13px] border border-white/50 px-[11px]"
        style={{ backgroundImage: GLASS_FACE, boxShadow: GLASS_SHADOW }}
      >
        <span className="block h-[4px] w-full rounded-full bg-white/85" />
        <span className="block h-[4px] w-[78%] rounded-full bg-white/75" />
        <span className="block h-[4px] w-[90%] rounded-full bg-white/65" />
      </span>

      {/*
        一圈椭圆顶面 + 一段带侧高光的柱身,不是圆角方块 —— 少了顶面那圈,
        它就只是一块粉色糖片。
      */}
      <span className="absolute top-[131px] left-[88px] block h-[58px] w-[45px] rotate-[8deg]">
        <span
          className="absolute inset-x-0 top-[9px] bottom-0 block rounded-t-[50%_18%] rounded-b-[22px] border border-white/30"
          style={{
            backgroundImage:
              'linear-gradient(96deg, rgba(246,214,236,0.6) 0%, rgba(214,116,180,0.68) 26%, rgba(138,44,106,0.76) 62%, rgba(198,110,168,0.62) 100%)',
            boxShadow: GLASS_SHADOW,
          }}
        />
        <span
          className="absolute inset-x-0 top-0 block h-[19px] rounded-[50%] border border-white/30"
          style={{
            backgroundImage:
              'linear-gradient(180deg, rgba(238,190,224,0.82) 0%, rgba(198,104,166,0.8) 100%)',
          }}
        />
      </span>

      {/* Aa 牌(右,右倾;整组里最亮最靠前的一件) */}
      <span
        className="absolute top-[84px] left-[130px] flex h-[80px] w-[70px] rotate-[11deg] items-center justify-center rounded-[17px] border border-white/55 text-[26px] leading-none font-bold text-white/95"
        style={{ backgroundImage: GLASS_FACE, boxShadow: GLASS_SHADOW }}
      >
        Aa
      </span>

      {/* 调色板(左下,四个色点) */}
      <span
        className="absolute top-[151px] left-[40px] block h-[49px] w-[65px] -rotate-[6deg] rounded-[24px] border border-white/45"
        style={{ backgroundImage: GLASS_FACE, boxShadow: GLASS_SHADOW }}
      >
        <span className="absolute top-[9px] left-[11px] block size-[11px] rounded-full bg-[#ff8ad4]" />
        <span className="absolute top-[7px] left-[27px] block size-[10px] rounded-full bg-[#b98cf0]" />
        <span className="absolute top-[24px] left-[15px] block size-[10px] rounded-full bg-[#7fe3d8]" />
        <span className="absolute top-[26px] left-[33px] block size-[9px] rounded-full bg-[#ff6fb2]" />
      </span>

      {/* 图像牌(右下角,大半被切在卡外) */}
      <span
        className="absolute top-[171px] left-[145px] block h-[62px] w-[58px] rotate-[9deg] rounded-[15px] border border-white/50"
        style={{ backgroundImage: GLASS_FACE, boxShadow: GLASS_SHADOW }}
      >
        <span className="absolute top-[10px] left-[11px] block size-[9px] rounded-full bg-white/85" />
        <span className="absolute right-[9px] bottom-[10px] left-[9px] block h-[16px] rounded-[4px] bg-white/70" />
      </span>

      <Sparkle className="absolute top-[130px] left-[44px] size-[11px] text-[#ff7ad0]" />
      <Sparkle className="absolute top-[133px] left-[207px] size-[10px] text-[#6ee7a8]" />
      <span className="absolute top-[160px] left-[24px] block size-[4px] rounded-full bg-[#c9a7f5]" />
    </div>
  );
}

function Sparkle({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 1 14.2 9.8 23 12 14.2 14.2 12 23 9.8 14.2 1 12 9.8 9.8Z" />
    </svg>
  );
}
