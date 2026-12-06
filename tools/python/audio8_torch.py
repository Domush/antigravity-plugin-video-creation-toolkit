#!/usr/bin/env python3
"""PyTorch/HuggingFace synthesis and script-runner helpers for Audio8_TTS."""

from __future__ import annotations

from pathlib import Path
import subprocess
import sys
from typing import Any, Callable

from audio8_media import Audio8Error, has_module, write_wav_array


def find_infer_script(search_dir: Path) -> Path | None:
    """Locate an Audio8_TTS CLI inference script within search_dir."""
    for rel in ("audio8_tts_infer.py", "infer.py", "scripts/infer.py", "scripts/audio8_tts_infer.py"):
        candidate = search_dir / rel
        if candidate.is_file():
            return candidate
    return None


def run_infer_cli(
    infer_script: Path,
    work_dir: Path,
    model_arg: str,
    text: str,
    output_path: Path,
    speed: float,
    ref_audio: Path | None,
    ref_text: str | None,
) -> None:
    """Execute a repository CLI inference script in a subprocess."""
    cmd = [sys.executable, "-B", str(infer_script), "--model", model_arg, "--text", text, "--output", str(output_path)]
    if abs(speed - 1.0) > 1e-4:
        cmd.extend(["--speed", f"{speed:.3f}"])
    if ref_audio is not None and ref_text:
        cmd.extend(["--reference-audio", str(ref_audio), "--reference-text", ref_text])
    try:
        subprocess.run(
            cmd,
            cwd=str(work_dir),
            check=True,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=300,
        )
    except subprocess.TimeoutExpired as exc:
        raise Audio8Error(f"Audio8_TTS inference timed out after 300s ({infer_script.name}).") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or exc.stdout or str(exc)).strip()
        raise Audio8Error(f"Audio8_TTS inference failed: {detail[:600]}") from exc


def load_torch_state(
    target: Any,
    dir_non_empty_fn: Callable[[Path], bool],
    setup_instructions_fn: Callable[[Any, str], str],
) -> dict[str, Any]:
    """Load PyTorch AutoModel, HuggingFace pipeline, or repo inference script state."""
    if not has_module("torch") or not has_module("transformers"):
        raise Audio8Error(
            "PyTorch TTS runtime requires 'torch' and 'transformers'. "
            "Install with: pip install torch transformers soundfile huggingface_hub"
        )
    if not dir_non_empty_fn(target.model_dir):
        raise Audio8Error(
            setup_instructions_fn(target, f"Audio8_TTS PyTorch model weights not found at {target.model_dir}.")
        )

    from transformers import AutoModel, pipeline  # type: ignore

    model_source = str(target.model_dir)
    try:
        return {
            "target": target,
            "torch_kind": "automodel",
            "model": AutoModel.from_pretrained(model_source, trust_remote_code=True),
        }
    except Exception as auto_err:
        try:
            return {
                "target": target,
                "torch_kind": "pipeline",
                "model": pipeline("text-to-speech", model=model_source, trust_remote_code=True),
            }
        except Exception as pipe_err:
            infer_script = find_infer_script(target.repo_dir)
            if infer_script is not None:
                return {"target": target, "torch_kind": "script", "infer_script": infer_script}
            raise Audio8Error(
                f"Failed to load PyTorch model from {model_source} (AutoModel: {auto_err}; pipeline: {pipe_err})"
            ) from pipe_err


def run_torch_synthesis(
    state: dict[str, Any],
    text: str,
    output_path: Path,
    speed: float,
    ref_audio: Path | None,
    ref_text: str | None,
) -> None:
    """Run PyTorch TTS inference for script, pipeline, or AutoModel backends."""
    target, kind = state["target"], state["torch_kind"]
    if kind == "script":
        run_infer_cli(
            state["infer_script"],
            target.repo_dir,
            str(target.model_dir),
            text,
            output_path,
            speed,
            ref_audio,
            ref_text,
        )
        return

    model = state["model"]
    if kind == "pipeline":
        fwd = {"reference_audio": str(ref_audio), "reference_text": ref_text} if (ref_audio and ref_text) else {}
        out = model(text, forward_params=fwd) if fwd else model(text)
        write_wav_array(output_path, out.get("audio"), int(out.get("sampling_rate") or 44100), speed=speed)
        return

    if hasattr(model, "synthesize"):
        kwargs: dict[str, Any] = {"text": text, "speed": speed}
        if ref_audio is not None and ref_text:
            kwargs["reference_audio"], kwargs["reference_text"] = str(ref_audio), ref_text
        res = model.synthesize(**kwargs)
        if isinstance(res, tuple) and len(res) == 2:
            write_wav_array(output_path, res[0], int(res[1]))
            return
        if isinstance(res, dict) and "audio" in res:
            write_wav_array(output_path, res["audio"], int(res.get("sampling_rate") or 44100))
            return

    raise Audio8Error(
        f"Loaded PyTorch model at {target.model_dir} does not expose a compatible synthesize() or pipeline() interface."
    )
