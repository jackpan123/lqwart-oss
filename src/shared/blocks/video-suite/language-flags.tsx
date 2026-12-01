/**
 * Dub Video 语言侧板 / 芯片上的小图标(LQW-110)。
 *
 * 全部自绘的轻量 SVG(代码原创,不引图标库 —— CF Worker 包体离 10MB 上限不远):
 * 按语言 code 出图标,几何是 20×20 的方形简化旗面,外层圆角由调用方的容器给。
 *
 * 用同一颗白色地球;ta / ml / kn / gu / hi 五种印度语言共用一面印度旗;其余
 * 十五个 code 各一面自己的旗(en = 美国、pt = 葡萄牙、pt_br = 巴西)。
 *
 * (验收按 outerHTML 哈希分组),useId 之类会让同组图标互不相同。
 */
import type { ReactNode } from 'react';

/** 以 (cx, cy) 为心、外径 r 的五角星多边形顶点串(内径 = 0.382r)。 */
function star(cx: number, cy: number, r: number, rotate = 0): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.382;
    const angle = ((-90 + rotate + i * 36) * Math.PI) / 180;
    points.push(
      `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`
    );
  }
  return points.join(' ');
}

/** 横条旗:从上到下按份数铺色。 */
function hStripes(colors: readonly string[], weights?: readonly number[]) {
  const w = weights ?? colors.map(() => 1);
  const total = w.reduce((sum, value) => sum + value, 0);
  let y = 0;
  return colors.map((color, index) => {
    const height = (20 * w[index]!) / total;
    const rect = (
      <rect key={index} x={0} y={y} width={20} height={height} fill={color} />
    );
    y += height;
    return rect;
  });
}

/** 竖条旗:从左到右三等分。 */
function vStripes(colors: readonly [string, string, string]) {
  return colors.map((color, index) => (
    <rect
      key={index}
      x={(20 / 3) * index}
      y={0}
      width={20 / 3}
      height={20}
      fill={color}
    />
  ));
}

const US_STRIPES = Array.from({ length: 7 }, (_, index) => (
  <rect
    key={index}
    x={0}
    y={(20 / 7) * index}
    width={20}
    height={20 / 7}
    fill={index % 2 === 0 ? '#b22234' : '#ffffff'}
  />
));

