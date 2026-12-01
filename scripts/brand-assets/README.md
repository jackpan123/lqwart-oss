# 品牌资产生成

`public/` 下的位图品牌资产由 `rasterize.py` 生成,不要手工 PS 覆盖 ——
否则下次重新生成时会被静默改回去。

```bash
python3 scripts/brand-assets/rasterize.py public
```

只依赖 Python 标准库(zlib 手写 PNG 编码 + SDF 抗锯齿),不需要 PIL/numpy/rsvg。

## 几何是同一套,分散在三个文件里

改标志形状时**三处必须一起改**,否则矢量和位图会漂移:

| 文件 | 角色 |
| --- | --- |
| `src/shared/blocks/common/brand-mark.tsx` | 站内 UI 用的 React 组件(currentColor,跟页面主题) |
| `public/logo.svg` | 静态矢量(内嵌 prefers-color-scheme,跟系统主题) |
| `scripts/brand-assets/rasterize.py` | 位图产物的唯一源头 |

几何(viewBox 32 单位):

```
圆盘    cx/cy 16    r 16
负形方  x 6  y 11.5  边长 9
负形圆  cx 21.5 cy 16  r 4.5
```

方与圆之间那 2 个单位的缝不是装饰:相切版实测在 16px 下两块会糊成一条
横杠,这条缝是小尺寸仍能辨认出「两个形状」的唯一保证。

## 产物

| 文件 | 规格 | 说明 |
| --- | --- | --- |
| `logo.png` | 1024 · 近黑盘 · 带 alpha | 浅底/外部场景(OAuth 同意页、邮件) |
| `logo-on-dark.png` | 1024 · 白盘 · 带 alpha | 深底位图场景 |
| `apple-touch-icon.png` | 180 · **不透明 RGB** | iOS 主屏。必须不透明:透明区会被 iOS 填成黑色,近黑盘配黑填充等于隐形。盘内缩 16% 避开圆角裁切 |
| `favicon.ico` | 16+32+48 | 兜底不认 SVG favicon 的浏览器 |

`preview.png`(OG 分享图 1200×630)不在本脚本内 —— 它带文字排版,由浏览器
渲染 `og.html` 截取,字体用站内同款 Bricolage Grotesque。
