import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { findPython3 } from "./helpers/fake_ffmpeg.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const PY_TOOLS_DIR = path.join(REPO_ROOT, "tools", "python");
const WHISPER_CUT_PY = path.join(PY_TOOLS_DIR, "whisper_cut.py");
const BEAT_SYNC_PY = path.join(PY_TOOLS_DIR, "beat_sync.py");
const YT_RESEARCH_PY = path.join(PY_TOOLS_DIR, "yt_research.py");

function runPython(py, args) {
  return spawnSync(py.cmd, [...py.prefixArgs, "-B", ...args], {
    cwd: PY_TOOLS_DIR,
    encoding: "utf8",
    timeout: 20000,
    env: {
      ...process.env,
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
      PYTHONDONTWRITEBYTECODE: "1"
    }
  });
}

test("whisper_cut.py - pure unit tests (silence, retakes, merge/keeps, SRT, filter_complex, Hindi/Urdu tokens, empty words)", () => {
  const pyBin = findPython3();
  assert.ok(pyBin, "Python >= 3.9 is required to run Python pipeline unit tests");

  const pyScript = `
import json
import sys
sys.path.insert(0, ${JSON.stringify(PY_TOOLS_DIR)})
import whisper_cut as wc

# 1. Empty words
assert wc.normalize_tokens([]) == []
assert wc.detect_silence_cuts([], 10.0, 0.5) == []
assert wc.detect_retake_cuts([]) == []

# 2. Multilingual Hindi (Devanagari) & Urdu (Arabic script) normalize_tokens
hi_ur_words = [
    {"word": "नमस्ते,"},
    {"word": "दुनिया!"},
    {"word": "سلام،"},
    {"word": "پاکستان؟"},
    {"word": "Hello,"},
    {"word": "World!"},
    {"word": "..."},
]
tokens = wc.normalize_tokens(hi_ur_words)
assert tokens == ["नमस्ते", "दुनिया", "سلام", "پاکستان", "hello", "world"], tokens

# 3. detect_silence_cuts (leading, middle, below-threshold, trailing)
sil_words = [
    {"word": "hi", "startSec": 0.8, "endSec": 1.0},
    {"word": "there", "startSec": 1.8, "endSec": 2.1},
    {"word": "friend", "startSec": 2.4, "endSec": 2.7},
]
sil_cuts = wc.detect_silence_cuts(sil_words, total_duration=4.0, min_silence_sec=0.5)
assert len(sil_cuts) == 3, sil_cuts
assert [(c["startSec"], c["endSec"], c["reason"]) for c in sil_cuts] == [
    (0.0, 0.8, "silence"),
    (1.0, 1.8, "silence"),
    (2.7, 4.0, "silence"),
]

# 4. detect_retake_cuts (exact repeat, prefix restart, near duplicate, >4s gap ignored)
retake_words = [
    {"word": "hello", "startSec": 0.0, "endSec": 0.4},
    {"word": "world", "startSec": 0.45, "endSec": 0.8},
    {"word": "hello", "startSec": 1.2, "endSec": 1.5},
    {"word": "world", "startSec": 1.55, "endSec": 1.9},
    {"word": "we", "startSec": 3.0, "endSec": 3.2},
    {"word": "need", "startSec": 3.25, "endSec": 3.5},
    {"word": "we", "startSec": 4.0, "endSec": 4.2},
    {"word": "need", "startSec": 4.25, "endSec": 4.5},
    {"word": "more", "startSec": 4.55, "endSec": 4.8},
    {"word": "alpha", "startSec": 6.0, "endSec": 6.2},
    {"word": "beta", "startSec": 6.25, "endSec": 6.5},
    {"word": "gamma", "startSec": 6.55, "endSec": 6.8},
    {"word": "delta", "startSec": 7.2, "endSec": 7.4},
    {"word": "alpha", "startSec": 7.45, "endSec": 7.7},
    {"word": "beta", "startSec": 7.75, "endSec": 8.0},
    {"word": "gamma", "startSec": 8.05, "endSec": 8.3},
    {"word": "one", "startSec": 10.0, "endSec": 10.2},
    {"word": "two", "startSec": 10.25, "endSec": 10.5},
    {"word": "one", "startSec": 15.0, "endSec": 15.2},
    {"word": "two", "startSec": 15.25, "endSec": 15.5},
]
retakes = wc.detect_retake_cuts(retake_words)
assert len(retakes) == 3, retakes
assert [r["confidence"] for r in retakes] == [0.92, 0.86, 0.75]

# 5. merge_cuts_and_compute_keeps
raw_cuts = [
    {"reason": "silence", "startSec": 0.5, "endSec": 1.2, "confidence": 0.95, "text": ""},
    {"reason": "retake", "startSec": 1.22, "endSec": 2.0, "confidence": 0.86, "text": "um try"},
    {"reason": "silence", "startSec": 3.0, "endSec": 3.0, "confidence": 0.95, "text": ""},
]
merged, keeps = wc.merge_cuts_and_compute_keeps(raw_cuts, total_duration=5.0)
assert len(merged) == 1, merged
assert merged[0]["reason"] == "retake"
assert merged[0]["startSec"] == 0.5 and merged[0]["endSec"] == 2.0
assert merged[0]["durationSec"] == 1.5
assert keeps == [
    {"index": 0, "startSec": 0.0, "endSec": 0.5, "durationSec": 0.5},
    {"index": 1, "startSec": 2.0, "endSec": 5.0, "durationSec": 3.0},
], keeps

# 6. build_srt (including whitespace-only segments without cue numbering gaps)
assert wc.build_srt([]) == ""
srt = wc.build_srt([
    {"startSec": 0.25, "endSec": 1.5, "text": "First line"},
    {"startSec": 3661.5, "endSec": 3663.0, "text": "Hour mark"},
])
assert srt == "1\\n00:00:00,250 --> 00:00:01,500\\nFirst line\\n\\n2\\n01:01:01,500 --> 01:01:03,000\\nHour mark\\n", srt
srt_ws = wc.build_srt([
    {"startSec": 0.25, "endSec": 1.5, "text": "  First line  "},
    {"startSec": 1.5, "endSec": 2.0, "text": "   \\t\\n  "},
    {"startSec": 2.0, "endSec": 2.5, "text": ""},
    {"startSec": 3661.5, "endSec": 3663.0, "text": "Hour mark"},
])
assert srt_ws == "1\\n00:00:00,250 --> 00:00:01,500\\nFirst line\\n\\n2\\n01:01:01,500 --> 01:01:03,000\\nHour mark\\n", srt_ws

# 7. build_filter_complex (empty, has_video=True, has_video=False)
assert wc.build_filter_complex([], True) == "# No keep segments detected.\\n"
fc_video = wc.build_filter_complex(keeps, has_video=True)
assert "[0:v]trim=start=0.000:end=0.500,setpts=PTS-STARTPTS[v0];" in fc_video
assert "[0:a]atrim=start=2.000:end=5.000,asetpts=PTS-STARTPTS[a1];" in fc_video
assert "[v0][a0][v1][a1]concat=n=2:v=1:a=1[outv][outa]" in fc_video

fc_audio = wc.build_filter_complex(keeps, has_video=False)
assert "[0:v]" not in fc_audio
assert "[a0][a1]concat=n=2:v=0:a=1[outa]" in fc_audio
print(json.dumps({"ok": True}))
`;

  const res = runPython(pyBin, ["-c", pyScript]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout.trim()).ok, true);
});

