#!/usr/bin/env python3
"""A/B 产物差异排序(qwen-precision-ab.md §5.3 的 L2 层)。

**这不是质量指标** —— A 与 B 用不同精度的权重,本来就该有像素差异,
差异大不等于差。它的唯一用途是**排序与异常检测**:把差异显著高于同组
中位数的样本拎出来,让人优先去看。判定仍以 L1/L3 为准。

只用 numpy(torch 已带),不引 lpips/clip —— 那些要额外装包,而本层的
目的只是排序,不需要感知度量的精确性。

用法: diff_ab.py [组1] [组2]   默认 a b
"""
import json
import pathlib
import sys

import numpy as np
from PIL import Image

ROOT = pathlib.Path("/data/comfy-dev/experiments/precision-ab")


def load(group, cid):
    hits = sorted((ROOT / group).glob(f"{cid}_*.png"))
    if not hits:
        return None
    im = Image.open(hits[0]).convert("RGB").resize((512, 512), Image.LANCZOS)
    return np.asarray(im, dtype=np.float64) / 255.0


def gray(arr):
    return arr @ np.array([0.299, 0.587, 0.114])


def ssim_global(a, b):
    """全局 SSIM(非滑窗版)。够用于排序,不用于绝对判定。"""
    ga, gb = gray(a), gray(b)
    mu_a, mu_b = ga.mean(), gb.mean()
    va, vb = ga.var(), gb.var()
    cov = ((ga - mu_a) * (gb - mu_b)).mean()
    c1, c2 = 0.01**2, 0.03**2
    return ((2 * mu_a * mu_b + c1) * (2 * cov + c2)) / (
        (mu_a**2 + mu_b**2 + c1) * (va + vb + c2)
    )


def main() -> None:
    g1 = sys.argv[1] if len(sys.argv) > 1 else "a"
    g2 = sys.argv[2] if len(sys.argv) > 2 else "b"
    cases = json.loads((ROOT / g1 / "cases.json").read_text(encoding="utf-8"))["cases"]

    rows = []
    for case in cases:
        a, b = load(g1, case["id"]), load(g2, case["id"])
        if a is None or b is None:
            continue
        rmse = float(np.sqrt(((a - b) ** 2).mean()))
        ssim = float(ssim_global(a, b))
        # 均值色偏:抓「整体被改了颜色」这类失效(如 ghibli 那次毛色漂移)
        shift = float(np.abs(a.mean(axis=(0, 1)) - b.mean(axis=(0, 1))).max())
        rows.append({"id": case["id"], "category": case["category"],
                     "rmse": round(rmse, 4), "ssim": round(ssim, 4),
                     "colorShift": round(shift, 4)})

    if not rows:
        print("没有可比对的样本对")
        sys.exit(1)

    med = float(np.median([r["rmse"] for r in rows]))
    for r in rows:
        r["rmseVsMedian"] = round(r["rmse"] / med, 2) if med else None
        r["outlier"] = bool(r["rmseVsMedian"] and r["rmseVsMedian"] >= 1.5)

    rows.sort(key=lambda r: -r["rmse"])
    print(f"{g1.upper()} vs {g2.upper()}  共 {len(rows)} 对,RMSE 中位数 {med:.4f}\n")
    print(f"{'case':16} {'类目':10} {'RMSE':>7} {'×中位':>6} {'SSIM':>7} {'色偏':>7}  标记")
    for r in rows:
        flag = "← 重点看" if r["outlier"] else ""
        print(f"{r['id']:16} {r['category']:10} {r['rmse']:7.4f} "
              f"{r['rmseVsMedian']:6.2f} {r['ssim']:7.4f} {r['colorShift']:7.4f}  {flag}")

    out = ROOT / f"diff_{g1}_{g2}.json"
    out.write_text(json.dumps({"pair": [g1, g2], "rmseMedian": med, "rows": rows},
                              ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n-> {out}")


if __name__ == "__main__":
    main()
