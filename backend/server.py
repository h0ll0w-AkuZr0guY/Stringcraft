"""Loopback-only, same-origin local compute host with cancellable subprocess jobs."""

from __future__ import annotations
import zipfile, wave
import argparse
import asyncio
from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
import webbrowser
import socket
import hashlib
import re

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile, Body
from backend.assets import AudioAssets
from backend.bundles import export_bundle, import_bundle, MAX_EXPANDED
from backend.workspace import runtime_workspace, managed_path, use_local_temporary_files
from starlette.background import BackgroundTask
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
import uvicorn

ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
WORKSPACE = runtime_workspace()
USER_ROOT = Path(
    os.environ.get(
        "STRINGCRAFT_DATA",
        WORKSPACE / "data" if WORKSPACE else
        Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Stringcraft",
    )
)
PLUGIN_ROOT = Path(
    os.environ.get(
        "STRINGCRAFT_PLUGIN_DIR",
        WORKSPACE / "runtime" if WORKSPACE else
        Path(sys.executable).parent / "runtime_plugins"
        if getattr(sys, "frozen", False)
        else ROOT / "runtime_plugins",
    )
)
if WORKSPACE:
    USER_ROOT = managed_path(WORKSPACE, USER_ROOT)
    PLUGIN_ROOT = managed_path(WORKSPACE, PLUGIN_ROOT)
    use_local_temporary_files(USER_ROOT / "tmp")
    tempfile.tempdir = str(USER_ROOT / "tmp")
RUNTIME = USER_ROOT / "jobs"
TOKEN = secrets.token_urlsafe(32)
DESKTOP_KEY = os.environ.pop("STRINGCRAFT_DESKTOP_KEY", "")
MAX_BYTES = 200 * 1024 * 1024
JOBS: dict[str, dict] = {}
PROCESSES: dict[str, asyncio.subprocess.Process] = {}
TASKS: set[asyncio.Task] = set()
ENGINE = {"status": "checking", "ready": False}
SWITCHING_RUNTIME = False
PIPELINE_VERSION = "audio-harmony-0.5.2-evidence"
ASSETS = AudioAssets(USER_ROOT / "assets")


