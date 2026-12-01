/**
 * / 不透明 `#1a1a1a` 内遮罩(内缩 1.5px,把渐变削成 1.5px 细边)/ 内容。
 *
 * - **135° / 315°(本文件)** —— 工具卡 / Quick Start 卡 / Create X 卡这一档
 *   正方形小卡,色标 6.15% / 6.82% 收口在 20.09% / 18.46%;
 * - 150° / 340° —— 域首页顶部那行 110px 高的**双入口卡**,色标 12.5% 收口在
 *   24.09% / 21.46%(见 image-suite/suite-entry-card.tsx,别把这两组数字互相
 *   复制:卡尺寸不同,同一角度扫出来的高光落点就不同)。
 *
 * 收在这里是因为 characters-worlds 段里有两个消费方(Quick Start 卡与
 * Create X 卡),此前各抄了一份、连 rgba 里的空格都不一样 —— 同一形态各写一份
 * 正是 world 域 Quick Start 卡整个长歪的原因,先把这一段收口。
 */

/** 静态态细边:135°/315° 两道白高光(2026-08-23 computed backgroundImage)。 */
export const CARD_EDGE_IDLE =
  'linear-gradient(0deg, rgba(214, 225, 255, 0.02), rgba(214, 225, 255, 0.02)), ' +
  'linear-gradient(135deg, rgba(211, 237, 248, 0.11) 0%, rgba(255, 255, 255, 0.1) 6.15%, rgba(255, 255, 255, 0) 20.09%), ' +
  'linear-gradient(315deg, rgba(211, 237, 248, 0.11) 0%, rgba(255, 255, 255, 0.1) 6.82%, rgba(255, 255, 255, 0) 18.46%)';

/** hover 态细边:同角度、同色标,高光换品牌粉。 */
export const CARD_EDGE_HOVER =
  'linear-gradient(0deg, rgba(214, 225, 255, 0.02), rgba(214, 225, 255, 0.02)), ' +
  'linear-gradient(135deg, rgb(251, 35, 194) 0%, rgba(251, 35, 194, 0.3) 6.15%, rgba(251, 35, 194, 0) 20.09%), ' +
  'linear-gradient(315deg, rgb(251, 35, 194) 0%, rgba(251, 35, 194, 0.3) 6.82%, rgba(251, 35, 194, 0) 18.46%)';
