#!/usr/bin/env python3
"""ONNX arktts_runtime bridge, default voice setup, isolated venv, and persistent worker."""

from __future__ import annotations

import argparse
from collections import deque
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
from typing import Any

_PY_DIR = str(Path(__file__).resolve().parent)
if _PY_DIR not in sys.path:
    sys.path.insert(0, _PY_DIR)

from audio8_media import Audio8Error, has_module, validate_speed, write_wav_array  # noqa: E402


def get_venv_python(runtime_dir: Path) -> Path:
    if os.name == "nt":
        return runtime_dir / ".venv" / "Scripts" / "python.exe"
    return runtime_dir / ".venv" / "bin" / "python"


def can_run_arktts_inprocess(model_dir: Path) -> bool:
    """Return True if current Python has compatible onnxruntime, tokenizers, soundfile, and scipy."""
    for mod in ("numpy", "onnxruntime", "tokenizers", "soundfile", "scipy"):
        if not has_module(mod):
            return False
    tok_json = model_dir / "tokenizer" / "tokenizer.json"
    if tok_json.is_file():
        try:
            from tokenizers import Tokenizer  # type: ignore

            Tokenizer.from_file(str(tok_json))
        except Exception:
            return False
    return True


def _probe_python_arktts(python_exe: Path, model_dir: Path) -> bool:
    if not python_exe.is_file():
        return False
    tok_json = model_dir / "tokenizer" / "tokenizer.json"
    probe = (
        "import onnxruntime, tokenizers, soundfile, scipy, numpy, os; "
        f"p = {str(tok_json)!r}; "
        "tokenizers.Tokenizer.from_file(p) if os.path.isfile(p) else None"
    )
    kwargs: dict[str, Any] = {"capture_output": True, "text": True, "timeout": 30}
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        res = subprocess.run([str(python_exe), "-c", probe], **kwargs)
    except (subprocess.TimeoutExpired, OSError):
        return False
    return res.returncode == 0


def ensure_onnx_venv(runtime_dir: Path, model_dir: Path) -> Path | None:
    """Ensure isolated .venv for arktts_runtime when host Python lacks compatible dependencies."""
    if not (runtime_dir / "arktts_runtime").is_dir():
        return None
    venv_dir = runtime_dir / ".venv"
    venv_py = get_venv_python(runtime_dir)
    if venv_py.is_file() and _probe_python_arktts(venv_py, model_dir):
        return venv_py
    if not venv_py.is_file() and can_run_arktts_inprocess(model_dir):
        return None

    kwargs: dict[str, Any] = {"check": True, "capture_output": True, "text": True, "encoding": "utf-8", "errors": "replace", "timeout": 300}
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)

    if not venv_py.is_file():
        try:
            subprocess.run([sys.executable, "-m", "venv", str(venv_dir)], **kwargs)
        except subprocess.TimeoutExpired as exc:
            raise Audio8Error(f"Timed out after 300s creating ONNX runtime venv at {venv_dir}.") from exc
        except subprocess.CalledProcessError as exc:
            detail = (exc.stderr or exc.stdout or str(exc)).strip()
            raise Audio8Error(f"Failed to create ONNX runtime venv at {venv_dir}: {detail[:400]}") from exc
        if not venv_py.is_file():
            raise Audio8Error(f"ONNX runtime venv created at {venv_dir}, but {venv_py} was not found.")

    req_file = runtime_dir / "requirements.txt"
    pip_args = [str(venv_py), "-m", "pip", "install", "--disable-pip-version-check", "--no-input"]
    if req_file.is_file():
        pip_args.extend(["-r", str(req_file)])
    else:
        pip_args.extend(["numpy>=1.24,<3", "onnxruntime>=1.22,<1.24", "tokenizers>=0.20,<0.23", "soundfile>=0.12,<1", "scipy>=1.10,<2"])

    try:
        subprocess.run(pip_args, **kwargs)
    except subprocess.TimeoutExpired as exc:
        raise Audio8Error(f"Timed out after 300s installing ONNX dependencies in {venv_dir}.") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or exc.stdout or str(exc)).strip()
        raise Audio8Error(f"Failed to install Audio8_TTS ONNX dependencies in {venv_dir}: {detail[:500]}") from exc

    if not _probe_python_arktts(venv_py, model_dir):
        raise Audio8Error(f"ONNX runtime dependencies in {venv_dir} failed verification against {model_dir}.")
    return venv_py


