'use client';

import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { ChevronRight } from 'lucide-react';

import { Link, usePathname, useRouter } from '@/core/i18n/navigation';
import { BrandMark } from '@/shared/blocks/common/brand-mark';
import {
  OaChevronDownBold,
  OaCreditsGem,
  OaCreditsInfo,
} from '@/shared/blocks/icons/oa';
import { suiteToolSegment } from '@/shared/blocks/image-suite/routes';
import { useAppContext } from '@/shared/contexts/app';
import { DEFAULT_AVATAR } from '@/shared/lib/avatar';
import { useIsMobile } from '@/shared/hooks/use-mobile';
import { usePinnedTools } from '@/shared/hooks/use-pinned-tools';

import { AccountMenu } from './account-menu';
import { CreditsHistoryModal } from './credits-history-modal';
import { TOOL_GROUPS } from './data';
import { FeedbackModal } from './feedback-modal';
import { HelpMenu } from './help-menu';
import { toolKeyFromHref } from './pinned-tools';
import { WorkspaceSwitcher } from './workspace-switcher';

/**
 * 一条面包屑。
 *
 * (`<nav aria-label="Breadcrumb">` 里就一个 span),没有 `组 · 名` 的前缀,
 * 而 `/suite/video` 那种仍是 `Create · Video`。空 group ⇒ 渲染层不画中点、
 *
 * 与 `label: ''` 不是一回事:后者是「只有组、没有当前页」(目录页的
 * 单级 `All Tools`),两种单段形态的取色与可点性都相反,别互相顶替。
 */
type Crumb = { group?: string; label: string };

/** pathname prefix → "{group} › {label}" breadcrumb */
const CRUMBS: Record<string, Crumb> = {
  '/world': { group: 'Create', label: 'World' },
  '/character': { group: 'Create', label: 'Character' },
};

/**
 * `/suite/*` 的面包屑。
 *
 * 就是 `Pinned · Edit Image`;没钉的工具走 `All Tools`。分组名不是按域(Create)
 *
 * 钉选状态现在是每用户数据(usePinnedTools),不再看 data.ts 的静态标记 ——
 *
 * 汇总页 `/suite/image` 没有对应工具项,仍归 `Create › Image`。
 */

/**
 * 域页与「域主路由」的面包屑是 `Create · <域>`,不走上面那套钉选判断。
 *
 * (Frame to Video / Text to Video —— 侧栏 Video 项指的就是后者)都显示
 * `Create · Video`,而同域的 Smart Shot / Motion Sync 显示 `All Tools ·` /
 * `Pinned ·`。判据是「这条路由是不是某个域的入口」,不是「它在不在工具目录
 * 里」—— 后者这三条也都在,按目录判会一律落到 `All Tools`。
 *
 * `/suite/image` 从前靠函数末尾那句兜底才拿到 `Create · Image`,现在一并
 * 收进这张表:兜底留给真正认不出的路径,不再兼职表达图像域。
 */
const SUITE_DOMAIN_CRUMBS: Record<string, Crumb> = {
  /*
   * Agent Ori(2026-08-31)。**必须登记**:`/suite/chat` 不在工具目录里,
   * 不登记就一路掉进函数末尾那句 `Create · Image` 兜底 —— 顶栏挂着隔壁域
   * 的名字,不报错、构建照绿,只有线上看得见(本表头注警告过的同一个坑,
   * audio 域已经踩过一次)。
   *
   * `/suite/chat/{id}` 也走这里 —— suiteToolSegment 取的是 suite 的下一段。
   *
   * hero 的 agent 选择器(home-composer.tsx 的 HOME_AGENTS)、侧栏 AGENTS 组
   * 那两项同一波改名,三处必须同名,否则用户在选择器里点 `Chat Mode`、落到
   * 顶栏写着 `Chat` 的页上。
   */
  chat: { label: 'Chat Mode' },
  image: { group: 'Create', label: 'Image' },
  video: { group: 'Create', label: 'Video' },
  'animate-video': { group: 'Create', label: 'Video' },
  'create-video': { group: 'Create', label: 'Video' },
  audio: { group: 'Create', label: 'Audio' },
  /*
   * Character 域页(2026-08-18 落地)。不进表会掉进函数末尾那句
   * `Create · Image` 兜底 —— 本表头注警告过的同一个坑。
   */
  character: { group: 'Create', label: 'Character' },
  /*
   * World 域(2026-08-19 落地):域页 + Create World 主路由都是
   * 工作台,顶栏被工作台自己盖掉,不进这张表。
   */
  world: { group: 'Create', label: 'World' },
  'create-world': { group: 'Create', label: 'World' },
  /*
   * `Create · Audio`;同域另外四面(Music / Sound Effects / Voice Clone /
   * Voice Changer)则是 `All Tools · <名>`,靠下面的目录查找拿,不进这张表。
   *
   * 2026-08-17 线上首验就是漏了这两条:`/suite/audio` 掉进函数末尾那句
   * `Create · Image` 兜底,顶栏挂着隔壁域的名字还不报错 —— 正是本表头注
   * 警告过的那个坑。
   */
  'create-voice-over': { group: 'Create', label: 'Audio' },
  /*
   * `Assets · Media`)。放进这张表是因为它**先于**工具目录查找被读:落到目录
   * 查找里它查无此项,会一路掉进函数末尾那句 `Create · Image` 兜底 —— 顶栏
   * 挂一个与本页毫无关系的域名,而且不报任何错。
   */
  media: { group: 'Assets', label: 'Media' },
  /*
   * 写 `Assets · Characters & Worlds`。与 media 同一个理由进这张表。
   */
  'characters-and-worlds': { group: 'Assets', label: 'Characters & Worlds' },
};

