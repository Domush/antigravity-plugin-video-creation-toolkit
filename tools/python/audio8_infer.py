#!/usr/bin/env python3
"""Edge0-AI/Audio8_TTS dual-runtime (ONNX & PyTorch) inference and setup adapter."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import gc
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from typing import Any
import wave

REPO_URL = "https://github.com/Edge0-AI/Audio8_TTS.git"
DEFAULT_REPO_DIR = Path.home() / ".vct" / "engines" / "Audio8_TTS"
DEFAULT_CACHE_DIR = Path.home() / ".vct" / "models" / "audio8-tts"
VALID_RUNTIMES = ("auto", "onnx", "torch")

MODEL_VARIANTS: dict[str, dict[str, str]] = {
    "0.6b": {"onnx": "Edge0/Audio8-TTS-Preview-0.6B-ONNX-INT4", "torch": "Edge0/Audio8-TTS-Preview-0.6b", "onnx_subdir": "onnx_runtime"},
    "0.1b": {"onnx": "Edge0/audio8-TTS-0.1B-ONNX-INT8", "torch": "Edge0/Audio8-TTS-Preview-0.1b", "onnx_subdir": "onnx_runtime_0_1b_int8"},
}


class Audio8Error(RuntimeError):
    """Explicit fail-fast error for Audio8_TTS validation, setup, or inference failures."""


@dataclass(frozen=True)
class ResolvedTarget:
    """Resolved model variant, runtime backend, repo path, and weights directory."""

    model_variant: str
    runtime: str
    hf_repo: str | None
    repo_dir: Path
    model_dir: Path
    onnx_subdir: str
    is_local_dir: bool


def _has_module(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def _dir_non_empty(path: Path) -> bool:
    if not path.is_dir():
        return False
    try:
        return any(path.iterdir())
    except OSError:
        return False


def resolve_repo_dir(repo_dir: str | Path | None = None) -> Path:
    raw = str(repo_dir or os.environ.get("VCT_AUDIO8_REPO") or "").strip()
    return Path(raw).expanduser().resolve() if raw else DEFAULT_REPO_DIR.resolve()


def resolve_cache_dir(cache_dir: str | Path | None = None) -> Path:
    raw = str(cache_dir or os.environ.get("VCT_TTS_CACHE_DIR") or "").strip()
    return Path(raw).expanduser().resolve() if raw else DEFAULT_CACHE_DIR.resolve()


def _normalize_variant_name(model_spec: str | None) -> str:
    raw = (model_spec or "0.6b").strip()
    if not raw:
        return "0.6b"
    return raw.lower() if raw.lower() in MODEL_VARIANTS else raw


def validate_synthesis_inputs(
    text: str | None, output_path: str | Path | None, speed: float = 1.0,
    reference_audio: str | Path | None = None, reference_text: str | None = None,
) -> tuple[str, Path, float, Path | None, str | None]:
    """Validate synthesis arguments fail-fast before loading models or running inference."""
    clean_text = (text or "").strip()
    if not clean_text:
        raise Audio8Error("Synthesis requires non-empty --text.")

    raw_output = str(output_path or "").strip()
    if not raw_output:
        raise Audio8Error("Synthesis requires non-empty --output (.wav file path).")
    resolved_output = Path(raw_output).expanduser().resolve()

    if not isinstance(speed, (int, float)) or not math.isfinite(float(speed)) or speed <= 0.25 or speed > 4.0:
        raise Audio8Error(f"Invalid speed={speed!r}; must be a finite number in (0.25, 4.0].")

    ref_audio_raw = str(reference_audio or "").strip()
    ref_text_clean = (reference_text or "").strip()
    if bool(ref_audio_raw) != bool(ref_text_clean):
        raise Audio8Error("Zero-shot voice cloning requires both --reference-audio and --reference-text together.")

    resolved_ref_audio: Path | None = None
    if ref_audio_raw:
        resolved_ref_audio = Path(ref_audio_raw).expanduser().resolve()
        if not resolved_ref_audio.is_file():
            raise Audio8Error(f"Reference audio file not found: {resolved_ref_audio}")
        if resolved_ref_audio.stat().st_size == 0:
            raise Audio8Error(f"Reference audio file is empty (0 bytes): {resolved_ref_audio}")

    return clean_text, resolved_output, float(speed), resolved_ref_audio, ref_text_clean or None


def resolve_runtime(runtime: str | None, target_variant: str, repo_dir: Path, model_dir: Path) -> str:
    """Resolve 'auto' to 'onnx' when ONNX repo+weights+onnxruntime exist, else 'torch'."""
    req = (runtime or "auto").strip().lower()
    if req not in VALID_RUNTIMES:
        raise Audio8Error(f"Invalid runtime {runtime!r}; expected one of: {', '.join(VALID_RUNTIMES)}.")
    if req != "auto":
        return req

    onnx_subdir = MODEL_VARIANTS.get(target_variant, {}).get("onnx_subdir", "onnx_runtime")
    onnx_ready = (
        _has_module("onnxruntime")
        and ((repo_dir / onnx_subdir).is_dir() or (repo_dir / "onnx_runtime").is_dir())
        and _dir_non_empty(model_dir)
    )
    if onnx_ready:
        return "onnx"
    if _has_module("torch") and _has_module("transformers"):
        return "torch"
    return "onnx"


def build_target(
    model: str | None, runtime: str | None,
    repo_dir: str | Path | None = None, cache_dir: str | Path | None = None, for_setup: bool = False,
) -> ResolvedTarget:
    """Resolve model variant, runtime, repository directory, and local weights cache path."""
    variant = _normalize_variant_name(model)
    resolved_repo_dir = resolve_repo_dir(repo_dir)
    resolved_cache_dir = resolve_cache_dir(cache_dir)

    candidate_local = Path(variant).expanduser()
    is_local_dir = candidate_local.is_dir()
    if is_local_dir:
        model_dir, hf_repo, onnx_subdir = candidate_local.resolve(), None, "onnx_runtime"
    elif variant in MODEL_VARIANTS:
        model_dir = resolved_cache_dir / variant
        hf_repo, onnx_subdir = None, MODEL_VARIANTS[variant]["onnx_subdir"]
    else:
        slug = re.sub(r"[^a-zA-Z0-9._-]+", "--", variant.strip()).strip("-") or "custom"
        model_dir, hf_repo, onnx_subdir = resolved_cache_dir / slug, variant, "onnx_runtime"

    req_runtime = (runtime or "auto").strip().lower()
    if for_setup and req_runtime == "auto":
        resolved_runtime = "torch" if (_has_module("torch") and _has_module("transformers") and not _has_module("onnxruntime")) else "onnx"
    else:
        resolved_runtime = resolve_runtime(req_runtime, variant, resolved_repo_dir, model_dir)

    if not is_local_dir and variant in MODEL_VARIANTS:
        hf_repo = MODEL_VARIANTS[variant][resolved_runtime]

    return ResolvedTarget(variant, resolved_runtime, hf_repo, resolved_repo_dir, model_dir, onnx_subdir, is_local_dir)


def format_setup_instructions(target: ResolvedTarget, missing_reason: str) -> str:
    """Format clear manual + MCP setup instructions when Audio8_TTS assets are missing."""
    lines = [
        missing_reason,
        "Setup options:",
        f'  1. MCP tool: vct_voiceover({{ action: "setup", modelVariant: "{target.model_variant}", runtime: "{target.runtime}" }})',
    ]
    if target.runtime == "onnx":
        lines.append(f'  2. Manual clone: git clone {REPO_URL} "{target.repo_dir}"')
    if target.hf_repo:
        lines.append(f'  3. Manual weights: hf download {target.hf_repo} --local-dir "{target.model_dir}"')
    return "\n".join(lines)


def _find_onnx_runtime_dir(target: ResolvedTarget) -> Path | None:
    for subdir in (target.onnx_subdir, "onnx_runtime", "onnx_runtime_0_1b_int8"):
        candidate = target.repo_dir / subdir
        if candidate.is_dir():
            return candidate
    return None


def _find_infer_script(search_dir: Path) -> Path | None:
    for rel in ("audio8_tts_infer.py", "infer.py", "scripts/infer.py", "scripts/audio8_tts_infer.py"):
        candidate = search_dir / rel
        if candidate.is_file():
            return candidate
    return None


def inspect_wav_metadata(wav_path: Path) -> tuple[int, float]:
    """Verify non-empty WAV file and extract (sample_rate, duration_sec)."""
    if not wav_path.is_file():
        raise Audio8Error(f"Synthesized WAV output was not created: {wav_path}")
    size = wav_path.stat().st_size
    if size <= 44:
        raise Audio8Error(f"Synthesized WAV output is empty or truncated ({size} bytes): {wav_path}")

    try:
        with wave.open(str(wav_path), "rb") as wf:
            sr, frames = int(wf.getframerate()), int(wf.getnframes())
            if sr <= 0 or frames <= 0:
                raise Audio8Error(f"Synthesized WAV has invalid audio stream (sr={sr}, frames={frames}): {wav_path}")
            return sr, round(frames / float(sr), 3)
    except wave.Error as wave_err:
        if _has_module("soundfile"):
            import soundfile as sf  # type: ignore

            info = sf.info(str(wav_path))
            if info.samplerate <= 0 or info.frames <= 0:
                raise Audio8Error(f"Synthesized WAV has invalid stream metadata: {wav_path}") from wave_err
            return int(info.samplerate), round(float(info.duration), 3)
        raise Audio8Error(f"Failed to read WAV header from {wav_path}: {wave_err}") from wave_err


def _write_wav_array(output_path: Path, audio_data: Any, sample_rate: int) -> None:
    import numpy as np  # type: ignore

    arr = np.asarray(audio_data, dtype=np.float32).squeeze()
    if arr.size == 0:
        raise Audio8Error("TTS model returned 0 audio samples.")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    if _has_module("soundfile"):
        import soundfile as sf  # type: ignore

        sf.write(str(output_path), arr, int(sample_rate), subtype="PCM_16")
        return

    pcm16 = (np.clip(arr, -1.0, 1.0) * 32767.0).astype(np.int16)
    with wave.open(str(output_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        wf.writeframes(pcm16.tobytes())


class Audio8Engine:
    """Reusable Audio8_TTS engine keeping loaded runtime metadata/models warm across requests."""

    def __init__(self, repo_dir: str | Path | None = None, cache_dir: str | Path | None = None) -> None:
        self.repo_dir = resolve_repo_dir(repo_dir)
        self.cache_dir = resolve_cache_dir(cache_dir)
        self._state: dict[str, Any] | None = None

    @property
    def is_loaded(self) -> bool:
        return self._state is not None

    @property
    def loaded_variant(self) -> str | None:
        return self._state["target"].model_variant if self._state else None

    @property
    def loaded_runtime(self) -> str | None:
        return self._state["target"].runtime if self._state else None

    def setup(self, model: str = "0.6b", runtime: str = "auto", repo_dir: str | Path | None = None, cache_dir: str | Path | None = None) -> dict[str, Any]:
        """Clone Audio8_TTS repository (for ONNX) and download Hugging Face model weights."""
        eff_repo = resolve_repo_dir(repo_dir or self.repo_dir)
        eff_cache = resolve_cache_dir(cache_dir or self.cache_dir)
        target = build_target(model, runtime, eff_repo, eff_cache, for_setup=True)

        if target.runtime == "onnx" and not _dir_non_empty(target.repo_dir):
            target.repo_dir.parent.mkdir(parents=True, exist_ok=True)
            try:
                subprocess.run(
                    ["git", "clone", "--depth", "1", REPO_URL, str(target.repo_dir)],
                    check=True, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
                )
            except FileNotFoundError as exc:
                raise Audio8Error("git is required to clone Edge0-AI/Audio8_TTS during setup.") from exc
            except subprocess.CalledProcessError as exc:
                err_msg = (exc.stderr or exc.stdout or str(exc)).strip()
                raise Audio8Error(f"Failed to clone {REPO_URL} into {target.repo_dir}: {err_msg}") from exc

        if not target.is_local_dir and not _dir_non_empty(target.model_dir):
            if not _has_module("huggingface_hub"):
                raise Audio8Error("Missing Python package 'huggingface_hub'. Install with: pip install huggingface_hub")
            if not target.hf_repo:
                raise Audio8Error(f"No Hugging Face repository ID resolved for model '{target.model_variant}'.")
            from huggingface_hub import snapshot_download  # type: ignore

            target.model_dir.mkdir(parents=True, exist_ok=True)
            try:
                snapshot_download(repo_id=target.hf_repo, local_dir=str(target.model_dir))
            except Exception as exc:
                raise Audio8Error(f"Failed to download model '{target.hf_repo}' to {target.model_dir}: {exc}") from exc

        return {"ok": True, "modelVariant": target.model_variant, "runtime": target.runtime, "repoDir": str(target.repo_dir), "modelDir": str(target.model_dir)}

    def ensure_loaded(self, model_variant: str = "0.6b", runtime: str = "auto", auto_download: bool = False) -> dict[str, Any]:
        """Ensure the requested variant/runtime is ready and warm, hot-swapping if changed."""
        target = build_target(model_variant, runtime, self.repo_dir, self.cache_dir, for_setup=False)
        if self._state is not None:
            cur: ResolvedTarget = self._state["target"]
            if cur.model_variant == target.model_variant and cur.runtime == target.runtime:
                return self._state
            self._state = None
            gc.collect()

        if auto_download:
            missing_onnx_repo = target.runtime == "onnx" and _find_onnx_runtime_dir(target) is None
            missing_weights = not target.is_local_dir and not _dir_non_empty(target.model_dir)
            if missing_onnx_repo or missing_weights:
                self.setup(model=model_variant, runtime=target.runtime)
                target = build_target(model_variant, target.runtime, self.repo_dir, self.cache_dir)

        self._state = self._load_onnx_state(target) if target.runtime == "onnx" else self._load_torch_state(target)
        return self._state

    def _load_onnx_state(self, target: ResolvedTarget) -> dict[str, Any]:
        if not _has_module("onnxruntime"):
            raise Audio8Error("Missing Python package 'onnxruntime'. Install with: pip install onnxruntime soundfile huggingface_hub")
        runtime_dir = _find_onnx_runtime_dir(target)
        if runtime_dir is None:
            raise Audio8Error(format_setup_instructions(target, f"Audio8_TTS ONNX runtime directory not found under {target.repo_dir}."))
        infer_script = _find_infer_script(runtime_dir) or _find_infer_script(target.repo_dir)
        if infer_script is None:
            raise Audio8Error(format_setup_instructions(target, f"Audio8_TTS inference script not found inside {runtime_dir}."))
        if not _dir_non_empty(target.model_dir):
            raise Audio8Error(format_setup_instructions(target, f"Audio8_TTS ONNX model weights not found at {target.model_dir}."))

        inproc_engine = self._try_load_inprocess_onnx(runtime_dir, infer_script, target.model_dir)
        return {"target": target, "runtime_dir": runtime_dir, "infer_script": infer_script, "inproc_engine": inproc_engine}

    def _try_load_inprocess_onnx(self, runtime_dir: Path, infer_script: Path, model_dir: Path) -> Any:
        dir_str = str(runtime_dir)
        if dir_str not in sys.path:
            sys.path.insert(0, dir_str)
        try:
            spec = importlib.util.spec_from_file_location("audio8_repo_infer", str(infer_script))
            if spec is None or spec.loader is None:
                return None
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            for cls_name in ("Audio8TTS", "Audio8OnnxTTS", "Audio8Engine", "TTSEngine"):
                cls = getattr(mod, cls_name, None)
                if callable(cls):
                    try:
                        return cls(model_dir=str(model_dir))
                    except TypeError:
                        return cls(str(model_dir))
        except (ImportError, AttributeError, OSError):
            return None
        return None

    def _load_torch_state(self, target: ResolvedTarget) -> dict[str, Any]:
        if not _has_module("torch") or not _has_module("transformers"):
            raise Audio8Error("PyTorch TTS runtime requires 'torch' and 'transformers'. Install with: pip install torch transformers soundfile huggingface_hub")
        if not _dir_non_empty(target.model_dir):
            raise Audio8Error(format_setup_instructions(target, f"Audio8_TTS PyTorch model weights not found at {target.model_dir}."))

        from transformers import AutoModel, pipeline  # type: ignore

        model_source = str(target.model_dir)
        try:
            return {"target": target, "torch_kind": "automodel", "model": AutoModel.from_pretrained(model_source, trust_remote_code=True)}
        except Exception as auto_err:
            try:
                return {"target": target, "torch_kind": "pipeline", "model": pipeline("text-to-speech", model=model_source, trust_remote_code=True)}
            except Exception as pipe_err:
                infer_script = _find_infer_script(target.repo_dir)
                if infer_script is not None:
                    return {"target": target, "torch_kind": "script", "infer_script": infer_script}
                raise Audio8Error(f"Failed to load PyTorch model from {model_source} (AutoModel: {auto_err}; pipeline: {pipe_err})") from pipe_err

    def synthesize(
        self, text: str, output_path: str | Path, model_variant: str = "0.6b", runtime: str = "auto",
        speed: float = 1.0, reference_audio: str | Path | None = None, reference_text: str | None = None,
        auto_download: bool = False,
    ) -> dict[str, Any]:
        """Synthesize speech to output_path WAV and return structured timing/audio metadata."""
        clean_text, resolved_output, valid_speed, resolved_ref_audio, clean_ref_text = validate_synthesis_inputs(
            text=text, output_path=output_path, speed=speed, reference_audio=reference_audio, reference_text=reference_text
        )
        state = self.ensure_loaded(model_variant=model_variant, runtime=runtime, auto_download=auto_download)
        target: ResolvedTarget = state["target"]
        resolved_output.parent.mkdir(parents=True, exist_ok=True)

        t0 = time.perf_counter()
        if target.runtime == "onnx":
            self._run_onnx_synthesis(state, clean_text, resolved_output, valid_speed, resolved_ref_audio, clean_ref_text)
        else:
            self._run_torch_synthesis(state, clean_text, resolved_output, valid_speed, resolved_ref_audio, clean_ref_text)
        inference_ms = int(round((time.perf_counter() - t0) * 1000))

        sample_rate, duration_sec = inspect_wav_metadata(resolved_output)
        return {
            "ok": True, "outputPath": str(resolved_output), "durationSec": duration_sec,
            "sampleRate": sample_rate, "modelVariant": target.model_variant,
            "runtime": target.runtime, "inferenceMs": inference_ms,
        }

    def _run_infer_cli(
        self, infer_script: Path, work_dir: Path, model_arg: str, text: str, output_path: Path, speed: float, ref_audio: Path | None, ref_text: str | None
    ) -> None:
        cmd = [sys.executable, "-B", str(infer_script), "--model", model_arg, "--text", text, "--output", str(output_path)]
        if abs(speed - 1.0) > 1e-4:
            cmd.extend(["--speed", f"{speed:.3f}"])
        if ref_audio is not None and ref_text:
            cmd.extend(["--reference-audio", str(ref_audio), "--reference-text", ref_text])
        try:
            subprocess.run(cmd, cwd=str(work_dir), check=True, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300)
        except subprocess.TimeoutExpired as exc:
            raise Audio8Error(f"Audio8_TTS inference timed out after 300s ({infer_script.name}).") from exc
        except subprocess.CalledProcessError as exc:
            detail = (exc.stderr or exc.stdout or str(exc)).strip()
            raise Audio8Error(f"Audio8_TTS inference failed: {detail[:600]}") from exc

    def _run_onnx_synthesis(self, state: dict[str, Any], text: str, output_path: Path, speed: float, ref_audio: Path | None, ref_text: str | None) -> None:
        target: ResolvedTarget = state["target"]
        inproc = state.get("inproc_engine")
        if inproc is not None and hasattr(inproc, "synthesize"):
            kwargs: dict[str, Any] = {"text": text, "output_path": str(output_path), "speed": speed}
            if ref_audio is not None and ref_text:
                kwargs["reference_audio"], kwargs["reference_text"] = str(ref_audio), ref_text
            inproc.synthesize(**kwargs)
            return
        self._run_infer_cli(state["infer_script"], state["runtime_dir"], str(target.model_dir), text, output_path, speed, ref_audio, ref_text)

    def _run_torch_synthesis(self, state: dict[str, Any], text: str, output_path: Path, speed: float, ref_audio: Path | None, ref_text: str | None) -> None:
        target, kind = state["target"], state["torch_kind"]
        if kind == "script":
            self._run_infer_cli(state["infer_script"], target.repo_dir, str(target.model_dir), text, output_path, speed, ref_audio, ref_text)
            return
        model = state["model"]
        if kind == "pipeline":
            fwd = {"reference_audio": str(ref_audio), "reference_text": ref_text} if (ref_audio and ref_text) else {}
            out = model(text, forward_params=fwd) if fwd else model(text)
            _write_wav_array(output_path, out.get("audio"), int(out.get("sampling_rate") or 44100))
            return
        if hasattr(model, "synthesize"):
            kwargs: dict[str, Any] = {"text": text, "speed": speed}
            if ref_audio is not None and ref_text:
                kwargs["reference_audio"], kwargs["reference_text"] = str(ref_audio), ref_text
            res = model.synthesize(**kwargs)
            if isinstance(res, tuple) and len(res) == 2:
                _write_wav_array(output_path, res[0], int(res[1]))
                return
            if isinstance(res, dict) and "audio" in res:
                _write_wav_array(output_path, res["audio"], int(res.get("sampling_rate") or 44100))
                return
        raise Audio8Error(f"Loaded PyTorch model at {target.model_dir} does not expose a compatible synthesize() or pipeline() interface.")


def _fail(message: str, code: int = 1) -> None:
    print(f"Error: {message}", file=sys.stderr)
    sys.exit(code)


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="VCT Audio8_TTS inference and setup CLI")
    parser.add_argument("--setup", action="store_true", help="Clone Audio8_TTS repo and download model weights")
    parser.add_argument("--text", default="", help="Text to synthesize")
    parser.add_argument("--output", default="", help="Destination .wav file path")
    parser.add_argument("--model", default="0.6b", help="Model variant (0.6b, 0.1b, HF repo ID, or local dir)")
    parser.add_argument("--runtime", default="auto", choices=list(VALID_RUNTIMES), help="Execution runtime")
    parser.add_argument("--speed", type=float, default=1.0, help="Speech speed multiplier (0.25..4.0)")
    parser.add_argument("--reference-audio", default="", help="Reference .wav path for zero-shot cloning")
    parser.add_argument("--reference-text", default="", help="Verbatim transcript for --reference-audio")
    parser.add_argument("--repo-dir", default="", help="Audio8_TTS git clone path")
    parser.add_argument("--cache-dir", default="", help="Local model weights cache directory")
    parser.add_argument("--auto-download", action="store_true", help="Auto-download missing repo/weights")
    args = parser.parse_args()

    try:
        engine = Audio8Engine(repo_dir=args.repo_dir or None, cache_dir=args.cache_dir or None)
        if args.setup:
            result = engine.setup(model=args.model, runtime=args.runtime)
        else:
            result = engine.synthesize(
                text=args.text, output_path=args.output, model_variant=args.model, runtime=args.runtime,
                speed=args.speed, reference_audio=args.reference_audio or None, reference_text=args.reference_text or None,
                auto_download=args.auto_download,
            )
    except Audio8Error as exc:
        _fail(str(exc))
    except Exception as exc:
        _fail(f"Unexpected Audio8_TTS error: {exc}")

    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
