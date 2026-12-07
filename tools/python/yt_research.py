#!/usr/bin/env python3
"""YouTube, Reel, and TikTok research CLI for Video Creation Toolkit."""

from __future__ import annotations

import argparse
import html
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from typing import Any

from yt_channel import run_channel_research

AI_CLICHES = [
    (re.compile(r"\bin today'?s fast[- ]paced world\b", re.IGNORECASE), "in today's fast-paced world"),
    (re.compile(r"\bwithout further ado\b", re.IGNORECASE), "without further ado"),
    (re.compile(r"\bgame[- ]?changer\b", re.IGNORECASE), "game-changer"),
    (re.compile(r"\bunlock the power of\b", re.IGNORECASE), "unlock the power of"),
    (re.compile(r"\bdelve into\b", re.IGNORECASE), "delve into"),
    (re.compile(r"\bstrap in\b", re.IGNORECASE), "strap in"),
    (re.compile(r"\blet'?s dive right in\b", re.IGNORECASE), "let's dive right in"),
    (re.compile(r"\bimagine a world where\b", re.IGNORECASE), "imagine a world where"),
    (re.compile(r"\brevolutionize\b", re.IGNORECASE), "revolutionize"),
    (re.compile(r"\bseamless(?:ly)?\b", re.IGNORECASE), "seamless"),
]

VTT_TS_RE = re.compile(
    r"^(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})"
)
TAG_RE = re.compile(r"<[^>]+>")


def fail(message: str, code: int = 1) -> None:
    print(f"Error: {message}", file=sys.stderr)
    sys.exit(code)


def require_yt_dlp() -> Any:
    try:
        import yt_dlp  # type: ignore

        return yt_dlp
    except ImportError:
        fail("Missing Python package 'yt-dlp'. Install with: pip install yt-dlp")


def parse_fps(rate_str: str | None) -> float | None:
    if not rate_str:
        return None
    if "/" in rate_str:
        parts = rate_str.split("/", 1)
        try:
            num, den = float(parts[0]), float(parts[1])
            return round(num / den, 2) if den != 0 else None
        except ValueError:
            return None
    try:
        val = float(rate_str)
        return round(val, 2) if val > 0 else None
    except ValueError:
        return None


def probe_video_file(video_path: Path, ffprobe_bin: str) -> dict[str, Any]:
    cmd = [
        ffprobe_bin,
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=True,
            timeout=30,
        )
    except FileNotFoundError:
        fail(f"Required binary '{ffprobe_bin}' not found in PATH.")
    except subprocess.TimeoutExpired:
        fail(f"ffprobe timed out after 30s on {video_path}.")
    except subprocess.CalledProcessError as exc:
        fail(f"ffprobe failed on {video_path}: {(exc.stderr or '').strip() or exc}")

    data = json.loads(proc.stdout or "{}")
    streams = data.get("streams") or []
    fmt = data.get("format") or {}
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None) or {}
    duration_raw = fmt.get("duration")
    duration_sec = round(float(duration_raw), 2) if duration_raw else None
    return {
        "durationSec": duration_sec,
        "width": v_stream.get("width"),
        "height": v_stream.get("height"),
        "fps": parse_fps(v_stream.get("avg_frame_rate") or v_stream.get("r_frame_rate")),
    }


def build_contact_sheet(video_path: Path, sheet_path: Path, duration_sec: float | None, ffmpeg_bin: str) -> None:
    cols, rows = 4, 3
    max_frames = cols * rows
    dur = duration_sec if duration_sec and duration_sec > 0 else 24.0
    interval = max(0.5, round(dur / max_frames, 2))
    vf = f"fps=1/{interval},scale=320:-1,tile={cols}x{rows}"
    cmd = [ffmpeg_bin, "-y", "-i", str(video_path), "-vf", vf, "-frames:v", "1", str(sheet_path)]
    try:
        subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=True,
            timeout=90,
        )
    except FileNotFoundError:
        fail(f"Required binary '{ffmpeg_bin}' not found in PATH.")
    except subprocess.TimeoutExpired:
        fail(f"ffmpeg contact sheet timed out after 90s on {video_path}.")
    except subprocess.CalledProcessError as exc:
        fail(f"ffmpeg contact sheet failed on {video_path}: {(exc.stderr or '').strip() or exc}")


def parse_timestamp_parts(h: str | None, m: str, s: str, ms: str) -> float:
    hours = int(h) if h else 0
    return round(hours * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0, 3)


