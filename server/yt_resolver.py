import contextlib
import gc
import json
import re
import sys

try:
    from ytmusicapi import YTMusic
    HAS_YTMUSICAPI = True
except ImportError:
    YTMusic = None
    HAS_YTMUSICAPI = False

try:
    from pytubefix import YouTube
    HAS_PYTUBEFIX = True
except ImportError:
    YouTube = None
    HAS_PYTUBEFIX = False

try:
    import yt_dlp
    HAS_YTDLP = True
except ImportError:
    yt_dlp = None
    HAS_YTDLP = False

ytm = None
if HAS_YTMUSICAPI and YTMusic is not None:
    try:
        ytm = YTMusic(language="en")
    except Exception:
        ytm = None

ydl_opts = {
    "format": "bestaudio[ext=m4a]/bestaudio/best",
    "quiet": True,
    "no_warnings": True,
    "noplaylist": True,
    "skip_download": True,
}

ydl_search_opts = {
    "quiet": True,
    "no_warnings": True,
    "extract_flat": True,
    "skip_download": True,
}

ydl_video_opts = {
    "format": (
        "bestvideo[ext=mp4][vcodec^=avc][height<=720][protocol=https]/"
        "best[ext=mp4][vcodec^=avc][height<=720][protocol=https]/"
        "18/"
        "bestvideo[ext=mp4][height<=720][protocol=https]/"
        "best[ext=mp4][height<=720]"
    ),
    "quiet": True,
    "no_warnings": True,
    "noplaylist": True,
    "skip_download": True,
}

VIDEO_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{11}$")

ANDROID_VR_UA = "com.google.android.apps.youtube.vr.oculus/1.56.21 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip"


def parse_duration(dur_str: str | None, dur_sec: int | float | None) -> int:
    if isinstance(dur_sec, (int, float)) and dur_sec > 0:
        return int(dur_sec)
    if not dur_str:
        return 200
    parts = [int(p) for p in str(dur_str).split(":") if p.isdigit()]
    if len(parts) == 2:
        return parts[0] * 60 + parts[1]
    if len(parts) == 3:
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    return 200


def format_items(results):
    tracks = []
    for item in results:
        vid = item.get("videoId")
        if not vid:
            continue
        artists = ", ".join(a.get("name", "") for a in (item.get("artists") or []) if a.get("name"))
        thumbs = item.get("thumbnails") or []
        cover = thumbs[-1].get("url", "") if thumbs else ""
        if cover and "=w" in cover:
            cover = cover.split("=w")[0] + "=w544-h544-l90-rj"
        album = (item.get("album") or {}).get("name") or item.get("title") or "Single"
        tracks.append({
            "id": f"yt-{vid}",
            "videoId": vid,
            "title": item.get("title") or "Untitled",
            "artist": artists or "Unknown Artist",
            "album": album,
            "cover": cover or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "audioUrl": f"/api/music/yt-stream?id={vid}",
            "duration": parse_duration(item.get("duration"), item.get("duration_seconds")),
            "source": "ytmusic",
            "genre": "",
        })
    return tracks


def _score_ytdlp_audio_candidate(item: dict, idx: int) -> int:
    """Rank yt-dlp fallback search results to prefer clean studio audio tracks."""
    title = str(item.get("title") or "")
    channel = str(item.get("artist") or item.get("uploader") or item.get("channel") or "")
    desc = str(item.get("description") or "")
    t_low = title.lower()
    ch_low = channel.lower()
    meta_low = f"{t_low} {ch_low}"
    combined = f"{meta_low} {desc.lower()}"

    score = max(0, 18 - idx)

    if "official audio" in t_low:
        score += 50
    elif "lyrics" in t_low or "lyric" in t_low or "audio" in t_low:
        score += 15

    if "provided to youtube" in combined or "- topic" in ch_low or "- topic" in t_low:
        score += 45

    for penalty in (
        "live at",
        "live from",
        "coachella",
        "grammy",
        "tonight show",
        "snl",
        "karaoke",
        "reaction",
        "8d audio",
        "slowed",
        "reverb",
    ):
        if penalty in meta_low:
            score -= 60

    if "official music video" in t_low or "official video" in t_low:
        score -= 25

    if any(reupload in ch_low for reupload in ("hypemusic", "music audio", "musicklife")):
        score -= 30

    return score


