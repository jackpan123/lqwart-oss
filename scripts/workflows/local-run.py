#!/usr/bin/env python3
"""在一台自有 ComfyUI 上按 manifest 声明跑 workflows/<slug> 的配方。

用途:内网 GPU 上的配方验证、精度对照、能力行探索(docs/runbooks/
internal-a800-comfyui.md)。**不是生产路径** —— 生产走 modal_app.py。

与 modal_app.py 的关键差异是刻意的:那边的参数注入硬编码了 node id
(41/151/149/169/9),这里**读 manifest.yaml 的 inputSchema.node 声明**。
两者若漂移,同一份 input 在两侧会产出不一致的结果,从而把一个静默的
双源风险变成可观察的信号。

产出的任何耗时数字都不得写进 manifest.benchmark —— 见 runbook §4
(A800 是 sm_80 无原生 FP8,与生产 L40S 的 sm_89 不同档)。

用法:
  local-run.py --slug qwen-image-edit --input golden/input.json
  local-run.py --slug qwen-image-edit --input golden/input.json \\
      --set 161.unet_name=qwen_image_edit_2511_bf16.safetensors \\
      --set 162.clip_name=qwen_2.5_vl_7b.safetensors \\
      --tag bf16 --seed 42
"""
from __future__ import annotations

import argparse
import copy
import json
import pathlib
import shutil
import sys
import time
import urllib.parse
import urllib.request
import uuid

DEFAULT_HOST = "http://127.0.0.1:18188"


def die(msg: str) -> None:
    print(f"错误: {msg}", file=sys.stderr)
    sys.exit(1)


