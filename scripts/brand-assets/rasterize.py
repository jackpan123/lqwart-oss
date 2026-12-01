#!/usr/bin/env python3
"""把 lqwart 品牌标栅格化成 PNG / ICO。

几何与 src/shared/blocks/common/brand-mark.tsx 和 public/logo.svg 严格同源
(viewBox 32 单位):
    圆盘    cx/cy 16   r 16
    负形方  x6 y11.5   边长 9
    负形圆  cx21.5 cy16 r4.5
负形是真挖空 -> PNG 带 alpha 通道,放任何底色上都正确。

抗锯齿走 signed-distance-field + 1px 线性过渡,不依赖任何第三方库
(环境里没有 PIL/numpy/rsvg)。
"""
import struct
import sys
import zlib

# ---- 几何常量(viewBox 32 单位) ----
DISC_C, DISC_R = 16.0, 16.0
SQ_X0, SQ_Y0, SQ_SIDE = 6.0, 11.5, 9.0
SQ_X1, SQ_Y1 = SQ_X0 + SQ_SIDE, SQ_Y0 + SQ_SIDE
CIR_CX, CIR_CY, CIR_R = 21.5, 16.0, 4.5


def _cov(d):
    """SDF -> 覆盖率。d 为到边界的有符号距离(内正外负),单位=像素。"""
    return 0.0 if d <= -0.5 else 1.0 if d >= 0.5 else d + 0.5


def alpha_at(px, py, scale):
    """像素中心 (px+0.5, py+0.5) 处的 alpha,0..1。scale = 输出尺寸/32。"""
    x = (px + 0.5) / scale
    y = (py + 0.5) / scale

    # 圆盘:内部为正
    d_disc = (DISC_R - ((x - DISC_C) ** 2 + (y - DISC_C) ** 2) ** 0.5) * scale
    a = _cov(d_disc)
    if a <= 0.0:
        return 0.0

    # 挖空方:内部为正,取反
    d_sq = min(x - SQ_X0, SQ_X1 - x, y - SQ_Y0, SQ_Y1 - y) * scale
    a *= 1.0 - _cov(d_sq)
    if a <= 0.0:
        return 0.0

    # 挖空圆:内部为正,取反
    d_cir = (CIR_R - ((x - CIR_CX) ** 2 + (y - CIR_CY) ** 2) ** 0.5) * scale
    a *= 1.0 - _cov(d_cir)
    return a


def render_rgba(size, rgb, bg=None, inset=0.0):
    """返回 PNG 原始扫描行数据(每行前缀 filter byte 0)。

    bg    给定时铺满不透明底色(iOS 主屏图标必须不透明 —— 透明区会被 iOS
          填成黑色,近黑盘配黑填充等于隐形)。为 None 时负形与盘外都透明。
    inset 盘相对画布的内缩比例(0..0.5),给带底色的图标留边距。
    """
    r, g, b = rgb
    # inset 把 32 单位的盘缩进画布中央:scale 变小、圆心仍在几何中心
    span = 32.0 / (1.0 - 2.0 * inset) if inset else 32.0
    scale = size / span
    off = (span - 32.0) / 2.0  # 盘在新坐标系里的平移量(单位:viewBox 单位)
    raw = bytearray()
    for py in range(size):
        raw.append(0)  # filter type: None
        row = bytearray(size * 4)
        if bg is not None:
            br, bg_, bb = bg
            for px in range(size):
                i = px * 4
                row[i] = br
                row[i + 1] = bg_
                row[i + 2] = bb
                row[i + 3] = 255
        y = (py + 0.5) / scale - off
        dy = abs(y - DISC_C)
        if dy > DISC_R + 1.0:
            raw += row
            continue
        half = (max(DISC_R * DISC_R - dy * dy, 0.0)) ** 0.5
        x_lo = max(0, int((DISC_C - half - 1.0 + off) * scale))
        x_hi = min(size, int((DISC_C + half + 1.0 + off) * scale) + 1)
        for px in range(x_lo, x_hi):
            a = alpha_at(px - off * scale, py - off * scale, scale)
            if a <= 0.0:
                continue
            i = px * 4
            if bg is None:
                row[i] = r
                row[i + 1] = g
                row[i + 2] = b
                row[i + 3] = int(a * 255 + 0.5)
            else:
                # 不透明底上直接把盘色按 alpha 混合进去,输出保持全不透明
                row[i] = int(row[i] + (r - row[i]) * a + 0.5)
                row[i + 1] = int(row[i + 1] + (g - row[i + 1]) * a + 0.5)
                row[i + 2] = int(row[i + 2] + (b - row[i + 2]) * a + 0.5)
                row[i + 3] = 255
        raw += row
    return bytes(raw)