def _parse_default_manifest(manifest_path: Path, model_dir: Path) -> tuple[Path, str, int, int, str]:
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise Audio8Error(f"Failed to parse runtime_manifest.json at {manifest_path}: {exc}") from exc
    if not isinstance(manifest, dict):
        raise Audio8Error(f"Invalid runtime_manifest.json at {manifest_path}: expected a JSON object.")

    raw_cb = manifest.get("num_codebooks")
    try:
        num_codebooks = int(raw_cb)
    except (TypeError, ValueError) as exc:
        raise Audio8Error(f"Invalid or missing 'num_codebooks' in {manifest_path}: {raw_cb!r}") from exc
    if num_codebooks <= 0:
        raise Audio8Error(f"Invalid 'num_codebooks' in {manifest_path}: {num_codebooks}")

    raw_sr = manifest.get("sample_rate")
    try:
        sample_rate = int(44100 if raw_sr is None else raw_sr)
    except (TypeError, ValueError) as exc:
        raise Audio8Error(f"Invalid 'sample_rate' in {manifest_path}: {raw_sr!r}") from exc
    if sample_rate <= 0:
        raise Audio8Error(f"Invalid 'sample_rate' in {manifest_path}: {sample_rate}")

    codes_path = model_dir / str(manifest.get("reference_codes") or "reference_codes.npy")
    ref_text = str(manifest.get("reference_text") or "").strip()
    fingerprint = str(manifest.get("model_fingerprint") or "")
    return codes_path, ref_text, num_codebooks, sample_rate, fingerprint


def _convert_default_codes(codes_path: Path, dst_codes_path: Path, num_codebooks: int, venv_python: Path | None) -> list[int]:
    if has_module("numpy"):
        import numpy as np  # type: ignore

        try:
            codes = np.load(codes_path, allow_pickle=False)
        except Exception as exc:
            raise Audio8Error(f"Failed to load reference codes from {codes_path}: {exc}") from exc
        if codes.ndim != 2 or codes.shape[0] != num_codebooks or codes.shape[1] == 0:
            raise Audio8Error(f"Invalid reference_codes shape {codes.shape} in {codes_path} (expected [{num_codebooks}, T]).")
        np.save(dst_codes_path, codes.astype(np.uint16, copy=False))
        return [int(codes.shape[0]), int(codes.shape[1])]

    if venv_python is None or not venv_python.is_file():
        raise Audio8Error("NumPy is required to register the default Audio8_TTS voice, and ONNX .venv Python is not provisioned.")

    script = (
        "import json, sys, numpy as np; "
        "src, dst, cb = sys.argv[1], sys.argv[2], int(sys.argv[3]); "
        "codes = np.load(src, allow_pickle=False); "
        "if codes.ndim != 2 or codes.shape[0] != cb or codes.shape[1] == 0: "
        "raise SystemExit(f'Invalid reference_codes shape {codes.shape} (expected [{cb}, T])'); "
        "np.save(dst, codes.astype(np.uint16, copy=False)); "
        "print(json.dumps([int(codes.shape[0]), int(codes.shape[1])]))"
    )
    kwargs: dict[str, Any] = {"capture_output": True, "text": True, "encoding": "utf-8", "errors": "replace", "timeout": 60}
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        res = subprocess.run([str(venv_python), "-B", "-c", script, str(codes_path), str(dst_codes_path), str(num_codebooks)], **kwargs)
    except subprocess.TimeoutExpired as exc:
        raise Audio8Error(f"Timed out converting default voice codes via {venv_python}.") from exc
    except OSError as exc:
        raise Audio8Error(f"Failed to run {venv_python} for default voice registration: {exc}") from exc
    if res.returncode != 0:
        detail = (res.stderr or res.stdout or "").strip()
        raise Audio8Error(f"Default voice registration via {venv_python} failed: {detail[:400]}")
    try:
        shape = json.loads(res.stdout.strip())
        return [int(shape[0]), int(shape[1])]
    except (ValueError, TypeError, IndexError) as exc:
        raise Audio8Error(f"Malformed shape output from {venv_python}: {res.stdout!r}") from exc