def parse_subtitle_file(sub_path: Path) -> tuple[list[dict[str, Any]], str]:
    raw = sub_path.read_text(encoding="utf-8", errors="replace")
    segments: list[dict[str, Any]] = []
    cur_start: float | None = None
    cur_end: float | None = None
    cur_lines: list[str] = []

    def flush_cue() -> None:
        nonlocal cur_start, cur_end, cur_lines
        if cur_start is not None and cur_lines:
            cleaned = html.unescape(TAG_RE.sub(" ", " ".join(cur_lines)))
            cleaned = re.sub(r"\s+", " ", cleaned).strip()
            if cleaned and (not segments or segments[-1]["text"] != cleaned):
                segments.append({"startSec": cur_start, "endSec": cur_end, "text": cleaned})
        cur_start, cur_end, cur_lines = None, None, []

    for raw_line in raw.splitlines():
        line = raw_line.strip()
        if not line:
            flush_cue()
            continue
        if line.startswith(("WEBVTT", "Kind:", "Language:", "NOTE")) or line.isdigit():
            continue
        ts_match = VTT_TS_RE.match(line)
        if ts_match:
            flush_cue()
            g = ts_match.groups()
            cur_start = parse_timestamp_parts(g[0], g[1], g[2], g[3])
            cur_end = parse_timestamp_parts(g[4], g[5], g[6], g[7])
            continue
        if cur_start is not None:
            cur_lines.append(line)

    flush_cue()
    return segments, " ".join(seg["text"] for seg in segments)


def run_video_mode(args: argparse.Namespace) -> dict[str, Any]:
    urls = [u.strip() for u in (args.urls or []) if u and u.strip()]
    if args.url and args.url.strip():
        urls.insert(0, args.url.strip())
    urls = list(dict.fromkeys(urls))
    if not urls:
        fail("Mode 'video' requires at least one --url or --urls value.")
    if len(urls) > 3:
        fail(f"Mode 'video' supports at most 3 URLs per invocation (received {len(urls)}).")

    yt_dlp = require_yt_dlp()
    out_dir = Path(args.out_dir or os.path.join(os.getcwd(), ".vct", "research", "videos")).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    results: list[dict[str, Any]] = []
    for raw_url in urls:
        opts = {
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "socket_timeout": 30,
            "format": "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
            "merge_output_format": "mp4",
            "outtmpl": str(out_dir / "%(id)s.%(ext)s"),
        }
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(raw_url, download=True)
            if not info:
                fail(f"yt-dlp failed to download '{raw_url}'.")
            dl_path = Path(ydl.prepare_filename(info))
            mp4_candidate = dl_path.with_suffix(".mp4")
            video_path = mp4_candidate if mp4_candidate.exists() else dl_path
            if not video_path.exists():
                fail(f"Downloaded video file missing on disk for '{raw_url}'.")

        meta = probe_video_file(video_path, args.ffprobe_path)
        sheet_path: Path | None = None
        if args.include_contact_sheet:
            sheet_path = out_dir / f"{video_path.stem}_contact_sheet.png"
            build_contact_sheet(video_path, sheet_path, meta["durationSec"], args.ffmpeg_path)

        results.append(
            {
                "url": raw_url,
                "id": info.get("id") or video_path.stem,
                "title": info.get("title"),
                "author": info.get("uploader") or info.get("channel"),
                "durationSec": meta["durationSec"] or info.get("duration"),
                "width": meta["width"],
                "height": meta["height"],
                "fps": meta["fps"],
                "videoPath": str(video_path),
                "contactSheetPath": str(sheet_path) if sheet_path else None,
            }
        )

    return {"mode": "video", "outDir": str(out_dir), "videos": results}


def run_transcript_mode(args: argparse.Namespace) -> dict[str, Any]:
    url = (args.url or "").strip()
    if not url:
        fail("Mode 'transcript' requires --url.")
    yt_dlp = require_yt_dlp()
    lang = (args.lang or "en").strip().lower()

    with tempfile.TemporaryDirectory(prefix="vct_subs_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        opts = {
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "socket_timeout": 30,
            "skip_download": True,
            "writesubtitles": True,
            "writeautomaticsub": True,
            "subtitleslangs": [lang, f"{lang}.*", "en"],
            "subtitlesformat": "vtt/srt/best",
            "outtmpl": str(tmp_path / "%(id)s.%(ext)s"),
        }
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=True)
        if not info:
            fail(f"Could not extract metadata/subtitles for '{url}'.")

        sub_files = sorted(list(tmp_path.glob("*.vtt")) + list(tmp_path.glob("*.srt")))
        segments: list[dict[str, Any]] = []
        transcript_text = ""
        detected_lang: str | None = None
        if sub_files:
            chosen = next((f for f in sub_files if f".{lang}." in f.name.lower()), sub_files[0])
            parts = chosen.stem.split(".")
            detected_lang = parts[-1] if len(parts) > 1 else lang
            segments, transcript_text = parse_subtitle_file(chosen)

        avail = sorted(set(list((info.get("subtitles") or {}).keys()) + list((info.get("automatic_captions") or {}).keys())))
        return {
            "mode": "transcript",
            "url": url,
            "id": info.get("id"),
            "title": info.get("title"),
            "author": info.get("uploader") or info.get("channel"),
            "durationSec": info.get("duration"),
            "transcriptLanguage": detected_lang,
            "availableCaptionLanguages": avail,
            "transcriptText": transcript_text,
            "transcriptSegments": segments,
        }


