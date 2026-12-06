"""Channel outlier scanner using YouTube Data API v3 or yt-dlp fallback."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import os
import re
import statistics
import sys
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen


def _fail(message: str) -> None:
    print(f"Error: {message}", file=sys.stderr)
    sys.exit(1)


def _http_get_json(url: str) -> dict[str, Any]:
    req = Request(url, headers={"User-Agent": "antigravity-vct/0.1"})
    try:
        with urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        _fail(f"YouTube API HTTP {exc.code}: {body[:300]}")
    except URLError as exc:
        _fail(f"YouTube API network error: {exc.reason}")
    return {}


def _parse_iso8601_duration(dur: str) -> int | None:
    match = re.match(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$", dur or "")
    if not match:
        return None
    h, m, s = (int(x or 0) for x in match.groups())
    return h * 3600 + m * 60 + s


def compute_channel_outliers(
    items: list[dict[str, Any]],
    days: int,
) -> tuple[float, list[dict[str, Any]]]:
    cutoff = datetime.now(timezone.utc) - timedelta(days=days) if days > 0 else None
    filtered: list[dict[str, Any]] = []
    for item in items:
        pub = item.get("publishedAt")
        if cutoff and pub:
            try:
                dt = datetime.fromisoformat(pub.replace("Z", "+00:00"))
            except ValueError as exc:
                print(
                    f"Warning: ignoring cutoff filter for unparseable publishedAt {pub!r}: {exc}",
                    file=sys.stderr,
                )
            else:
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                if dt < cutoff:
                    continue
        filtered.append(item)

    view_values = [
        v["viewCount"]
        for v in filtered
        if isinstance(v.get("viewCount"), (int, float)) and v["viewCount"] >= 0
    ]
    median_views = float(statistics.median(view_values)) if view_values else 0.0
    for item in filtered:
        views = item.get("viewCount") or 0
        item["outlierScore"] = round(views / median_views, 2) if median_views > 0 else 0.0

    filtered.sort(key=lambda x: (x.get("outlierScore", 0.0), x.get("viewCount") or 0), reverse=True)
    return round(median_views, 2), filtered


def _run_channel_via_api(channel_url: str, api_key: str, days: int, max_items: int) -> dict[str, Any]:
    parsed = urlparse(channel_url if "://" in channel_url else f"https://www.youtube.com/{channel_url.lstrip('/')}")
    parts = [p for p in parsed.path.split("/") if p]
    channel_query: dict[str, str] = {"part": "snippet,contentDetails", "key": api_key}

    if channel_url.startswith("UC") and len(channel_url) == 24:
        channel_query["id"] = channel_url
    elif parts and parts[0].startswith("@"):
        channel_query["forHandle"] = parts[0]
    elif len(parts) >= 2 and parts[0] == "channel":
        channel_query["id"] = parts[1]
    elif len(parts) >= 2 and parts[0] == "user":
        channel_query["forUsername"] = parts[1]
    else:
        handle_guess = parts[-1] if parts else channel_url
        channel_query["forHandle"] = handle_guess if handle_guess.startswith("@") else f"@{handle_guess}"

    ch_data = _http_get_json(f"https://www.googleapis.com/youtube/v3/channels?{urlencode(channel_query)}")
    ch_items = ch_data.get("items") or []
    if not ch_items:
        _fail(f"YouTube channel not found via Data API for '{channel_url}'.")
    ch = ch_items[0]
    uploads_id = ch.get("contentDetails", {}).get("relatedPlaylists", {}).get("uploads")
    if not uploads_id:
        _fail("Channel uploads playlist missing in YouTube API response.")

    video_ids: list[str] = []
    next_page_token: str | None = None
    while len(video_ids) < max_items:
        batch_size = min(50, max_items - len(video_ids))
        pl_params: dict[str, Any] = {
            "part": "contentDetails",
            "playlistId": uploads_id,
            "maxResults": batch_size,
            "key": api_key,
        }
        if next_page_token:
            pl_params["pageToken"] = next_page_token
        pl_url = "https://www.googleapis.com/youtube/v3/playlistItems?" + urlencode(pl_params)
        pl_data = _http_get_json(pl_url)
        page_ids = [
            it["contentDetails"]["videoId"]
            for it in (pl_data.get("items") or [])
            if it.get("contentDetails", {}).get("videoId")
        ]
        video_ids.extend(page_ids)
        next_page_token = pl_data.get("nextPageToken")
        if not next_page_token or not page_ids:
            break

    video_ids = video_ids[:max_items]
    if not video_ids:
        return {
            "mode": "channel",
            "source": "youtube_data_api_v3",
            "channelUrl": channel_url,
            "channelTitle": ch.get("snippet", {}).get("title"),
            "days": days,
            "maxItems": max_items,
            "medianViews": 0.0,
            "totalItems": 0,
            "videos": [],
        }

    videos: list[dict[str, Any]] = []
    for start in range(0, len(video_ids), 50):
        chunk = video_ids[start : start + 50]
        v_url = (
            "https://www.googleapis.com/youtube/v3/videos?"
            + urlencode({"part": "snippet,statistics,contentDetails", "id": ",".join(chunk), "key": api_key})
        )
        v_data = _http_get_json(v_url)
        for item in v_data.get("items") or []:
            snip = item.get("snippet") or {}
            stats = item.get("statistics") or {}
            vid = item.get("id")
            views = int(stats["viewCount"]) if "viewCount" in stats else 0
            videos.append(
                {
                    "id": vid,
                    "url": f"https://www.youtube.com/watch?v={vid}",
                    "title": snip.get("title"),
                    "publishedAt": snip.get("publishedAt"),
                    "durationSec": _parse_iso8601_duration(item.get("contentDetails", {}).get("duration", "")),
                    "viewCount": views,
                    "likeCount": int(stats["likeCount"]) if "likeCount" in stats else None,
                }
            )

    median_views, ranked = compute_channel_outliers(videos, days)
    return {
        "mode": "channel",
        "source": "youtube_data_api_v3",
        "channelUrl": channel_url,
        "channelTitle": ch.get("snippet", {}).get("title"),
        "days": days,
        "maxItems": max_items,
        "medianViews": median_views,
        "totalItems": len(ranked),
        "videos": ranked,
    }


def _run_channel_via_ytdlp(
    channel_url: str,
    days: int,
    max_items: int,
    require_yt_dlp: Callable[[], Any],
) -> dict[str, Any]:
    yt_dlp = require_yt_dlp()
    target = channel_url
    if target.startswith("@"):
        target = f"https://www.youtube.com/{target}/videos"
    elif "youtube.com/@" in target and not target.rstrip("/").endswith(("/videos", "/shorts", "/streams")):
        target = f"{target.rstrip('/')}/videos"

    opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": "in_playlist",
        "playlistend": max_items,
        "ignoreerrors": True,
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(target, download=False)
    if not info:
        _fail(f"Could not extract channel metadata for '{channel_url}'.")

    entries = [e for e in (info.get("entries") or []) if e]
    videos: list[dict[str, Any]] = []
    for entry in entries[:max_items]:
        vid = entry.get("id")
        upload_date = entry.get("upload_date")
        published_at = None
        if isinstance(upload_date, str) and len(upload_date) == 8 and upload_date.isdigit():
            published_at = f"{upload_date[:4]}-{upload_date[4:6]}-{upload_date[6:8]}T00:00:00Z"
        videos.append(
            {
                "id": vid,
                "url": entry.get("url")
                if str(entry.get("url", "")).startswith("http")
                else f"https://www.youtube.com/watch?v={vid}",
                "title": entry.get("title"),
                "publishedAt": published_at,
                "durationSec": entry.get("duration"),
                "viewCount": int(entry["view_count"]) if entry.get("view_count") is not None else 0,
                "likeCount": None,
            }
        )

    median_views, ranked = compute_channel_outliers(videos, days)
    return {
        "mode": "channel",
        "source": "yt_dlp",
        "channelUrl": channel_url,
        "channelTitle": info.get("channel") or info.get("uploader") or info.get("title"),
        "days": days,
        "maxItems": max_items,
        "medianViews": median_views,
        "totalItems": len(ranked),
        "videos": ranked,
    }


def run_channel_research(
    channel_url: str,
    days: int,
    max_items: int,
    require_yt_dlp: Callable[[], Any],
) -> dict[str, Any]:
    api_key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    if api_key:
        return _run_channel_via_api(channel_url, api_key, days, max_items)
    return _run_channel_via_ytdlp(channel_url, days, max_items, require_yt_dlp)
