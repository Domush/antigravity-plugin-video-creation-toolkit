#!/usr/bin/env python3
"""Audio BPM, beat grid, downbeat, and onset extractor powered by librosa."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import sys
from typing import Any


def fail(message: str, code: int = 1) -> None:
    print(f"Error: {message}", file=sys.stderr)
    sys.exit(code)


def slugify(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower()
    return cleaned or "audio"


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="VCT librosa beat and onset extraction CLI")
    parser.add_argument("--input", required=True, help="Path to local audio or video file")
    parser.add_argument("--fps", type=float, default=30.0, help="Project FPS for frame alignment (default: 30)")
    parser.add_argument("--sensitivity", type=float, default=0.5, help="Onset sensitivity 0.1..1.0 (default: 0.5)")
    parser.add_argument("--out-dir", default="", help="Optional output directory for beat_sync JSON artifact")
    args = parser.parse_args()

    input_path = Path(args.input).resolve()
    if not input_path.is_file():
        fail(f"Audio input file not found: {input_path}")
    if args.fps <= 0 or args.fps > 240:
        fail("--fps must be in (0, 240] (greater than 0 and at most 240).")
    if args.sensitivity <= 0.0 or args.sensitivity > 1.0:
        fail("--sensitivity must be between 0.0 (exclusive) and 1.0 (inclusive).")

    try:
        import librosa  # type: ignore
        import numpy as np  # type: ignore
    except ImportError as exc:
        fail(f"Missing audio analysis dependency ({exc.name}). Install with: pip install librosa numpy")

    try:
        y, sr = librosa.load(str(input_path), sr=None, mono=True)
    except Exception as exc:
        fail(f"Failed to load audio from {input_path}: {exc}")

    if y is None or y.size == 0 or not sr or sr <= 0:
        fail(f"Audio stream is empty (0 samples) in {input_path}.")
    duration_sec = round(float(librosa.get_duration(y=y, sr=sr)), 3)

    tempo_raw, beat_frames_audio = librosa.beat.beat_track(y=y, sr=sr)
    if isinstance(tempo_raw, np.ndarray):
        bpm = round(float(tempo_raw.item() if tempo_raw.size == 1 else tempo_raw[0]), 2)
    else:
        bpm = round(float(tempo_raw), 2)

    beat_times = librosa.frames_to_time(beat_frames_audio, sr=sr)
    beats_sec = [round(float(t), 3) for t in beat_times]
    beat_frames = [int(round(t * args.fps)) for t in beat_times]
    downbeats_sec = [beats_sec[i] for i in range(0, len(beats_sec), 4)]

    delta = round(0.05 + (1.0 - args.sensitivity) * 0.25, 4)
    onset_frames_audio = librosa.onset.onset_detect(y=y, sr=sr, delta=delta, backtrack=True)
    onset_times = librosa.frames_to_time(onset_frames_audio, sr=sr)
    onsets_sec = [round(float(t), 3) for t in onset_times]
    onset_frames = [int(round(t * args.fps)) for t in onset_times]

    payload: dict[str, Any] = {
        "ok": True,
        "inputPath": str(input_path),
        "durationSec": duration_sec,
        "sampleRate": int(sr),
        "fps": args.fps,
        "sensitivity": args.sensitivity,
        "bpm": bpm,
        "beatCount": len(beats_sec),
        "onsetCount": len(onsets_sec),
        "beatsSec": beats_sec,
        "beatFrames": beat_frames,
        "downbeatsSec": downbeats_sec,
        "onsetsSec": onsets_sec,
        "onsetFrames": onset_frames,
        "artifactPath": None,
    }

    if args.out_dir:
        out_dir = Path(args.out_dir).resolve()
        out_dir.mkdir(parents=True, exist_ok=True)
        artifact_path = out_dir / f"{slugify(input_path.stem)}_beat_sync.json"
        payload["artifactPath"] = str(artifact_path)
        artifact_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")

    print(json.dumps(payload, ensure_ascii=False))


if __name__ == "__main__":
    main()