def ensure_default_voice(model_dir: Path, runtime_dir: Path, venv_python: Path | None = None) -> Path:
    """Register the bundled 'default' voice from runtime_manifest.json + reference_codes.npy if missing."""
    voices_dir = model_dir / "voices"
    default_dir = voices_dir / "default"
    if (default_dir / "meta.json").is_file() and (default_dir / "codes.npy").is_file():
        return voices_dir

    manifest_path = model_dir / "runtime_manifest.json"
    if manifest_path.is_file():
        codes_path, ref_text, num_codebooks, sample_rate, fingerprint = _parse_default_manifest(manifest_path, model_dir)
        if codes_path.is_file() and ref_text:
            eff_venv = venv_python if (venv_python is not None and venv_python.is_file()) else get_venv_python(runtime_dir)
            voices_dir.mkdir(parents=True, exist_ok=True)
            tmp_dir = Path(tempfile.mkdtemp(prefix=".default.", dir=str(voices_dir)))
            try:
                shape = _convert_default_codes(codes_path, tmp_dir / "codes.npy", num_codebooks, eff_venv)
                meta = {
                    "name": "default", "reference_text": ref_text, "shape": shape, "dtype": "uint16",
                    "sample_rate": sample_rate, "model_fingerprint": fingerprint,
                    "created_at": datetime.now(timezone.utc).isoformat(), "source_kind": "model_reference_codes",
                }
                (tmp_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                if default_dir.exists():
                    shutil.rmtree(default_dir)
                os.replace(tmp_dir, default_dir)
            finally:
                if tmp_dir.exists():
                    shutil.rmtree(tmp_dir, ignore_errors=True)
            return voices_dir

    fallback_voices = runtime_dir / "voices"
    if (fallback_voices / "default" / "meta.json").is_file() and (fallback_voices / "default" / "codes.npy").is_file():
        return fallback_voices
    raise Audio8Error(f"Default Audio8_TTS voice not found and could not be registered from {model_dir}.")


def _import_arktts_modules(runtime_dir: Path) -> tuple[Any, Any]:
    dir_str = str(runtime_dir.resolve())
    for mod_name in list(sys.modules):
        if mod_name == "arktts_runtime" or mod_name.startswith("arktts_runtime."):
            del sys.modules[mod_name]
    sys.path = [p for p in sys.path if p != dir_str]
    sys.path.insert(0, dir_str)
    from arktts_runtime.registration import VoiceRegistration  # type: ignore
    from arktts_runtime.runtime import ArkTtsRuntime  # type: ignore

    return ArkTtsRuntime, VoiceRegistration


class ArkTtsInProcessAdapter:
    """In-process wrapper around Edge0-AI/Audio8_TTS arktts_runtime.ArkTtsRuntime."""

    def __init__(self, runtime_dir: Path, model_dir: Path, voices_dir: Path) -> None:
        ArkTtsRuntime, VoiceRegistration = _import_arktts_modules(runtime_dir)
        self.model_dir = model_dir
        self.voices_dir = voices_dir
        self._runtime = ArkTtsRuntime(model_dir, voices_dir)
        self._voice_reg_cls = VoiceRegistration
        self.sample_rate = int(self._runtime.manifest.get("sample_rate") or 44100)

    def _resolve_voice(self, ref_audio: Path | None, ref_text: str | None) -> str:
        if ref_audio is None or not ref_text:
            return "default"
        raw_bytes = ref_audio.read_bytes()
        digest = hashlib.sha256(raw_bytes + b"\0" + ref_text.encode("utf-8")).hexdigest()[:16]
        voice_name = f"vct_ref_{digest}"
        voice_dir = self.voices_dir / voice_name
        if (voice_dir / "meta.json").is_file() and (voice_dir / "codes.npy").is_file():
            return voice_name
        reg = self._voice_reg_cls(
            self.model_dir / "registration", self.voices_dir, str(self._runtime.manifest.get("model_fingerprint") or ""),
        )
        status = reg.status()
        if not status.get("available"):
            raise Audio8Error(f"Zero-shot voice registration unavailable: {status.get('reason') or 'missing registration assets'}")
        reg.register(data=raw_bytes, filename=ref_audio.name, text=ref_text, name=voice_name, overwrite=True)
        return voice_name

    def synthesize(
        self, text: str, output_path: Path, speed: float = 1.0,
        ref_audio: Path | None = None, ref_text: str | None = None,
    ) -> dict[str, Any]:
        valid_speed = validate_speed(speed)
        voice_name = self._resolve_voice(ref_audio, ref_text)
        audio, _codes = self._runtime.synthesize(text=text, voice=voice_name)
        write_wav_array(output_path, audio, self.sample_rate, speed=valid_speed)
        return {"ok": True, "sample_rate": self.sample_rate}

    def close(self) -> None:
        self._runtime = None


class OnnxWorkerClient:
    """Persistent warm subprocess worker running arktts_runtime inside runtime_dir/.venv."""

    def __init__(self, venv_python: Path, runtime_dir: Path, model_dir: Path, voices_dir: Path) -> None:
        cmd = [
            str(venv_python), "-B", "-u", str(Path(__file__).resolve()),
            "--worker", "--runtime-dir", str(runtime_dir), "--model-dir", str(model_dir), "--voices-dir", str(voices_dir),
        ]
        popen_kwargs: dict[str, Any] = {
            "stdin": subprocess.PIPE, "stdout": subprocess.PIPE, "stderr": subprocess.PIPE,
            "text": True, "encoding": "utf-8", "errors": "replace", "bufsize": 1,
        }
        if os.name == "nt":
            popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self._closing = threading.Event()
        self._stderr_lines: deque[str] = deque(maxlen=200)
        self._stderr_thread: threading.Thread | None = None
        self._proc: subprocess.Popen[str] | None = subprocess.Popen(cmd, **popen_kwargs)

        try:
            if self._proc.stdout is None or self._proc.stdin is None:
                raise Audio8Error("Audio8_TTS ONNX worker failed to attach stdio pipes.")
            if self._proc.stderr is not None:
                self._stderr_thread = threading.Thread(
                    target=self._drain_stderr, args=(self._proc.stderr,), name="vct-onnx-stderr", daemon=True
                )
                self._stderr_thread.start()

            ready_line = self._proc.stdout.readline().strip()
            if not ready_line:
                self.close()
                raise Audio8Error(f"Audio8_TTS ONNX worker failed to start: {self._get_stderr_tail()}")
            try:
                ready = json.loads(ready_line)
            except json.JSONDecodeError as exc:
                self.close()
                raise Audio8Error(f"Invalid ONNX worker startup line ({ready_line!r}): {self._get_stderr_tail()}") from exc
            if not isinstance(ready, dict) or not ready.get("ready"):
                err_msg = ready.get("error") if isinstance(ready, dict) else None
                raise Audio8Error(str(err_msg or "Audio8_TTS ONNX worker failed initialization."))
            try:
                self.sample_rate = int(ready.get("sample_rate") or 44100)
            except (TypeError, ValueError) as exc:
                raise Audio8Error(f"Invalid sample_rate in ONNX worker startup payload: {ready!r}") from exc
        except Exception:
            self.close()
            raise

    def _drain_stderr(self, stderr_pipe: Any) -> None:
        try:
            for line in iter(stderr_pipe.readline, ""):
                stripped = line.rstrip("\r\n")
                if stripped:
                    self._stderr_lines.append(stripped)
        except (OSError, ValueError) as exc:
            if not self._closing.is_set():
                print(f"[audio8_onnx] Worker stderr drain stopped unexpectedly: {exc}", file=sys.stderr, flush=True)

    def _get_stderr_tail(self) -> str:
        return "\n".join(list(self._stderr_lines)).strip()[-500:]

    def synthesize(
        self, text: str, output_path: Path, speed: float = 1.0,
        ref_audio: Path | None = None, ref_text: str | None = None,
    ) -> dict[str, Any]:
        valid_speed = validate_speed(speed)
        proc = self._proc
        if proc is None:
            raise Audio8Error("Audio8_TTS ONNX worker is closed.")
        if proc.poll() is not None or proc.stdin is None or proc.stdout is None:
            self.close()
            raise Audio8Error(f"Audio8_TTS ONNX worker process exited unexpectedly: {self._get_stderr_tail()}")
        req = {
            "text": text, "output_path": str(output_path), "speed": valid_speed,
            "reference_audio": str(ref_audio) if ref_audio is not None else None, "reference_text": ref_text,
        }
        try:
            proc.stdin.write(json.dumps(req, ensure_ascii=False) + "\n")
            proc.stdin.flush()
            resp_line = proc.stdout.readline().strip()
        except OSError as exc:
            self.close()
            raise Audio8Error(f"Communication with Audio8_TTS ONNX worker failed: {exc}") from exc
        if not resp_line:
            self.close()
            raise Audio8Error(f"Audio8_TTS ONNX worker closed stdout unexpectedly: {self._get_stderr_tail()}")
        try:
            resp = json.loads(resp_line)
        except json.JSONDecodeError as exc:
            self.close()
            raise Audio8Error(f"Malformed ONNX worker response: {resp_line!r}") from exc
        if not isinstance(resp, dict):
            self.close()
            raise Audio8Error(f"Invalid ONNX worker response type: {resp!r}")
        if not resp.get("ok"):
            raise Audio8Error(str(resp.get("error") or "Audio8_TTS ONNX synthesis failed."))
        return resp

    def close(self) -> None:
        proc = getattr(self, "_proc", None)
        if proc is None:
            return
        self._proc = None
        self._closing.set()
        try:
            if proc.stdin and not proc.stdin.closed:
                proc.stdin.close()
        except OSError as exc:
            print(f"[audio8_onnx] Failed to close worker stdin pipe: {exc}", file=sys.stderr, flush=True)
        if proc.poll() is None:
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=2)
        if self._stderr_thread is not None and self._stderr_thread.is_alive():
            self._stderr_thread.join(timeout=1.0)
        for pipe_name, pipe in (("stdout", proc.stdout), ("stderr", proc.stderr)):
            try:
                if pipe and not pipe.closed:
                    pipe.close()
            except OSError as exc:
                print(f"[audio8_onnx] Failed to close worker {pipe_name} pipe: {exc}", file=sys.stderr, flush=True)


