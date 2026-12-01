"""Modal ComfyUI app — slug `qwen-image-edit`(W4 首个正式上架自建批)。

对平台的 HTTP 契约(src/extensions/ai/modal/client.ts 的服务端,与
sdxl-t2i PoC 同构):
  POST /v1/jobs {slug, input{prompt, image_url|image_b64, negative_prompt?, seed?}}
       -> 202 {call_id}
  GET  /v1/jobs/{call_id}                  -> {status, outputs?, timings?, error?}
  GET  /v1/jobs/{call_id}/content?index=n  -> 产物 bytes
全部端点在 Modal proxy auth 之后;提交即 .spawn(),绝不同步等 GPU 冷启
(蓝图 05-13 B.4①)。

编辑模型新增:输入图通道 —— input.image_url(生产,平台传 R2 URL)或
input.image_b64(冒烟/测试内联),GPU 函数内落到 ComfyUI input 目录后把
文件名写 LoadImage(节点 41),与 manifest.inputSchema.imageUrl 的落点
声明一致。

权重(manifest.dependencies pin 的执行侧镜像,fp8 组合 ~31GB → L40S):
  diffusion_models/ qwen_image_edit_2511_fp8mixed(20.5GB)
  text_encoders/    qwen_2.5_vl_7b_fp8_scaled(9.4GB)
  vae/              qwen_image_vae(254MB)
  loras/            Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16(850MB)

部署:modal deploy workflows/qwen-image-edit/modal_app.py
"""

import base64
import json
import os
import pathlib
import subprocess
import time
import urllib.request
import uuid

import modal

APP_NAME = "comfy-qwen-image-edit"
SLUG = "qwen-image-edit"
PORT = 8188

# 生产定档 = manifest.runtime.gpu(L40S)。MODAL_GPU_OVERRIDE 是部署机
# env 的实测调参口(05-14 档位对照 / 付费档未开通时 L4 offload 验证管线),
# 生产部署不得设置。
GPU = os.environ.get("MODAL_GPU_OVERRIDE", "L40S")

# 版本 pin(与 sdxl-t2i PoC 同源;TextEncodeQwenImageEditPlus 为 0.30.2 内建)。
COMFY_CLI_VERSION = "1.15.0"
COMFYUI_VERSION = "0.30.2"

# manifest.yaml dependencies.models 的执行侧镜像(revision pin 同源)。
# (repo, revision, repo 内路径, ComfyUI models/ 子目录)
WEIGHTS = (
    (
        "Comfy-Org/Qwen-Image-Edit_ComfyUI",
        "e9e85de74a8f48c1e3e2656617626348675a2f21",
        "split_files/diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors",
        "diffusion_models",
    ),
    (
        "Comfy-Org/Qwen-Image_ComfyUI",
        "46839d338df81ce625d5fae27d7e370314c0fbc9",
        "split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors",
        "text_encoders",
    ),
    (
        "Comfy-Org/Qwen-Image_ComfyUI",
        "46839d338df81ce625d5fae27d7e370314c0fbc9",
        "split_files/vae/qwen_image_vae.safetensors",
        "vae",
    ),
    (
        "lightx2v/Qwen-Image-Edit-2511-Lightning",
        "d74eba145674fd7e31b949324e148e21e7118abd",
        "Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors",
        "loras",
    ),
)

vol = modal.Volume.from_name("hf-hub-cache", create_if_missing=True)


def hf_download() -> None:
    """构建期跑一次:权重进共享 Volume(hf-hub-cache 与其他 slug 共享,
    重建镜像不重下 31GB),symlink 进 ComfyUI 对应 models 子目录。"""
    from huggingface_hub import hf_hub_download

    for repo, revision, repo_path, target_dir in WEIGHTS:
        local = hf_hub_download(
            repo_id=repo,
            filename=repo_path,
            revision=revision,
            cache_dir="/cache",
        )
        basename = pathlib.Path(repo_path).name
        subprocess.run(
            f"ln -sf {local} /root/comfy/ComfyUI/models/{target_dir}/{basename}",
            shell=True,
            check=True,
        )


