# SQUARE Media Hub — Backend Architecture & API Specification

> Complete reference manual for the companion Express backend, optional Python audio resolver, third-party upstream integrations, streaming pipelines, SSRF/proxy security controls, and production serving powering the SQUARE Liquid Glass Media Hub.

---

## 1. High-Level Architecture Overview

SQUARE combines an **Express + TypeScript** companion backend (`server/`) with an optional warm **Python helper worker** (`server/yt_resolver.py`) and a **Vite + React 19 liquid-glass frontend** (`src/`). In production, when `dist/index.html` exists, the Express server also serves the compiled SPA directly.

```mermaid
flowchart TD
    Client["SQUARE Web/Mobile UI (React 19 + Vite)"]

    subgraph BackendGateway ["Express Backend Gateway (:3001)"]
        Health["Health & Image Proxy (/api/health, /api/proxy-image)"]
        MusicRouter["Music Service & Streaming Proxy"]
        CinemaRouter["TMDB, Cinemeta, TorrentClaw & Archive.org Cinema"]
        AnimeRouter["AniList & Zanix Scraper"]
        CleanPlayerProxy["Clean Player Ad-Free Proxy (/api/anime/clean-player)"]
        GamesRouter["Multi-Source Games Aggregator & FreeToGame Fallback"]
        LocalMediaRouter["Local Library & Range Streamer"]
        StaticDist["Production SPA Static Server (dist/)"]
    end

    subgraph ThirdPartyUpstreams ["Upstream APIs & Content Networks"]
        JioSaavn["JioSaavn (song.generateAuthToken + aac.saavncdn.com)"]
        YTM["YouTube Music (Python yt-dlp / pytubefix / ytmusicapi + InnerTube / Piped / Invidious fallback)"]
        Audius["Audius Public Nodes (api.audius.co)"]
        Artwork["Artwork & Embeds (Spotify Embed, iTunes, Deezer, MusicBrainz CAA)"]
        LRCLIB["LRCLIB (Synced LRC & Plain Lyrics)"]
        TMDB["The Movie Database (v3 REST API)"]
        Cinemeta["Stremio Cinemeta (v3-cinemeta.strem.io)"]
        TorrentClaw["TorrentClaw API & Stremio Streams (torrentclaw.com)"]
        ArchiveOrg["Internet Archive (archive.org metadata)"]
        VidLink["VidLink Prime HD (vidlink.pro)"]
        Vidsrc["Vidsrc PM (vidsrc.pm)"]
        TwoEmbed["2Embed (2embed.cc)"]
        AniList["AniList GraphQL (graphql.anilist.co)"]
        Zanix["Zanix / NovusCloud (zanix.tr / novuscloud.buzz / zanixcloud.blog)"]
        Quenq["Quenq (quenq.com/arcade & quenq.com/apps)"]
        CrazyGames["CrazyGames (crazygames.com __NEXT_DATA__ & sitemap)"]
        FoundPlay["FoundPlay (foundplay.io/browse & /go)"]
        PlayInTheBrowser["PlayInTheBrowser (playinthebrowser.blogspot.com)"]
        FreeToGame["FreeToGame Fallback (freetogame.com)"]
    end

    Client -->|API Requests & Range Streams| BackendGateway
    MusicRouter --> JioSaavn
    MusicRouter --> YTM
    MusicRouter --> Audius
    MusicRouter --> Artwork
    MusicRouter --> LRCLIB
    CinemaRouter --> TMDB
    CinemaRouter --> Cinemeta
    CinemaRouter --> TorrentClaw
    CinemaRouter --> ArchiveOrg
    AnimeRouter --> AniList
    AnimeRouter --> Zanix
    CleanPlayerProxy -->|SSRF & Host-Allowlist Protected| Zanix
    GamesRouter --> Quenq
    GamesRouter --> CrazyGames
    GamesRouter --> FoundPlay
    GamesRouter --> PlayInTheBrowser
    GamesRouter -->|Fallback| FreeToGame
    Client -->|Auto-Failover Embeds| VidLink
    Client -->|Backup Failover| Vidsrc
    Client -->|Backup Failover| TwoEmbed
```

---

## 2. Technology Stack & Key Dependencies