def format_ytdlp_search_items(entries):
    scored_tracks = []
    for idx, item in enumerate(entries or []):
        if not isinstance(item, dict):
            continue
        if item.get("availability") in ("needs_auth", "subscriber_only", "private", "premium_only"):
            continue
        vid = str(item.get("id") or "").strip()
        if not VIDEO_ID_RE.fullmatch(vid):
            continue
        thumbs = item.get("thumbnails") or []
        cover = item.get("thumbnail") or (thumbs[-1].get("url", "") if thumbs else "")
        score = _score_ytdlp_audio_candidate(item, idx)
        track = {
            "id": f"yt-{vid}",
            "videoId": vid,
            "title": item.get("title") or "Untitled",
            "artist": item.get("artist") or item.get("uploader") or item.get("channel") or "YouTube Music",
            "album": item.get("album") or item.get("title") or "Single",
            "cover": cover or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "audioUrl": f"/api/music/yt-stream?id={vid}",
            "duration": parse_duration(item.get("duration_string"), item.get("duration")),
            "source": "ytmusic",
            "genre": "",
        }
        scored_tracks.append((score, idx, track))
    scored_tracks.sort(key=lambda entry: (-entry[0], entry[1]))
    return [track for _, _, track in scored_tracks]


def handle_search(query: str):
    clean_q = " ".join(str(query or "").split())[:160]
    if not clean_q:
        return {"tracks": []}

    if HAS_YTMUSICAPI and ytm is not None:
        try:
            results = ytm.search(clean_q, filter="songs", limit=18)
            tracks = format_items(results)
            if tracks:
                return {"tracks": tracks}
        except Exception:
            pass

    if HAS_YTDLP and yt_dlp is not None:
        try:
            q_low = clean_q.lower()
            audio_modifiers = ("live", "acoustic", "remix", "slowed", "reverb", "cover", "audio")
            search_q = (
                clean_q
                if any(re.search(rf"\b{re.escape(mod)}\b", q_low) for mod in audio_modifiers)
                else f"{clean_q} official audio"
            )
            with contextlib.redirect_stdout(sys.stderr):
                with yt_dlp.YoutubeDL(ydl_search_opts) as ydl:
                    info = ydl.extract_info(f"ytsearch18:{search_q}", download=False)
            entries = (info or {}).get("entries") or []
            return {"tracks": format_ytdlp_search_items(entries)}
        except Exception:
            pass

    return {"tracks": []}


def handle_charts():
    if HAS_YTMUSICAPI and ytm is not None:
        # Prioritize English / US Today's Biggest Hits & US Top 100 playlists
        for pid in (
            "RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs",
            "PL4fGSI1pDJn6O1LS0XSdF3RyO0Rq_LDeI",
        ):
            try:
                pl = ytm.get_playlist(pid, limit=24)
                tracks = format_items(pl.get("tracks") or [])
                if tracks:
                    return {"tracks": tracks}
            except Exception:
                pass
    return handle_search("Billboard Hot 100 top English pop hits")


def handle_stream(video_id: str):
    vid = str(video_id or "").strip()
    if vid.startswith("yt-"):
        vid = vid[3:]
    if not VIDEO_ID_RE.fullmatch(vid):
        return {"error": "Invalid video ID"}
    url = f"https://www.youtube.com/watch?v={vid}"

    # 1. yt-dlp first: standard format 140 m4a allows full file Range 0- and seeking >1MB without 403
    if HAS_YTDLP and yt_dlp is not None:
        try:
            with contextlib.redirect_stdout(sys.stderr):
                with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                    info = ydl.extract_info(url, download=False)
            direct_url = info.get("url")
            if direct_url and "sabr=1" not in direct_url:
                ext = info.get("ext") or "m4a"
                mime = "audio/webm" if ext == "webm" else "audio/mp4"
                ua = (info.get("http_headers") or {}).get("User-Agent") or "Mozilla/5.0"
                return {"url": direct_url, "mime": mime, "ua": ua, "via": "yt-dlp"}
        except Exception:
            pass

    # 2. pytubefix fallback
    if HAS_PYTUBEFIX and YouTube is not None:
        for client in ("ANDROID", "WEB", "ANDROID_VR"):
            try:
                with contextlib.redirect_stdout(sys.stderr):
                    yt = YouTube(url, client=client)
                    audio = (
                        yt.streams.filter(only_audio=True, subtype="mp4").order_by("abr").desc().first()
                        or yt.streams.get_audio_only()
                    )
                if audio and audio.url and "sabr=1" not in audio.url:
                    ua = ANDROID_VR_UA if "ANDROID" in client else "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
                    return {
                        "url": audio.url,
                        "mime": audio.mime_type or "audio/mp4",
                        "ua": ua,
                        "via": f"pytubefix:{client}",
                    }
            except Exception:
                continue

    return {"error": "Could not resolve audio stream"}