test("whisper_cut.py & beat_sync.py - CLI negative paths (missing files, invalid model, min-silence-ms, fps, sensitivity)", () => {
  const pyBin = findPython3();
  assert.ok(pyBin, "Python >= 3.9 is required to run Python pipeline CLI tests");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-py-cli-neg-"));
  try {
    const dummyMedia = path.join(tmpRoot, "dummy.mp4");
    const dummyAudio = path.join(tmpRoot, "dummy.wav");
    fs.writeFileSync(dummyMedia, "x", "utf8");
    fs.writeFileSync(dummyAudio, "x", "utf8");

    // whisper_cut.py CLI negative paths
    const missingIn = runPython(pyBin, [WHISPER_CUT_PY, "--input", path.join(tmpRoot, "missing.mp4")]);
    assert.notEqual(missingIn.status, 0);
    assert.match(missingIn.stderr, /Input media file not found:/);

    const badModel = runPython(pyBin, [WHISPER_CUT_PY, "--input", dummyMedia, "--model", "giant"]);
    assert.notEqual(badModel.status, 0);
    assert.match(badModel.stderr, /Invalid --model 'giant'/);

    for (const badSilence of ["0", "-100"]) {
      const badSilRun = runPython(pyBin, [WHISPER_CUT_PY, "--input", dummyMedia, "--min-silence-ms", badSilence]);
      assert.notEqual(badSilRun.status, 0);
      assert.match(badSilRun.stderr, /--min-silence-ms must be a positive integer/);
    }

    // beat_sync.py CLI negative paths
    const missingAudioFlag = runPython(pyBin, [BEAT_SYNC_PY]);
    assert.notEqual(missingAudioFlag.status, 0);
    assert.match(missingAudioFlag.stderr, /required: --input/);

    const missingAudioFile = runPython(pyBin, [BEAT_SYNC_PY, "--input", path.join(tmpRoot, "missing.wav")]);
    assert.notEqual(missingAudioFile.status, 0);
    assert.match(missingAudioFile.stderr, /Audio input file not found:/);

    for (const badFps of ["0", "-5", "241"]) {
      const badFpsRun = runPython(pyBin, [BEAT_SYNC_PY, "--input", dummyAudio, "--fps", badFps]);
      assert.notEqual(badFpsRun.status, 0);
      assert.match(badFpsRun.stderr, /--fps must be in \(0, 240\]/);
    }

    for (const badSens of ["0", "-0.2", "1.5"]) {
      const badSensRun = runPython(pyBin, [BEAT_SYNC_PY, "--input", dummyAudio, "--sensitivity", badSens]);
      assert.notEqual(badSensRun.status, 0);
      assert.match(badSensRun.stderr, /--sensitivity must be between 0\.0 \(exclusive\) and 1\.0 \(inclusive\)/);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("yt_channel.py & yt_research.py - pure unit tests (compute_channel_outliers, parse_subtitle_file)", () => {
  const pyBin = findPython3();
  assert.ok(pyBin, "Python >= 3.9 is required to run Python research unit tests");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-py-yt-unit-"));
  try {
    const vttPath = path.join(tmpRoot, "captions.vtt");
    fs.writeFileSync(
      vttPath,
      [
        "WEBVTT",
        "Kind: captions",
        "Language: en",
        "",
        "NOTE comment block",
        "",
        "00:00:01.000 --> 00:00:03.250",
        "<c>Hello</c> &amp; &lt;welcome&gt; &#39;creators&#39;",
        "",
        "00:00:03.250 --> 00:00:05.000",
        "Hello &amp; &lt;welcome&gt; &#39;creators&#39;",
        "",
        "00:00:05.500 --> 00:00:08.000",
        "Second cue line"
      ].join("\n"),
      "utf8"
    );

    const srtPath = path.join(tmpRoot, "captions.srt");
    fs.writeFileSync(
      srtPath,
      [
        "1",
        "00:01:02,500 --> 00:01:04,750",
        "Line one &quot;quoted&quot;",
        "Line two",
        "",
        "2",
        "00:01:05,000 --> 00:01:07,000",
        "Final line"
      ].join("\n"),
      "utf8"
    );

    const pyScript = `
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
sys.path.insert(0, ${JSON.stringify(PY_TOOLS_DIR)})
import yt_channel as yc
import yt_research as yr

now_utc = datetime.now(timezone.utc)
recent_utc = (now_utc - timedelta(days=5)).isoformat().replace("+00:00", "Z")
recent_naive = (now_utc - timedelta(days=2)).replace(tzinfo=None).isoformat()
old_utc = (now_utc - timedelta(days=90)).isoformat().replace("+00:00", "Z")

items = [
    {"id": "old", "viewCount": 999999, "publishedAt": old_utc},
    {"id": "v1", "viewCount": 100, "publishedAt": recent_utc},
    {"id": "v2", "viewCount": 200, "publishedAt": recent_naive},
    {"id": "v3", "viewCount": 1000, "publishedAt": "not-a-date"},
]
median_views, ranked = yc.compute_channel_outliers(items, days=30)
assert median_views == 200.0, median_views
assert [r["id"] for r in ranked] == ["v3", "v2", "v1"], ranked
assert [r["outlierScore"] for r in ranked] == [5.0, 1.0, 0.5], ranked

median_all, ranked_all = yc.compute_channel_outliers(
    [{"id": "old", "viewCount": 400, "publishedAt": old_utc}],
    days=0,
)
assert median_all == 400.0 and len(ranked_all) == 1

empty_med, empty_items = yc.compute_channel_outliers([], days=30)
assert empty_med == 0.0 and empty_items == []

vtt_segs, vtt_text = yr.parse_subtitle_file(Path(${JSON.stringify(vttPath)}))
assert len(vtt_segs) == 2, vtt_segs
assert vtt_segs[0] == {"startSec": 1.0, "endSec": 3.25, "text": "Hello & <welcome> 'creators'"}
assert vtt_segs[1] == {"startSec": 5.5, "endSec": 8.0, "text": "Second cue line"}
assert vtt_text == "Hello & <welcome> 'creators' Second cue line"

srt_segs, srt_text = yr.parse_subtitle_file(Path(${JSON.stringify(srtPath)}))
assert len(srt_segs) == 2, srt_segs
assert srt_segs[0] == {"startSec": 62.5, "endSec": 64.75, "text": 'Line one "quoted" Line two'}
assert srt_text == 'Line one "quoted" Line two Final line'
print(json.dumps({"ok": True}))
`;

    const res = runPython(pyBin, ["-c", pyScript]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stderr, /Warning: ignoring cutoff filter for unparseable publishedAt 'not-a-date'/);
    assert.equal(JSON.parse(res.stdout.trim()).ok, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("yt_research.py - CLI negative paths (video 0/>3 URLs, channel days/max-items, transcript url, script_check empty/wpm)", () => {
  const pyBin = findPython3();
  assert.ok(pyBin, "Python >= 3.9 is required to run Python research CLI tests");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-py-yt-cli-"));
  try {
    const zeroUrls = runPython(pyBin, [YT_RESEARCH_PY, "--mode", "video"]);
    assert.notEqual(zeroUrls.status, 0);
    assert.match(zeroUrls.stderr, /Mode 'video' requires at least one --url or --urls value/);

    const fourUrls = runPython(pyBin, [
      YT_RESEARCH_PY,
      "--mode",
      "video",
      "--urls",
      "https://youtu.be/a",
      "https://youtu.be/b",
      "https://youtu.be/c",
      "https://youtu.be/d"
    ]);
    assert.notEqual(fourUrls.status, 0);
    assert.match(fourUrls.stderr, /Mode 'video' supports at most 3 URLs per invocation \(received 4\)/);

    const negDays = runPython(pyBin, [
      YT_RESEARCH_PY,
      "--mode",
      "channel",
      "--url",
      "https://youtube.com/@sample",
      "--days",
      "-1"
    ]);
    assert.notEqual(negDays.status, 0);
    assert.match(negDays.stderr, /--days must be a non-negative integer/);

    for (const badMax of ["0", "101"]) {
      const maxRun = runPython(pyBin, [
        YT_RESEARCH_PY,
        "--mode",
        "channel",
        "--url",
        "https://youtube.com/@sample",
        "--max-items",
        badMax
      ]);
      assert.notEqual(maxRun.status, 0);
      assert.match(maxRun.stderr, /--max-items must be between 1 and 100/);
    }

    const noTranscriptUrl = runPython(pyBin, [YT_RESEARCH_PY, "--mode", "transcript"]);
    assert.notEqual(noTranscriptUrl.status, 0);
    assert.match(noTranscriptUrl.stderr, /Mode 'transcript' requires --url/);

    const emptyScript = runPython(pyBin, [YT_RESEARCH_PY, "--mode", "script_check", "--text", "   "]);
    assert.notEqual(emptyScript.status, 0);
    assert.match(emptyScript.stderr, /Mode 'script_check' requires non-empty --script-path or --text/);

    const zeroWpm = runPython(pyBin, [
      YT_RESEARCH_PY,
      "--mode",
      "script_check",
      "--text",
      "Valid spoken line.",
      "--wpm",
      "0"
    ]);
    assert.notEqual(zeroWpm.status, 0);
    assert.match(zeroWpm.stderr, /--wpm must be a positive number/);

    const missingScriptFile = runPython(pyBin, [
      YT_RESEARCH_PY,
      "--mode",
      "script_check",
      "--script-path",
      path.join(tmpRoot, "missing.txt")
    ]);
    assert.notEqual(missingScriptFile.status, 0);
    assert.match(missingScriptFile.stderr, /Script file not found:/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