def run_script_check(args: argparse.Namespace) -> dict[str, Any]:
    script_path: str | None = None
    content = args.text or ""
    if args.script_path:
        p = Path(args.script_path).resolve()
        if not p.is_file():
            fail(f"Script file not found: {p}")
        script_path = str(p)
        content = p.read_text(encoding="utf-8")

    normalized = content.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        fail("Mode 'script_check' requires non-empty --script-path or --text.")
    if args.wpm <= 0:
        fail("--wpm must be a positive number.")

    words = [w for w in normalized.split() if w]
    word_count = len(words)
    estimated_seconds = round((word_count / max(80.0, args.wpm)) * 60)
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", normalized) if s.strip()]

    long_sentences = []
    for idx, sent in enumerate(sentences, start=1):
        sw = sent.split()
        if len(sw) > 25:
            long_sentences.append(
                {
                    "index": idx,
                    "wordCount": len(sw),
                    "preview": sent[:110] + ("..." if len(sent) > 110 else ""),
                }
            )

    cliches_found: list[str] = []
    for pattern, label in AI_CLICHES:
        if pattern.search(normalized) and label not in cliches_found:
            cliches_found.append(label)

    hook_preview = " ".join(words[:35])
    warnings: list[str] = []
    if re.match(r"^(hey guys|hi everyone|hello everyone|welcome back)\b", hook_preview, re.IGNORECASE):
        warnings.append("Weak greeting opener detected ('hey guys / welcome back'); start directly with stakes or visual hook.")
    if cliches_found:
        warnings.append(f"Found {len(cliches_found)} AI cliché phrase(s): {', '.join(cliches_found)}.")
    if long_sentences:
        warnings.append(f"Found {len(long_sentences)} sentence(s) over 25 words; split for snappier spoken delivery.")

    return {
        "mode": "script_check",
        "scriptPath": script_path,
        "analysis": {
            "wordCount": word_count,
            "sentenceCount": len(sentences),
            "wpm": args.wpm,
            "estimatedSeconds": estimated_seconds,
            "hookPreview": hook_preview,
            "hookCharCount": len(hook_preview),
            "longSentences": long_sentences,
            "clichesFound": cliches_found,
            "warnings": warnings,
        },
    }


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="VCT YouTube/Reel/TikTok & script research CLI")
    parser.add_argument("--mode", required=True, choices=["channel", "video", "transcript", "script_check"])
    parser.add_argument("--url", default="")
    parser.add_argument("--urls", nargs="*", default=[])
    parser.add_argument("--out-dir", default="")
    parser.add_argument("--lang", default="en")
    parser.add_argument("--days", type=int, default=90)
    parser.add_argument("--max-items", type=int, default=20)
    parser.add_argument("--include-contact-sheet", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--ffmpeg-path", default="ffmpeg")
    parser.add_argument("--ffprobe-path", default="ffprobe")
    parser.add_argument("--script-path", default="")
    parser.add_argument("--text", default="")
    parser.add_argument("--wpm", type=float, default=150.0)
    args = parser.parse_args()

    if args.mode == "channel":
        channel_url = args.url.strip()
        if not channel_url:
            fail("Mode 'channel' requires --url.")
        if args.days < 0:
            fail("--days must be a non-negative integer.")
        if args.max_items <= 0 or args.max_items > 100:
            fail("--max-items must be between 1 and 100.")
        result = run_channel_research(channel_url, args.days, args.max_items, require_yt_dlp)
    elif args.mode == "video":
        result = run_video_mode(args)
    elif args.mode == "transcript":
        result = run_transcript_mode(args)
    else:
        result = run_script_check(args)

    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