def load_onnx_backend(runtime_dir: Path, model_dir: Path, voices_dir: Path) -> ArkTtsInProcessAdapter | OnnxWorkerClient:
    """Load arktts_runtime in-process when host deps match, or via isolated .venv worker."""
    venv_py = get_venv_python(runtime_dir)
    if venv_py.is_file():
        return OnnxWorkerClient(venv_py, runtime_dir, model_dir, voices_dir)
    if can_run_arktts_inprocess(model_dir):
        return ArkTtsInProcessAdapter(runtime_dir, model_dir, voices_dir)
    raise Audio8Error(
        f"Host Python lacks compatible ONNX TTS dependencies (tokenizers>=0.20, onnxruntime, soundfile, scipy) "
        f"and {venv_py} is not provisioned. Run vct_voiceover({{ action: \"setup\", runtime: \"onnx\" }})."
    )


def _emit_ipc(ipc_out: Any, payload: dict[str, Any]) -> None:
    ipc_out.write(json.dumps(payload, ensure_ascii=False) + "\n")
    ipc_out.flush()


def _run_worker(runtime_dir: Path, model_dir: Path, voices_dir: Path) -> None:
    ipc_out = sys.stdout
    for stream in (ipc_out, sys.stderr, sys.stdin):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    sys.stdout = sys.stderr

    adapter: ArkTtsInProcessAdapter | None = None
    try:
        try:
            adapter = ArkTtsInProcessAdapter(runtime_dir, model_dir, voices_dir)
        except Exception as exc:
            _emit_ipc(ipc_out, {"ready": False, "error": str(exc)})
            sys.exit(1)

        _emit_ipc(ipc_out, {"ready": True, "sample_rate": adapter.sample_rate})
        for line in sys.stdin:
            raw = line.strip()
            if not raw:
                continue
            try:
                req = json.loads(raw)
                if not isinstance(req, dict):
                    raise Audio8Error("Worker request must be a JSON object.")
                text = req.get("text")
                output_raw = req.get("output_path")
                if not isinstance(text, str) or not text.strip():
                    raise Audio8Error("Worker request requires non-empty 'text'.")
                if not isinstance(output_raw, str) or not output_raw.strip():
                    raise Audio8Error("Worker request requires non-empty 'output_path'.")
                valid_speed = validate_speed(req.get("speed", 1.0))
                ref_raw = req.get("reference_audio")
                res = adapter.synthesize(
                    text=text, output_path=Path(output_raw), speed=valid_speed,
                    ref_audio=Path(ref_raw) if ref_raw else None, ref_text=req.get("reference_text") or None,
                )
                _emit_ipc(ipc_out, res)
            except Exception as exc:
                _emit_ipc(ipc_out, {"ok": False, "error": str(exc)})
    finally:
        if adapter is not None:
            adapter.close()
        sys.stdout = ipc_out


def main() -> None:
    parser = argparse.ArgumentParser(description="Audio8_TTS ONNX runtime worker")
    parser.add_argument("--worker", action="store_true", required=True)
    parser.add_argument("--runtime-dir", required=True)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--voices-dir", required=True)
    args = parser.parse_args()
    _run_worker(Path(args.runtime_dir), Path(args.model_dir), Path(args.voices_dir))


if __name__ == "__main__":
    main()
