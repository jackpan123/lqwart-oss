import type { OaIconProps } from '../icons/oa/base';

/**
 * lqwart 品牌标 —— 实心圆盘 + 挖空的「方 + 圆」负形。
 *
 * 几何(viewBox 32):圆盘 cx/cy 16 r 16;负形方 x6 y11.5 边长 9;
 * 「三角+圆」同一构成节奏(圆盘 + 两个水平并列的负形),但图形本身
 * 是原创的直边方 + 正圆,不复制任何既有标志的形状。
 *
 * 糊成一条横杠,这条缝是小尺寸仍可辨认出「两个形状」的唯一保证。
 *
 * 负形走 fill-rule evenodd 真挖空(而不是填一层背景色),所以放在任何
 * 底色上都正确 —— 侧栏 #101112、认证页白底、头像圆形裁切内都通用。
 * 盘色跟 currentColor:深色面用 text-white,浅色面用 text-black。
 */
export function BrandMark({ size = 24, className }: OaIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="currentColor"
      className={className}
      aria-hidden
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M16 0C7.16 0 0 7.16 0 16s7.16 16 16 16 16-7.16 16-16S24.84 0 16 0ZM6 11.5h9v9H6zm15.5 0c-2.485 0-4.5 2.015-4.5 4.5s2.015 4.5 4.5 4.5 4.5-2.015 4.5-4.5-2.015-4.5-4.5-4.5Z"
      />
    </svg>
  );
}