const FLAGS: Record<string, ReactNode> = {
  us: (
    <>
      {US_STRIPES}
      <rect x={0} y={0} width={9} height={20 / 7 * 4} fill="#3c3b6e" />
      <circle cx={2.5} cy={2.5} r={0.7} fill="#ffffff" />
      <circle cx={6.5} cy={2.5} r={0.7} fill="#ffffff" />
      <circle cx={4.5} cy={5.5} r={0.7} fill="#ffffff" />
      <circle cx={2.5} cy={8.5} r={0.7} fill="#ffffff" />
      <circle cx={6.5} cy={8.5} r={0.7} fill="#ffffff" />
    </>
  ),
  cn: (
    <>
      <rect width={20} height={20} fill="#de2910" />
      <polygon points={star(5, 6, 3.4)} fill="#ffde00" />
      <polygon points={star(10, 2.6, 1, 20)} fill="#ffde00" />
      <polygon points={star(12, 5, 1, 45)} fill="#ffde00" />
      <polygon points={star(12, 8.2, 1)} fill="#ffde00" />
      <polygon points={star(10, 10.6, 1, 20)} fill="#ffde00" />
    </>
  ),
  jp: (
    <>
      <rect width={20} height={20} fill="#ffffff" />
      <circle cx={10} cy={10} r={5} fill="#bc002d" />
    </>
  ),
  kr: (
    <>
      <rect width={20} height={20} fill="#ffffff" />
      <path d="M5 10a5 5 0 0 1 10 0z" fill="#cd2e3a" />
      <path d="M5 10a5 5 0 0 0 10 0z" fill="#0047a0" />
      <path d="M5 10a2.5 2.5 0 0 0 5 0z" fill="#cd2e3a" />
      <path d="M10 10a2.5 2.5 0 0 1 5 0z" fill="#0047a0" />
      <path
        d="M1.6 4.2 3.6 2.2M2.4 5 4.4 3M16.4 2.2l2 2M15.6 3l2 2M1.6 15.8l2 2M2.4 15l2 2M16.4 17.8l2-2M15.6 17l2-2"
        stroke="#000000"
        strokeWidth={0.7}
      />
    </>
  ),
  pt: (
    <>
      <rect width={20} height={20} fill="#da291c" />
      <rect width={8} height={20} fill="#046a38" />
      <circle cx={8} cy={10} r={3.2} fill="#ffe900" />
      <circle cx={8} cy={10} r={1.8} fill="#da291c" />
    </>
  ),
  br: (
    <>
      <rect width={20} height={20} fill="#009c3b" />
      <polygon points="10,2.5 18.5,10 10,17.5 1.5,10" fill="#ffdf00" />
      <circle cx={10} cy={10} r={4} fill="#002776" />
      <path d="M6.2 9.2q3.8-1.2 7.6 1.4" stroke="#ffffff" strokeWidth={0.8} fill="none" />
    </>
  ),
  es: <>{hStripes(['#aa151b', '#f1bf00', '#aa151b'], [1, 2, 1])}</>,
  de: <>{hStripes(['#000000', '#dd0000', '#ffce00'])}</>,
  fr: <>{vStripes(['#002395', '#ffffff', '#ed2939'])}</>,
  it: <>{vStripes(['#009246', '#ffffff', '#ce2b37'])}</>,
  ru: <>{hStripes(['#ffffff', '#0039a6', '#d52b1e'])}</>,
  th: (
    <>
      {hStripes(
        ['#a51931', '#f4f5f8', '#2d2a4a', '#f4f5f8', '#a51931'],
        [1, 1, 2, 1, 1]
      )}
    </>
  ),
  tr: (
    <>
      <rect width={20} height={20} fill="#e30a17" />
      <circle cx={8} cy={10} r={4.6} fill="#ffffff" />
      <circle cx={9.2} cy={10} r={3.7} fill="#e30a17" />
      <polygon points={star(14, 10, 2.2, -18)} fill="#ffffff" />
    </>
  ),
  vn: (
    <>
      <rect width={20} height={20} fill="#da251d" />
      <polygon points={star(10, 10.4, 5.4)} fill="#ffff00" />
    </>
  ),
  id: <>{hStripes(['#ce1126', '#ffffff'])}</>,
  in: (
    <>
      {hStripes(['#ff9933', '#ffffff', '#138808'])}
      <circle
        cx={10}
        cy={10}
        r={2.4}
        fill="none"
        stroke="#000080"
        strokeWidth={0.7}
      />
      <circle cx={10} cy={10} r={0.6} fill="#000080" />
    </>
  ),
  globe: (
    <>
      <rect width={20} height={20} fill="#2a2d31" />
      <g fill="none" stroke="#ffffff" strokeWidth={1.2}>
        <circle cx={10} cy={10} r={6.5} />
        <ellipse cx={10} cy={10} rx={2.8} ry={6.5} />
        <path d="M3.5 10h13M4.6 6.5h10.8M4.6 13.5h10.8" />
      </g>
    </>
  ),
};

/** 语言 code → 旗面键。 */
const FLAG_OF_LANGUAGE: Record<string, string> = {
  en: 'us',
  zh_cn: 'cn',
  ja: 'jp',
  ko: 'kr',
  pt: 'pt',
  pt_br: 'br',
  es: 'es',
  es_419: 'globe',
  de: 'de',
  fr: 'fr',
  it: 'it',
  ru: 'ru',
  th: 'th',
  ar: 'globe',
  tr: 'tr',
  vi: 'vn',
  id: 'id',
  ta: 'in',
  ml: 'in',
  kn: 'in',
  gu: 'in',
  hi: 'in',
};

/**
 * 一颗语言图标。`size` 是边长(侧板行 20、芯片 16);圆角由外层 span 裁
 */
export function LanguageFlag({
  code,
  size = 20,
  radius = 5,
}: {
  code: string;
  size?: number;
  radius?: number;
}) {
  const key = FLAG_OF_LANGUAGE[code] ?? 'globe';
  return (
    <span
      className="inline-flex shrink-0 overflow-hidden"
      style={{ width: size, height: size, borderRadius: radius }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 20 20"
        aria-hidden
        focusable="false"
      >
        {FLAGS[key]}
      </svg>
    </span>
  );
}
