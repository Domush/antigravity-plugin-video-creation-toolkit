#!/usr/bin/env python3
"""Managed localhost HTTP daemon for warm Edge0-AI/Audio8_TTS inference."""

from __future__ import annotations

import argparse
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import signal
import sys
import threading
import time
from typing import Any

_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

from audio8_infer import Audio8Engine, Audio8Error, VALID_RUNTIMES  # noqa: E402

MAX_REQUEST_BODY_BYTES = 1024 * 1024  # 1 MiB
_WIN_FILE_TYPE_PIPE = 3


class LocalTtsHttpServer(ThreadingHTTPServer):
    """Loopback-only threaded HTTP server with daemon worker threads."""

    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_cls: type[BaseHTTPRequestHandler],
        *,
        expected_token: str,
        engine: Audio8Engine,
        default_model: str,
        default_runtime: str,
        idle_timeout_sec: float,
    ) -> None:
        super().__init__(server_address, handler_cls)
        self.expected_token = expected_token
        self.engine = engine
        self.default_model = default_model
        self.default_runtime = default_runtime
        self.idle_timeout_sec = float(idle_timeout_sec)
        self.started_at = time.monotonic()
        self.last_activity = self.started_at
        self.in_flight = 0
        self.engine_lock = threading.Lock()
        self.state_lock = threading.Lock()
        self._shutdown_requested = False

    def is_shutting_down(self) -> bool:
        with self.state_lock:
            return self._shutdown_requested

    def touch_activity(self, delta_in_flight: int = 0) -> None:
        with self.state_lock:
            self.in_flight = max(0, self.in_flight + delta_in_flight)
            self.last_activity = time.monotonic()

    def request_shutdown(self) -> None:
        with self.state_lock:
            if self._shutdown_requested:
                return
            self._shutdown_requested = True

        def _stop() -> None:
            try:
                self.shutdown()
            except Exception as exc:
                print(f"[audio8_server] Error during server shutdown: {exc}", file=sys.stderr, flush=True)

        threading.Thread(target=_stop, daemon=True).start()