| Component | Technology | Version / Tooling | Purpose |
|---|---|---|---|
| **Server Framework** | Node.js + Express | `express ^4.21.2`, TypeScript `^5.7.3`, `tsx ^4.19.2` | REST API gateway, range proxy, SSRF-hardened proxies, caching, `dist/` static serving |
| **Python Audio Resolver** | Python 3.10+ (optional) | `yt-dlp >= 2024.12.0`, `ytmusicapi >= 1.8.0`, `pytubefix >= 8.0.0` (`server/requirements.txt`) | Warm JSON-lines stdin/stdout worker for YT Music search, charts, and non-SABR stream extraction |
| **Frontend Framework** | React 19 | `react ^19.0.0`, Vite `^6.1.0`, Tailwind CSS `^4.0.9`, Lucide Icons | Liquid-glass responsive interface |
| **Video Player Engine** | HLS.js + Native Video + Iframes | `hls.js ^1.5.18` | Adaptive bitrate streaming & embedded failover |
| **JioSaavn Resolution** | JioSaavn Auth API | `song.generateAuthToken` (`aac.saavncdn.com`) | Resolves 320kbps authenticated CDN stream URLs without local crypto keys |
| **TorrentClaw & Cinemeta** | TorrentClaw + Stremio Cinemeta | `torrentclaw.com`, `v3-cinemeta.strem.io` (`server/torrentclaw.ts`, `server/watchHub.ts`) | Watch Hub aggregator, TV Series discovery, season breakdowns, verified magnet/torrent releases, and `.torrent` downloads |
| **HTML Scraping** | Cheerio | `cheerio ^1.2.0` | Parses Zanix anime search/episodes, Quenq arcade/classic port catalogs, and FoundPlay game cards |

---

## 3. Security Hardening & Production Serving

Implemented in [server/netGuard.ts](server/netGuard.ts), [server/index.ts](server/index.ts), [server/ytmusic.ts](server/ytmusic.ts), [server/hianime.ts](server/hianime.ts), and [server/gamesProviders.ts](server/gamesProviders.ts):

- **Restricted CORS:**
  - Allows only local dev/app origins (`http://localhost:*`, `http://127.0.0.1:*`, `https://localhost:*`, `https://127.0.0.1:*`) or requests with no `Origin` header.
- **SSRF Protection (`assertSafePublicUrl` & `fetchWithSafeRedirects` in [server/netGuard.ts](server/netGuard.ts)):**
  - Shared by [server/index.ts](server/index.ts) and [server/ytmusic.ts](server/ytmusic.ts) (`proxyYTAudioStream`).
  - Validates `http:` / `https:` schemes and blocks `localhost`, `*.localhost`, `*.local`, and `*.internal` hostnames.
  - Resolves hostnames via `node:dns/promises` (`lookup(..., { all: true })`) and blocks loopback (`127.0.0.0/8`, `::1`, `::ffff:127.*`), private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`), link-local/metadata (`169.254.0.0/16`, `fe80::/10`), CGNAT (`100.64.0.0/10`), unspecified (`0.0.0.0/8`, `::`), and multicast/reserved ranges.
  - Uses `redirect: 'manual'` and validates up to 3 redirect hops through `assertSafePublicUrl` (and custom per-endpoint validators).
- **Hardened Proxies:**
  - `/api/proxy-image`: Uses `fetchWithSafeRedirects`, enforces a raster-only MIME allowlist (`image/jpeg`, `image/jpg`, `image/png`, `image/webp`, `image/gif`, `image/avif`, `image/bmp`, `image/x-icon`, `image/vnd.microsoft.icon`; explicitly rejects `image/svg+xml` — no SVG — and other types with `415`), caps response bodies at **10 MB**, sets `Content-Security-Policy: default-src 'none'; sandbox` and `X-Content-Type-Options: nosniff`, and returns `403` for blocked hosts/IPs.
  - `/api/anime/clean-player`: Enforces both `assertSafePublicUrl` and a hostname allowlist (`novuscloud.buzz`, `zanixcloud.blog`, `zanix.tr`, live hosts from `getPlayerHosts()` in [server/hianime.ts](server/hianime.ts), plus optional `ALLOWED_CLEAN_PLAYER_HOSTS`), returning `403` for disallowed hosts with no open-redirect fallback. Injects telemetry/ad-suppression scripts case-insensitively after `<head>` (`/<head\b[^>]*>/i`), sanitizes `t` (`safeStartTime`), sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`, and is embedded with `sandbox="allow-scripts allow-forms allow-presentation"` on the clean-player iframe.