def _chunk(tag, data):
    return (
        struct.pack('>I', len(data))
        + tag
        + data
        + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def png_bytes(size, rgb, bg=None, inset=0.0):
    raw = render_rgba(size, rgb, bg, inset)
    color_type = 6  # RGBA
    if bg is not None:
        # 有实底 = 全不透明,剥掉 alpha 通道输出 RGB。留着一条恒为 255 的
        # alpha 会让部分消费端(尤其 iOS 主屏)仍按"带透明"的路径处理。
        stride = 1 + size * 4
        out = bytearray()
        for y in range(size):
            base = y * stride + 1
            out.append(0)  # filter type: None
            for px in range(size):
                out += raw[base + px * 4 : base + px * 4 + 3]
        raw, color_type = bytes(out), 2  # RGB
    ihdr = struct.pack('>IIBBBBB', size, size, 8, color_type, 0, 0, 0)
    return (
        b'\x89PNG\r\n\x1a\n'
        + _chunk(b'IHDR', ihdr)
        + _chunk(b'IDAT', zlib.compress(raw, 9))
        + _chunk(b'IEND', b'')
    )


def ico_bytes(pngs):
    """把若干 PNG 封成 .ico(ICO 容器允许直接内嵌 PNG)。pngs: [(size, data)]"""
    n = len(pngs)
    header = struct.pack('<HHH', 0, 1, n)
    offset = 6 + 16 * n
    entries, blobs = b'', b''
    for size, data in pngs:
        entries += struct.pack(
            '<BBBBHHII',
            size if size < 256 else 0,
            size if size < 256 else 0,
            0,
            0,
            1,
            32,
            len(data),
            offset,
        )
        blobs += data
        offset += len(data)
    return header + entries + blobs


DARK = (0x11, 0x11, 0x13)   # 近黑盘 —— 放在浅色背景上
WHITE = (0xFF, 0xFF, 0xFF)  # 白盘   —— 放在深色背景上
INK = (0x09, 0x0A, 0x0A)    # 产品底色,给主屏图标当实底

if __name__ == '__main__':
    out = sys.argv[1].rstrip('/')
    jobs = [
        # (文件名, 尺寸, 盘色, 实底色, 内缩)
        ('logo.png', 1024, DARK, None, 0.0),
        ('logo-on-dark.png', 1024, WHITE, None, 0.0),
        # 主屏图标:不透明黑底 + 白盘,盘内缩 16% 留出安全边(iOS 会圆角裁切)
        ('apple-touch-icon.png', 180, WHITE, INK, 0.16),
    ]
    for name, size, rgb, bg, inset in jobs:
        data = png_bytes(size, rgb, bg, inset)
        with open(f'{out}/{name}', 'wb') as fh:
            fh.write(data)
        flag = 'opaque' if bg else 'alpha'
        print(f'{name:24} {size:>5}px  {flag:>6}  {len(data):>7} bytes')

    ico = ico_bytes([(s, png_bytes(s, DARK)) for s in (16, 32, 48)])
    with open(f'{out}/favicon.ico', 'wb') as fh:
        fh.write(ico)
    print(f'{"favicon.ico":24} 16/32/48  {len(ico):>7} bytes')