def load_manifest(path: pathlib.Path) -> dict:
    try:
        import yaml
    except ImportError:
        die("缺 PyYAML:pip install pyyaml")
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def api_post(host: str, route: str, payload: dict) -> dict:
    req = urllib.request.Request(
        f"{host}{route}",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def api_get(host: str, route: str) -> dict:
    with urllib.request.urlopen(f"{host}{route}", timeout=60) as r:
        return json.loads(r.read())


def set_node_field(graph: dict, addr: str, value) -> None:
    """addr 形如 '151.prompt' —— manifest inputSchema.node 的地址语法。"""
    node_id, _, field = addr.partition(".")
    if not field:
        die(f"节点地址 '{addr}' 缺字段名(应形如 151.prompt)")
    if node_id not in graph:
        die(f"节点 {node_id} 不在 workflow_api.json 中(manifest 与图漂移?)")
    inputs = graph[node_id].setdefault("inputs", {})
    if field not in inputs:
        die(f"节点 {node_id} 无输入位 '{field}'(manifest 与图漂移?)")
    if isinstance(inputs[field], list):
        die(f"节点 {node_id}.{field} 是 link 引用,不是标量位,不可注入")
    inputs[field] = value


def snake(name: str) -> str:
    """imageUrl -> image_url。golden/input.json 与平台传参用 snake_case,
    manifest.inputSchema 用 camelCase —— 两边都要认。"""
    out = []
    for ch in name:
        if ch.isupper():
            out.append("_")
            out.append(ch.lower())
        else:
            out.append(ch)
    return "".join(out)


def pick_param(params: dict, key: str):
    """按 camelCase / snake_case 两种写法取值。"""
    for candidate in (key, snake(key)):
        if candidate in params and params[candidate] is not None:
            return params[candidate]
    return None


def resolve_image(params: dict, key: str, input_path: pathlib.Path, cli_image):
    """定位输入图。优先级:--image > input JSON 的 image_b64_file(相对 JSON
    目录)> 同名 URL/路径 > 同目录 input.png。

    对应 modal_app.py 的 fetch_input_image():冒烟走内联 b64,生产走 URL,
    本机验证一律用本地文件 —— 三者最终都落到 ComfyUI 的 input 目录。"""
    if cli_image:
        return pathlib.Path(cli_image)
    base = input_path.parent if input_path else pathlib.Path(".")
    ref = params.get("image_b64_file") or pick_param(params, key)
    if isinstance(ref, str) and ref:
        if ref.startswith(("http://", "https://")):
            die(f"本机验证不走 URL 下载,请用 --image 指定本地文件(收到 {ref})")
        candidate = pathlib.Path(ref)
        return candidate if candidate.is_absolute() else base / candidate
    return base / "input.png"


def stage_image(src: pathlib.Path, comfy_root: pathlib.Path, client_id: str) -> str:
    """把输入图放进 ComfyUI 的 input 目录,返回它认得的文件名。

    对应 modal_app.py 的 fetch_input_image():manifest 声明 imageUrl 落在
    41.image,写进去的是**本地文件名**而非 URL。"""
    if not src.exists():
        die(f"输入图不存在: {src}")
    dest_dir = comfy_root / "input"
    dest_dir.mkdir(parents=True, exist_ok=True)
    name = f"{client_id}_{src.name}"
    shutil.copy(src, dest_dir / name)
    return name


def collect_outputs(host: str, history: dict, out_dir: pathlib.Path, tag: str) -> list:
    saved = []
    for node_id, node_out in (history.get("outputs") or {}).items():
        for idx, img in enumerate(node_out.get("images") or []):
            qs = urllib.parse.urlencode(
                {
                    "filename": img["filename"],
                    "subfolder": img.get("subfolder", ""),
                    "type": img.get("type", "output"),
                }
            )
            with urllib.request.urlopen(f"{host}/view?{qs}", timeout=120) as r:
                blob = r.read()
            suffix = pathlib.Path(img["filename"]).suffix or ".png"
            dest = out_dir / f"{tag}_{node_id}_{idx}{suffix}"
            dest.write_bytes(blob)
            saved.append(dest)
    return saved


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--slug", required=True)
    ap.add_argument(
        "--workflows-root",
        default="/data/comfy-dev/workflows",
        help="workflows/ 资产目录(仓库同名目录的副本)",
    )
    ap.add_argument(
        "--comfy-root", default="/data/comfy-dev/ComfyUI", help="ComfyUI 安装根"
    )
    ap.add_argument("--host", default=DEFAULT_HOST)
    ap.add_argument("--input", help="输入 JSON(如 golden/input.json),相对 slug 目录")
    ap.add_argument("--image", help="输入图路径;省略则用 input JSON 同目录的 input.png")
    ap.add_argument("--prompt", help="覆盖 input JSON 里的 prompt")
    ap.add_argument("--seed", type=int, help="覆盖 seed")
    ap.add_argument(
        "--set",
        action="append",
        default=[],
        dest="overrides",
        metavar="NODE.FIELD=VALUE",
        help="直接覆盖图上任意标量位(精度对照换权重用),可重复",
    )
    ap.add_argument("--tag", default="run", help="产物文件名前缀")
    ap.add_argument("--out", default="/data/comfy-dev/experiments/adhoc")
    ap.add_argument("--timeout", type=int, default=900)
    args = ap.parse_args()

    slug_dir = pathlib.Path(args.workflows_root) / args.slug
    manifest = load_manifest(slug_dir / "manifest.yaml")
    graph = json.loads((slug_dir / "workflow_api.json").read_text(encoding="utf-8"))
    graph = copy.deepcopy(graph)
    comfy_root = pathlib.Path(args.comfy_root)
    client_id = uuid.uuid4().hex[:8]

    params = {}
    input_path = None
    if args.input:
        input_path = slug_dir / args.input
        raw = json.loads(input_path.read_text(encoding="utf-8"))
        # golden/input.json 形如 {slug, input:{...}};也容忍参数直接放顶层
        params = raw.get("input") if isinstance(raw.get("input"), dict) else raw
    if args.prompt is not None:
        params["prompt"] = args.prompt
    if args.seed is not None:
        params["seed"] = args.seed

    # 按 manifest 的 inputSchema 声明注入 —— 这是与 modal_app.py 的互校验点
    schema = manifest.get("inputSchema") or {}
    for key, spec in schema.items():
        is_image = spec.get("type") == "image-url"
        value = pick_param(params, key)
        if value is None and not is_image:
            if spec.get("required"):
                die(f"缺必填输入 '{key}'")
            continue
        if is_image:
            img_path = resolve_image(params, key, input_path, args.image)
            value = stage_image(img_path, comfy_root, client_id)
            print(f"  输入图 {img_path.name} -> ComfyUI input/{value}")
        addrs = spec.get("node") or []
        for addr in addrs if isinstance(addrs, list) else [addrs]:
            set_node_field(graph, addr, value)
            print(f"  {key} -> {addr}")

    # 图级覆盖(不经 manifest,精度对照换权重专用)
    for item in args.overrides:
        addr, _, raw = item.partition("=")
        if not raw:
            die(f"--set 需形如 NODE.FIELD=VALUE,收到 '{item}'")
        try:
            value = json.loads(raw)  # 数字/布尔按字面量,其余当字符串
        except json.JSONDecodeError:
            value = raw
        set_node_field(graph, addr, value)
        print(f"  [override] {addr} = {value}")

    out_dir = pathlib.Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    started = time.time()
    resp = api_post(args.host, "/prompt", {"prompt": graph, "client_id": client_id})
    prompt_id = resp.get("prompt_id")
    if not prompt_id:
        die(f"提交被拒: {resp}")
    print(f"  prompt_id={prompt_id}")

    history = None
    while time.time() - started < args.timeout:
        time.sleep(2)
        hist = api_get(args.host, f"/history/{prompt_id}")
        if prompt_id in hist:
            history = hist[prompt_id]
            status = (history.get("status") or {}).get("status_str")
            if status == "error" or history.get("outputs"):
                break
    if history is None:
        die(f"超时 {args.timeout}s 未出结果")

    status = history.get("status") or {}
    if status.get("status_str") == "error":
        for msg in status.get("messages") or []:
            print(f"  {msg}", file=sys.stderr)
        die("执行失败")

    elapsed = time.time() - started
    saved = collect_outputs(args.host, history, out_dir, args.tag)
    if not saved:
        die("无产物(图跑完但没有 SaveImage 输出?)")
    for p in saved:
        print(f"  产物 {p} ({p.stat().st_size // 1024}KB)")
    # 计时仅供本机排障;不得进 manifest.benchmark(见模块头注)
    print(f"  用时 {elapsed:.1f}s [本机参考值,非生产基准]")


if __name__ == "__main__":
    main()