- **Local Media Containment & Range Streaming:**
  - `ALLOWED_LOCAL_ROOTS` defaults to `media/`, `~/Music`, and `~/Videos`; `~/Downloads` is opt-in only when `ALLOW_DOWNLOADS_SCAN=true`.
  - `/api/local/scan` and `/api/local/stream` resolve symlinks via `fs.realpathSync` on both `ALLOWED_LOCAL_ROOTS` and target paths before verifying containment, and restrict `.zip` ROMs strictly to `media/` (`MEDIA_DIR`).
  - `/api/local/scan` registers discovered files in an in-memory `localStreamRegistry` and emits opaque `/api/local/stream?id=...` URLs along with sanitized folder labels (never leaking raw OS paths).
  - `/api/local/stream` resolves opaque `id` (or validates explicit `path` within `ALLOWED_LOCAL_ROOTS`), verifies `stat.isFile()`, restricts extensions to `AUDIO_EXT`, `VIDEO_EXT`, and `ROM_EXT` (with `.zip` allowed only under `MEDIA_DIR`, returning `403` otherwise), includes ROM MIME types, parses `bytes=start-end`, `bytes=start-`, and `bytes=-suffix` ranges (returning `416` with `Content-Range: bytes */<size>` when invalid), and handles `HEAD` requests without streaming a body.
- **Production SPA Serving:**
  - After all `/api/*` routes, if `dist/index.html` exists, mounts `express.static(dist)` and a `GET` SPA fallback for non-`/api` routes.

---

## 4. Complete API Endpoint Catalog

### 4.1 System & Media Proxy APIs

- **`GET /api/health`**: Returns server health and ISO timestamp (`{ ok: true, time }`) without exposing OS filesystem paths.
- **`GET /api/proxy-image?url={url}`**: SSRF-protected raster-only image proxy (no SVG; returns `415` for non-allowlisted MIME types), 10 MB body limit, `Content-Security-Policy: default-src 'none'; sandbox`, 24h public cache header, `X-Content-Type-Options: nosniff`, shorter 2.5s timeout for flaky `audius-nodes.com` hosts, and clean `502` JSON error responses when upstream returns `>= 500` or fails.

### 4.2 Music APIs & Streaming Pipelines

- **`GET /api/music/discover?q={query}`**:
  - Blends YouTube Music (with single-track compilation filtering in [server/ytmusic.ts](server/ytmusic.ts) skipping `duration > 600` or compilation/mix titles when single tracks exist), JioSaavn, and Audius tracks in parallel with title deduplication.
  - Passes combined tracks through `enrichDiscoverTracks` in [server/artwork.ts](server/artwork.ts) (bounded concurrency of 6, 2.5s timeout per lookup) to replace 16:9 `i.ytimg.com` / flaky `audius-nodes.com` thumbnails with official square covers and attach real `artistImage` portraits for top unique artists.
  - Uses an in-memory stale-while-revalidate cache (**10-minute TTL**, `X-Cache: HIT|STALE|MISS|BYPASS`) when `q` is empty, pre-warmed on startup.
- **`GET /api/music/artwork?title={title}&artist={artist}&kind={track|album|artist}`**:
  - Implemented in [server/artwork.ts](server/artwork.ts) (`resolveOfficialArtwork`); zero-key official cover & artist portrait resolver with a **24-hour** in-memory hit cache (**30-minute** miss cache) and in-flight deduplication:
    - `kind=artist`: queries Deezer Artist Search (`api.deezer.com/search/artist`) and returns `picture_xl` (1000x1000) or `picture_big`.
    - `kind=track|album`: queries Apple iTunes Search (`itunes.apple.com/search`, upgrading `100x100bb` → `600x600bb`), falls back to Deezer Search (`api.deezer.com/search`), and then MusicBrainz + Cover Art Archive (`musicbrainz.org/ws/2/release` → `coverartarchive.org/release/{mbid}/front-500`).
  - Returns `{ url: string | null }`.