/**
 * 面包屑父级段的落点。**只登记能确定去处的分组**:拿不到就保持纯文本,
 * 宁可少一个链接也不造死链(`Pinned` / `Create` / `Inspire` 都没有对应的
 * 单一页面,登记它们等于让用户点进 404)。
 *
 * `<span>`,href 就指资产库。
 */
const CRUMB_GROUP_HREF: Record<string, string> = {
  Assets: '/suite/media',
  'All Tools': '/suite/ai-tools',
};

/**
 * 住在 `/suite/*` 下、但**不是工具面**的段(Assets 组的 Brand Kit)。
 *
 * 切换器加一条分隔线,**面包屑整块都不画** —— 连 `Home` 都没有。
 *
 * 所以这里返回 `null` 而不是 `undefined`:两者在渲染层含义不同 ——
 * `null` = 本页明确不要面包屑,`undefined` = 认不出这条路径、落 `Home` 兜底。
 * 不列出来的话还会先掉进函数末尾那句 `Create · Image`,顶栏挂一个与本页
 * 毫无关系的域名。
 */
const SUITE_NON_TOOL_SEGMENTS = new Set(['brand-kit']);

function suiteCrumb(
  pathname: string,
  isPinned: (key: string) => boolean
): Crumb | null | undefined {
  if (pathname === '/suite/ai-tools') return { group: 'All Tools', label: '' };
  if (pathname === '/suite/tool-unavailable') return { group: 'All Tools', label: 'Unavailable' };
  /*
   * 按**工具段**认,不做整串相等 —— 带 model 段的工具面
   * (`/suite/create-image/{model}`、`/suite/image-upscale/topaz-lab`)整串永远
   * 不等于目录 href,此前这些面的面包屑一律掉进下面那句 `Create · Image` 兜底。
   */
  const here = suiteToolSegment(pathname);
  if (here !== undefined && SUITE_NON_TOOL_SEGMENTS.has(here)) return null;
  // 域入口先认(见 SUITE_DOMAIN_CRUMBS 头注):这几条同样在工具目录里,
  // 放到下面的目录查找之后就会被 `All Tools ·` 盖掉。
  const domain = here === undefined ? undefined : SUITE_DOMAIN_CRUMBS[here];
  if (domain) return domain;

  const item = TOOL_GROUPS.flatMap((group) => group.items).find(
    (candidate) =>
      here !== undefined && suiteToolSegment(candidate.href) === here
  );
  if (!item) return { group: 'Create', label: 'Image' };

  return {
    group: isPinned(toolKeyFromHref(item.href)) ? 'Pinned' : 'All Tools',
    label: item.label,
  };
}