image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git")
    .pip_install(
        f"comfy-cli=={COMFY_CLI_VERSION}",
        "fastapi[standard]",
        "huggingface-hub",
    )
    .run_commands(
        f"comfy --skip-prompt install --fast-deps --nvidia --version {COMFYUI_VERSION}"
    )
    .env({"HF_XET_HIGH_PERFORMANCE": "1"})
    .run_function(hf_download, volumes={"/cache": vol}, timeout=7200)
    .add_local_file(
        pathlib.Path(__file__).parent / "workflow_api.json",
        "/root/workflow_api.json",
    )
)

app = modal.App(name=APP_NAME, image=image)

with image.imports():
    import fastapi


def _validate_input(params: dict) -> None:
    """提交面与 GPU 函数共用的入参校验(invalid 尽早拒,不点燃 GPU)。"""
    prompt = params.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("input.prompt is required")
    image_url = params.get("image_url")
    image_b64 = params.get("image_b64")
    if not image_url and not image_b64:
        raise ValueError("input.image_url or input.image_b64 is required")
    if image_url and not str(image_url).startswith(("http://", "https://")):
        raise ValueError("input.image_url must be http(s)")


@app.cls(
    gpu=GPU,  # 生产定档 L40S(48GB 装 fp8 组合 ~31GB);override 仅实测
    volumes={"/cache": vol},
    timeout=600,  # manifest.runtime.timeoutSeconds ≤ job deadline 10min
    scaledown_window=300,
    max_containers=2,  # manifest.runtime.maxContainers(首发上闸)
)
@modal.concurrent(max_inputs=1)  # 基线单飞,度量干净;并发调参归门禁实测
class ComfyService:
    @modal.enter()
    def launch_comfy_background(self) -> None:
        self.enter_ts = time.time()
        subprocess.run(
            f"comfy launch --background -- --port {PORT}",
            shell=True,
            check=True,
        )

    def poll_server_health(self) -> None:
        """官方防挂死模式:探活失败即停止接单,让排队输入去健康容器重试。"""
        import socket
        import urllib.error

        try:
            urllib.request.urlopen(
                urllib.request.Request(f"http://127.0.0.1:{PORT}/system_stats"),
                timeout=5,
            )
        except (socket.timeout, urllib.error.URLError) as exc:
            modal.experimental.stop_fetching_inputs()
            raise Exception(
                "ComfyUI server unhealthy; container stops taking inputs"
            ) from exc

    def fetch_input_image(self, params: dict, client_id: str) -> str:
        """输入图落 ComfyUI input 目录,返回文件名(LoadImage 值)。
        失败抛 ValueError → 平台侧归 invalid(用户可修复),不重试冤枉 GPU。"""
        input_dir = pathlib.Path("/root/comfy/ComfyUI/input")
        input_dir.mkdir(parents=True, exist_ok=True)
        filename = f"{client_id}_in.png"
        target = input_dir / filename

        image_b64 = params.get("image_b64")
        if image_b64:
            try:
                target.write_bytes(base64.b64decode(image_b64))
            except Exception as exc:
                raise ValueError(f"input.image_b64 is not valid base64: {exc}") from exc
            return filename

        image_url = str(params.get("image_url"))
        try:
            with urllib.request.urlopen(image_url, timeout=30) as resp:
                data = resp.read(64 * 1024 * 1024)  # 64MB 上闸
            target.write_bytes(data)
        except Exception as exc:
            raise ValueError(f"failed to fetch input.image_url: {exc}") from exc
        return filename

    @modal.method()
    def run_workflow(self, params: dict) -> dict:
        run_start_ts = time.time()
        self.poll_server_health()
        _validate_input(params)

        client_id = uuid.uuid4().hex
        input_filename = self.fetch_input_image(params, client_id)

        workflow = json.loads(pathlib.Path("/root/workflow_api.json").read_text())
        # 参数写入 = manifest.inputSchema 的节点寻址。
        workflow["41"]["inputs"]["image"] = input_filename
        workflow["151"]["inputs"]["prompt"] = params["prompt"]
        negative = params.get("negative_prompt")
        if isinstance(negative, str):
            workflow["149"]["inputs"]["prompt"] = negative
        seed = params.get("seed")
        if isinstance(seed, (int, float)):
            workflow["169"]["inputs"]["seed"] = int(seed)

        workflow["9"]["inputs"]["filename_prefix"] = client_id

        patched = pathlib.Path(f"/tmp/{client_id}.json")
        patched.write_text(json.dumps(workflow))
        subprocess.run(
            f"comfy run --workflow {patched} --wait --timeout 540 --verbose",
            shell=True,
            check=True,
        )

        output_dir = pathlib.Path("/root/comfy/ComfyUI/output")
        images = []
        for path in sorted(output_dir.iterdir()):
            if path.name.startswith(client_id):
                images.append(
                    {"bytes": path.read_bytes(), "content_type": "image/png"}
                )
        if not images:
            raise RuntimeError("workflow completed but produced no outputs")
        done_ts = time.time()
        return {
            "images": images,
            "timings": {
                "enter_ts": self.enter_ts,
                "run_start_ts": run_start_ts,
                "done_ts": done_ts,
                "run_seconds": round(done_ts - run_start_ts, 3),
            },
        }