class Audio8RequestHandler(BaseHTTPRequestHandler):
    """JSON HTTP handler enforcing constant-time X-VCT-TTS-Token authentication."""

    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Suppress noisy per-request stderr logs; structured errors are returned in JSON.
        return

    def _send_json(self, status_code: int, payload: dict[str, Any]) -> None:
        body = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
        try:
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError) as exc:
            print(
                f"[audio8_server] Client disconnected before JSON response ({status_code}) completed: {exc}",
                file=sys.stderr,
                flush=True,
            )

    def _check_auth(self) -> bool:
        srv: LocalTtsHttpServer = self.server  # type: ignore[assignment]
        provided = self.headers.get("X-VCT-TTS-Token") or ""
        if not hmac.compare_digest(provided.encode("utf-8"), srv.expected_token.encode("utf-8")):
            self._send_json(401, {"ok": False, "error": "Unauthorized"})
            return False
        return True

    def _read_json_body(self) -> dict[str, Any] | None:
        raw_len = self.headers.get("Content-Length")
        if not raw_len:
            return {}
        try:
            length = int(raw_len)
        except ValueError:
            self._send_json(400, {"ok": False, "error": "Invalid Content-Length header."})
            return None
        if length < 0 or length > MAX_REQUEST_BODY_BYTES:
            self._send_json(400, {"ok": False, "error": "Request body size out of bounds."})
            return None
        raw_bytes = self.rfile.read(length) if length > 0 else b"{}"
        try:
            parsed = json.loads(raw_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._send_json(400, {"ok": False, "error": f"Invalid JSON body: {exc}"})
            return None
        if not isinstance(parsed, dict):
            self._send_json(400, {"ok": False, "error": "JSON body must be an object."})
            return None
        return parsed

    def do_GET(self) -> None:
        if not self._check_auth():
            return
        route = self.path.split("?", 1)[0]
        if route != "/health":
            self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {route}"})
            return

        srv: LocalTtsHttpServer = self.server  # type: ignore[assignment]
        with srv.state_lock:
            uptime = round(time.monotonic() - srv.started_at, 3)
        loaded, loaded_variant, loaded_runtime = srv.engine.status_snapshot()
        self._send_json(
            200,
            {
                "ok": True,
                "modelVariant": loaded_variant or srv.default_model,
                "runtime": loaded_runtime or srv.default_runtime,
                "loaded": loaded,
                "pid": os.getpid(),
                "uptimeSec": uptime,
            },
        )

    def do_POST(self) -> None:
        if not self._check_auth():
            return
        route = self.path.split("?", 1)[0]
        srv: LocalTtsHttpServer = self.server  # type: ignore[assignment]

        if route == "/shutdown":
            self._send_json(200, {"ok": True})
            srv.request_shutdown()
            return

        if route != "/synthesize":
            self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {route}"})
            return

        body = self._read_json_body()
        if body is None:
            return

        model_variant = str(body.get("modelVariant") or srv.default_model)
        runtime = str(body.get("runtime") or srv.default_runtime)
        speed_raw = body.get("speed", 1.0)
        try:
            speed = float(speed_raw)
        except (TypeError, ValueError):
            self._send_json(400, {"ok": False, "error": f"Invalid speed value: {speed_raw!r}"})
            return

        srv.touch_activity(delta_in_flight=1)
        try:
            with srv.engine_lock:
                if srv.is_shutting_down():
                    self._send_json(503, {"ok": False, "error": "Server is shutting down."})
                    return
                result = srv.engine.synthesize(
                    text=body.get("text") or "",
                    output_path=body.get("outputPath") or "",
                    model_variant=model_variant,
                    runtime=runtime,
                    speed=speed,
                    reference_audio=body.get("referenceAudio") or None,
                    reference_text=body.get("referenceText") or None,
                    auto_download=bool(body.get("autoDownload", False)),
                )
            self._send_json(200, result)
        except Audio8Error as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": f"Internal synthesis error: {exc}"})
        finally:
            srv.touch_activity(delta_in_flight=-1)


def _start_idle_watchdog(server: LocalTtsHttpServer) -> None:
    if server.idle_timeout_sec <= 0:
        return

    poll_interval = min(1.0, max(0.05, server.idle_timeout_sec / 4.0))

    def _watch() -> None:
        while True:
            time.sleep(poll_interval)
            with server.state_lock:
                if server._shutdown_requested:
                    return
                idle_elapsed = time.monotonic() - server.last_activity
                active = server.in_flight > 0
            if not active and idle_elapsed >= server.idle_timeout_sec:
                server.request_shutdown()
                return

    threading.Thread(target=_watch, name="vct-tts-idle-watchdog", daemon=True).start()


def _start_stdin_watchdog(server: LocalTtsHttpServer) -> None:
    try:
        stdin_fd = sys.stdin.fileno()
    except (AttributeError, OSError, ValueError):
        return

    def _watch_stdin() -> None:
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes
            import msvcrt

            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            try:
                handle = msvcrt.get_osfhandle(stdin_fd)
            except (OSError, ValueError):
                return
            if kernel32.GetFileType(wintypes.HANDLE(handle)) != _WIN_FILE_TYPE_PIPE:
                return
            avail = wintypes.DWORD(0)
            while not server.is_shutting_down():
                ok = kernel32.PeekNamedPipe(wintypes.HANDLE(handle), None, 0, None, ctypes.byref(avail), None)
                if not ok:
                    err = ctypes.get_last_error()
                    if err == 109:  # ERROR_BROKEN_PIPE: parent closed stdin or exited
                        server.request_shutdown()
                        return
                    if err in (1, 6, 87):  # Non-pipe or invalid handle: stop polling cleanly
                        return
                    time.sleep(0.2)
                    continue
                if avail.value > 0:
                    try:
                        chunk = os.read(stdin_fd, 1)
                    except OSError:
                        server.request_shutdown()
                        return
                    if not chunk:
                        server.request_shutdown()
                        return
                time.sleep(0.15)
            return

        import select

        while not server.is_shutting_down():
            try:
                readable, _, _ = select.select([stdin_fd], [], [], 0.2)
            except (OSError, ValueError):
                server.request_shutdown()
                return
            if readable:
                try:
                    chunk = os.read(stdin_fd, 1)
                except OSError:
                    server.request_shutdown()
                    return
                if not chunk:
                    server.request_shutdown()
                    return

    threading.Thread(target=_watch_stdin, name="vct-tts-stdin-watchdog", daemon=True).start()


def _fail(message: str, code: int = 1) -> None:
    print(f"Error: {message}", file=sys.stderr, flush=True)
    sys.exit(code)


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="VCT managed Audio8_TTS HTTP server")
    parser.add_argument("--port", type=int, default=0, help="Loopback TCP port (default: 0 for ephemeral)")
    parser.add_argument("--token-env", default="VCT_TTS_TOKEN", help="Env var holding X-VCT-TTS-Token")
    parser.add_argument("--model", default="0.6b", help="Default model variant (0.6b, 0.1b, HF repo, or path)")
    parser.add_argument("--runtime", default="auto", choices=list(VALID_RUNTIMES), help="Default runtime")
    parser.add_argument("--repo-dir", default="", help="Audio8_TTS git clone path")
    parser.add_argument("--cache-dir", default="", help="Model cache directory")
    parser.add_argument("--idle-timeout-sec", type=float, default=300.0, help="Idle auto-shutdown seconds (0 disables)")
    parser.add_argument("--preload", action="store_true", help="Preload model before emitting ready line")
    parser.add_argument("--no-stdin-watch", action="store_true", help="Disable stdin-EOF parent-exit watchdog")
    args = parser.parse_args()

    if args.port < 0 or args.port > 65535:
        _fail(f"Invalid --port {args.port}; expected 0..65535.")
    if args.idle_timeout_sec < 0:
        _fail("--idle-timeout-sec must be >= 0.")

    token_env = (args.token_env or "").strip()
    if not token_env:
        _fail("--token-env must be a non-empty environment variable name.")
    expected_token = os.environ.get(token_env, "")
    if not expected_token:
        _fail(f"Required auth token environment variable '{token_env}' is missing or empty.")

    engine = Audio8Engine(repo_dir=args.repo_dir or None, cache_dir=args.cache_dir or None)
    server: LocalTtsHttpServer | None = None
    try:
        if args.preload:
            try:
                engine.ensure_loaded(model_variant=args.model, runtime=args.runtime)
            except Audio8Error as exc:
                _fail(str(exc))

        try:
            server = LocalTtsHttpServer(
                ("127.0.0.1", args.port),
                Audio8RequestHandler,
                expected_token=expected_token,
                engine=engine,
                default_model=args.model,
                default_runtime=args.runtime,
                idle_timeout_sec=args.idle_timeout_sec,
            )
        except OSError as exc:
            _fail(f"Failed to bind 127.0.0.1:{args.port}: {exc}")

        def _handle_signal(_signum: int, _frame: Any) -> None:
            if server is not None:
                server.request_shutdown()

        if threading.current_thread() is threading.main_thread():
            for sig_name in ("SIGINT", "SIGTERM"):
                sig = getattr(signal, sig_name, None)
                if sig is not None:
                    try:
                        signal.signal(sig, _handle_signal)
                    except (ValueError, OSError) as exc:
                        print(
                            f"[audio8_server] Skipping {sig_name} signal handler registration: {exc}",
                            file=sys.stderr,
                            flush=True,
                        )
        else:
            print(
                "[audio8_server] Skipping signal handler registration outside main thread.",
                file=sys.stderr,
                flush=True,
            )

        _start_idle_watchdog(server)
        if not args.no_stdin_watch:
            _start_stdin_watchdog(server)

        bound_port = int(server.server_address[1])
        _, loaded_variant, loaded_runtime = engine.status_snapshot()
        ready_payload = {
            "ready": True,
            "port": bound_port,
            "pid": os.getpid(),
            "modelVariant": loaded_variant or args.model,
            "runtime": loaded_runtime or args.runtime,
        }
        print(json.dumps(ready_payload, ensure_ascii=False), flush=True)

        server.serve_forever(poll_interval=0.25)
    finally:
        if server is not None:
            with server.engine_lock:
                engine.close()
            server.server_close()
        else:
            engine.close()

    sys.exit(0)


if __name__ == "__main__":
    main()