/** '/tools/<slug>' trailing slug → Title Case label ('3d' → '3D', 'vfx' → 'VFX') */
const toolCrumbLabel = (slug: string) =>
  slug
    .split('-')
    .map((word) => {
      if (word === '3d') return '3D';
      if (word === 'vfx') return 'VFX';
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');

// 固定 en-US 千分位,避免服务端与浏览器区域设置不同导致水合不一致。
const formatCredits = (n: number) => new Intl.NumberFormat('en-US').format(n);

export function AppTopbar({ showBrand = false }: { showBrand?: boolean }) {
  const { user, credits, isCheckSign, openSignModal } = useAppContext();
  const { isPinned } = usePinnedTools();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isMobile = useIsMobile();
  // These currently observed mobile surfaces share the 46px navigation row.
  const compactCreation =
    isMobile &&
    (pathname.startsWith('/suite/') || pathname === '/home');

  const avatarSrc = user?.image || DEFAULT_AVATAR;
  const crumb = pathname.startsWith('/suite/')
    ? suiteCrumb(pathname, isPinned)
    : pathname.startsWith('/tools/')
      ? {
          group: 'Tools',
          label: toolCrumbLabel(
            pathname.split('/').filter(Boolean).pop() ?? ''
          ),
        }
      : Object.entries(CRUMBS).find(
          ([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`)
        )?.[1];
  /*
   * 父级段的落点。判据里带上 `crumb.label` 是因为 label 为空时父级段**就是**
   * 当前页(目录页的单级 `All Tools`),给它包一个指向自己的链接只会让用户
   * 点了一下什么都没发生。查不到落点则整个为 undefined ⇒ 渲染回纯文本。
   */
  const crumbGroupHref =
    crumb?.group && crumb.label ? CRUMB_GROUP_HREF[crumb.group] : undefined;

  // URL-driven modals: the query survives refresh and Escape clears it.
  // Current reference ledger entry replaces history for both navigation and
  // account-menu sources; Back goes to the previously visited page.
  const ledgerOpen = user !== null && searchParams.has('creditLedger');
  const feedbackOpen = user !== null && searchParams.get('feedback') === '1';

  const withParams = (mutate: (params: URLSearchParams) => void) => {
    const params = new URLSearchParams(searchParams.toString());
    mutate(params);
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const replaceLedger = (source: 'nav_credit_display' | 'user_menu' | null) => {
    const url = new URL(window.location.href);
    if (source === null) url.searchParams.delete('creditLedger');
    else url.searchParams.set('creditLedger', source);
    // This query controls a client dialog. Next's native-history integration
    // updates useSearchParams while retaining the current form and shell;
    // closing does not wait for another server navigation to complete.
    window.history.replaceState(
      null,
      '',
      `${url.pathname}${url.search}${url.hash}`
    );
  };
  const openLedger = (source: 'nav_credit_display' | 'user_menu') =>
    replaceLedger(source);
  const closeParam = (key: string) => {
    if (key === 'creditLedger') {
      replaceLedger(null);
      return;
    }
    router.replace(
      withParams((params) => params.delete(key)),
      { scroll: false }
    );
  };
  const openFeedback = () => {
    if (!user) {
      openSignModal('sign-in');
      return;
    }
    router.push(
      withParams((params) => params.set('feedback', '1')),
      { scroll: false }
    );
  };

  return (
    /*
     * 桌面顶栏占位 64:内容行 40 + 上 16 + 下 8(历史参考 computed `margin:
     * 16px 12px 8px`、`height: 40px`,/home 与 /suite/* 两处同一套)。
     * 此前是「上 24 + 内容 41 + 下 13 = 78」,整整多出 14px —— 它顶着下面
     */
    <nav
      className={`flex shrink-0 items-center justify-between bg-[#090a0a] ${compactCreation ? 'm-0 h-[46px] w-full py-1.5 pr-1.5 pl-[5px] [font-family:ui-sans-serif,system-ui,sans-serif]' : 'mx-3 mt-4 mb-2 h-10'}`}
    >
      <div className="flex min-w-0 items-center">
        {showBrand || compactCreation ? (
          <Link
            href="/suite/home"
            aria-label="Go to home"
            className={
              compactCreation
                ? 'flex shrink-0 items-center gap-1'
                : 'mr-3 flex shrink-0 items-center gap-1.5 pl-1'
            }
          >
            <BrandMark
              size={compactCreation ? 15 : 22}
              className="text-white"
            />
            <span
              className={`font-display font-bold text-white ${compactCreation ? 'text-[15px] leading-none' : 'text-[17px]'}`}
            >
              lqwart
            </span>
          </Link>
        ) : null}

        {/* 工作区切换:Personal / 各组织 / Create workspace(workspace-switcher.tsx)。 */}
        {user && !compactCreation ? (
          <>
            <WorkspaceSwitcher avatarSrc={avatarSrc} />
            <div className="mx-3 h-4 w-px shrink-0 bg-[rgba(214,225,255,0.12)]" />
          </>
        ) : null}

        {/* null = 本页明确不画面包屑(见 SUITE_NON_TOOL_SEGMENTS);
            undefined = 认不出的路径,落 `Home` 兜底。 */}
        {compactCreation || crumb === null ? null : crumb ? (

          <div className="flex min-w-0 items-center gap-1.5 pl-2">
            {/* 组名链接是从「某一页」回到「这一组」的入口;不加 hover 换色,链接语义靠光标与可聚焦性表达。 */}
            {crumb.group ? (
              crumbGroupHref ? (
                <Link
                  href={crumbGroupHref}
                  className="text-[12px] font-normal text-white"
                >
                  {crumb.group}
                </Link>
              ) : (
                <span className="text-[12px] font-normal text-white">
                  {crumb.group}
                </span>
              )
            ) : null}
            {crumb.label ? (
              <>
                {/* 中点只在「组 + 名」两段都在时才画。 */}
                {crumb.group ? (
                  <span
                    aria-hidden
                    className="text-[16px] leading-none text-[#43484e]"
                  >
                    ·
                  </span>
                ) : null}
                <span
                  className={
                    crumb.group
                      ? 'truncate text-[12px] font-normal text-[#696e77]'
                      :
                        'truncate text-[12px] font-normal text-white'
                  }
                >
                  {crumb.label}
                </span>
              </>
            ) : null}
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 pl-2">
            <span className="text-xs font-normal text-white">Home</span>
          </div>
        )}
      </div>

      <div
        className={`flex items-center ${compactCreation ? 'gap-1' : 'gap-2'}`}
      >
        <div className="hidden items-center gap-2 lg:flex">
          <HelpMenu onOpenFeedback={openFeedback} />
        </div>

        {user ? (
          <>
            <div
              className={
                compactCreation
                  ? 'flex items-center gap-1 rounded-full border border-[rgba(41,249,43,0.04)] bg-[rgba(34,255,70,0.12)] py-0.5 pr-0.5 pl-1.5'
                  : 'contents'
              }
            >
              {/* 余额 chip：常态显示 available（不是 balance）；未加载时骨架占位，
                不再显示假数字兜底；held>0 时附「N held」微标；点击开流水弹窗。 */}
              <button
                type="button"
                aria-label="Credits"
                onClick={() => openLedger('nav_credit_display')}
                // 图标是钻石,lqwart 之前错用了 lucide 的叶子。
                className={`flex cursor-pointer items-center text-[rgba(70,254,165,0.83)] ${compactCreation ? 'gap-1' : 'h-[38px] gap-1.5 rounded-full bg-[rgba(34,255,70,0.12)] px-3 transition-colors hover:bg-[rgba(34,255,70,0.18)]'}`}
              >
                <OaCreditsGem size={compactCreation ? 14 : 16} />
                {credits ? (
                  <>
                    <span
                      className={
                        compactCreation
                          ? 'text-[12px] leading-4 font-semibold tracking-tight tabular-nums'
                          : 'text-[14px] font-semibold'
                      }
                    >
                      {formatCredits(credits.availableCredits)}
                    </span>
                    {credits.heldCredits > 0 && (
                      <span className="text-[11px] font-medium text-[#9ba1a6]">
                        {formatCredits(credits.heldCredits)} held
                      </span>
                    )}
                  </>
                ) : (
                  <span
                    aria-hidden
                    className="h-3.5 w-7 animate-pulse rounded-full bg-white/10"
                  />
                )}
                {compactCreation ? null : <OaCreditsInfo size={14} />}
              </button>

            </div>

            <AccountMenu
              avatarSrc={avatarSrc}
              onOpenLedger={() => openLedger('user_menu')}
              compact={compactCreation}
            />
          </>
        ) : isCheckSign ? (
          /* 会话检查中（含冷启瞬断的重试窗口）：中性骨架，不渲染 Login。
             此前这段窗口直接闪「未登录壳」，部署后首访撞上 DB 瞬断时 Login
             会一直挂着（实际 cookie 还在，刷新即好）。 */
          <div
            aria-hidden
            className="h-9 w-44 animate-pulse rounded-[10px] bg-white/5"
          />
        ) : (
          <>
            <Link
              href="/pricing"
              className="flex h-9 items-center rounded-[10px] px-3.5 text-[13px] font-medium text-[#b0b4ba] transition-colors hover:text-white"
            >
              Credits
            </Link>
            <button
              type="button"
              onClick={() => openSignModal('sign-in')}
              className="flex h-9 cursor-pointer items-center rounded-[10px] bg-[rgba(252,2,165,0.19)] px-3.5 text-[13px] font-medium text-[#ff82db] transition-colors hover:bg-[rgba(252,2,165,0.28)]"
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => openSignModal('sign-up')}
              className="flex h-9 cursor-pointer items-center gap-1 rounded-[10px] bg-[#fb23c2] px-3.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90"
            >
              Start for Free
              <ChevronRight size={14} />
            </button>
          </>
        )}
      </div>

      <CreditsHistoryModal
        open={ledgerOpen}
        onOpenChange={(next) => {
          if (!next) closeParam('creditLedger');
        }}
      />
      <FeedbackModal
        open={feedbackOpen}
        onOpenChange={(next) => {
          if (!next) closeParam('feedback');
        }}
      />
    </nav>
  );
}