@app.function()  # CPU-only:提交/轮询/取件不点燃 GPU
@modal.asgi_app(requires_proxy_auth=True)
def api():
    web = fastapi.FastAPI(title=APP_NAME)

    def get_call(call_id: str) -> modal.FunctionCall:
        try:
            return modal.FunctionCall.from_id(call_id)
        except Exception as exc:
            raise fastapi.HTTPException(404, f"unknown call_id: {exc}") from exc

    @web.post("/v1/jobs", status_code=202)
    def submit(body: dict) -> dict:
        if body.get("slug") != SLUG:
            raise fastapi.HTTPException(422, f"this app serves slug '{SLUG}' only")
        params = body.get("input") or {}
        try:
            _validate_input(params)
        except ValueError as exc:
            raise fastapi.HTTPException(422, str(exc)) from exc
        call = ComfyService().run_workflow.spawn(params)
        return {"call_id": call.object_id}

    @web.get("/v1/jobs/{call_id}")
    def status(call_id: str) -> dict:
        call = get_call(call_id)
        try:
            result = call.get(timeout=0)
        except TimeoutError:
            return {"status": "pending"}
        except modal.exception.FunctionTimeoutError:
            return {
                "status": "failed",
                "error": {"kind": "transient", "message": "gpu function timed out"},
            }
        except Exception as exc:  # 用户函数异常经 get 重抛
            kind = "invalid" if isinstance(exc, ValueError) else "transient"
            return {
                "status": "failed",
                "error": {"kind": kind, "message": str(exc)[:300]},
            }
        return {
            "status": "completed",
            "outputs": [
                {"index": i, "content_type": img["content_type"]}
                for i, img in enumerate(result["images"])
            ],
            "timings": result.get("timings"),
        }

    @web.get("/v1/jobs/{call_id}/content")
    def content(call_id: str, index: int = 0) -> fastapi.Response:
        call = get_call(call_id)
        try:
            result = call.get(timeout=0)
        except TimeoutError:
            raise fastapi.HTTPException(404, "result not ready")
        except Exception as exc:
            raise fastapi.HTTPException(404, f"no content: {str(exc)[:200]}")
        images = result["images"]
        if not (0 <= index < len(images)):
            raise fastapi.HTTPException(404, f"index {index} out of range")
        return fastapi.Response(
            content=images[index]["bytes"],
            media_type=images[index]["content_type"],
        )

    return web


@app.function(gpu=GPU, volumes={"/cache": vol}, max_containers=1)
@modal.concurrent(max_inputs=10)
@modal.web_server(PORT, startup_timeout=120, requires_proxy_auth=True)
def ui() -> None:
    """开发辅助(仅 modal serve 时用):交互 ComfyUI 调参/导出 API 格式。
    deploy 形态同样锁 proxy auth:裸奔 = 任何人可点燃 L40S。"""
    subprocess.Popen(
        f"comfy launch -- --listen 0.0.0.0 --port {PORT}", shell=True
    )
