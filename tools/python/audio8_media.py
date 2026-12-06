#!/usr/bin/env python3
"""Shared audio/WAV writing, speed adjustment, and validation utilities for Audio8_TTS."""

from __future__ import annotations

import importlib.util
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Any
import wave


class Audio8Error(RuntimeError):
    """Explicit fail-fast error for Audio8_TTS validation, setup, or inference failures."""


def has_module(name: str) -> bool:
    """Return True if the named Python module can be resolved without importing it."""
    return importlib.util.find_spec(name) is not None


def validate_speed(speed: Any) -> float:
    """Validate finite speech speed multiplier in (0.25, 4.0]."""
    if isinstance(speed, bool):
        raise Audio8Error(f"Invalid speed={speed!r}; must be a finite number in (0.25, 4.0].")
    try:
        val = float(speed)
    except (TypeError, ValueError) as exc:
        raise Audio8Error(f"Invalid speed={speed!r}; must be a finite number in (0.25, 4.0].") from exc
    if not math.isfinite(val) or val <= 0.25 or val > 4.0:
        raise Audio8Error(f"Invalid speed={speed!r}; must be a finite number in (0.25, 4.0].")
    return val


def _build_atempo_filter(speed: float) -> str:
    remaining = validate_speed(speed)
    factors: list[float] = []
    while remaining > 2.0 + 1e-6:
        factors.append(2.0)
        remaining /= 2.0
    while remaining < 0.5 - 1e-6:
        factors.append(0.5)
        remaining /= 0.5
    factors.append(remaining)
    return ",".join(f"atempo={f:.6f}" for f in factors)


def _apply_ffmpeg_speed(src_wav: Path, dst_wav: Path, speed: float) -> None:
    atempo_filter = _build_atempo_filter(speed)
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise Audio8Error("ffmpeg is required to apply --speed != 1.0 with Audio8_TTS runtime.")
    cmd = [ffmpeg, "-y", "-v", "error", "-i", str(src_wav), "-filter:a", atempo_filter, str(dst_wav)]
    try:
        subprocess.run(cmd, check=True, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
    except subprocess.TimeoutExpired as exc:
        raise Audio8Error("ffmpeg speed adjustment timed out after 120s.") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or exc.stdout or str(exc)).strip()
        raise Audio8Error(f"Failed to adjust speech speed via ffmpeg: {detail[:400]}") from exc


def write_wav_array(output_path: Path, audio_data: Any, sample_rate: int, speed: float = 1.0) -> None:
    """Write float audio waveform to PCM_16 WAV, optionally applying pitch-preserving atempo."""
    valid_speed = validate_speed(speed)
    import numpy as np  # type: ignore

    arr = np.asarray(audio_data, dtype=np.float32).squeeze()
    if arr.size == 0:
        raise Audio8Error("TTS model returned 0 audio samples.")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    needs_speed = abs(valid_speed - 1.0) > 1e-4

    raw_target = output_path
    tmp_path: Path | None = None
    if needs_speed:
        fd, raw_tmp = tempfile.mkstemp(prefix=".vct_speed_", suffix=".wav", dir=str(output_path.parent))
        os.close(fd)
        tmp_path = Path(raw_tmp)
        raw_target = tmp_path

    try:
        if has_module("soundfile"):
            import soundfile as sf  # type: ignore

            sf.write(str(raw_target), arr, int(sample_rate), subtype="PCM_16")
        else:
            pcm16 = (np.clip(arr, -1.0, 1.0) * 32767.0).astype(np.int16)
            with wave.open(str(raw_target), "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(int(sample_rate))
                wf.writeframes(pcm16.tobytes())
        if needs_speed and tmp_path is not None:
            _apply_ffmpeg_speed(tmp_path, output_path, valid_speed)
    finally:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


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
        if has_module("soundfile"):
            import soundfile as sf  # type: ignore

            info = sf.info(str(wav_path))
            if info.samplerate <= 0 or info.frames <= 0:
                raise Audio8Error(f"Synthesized WAV has invalid stream metadata: {wav_path}") from wave_err
            return int(info.samplerate), round(float(info.duration), 3)
        raise Audio8Error(f"Failed to read WAV header from {wav_path}: {wave_err}") from wave_err