def engine_probe():
    if not plugin_python().is_file():
        return {
            "status": "missing",
            "ready": False,
            "message": "完整本地模型环境未安装",
        }
    if not ffmpeg():
        return {
            "status": "error",
            "ready": False,
            "message": "本地环境缺少 FFmpeg，请检查运行环境后重试。",
        }
    env = model_environment()
    env.update(
        PYTHONNOUSERSITE="1",
        PYTHONIOENCODING="utf-8",
        TORCH_HOME=str(PLUGIN_ROOT / "local-separation/models/torch"),
    )
    try:
        process = subprocess.run(
            [
                str(plugin_python()),
                "-s",
                str(ROOT / "plugins/audio-harmony/pipeline.py"),
                "probe",
                str(PLUGIN_ROOT / "local-separation/models"),
            ],
            env=env,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
        if process.returncode:
            raise RuntimeError(f"probe exit {process.returncode}: {process.stderr[-2000:]}")
        data = json.loads(process.stdout.strip().splitlines()[-1])
        if not data.get("ready"):
            raise ValueError("probe did not report ready")
        digest = hashlib.sha256()
        for path in sorted((ROOT / "plugins/audio-harmony").rglob("*.py")):
            digest.update(path.relative_to(ROOT).as_posix().encode())
            digest.update(path.read_bytes())
        data["pluginSha256"] = digest.hexdigest()
        try:
            (USER_ROOT / "model-probe.log").unlink(missing_ok=True)
        except OSError:
            pass
        return {**data, "status": "ready", "message": "本地模型与执行设备已检查"}
    except Exception as error:
        try:
            (USER_ROOT / "model-probe.log").write_text(str(error), encoding="utf-8")
        except OSError:
            pass
        return {
            "status": "error",
            "ready": False,
            "message": "本地模型检查失败，请查看环境完整性；未切换为浏览器冒充增强。",
        }


def build_info() -> dict:
    try:
        value = json.loads(
            (ROOT / "dist" / "build-info.json").read_text(encoding="utf-8")
        )
        return {key: value[key] for key in ("appVersion", "buildSha", "builtAt")}
    except (OSError, ValueError, KeyError):
        return {"appVersion": "development", "buildSha": "local", "builtAt": ""}


def plugin_python() -> Path:
    override = os.environ.get("STRINGCRAFT_NEURAL_PYTHON")
    if override:
        return Path(override)
    return (
        PLUGIN_ROOT
        / "local-separation"
        / "python"
        / ("python.exe" if os.name == "nt" else "bin/python3")
    )


def ffmpeg() -> str | None:
    bundled = (
        PLUGIN_ROOT
        / "local-separation"
        / "bin"
        / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    )
    return str(bundled) if bundled.is_file() else shutil.which("ffmpeg")


def model_environment():
    env = os.environ.copy()
    for key in ("PYTHONPATH", "PYTHONHOME"):
        env.pop(key, None)
    return env


async def kill(process):
    if process.returncode is not None:
        return
    if os.name == "nt":
        killer = await asyncio.create_subprocess_exec(
            "taskkill",
            "/PID",
            str(process.pid),
            "/T",
            "/F",
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        await killer.wait()
    else:
        import signal

        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    await process.wait()


@asynccontextmanager
async def lifespan(app):
    RUNTIME.mkdir(parents=True, exist_ok=True)
    # Only old, server-owned UUID job directories are eligible for cleanup.
    import re

    for path in RUNTIME.iterdir():
        if (
            re.fullmatch(r"[a-f0-9]{32}", path.name)
            and path.is_dir()
            and not path.is_symlink()
            and time.time() - path.stat().st_mtime > 86400
        ):
            shutil.rmtree(path)
        elif (
            path.is_dir()
            and (path / "cache.json").is_file()
            and (path / "result.json").is_file()
        ):
            try:
                meta = json.loads((path / "cache.json").read_text(encoding="utf-8"))
                if meta.get("pipeline") == PIPELINE_VERSION and len(JOBS) < 100:
                    JOBS[path.name] = {
                        "id": path.name,
                        "status": "completed",
                        "progress": 1,
                        "message": "复用本地分离结果",
                        "cacheKey": meta["cacheKey"],
                        "result": json.loads(
                            (path / "result.json").read_text(encoding="utf-8")
                        ),
                    }
            except (ValueError, KeyError, OSError):
                pass

    probe_task = asyncio.create_task(refresh_engine())
    yield
    probe_task.cancel()
    await asyncio.gather(
        *(kill(p) for p in list(PROCESSES.values())), return_exceptions=True
    )
    for task in TASKS:
        task.cancel()


app = FastAPI(title="Stringcraft local compute", version="1.0.0", lifespan=lifespan)


async def refresh_engine():
    global ENGINE
    ENGINE = await asyncio.to_thread(engine_probe)


@app.middleware("http")
async def guard(request: Request, call_next):
    if request.url.hostname not in ("localhost", "127.0.0.1", "testserver"):
        return JSONResponse({"detail": "Loopback host required"}, status_code=403)
    if DESKTOP_KEY and not secrets.compare_digest(
        request.headers.get("x-stringcraft-desktop", ""), DESKTOP_KEY
    ):
        return JSONResponse({"detail": "Desktop window required"}, status_code=403,
                            headers={"Cache-Control": "no-store"})
    origin = request.headers.get("origin")
    if origin and origin != f"{request.url.scheme}://{request.headers.get('host')}":
        return JSONResponse({"detail": "Same-origin request required"}, status_code=403)
    if request.url.path.startswith("/api/v1/") and request.url.path not in (
        "/api/v1/session",
        "/api/v1/capabilities",
    ):
        if not secrets.compare_digest(
            request.headers.get("authorization", ""), "Bearer " + TOKEN
        ):
            return JSONResponse({"detail": "Invalid local session"}, status_code=401)
    if SWITCHING_RUNTIME and request.method == "POST" and request.url.path.startswith("/api/v1/jobs"):
        return JSONResponse({"detail": "正在切换音乐运行环境，请稍后重试。"}, status_code=409)
    response = await call_next(request)
    path = request.url.path
    if (path.startswith("/api/") or path in ("/", "/index.html", "/build-info.json")
        or path.endswith(("/catalog.json", "/manifest.json", "/provenance.json"))
        or response.status_code >= 400):
        response.headers["Cache-Control"] = "no-store"
    if DESKTOP_KEY and request.url.path == "/api/v1/capabilities":
        response.headers["X-Stringcraft-Desktop-Ready"] = hashlib.sha256(
            DESKTOP_KEY.encode()
        ).hexdigest()
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.get("/api/v1/session")
def session():
    return {"token": TOKEN, "sdk": 1}


@app.get("/api/v1/capabilities")
def capabilities():
    python = plugin_python()
    return {
        "sdk": 1,
        "local": True,
        **build_info(),
        "engine": ENGINE,
        "plugin": {
            "id": "local-separation",
            "installed": python.is_file(),
            "ffmpeg": bool(ffmpeg()),
        },
        "maxUploadBytes": MAX_BYTES,
    }


@app.post("/api/v1/runtime-check", status_code=202)
async def retry_runtime_check():
    global ENGINE
    if SWITCHING_RUNTIME or ENGINE.get("status") == "checking":
        return ENGINE
    if any(job["status"] in ("queued", "running") for job in JOBS.values()):
        raise HTTPException(409, "分析任务进行中，请完成后重新检查。")
    ENGINE = {"status": "checking", "ready": False}
    task = asyncio.create_task(refresh_engine())
    TASKS.add(task)
    task.add_done_callback(TASKS.discard)
    return ENGINE


def inbox_file(name: str) -> Path:
    root = USER_ROOT / "plugins" / "inbox"
    if root.is_symlink() or not re.fullmatch(r"[^\\/:]{1,150}\.zip", name, re.IGNORECASE):
        raise HTTPException(404, "插件包不可用。")
    path = root / name
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 266240:
        raise HTTPException(404, "插件包不可用。")
    if not path.resolve().is_relative_to(root.resolve()):
        raise HTTPException(404, "插件包路径无效。")
    return path


@app.get("/api/v1/plugin-inbox")
def list_plugin_inbox():
    root = USER_ROOT / "plugins" / "inbox"
    if root.is_symlink() or not root.is_dir():
        return []
    files = []
    for path in sorted(root.iterdir())[:200]:
        try:
            inbox_file(path.name)
        except HTTPException:
            continue
        files.append(path.name)
    return files


@app.get("/api/v1/plugin-inbox/{name}")
def read_plugin_inbox(name: str):
    return FileResponse(inbox_file(name), media_type="application/zip")


@app.post("/api/v1/plugin-runtime/{digest}")
async def activate_plugin_runtime(digest: str, request: Request):
    global PLUGIN_ROOT, ENGINE, SWITCHING_RUNTIME
    if not DESKTOP_KEY or not secrets.compare_digest(
        request.headers.get("x-stringcraft-activation", ""), DESKTOP_KEY
    ):
        raise HTTPException(403, "仅允许桌面宿主切换运行环境。")
    if not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise HTTPException(404, "无效的 CUDA 包编号。")
    root = USER_ROOT / "plugins" / "runtimes"
    target = root / digest
    marker = target / ".verified-runtime"
    if (target.is_symlink() or marker.is_symlink() or not marker.is_file()
            or target.resolve().parent != root.resolve()
            or marker.read_text(encoding="ascii") != digest):
        raise HTTPException(404, "未验证的运行环境。")
    if SWITCHING_RUNTIME or ENGINE.get("status") == "checking" or any(
        job["status"] in ("queued", "running") for job in JOBS.values()
    ):
        raise HTTPException(409, "等待当前作业结束。")
    old_root, old_engine = PLUGIN_ROOT, ENGINE
    SWITCHING_RUNTIME = True
    PLUGIN_ROOT = target
    ENGINE = {"status": "checking", "ready": False}
    try:
        result = await asyncio.to_thread(engine_probe)
        if not result.get("ready") or result.get("device") != "cuda":
            raise HTTPException(422, "CUDA 自检未通过。")
        ENGINE = result
        return ENGINE
    except BaseException:
        PLUGIN_ROOT, ENGINE = old_root, old_engine
        raise
    finally:
        SWITCHING_RUNTIME = False


async def run_job(identifier: str, source: Path, mode: str, settings=None):
    job = JOBS[identifier]
    if job["status"] == "cancelled":
        source.unlink(missing_ok=True)
        return
    job.update(status="running", message="正在启动独立识别环境", progress=0.05)
    env = model_environment()
    env.update(PYTHONNOUSERSITE="1", PYTHONIOENCODING="utf-8")
    env["PATH"] = str(Path(ffmpeg()).parent) + os.pathsep + env.get("PATH", "")
    env["TORCH_HOME"] = str(PLUGIN_ROOT / "local-separation" / "models" / "torch")
    env["NUMBA_CACHE_DIR"] = str(USER_ROOT / "numba_cache")
    try:
        process = await asyncio.create_subprocess_exec(
            str(plugin_python()),
            str(ROOT / "backend" / "worker.py"),
            str(source),
            mode,
            str(source.parent),
            json.dumps(settings or {}),
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            env=env,
            limit=10 * 1024 * 1024,
            **(
                {"creationflags": subprocess.CREATE_NO_WINDOW}
                if os.name == "nt"
                else {"start_new_session": True}
            ),
        )
        PROCESSES[identifier] = process
        if job["status"] == "cancelled":
            await kill(process)
            return
        while True:
            line = await asyncio.wait_for(process.stdout.readline(), timeout=900)
            if not line:
                break
            if len(line) > 10 * 1024 * 1024:
                raise ValueError("Worker output exceeds limit")
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if event.get("type") == "progress" and job["status"] != "cancelled":
                job.update(progress=event["progress"], message=event["message"])
            elif event.get("type") == "partial" and job["status"] != "cancelled":
                job["partial"] = {
                    "notes": event["notes"],
                    "duration": event["duration"],
                }
            elif event.get("type") == "result" and job["status"] != "cancelled":
                filenames = {
                    "original": "original.wav",
                    "vocal": "vocals.wav",
                    "instrumental": "accompaniment.wav",
                    "bass": "bass.wav",
                    "drums": "drums.wav",
                    "other": "other.wav",
                }
                for track in event["result"].get("tracks", []):
                    filename = filenames.get(track.get("role"))
                    if not filename or track.pop("assetFile", None) != filename:
                        raise ValueError("Invalid stem output")
                    track["asset"] = ASSETS.register(source.parent / filename)
                    if track["role"] == "instrumental":
                        track["harmonyAnalysis"] = event["result"].get(
                            "harmonyAnalysis"
                        )
                (source.parent / "result.json").write_text(
                    json.dumps(event["result"], allow_nan=False), encoding="utf-8"
                )
                job["result"] = event["result"]
                job.pop("partial", None)
        code = await process.wait()
        if job["status"] != "cancelled":
            if code != 0 or "result" not in job:
                raise RuntimeError("模型执行失败，请检查环境包、模型下载与输入格式")
            job.update(status="completed", progress=1, message="本地分析完成")
            if mode == "accompaniment" or mode.startswith("track-"):
                (source.parent / "cache.json").write_text(
                    json.dumps(
                        {"pipeline": PIPELINE_VERSION, "cacheKey": job["cacheKey"]}
                    ),
                    encoding="utf-8",
                )
    except asyncio.CancelledError:
        if identifier in PROCESSES:
            await kill(PROCESSES[identifier])
        raise
    except Exception:
        if identifier in PROCESSES:
            await kill(PROCESSES[identifier])
        if job["status"] != "cancelled":
            job.update(
                status="failed",
                error={
                    "code": "INFERENCE_FAILED",
                    "message": "本地识别失败或超时。请检查环境包、FFmpeg 与音频文件。",
                },
                message="识别失败",
            )
    finally:
        PROCESSES.pop(identifier, None)
        source.unlink(missing_ok=True)


@app.post("/api/v1/jobs", status_code=202)
async def submit(
    file: UploadFile = File(...),
    mode: str = Form("transcribe"),
    offset: float = Form(0),
    seconds: float = Form(1800),
):
    import math

    if mode not in ("transcribe", "vocals", "instrumental", "accompaniment"):
        raise HTTPException(400, "Unknown processing mode")
    if (
        not math.isfinite(offset)
        or offset < 0
        or not math.isfinite(seconds)
        or seconds <= 0
        or seconds > 1800
    ):
        raise HTTPException(400, "Invalid audio range")
    if mode == "accompaniment" and not ENGINE.get("ready"):
        raise HTTPException(409, ENGINE.get("message", "本地模型仍在检查"))
    if not plugin_python().is_file() or not ffmpeg():
        raise HTTPException(409, "请安装本地增强环境包与 FFmpeg")
    if any(j["status"] in ("queued", "running") for j in JOBS.values()):
        raise HTTPException(409, "本机已有分析任务，请等待或取消后重试")
    if len(JOBS) >= 100:
        for key in list(JOBS):
            if JOBS[key]["status"] not in ("queued", "running"):
                JOBS.pop(key)
                break
    identifier = uuid.uuid4().hex
    directory = RUNTIME / identifier
    directory.mkdir(parents=True)
    source = directory / "source.audio"
    # Reserve the single heavy-job slot before awaiting the upload stream.
    JOBS[identifier] = {
        "id": identifier,
        "status": "queued",
        "progress": 0,
        "message": "接收音频",
    }
    size = 0
    try:
        with source.open("wb") as output:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_BYTES:
                    raise HTTPException(413, "本地上传上限为 200 MB")
                output.write(chunk)
        if not size:
            raise HTTPException(400, "Empty audio file")
    except Exception:
        source.unlink(missing_ok=True)
        JOBS.pop(identifier, None)
        raise
    JOBS[identifier] = {
        "id": identifier,
        "status": "queued",
        "progress": 0,
        "message": "等待分析",
    }
    # Completed jobs are keyed by source content, analysis settings and algorithm version.
    digest = hashlib.sha256()
    with source.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    cache_key = hashlib.sha256(
        (
            digest.hexdigest() + PIPELINE_VERSION + mode + str(offset) + str(seconds)
        ).encode()
    ).hexdigest()
    JOBS[identifier]["cacheKey"] = cache_key
    if mode == "accompaniment":
        for old_id, old in JOBS.items():
            if (
                old_id != identifier
                and old.get("status") == "completed"
                and old.get("cacheKey") == cache_key
                and (RUNTIME / old_id / "accompaniment.wav").is_file()
            ):
                source.unlink(missing_ok=True)
                JOBS.pop(identifier)
                return {**old, "cacheHit": True}
    task = asyncio.create_task(
        run_job(identifier, source, mode, {"offset": offset, "seconds": seconds})
    )
    TASKS.add(task)
    task.add_done_callback(TASKS.discard)
    return JOBS[identifier]


@app.get("/api/v1/assets/{identifier}")
def saved_asset(identifier: str):
    try:
        return FileResponse(ASSETS.path(identifier), media_type="audio/wav")
    except (ValueError, FileNotFoundError):
        raise HTTPException(404, "Audio asset unavailable; relink or analyze again")


@app.post("/api/v1/project-bundles")
def make_bundle(body: dict = Body(...)):
    folder = USER_ROOT / "exports"
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / (uuid.uuid4().hex + ".zip")
    try:
        export_bundle(body.get("project"), ASSETS, target)
    except (ValueError, KeyError, FileNotFoundError):
        target.unlink(missing_ok=True)
        raise HTTPException(400, "Project audio is missing or invalid; relink it first")
    return FileResponse(
        target,
        media_type="application/zip",
        filename="Stringcraft-project.stringcraft.zip",
        background=BackgroundTask(target.unlink, missing_ok=True),
    )


@app.post("/api/v1/project-bundles/import")
async def open_bundle(file: UploadFile = File(...)):
    with tempfile.TemporaryDirectory(prefix="stringcraft-bundle-") as temp:
        source = Path(temp) / "input.zip"
        size = 0
        with source.open("wb") as output:
            while chunk := await file.read(1024**2):
                size += len(chunk)
                if size > MAX_EXPANDED:
                    raise HTTPException(413, "Project archive exceeds 2 GB")
                output.write(chunk)
        try:
            return {"project": import_bundle(source, ASSETS)}
        except (
            ValueError,
            KeyError,
            TypeError,
            OSError,
            EOFError,
            zipfile.BadZipFile,
            wave.Error,
        ):
            raise HTTPException(400, "Invalid project archive or audio digest")


@app.post("/api/v1/assets/references")
def pin_assets(body: dict = Body(...)):
    try:
        ASSETS.pin(body.get("projectId"), body.get("assetIds"))
        return {"saved": True}
    except (ValueError, FileNotFoundError):
        raise HTTPException(400, "Invalid audio asset references")


@app.delete("/api/v1/assets/references/{project}")
def release_assets(project: str):
    try:
        ASSETS.release(project)
        return {"released": True}
    except ValueError:
        raise HTTPException(400, "Invalid project identity")


@app.post("/api/v1/jobs/from-asset", status_code=202)
async def analyze_asset(body: dict = Body(...)):
    operation = body.get("operation")
    if operation not in ("vocal-melody", "transcribe"):
        raise HTTPException(400, "Unknown asset analysis")
    if not ENGINE.get("ready"):
        raise HTTPException(409, "Local models are not ready")
    if any(j["status"] in ("queued", "running") for j in JOBS.values()):
        raise HTTPException(409, "A local analysis is already running")
    try:
        original = ASSETS.path(body.get("assetId"))
        backing = (
            ASSETS.path(body["backingAssetId"]) if body.get("backingAssetId") else None
        )
    except (ValueError, FileNotFoundError):
        raise HTTPException(404, "Audio asset unavailable")
    grid = body.get("grid")
    if grid is not None and (
        not isinstance(grid, dict) or set(grid) != {"bpm", "pickup"}
        or any(type(v) not in (float, int) for v in grid.values())
        or not 40 <= grid["bpm"] <= 240 or not 0 <= grid["pickup"] <= 4
    ):
        raise HTTPException(400, "Invalid solo grid")
    mode = "track-vocal" if operation == "vocal-melody" else "track-transcribe"
    cache_key = hashlib.sha256(
        (
            body["assetId"]
            + str(body.get("backingAssetId", ""))
            + mode
            + PIPELINE_VERSION
            + json.dumps(grid, sort_keys=True)
            + ("phrasing-1" if mode == "track-vocal" else "")
        ).encode()
    ).hexdigest()
    for old in JOBS.values():
        if old.get("status") == "completed" and old.get("cacheKey") == cache_key:
            return {**old, "cacheHit": True}
    identifier = uuid.uuid4().hex
    directory = RUNTIME / identifier
    directory.mkdir(parents=True)
    source = directory / "source.audio"
    shutil.copyfile(original, source)
    JOBS[identifier] = {
        "id": identifier,
        "status": "queued",
        "progress": 0,
        "message": "分析独立轨道",
        "cacheKey": cache_key,
    }
    task = asyncio.create_task(
        run_job(identifier, source, mode, {"backing": str(backing) if backing else None, "grid": grid})
    )
    TASKS.add(task)
    task.add_done_callback(TASKS.discard)
    return JOBS[identifier]


@app.get("/api/v1/jobs/{identifier}/assets/{asset}")
def asset(identifier: str, asset: str):
    if (
        identifier not in JOBS
        or JOBS[identifier]["status"] != "completed"
        or asset
        not in (
            "accompaniment.wav",
            "bass.wav",
            "vocals.wav",
            "original.wav",
            "drums.wav",
            "other.wav",
            "direct-harmony.json",
            "separated-harmony.json",
            "cqt-harmony.json",
        )
    ):
        raise HTTPException(404, "Analysis asset unavailable")
    path = RUNTIME / identifier / asset
    if not path.is_file():
        raise HTTPException(404, "Analysis asset expired; please reanalyse")
    return FileResponse(path)


@app.get("/api/v1/jobs/{identifier}")
def read_job(identifier: str):
    if identifier not in JOBS:
        raise HTTPException(404, "Unknown job")
    return JOBS[identifier]


@app.delete("/api/v1/jobs/{identifier}")
async def cancel_job(identifier: str):
    job = read_job(identifier)
    if job["status"] in ("queued", "running"):
        job.update(status="cancelled", message="已取消")
        if identifier in PROCESSES:
            await kill(PROCESSES[identifier])
    return job


if (ROOT / "dist").is_dir():
    app.mount("/", StaticFiles(directory=ROOT / "dist", html=True), name="workbench")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=18765)
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--desktop", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.desktop and not DESKTOP_KEY:
        parser.error("Desktop service must be started by Stringcraft")
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        listener.bind(("127.0.0.1", args.port))
        listener.listen(128)
    except OSError:
        listener.close()
        if args.desktop:
            raise SystemExit(1)
        # Never silently send the user to a different build occupying this port.
        try:
            import urllib.request

            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with opener.open(
                f"http://127.0.0.1:{args.port}/api/v1/capabilities", timeout=2
            ) as response:
                existing = json.load(response)
            same = existing.get("local") is True and all(
                existing.get(k) == v for k, v in build_info().items()
            )
        except Exception:
            same = False
        if same:
            if not args.no_open:
                webbrowser.open(f"http://127.0.0.1:{args.port}/")
            print("This Stringcraft build is already running.")
            return
        message = f"端口 {args.port} 已被旧版本或其他程序占用。请关闭旧窗口后重新启动；未打开其他版本。"
        print(message)
        if os.name == "nt" and not args.no_open:
            import ctypes

            ctypes.windll.user32.MessageBoxW(0, message, "Stringcraft 本地试用", 0x10)
        raise SystemExit(1)
    if not args.no_open:
        import threading

        def open_when_ready():
            import urllib.request

            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for _ in range(100):
                try:
                    with opener.open(
                        f"http://127.0.0.1:{args.port}/api/v1/capabilities", timeout=0.5
                    ) as response:
                        json.load(response)
                    webbrowser.open(f"http://127.0.0.1:{args.port}/")
                    return
                except Exception:
                    time.sleep(0.1)

        threading.Thread(target=open_when_ready, daemon=True).start()
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning"))
    if args.desktop:
        import threading

        def stop_with_host():
            try:
                sys.stdin.read()
            finally:
                server.should_exit = True

        threading.Thread(target=stop_with_host, daemon=True).start()
    try:
        server.run(sockets=[listener])
    finally:
        listener.close()


if __name__ == "__main__":
    main()
