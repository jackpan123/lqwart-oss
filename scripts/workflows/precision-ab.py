#!/usr/bin/env python3
"""精度对照实验执行器(docs/runbooks/qwen-precision-ab.md §4-§5)。

按组分批跑:A(fp8 生产候选) / B(bf16 全精度基准) / C(混合,子集)。
组间只换 161.unet_name + 162.clip_name 两个字段,其余 12 节点逐字不动。

**不产出任何耗时/成本数字** —— A800 是 sm_80 无原生 FP8,与生产 L40S 不同档。

用法: precision_ab.py a|b|c
"""
import json
import pathlib
import subprocess
import sys

PY = "/data/comfy-dev/venv/bin/python"
RUNNER = "/data/comfy-dev/bin/local-run.py"
PROBES = "/data/comfy-dev/probe-set"
OUT_ROOT = "/data/comfy-dev/experiments/precision-ab"
SEED = 42

GROUPS = {
    "a": ("qwen_image_edit_2511_fp8mixed.safetensors", "qwen_2.5_vl_7b_fp8_scaled.safetensors"),
    "b": ("qwen_image_edit_2511_bf16.safetensors", "qwen_2.5_vl_7b.safetensors"),
    "c": ("qwen_image_edit_2511_fp8mixed.safetensors", "qwen_2.5_vl_7b.safetensors"),
}

# (case id, 输入图, 编辑指令, 判据类目)
# 6 张图 × 4 个该图适用的编辑任务 = 24 组
CASES = [
    # 人像:身份保持是 L1 硬失败项
    ("p1-haircolor", "01-portrait-closeup.png", "Change her hair color to platinum blonde. Keep her face and identity unchanged.", "身份保持"),
    ("p2-glasses", "01-portrait-closeup.png", "Add a pair of thin round glasses. Keep her face and identity unchanged.", "身份保持"),
    ("p3-smile", "01-portrait-closeup.png", "Make her smile warmly. Keep her identity and hair unchanged.", "身份保持"),
    ("p4-bg", "01-portrait-closeup.png", "Change the background to a sunlit garden. Keep the person unchanged.", "身份保持"),
    # 招牌:文字保真是 L1 硬失败项
    ("s1-facade", "02-signage-text.png", "Change the red brick wall to a modern glass building facade. Keep the sign and its text exactly as they are.", "文字保真"),
    ("s2-night", "02-signage-text.png", "Make it a rainy night scene with wet reflections. Keep the sign text exactly as it is.", "文字保真"),
    ("s3-wood", "02-signage-text.png", "Change the wall material to weathered wooden planks. Keep the sign text exactly as it is.", "文字保真"),
    ("s4-frame", "02-signage-text.png", "Change the sign frame to dark bronze metal. Keep the text exactly as it is.", "文字保真"),
    # 合影:去物 + 背景重建
    ("g1-remove", "03-group-photo.png", "Remove the person on the far right. Fill in the background naturally.", "去物重建"),
    ("g2-sunset", "03-group-photo.png", "Change the sky to a golden sunset. Keep the people unchanged.", "去物重建"),
    ("g3-removetwo", "03-group-photo.png", "Remove the two people on the right, keep only the leftmost person.", "去物重建"),
    ("g4-jackets", "03-group-photo.png", "Give everyone a red jacket. Keep their faces and poses unchanged.", "去物重建"),
    # 商品:主体保持
    ("m1-marble", "04-product-shot.png", "Replace the background with a marble kitchen countertop. Keep the mug exactly as it is.", "主体保持"),
    ("m2-black", "04-product-shot.png", "Change the mug color to matte black. Keep its shape and position unchanged.", "主体保持"),
    ("m3-coffee", "04-product-shot.png", "Fill the mug with hot coffee and add gentle steam. Keep the mug unchanged.", "主体保持"),
    ("m4-wood", "04-product-shot.png", "Place the mug on a rustic wooden table with warm light. Keep the mug unchanged.", "主体保持"),
    # 风景:结构保持
    ("l1-declouds", "05-landscape-hdr.png", "Remove the clouds from the sky, leave a clear gradient sky.", "结构保持"),
    ("l2-snow", "05-landscape-hdr.png", "Make it a winter scene with snow on the mountains. Keep the terrain shape unchanged.", "结构保持"),
    ("l3-night", "05-landscape-hdr.png", "Turn it into a starry night scene. Keep the mountain silhouette unchanged.", "结构保持"),
    ("l4-rainbow", "05-landscape-hdr.png", "Add a rainbow over the valley. Keep the terrain unchanged.", "结构保持"),
    # 纹理:细节与风格
    ("t1-pixar", "06-fine-texture.png", "Convert this photo into Pixar 3D animated movie style.", "纹理风格"),
    ("t2-clay", "06-fine-texture.png", "Convert into a cute clay figurine, miniature handcrafted claymation style, soft studio lighting.", "纹理风格"),
    ("t3-orange", "06-fine-texture.png", "Change the cat fur to orange tabby. Keep the pose and the blanket unchanged.", "纹理风格"),
    ("t4-blanket", "06-fine-texture.png", "Change the knitted blanket to dark blue velvet. Keep the cat unchanged.", "纹理风格"),
]

# C 组只跑「A/B 最可能拉开差距」的类目:文字与身份(L1 两项)+ 细节纹理
C_SUBSET = {"p1-haircolor", "p3-smile", "s1-facade", "s2-night", "s4-frame",
            "g1-remove", "m2-black", "t3-orange"}


def main() -> None:
    group = (sys.argv[1] if len(sys.argv) > 1 else "").lower()
    if group not in GROUPS:
        print(f"用法: precision_ab.py a|b|c (收到 {group!r})")
        sys.exit(2)
    unet, clip = GROUPS[group]
    cases = [c for c in CASES if group != "c" or c[0] in C_SUBSET]
    out_dir = pathlib.Path(OUT_ROOT) / group
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"=== 组 {group.upper()} ===")
    print(f"    unet: {unet}")
    print(f"    clip: {clip}")
    print(f"    用例: {len(cases)} 条,seed={SEED}\n", flush=True)

    rows = []
    for cid, image, prompt, category in cases:
        rc = subprocess.run(
            [
                PY, RUNNER,
                "--slug", "qwen-image-edit",
                "--image", f"{PROBES}/{image}",
                "--prompt", prompt,
                "--seed", str(SEED),
                "--tag", cid,
                "--out", str(out_dir),
                "--set", f"161.unet_name={unet}",
                "--set", f"162.clip_name={clip}",
            ],
            capture_output=True, text=True,
        )
        ok = rc.returncode == 0
        print(f"  [{'ok ' if ok else 'FAIL'}] {cid:16} {category}", flush=True)
        if not ok:
            print(f"        {rc.stdout.strip()[-200:]} {rc.stderr.strip()[-200:]}")
        rows.append({"id": cid, "image": image, "prompt": prompt,
                     "category": category, "ok": ok})

    index = out_dir / "cases.json"
    index.write_text(
        json.dumps({"group": group, "unet": unet, "clip": clip,
                    "seed": SEED, "cases": rows}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    done = sum(1 for r in rows if r["ok"])
    print(f"\n=== 组 {group.upper()} 完成 {done}/{len(rows)} -> {index} ===")
    sys.exit(0 if done == len(rows) else 1)


if __name__ == "__main__":
    main()
