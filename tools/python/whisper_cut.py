#!/usr/bin/env python3
"""Local Whisper transcription and silence/retake rough-cut CLI."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
from typing import Any
import unicodedata

VALID_WHISPER_MODELS = {"tiny", "base", "small", "medium", "large-v3", "turbo"}


def fail(message: str, code: int = 1) -> None:
    print(f"Error: {message}", file=sys.stderr)
    sys.exit(code)


def slugify(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower()
    return cleaned or "recording"


def probe_media_info(input_path: Path, ffprobe_bin: str) -> tuple[float | None, bool]:
    cmd = [
        ffprobe_bin,
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(input_path),
    ]
    try:
        proc = subprocess.run(
            cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=True, timeout=30
        )
    except FileNotFoundError:
        fail(f"Required binary '{ffprobe_bin}' not found in PATH.")
    except subprocess.TimeoutExpired:
        fail(f"ffprobe timed out after 30s on {input_path}.")
    except subprocess.CalledProcessError as exc:
        fail(f"ffprobe failed on {input_path}: {(exc.stderr or '').strip() or exc}")

    try:
        data = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError as exc:
        fail(f"ffprobe returned invalid JSON for {input_path}: {exc}")
    streams = data.get("streams") or []
    has_video = any(s.get("codec_type") == "video" for s in streams)
    dur_raw = (data.get("format") or {}).get("duration")
    dur = round(float(dur_raw), 3) if dur_raw else None
    return dur, has_video


def transcribe_with_faster_whisper(input_path: Path, model_name: str, language: str | None, initial_prompt: str | None = None, use_vad: bool = True) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    from faster_whisper import WhisperModel  # type: ignore

    model = WhisperModel(model_name, device="auto", compute_type="int8")
    kwargs: dict[str, Any] = {"word_timestamps": True, "vad_filter": use_vad}
    if language:
        kwargs["language"] = language
    if initial_prompt:
        kwargs["initial_prompt"] = initial_prompt
    seg_iter, info = model.transcribe(str(input_path), **kwargs)

    words: list[dict[str, Any]] = []
    segments: list[dict[str, Any]] = []
    for idx, seg in enumerate(seg_iter, start=1):
        seg_text = (seg.text or "").strip()
        segments.append(
            {
                "id": idx,
                "startSec": round(float(seg.start), 3),
                "endSec": round(float(seg.end), 3),
                "text": seg_text,
            }
        )
        for w in getattr(seg, "words", None) or []:
            w_text = (w.word or "").strip()
            if not w_text:
                continue
            words.append(
                {
                    "word": w_text,
                    "startSec": round(float(w.start), 3),
                    "endSec": round(float(w.end), 3),
                    "confidence": round(float(getattr(w, "probability", 1.0) or 1.0), 3),
                }
            )

    meta = {
        "engine": "faster-whisper",
        "language": getattr(info, "language", language or "unknown"),
        "languageProbability": round(float(getattr(info, "language_probability", 1.0) or 1.0), 3),
        "durationSec": round(float(getattr(info, "duration", 0.0) or 0.0), 3),
    }
    return meta, words, segments


def transcribe_with_openai_whisper(input_path: Path, model_name: str, language: str | None, initial_prompt: str | None = None) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    import whisper  # type: ignore

    model = whisper.load_model(model_name)
    kwargs: dict[str, Any] = {"word_timestamps": True}
    if language:
        kwargs["language"] = language
    if initial_prompt:
        kwargs["initial_prompt"] = initial_prompt
    result = model.transcribe(str(input_path), **kwargs)

    words: list[dict[str, Any]] = []
    segments: list[dict[str, Any]] = []
    for idx, seg in enumerate(result.get("segments") or [], start=1):
        seg_text = (seg.get("text") or "").strip()
        segments.append(
            {
                "id": idx,
                "startSec": round(float(seg.get("start", 0.0)), 3),
                "endSec": round(float(seg.get("end", 0.0)), 3),
                "text": seg_text,
            }
        )
        for w in seg.get("words") or []:
            w_text = (w.get("word") or "").strip()
            if not w_text:
                continue
            words.append(
                {
                    "word": w_text,
                    "startSec": round(float(w.get("start", 0.0)), 3),
                    "endSec": round(float(w.get("end", 0.0)), 3),
                    "confidence": round(float(w.get("probability", 1.0) or 1.0), 3),
                }
            )

    last_end = segments[-1]["endSec"] if segments else 0.0
    meta = {
        "engine": "openai-whisper",
        "language": result.get("language") or language or "unknown",
        "languageProbability": 1.0,
        "durationSec": last_end,
    }
    return meta, words, segments


def run_transcription(input_path: Path, model_name: str, language: str | None, initial_prompt: str | None = None, use_vad: bool = True) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    try:
        return transcribe_with_faster_whisper(input_path, model_name, language, initial_prompt=initial_prompt, use_vad=use_vad)
    except ImportError as fw_exc:
        if fw_exc.name and fw_exc.name != "faster_whisper":
            fail(f"Failed to load 'faster-whisper' dependency '{fw_exc.name}': {fw_exc}")
        fw_msg = str(fw_exc)

    try:
        return transcribe_with_openai_whisper(input_path, model_name, language, initial_prompt=initial_prompt)
    except ImportError as ow_exc:
        if ow_exc.name and ow_exc.name != "whisper":
            fail(f"Failed to load 'openai-whisper' dependency '{ow_exc.name}': {ow_exc}")
        fail(
            f"Neither 'faster-whisper' ({fw_msg}) nor 'openai-whisper' ({ow_exc}) is installed. "
            "Install with: pip install faster-whisper"
        )


def _clean_token(text: str) -> str:
    return "".join(
        ch for ch in text.lower() if unicodedata.category(ch)[0] in ("L", "M", "N")
    )


def normalize_tokens(words: list[dict[str, Any] | str]) -> list[str]:
    tokens: list[str] = []
    for w in words:
        raw = w if isinstance(w, str) else w.get("word", "")
        if not isinstance(raw, str):
            raise TypeError(f"Expected word string, got {type(raw).__name__}")
        cleaned = _clean_token(raw)
        if cleaned:
            tokens.append(cleaned)
    return tokens


def build_utterance_chunks(words: list[dict[str, Any]], gap_threshold_sec: float = 0.25) -> list[dict[str, Any]]:
    if not words:
        return []
    chunks: list[list[dict[str, Any]]] = [[words[0]]]
    for w in words[1:]:
        prev = chunks[-1][-1]
        gap = w["startSec"] - prev["endSec"]
        ends_sentence = prev["word"].endswith((".", "!", "?"))
        if gap >= gap_threshold_sec or ends_sentence:
            chunks.append([w])
        else:
            chunks[-1].append(w)

    out: list[dict[str, Any]] = []
    for grp in chunks:
        tokens = normalize_tokens(grp)
        out.append(
            {
                "startSec": grp[0]["startSec"],
                "endSec": grp[-1]["endSec"],
                "text": " ".join(w["word"] for w in grp).strip(),
                "tokens": tokens,
            }
        )
    return out


def detect_silence_cuts(
    words: list[dict[str, Any]], total_duration: float, min_silence_sec: float
) -> list[dict[str, Any]]:
    if not words:
        return []
    cuts: list[dict[str, Any]] = []
    if words[0]["startSec"] >= min_silence_sec:
        cuts.append(
            {
                "reason": "silence",
                "startSec": 0.0,
                "endSec": round(words[0]["startSec"], 3),
                "confidence": 0.95,
                "text": "",
            }
        )

    for i in range(len(words) - 1):
        gap_start = words[i]["endSec"]
        gap_end = words[i + 1]["startSec"]
        if gap_end - gap_start >= min_silence_sec:
            cuts.append(
                {
                    "reason": "silence",
                    "startSec": round(gap_start, 3),
                    "endSec": round(gap_end, 3),
                    "confidence": 0.95,
                    "text": "",
                }
            )

    if total_duration - words[-1]["endSec"] >= min_silence_sec:
        cuts.append(
            {
                "reason": "silence",
                "startSec": round(words[-1]["endSec"], 3),
                "endSec": round(total_duration, 3),
                "confidence": 0.95,
                "text": "",
            }
        )
    return cuts


def detect_retake_cuts(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    chunks = build_utterance_chunks(words)
    cuts: list[dict[str, Any]] = []
    for i in range(len(chunks) - 1):
        curr = chunks[i]
        nxt = chunks[i + 1]
        t1, t2 = curr["tokens"], nxt["tokens"]
        if not t1 or not t2:
            continue
        if nxt["startSec"] - curr["endSec"] > 4.0:
            continue

        prefix_len = 0
        for a, b in zip(t1, t2):
            if a == b:
                prefix_len += 1
            else:
                break

        overlap_ratio = len(set(t1) & set(t2)) / max(1, len(set(t1)))
        is_prefix_restart = prefix_len >= 2 and len(t1) <= len(t2)
        is_exact_repeat = t1 == t2
        is_near_duplicate = len(t1) >= 2 and overlap_ratio >= 0.75 and len(t1) <= len(t2) + 1

        if is_exact_repeat or is_prefix_restart or is_near_duplicate:
            conf = 0.92 if is_exact_repeat else (0.86 if is_prefix_restart else 0.75)
            cuts.append(
                {
                    "reason": "retake",
                    "startSec": curr["startSec"],
                    "endSec": curr["endSec"],
                    "confidence": conf,
                    "text": curr["text"],
                }
            )
    return cuts


def merge_cuts_and_compute_keeps(
    cuts: list[dict[str, Any]], total_duration: float
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    sorted_cuts = sorted(cuts, key=lambda c: (c["startSec"], c["endSec"]))
    merged: list[dict[str, Any]] = []
    for c in sorted_cuts:
        if c["endSec"] <= c["startSec"]:
            continue
        if merged and c["startSec"] <= merged[-1]["endSec"] + 0.04:
            prev = merged[-1]
            prev["endSec"] = round(max(prev["endSec"], c["endSec"]), 3)
            if prev["reason"] != c["reason"] and c["reason"] == "retake":
                prev["reason"] = "retake"
            if c["text"] and c["text"] not in prev["text"]:
                prev["text"] = f"{prev['text']} {c['text']}".strip()
            prev["confidence"] = round(max(prev["confidence"], c["confidence"]), 3)
        else:
            merged.append(dict(c))

    for c in merged:
        c["durationSec"] = round(c["endSec"] - c["startSec"], 3)

    keeps: list[dict[str, Any]] = []
    cursor = 0.0
    for c in merged:
        if c["startSec"] > cursor + 0.05:
            keeps.append(
                {
                    "index": len(keeps),
                    "startSec": round(cursor, 3),
                    "endSec": round(c["startSec"], 3),
                    "durationSec": round(c["startSec"] - cursor, 3),
                }
            )
        cursor = max(cursor, c["endSec"])

    if total_duration > cursor + 0.05:
        keeps.append(
            {
                "index": len(keeps),
                "startSec": round(cursor, 3),
                "endSec": round(total_duration, 3),
                "durationSec": round(total_duration - cursor, 3),
            }
        )

    return merged, keeps


def format_srt_time(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hrs = ms_total // 3_600_000
    mins = (ms_total % 3_600_000) // 60_000
    secs = (ms_total % 60_000) // 1000
    ms = ms_total % 1000
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def build_srt(segments: list[dict[str, Any]]) -> str:
    blocks: list[str] = []
    cue_idx = 1
    for seg in segments:
        text = str(seg.get("text") or "").strip()
        if not text:
            continue
        blocks.append(
            f"{cue_idx}\n{format_srt_time(seg['startSec'])} --> {format_srt_time(seg['endSec'])}\n{text}\n"
        )
        cue_idx += 1
    return "\n".join(blocks)


def build_filter_complex(keeps: list[dict[str, Any]], has_video: bool) -> str:
    if not keeps:
        return "# No keep segments detected.\n"
    lines: list[str] = []
    concat_inputs: list[str] = []
    for idx, seg in enumerate(keeps):
        s, e = seg["startSec"], seg["endSec"]
        if has_video:
            lines.append(f"[0:v]trim=start={s:.3f}:end={e:.3f},setpts=PTS-STARTPTS[v{idx}];")
        lines.append(f"[0:a]atrim=start={s:.3f}:end={e:.3f},asetpts=PTS-STARTPTS[a{idx}];")
        concat_inputs.append(f"[v{idx}][a{idx}]" if has_video else f"[a{idx}]")

    if has_video:
        lines.append(f"{''.join(concat_inputs)}concat=n={len(keeps)}:v=1:a=1[outv][outa]")
    else:
        lines.append(f"{''.join(concat_inputs)}concat=n={len(keeps)}:v=0:a=1[outa]")
    return "\n".join(lines) + "\n"


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="VCT local Whisper transcription and rough-cut analyzer")
    parser.add_argument("--input", required=True, help="Path to local audio or video file")
    parser.add_argument("--out-dir", default="", help="Output directory (defaults to .vct/transcripts/<slug>)")
    parser.add_argument("--language", default="", help="Optional language code (e.g. en, hi, ur)")
    parser.add_argument("--model", default="base", help="Whisper model size (default: base)")
    parser.add_argument("--detect-silences", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--min-silence-ms", type=int, default=450)
    parser.add_argument("--detect-retakes", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--vad", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--initial-prompt", default="", help="Optional vocabulary/script prompt to improve technical alignment")
    parser.add_argument("--ffprobe-path", default="ffprobe")
    args = parser.parse_args()

    input_path = Path(args.input).resolve()
    if not input_path.is_file():
        fail(f"Input media file not found: {input_path}")
    model_name = args.model.strip().lower()
    if model_name not in VALID_WHISPER_MODELS:
        allowed = ", ".join(sorted(VALID_WHISPER_MODELS))
        fail(f"Invalid --model '{args.model}'. Expected one of: {allowed}.")
    if args.min_silence_ms <= 0:
        fail("--min-silence-ms must be a positive integer.")

    slug = slugify(input_path.stem)
    out_dir = Path(args.out_dir).resolve() if args.out_dir else (Path.cwd() / ".vct" / "transcripts" / slug).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    probed_dur, has_video = probe_media_info(input_path, args.ffprobe_path)
    lang = args.language.strip().lower() or None
    meta, words, segments = run_transcription(input_path, model_name, lang, initial_prompt=(args.initial_prompt or "").strip() or None, use_vad=bool(args.vad))

    total_duration = probed_dur or meta.get("durationSec") or (words[-1]["endSec"] if words else 0.0)
    raw_cuts: list[dict[str, Any]] = []
    if args.detect_silences:
        raw_cuts.extend(detect_silence_cuts(words, total_duration, args.min_silence_ms / 1000.0))
    if args.detect_retakes:
        raw_cuts.extend(detect_retake_cuts(words))

    cuts, keeps = merge_cuts_and_compute_keeps(raw_cuts, total_duration)

    words_json_path = out_dir / "words.json"
    cuts_json_path = out_dir / "cuts.json"
    srt_path = out_dir / "transcript.srt"
    filter_path = out_dir / "filter_complex.txt"

    words_json_path.write_text(
        json.dumps(
            {
                "engine": meta["engine"], "model": model_name,
                "language": meta["language"], "languageProbability": meta["languageProbability"],
                "durationSec": total_duration, "words": words, "segments": segments,
            },
            indent=2, ensure_ascii=False,
        ) + "\n",
        encoding="utf-8",
    )
    cuts_json_path.write_text(
        json.dumps(
            {
                "inputPath": str(input_path), "durationSec": total_duration,
                "minSilenceMs": args.min_silence_ms, "detectSilences": args.detect_silences,
                "detectRetakes": args.detect_retakes, "cuts": cuts, "keepSegments": keeps,
            },
            indent=2, ensure_ascii=False,
        ) + "\n",
        encoding="utf-8",
    )
    srt_path.write_text(build_srt(segments), encoding="utf-8")
    filter_path.write_text(build_filter_complex(keeps, has_video), encoding="utf-8")

    total_cut_sec = round(sum(c["durationSec"] for c in cuts), 3)
    kept_sec = round(sum(k["durationSec"] for k in keeps), 3)
    summary = {
        "ok": True,
        "engine": meta["engine"],
        "model": model_name,
        "language": meta["language"],
        "languageProbability": meta["languageProbability"],
        "inputPath": str(input_path),
        "slug": slug,
        "outDir": str(out_dir),
        "durationSec": total_duration,
        "wordCount": len(words),
        "segmentCount": len(segments),
        "cutCount": len(cuts),
        "silenceCutCount": sum(1 for c in cuts if c["reason"] == "silence"),
        "retakeCutCount": sum(1 for c in cuts if c["reason"] == "retake"),
        "totalCutSec": total_cut_sec,
        "keptSec": kept_sec,
        "keepSegmentsCount": len(keeps),
        "cutsPreview": cuts[:25],
        "artifacts": {
            "wordsJson": str(words_json_path),
            "cutsJson": str(cuts_json_path),
            "transcriptSrt": str(srt_path),
            "filterComplexTxt": str(filter_path),
        },
    }
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
