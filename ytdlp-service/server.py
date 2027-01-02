#!/usr/bin/env python3
"""Small HTTP wrapper around yt-dlp for the optional Service Maestro sidecar."""

from __future__ import annotations

import hmac
import json
import os
import shutil
import subprocess
import tempfile
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, urlparse

ADDR = os.environ.get("SM_YTDLP_ADDR", "0.0.0.0:47991")
TOKEN = os.environ.get("SM_YTDLP_TOKEN", "").strip()
YTDLP_BIN = os.environ.get("SM_YTDLP_BIN", "yt-dlp").strip() or "yt-dlp"
DOWNLOAD_TIMEOUT = int(os.environ.get("SM_YTDLP_TIMEOUT_SECONDS", "900"))
VERSION_TTL_SECONDS = 30.0

_version_cache: tuple[float, str | None] | None = None


def yt_dlp_version() -> str | None:
    global _version_cache
    now = time.monotonic()
    if _version_cache and now - _version_cache[0] < VERSION_TTL_SECONDS:
        return _version_cache[1]
    try:
        result = subprocess.run(
            [YTDLP_BIN, "--version"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        _version_cache = (now, None)
        return None
    version = None
    if result.returncode == 0:
        lines = [line.strip() for line in result.stdout.splitlines() if line.strip()]
        version = lines[0][:100] if lines else None
    _version_cache = (now, version)
    return version


def valid_youtube_url(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    raw = value.strip()
    try:
        parsed = urlparse(raw)
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https"):
        return None
    host = (parsed.hostname or "").lower()
    allowed = (
        host == "youtu.be"
        or host == "youtube.com"
        or host.endswith(".youtube.com")
        or host == "youtube-nocookie.com"
        or host.endswith(".youtube-nocookie.com")
    )
    return raw if allowed else None


def summarize_stderr(stderr: str) -> str:
    lines = [line.strip() for line in stderr.splitlines() if line.strip()]
    meaningful = [line for line in lines if not line.startswith("[download]")]
    selected = meaningful[-3:] if meaningful else lines[-3:]
    text = " ".join(selected)
    if text.startswith("ERROR:"):
        text = text[len("ERROR:") :].strip()
    return text[:1000]


def run_download(url: str, audio_only: bool, temp_dir: str) -> str:
    output_template = os.path.join(temp_dir, "%(title).120s [%(id)s].%(ext)s")
    format_selector = (
        "bestaudio[ext=m4a]/best[ext=m4a]/bestaudio/best"
        if audio_only
        else "best[ext=mp4]/best[ext=webm]/best"
    )
    command = [
        YTDLP_BIN,
        "--no-playlist",
        "--playlist-items",
        "1",
        "--max-downloads",
        "1",
        "--no-progress",
        "--restrict-filenames",
        "--no-warnings",
        "--socket-timeout",
        "30",
        "-f",
        format_selector,
        "-o",
        output_template,
        url,
    ]
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=DOWNLOAD_TIMEOUT,
            check=False,
        )
    except FileNotFoundError as error:
        raise RuntimeError("yt-dlp is not installed in the YouTube import service") from error
    except subprocess.TimeoutExpired as error:
        raise RuntimeError("YouTube download timed out") from error
    if result.returncode != 0:
        summary = summarize_stderr(result.stderr)
        raise RuntimeError(summary or f"yt-dlp exited with code {result.returncode}")
    files = []
    for name in os.listdir(temp_dir):
        if name.startswith(".") or name.lower().endswith((".part", ".ytdl", ".temp")):
            continue
        absolute = os.path.join(temp_dir, name)
        if os.path.isfile(absolute):
            files.append((os.path.getsize(absolute), absolute))
    if not files:
        raise RuntimeError("yt-dlp did not produce a media file")
    files.sort(reverse=True)
    return files[0][1]


class Handler(BaseHTTPRequestHandler):
    server_version = "ServiceMaestroYtDlp/1"

    def log_message(self, format: str, *args: object) -> None:
        if os.environ.get("SM_YTDLP_LOG_REQUESTS", "") == "1":
            super().log_message(format, *args)

    def authorized(self) -> bool:
        if not TOKEN:
            return True
        supplied = self.headers.get("Authorization", "")
        expected = f"Bearer {TOKEN}"
        return hmac.compare_digest(supplied, expected)

    def send_json(self, status: int, payload: object) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if not self.authorized():
            self.send_json(401, {"error": "Unauthorized"})
            return
        if self.path.split("?", 1)[0] != "/health":
            self.send_json(404, {"error": "Not found"})
            return
        version = yt_dlp_version()
        if version is None:
            self.send_json(503, {"available": False, "version": None})
            return
        self.send_json(200, {"available": True, "version": version})

    def do_POST(self) -> None:  # noqa: N802
        if not self.authorized():
            self.send_json(401, {"error": "Unauthorized"})
            return
        if self.path.split("?", 1)[0] != "/download":
            self.send_json(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > 64 * 1024:
            self.send_json(400, {"error": "Invalid request body"})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.send_json(400, {"error": "Invalid JSON"})
            return
        url = valid_youtube_url(payload.get("url") if isinstance(payload, dict) else None)
        if not url:
            self.send_json(400, {"error": "Only YouTube URLs can be pulled with yt-dlp"})
            return
        if yt_dlp_version() is None:
            self.send_json(503, {"error": "yt-dlp is not installed in the YouTube import service"})
            return
        audio_only = isinstance(payload, dict) and payload.get("audio") is True
        temp_dir = tempfile.mkdtemp(prefix="sm-ytdlp-")
        try:
            file_path = run_download(url, audio_only, temp_dir)
            filename = os.path.basename(file_path)
            size = os.path.getsize(file_path)
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Ytdlp-Filename", quote(filename, safe=""))
            self.end_headers()
            with open(file_path, "rb") as source:
                while True:
                    chunk = source.read(1024 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except RuntimeError as error:
            self.send_json(400, {"error": str(error)})
        except OSError as error:
            self.send_json(500, {"error": str(error)})
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)


def main() -> None:
    host, _, port_text = ADDR.rpartition(":")
    host = host or "0.0.0.0"
    try:
        port = int(port_text)
    except ValueError:
        port = 47991
    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    print(f"yt-dlp service listening on {host}:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
