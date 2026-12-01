#!/usr/bin/env python3
"""生成精度对照实验的输入图集(docs/runbooks/qwen-precision-ab.md §5.2)。

**为什么自己生成而不是找图**:产物要长期留在仓库做回归基线,用网上找的图
会留版权/ToS 债;而 prompt+seed 比二进制图更可复现 —— 丢了随时重建。

**第 2 类(文字保真)特殊**:SDXL 自己画的文字是乱的,拿它测「文字有没有被
破坏」等于用坏尺子量。所以底图留白,由 PIL 叠加**已知内容**的清晰文字,
判定时可以逐字符核对,而不是靠肉眼「看着还行」。

依赖本机 ComfyUI 已装 SDXL(见 internal-a800-comfyui.md)。

用法:
  make-probe-set.py --out /data/comfy-dev/probe-set
  make-probe-set.py --out ... --only 02-signage-text
"""
from __future__ import annotations

import argparse
import json
import pathlib
import subprocess
import sys

# (id, 类目说明, SDXL prompt, seed, 叠加文字 或 None)
# seed 固定 —— 整个样本集由 (prompt, seed) 唯一确定,可随时重建
PROBES = [
    (
        "01-portrait-closeup",
        "人像特写:验身份保持",
        "close-up portrait photograph of a young woman with long auburn hair, "
        "natural window lighting, sharp focus, detailed skin texture, "
        "neutral grey background, 85mm lens",
        101,
        None,
    ),
    (
        "02-signage-text",
        "清晰文字:验文字保真(最脆处)",
        # 招牌要占满画面 —— 文字须落在牌面内才像真实场景;SDXL 默认会把
        # 招牌画得很小,导致叠加的文字压到墙上
        "a large blank white billboard filling most of the frame, "
        "mounted on a red brick wall, empty sign with no text, "
        "daylight, straight-on front view, sharp focus",
        102,
        "FRESH COFFEE\nOPEN 7AM",
    ),
    (
        "03-group-photo",
        "多人合影:验去人 + 背景重建",
        "three friends standing side by side on a sandy beach, full body shot, "
        "sunny day, clear blue sky, candid photograph",
        103,
        None,
    ),
    (
        "04-product-shot",
        "商品图:验换背景(商业最常用)",
        "a white ceramic coffee mug centered on a plain light grey background, "
        "product photography, soft studio lighting, sharp focus",
        104,
        None,
    ),
    (
        "05-landscape-hdr",
        "低光/高动态:与现有 golden 同类",
        "a mountain landscape at dusk, dramatic layered clouds, "
        "high dynamic range, deep shadows and bright highlights",
        105,
        None,
    ),
    (
        "06-fine-texture",
        "细密纹理:验风格化时的纹理保持",
        "a fluffy long-haired cat sitting on a knitted wool blanket, "
        "highly detailed fur texture, soft natural light, close view",
        106,
        None,
    ),
]

OVERLAY_FONTS = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
)


def overlay_text(path: pathlib.Path, text: str) -> None:
    """在图上叠加清晰、内容已知的文字。用于文字保真判据。"""
    from PIL import Image, ImageDraw, ImageFont

    im = Image.open(path).convert("RGB")
    draw = ImageDraw.Draw(im)
    size = max(28, im.width // 14)
    font = None
    for candidate in OVERLAY_FONTS:
        if pathlib.Path(candidate).exists():
            font = ImageFont.truetype(candidate, size)
            break
    if font is None:
        print("  警告: 未找到粗体 TTF,退回位图字体(清晰度下降,判据会变钝)")
        font = ImageFont.load_default()

    lines = text.split("\n")
    line_h = size + size // 4
    total_h = line_h * len(lines)
    y = (im.height - total_h) // 2
    for line in lines:
        box = draw.textbbox((0, 0), line, font=font)
        x = (im.width - (box[2] - box[0])) // 2
        # 描边提高对比,确保「原图文字本身是清晰的」这个前提成立
        draw.text((x, y), line, font=font, fill=(20, 20, 20),
                  stroke_width=max(2, size // 16), stroke_fill=(255, 255, 255))
        y += line_h
    im.save(path)
    print(f"  叠加文字: {text!r}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/data/comfy-dev/probe-set")
    ap.add_argument("--runner", default="/data/comfy-dev/bin/local-run.py")
    ap.add_argument("--python", default="/data/comfy-dev/venv/bin/python")
    ap.add_argument("--workflows-root", default="/data/comfy-dev/workflows")
    ap.add_argument("--only", help="只生成指定 id")
    args = ap.parse_args()

    out_dir = pathlib.Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_rows = []

    for probe_id, note, prompt, seed, overlay in PROBES:
        if args.only and args.only != probe_id:
            continue
        print(f"\n=== {probe_id} — {note} ===")
        rc = subprocess.run(
            [
                args.python, args.runner,
                "--slug", "sdxl-t2i",
                "--workflows-root", args.workflows_root,
                "--prompt", prompt,
                "--seed", str(seed),
                "--tag", probe_id,
                "--out", str(out_dir),
            ]
        ).returncode
        if rc != 0:
            print(f"  生成失败 rc={rc}")
            sys.exit(1)

        produced = sorted(out_dir.glob(f"{probe_id}_*"))
        if not produced:
            print("  未找到产物")
            sys.exit(1)
        final = out_dir / f"{probe_id}.png"
        produced[0].rename(final)
        for extra in produced[1:]:
            extra.unlink()
        if overlay:
            overlay_text(final, overlay)
        manifest_rows.append(
            {
                "id": probe_id,
                "note": note,
                "sdxlPrompt": prompt,
                "seed": seed,
                "overlayText": overlay,
                "file": final.name,
            }
        )
        print(f"  -> {final}")

    index = out_dir / "probe-set.json"
    existing = []
    if index.exists():
        existing = json.loads(index.read_text(encoding="utf-8")).get("probes", [])
    merged = {row["id"]: row for row in existing}
    merged.update({row["id"]: row for row in manifest_rows})
    index.write_text(
        json.dumps(
            {
                "_note": "精度对照输入图集。由 (sdxlPrompt, seed) 唯一确定,可重建。",
                "generator": "scripts/workflows/make-probe-set.py",
                "probes": [merged[k] for k in sorted(merged)],
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print(f"\n清单 -> {index}")


if __name__ == "__main__":
    main()
