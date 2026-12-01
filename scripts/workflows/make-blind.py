#!/usr/bin/env python3
"""生成盲评图对(docs/runbooks/qwen-precision-ab.md §5.3 L3)。

每个 case 把 A/B 两组产物随机左右打乱后拼成一张,只标 左/右,不标组名。
真实映射写进单独的 mapping.json —— **判定填完之前不要打开它**。

打乱用固定种子,结果可复现、可审计(别人能验证「你没有事后改映射」)。

用法: make_blind.py [输出目录]
"""
import base64
import json
import pathlib
import random
import sys

from PIL import Image, ImageDraw

ROOT = pathlib.Path("/data/comfy-dev/experiments/precision-ab")
SHUFFLE_SEED = 20260808  # 固定 → 映射可复现、可审计
SIDE = 420


def load(group: str, cid: str):
    hits = sorted((ROOT / group).glob(f"{cid}_*.png"))
    return hits[0] if hits else None


def main() -> None:
    out_dir = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "blind")
    out_dir.mkdir(parents=True, exist_ok=True)

    cases = json.loads((ROOT / "a" / "cases.json").read_text(encoding="utf-8"))["cases"]
    rng = random.Random(SHUFFLE_SEED)
    mapping = []
    made = 0

    for case in cases:
        cid = case["id"]
        pa, pb = load("a", cid), load("b", cid)
        if not (pa and pb):
            print(f"  跳过 {cid}(缺 {'A' if not pa else ''}{'B' if not pb else ''} 组产物)")
            continue
        a_on_left = rng.random() < 0.5
        left, right = (pa, pb) if a_on_left else (pb, pa)

        canvas = Image.new("RGB", (SIDE * 2 + 10, SIDE + 26), (255, 255, 255))
        for img_path, x in ((left, 0), (right, SIDE + 10)):
            canvas.paste(
                Image.open(img_path).convert("RGB").resize((SIDE, SIDE), Image.LANCZOS),
                (x, 26),
            )
        draw = ImageDraw.Draw(canvas)
        draw.text((SIDE // 2 - 12, 6), "LEFT", fill=(0, 0, 0))
        draw.text((SIDE + 10 + SIDE // 2 - 16, 6), "RIGHT", fill=(0, 0, 0))
        dest = out_dir / f"blind_{cid}.jpg"
        canvas.save(dest, quality=82)

        mapping.append({"id": cid, "category": case["category"],
                        "left": "A" if a_on_left else "B",
                        "right": "B" if a_on_left else "A"})
        made += 1

    (out_dir / "mapping.json").write_text(
        json.dumps({"_warning": "判定填完前不要看这个文件",
                    "shuffleSeed": SHUFFLE_SEED, "pairs": mapping},
                   ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"生成 {made} 组盲评图 -> {out_dir}")

    # 顺带回传:一次输出全部 base64,省去逐张 SSH
    if "--emit" in sys.argv:
        for row in mapping:
            p = out_dir / f"blind_{row['id']}.jpg"
            print(f"===BEGIN {row['id']} {row['category']}")
            print(base64.b64encode(p.read_bytes()).decode())
            print(f"===END {row['id']}")


if __name__ == "__main__":
    main()
