"""Modal ComfyUI app — slug `sdxl-t2i`(蓝图 09-03 B.1 app-per-slug)。

对平台的 HTTP 契约(src/extensions/ai/modal/client.ts 的服务端):
  POST /v1/jobs {slug, input{prompt, negative_prompt?, seed?}} -> 202 {call_id}
  GET  /v1/jobs/{call_id}                  -> {status, outputs?, timings?, error?}
  GET  /v1/jobs/{call_id}/content?index=n  -> 产物 bytes
全部端点在 Modal proxy auth 之后(Modal-Key/Modal-Secret 双头,dashboard
的 Proxy Auth Token);提交即 .spawn() 返回 call_id,绝不同步等 GPU 冷启
(蓝图 05-13 B.4①);轮询/取件是 CPU 函数,不点燃 GPU。

模式参照 modal-examples@c7c0e3f9ac comfyapp.py(官方 ComfyUI 示例最后
版本,2026-03 删档):comfy-cli 装机、HF 权重入 Volume + symlink、
`comfy launch --background`、按 filename_prefix 收产物、探活防挂死。

部署:modal deploy workflows/sdxl-t2i/modal_app.py
开发(导出 API 格式/调参):modal serve 同文件,访问 ui 端点。
"""

import json
import pathlib
import subprocess
import time
import uuid

import modal

APP_NAME = "comfy-sdxl-t2i"
SLUG = "sdxl-t2i"
PORT = 8188

# 版本 pin(2026-08-07 核验:comfy-cli PyPI latest / ComfyUI tags)。
COMFY_CLI_VERSION = "1.15.0"
COMFYUI_VERSION = "0.30.2"

# manifest.yaml dependencies.models 的执行侧镜像(revision pin 同源)。
BASE_REPO = "stabilityai/stable-diffusion-xl-base-1.0"
BASE_REVISION = "462165984030d82259a11f4367a4eed129e94a7b"
BASE_FILE = "sd_xl_base_1.0.safetensors"
REFINER_REPO = "stabilityai/stable-diffusion-xl-refiner-1.0"
REFINER_REVISION = "5d4cfe854c9a9a87939ff3653551c2b3c99a4356"
REFINER_FILE = "sd_xl_refiner_1.0.safetensors"

vol = modal.Volume.from_name("hf-hub-cache", create_if_missing=True)


def hf_download() -> None:
    """构建期跑一次:权重进 Volume(重建镜像不重下 13GB),symlink 进
    ComfyUI checkpoints 目录(symlink 本身固化在镜像层,目标在 Volume)。"""
    from huggingface_hub import hf_hub_download

    for repo, revision, filename in (
        (BASE_REPO, BASE_REVISION, BASE_FILE),
        (REFINER_REPO, REFINER_REVISION, REFINER_FILE),
    ):
        local = hf_hub_download(
            repo_id=repo,
            filename=filename,
            revision=revision,
            cache_dir="/cache",
        )
        subprocess.run(
            f"ln -sf {local} /root/comfy/ComfyUI/models/checkpoints/{filename}",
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
    .run_function(hf_download, volumes={"/cache": vol}, timeout=3600)
    .add_local_file(
        pathlib.Path(__file__).parent / "workflow_api.json",
        "/root/workflow_api.json",
    )
)

app = modal.App(name=APP_NAME, image=image)

with image.imports():
    import fastapi


@app.cls(
    gpu="L4",  # manifest.runtime.gpu;24GB 装 base+refiner 双模型
    volumes={"/cache": vol},
    timeout=600,  # manifest.runtime.timeoutSeconds ≤ job deadline 10min
    scaledown_window=300,
    max_containers=2,  # runaway 上闸
)
@modal.concurrent(max_inputs=1)  # PoC:单容器单飞,度量干净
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
        import urllib.request

        try:
            urllib.request.urlopen(
                urllib.request.Request(f"http://127.0.0.1:{PORT}/system_stats"),
                timeout=5,
            )
        except (socket.timeout, urllib.error.URLError) as exc:
            modal.experimental.stop_fetching_inputs()
            raise Exception("ComfyUI server unhealthy; container stops taking inputs") from exc

    @modal.method()
    def run_workflow(self, params: dict) -> dict:
        run_start_ts = time.time()
        self.poll_server_health()

        prompt = params.get("prompt")
        if not isinstance(prompt, str) or not prompt.strip():
            raise ValueError("input.prompt is required")

        workflow = json.loads(
            pathlib.Path("/root/workflow_api.json").read_text()
        )
        # 参数写入 = manifest.inputSchema 的节点寻址(base+refiner 双编码
        # 器,prompt/negative 各写两处;seed 只进 base KSampler)。
        workflow["6"]["inputs"]["text"] = prompt
        workflow["15"]["inputs"]["text"] = prompt
        negative = params.get("negative_prompt")
        if isinstance(negative, str) and negative:
            workflow["7"]["inputs"]["text"] = negative
            workflow["16"]["inputs"]["text"] = negative
        seed = params.get("seed")
        if isinstance(seed, (int, float)):
            workflow["10"]["inputs"]["noise_seed"] = int(seed)

        # 产物定位:SaveImage filename_prefix 打唯一票根(官方示例同款)。
        client_id = uuid.uuid4().hex
        workflow["19"]["inputs"]["filename_prefix"] = client_id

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
            raise fastapi.HTTPException(
                422, f"this app serves slug '{SLUG}' only"
            )
        params = body.get("input") or {}
        prompt = params.get("prompt")
        if not isinstance(prompt, str) or not prompt.strip():
            raise fastapi.HTTPException(422, "input.prompt is required")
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


@app.function(gpu="L4", volumes={"/cache": vol}, max_containers=1)
@modal.concurrent(max_inputs=10)
@modal.web_server(PORT, startup_timeout=120, requires_proxy_auth=True)
def ui() -> None:
    """开发辅助(仅 modal serve 时用):交互 ComfyUI —— 加载
    workflow.json 调参、Export (API) 再生成 workflow_api.json。
    同样锁在 proxy auth 后:deploy 形态下这是一个公网可达的 GPU 端点,
    裸奔=任何人可点燃 L4(部署冒烟实测:一次匿名 GET 即触发冷启)。
    浏览器访问带不了鉴权头,交互调参用 modal serve 的临时 URL 即可。"""
    subprocess.Popen(
        f"comfy launch -- --listen 0.0.0.0 --port {PORT}", shell=True
    )