- **`GET /api/music/spotify-embed?url={spotifyUrlOrUri}`**:
  - Implemented in [server/artwork.ts](server/artwork.ts) (`parseSpotifyUrl`, `fetchSpotifyEmbed`); validates `open.spotify.com` URLs and `spotify:{track|album|playlist|artist}:{id}` URIs, fetches `https://open.spotify.com/embed/{kind}/{id}` via `fetchWithSafeRedirects` (restricted to `open.spotify.com`), parses `<script id="__NEXT_DATA__">` (with base64 `#initial-state` fallback), upgrades Spotify CDN artwork (`ab67616d00001e02` → `ab67616d0000b273`), and extracts `entity.name`, cover art, and `trackList` (`title`, `subtitle`, `artists`, `duration`, `audioPreview`). Cached for **30 minutes**; returns `{ entity }`.
- **`GET /api/music/yt-search?q={query}`**:
  - Queries the warm Python worker ([server/yt_resolver.py](server/yt_resolver.py)) using `ytmusicapi` or `yt-dlp` (`ytsearch18:`), and falls back automatically to Node's InnerTube HTML parser in [server/ytmusic.ts](server/ytmusic.ts) if Python or optional packages are unavailable.
- **`GET /api/music/yt-stream?id={videoId}`**:
  - Resolves direct audio URLs via Python (`yt-dlp` format `bestaudio[ext=m4a]/bestaudio/best`, then `pytubefix`) with a **4-hour** cache TTL, or falls back to Piped/Invidious instances with a **25-minute** cache TTL.
  - Forwards HTTP `Range` requests (`206 Partial Content`) and handles `HEAD` probes.
- **`GET /api/music/prefetch?id={videoId}`**:
  - Pre-resolves and warms the `streamCache` entry (4h TTL for Python-resolved URLs, 25m TTL for Piped/Invidious fallbacks) before playback starts.
- **`GET /api/music/saavn-stream?enc={encryptedMediaUrl}`**:
  - Implemented in [server/jiosaavn.ts](server/jiosaavn.ts); exchanges the encrypted media token via JioSaavn's `song.generateAuthToken` (`bitrate=320`) endpoint, rewrites `web.saavncdn.com` to `aac.saavncdn.com`, caches the resolved CDN URL for **20 minutes** (search results cached **12 minutes**), and proxies audio with `Range` forwarding.
- **`GET /api/music/lyrics?title={title}&artist={artist}`**:
  - Queries `https://lrclib.net/api/search` and returns `{ syncedLyrics, plainLyrics }`.

### 4.3 Cinema (Movies & TV Shows) APIs

- **`GET /api/cinema/watch-hub`**:
  - Implemented in [server/watchHub.ts](server/watchHub.ts) (`getWatchHubFeed`); pre-warmed at startup (`1500ms`) with a **15-minute** in-memory cache (`WATCH_HUB_TTL_MS`) and in-flight promise deduplication (`watchHubInflight`).
  - Aggregates all Watch showcase rails in parallel (`Promise.allSettled`, `7000ms` abort timeout per upstream) and returns a `WatchHubPayload` (`{ hero, movies, top10, tvSeries, anime, animeMovies, action, thriller }`):
    - **`hero`, `movies`, `top10`**: Fetches Stremio Cinemeta `/catalog/movie/top.json` (with `getMovieCatalogFallback` fallback), upgrades posters (`/poster/medium/`) and landscape banners (`/background/large/`), preserves/derives Metahub title `logo` URLs (`images.metahub.space/logo/medium/{imdbId}/img`), ranks popular rated modern titles, and extracts top 5 distinct-banner `hero` spotlights, top 18 `movies`, and top 10 `top10` landscape cards.
    - **`tvSeries`**: Calls `getTvSeriesCatalog({})` from [server/torrentclaw.ts](server/torrentclaw.ts) and enriches/supplements with Cinemeta `/catalog/series/top.json` up to 16 cards with landscape `banner`, `imdbId`, `tmdbId`, and `logo`.
    - **`anime` & `animeMovies`**: Queries AniList GraphQL (`graphql.anilist.co`) in parallel for trending anime series (`format_in: [TV, ONA, OVA, SPECIAL]`, `sort: TRENDING_DESC`) and popular anime films (`format: MOVIE`, `sort: POPULARITY_DESC`), mapping episodes, trailers, ratings, and descriptions.
    - **`action` & `thriller`**: Queries Cinemeta `/catalog/movie/top/genre=Action.json` and `/catalog/movie/top/genre=Thriller.json` (16 items each with `banner` and `logo`).
