'use client';

import { useRouter } from '@/core/i18n/navigation';

import {
  SUITE_DOMAINS,
  resolveDomainPath,
  type SuiteDomain,
} from './suite-surface-memory';

const LABELS: Record<SuiteDomain, string> = {
  video: 'Video',
  image: 'Image',
  audio: 'Audio',
  character: 'Character',
  world: 'World',
};

/**
 * 钉在**底边中点**,r=10 经 gradientTransform 拉成横 74.6 × 纵 19 的椭圆),
 * `bg-cover` 铺满药丸 + `mix-blend-exclusion` 与底色做排除混合 —— 于是在
 * rgba(217,237,254,.15) 的浅底上呈现为「从底边中央向上散开的一抹亮」。
 *
 * 导出只为测试:happy-dom 的 CSS 解析器会把这串 data URL 整个丢掉(内联
 * style 读回来是空),浏览器没这个问题,所以测试直接断言常量。
 */
export const ACTIVE_GLOW =
  'url("data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg viewBox="0 0 75.2 32" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">' +
      '<rect width="100%" height="100%" fill="url(#g)"/>' +
      '<defs><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="10" gradientTransform="matrix(2.0856e-7 1.925 -3.7289 4.2128e-7 37.289 32)">' +
      '<stop stop-color="rgba(146,153,166,1)" offset="0"/>' +
      '<stop stop-color="rgba(110,115,124,0.75)" offset="0.25"/>' +
      '<stop stop-color="rgba(73,76,83,0.5)" offset="0.5"/>' +
      '<stop stop-color="rgba(37,38,41,0.25)" offset="0.75"/>' +
      '<stop stop-color="rgba(0,0,0,0)" offset="1"/>' +
      '</radialGradient></defs></svg>'
  ) +
  '")';

/**
 * 左栏顶部的域分段导航 `Video | Image | Audio | Character | World`。
 *
 * ```
 * nav   flex h-14 w-full shrink-0 items-center overflow-hidden p-2   (698×56)
 *  └ div flex min-w-0 flex-1 items-center gap-0.5 rounded-full       (682×32)
 *     └ button ×5  h-8 flex-1 rounded-full · 12px/600 leading-4      (135×32)
 *          选中:底 rgba(217,237,254,.15) 白字 + 发光层(见 ACTIVE_GLOW)
 *          文字 span `relative truncate`
 * ```
 *
 * flex-1 cursor-pointer items-center justify-center rounded-full text-xs
 * font-semibold leading-4 tracking-[0.05px] transition-colors`。只在创作面
 * 渲染(`"creation"!==surface ? null`),聊天页没有 —— 我们由 SuiteShell 的
 * `domain` 开关决定,聊天壳不传就没有。
 *
 * 点某域 → 该域**本次会话里最近打开的工具**(只有 video/image/audio 记),
 * 没有就去域 hub `/suite/{domain}`;记忆的来龙去脉见 suite-surface-memory.ts。
 *
 * 五枚是 button 不是 Link:去处要在点击那一刻读 sessionStorage(渲染期读
 */
export function SuiteDomainNav({ active }: { active: SuiteDomain }) {
  const router = useRouter();

  return (
    <nav
      aria-label="Creation modes"
      data-slot="suite-domain-nav"
      className="flex h-14 w-full shrink-0 items-center overflow-hidden p-2"
    >
      <div className="flex min-w-0 flex-1 items-center gap-0.5 rounded-full">
        {SUITE_DOMAINS.map((domain) => {
          const isActive = domain === active;
          return (
            <button
              key={domain}
              type="button"
              data-domain={domain}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => {
                if (isActive) return;
                router.push(resolveDomainPath(domain));
              }}
              className={`relative flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-full text-[12px] leading-[16px] font-semibold tracking-[0.05px] transition-colors ${
                isActive
                  ? 'bg-[rgba(217,237,254,0.15)] text-white'
                  : 'text-[#696e77] hover:bg-[rgba(221,234,248,0.08)]'
              }`}
            >
              {isActive ? (
                <span
                  aria-hidden
                  data-slot="glow"
                  className="pointer-events-none absolute inset-0 rounded-full bg-cover mix-blend-exclusion"
                  style={{ backgroundImage: ACTIVE_GLOW }}
                />
              ) : null}
              <span className="relative truncate">{LABELS[domain]}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