def _normalize_video_variant(variant: str | None) -> str:
    return "lyric" if str(variant or "").strip().lower() == "lyric" else "official"


def _normalize_token(value: str) -> str:
    return re.sub(r"[^a-z0-9\s]", " ", str(value or "").lower()).strip()


def _score_video_candidate(
    title: str,
    channel: str,
    idx: int,
    variant: str = "official",
    artist: str = "",
    expected_title: str = "",
) -> int:
    """Rank video search candidates for either official music videos or lyric videos."""
    mode = _normalize_video_variant(variant)
    t_low = title.lower()
    ch_low = channel.lower()
    norm_ch = " ".join(_normalize_token(channel).split())
    norm_title = " ".join(_normalize_token(title).split())
    norm_artist = " ".join(_normalize_token(artist).split())
    norm_expected_title = " ".join(_normalize_token(expected_title).split())
    score = max(0, 10 - idx)

    if norm_expected_title:
        title_words = [w for w in norm_expected_title.split() if len(w) >= 2]
        if norm_expected_title in norm_title:
            score += 90
        elif title_words and sum(1 for w in title_words if w in norm_title) >= max(1, (len(title_words) * 7 + 9) // 10):
            score += 55
        elif not any(w in norm_title for w in title_words):
            score -= 130

    artist_compact = norm_artist.replace(" ", "")
    ch_compact = norm_ch.replace(" ", "")
    artist_matched = bool(
        norm_artist
        and len(norm_artist) >= 2
        and (
            artist_compact in ch_compact
            or any(tok in norm_ch for tok in norm_artist.split() if len(tok) >= 3)
        )
    )

    if any(spam in ch_low for spam in ("beatstream", "covers culture", "karaoke", "hypemusic", "lyrics hub", "audio hub", "vibe music")):
        score -= 70

    if mode == "lyric":
        if "official lyric video" in t_low or "official lyrics video" in t_low:
            score += 60
        elif "lyric video" in t_low or "lyrics video" in t_low:
            score += 48
        elif "with lyrics" in t_low:
            score += 32
        elif "lyric" in t_low or "lyrics" in t_low:
            score += 22

        if artist_matched:
            score += 35
        if "vevo" in ch_low or "official" in ch_low:
            score += 12

        for penalty in ("reaction", "karaoke", "8d audio", "slowed", "reverb", "nightcore"):
            if penalty in t_low:
                score -= 45
        if re.search(r"\b(?:cover|live)\b", t_low):
            score -= 45

        if "official music video" in t_low and "lyric" not in t_low:
            score -= 25

        return score

    if "official music video" in t_low:
        score += 50
    elif "official video" in t_low:
        score += 35
    elif "music video" in t_low:
        score += 20
    elif "official" in t_low:
        score += 10

    if artist_matched:
        score += 55
    if "vevo" in ch_low or "official" in ch_low:
        score += 25
    if artist_matched and ("vevo" in ch_low or "official" in ch_low):
        score += 20
    if "- topic" in ch_low:
        score -= 18
    if norm_artist and not artist_matched and "vevo" not in ch_low:
        score -= 25

    if re.search(r"\b(?:live\s+(?:from|at|on)|vma|vmas|grammy|brit\s+awards|coachella|snl|tiny\s+desk|medley|mashup|bbc\s+radio)\b", t_low):
        score -= 75
    if "/" in title:
        score -= 20

    for penalty in ("reaction", "cover", "karaoke", "8d audio", "slowed", "reverb", "sped up", "nightcore", "live performance"):
        if penalty in t_low:
            score -= 50

    return score


def _pick_best_video_candidate(
    candidates: list[dict], variant: str = "official", artist: str = "", expected_title: str = ""
) -> dict | None:
    mode = _normalize_video_variant(variant)
    default_title = "Lyric Video" if mode == "lyric" else "Official Music Video"
    best = None
    best_score = -10**9
    for idx, cand in enumerate(candidates):
        vid = str(cand.get("videoId") or "").strip()
        if not VIDEO_ID_RE.fullmatch(vid):
            continue
        title = str(cand.get("title") or "").strip()
        if mode == "lyric" and "lyric" not in title.lower():
            continue
        channel = str(cand.get("channel") or "YouTube").strip()
        thumb = str(cand.get("thumbnail") or "").strip() or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        score = _score_video_candidate(title, channel, idx, mode, artist, expected_title)
        if mode == "lyric" and score <= 0:
            continue
        if score > best_score:
            best_score = score
            best = {
                "videoId": vid,
                "title": title or default_title,
                "channel": channel,
                "thumbnail": thumb,
            }
    return best


def _collect_ytm_video_candidates(query: str, limit: int = 6) -> list[dict]:
    if not (HAS_YTMUSICAPI and ytm is not None):
        return []
    try:
        results = ytm.search(query, filter="videos", limit=limit)
    except Exception:
        return []
    candidates = []
    for item in results or []:
        vid = item.get("videoId")
        artists = ", ".join(a.get("name", "") for a in (item.get("artists") or []) if a.get("name"))
        thumbs = item.get("thumbnails") or []
        cover = thumbs[-1].get("url", "") if thumbs else ""
        candidates.append({
            "videoId": vid,
            "title": item.get("title") or "",
            "channel": artists or (item.get("channel") or {}).get("name") or "YouTube",
            "thumbnail": cover,
        })
    return candidates


def _collect_ytdlp_video_candidates(query: str, limit: int = 6) -> list[dict]:
    if not (HAS_YTDLP and yt_dlp is not None):
        return []
    try:
        with contextlib.redirect_stdout(sys.stderr):
            with yt_dlp.YoutubeDL(ydl_search_opts) as ydl:
                info = ydl.extract_info(f"ytsearch{limit}:{query}", download=False)
    except Exception:
        return []
    entries = (info or {}).get("entries") or []
    candidates = []
    for item in entries:
        if not isinstance(item, dict):
            continue
        thumbs = item.get("thumbnails") or []
        cover = item.get("thumbnail") or (thumbs[-1].get("url", "") if thumbs else "")
        candidates.append({
            "videoId": item.get("id"),
            "title": item.get("title") or "",
            "channel": item.get("artist") or item.get("uploader") or item.get("channel") or "YouTube",
            "thumbnail": cover,
        })
    return candidates


def handle_video_search(query: str, variant: str = "official", artist: str = "", expected_title: str = ""):
    mode = _normalize_video_variant(variant)
    clean = " ".join(str(query or "").split())[:160]
    clean_artist = " ".join(str(artist or "").split())[:80]
    clean_title = " ".join(str(expected_title or "").split())[:100]
    if not clean:
        return {"error": f"No {mode} video found"}

    if mode == "lyric":
        q = clean if "lyric" in clean.lower() else f"{clean} lyrics video"
        seen_ids: set[str] = set()
        candidates: list[dict] = []
        for cand in _collect_ytdlp_video_candidates(q, limit=8) + _collect_ytm_video_candidates(q, limit=6):
            vid = str(cand.get("videoId") or "").strip()
            if not vid or vid in seen_ids:
                continue
            seen_ids.add(vid)
            candidates.append(cand)
        best = _pick_best_video_candidate(candidates, mode, clean_artist, clean_title)
        if best:
            return best
        return {"error": "No lyric video found"}

    q = clean if "official" in clean.lower() else f"{clean} official music video"

    # Merge both ytm and ytdlp video results so VEVO/artist channels win over topic/reuploaders
    seen_ids: set[str] = set()
    candidates: list[dict] = []
    for cand in _collect_ytm_video_candidates(q, limit=6) + _collect_ytdlp_video_candidates(q, limit=6):
        vid = str(cand.get("videoId") or "").strip()
        if not vid or vid in seen_ids:
            continue
        seen_ids.add(vid)
        candidates.append(cand)

    best = _pick_best_video_candidate(candidates, mode, clean_artist, clean_title)
    if best:
        return best

    return {"error": "No official video found"}


def _resolution_height(stream) -> int:
    res = str(getattr(stream, "resolution", "") or "").lower().rstrip("p")
    return int(res) if res.isdigit() else 0


def handle_video_stream(video_id: str):
    vid = str(video_id or "").strip()
    if vid.startswith("yt-"):
        vid = vid[3:]
    if not VIDEO_ID_RE.fullmatch(vid):
        return {"error": "Invalid YouTube video ID"}

    url = f"https://www.youtube.com/watch?v={vid}"

    if HAS_YTDLP and yt_dlp is not None:
        try:
            with contextlib.redirect_stdout(sys.stderr):
                with yt_dlp.YoutubeDL(ydl_video_opts) as ydl:
                    info = ydl.extract_info(url, download=False)
            direct_url = (info or {}).get("url")
            if direct_url and "sabr=1" not in direct_url:
                ua = (info.get("http_headers") or {}).get("User-Agent") or "Mozilla/5.0"
                return {"url": direct_url, "mime": "video/mp4", "ua": ua, "via": "yt-dlp"}
        except Exception:
            pass

    if HAS_PYTUBEFIX and YouTube is not None:
        for client in ("ANDROID", "WEB", "ANDROID_VR"):
            try:
                with contextlib.redirect_stdout(sys.stderr):
                    yt = YouTube(url, client=client)
                    streams = list(
                        yt.streams.filter(only_video=True, file_extension="mp4")
                        .order_by("resolution")
                        .desc()
                    ) or list(
                        yt.streams.filter(progressive=True, file_extension="mp4")
                        .order_by("resolution")
                        .desc()
                    )
                    chosen = next(
                        (s for s in streams if 240 <= _resolution_height(s) <= 720),
                        streams[0] if streams else None,
                    )
                if chosen and chosen.url and "sabr=1" not in chosen.url:
                    ua = (
                        ANDROID_VR_UA
                        if "ANDROID" in client
                        else "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
                    )
                    return {
                        "url": chosen.url,
                        "mime": chosen.mime_type or "video/mp4",
                        "ua": ua,
                        "via": f"pytubefix:{client}",
                    }
            except Exception:
                continue

    return {"error": "Could not resolve video stream"}


req_count = 0
for raw_line in sys.stdin:
    line = raw_line.strip()
    if not line:
        continue
    req_count += 1
    if req_count % 25 == 0:
        gc.collect()
    req_id = None
    try:
        req = json.loads(line)
        req_id = req.get("id")
        action = req.get("action")
        if action == "search":
            res = handle_search(req.get("query") or "top hits")
        elif action == "charts":
            res = handle_charts()
        elif action == "stream":
            res = handle_stream(req.get("videoId") or "")
        elif action == "video_search":
            variant = req.get("variant") or "official"
            artist = req.get("artist") or ""
            expected_title = req.get("title") or ""
            res = handle_video_search(
                req.get("query") or "",
                variant=variant,
                artist=artist,
                expected_title=expected_title,
            )
        elif action == "video_stream":
            res = handle_video_stream(req.get("videoId") or "")
        else:
            res = {"error": f"Unknown action: {action}"}
        sys.stdout.write(json.dumps({"id": req_id, "ok": "error" not in res, "data": res}) + "\n")
        sys.stdout.flush()
    except Exception as exc:
        sys.stdout.write(json.dumps({"id": req_id, "ok": False, "data": {"error": str(exc)}}) + "\n")
        sys.stdout.flush()