- **`GET /api/movies/catalog?q={query}`**:
  - When optional `TMDB_BEARER_TOKEN` is configured, queries TMDB v3 (`/search/movie`, `/trending/movie/week`, or `/movie/popular` fallback) with a **15-minute** in-memory cache for home listings (`!q`). When `TMDB_BEARER_TOKEN` is unset (or TMDB fails/times out), uses **Stremio Cinemeta** (`v3-cinemeta.strem.io`) for fast, key-free trending blockbusters, genre filtering, Metahub HD posters and `logo` URLs, `imdbId`, and `moviedb_id` resolution, falling back to **TorrentClaw** movie search and then Internet Archive (`archive.org/advancedsearch.php`) if Cinemeta is unreachable.
- **`GET /api/tv/catalog?q={query}&genre={genre}`**:
  - Implemented in [server/torrentclaw.ts](server/torrentclaw.ts) (`getTvSeriesCatalog`); queries TorrentClaw `/api/v1/trending?period=weekly` + `/api/v1/search?type=show&votes_min=10000&include=seasons` for trending TV series, or `/api/v1/search` for keyword/genre queries, with a **15-minute** bounded cache (100 entries) and automatic **Stremio Cinemeta** fallback (`catalog/series/top`). Maps shows to `CinemaItem` with `mediaType: 'tv'`, `seasons`, and initial Season 1 `episodes`.
- **`GET /api/cinema/resolve-tmdb?title={title}&type={movie|tv}`**:
  - Resolves a title's TMDB ID (`tmdbId`), IMDB ID (`imdbId`), poster, backdrop banner, release year, and overview via TMDB v3 (when `TMDB_BEARER_TOKEN` is configured), **Stremio Cinemeta**, or **TorrentClaw** fallback.
- **`GET /api/cinema/seasons?imdbId={ttId}&tmdbId={id}&title={title}`**:
  - Implemented in [server/torrentclaw.ts](server/torrentclaw.ts) (`getCinemaSeasons`); resolves season/episode counts via TorrentClaw (`include=seasons`) with a **15-minute** cache, falling back to Cinemeta `meta/series/{imdbId}.json` grouped by season.
- **`GET /api/cinema/torrents?imdbId={ttId}&tmdbId={id}&title={title}&type={movie|tv}&season={n}&episode={n}&packOnly={bool}`**:
  - Implemented in [server/torrentclaw.ts](server/torrentclaw.ts) (`getCinemaTorrents`); resolves `imdbId` when missing, queries TorrentClaw's Stremio stream endpoint (`/api/stremio/stream/{movie|series}/{id}.json`) for anonymous instant magnet links with up to 12 `udp://`/`https://` trackers, and combines/prefers `/api/v1/search` releases (including season packs and rich audio/subtitle/HDR/seeder metadata) when an optional `x-torrentclaw-key` header or `TORRENTCLAW_API_KEY` env var is supplied. Cached for **5 minutes** in key-scoped partitions (`anon` vs hashed key).
- **`GET /api/cinema/torrent-file?hash={40-hex-infoHash}`**:
  - Implemented in [server/torrentclaw.ts](server/torrentclaw.ts) (`downloadTorrentFile`); validates `/^[a-f0-9]{40}$/i`, requires a sanitized `x-torrentclaw-key` header or `TORRENTCLAW_API_KEY` (returning `401` with `registerUrl` when absent/rejected), fetches `https://torrentclaw.com/api/v1/torrent/{hash}` with `fetchWithSafeRedirectsDetailed` pinned strictly to `https://torrentclaw.com` and `User-Agent: SQUARE-Media-Hub/1.0`, enforces a **10 MB** body limit, sanitizes `Content-Disposition`, and streams `application/x-bittorrent` with `X-Content-Type-Options: nosniff`.
- **`GET /api/movies/resolve?id={archiveId}`**:
  - Queries `https://archive.org/metadata/{id}` to extract direct `.mp4` / `.webm` streams and `.vtt` / `.srt` subtitles.

#### High-Speed Multi-Server Movie Failover Queue
When a user opens a movie or TV series in [src/components/cinema/CinemaPlayerModal.tsx](src/components/cinema/CinemaPlayerModal.tsx), the player runs an automated failover queue:

| Rank | Provider | URL Scheme | Key Characteristics |
|---|---|---|---|
| **0 (Primary)** | **VidLink Prime HD** | `https://vidlink.pro/movie/{tmdbId}?autoplay=true&primaryColor=34d399` | 1080p, ad-free, no sandbox check, autoplay enabled, resume timestamp via `&start={sec}` |
| **1 (Backup 1)** | **Vidsrc PM** | `https://vidsrc.pm/embed/movie/{tmdbId}?t={sec}` | High availability, multi-audio tracks |
| **2 (Backup 2)** | **2Embed** | `https://2embed.cc/embed/{tmdbId}` | Reliable secondary mirror |
| **3 (Backup 3)** | **AutoEmbed** | `https://player.autoembed.me/embed/movie/{tmdbId}` | Global CDN backup |

### 4.4 Anime APIs & Clean Player Proxy

- **`GET /api/anime/catalog?q={query}`**:
  - Queries AniList GraphQL (`https://graphql.anilist.co`) for trending or searched anime metadata, trailers, and episode lists.
- **`GET /api/anime/stream-catalog?q={query}`**:
  - Scrapes Zanix (`zanix.tr`) search or top-airing listings via `searchHiAnime` in [server/hianime.ts](server/hianime.ts).
- **`GET /api/anime/episodes?id={animeId}`**:
  - Bootstraps a Zanix AJAX session token and fetches episode numbers, titles, AniList IDs, and MAL IDs.
- **`GET /api/anime/servers?episodeId={epId}&type={sub|dub}&aniId={aniId}&malId={malId}&ep={epNum}`**:
  - Resolves embed URLs using live `CDN` / `ZCDN` hosts (`getPlayerHosts()`, cached **30 minutes**), prioritizing NovusCloud servers (`s-3`, `s-4`).
- **`GET /api/anime/resolve-embed?title={title}&anilistId={anilistId}&ep={epNum}&type={sub|dub}`**:
  - Returns direct NovusCloud embeds when `anilistId` is present, or resolves servers by matching the anime title on Zanix.
- **`GET /api/anime/clean-player?url={targetUrl}&t={resumeSeconds}`**:
  - Validates the target URL and redirects against `assertSafePublicUrl` and the clean-player hostname allowlist, neutralizes `isSandboxed()`, strips popunder ad scripts, injects `<base href="...">` + `window.open` suppression case-insensitively into `<head>`, bridges `<video>` telemetry via `postMessage`, seeks to sanitized `safeStartTime`, sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`, and runs inside `sandbox="allow-scripts allow-forms allow-presentation"` on the clean-player iframe.

### 4.5 Games & Local Media Library APIs

- **`GET /api/games/catalog?source={source}&category={category}&q={query}`**:
  - Implemented across [server/gamesProviders.ts](server/gamesProviders.ts) (`getCombinedGamesCatalog`) and [server/quenq.ts](server/quenq.ts) (`getQuenqCatalog`), pre-warmed softly at startup and cached in-memory for **60 minutes** with in-flight promise deduplication. All outbound fetches use `fetchWithSafeRedirects` with `https:` and expected-host validation (no `eval` or `vm.runInNewContext`).
  - Aggregates four upstream providers in parallel (`Promise.allSettled`) and orders them cleanly as:
    1. **Quenq Classic Ports** (`quenq-app-*` from `https://quenq.com/apps/`, e.g., `gta-3`, `vice-city`, `minecraft`, `project-igi`, `dr-driving`).
    2. **CrazyGames Featured / Trending** (`cg-*` curated from `<script id="__NEXT_DATA__">` across `https://www.crazygames.com/` and top `/c/*` categories with `categoryName` and `imgs.crazygames.com` artwork).
    3. **PlayInTheBrowser Ports** (`pitb-*` safely tokenized from `const GAMES = [...]` on `https://playinthebrowser.blogspot.com/`).
    4. **FoundPlay Indie Hits** (`fp-*` scraped from `https://foundplay.io/browse?page=1..12` with bounded concurrency and lazy embed resolution).
    5. **Quenq Arcade** (`quenq-arcade-*`, 1,300+ embedded games from `https://quenq.com/arcade/`).
    6. **Remaining CrazyGames** (`cg-*` full sitemap index from `https://www.crazygames.com/sitemap`, deduplicated against curated entries).
  - Supports optional `?source=quenq|crazygames|foundplay|playinthebrowser`, `?category=` (genre substring match), and `?q=` (title/genre/description/platform filter), returning `{ items, total }`. Falls back to FreeToGame (`https://www.freetogame.com/api/games`) only if the combined catalog fails or is empty.
- **`GET /api/games/resolve?id={idOrSlug}`**:
  - Routes `fp-*` IDs to `resolveFoundPlayEmbed` in [server/gamesProviders.ts](server/gamesProviders.ts): validates `/^[a-z0-9-]{1,120}$/i`, fetches `https://foundplay.io/go/{slug}` with `redirect: 'manual'`, validates the `Location` target via `assertSafePublicUrl` and `https:` (`toSafeHttpsUrl`), and caches resolved embed URLs for **60 minutes**.
  - Routes `quenq-*` (and unprefixed Quenq slugs) to `resolveQuenqEmbed` in [server/quenq.ts](server/quenq.ts), inspecting `https://quenq.com/apps/{slug}/` or `https://quenq.com/arcade/{slug}/` to extract the live playable `<iframe>` or `static.quenq.com` embed URL.
  - Resolves `cg-*` / `pitb-*` IDs from the cached combined catalog when present, returning `{ embedUrl }`.
- **`GET /api/local/scan?dir={dir}`**:
  - Scans `ALLOWED_LOCAL_ROOTS` (`media/`, `~/Music`, `~/Videos` by default; `~/Downloads` opt-in via `ALLOW_DOWNLOADS_SCAN=true`, or a permitted `dir` under `ALLOWED_LOCAL_ROOTS`) up to 3 levels (`depth 0..2`) for audio, video, and retro ROM files (`.nes`, `.sfc`, `.smc`, `.gba`, `.gb`, `.gbc`, `.n64`, `.z64`, and `.zip` under `media/` only), returning opaque `/api/local/stream?id=...` URLs and sanitized folder labels.
- **`GET /api/local/stream?id={id}`** (or **`?path={fullFilePath}`**):
  - Symlink-safe local media & ROM streamer resolving opaque `id` via `localStreamRegistry` (or `path` within `ALLOWED_LOCAL_ROOTS`), enforcing extension allowlisting and `media/`-only `.zip` containment, `HEAD` support, HTTP `206 Partial Content` Range streaming, and `416 Range Not Satisfiable` responses.

---

## 5. Background Health Monitor & Auto-Failover Engine

Implemented in [src/components/cinema/CinemaPlayerModal.tsx](src/components/cinema/CinemaPlayerModal.tsx):

```mermaid
stateDiagram-v2
    [*] --> PrimaryStream: Mount Player (Autoplay)
    PrimaryStream --> Playing: Playback Healthy
    Playing --> Playing: timeupdate (Update lastKnownPosition)

    PrimaryStream --> LoadTimeout: No start in 14s
    Playing --> BufferStalled: 'buffering' / 'stalled' for > 7s
    Playing --> ErrorDetected: Stream Error Event

    LoadTimeout --> Failover: Switch to Next Candidate Server
    BufferStalled --> Failover: Switch to Next Candidate Server
    ErrorDetected --> Failover: Switch to Next Candidate Server

    Failover --> PrimaryStream: Mount Server (with ?t=lastKnownPosition)
```

---

## 6. Running the Project

### Prerequisites
- Node.js v18+
- Optional Python 3.10+ for [server/yt_resolver.py](server/yt_resolver.py):
  ```bash
  pip install -r server/requirements.txt
  ```
  If Python or any optional package (`yt-dlp`, `ytmusicapi`, `pytubefix`) is missing, [server/ytmusic.ts](server/ytmusic.ts) automatically falls back to Node InnerTube search and Piped/Invidious stream resolution.

### Environment Variables
See [.env.example](.env.example) for optional configuration (`PORT`, `TMDB_BEARER_TOKEN`, `TORRENTCLAW_API_KEY`, `PYTHON_BIN`, `ALLOWED_CLEAN_PLAYER_HOSTS`, `ALLOW_DOWNLOADS_SCAN`).

### Quick Start
```bash
# Install Node dependencies
npm install

# Start both Vite Client (:5173) and Express Server (:3001)
npm run dev

# Or build frontend and serve production dist/ via Express
npm run build
npm start
```
Access the dev client at `http://localhost:5173/` or the production Express bundle at `http://localhost:3001/`.
