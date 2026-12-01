import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { gzipSync } from 'node:zlib';
import { attachWatchPartyServer } from './watchParty.js';
import {
  assertSafePublicUrl,
  fetchWithSafeRedirects,
  fetchWithSafeRedirectsDetailed,
  InvalidUrlError,
  SsrfBlockedError,
} from './netGuard.js';
import {
  getYTMusicTrending,
  isYtStreamDegraded,
  prefetchYTMusicStream,
  proxyYTAudioStream,
  proxyYTVideoStream,
  resolveYtAudioTarget,
  searchOfficialMusicVideo,
  searchYTMusic,
} from './ytmusic.js';
import {
  doesSaavnTrackMatch,
  isSuspiciousCoverOrKaraoke,
  proxySaavnStream,
  sanitizeAudioDownloadFilename,
  searchJioSaavn,
} from './jiosaavn.js';
import { getHiAnimeEpisodes, getHiAnimeServers, getPlayerHosts, searchHiAnime } from './hianime.js';
import { fetchAllAnimeCatalog } from './allanime.js';
import { getToonPlayEpisodes, getToonPlayServers, searchToonPlay } from './toonplay.js';
import {
  enrichDiscoverTracks,
  fetchSpotifyEmbed,
  parseSpotifyUrl,
  resolveOfficialArtwork,
  type SpotifyEmbedEntity,
  type SpotifyEmbedTrack,
} from './artwork.js';
import { resolveQuenqEmbed } from './quenq.js';
import { getCombinedGamesCatalog, resolveFoundPlayEmbed } from './gamesProviders.js';
import { getCoolGamesFreeCatalog, getEasyGamesCatalog, getPlayhopCatalog, getViverseCatalog, resolveItchEmbed, resolvePlayhopEmbed } from './webGamePorts.js';
import { getDownloadableGameDetail, getDownloadableGamesCatalog } from './gameDownloads.js';
import {
  downloadTorrentFile,
  getCinemaSeasons,
  getCinemaTorrents,
  getMovieCatalogFallback,
  getTvSeriesCatalog,
  resolveTitleViaTorrentClaw,
} from './torrentclaw.js';
import {
  fetchCinemetaCatalogJson,
  fetchITunesTopMovies,
  fetchTvMazeShowsFallback,
  getWatchHubFeed,
} from './watchHub.js';
import {
  fetchMangaPageBuffer,
  getMangaCatalog,
  getMangaDetail,
  getMangaPages,
  handleMangaImageProxy,
} from './manga.js';
import { buildStoreZip, sanitizeDownloadFilename } from './cbz.js';
import { registerAnonDropKey, resolveAnonDropDirectUrl, uploadBufferToAnonDrop } from './anondrop.js';

const app = express();
app.disable('x-powered-by');
process.on('unhandledRejection', (err) => { console.error('[UnhandledRejection]', err); });
process.on('uncaughtException', (err) => { console.error('[UncaughtException]', err); process.exit(1); });
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT || 3001);

// Global security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Block common scanner / secret-file probes before static or SPA fallback
const BLOCKED_PROBE_RE = /^\/(?:\.env|\.git|\.DS_Store|wp-admin|wp-login\.php|phpinfo|xmlrpc\.php|server-status)/i;
app.use((req, res, next) => {
  if (BLOCKED_PROBE_RE.test(req.path)) {
    res.status(404).end();
    return;
  }
  next();
});

// Tiered in-memory rate limiter for /api/ routes
const apiRateBuckets = new Map<string, { count: number; resetAt: number }>();
app.use('/api', (req, res, next) => {
  const now = Date.now();
  if (apiRateBuckets.size > 5000) {
    for (const [k, v] of apiRateBuckets) {
      if (v.resetAt <= now) apiRateBuckets.delete(k);
    }
  }
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const p = req.path;
  const isMediaProxy =
    p.startsWith('/manga/image') ||
    p.startsWith('/proxy-image') ||
    p.startsWith('/anime/hls-proxy') ||
    p.startsWith('/music/stream') ||
    p.startsWith('/local/file');
  const isHeavyOp =
    p.startsWith('/manga/download') ||
    p.startsWith('/cinema/torrent-file') ||
    p.startsWith('/games/download-detail');

  const tier = isHeavyOp ? 'heavy' : isMediaProxy ? 'proxy' : 'std';
  const limit = tier === 'heavy' ? 45 : tier === 'proxy' ? 600 : 180;
  const key = `${ip}:${tier}`;
  const bucket = apiRateBuckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    apiRateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({ error: 'Too many requests, please slow down.' });
    return;
  }
  next();
});

const LOCAL_ORIGIN_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;
const RENDER_EXTERNAL_ORIGIN = (() => {
  try {
    return process.env.RENDER_EXTERNAL_URL ? new URL(process.env.RENDER_EXTERNAL_URL).origin : null;
  } catch {
    return null;
  }
})();
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || LOCAL_ORIGIN_RE.test(origin) || (RENDER_EXTERNAL_ORIGIN && origin === RENDER_EXTERNAL_ORIGIN)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
  })
);
app.use(express.json({ limit: '256kb' }));

// Gzip large JSON API responses
app.use((req, res, next) => {
  const origJson = res.json.bind(res);
  (res as any).json = (body: unknown) => {
    const str = JSON.stringify(body);
    if (
      typeof str === 'string' &&
      str.length > 2048 &&
      (req.headers['accept-encoding'] ?? '').includes('gzip') &&
      !res.headersSent
    ) {
      const compressed = gzipSync(Buffer.from(str, 'utf8'));
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Length', compressed.length);
      return res.end(compressed) as any;
    }
    return origJson(body);
  };
  next();
});

const MEDIA_DIR = path.resolve(process.cwd(), 'media');
if (!fs.existsSync(MEDIA_DIR)) {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

let cachedAudiusHost: string | null = null;
async function getAudiusHost(): Promise<string> {
  if (cachedAudiusHost) return cachedAudiusHost;
  try {
    const res = await fetch('https://api.audius.co', { signal: AbortSignal.timeout(3500) });
    const json = (await res.json()) as { data?: string[] };
    if (json.data && json.data.length > 0) {
      cachedAudiusHost = json.data[0];
      return cachedAudiusHost;
    }
  } catch {
    // fallback host
  }
  return 'https://discoveryprovider.audius.co';
}

// ---- Discover cache: stale-while-revalidate, 10 min TTL ----
interface DiscoverCache { tracks: unknown[]; builtAt: number; }
let discoverCache: DiscoverCache | null = null;
const DISCOVER_TTL_MS = 10 * 60 * 1000; // 10 min
let discoverRefreshing = false;

const SPOTIFY_TODAYS_TOP_HITS_ID = '37i9dQZF1DXcBWIGoYBM5M';

function isSingleSongTrack(track: any): boolean {
  const duration = Number(track?.duration ?? 0);
  return Number.isFinite(duration) && duration > 0 && duration <= 600;
}

interface ResolveSpotifyTracksOptions {
  limit?: number;
  concurrency?: number;
  fallbackCover?: string;
  signal?: AbortSignal;
}

async function resolveSpotifyTracks(
  seedTracks: SpotifyEmbedTrack[],
  options: ResolveSpotifyTracksOptions = {}
): Promise<any[]> {
  const limit = Math.max(0, options.limit ?? seedTracks.length);
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const fallbackCover = options.fallbackCover || '';
  const signal = options.signal;

  const targetTracks = seedTracks.slice(0, limit);
  if (targetTracks.length === 0) return [];

  const resolved: any[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < targetTracks.length; i += concurrency) {
    if (signal?.aborted) break;
    const batch = targetTracks.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map(async (spTrack) => {
        if (signal?.aborted) return null;
        const primaryArtist =
          spTrack.artists?.[0] || spTrack.subtitle?.split(',')[0]?.trim() || '';
        const query = [spTrack.title, primaryArtist].filter(Boolean).join(' ').trim();
        if (!query) return null;

        if (signal?.aborted) return null;
        const ytHits = await searchYTMusic(query).catch(() => [] as any[]);
        const ytMatch = ytHits.find((t) => isSingleSongTrack(t));
        if (ytMatch) return ytMatch;

        if (signal?.aborted) return null;
        const saavnHits = await searchJioSaavn(query, false).catch(() => [] as any[]);
        const saavnMatch = saavnHits.find(
          (t) =>
            isSingleSongTrack(t) &&
            doesSaavnTrackMatch(t, spTrack.title || '', primaryArtist)
        );
        return saavnMatch || null;
      })
    );

    if (signal?.aborted) break;
    for (const item of batchResults) {
      if (!item) continue;
      const trackId = typeof item.id === 'string' ? item.id : '';
      if (trackId) {
        if (seenIds.has(trackId)) continue;
        seenIds.add(trackId);
      }
      resolved.push({
        ...item,
        cover: item.cover || fallbackCover,
      });
    }
  }

  return resolved;
}

async function resolveSpotifyTopHitsBackfill(limit = 8): Promise<any[]> {
  try {
    const embed = await fetchSpotifyEmbed('playlist', SPOTIFY_TODAYS_TOP_HITS_ID);
    const seedTracks = embed?.trackList || [];
    return await resolveSpotifyTracks(seedTracks, {
      limit,
      concurrency: 4,
      fallbackCover: embed?.cover || '',
    });
  } catch {
    return [];
  }
}

const COMPILATION_TITLE_RE =
  /\b(?:best\s+(?:\d+|of\s+\d+)|top\s+\d+(?:\s+\w+)?\s+(?:songs|hits|global|tracks)|playlist|nonstop|jukebox|megamix|full\s+album|1\s+hour|viral\s+music)\b/i;

function isTrendingTrackAllowed(track: any): boolean {
  const title = String(track?.title || '');
  const dur = Number(track?.duration || 0);
  if (dur > 600) return false;
  return !COMPILATION_TITLE_RE.test(title);
}

function normalizeDiscoverTrackKey(rawTitle: unknown, rawArtist: unknown): string {
  let working = String(rawTitle || '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(
      /\s+[-–—]\s*(?:official(?:\s+(?:music|lyric|audio|video))?.*|hq\s*audio.*|hd|4k|full\s*song.*|lyrical.*|audio.*|video.*)$/i,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();

  const dashParts = working.split(/\s+[-–—]\s+/);
  if (dashParts.length >= 2) {
    const left = dashParts[0].trim();
    const right = dashParts.slice(1).join(' ').trim();
    const normArtist = String(rawArtist || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').trim();
    const normLeft = left.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').trim();
    const normRight = right.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').trim();
    if (normArtist && normRight && (normRight === normArtist || normArtist.includes(normRight))) {
      working = left;
    } else if (normArtist && normLeft && (normLeft === normArtist || normArtist.includes(normLeft))) {
      working = right;
    } else if (
      right &&
      !/^(?:part\s+\d+|pt\.?\s*\d+|remix|acoustic|live|slowed|reverb|sped\s+up|instrumental|karaoke)/i.test(
        right
      )
    ) {
      working = right;
    }
  }

  return working
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function buildDiscoverTracks(q: string): Promise<unknown[]> {
  const host = await getAudiusHost();

  const saavnPromise = q
    ? searchJioSaavn(q, false).catch(() => [] as unknown[])
    : Promise.resolve([] as unknown[]);
  const ytPromise = (q ? searchYTMusic(q) : getYTMusicTrending()).catch(() => [] as unknown[]);
  const spotifyPromise = !q
    ? resolveSpotifyTopHitsBackfill(12).catch(() => [] as any[])
    : Promise.resolve([] as any[]);
  const audiusPromise = (async () => {
    try {
      const endpoint = q
        ? `${host}/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=SQUARE_GLASS`
        : `${host}/v1/tracks/trending?app_name=SQUARE_GLASS&limit=10`;
      const r = await fetch(endpoint, { signal: AbortSignal.timeout(5500) });
      const json = (await r.json()) as { data?: any[] };
      return (json.data || []).slice(0, 10).map((t) => ({
        id: `audius-${t.id}`,
        title: t.title || 'Untitled',
        artist: t.user?.name || 'Unknown Artist',
        artistId: t.user?.id ? `audius-artist-${t.user.id}` : undefined,
        album: t.mood || 'Audius Stream',
        cover: t.artwork?.['1000x1000'] || t.artwork?.['480x480'] || t.artwork?.['150x150'] || '',
        audioUrl: `${host}/v1/tracks/${t.id}/stream?app_name=SQUARE_GLASS`,
        duration: Number(t.duration || 180),
        source: 'audius',
        genre: t.genre || 'Electronic',
      }));
    } catch { return []; }
  })();

  const [rawSaavnTracks, rawAudiusTracks, rawYtTracks, rawSpotifyBackfill] = await Promise.all([
    saavnPromise,
    audiusPromise,
    ytPromise,
    spotifyPromise,
  ]);
  const ytTracks = (rawYtTracks as any[]).filter(
    (t) => Number(t?.duration || 0) <= 600 && (Boolean(q) || isTrendingTrackAllowed(t)),
  );
  const rawSaavnFiltered = (rawSaavnTracks as any[]).filter((t) =>
    Boolean(q) || isTrendingTrackAllowed(t)
  );
  const cleanSaavnTracks = rawSaavnFiltered.filter(
    (t) => !isSuspiciousCoverOrKaraoke(String(t?.title || ''), String(t?.artist || ''), String(t?.album || ''), q)
  );
  // Keep YouTube Music strictly primary; only append verified non-spam JioSaavn tracks when YT needs backfill
  const saavnTracks = ytTracks.length > 0 ? cleanSaavnTracks.slice(0, 6) : cleanSaavnTracks;
  const spotifyBackfill = !q ? (rawSpotifyBackfill as any[]).filter(isTrendingTrackAllowed) : [];
  const audius = !q
    ? (rawAudiusTracks as any[]).filter(isTrendingTrackAllowed)
    : (rawAudiusTracks as unknown[]);

  const combined = q
    ? [...ytTracks, ...saavnTracks, ...audius]
    : [
        ...spotifyBackfill.slice(0, 8),
        ...ytTracks,
        ...spotifyBackfill.slice(8),
        ...audius,
      ];

  const seen = new Set<string>();
  const deduped = combined.filter((t: any) => {
    const key = normalizeDiscoverTrackKey(t?.title, t?.artist);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return await enrichDiscoverTracks(deduped);
}

function refreshDiscoverCache(q = '') {
  if (discoverRefreshing) return;
  discoverRefreshing = true;
  buildDiscoverTracks(q)
    .then((tracks) => { discoverCache = { tracks, builtAt: Date.now() }; })
    .catch(() => {})
    .finally(() => { discoverRefreshing = false; });
}

// Sequential warmup: build live music Discover immediately on boot so first visitors get YT Music hits fast
async function warmCatalogsSequentially() {
  await new Promise(r => setTimeout(r, 250));
  refreshDiscoverCache();
  await new Promise(r => setTimeout(r, 1500));
  await prefetchYTMusicStream('OsfAnsMY21M').catch(() => false);
  await new Promise(r => setTimeout(r, 1500));
  void getWatchHubFeed().catch(() => {});
  await new Promise(r => setTimeout(r, 1500));
  void getCombinedGamesCatalog().catch(() => {});
  await new Promise(r => setTimeout(r, 1500));
  void getMangaCatalog('', '', '', '').catch(() => {});
  await new Promise(r => setTimeout(r, 1500));
  void getDownloadableGamesCatalog().catch(() => {});
}
void warmCatalogsSequentially();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

app.get('/api/proxy-image', async (req, res) => {
  const target = String(req.query.url || '').trim();
  if (!target.startsWith('http://') && !target.startsWith('https://')) {
    res.status(400).json({ error: 'Invalid URL' });
    return;
  }
  try {
    const parsedTarget = new URL(target);
    const host = parsedTarget.hostname.toLowerCase();
    const isFlakyAudiusNode = host === 'audius-nodes.com' || host.endsWith('.audius-nodes.com');
    const upstream = await fetchWithSafeRedirects(target, {
      signal: AbortSignal.timeout(isFlakyAudiusNode ? 2500 : 6000),
    });

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      const status = upstream.status >= 500 ? 502 : upstream.status;
      res.status(status).json({ error: `Upstream image error (${upstream.status})` });
      return;
    }

    const rawContentType = (upstream.headers.get('content-type') || '').trim();
    const mimeType = rawContentType.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
      await upstream.body?.cancel().catch(() => {});
      res.status(415).json({ error: 'Unsupported or disallowed image media type' });
      return;
    }

    const declaredLength = Number(upstream.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
      await upstream.body?.cancel().catch(() => {});
      res.status(413).json({ error: 'Image exceeds 10 MB limit' });
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    if (upstream.body) {
      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_IMAGE_BYTES) {
          await reader.cancel().catch(() => {});
          res.status(413).json({ error: 'Image exceeds 10 MB limit' });
          return;
        }
        chunks.push(Buffer.from(value));
      }
    }

    const buf = Buffer.concat(chunks, totalBytes);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof InvalidUrlError || err instanceof TypeError) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid URL' });
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(403).json({ error: 'Blocked host' });
      return;
    }
    res.status(502).json({ error: 'Failed to fetch upstream image' });
  }
});

// ---------------- MUSIC: JioSaavn 320kbps + Audius + YT Music + Artwork / Spotify Embed ----------------
app.get('/api/music/artwork', async (req, res) => {
  const title = String(req.query.title || '').trim();
  const artist = String(req.query.artist || '').trim();
  const rawKind = String(req.query.kind || 'track').trim().toLowerCase();
  const kind = rawKind === 'artist' || rawKind === 'album' ? rawKind : 'track';

  if (!title && !artist) {
    res.json({ url: null });
    return;
  }

  try {
    const url = await resolveOfficialArtwork({ title, artist, kind });
    res.json({ url });
  } catch {
    res.json({ url: null });
  }
});

app.get('/api/music/spotify-embed', async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  const parsed = parseSpotifyUrl(rawUrl);
  if (!parsed) {
    res.status(400).json({ error: 'Invalid Spotify URL' });
    return;
  }

  try {
    const entity = await fetchSpotifyEmbed(parsed.kind, parsed.id);
    if (!entity) {
      res.status(404).json({ error: 'Spotify embed not found' });
      return;
    }
    res.json({ entity });
  } catch (err) {
    if (err instanceof InvalidUrlError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(403).json({ error: 'Blocked host' });
      return;
    }
    res.status(502).json({ error: 'Failed to fetch Spotify embed' });
  }
});

app.post('/api/music/spotify-import', async (req, res) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const parsed = parseSpotifyUrl(rawUrl);
  if (!parsed) {
    res.status(400).json({
      error: 'Please paste a valid open.spotify.com playlist, album, or track link.',
    });
    return;
  }

  const abortController = new AbortController();
  const handleClientClose = () => {
    if (!res.writableFinished && !res.writableEnded) {
      abortController.abort();
    }
  };
  res.on('close', handleClientClose);

  try {
    let entity: SpotifyEmbedEntity | null = null;
    try {
      entity = await fetchSpotifyEmbed(parsed.kind, parsed.id);
    } catch (err) {
      if (abortController.signal.aborted || res.writableEnded || res.destroyed) return;
      if (err instanceof InvalidUrlError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof SsrfBlockedError) {
        res.status(403).json({ error: 'Blocked host' });
        return;
      }
      res.status(502).json({ error: 'Failed to fetch Spotify playlist' });
      return;
    }

    if (abortController.signal.aborted || res.writableEnded || res.destroyed) return;

    if (!entity || entity.trackList.length === 0) {
      res.status(404).json({
        error: 'Playlist not found or private. Make sure the Spotify playlist is set to Public.',
      });
      return;
    }

    const resolved = await resolveSpotifyTracks(entity.trackList, {
      limit: 40,
      concurrency: 5,
      fallbackCover: entity.cover || '',
      signal: abortController.signal,
    });

    if (abortController.signal.aborted || res.writableEnded || res.destroyed) return;

    if (resolved.length === 0) {
      res.status(404).json({
        error: 'Could not find playable stream matches for this playlist.',
      });
      return;
    }

    res.json({
      name: entity.name || 'Imported Spotify Playlist',
      kind: entity.kind,
      cover: entity.cover || resolved[0]?.cover || '',
      totalFound: entity.trackList.length,
      importedCount: resolved.length,
      tracks: resolved,
    });
  } catch {
    if (!abortController.signal.aborted && !res.headersSent && !res.writableEnded) {
      res.status(502).json({ error: 'Failed to import Spotify playlist' });
    }
  } finally {
    res.off('close', handleClientClose);
  }
});
app.get('/api/music/saavn-stream', async (req, res) => {
  const enc = String(req.query.enc || '').trim();
  await proxySaavnStream(req, res, enc);
});

app.get('/api/music/yt-stream', async (req, res) => {
  const videoId = String(req.query.id || '').replace(/^yt-/, '').trim();
  await proxyYTAudioStream(req, res, videoId);
});

app.get('/api/music/yt-resolve', async (req, res) => {
  const videoId = String(req.query.id || '').replace(/^yt-/, '').trim();
  const result = await resolveYtAudioTarget(videoId);
  if (!result) {
    res.status(400).json({ error: 'Invalid YouTube video ID' });
    return;
  }
  res.json(result);
});

app.get('/api/music/yt-video-stream', async (req, res) => {
  const videoId = String(req.query.id || '').replace(/^yt-/, '').trim();
  await proxyYTVideoStream(req, res, videoId);
});

const MAX_AUDIO_DOWNLOAD_BYTES = 80 * 1024 * 1024;
const AUDIO_EXT_RE = /\.(mp3|m4a|aac|flac|wav|ogg)$/i;

app.get('/api/music/download', async (req, res) => {
  const url = String(req.query.url || '').trim();
  const filename = String(req.query.filename || '').trim();
  if (!url) {
    res.status(400).json({ error: 'Missing audio URL' });
    return;
  }

  try {
    const safeUrl = await assertSafePublicUrl(url);
    const ac = new AbortController();
    const connectTimer = setTimeout(() => ac.abort(), 15000);
    let upstream: globalThis.Response;
    try {
      upstream = await fetchWithSafeRedirects(safeUrl.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        signal: ac.signal,
      });
      clearTimeout(connectTimer);
    } catch (err) {
      clearTimeout(connectTimer);
      throw err;
    }

    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => {});
      res.status(upstream.status >= 500 ? 502 : upstream.status).json({
        error: `Upstream audio error (${upstream.status})`,
      });
      return;
    }

    const rawContentType = (upstream.headers.get('content-type') || '').trim();
    const mimeType = rawContentType.split(';')[0].trim().toLowerCase();
    const isHtml = mimeType === 'text/html' || mimeType === 'application/xhtml+xml';
    const isAudioMime =
      mimeType.startsWith('audio/') || mimeType === 'application/octet-stream';
    let finalPathname = safeUrl.pathname;
    try {
      if (upstream.url) finalPathname = new URL(upstream.url).pathname;
    } catch {
      // keep safeUrl.pathname
    }
    const hasAudioExt =
      AUDIO_EXT_RE.test(safeUrl.pathname) || AUDIO_EXT_RE.test(finalPathname);

    if (isHtml || (!isAudioMime && !hasAudioExt)) {
      await upstream.body?.cancel().catch(() => {});
      res.status(415).json({ error: 'Unsupported or disallowed audio media type' });
      return;
    }

    const declaredLength = Number(upstream.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_DOWNLOAD_BYTES) {
      await upstream.body?.cancel().catch(() => {});
      res.status(413).json({ error: 'Audio file exceeds 80 MB limit' });
      return;
    }

    const fallbackNameFromUrl = finalPathname.split('/').pop() || 'track';
    const safeFilename = sanitizeAudioDownloadFilename(
      filename || fallbackNameFromUrl,
      mimeType
    );

    res.status(upstream.status);
    res.setHeader(
      'Content-Type',
      isAudioMime && rawContentType ? rawContentType : 'application/octet-stream'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (!upstream.body) {
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    let clientClosed = false;
    let totalBytes = 0;
    req.on('close', () => {
      clientClosed = true;
      void reader.cancel().catch(() => {});
    });

    try {
      while (!clientClosed && !res.destroyed) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_AUDIO_DOWNLOAD_BYTES) {
          void reader.cancel().catch(() => {});
          if (!res.headersSent) {
            res.status(413).json({ error: 'Audio file exceeds 80 MB limit' });
          } else if (!res.destroyed) {
            res.destroy();
          }
          return;
        }
        if (!res.write(Buffer.from(value))) {
          await new Promise<void>((resolve) => {
            const onDone = () => {
              res.off('drain', onDone);
              res.off('close', onDone);
              resolve();
            };
            res.once('drain', onDone);
            res.once('close', onDone);
          });
        }
      }
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    } catch {
      void reader.cancel().catch(() => {});
      if (!res.destroyed) {
        res.destroy();
      }
    }
  } catch (err) {
    if (!res.headersSent) {
      if (err instanceof InvalidUrlError) {
        res.status(400).json({ error: err.message });
      } else if (err instanceof SsrfBlockedError) {
        res.status(403).json({ error: 'Blocked upstream host' });
      } else {
        res.status(502).json({ error: 'Failed to download audio track' });
      }
    } else if (!res.destroyed) {
      res.destroy();
    }
  }
});

app.get('/api/music/video', async (req, res) => {
  const title = String(req.query.title || '').trim();
  const artist = String(req.query.artist || '').trim();
  const id = String(req.query.id || '').trim();
  const variant = String(req.query.variant || '').toLowerCase() === 'lyric' ? 'lyric' : 'official';
  if (!title && !artist && !id) {
    res.status(400).json({ error: 'Missing track title' });
    return;
  }
  try {
    const video = await searchOfficialMusicVideo({
      title,
      artist,
      trackId: id || undefined,
      variant,
    });
    res.json({ video });
  } catch {
    res.json({ video: null });
  }
});

app.get('/api/music/prefetch', async (req, res) => {
  const videoId = String(req.query.id || '').replace(/^yt-/, '').trim();
  const ok = await prefetchYTMusicStream(videoId);
  res.json({ ok });
});

app.get('/api/music/yt-search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const tracks = await searchYTMusic(q);
  res.json({ tracks });
});

app.get('/api/music/discover', async (req, res) => {
  const q = String(req.query.q || '').trim();

  // For home discover (no query): serve from cache instantly, refresh in background
  if (!q) {
    const now = Date.now();
    if (discoverCache && now - discoverCache.builtAt < DISCOVER_TTL_MS) {
      // Cache is fresh — return instantly (<1ms)
      res.setHeader('X-Cache', 'HIT');
      res.json({ tracks: discoverCache.tracks });
      return;
    }
    if (discoverCache) {
      // Cache exists but stale — serve stale immediately, refresh in background
      res.setHeader('X-Cache', 'STALE');
      res.json({ tracks: discoverCache.tracks });
      refreshDiscoverCache(); // fire-and-forget
      return;
    }
    // No cache yet (first cold start) — build now and stream result
    res.setHeader('X-Cache', 'MISS');
    const tracks = await buildDiscoverTracks('');
    discoverCache = { tracks, builtAt: Date.now() };
    res.json({ tracks });
    return;
  }

  // Searched query — always live (but fast since sources run in parallel)
  res.setHeader('X-Cache', 'BYPASS');
  const tracks = await buildDiscoverTracks(q);
  res.json({ tracks });
});

const LRCLIB_HEADERS = { 'User-Agent': 'SQUARE-Glass-Player/1.0' };
const LYRICS_VARIANT_RE = /\b(?:live|acoustic|remix|slowed|reverb|karaoke|instrumental|sped up)\b/i;

function normalizeLyricsText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripMusicNoise(value: string): string {
  return value
    .replace(/\[[^\]]*?\]/g, ' ')
    .replace(
      /\((?:feat\.?|ft\.?|featuring|with|prod\.?|official|lyric(?:s)?|audio|music\s+video|video|visualizer|live|remaster(?:ed)?|explicit|clean|radio\s+edit|hd|4k)[^)]*\)/gi,
      ' '
    )
    .replace(
      /\s+[-–—]\s*(?:official\s+(?:audio|music\s+video|video)|lyric(?:s)?(?:\s+video)?|audio|visualizer|hd|4k)$/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanLyricsQuery(rawTitle: string, rawArtist: string): { cleanTitle: string; cleanArtist: string } {
  let cleanArtist = rawArtist
    .replace(/\s*-\s*topic$/i, '')
    .replace(/\[[^\]]*?\]/g, ' ')
    .replace(/\((?:official|topic|vevo)[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/^(unknown artist|youtube music|youtube|various artists)$/i.test(cleanArtist)) {
    cleanArtist = '';
  }

  let workingTitle = rawTitle.trim();
  const dashMatch = workingTitle.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    const prefix = dashMatch[1].trim();
    const rest = dashMatch[2].trim();
    const strippedRest = stripMusicNoise(rest);
    const isVersionSuffix =
      /^(?:official\b|lyric(?:s)?\b|audio\b|video\b|live\b|remix\b|acoustic\b|remaster(?:ed)?\b|explicit\b|clean\b|instrumental\b|karaoke\b|sped\s+up\b|slowed\b|reverb\b|part\s+\d+|pt\.?\s*\d+)/i.test(
        rest
      ) || /\b(?:version|edit|mix|dub|session|demo|unplugged|deluxe|bonus|intro|outro)\b/i.test(rest);

    const normPrefix = normalizeLyricsText(prefix);
    const normArtist = normalizeLyricsText(cleanArtist);
    const compactPrefix = normPrefix.replace(/\s+/g, '');
    const compactArtist = normArtist.replace(/\s+/g, '');
    const artistMatchesPrefix = Boolean(
      normPrefix &&
        normArtist &&
        (normArtist === normPrefix ||
          normArtist.includes(normPrefix) ||
          normPrefix.includes(normArtist) ||
          (compactPrefix.length >= 3 &&
            (compactArtist.includes(compactPrefix) || compactPrefix.includes(compactArtist))))
    );

    if (strippedRest && !isVersionSuffix && (artistMatchesPrefix || !cleanArtist)) {
      workingTitle = rest;
      if (!cleanArtist) {
        cleanArtist = stripMusicNoise(prefix);
      }
    }
  }

  const cleanTitle = stripMusicNoise(workingTitle) || rawTitle.trim();
  return { cleanTitle, cleanArtist };
}

function scoreNameSimilarity(target: string, candidate: string, exactPts: number, subPts: number, tokenPts: number): number {
  const normTarget = normalizeLyricsText(target);
  const normCand = normalizeLyricsText(candidate);
  if (!normTarget || !normCand) return 0;
  if (normTarget === normCand) return exactPts;
  if (normCand.includes(normTarget) || normTarget.includes(normCand)) return subPts;
  const targetTokens = new Set(normTarget.split(' ').filter(Boolean));
  const candTokens = new Set(normCand.split(' ').filter(Boolean));
  let shared = 0;
  for (const t of targetTokens) {
    if (candTokens.has(t)) shared++;
  }
  if (shared === 0) return -1;
  return Math.round((shared / Math.max(targetTokens.size, candTokens.size)) * tokenPts);
}

function scoreLrclibCandidate(
  hit: any,
  cleanTitle: string,
  cleanArtist: string,
  targetDuration: number
): number {
  let score = 0;
  const hasSynced = typeof hit?.syncedLyrics === 'string' && hit.syncedLyrics.trim().length > 0;
  const hasPlain = typeof hit?.plainLyrics === 'string' && hit.plainLyrics.trim().length > 0;
  if (hasSynced) {
    score += 1000;
  } else if (hasPlain) {
    score += 50;
  }

  const hitTitle = String(hit?.trackName || hit?.name || '');
  const titleSim = scoreNameSimilarity(cleanTitle, hitTitle, 120, 65, 50);
  score += titleSim >= 0 ? titleSim : -40;

  if (LYRICS_VARIANT_RE.test(hitTitle) && !LYRICS_VARIANT_RE.test(cleanTitle)) {
    score -= 80;
  }

  if (cleanArtist) {
    const hitArtist = String(hit?.artistName || '');
    const artistSim = scoreNameSimilarity(cleanArtist, hitArtist, 100, 65, 40);
    score += artistSim >= 0 ? artistSim : -80;
  }

  const hitDuration = Number(hit?.duration || 0);
  if (targetDuration > 0 && Number.isFinite(hitDuration) && hitDuration > 0) {
    const diff = Math.abs(hitDuration - targetDuration);
    score -= diff * 10;
    if (diff > 12) {
      score -= 300;
    }
  }

  return score;
}

async function fetchLrclibSearch(trackName: string, artistName: string): Promise<any[]> {
  const url = `https://lrclib.net/api/search?track_name=${encodeURIComponent(trackName)}${
    artistName ? `&artist_name=${encodeURIComponent(artistName)}` : ''
  }`;
  const r = await fetch(url, {
    headers: LRCLIB_HEADERS,
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) return [];
  const data = await r.json();
  return Array.isArray(data) ? data : [];
}

app.get('/api/music/lyrics', async (req, res) => {
  const artist = String(req.query.artist || '').trim();
  const title = String(req.query.title || '').trim();
  const rawDuration = Number(req.query.duration || 0);
  const targetDuration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;

  if (!title) {
    res.json({ syncedLyrics: '', plainLyrics: '' });
    return;
  }

  const { cleanTitle, cleanArtist } = cleanLyricsQuery(title, artist);

  try {
    if (cleanTitle && cleanArtist && targetDuration > 0) {
      try {
        const exactUrl = `https://lrclib.net/api/get?artist_name=${encodeURIComponent(
          cleanArtist
        )}&track_name=${encodeURIComponent(cleanTitle)}&duration=${Math.round(targetDuration)}`;
        const exactRes = await fetch(exactUrl, {
          headers: LRCLIB_HEADERS,
          signal: AbortSignal.timeout(5000),
        });
        if (exactRes.ok) {
          const exactData = (await exactRes.json()) as any;
          if (typeof exactData?.syncedLyrics === 'string' && exactData.syncedLyrics.trim()) {
            res.json({
              syncedLyrics: exactData.syncedLyrics,
              plainLyrics: exactData.plainLyrics || '',
            });
            return;
          }
        }
      } catch {
        // Fall through to scored search on timeout or network error
      }
    }

    let list = await fetchLrclibSearch(cleanTitle, cleanArtist);
    if (list.length === 0 && cleanArtist) {
      list = await fetchLrclibSearch(cleanTitle, '');
    }

    if (list.length === 0) {
      res.json({ syncedLyrics: '', plainLyrics: '' });
      return;
    }

    let best = list[0];
    let bestScore = -Infinity;
    for (const candidate of list) {
      const score = scoreLrclibCandidate(candidate, cleanTitle, cleanArtist, targetDuration);
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    res.json({
      syncedLyrics: best?.syncedLyrics || '',
      plainLyrics: best?.plainLyrics || '',
    });
  } catch {
    res.json({ syncedLyrics: '', plainLyrics: '' });
  }
});

// ---------------- MOVIES: TMDB HD Cinema + Internet Archive Fallback ----------------
const TMDB_BEARER_TOKEN = (process.env.TMDB_BEARER_TOKEN || '').trim();

const TMDB_GENRES: Record<number, string> = {
  28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime',
  99: 'Documentary', 18: 'Drama', 10751: 'Family', 14: 'Fantasy', 36: 'History',
  27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Sci-Fi',
  10770: 'TV Movie', 53: 'Thriller', 10752: 'War', 37: 'Western',
  10759: 'Action & Adventure', 10762: 'Kids', 10763: 'News', 10764: 'Reality',
  10765: 'Sci-Fi & Fantasy', 10766: 'Soap', 10767: 'Talk', 10768: 'War & Politics',
};

function upgradeMetahubPosterUrl(rawUrl?: string): string {
  return String(rawUrl || '')
    .replace('/poster/small/', '/poster/large/')
    .replace('/poster/medium/', '/poster/large/');
}

function upgradeMetahubBannerUrl(rawUrl?: string): string {
  return String(rawUrl || '')
    .replace('/background/small/', '/background/large/')
    .replace('/background/medium/', '/background/large/');
}

async function fetchTMDB(url: string): Promise<any> {
  if (!TMDB_BEARER_TOKEN) {
    throw new Error('TMDB not configured');
  }
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${TMDB_BEARER_TOKEN}`,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(6500),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }
  throw lastErr || new Error('TMDB request failed');
}

let cachedMovieCatalog: { items: any[]; builtAt: number; degraded?: boolean } | null = null;
const MOVIE_CATALOG_TTL = 15 * 60 * 1000;
const DEGRADED_MOVIE_CATALOG_TTL = 30 * 1000;

app.get('/api/movies/catalog', async (req, res) => {
  const q = String(req.query.q || '').trim();

  if (
    !q &&
    cachedMovieCatalog &&
    Date.now() - cachedMovieCatalog.builtAt <
      (cachedMovieCatalog.degraded ? DEGRADED_MOVIE_CATALOG_TTL : MOVIE_CATALOG_TTL)
  ) {
    res.setHeader('X-Cache', 'HIT');
    res.json({ items: cachedMovieCatalog.items });
    return;
  }

  if (TMDB_BEARER_TOKEN) {
    try {
      let json: any = null;
      if (q) {
        json = await fetchTMDB(
          `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(q)}&include_adult=false&language=en-US&page=1`
        );
      } else {
        try {
          json = await fetchTMDB(`https://api.themoviedb.org/3/trending/movie/week?language=en-US&page=1`);
        } catch {
          json = await fetchTMDB(`https://api.themoviedb.org/3/movie/popular?language=en-US&page=1`);
        }
      }

      const results = json?.results || [];
      if (results.length > 0) {
        const items = results
          .filter((m: any) => Boolean(m.poster_path || m.backdrop_path))
          .map((m: any) => {
            const yearStr = (m.release_date || '').slice(0, 4);
            const ratingStr = m.vote_average ? `${m.vote_average.toFixed(1)} ★` : 'HD';
            const genreList = (m.genre_ids || [])
              .map((gid: number) => TMDB_GENRES[gid])
              .filter(Boolean)
              .slice(0, 3);
            return {
              id: `tmdb-${m.id}`,
              tmdbId: m.id,
              kind: 'movie',
              title: m.title || m.original_title || 'Movie',
              subtitle: `${yearStr ? `${yearStr} • ` : ''}${ratingStr} • HD Stream`,
              poster: m.poster_path
                ? `https://image.tmdb.org/t/p/w780${m.poster_path}`
                : '/covers/cover-fallback.svg',
              banner: m.backdrop_path
                ? `https://image.tmdb.org/t/p/original${m.backdrop_path}`
                : m.poster_path
                ? `https://image.tmdb.org/t/p/original${m.poster_path}`
                : '',
              year: yearStr ? Number(yearStr) : undefined,
              rating: ratingStr,
              genres: genreList.length > 0 ? genreList : ['Featured', 'Cinema'],
              description:
                typeof m.overview === 'string' && m.overview
                  ? m.overview
                  : 'Streamable directly in Liquid Glass Cinema in high definition.',
              source: 'tmdb',
            };
          });

        if (!q) {
          cachedMovieCatalog = { items, builtAt: Date.now() };
        }
        res.json({ items });
        return;
      }
    } catch {
      // fallback to archive.org below
    }
  }

  // Primary key-free modern catalog: Stremio Cinemeta (fast trending blockbusters + TMDB moviedb_id + Metahub HD posters)
  try {
    const GENRE_QUERIES = new Set(['action', 'adventure', 'animation', 'comedy', 'crime', 'drama', 'fantasy', 'horror', 'mystery', 'romance', 'sci-fi', 'thriller']);
    const lowerQ = q.toLowerCase();
    const isTextSearch = Boolean(q) && !GENRE_QUERIES.has(lowerQ);
    const cinemetaPath = !q
      ? '/catalog/movie/top.json'
      : GENRE_QUERIES.has(lowerQ)
      ? `/catalog/movie/top/genre=${encodeURIComponent(q)}.json`
      : `/catalog/movie/top/search=${encodeURIComponent(q)}.json`;

    const cjson = await fetchCinemetaCatalogJson(cinemetaPath);
    if (cjson) {
      const metas = (cjson.metas || []).filter((m) =>
        Boolean(m.poster && (isTextSearch ? m.id : m.moviedb_id))
      );
      // For trending home feed, prefer released titles with ratings and high popularity
      const sorted = !q
        ? [...metas].sort((a, b) => {
            const aHasRating = a.imdbRating ? 1 : 0;
            const bHasRating = b.imdbRating ? 1 : 0;
            if (aHasRating !== bHasRating) return bHasRating - aHasRating;
            return Number(b.popularities?.moviedb || 0) - Number(a.popularities?.moviedb || 0);
          })
        : metas;

      const items = sorted.slice(0, 24).map((m) => {
        const yearStr = String(m.year || m.releaseInfo || '').slice(0, 4);
        const yearNum = yearStr ? Number(yearStr) : undefined;
        const ratingStr = m.imdbRating ? `${m.imdbRating} ★` : 'HD';
        const posterUrl = upgradeMetahubPosterUrl(m.poster);
        const bannerUrl = upgradeMetahubBannerUrl(m.background || posterUrl);
        const trailerYt = Array.isArray(m.trailers) && m.trailers[0]?.source ? String(m.trailers[0].source) : undefined;
        const tmdbNumeric = m.moviedb_id ? Number(m.moviedb_id) : undefined;
        const imdbId = typeof m.id === 'string' && m.id.startsWith('tt') ? m.id : undefined;
        const logoUrl =
          typeof m.logo === 'string' && m.logo
            ? m.logo
            : imdbId
            ? `https://images.metahub.space/logo/medium/${imdbId}/img`
            : undefined;
        return {
          id: tmdbNumeric ? `tmdb-${tmdbNumeric}` : `imdb-${m.id}`,
          tmdbId: tmdbNumeric,
          imdbId,
          kind: 'movie',
          mediaType: 'movie',
          hasTorrents: true,
          title: m.name || 'Movie',
          subtitle: `${yearNum && Number.isFinite(yearNum) ? `${yearNum} • ` : ''}${ratingStr} • HD Stream`,
          poster: posterUrl,
          banner: bannerUrl,
          logo: logoUrl,
          year: yearNum && Number.isFinite(yearNum) ? yearNum : undefined,
          rating: ratingStr,
          genres: Array.isArray(m.genres) && m.genres.length > 0 ? m.genres.slice(0, 3) : ['Featured', 'Cinema'],
          description:
            typeof m.description === 'string' && m.description
              ? m.description
              : 'Streamable directly in Liquid Glass Cinema in high definition.',
          trailerYoutubeId: trailerYt,
          durationLabel: typeof m.runtime === 'string' ? m.runtime : undefined,
          source: 'tmdb',
        };
      });

      if (items.length > 0) {
        if (!q) {
          cachedMovieCatalog = { items, builtAt: Date.now() };
        }
        res.json({ items });
        return;
      }
    }
  } catch {
    // fallback to TorrentClaw / archive.org below
  }

  // Secondary fallback: TorrentClaw + iTunes movie catalog before Internet Archive
  try {
    const [tcRes, itunesRes] = await Promise.allSettled([
      getMovieCatalogFallback({
        q,
        apiKey: req.header('x-torrentclaw-key'),
      }),
      q ? Promise.resolve([]) : fetchITunesTopMovies(),
    ]);
    const combined: any[] = [];
    const seenIds = new Set<string>();
    const addUnique = (list: any[]) => {
      for (const m of list) {
        const key = String(m.title || '').toLowerCase().replace(/[^a-z0-9]/g, '') || m.id;
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        combined.push(m);
      }
    };
    if (tcRes.status === 'fulfilled') addUnique(tcRes.value);
    if (itunesRes.status === 'fulfilled') addUnique(itunesRes.value);

    if (combined.length > 0) {
      if (!q) {
        cachedMovieCatalog = { items: combined, builtAt: Date.now(), degraded: true };
      }
      res.json({ items: combined });
      return;
    }
  } catch {
    // fallback to archive.org below
  }

  // Fallback to Internet Archive Open Cinema
  try {
    const query = q
      ? `title:(${q}) AND mediatype:(movies) AND format:(MPEG4 OR h.264)`
      : `collection:(feature_films OR sci_fi_horror) AND mediatype:(movies) AND format:(MPEG4)`;
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
      query
    )}&fl[]=identifier,title,description,year,downloads,subject&sort[]=downloads+desc&rows=18&output=json`;
    const r = await fetch(url, { signal: AbortSignal.timeout(6500) });
    const json = (await r.json()) as { response?: { docs?: any[] } };
    const docs = json.response?.docs || [];
    const items = docs.map((d) => ({
      id: `ia-${d.identifier}`,
      kind: 'movie',
      title: d.title || d.identifier,
      subtitle: d.year ? `${d.year} • Internet Archive` : 'Internet Archive Cinema',
      poster: `https://archive.org/services/img/${d.identifier}`,
      banner: `https://archive.org/services/img/${d.identifier}`,
      year: d.year ? Number(String(d.year).slice(0, 4)) : undefined,
      rating: 'FREE',
      genres: Array.isArray(d.subject)
        ? d.subject.slice(0, 3)
        : typeof d.subject === 'string'
        ? d.subject.split(';').slice(0, 3).map((s: string) => s.trim())
        : ['Classic', 'Cinema'],
      description:
        typeof d.description === 'string'
          ? d.description.replace(/<[^>]+>/g, '').slice(0, 420)
          : 'Open-archive feature film streamable directly in Liquid Glass Cinema.',
      source: 'archive',
    }));
    res.json({ items });
  } catch {
    res.json({ items: [] });
  }
});

app.get('/api/cinema/resolve-tmdb', async (req, res) => {
  const title = String(req.query.title || '').trim();
  const type = String(req.query.type || 'movie').trim();
  if (!title) {
    res.status(400).json({ error: 'Missing title' });
    return;
  }
  if (TMDB_BEARER_TOKEN) {
    try {
      const endpoint =
        type === 'tv'
          ? `https://api.themoviedb.org/3/search/tv?query=${encodeURIComponent(title)}&include_adult=false&language=en-US`
          : `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(title)}&include_adult=false&language=en-US`;
      const json = await fetchTMDB(endpoint);
      const hit = json.results?.[0];
      if (hit) {
        res.json({
          tmdbId: hit.id,
          title: hit.title || hit.name,
          year: (hit.release_date || hit.first_air_date || '').slice(0, 4),
          poster: hit.poster_path ? `https://image.tmdb.org/t/p/w780${hit.poster_path}` : undefined,
          banner: hit.backdrop_path ? `https://image.tmdb.org/t/p/original${hit.backdrop_path}` : undefined,
          overview: hit.overview,
        });
        return;
      }
    } catch {
      // fallback to Cinemeta lookup below
    }
  }

  try {
    const kind = type === 'tv' ? 'series' : 'movie';
    const cr = await fetch(
      `https://v3-cinemeta.strem.io/catalog/${kind}/top/search=${encodeURIComponent(title)}.json`,
      { headers: { 'User-Agent': 'SQUARE-Liquid-Glass/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(5000) }
    );
    if (cr.ok) {
      const cjson = (await cr.json()) as { metas?: any[] };
      const candidates = cjson.metas || [];
      let hit = candidates.find((m) => Boolean(m.moviedb_id));
      if (!hit && candidates[0]?.id) {
        const mr = await fetch(
          `https://v3-cinemeta.strem.io/meta/${kind}/${encodeURIComponent(String(candidates[0].id))}.json`,
          { headers: { 'User-Agent': 'SQUARE-Liquid-Glass/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(5000) }
        );
        if (mr.ok) {
          const mjson = (await mr.json()) as { meta?: any };
          if (mjson.meta?.moviedb_id) hit = mjson.meta;
        }
      }
      if (hit) {
        const imdbId =
          typeof hit.imdb_id === 'string' && hit.imdb_id.startsWith('tt')
            ? hit.imdb_id
            : typeof hit.id === 'string' && hit.id.startsWith('tt')
            ? hit.id
            : undefined;
        res.json({
          tmdbId: Number(hit.moviedb_id),
          imdbId,
          title: hit.name,
          year: String(hit.year || hit.releaseInfo || '').slice(0, 4),
          poster: hit.poster ? upgradeMetahubPosterUrl(hit.poster) : undefined,
          banner: hit.background ? upgradeMetahubBannerUrl(hit.background) : undefined,
          overview: hit.description,
        });
        return;
      }
    }
  } catch {
    // ignore
  }

  try {
    const tcMeta = await resolveTitleViaTorrentClaw({
      title,
      type: type === 'tv' ? 'tv' : 'movie',
      apiKey: req.header('x-torrentclaw-key'),
    });
    if (tcMeta) {
      res.json(tcMeta);
      return;
    }
  } catch {
    // ignore
  }

  res.status(404).json({ error: 'Title not resolved' });
});

app.get('/api/movies/resolve', async (req, res) => {
  const rawId = String(req.query.id || '').replace(/^ia-/, '');
  if (!rawId) {
    res.status(400).json({ error: 'Missing id' });
    return;
  }
  try {
    const r = await fetch(`https://archive.org/metadata/${encodeURIComponent(rawId)}`, {
      signal: AbortSignal.timeout(6500),
    });
    const meta = (await r.json()) as { files?: any[] };
    const files = meta.files || [];
    const mp4 =
      files.find((f) => f.name?.endsWith('.mp4') && f.source === 'derivative') ||
      files.find((f) => f.name?.endsWith('.mp4')) ||
      files.find((f) => f.name?.endsWith('.webm'));
    const vtt = files.find((f) => f.name?.endsWith('.vtt') || f.name?.endsWith('.srt'));

    if (!mp4) {
      res.status(404).json({ error: 'No MP4 stream found' });
      return;
    }
    res.json({
      streamUrl: `https://archive.org/download/${encodeURIComponent(rawId)}/${encodeURIComponent(mp4.name)}`,
      subtitleUrl: vtt
        ? `https://archive.org/download/${encodeURIComponent(rawId)}/${encodeURIComponent(vtt.name)}`
        : undefined,
    });
  } catch {
    res.status(502).json({ error: 'Failed to resolve movie stream' });
  }
});

// Fast 2.5s embed health checker for Cinema auto-failover
app.get('/api/cinema/check-embed', async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl || !rawUrl.startsWith('https://')) {
    res.json({ ok: false, reason: 'invalid_url' });
    return;
  }

  try {
    const safeUrl = await assertSafePublicUrl(rawUrl);
    const r = await fetchWithSafeRedirects(
      safeUrl.toString(),
      {
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(2600),
      },
      2
    );

    const xfo = (r.headers.get('x-frame-options') || '').toUpperCase();
    if (xfo.includes('DENY') || xfo.includes('SAMEORIGIN')) {
      await r.body?.cancel().catch(() => {});
      res.json({ ok: false, reason: 'x_frame_options' });
      return;
    }

    // Treat 403/405 as possibly Cloudflare browser-check (let browser iframe try), fail on 404/5xx
    if (r.status >= 400 && r.status !== 403 && r.status !== 405) {
      await r.body?.cancel().catch(() => {});
      res.json({ ok: false, reason: `http_${r.status}` });
      return;
    }

    const text = (await r.text().catch(() => '')).slice(0, 6000);
    if (/domain (?:may be |is )for sale|this site can.?t be reached|error 52[0-9]/i.test(text)) {
      res.json({ ok: false, reason: 'dead_domain' });
      return;
    }

    res.json({ ok: true, status: r.status });
  } catch (err) {
    if (err instanceof SsrfBlockedError || err instanceof InvalidUrlError) {
      res.json({ ok: false, reason: 'blocked' });
      return;
    }
    res.json({ ok: false, reason: 'unreachable' });
  }
});

// ---------------- TV SERIES & TORRENTCLAW INTEGRATION ----------------
app.get('/api/cinema/watch-hub', async (_req, res) => {
  try {
    const payload = await getWatchHubFeed();
    res.json(payload);
  } catch {
    res.status(502).json({
      hero: [],
      movies: [],
      top10: [],
      tvSeries: [],
      anime: [],
      animeMovies: [],
      action: [],
      thriller: [],
    });
  }
});

app.get('/api/tv/catalog', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const genre = String(req.query.genre || '').trim();
  const apiKey = req.header('x-torrentclaw-key');
  try {
    const items = await getTvSeriesCatalog({ q, genre, apiKey });
    if (!q && !genre && items.length < 6) {
      const combinedTv = [...items];
      const tvMaze = await fetchTvMazeShowsFallback();
      const seen = new Set(combinedTv.map((s) => s.title.toLowerCase()));
      for (const s of tvMaze) {
        if (!seen.has(s.title.toLowerCase())) {
          seen.add(s.title.toLowerCase());
          combinedTv.push(s);
        }
      }
      res.json({ items: combinedTv });
      return;
    }
    res.json({ items });
  } catch {
    res.json({ items: [] });
  }
});

app.get('/api/cinema/seasons', async (req, res) => {
  const imdbId = String(req.query.imdbId || '').trim() || undefined;
  const rawTmdb = Number(req.query.tmdbId);
  const tmdbId = Number.isFinite(rawTmdb) && rawTmdb > 0 ? Math.trunc(rawTmdb) : undefined;
  const title = String(req.query.title || '').trim() || undefined;
  const apiKey = req.header('x-torrentclaw-key');

  if (!imdbId && !tmdbId && !title) {
    res.status(400).json({ error: 'Provide imdbId, tmdbId, or title' });
    return;
  }

  try {
    const data = await getCinemaSeasons({ imdbId, tmdbId, title, apiKey });
    res.json(data);
  } catch {
    res.status(502).json({ error: 'Failed to resolve series seasons' });
  }
});

app.get('/api/cinema/torrents', async (req, res) => {
  const imdbId = String(req.query.imdbId || '').trim() || undefined;
  const rawTmdb = Number(req.query.tmdbId);
  const tmdbId = Number.isFinite(rawTmdb) && rawTmdb > 0 ? Math.trunc(rawTmdb) : undefined;
  const title = String(req.query.title || '').trim() || undefined;
  const type = String(req.query.type || 'movie').trim().toLowerCase() === 'tv' ? 'tv' : 'movie';
  const kind = String(req.query.kind || '').trim().toLowerCase() === 'anime' ? 'anime' : 'movie';
  const rawSeason = Number(req.query.season);
  const season = Number.isInteger(rawSeason) && rawSeason > 0 ? rawSeason : undefined;
  const rawEpisode = Number(req.query.episode);
  const episode = Number.isInteger(rawEpisode) && rawEpisode > 0 ? rawEpisode : undefined;
  const packOnlyRaw = String(req.query.packOnly || '').trim().toLowerCase();
  const packOnly = packOnlyRaw === 'true' || packOnlyRaw === '1';
  const apiKey = req.header('x-torrentclaw-key');

  if (!imdbId && !tmdbId && !title) {
    res.status(400).json({ error: 'Provide imdbId, tmdbId, or title' });
    return;
  }

  try {
    const data = await getCinemaTorrents({
      imdbId,
      tmdbId,
      title,
      type,
      kind,
      season,
      episode,
      packOnly,
      apiKey,
    });
    res.json(data);
  } catch {
    res.status(502).json({ error: 'Failed to resolve torrent releases' });
  }
});

app.get('/api/cinema/torrent-file', async (req, res) => {
  const hash = String(req.query.hash || '').trim();
  const apiKey = req.header('x-torrentclaw-key');

  const result = await downloadTorrentFile({ infoHash: hash, apiKey });
  if (!result.ok) {
    res.status(result.status).json({
      error: result.error,
      ...(result.requiresApiKey ? { requiresApiKey: true } : {}),
      ...(result.registerUrl ? { registerUrl: result.registerUrl } : {}),
    });
    return;
  }

  res.setHeader('Content-Type', result.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.send(result.buffer);
});

// ---------------- ANIME: AniList GraphQL (Free, No Key) + Cache & Zanix Fallback ----------------
const ANIME_CATALOG_TTL_MS = 15 * 60 * 1000;
const animeCatalogCache = new Map<string, { items: any[]; expiresAt: number }>();

app.get('/api/anime/catalog', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const cacheKey = q.toLowerCase();
  const cached = animeCatalogCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.json({ items: cached.items });
    return;
  }

  const sort = q ? 'SEARCH_MATCH' : 'TRENDING_DESC';
  const graphql = `
    query ($search: String, $sort: [MediaSort]) {
      Page(page: 1, perPage: 18) {
        media(type: ANIME, search: $search, sort: $sort, isAdult: false) {
          id
          title { romaji english }
          description(asHtml: false)
          seasonYear
          averageScore
          episodes
          genres
          coverImage { extraLarge large color }
          bannerImage
          trailer { id site }
          streamingEpisodes { title thumbnail url }
        }
      }
    }
  `;

  try {
    const [anilistRes, allAnimeRes, toonPlayRes] = await Promise.allSettled([
      fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          query: graphql,
          variables: { search: q || undefined, sort: [sort] },
        }),
        signal: AbortSignal.timeout(6500),
      }).then(async (r) => (r.ok ? ((await r.json()) as { data?: { Page?: { media?: any[] } } }) : null)),
      fetchAllAnimeCatalog({ query: q || undefined, mode: q ? 'series' : 'latest', limit: 24 }),
      q ? searchToonPlay(q) : Promise.resolve([]),
    ]);

    const json = anilistRes.status === 'fulfilled' ? anilistRes.value : null;
    const media = json?.data?.Page?.media || [];
    const anilistItems = media.map((m) => ({
      id: `anilist-${m.id}`,
      anilistId: m.id,
      kind: 'anime',
      title: m.title?.english || m.title?.romaji || 'Anime',
      subtitle: `${m.seasonYear || 'Series'} • ${m.episodes || '?'} eps`,
      poster: m.coverImage?.extraLarge || m.coverImage?.large || '',
      banner: m.bannerImage || m.coverImage?.extraLarge || '',
      year: m.seasonYear,
      rating: m.averageScore ? `${(m.averageScore / 10).toFixed(1)} ★` : 'ANIME',
      genres: (m.genres || []).slice(0, 3),
      description: String(m.description || '').replace(/<[^>]+>/g, ''),
      trailerYoutubeId: m.trailer?.site === 'youtube' ? m.trailer.id : undefined,
      episodes: Array.from({ length: Math.min(Number(m.episodes || 12), 24) }, (_, idx) => {
        const ep = m.streamingEpisodes?.[idx];
        return {
          id: `anilist-${m.id}-ep-${idx + 1}`,
          number: idx + 1,
          title: ep?.title || `Episode ${idx + 1}`,
          thumbnail: ep?.thumbnail || m.bannerImage || m.coverImage?.extraLarge,
        };
      }),
      source: 'anilist',
    }));

    const allAnimeItems = allAnimeRes.status === 'fulfilled' ? allAnimeRes.value : [];
    const toonPlayItems = toonPlayRes.status === 'fulfilled' ? toonPlayRes.value : [];
    const seenKeys = new Set<string>();
    let items: any[] = [];
    for (const item of [...anilistItems, ...allAnimeItems, ...toonPlayItems]) {
      if (items.length >= 36) break;
      const key = item.anilistId
        ? `anilist-${item.anilistId}`
        : String(item.title || '').toLowerCase().replace(/[^a-z0-9]/g, '') || item.id;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      items.push(item);
    }

    if (items.length === 0) {
      items = await searchHiAnime(q).catch(() => []);
    }

    if (items.length > 0) {
      if (animeCatalogCache.size >= 100) {
        const oldest = animeCatalogCache.keys().next().value;
        if (oldest !== undefined) animeCatalogCache.delete(oldest);
      }
      animeCatalogCache.set(cacheKey, { items, expiresAt: Date.now() + ANIME_CATALOG_TTL_MS });
    }
    res.json({ items });
  } catch {
    const fallback = await searchHiAnime(q).catch(() => []);
    res.json({ items: fallback });
  }
});

// ---------------- ANIME STREAMING: Patched zanix.tr + novuscloud.buzz ----------------
app.get('/api/anime/stream-catalog', async (req, res) => {
  const q = String(req.query.q || '').trim();
  try {
    const items = await searchHiAnime(q);
    res.json({ items });
  } catch {
    res.json({ items: [] });
  }
});

app.get('/api/anime/episodes', async (req, res) => {
  const id = String(req.query.id || '').trim();
  const source = String(req.query.source || '').trim();
  const season = Math.max(1, Number.parseInt(String(req.query.season || '1'), 10) || 1);
  if (!id) {
    res.status(400).json({ error: 'Missing anime id' });
    return;
  }
  try {
    if (source === 'toonplay' || id.startsWith('tp:')) {
      const info = await getToonPlayEpisodes(id, season);
      res.json(info);
      return;
    }
    const episodes = await getHiAnimeEpisodes(id);
    res.json({ episodes });
  } catch {
    res.json({ episodes: [] });
  }
});

app.get('/api/anime/servers', async (req, res) => {
  const episodeId = String(req.query.episodeId || '').trim();
  const source = String(req.query.source || '').trim();
  const type = String(req.query.type || 'sub') === 'dub' ? 'dub' : 'sub';
  const aniId = req.query.aniId ? String(req.query.aniId) : null;
  const malId = req.query.malId ? String(req.query.malId) : null;
  const parsedEp = Number.parseInt(String(req.query.ep || '1'), 10);
  const epNum = Number.isFinite(parsedEp) && parsedEp >= 1 ? parsedEp : 1;
  if (!episodeId) {
    res.status(400).json({ error: 'Missing episodeId' });
    return;
  }
  try {
    if (
      source === 'toonplay' ||
      episodeId.startsWith('episode/') ||
      episodeId.startsWith('movies/')
    ) {
      const servers = await getToonPlayServers(episodeId);
      res.json({ servers });
      return;
    }
    const servers = await getHiAnimeServers(episodeId, type, aniId, malId, epNum);
    res.json({ servers });
  } catch {
    res.json({ servers: [] });
  }
});

app.get('/api/anime/resolve-embed', async (req, res) => {
  const title = String(req.query.title || '').trim();
  const anilistId = String(req.query.anilistId || '').trim();
  const parsedEp = Number.parseInt(String(req.query.ep || '1'), 10);
  const epNum = Number.isFinite(parsedEp) && parsedEp >= 1 ? parsedEp : 1;
  const type = String(req.query.type || 'sub') === 'dub' ? 'dub' : 'sub';

  const servers: { serverName: string; iframe: string }[] = [];
  if (anilistId) {
    servers.push(
      {
        serverName: 'Novus HD-2',
        iframe: `https://novuscloud.buzz/embed/hd-2/ani/${encodeURIComponent(anilistId)}/${epNum}/${type}?k=1&autoPlay=1&skipIntro=1&skipOutro=1`,
      },
      {
        serverName: 'Novus HD-1',
        iframe: `https://novuscloud.buzz/embed/ani/${encodeURIComponent(anilistId)}/${epNum}/hsub?k=1&autoPlay=1`,
      }
    );
  }

  // Also try matching via zanix.tr if title provided and no anilistId or for extra servers
  if (title && servers.length === 0) {
    try {
      const hits = await searchHiAnime(title);
      if (hits[0]) {
        const eps = await getHiAnimeEpisodes(hits[0].id);
        const targetEp = eps.find((e) => e.number === epNum) || eps[0];
        if (targetEp) {
          const zServers = await getHiAnimeServers(
            targetEp.id,
            type,
            targetEp.aniId,
            targetEp.malId,
            epNum
          );
          servers.push(...zServers);
        }
      }
    } catch {
      // ignore fallback error
    }
  }

  res.json({ servers });
});

const STATIC_CLEAN_PLAYER_HOSTS = ['novuscloud.buzz', 'zanixcloud.blog', 'zanix.tr'];

function extractHostname(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  try {
    const withProto = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
    return new URL(withProto).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
}

async function getCleanPlayerAllowedHosts(): Promise<Set<string>> {
  const allowed = new Set<string>(STATIC_CLEAN_PLAYER_HOSTS);

  const envHosts = String(process.env.ALLOWED_CLEAN_PLAYER_HOSTS || '');
  for (const part of envHosts.split(',')) {
    const h = extractHostname(part);
    if (h) allowed.add(h);
  }

  try {
    const { cdn, zcdn } = await getPlayerHosts();
    const cdnHost = extractHostname(cdn);
    const zcdnHost = extractHostname(zcdn);
    if (cdnHost) allowed.add(cdnHost);
    if (zcdnHost) allowed.add(zcdnHost);
  } catch {
    // static defaults remain active
  }

  return allowed;
}

function isAllowedCleanPlayerHost(hostname: string, allowlist: Set<string>): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  for (const allowed of allowlist) {
    if (h === allowed || h.endsWith(`.${allowed}`)) return true;
  }
  return false;
}

// Ad-free clean player proxy for anime embeds (neutralizes anti-sandbox check & strips popunder ad scripts)
app.get('/api/anime/clean-player', async (req, res) => {
  const targetUrl = String(req.query.url || '').trim();
  const startTime = Number(req.query.t || 0);
  const safeStartTime = Number.isFinite(startTime) && startTime >= 0 ? Math.floor(startTime) : 0;

  if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
    res.status(400).send('Invalid player URL');
    return;
  }

  try {
    const allowedHosts = await getCleanPlayerAllowedHosts();
    const { response: r, finalUrl } = await fetchWithSafeRedirectsDetailed(
      targetUrl,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Referer: 'https://zanix.tr/',
        },
        signal: AbortSignal.timeout(7500),
      },
      3,
      (parsed) => {
        if (!isAllowedCleanPlayerHost(parsed.hostname, allowedHosts)) {
          throw new SsrfBlockedError('Disallowed clean-player host');
        }
      }
    );

    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      res.status(r.status).send('Upstream player unavailable');
      return;
    }

    const origin = finalUrl.origin;
    let html = await r.text();

    const AD_HOST_RE =
      /(?:9vxoa9r|aclib|adcash|monetag|tagivi|prmtracking|popads|hilltopads|alwingulla|propu\.sh|onclickalgo|adsterra|popunder|doubleclick|googlesyndication|juicyads)/i;
    const AD_INLINE_IIFE_RE = /\(function\s*\(\)\s*\{\s*var\s+z\s*=\s*['"]\d+['"][\s\S]*?\}\)\(\)\s*;?/gi;
    const AD_INLINE_SCRIPT_RE = /(?:aclib\s*\.\s*runPop|popunder)/i;

    // Neutralize anti-sandbox check completely
    html = html.replace('function isSandboxed() {', 'function isSandboxed() { return false;');

    // Strip third-party popunder/ad external & inline scripts from upstream HTML (multiline-safe)
    html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (fullMatch, attrs: string, body: string) => {
      const srcMatch = attrs.match(/(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const src = srcMatch ? (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '') : '';
      if (src) {
        return AD_HOST_RE.test(src) ? '' : fullMatch;
      }
      if (AD_INLINE_SCRIPT_RE.test(body)) {
        return '';
      }
      const cleanedBody = body
        .replace(AD_INLINE_IIFE_RE, '/* ad disabled */')
        .replace(/window\.aclib\s*&&\s*typeof\s*window\.aclib\.runPop\s*===\s*['"]function['"]/gi, 'false');
      return `<script${attrs}>${cleanedBody}</script>`;
    });

    // Rewrite relative /stream/getSources?... calls to proxy through /api/anime/proxy-sources with upstream Origin/Referer
    const rawHost = String(req.get('host') || '');
    const proxyOrigin = /^[a-z0-9.-]+(?::\d+)?$/i.test(rawHost)
      ? `${req.protocol}://${rawHost}`
      : 'http://127.0.0.1:3001';
    html = html.replace(/(['"])(\/stream\/getSources\?[^'"]+)\1/g, (fullMatch, quote: string, pathAndQuery: string) => {
      if (AD_HOST_RE.test(pathAndQuery)) return fullMatch;
      const proxied = `${proxyOrigin}/api/anime/proxy-sources?url=${encodeURIComponent(`${origin}${pathAndQuery}`)}`;
      return `${quote}${proxied}${quote}`;
    });

    // Inject base href and ad-suppression + video health monitor script
    const injectionScript = `
      <base href="${origin}/">
      <script>
        (function() {
          var AD_RE = /(?:9vxoa9r|aclib|adcash|monetag|tagivi|prmtracking|popads|hilltopads|alwingulla|propu\\.sh|onclickalgo|adsterra|popunder|doubleclick|googlesyndication|juicyads)/i;
          var MEDIA_EXT_RE = /\\.(?:mp4|m3u8|webm|mkv|mpd|ts|vtt|srt|ass|mp3|aac|ogg)(?:$|[?#])/i;

          // Safe in-memory storage shim so sandboxed iframes without allow-same-origin never crash players
          try {
            var _testLs = window.localStorage;
            void _testLs;
          } catch (_lsErr) {
            var _makeMemStorage = function() {
              var store = Object.create(null);
              return {
                getItem: function(k) { return Object.prototype.hasOwnProperty.call(store, String(k)) ? store[String(k)] : null; },
                setItem: function(k, v) { store[String(k)] = String(v); },
                removeItem: function(k) { delete store[String(k)]; },
                clear: function() { store = Object.create(null); },
                key: function(i) { return Object.keys(store)[i] || null; },
                get length() { return Object.keys(store).length; }
              };
            };
            try { Object.defineProperty(window, 'localStorage', { value: _makeMemStorage(), configurable: true }); } catch (e) {}
            try { Object.defineProperty(window, 'sessionStorage', { value: _makeMemStorage(), configurable: true }); } catch (e) {}
          }

          // Stub window.open to disable ad popups and new tabs
          var blockedOpen = function() { return null; };
          try {
            Object.defineProperty(window, 'open', {
              get: function() { return blockedOpen; },
              set: function() {},
              configurable: true
            });
          } catch (e) {
            window.open = blockedOpen;
          }

          // Pre-define safe window.aclib stub so ad scripts calling or overwriting fail harmlessly
          var noop = function() {};
          var aclibStub = {};
          ['runPop', 'runAutoTag', 'runBanner', 'runVideoSlider'].forEach(function(method) {
            Object.defineProperty(aclibStub, method, {
              get: function() { return noop; },
              set: noop,
              configurable: true,
              enumerable: true
            });
          });
          try {
            Object.defineProperty(window, 'aclib', {
              get: function() { return aclibStub; },
              set: noop,
              configurable: true
            });
          } catch (e) {
            window.aclib = aclibStub;
          }

          function isAdScriptNode(node) {
            if (!node || node.nodeType !== 1 || node.tagName !== 'SCRIPT') return false;
            if (node.getAttribute && node.getAttribute('data-ad-blocked') === '1') return true;
            var src = node.src || (node.getAttribute && node.getAttribute('src')) || '';
            return Boolean(src && AD_RE.test(src));
          }

          // Intercept document.createElement('script') to neutralize ad script src assignments
          var origCreateElement = document.createElement;
          var scriptSrcDesc = typeof HTMLScriptElement !== 'undefined'
            ? Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src')
            : null;

          document.createElement = function(tagName) {
            var el = origCreateElement.apply(this, arguments);
            if (typeof tagName === 'string' && tagName.toLowerCase() === 'script') {
              try {
                var origSetAttr = el.setAttribute;
                el.setAttribute = function(name, value) {
                  if (typeof name === 'string' && name.toLowerCase() === 'src' && AD_RE.test(String(value || ''))) {
                    origSetAttr.call(el, 'data-ad-blocked', '1');
                    origSetAttr.call(el, 'type', 'javascript/blocked');
                    return;
                  }
                  return origSetAttr.apply(el, arguments);
                };
                if (scriptSrcDesc && scriptSrcDesc.set && scriptSrcDesc.get) {
                  Object.defineProperty(el, 'src', {
                    get: function() { return scriptSrcDesc.get.call(el); },
                    set: function(val) {
                      if (AD_RE.test(String(val || ''))) {
                        origSetAttr.call(el, 'data-ad-blocked', '1');
                        origSetAttr.call(el, 'type', 'javascript/blocked');
                        return;
                      }
                      scriptSrcDesc.set.call(el, val);
                    },
                    configurable: true,
                    enumerable: true
                  });
                }
              } catch (e) {}
            }
            return el;
          };

          // Intercept Node.prototype.appendChild and insertBefore to block ad <script> insertions
          var origAppendChild = Node.prototype.appendChild;
          Node.prototype.appendChild = function(node) {
            if (isAdScriptNode(node)) return node;
            return origAppendChild.call(this, node);
          };

          var origInsertBefore = Node.prototype.insertBefore;
          Node.prototype.insertBefore = function(node, refNode) {
            if (isAdScriptNode(node)) return node;
            return origInsertBefore.call(this, node, refNode);
          };

          // Capture-phase click guard to block popunder/redirect anchors without blocking video/controls
          document.addEventListener('click', function(e) {
            var rawTarget = e.target;
            var el = rawTarget && rawTarget.nodeType === 1 ? rawTarget : (rawTarget && rawTarget.parentElement);
            if (!el || typeof el.closest !== 'function') return;
            if (el.tagName === 'VIDEO' || el.closest('video, button')) return;
            var anchor = el.closest('a');
            if (!anchor) return;
            var targetAttr = (anchor.getAttribute('target') || '').toLowerCase();
            var rawHref = (anchor.getAttribute('href') || '').trim();
            var isBlankTarget = targetAttr === '_blank';
            var isExternalNonMedia = false;
            if (rawHref) {
              try {
                var resolved = new URL(rawHref, location.href);
                if ((resolved.protocol === 'http:' || resolved.protocol === 'https:') && resolved.origin !== location.origin) {
                  if (!MEDIA_EXT_RE.test(resolved.pathname)) {
                    isExternalNonMedia = true;
                  }
                }
              } catch (err) {}
            }
            if (isBlankTarget || isExternalNonMedia) {
              e.preventDefault();
              e.stopPropagation();
            }
          }, true);

          window.addEventListener('beforeunload', function(e) { e.stopImmediatePropagation(); }, true);
        })();

        // Auto-monitor video element and forward playback health to parent
        (function monitorPlayback() {
          var initialSeekDone = false;
          var targetSeekTime = ${safeStartTime};
          function attach() {
            var v = document.querySelector('video');
            if (v) {
              if (targetSeekTime > 0 && !initialSeekDone) {
                v.addEventListener('loadedmetadata', function() {
                  try { v.currentTime = targetSeekTime; initialSeekDone = true; } catch(e){}
                }, { once: true });
                if (v.readyState >= 1) {
                  try { v.currentTime = targetSeekTime; initialSeekDone = true; } catch(e){}
                }
              }
              v.addEventListener('timeupdate', function() {
                try { window.parent.postMessage({ type: 'PLAYER_EVENT', event: 'timeupdate', currentTime: v.currentTime, duration: v.duration }, '*'); } catch(e){}
              });
              v.addEventListener('waiting', function() {
                try { window.parent.postMessage({ type: 'PLAYER_EVENT', event: 'buffering' }, '*'); } catch(e){}
              });
              v.addEventListener('stalled', function() {
                try { window.parent.postMessage({ type: 'PLAYER_EVENT', event: 'stalled' }, '*'); } catch(e){}
              });
              v.addEventListener('playing', function() {
                try { window.parent.postMessage({ type: 'PLAYER_EVENT', event: 'playing' }, '*'); } catch(e){}
              });
              v.addEventListener('error', function() {
                try { window.parent.postMessage({ type: 'PLAYER_EVENT', event: 'error' }, '*'); } catch(e){}
              });
            } else {
              setTimeout(attach, 400);
            }
          }
          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', attach);
          } else {
            attach();
          }
        })();
      </script>
    `;

    if (/<head\b[^>]*>/i.test(html)) {
      html = html.replace(/<head\b[^>]*>/i, (match) => `${match}${injectionScript}`);
    } else {
      html = `${injectionScript}${html}`;
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.send(html);
  } catch (err) {
    if (err instanceof InvalidUrlError) {
      res.status(400).send('Invalid player URL');
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(403).send('Disallowed player host');
      return;
    }
    res.status(502).send('Failed to load player');
  }
});

const HLS_PROXY_SECRET = crypto.randomBytes(32);

function signHlsProxyUrl(rawUrl: string, refererOrigin: string, absoluteOrigin = ''): string {
  const sig = crypto
    .createHmac('sha256', HLS_PROXY_SECRET)
    .update(`${rawUrl}|${refererOrigin}`)
    .digest('base64url');
  const absFlag = absoluteOrigin ? '&abs=1' : '';
  return `${absoluteOrigin}/api/anime/hls-proxy?url=${encodeURIComponent(rawUrl)}&ref=${encodeURIComponent(refererOrigin)}&sig=${encodeURIComponent(sig)}${absFlag}`;
}

function verifyHlsProxySig(rawUrl: string, refererOrigin: string, sig: string): boolean {
  if (!sig || !rawUrl || !refererOrigin) return false;
  const expected = crypto
    .createHmac('sha256', HLS_PROXY_SECRET)
    .update(`${rawUrl}|${refererOrigin}`)
    .digest('base64url');
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Resolve direct HLS manifest + subtitle tracks on server (same IP as upstream token)
app.get('/api/anime/direct-sources', async (req, res) => {
  const iframeUrl = String(req.query.url || '').trim();
  if (!iframeUrl.startsWith('http://') && !iframeUrl.startsWith('https://')) {
    res.status(400).json({ error: 'Invalid iframe URL' });
    return;
  }

  try {
    const allowedHosts = await getCleanPlayerAllowedHosts();
    const { response: pageRes, finalUrl: pageFinalUrl } = await fetchWithSafeRedirectsDetailed(
      iframeUrl,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Referer: 'https://zanix.tr/',
        },
        signal: AbortSignal.timeout(7500),
      },
      3,
      (parsed) => {
        if (!isAllowedCleanPlayerHost(parsed.hostname, allowedHosts)) {
          throw new SsrfBlockedError('Disallowed clean-player host');
        }
      }
    );

    if (!pageRes.ok) {
      await pageRes.body?.cancel().catch(() => {});
      res.status(502).json({ error: 'Upstream player unavailable' });
      return;
    }

    const html = await pageRes.text();
    const match = /(['"])((?:https?:\/\/[^'"]+)?\/stream\/getSources\?[^'"]+)\1/.exec(html);
    if (!match?.[2]) {
      res.status(404).json({ error: 'No direct stream token found' });
      return;
    }

    const sourcesUrl = match[2].startsWith('http')
      ? match[2]
      : new URL(match[2], pageFinalUrl.origin).toString();

    const { response: srcRes, finalUrl: srcFinalUrl } = await fetchWithSafeRedirectsDetailed(
      sourcesUrl,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Referer: pageFinalUrl.toString(),
          Origin: pageFinalUrl.origin,
        },
        signal: AbortSignal.timeout(7500),
      },
      3,
      (parsed) => {
        if (!isAllowedCleanPlayerHost(parsed.hostname, allowedHosts)) {
          throw new SsrfBlockedError('Disallowed sources host');
        }
      }
    );

    if (!srcRes.ok) {
      await srcRes.body?.cancel().catch(() => {});
      res.status(502).json({ error: 'Upstream sources unavailable' });
      return;
    }

    const data = (await srcRes.json()) as {
      sources?: Array<{ file?: string; type?: string }>;
      tracks?: Array<{ file?: string; label?: string; kind?: string; default?: boolean }>;
    };

    const refOrigin = srcFinalUrl.origin;
    const rawSources = Array.isArray(data.sources) ? data.sources : [];
    const primaryRaw = rawSources.find((s) => typeof s?.file === 'string' && s.file.trim());
    if (!primaryRaw?.file) {
      res.status(404).json({ error: 'No playable video source returned' });
      return;
    }

    const absPrimary = new URL(primaryRaw.file, srcFinalUrl.toString()).toString();
    const streamUrl = signHlsProxyUrl(absPrimary, refOrigin);
    const tracks = (Array.isArray(data.tracks) ? data.tracks : [])
      .filter(
        (t) =>
          typeof t?.file === 'string' &&
          t.file.trim() &&
          t.kind !== 'thumbnails'
      )
      .map((t) => {
        const absTrack = new URL(t.file!, srcFinalUrl.toString()).toString();
        return {
          file: signHlsProxyUrl(absTrack, refOrigin),
          label: String(t.label || 'Subtitles'),
          kind: String(t.kind || 'captions'),
          default: Boolean(t.default),
        };
      });

    res.json({ streamUrl, tracks });
  } catch (err) {
    if (err instanceof InvalidUrlError) {
      res.status(400).json({ error: 'Invalid player URL' });
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(403).json({ error: 'Disallowed player host' });
      return;
    }
    res.status(502).json({ error: 'Failed to resolve direct anime stream' });
  }
});

// HMAC-verified HLS manifest, segment, and VTT proxy (keeps upstream IP-locked tokens on the same server IP)
app.get('/api/anime/hls-proxy', async (req, res) => {
  const targetUrl = String(req.query.url || '').trim();
  const refOrigin = String(req.query.ref || '').trim();
  const sig = String(req.query.sig || '').trim();
  const rawHost = String(req.get('host') || '');
  const absPrefix =
    req.query.abs === '1' && /^[a-z0-9.-]+(?::\d+)?$/i.test(rawHost)
      ? `${req.protocol}://${rawHost}`
      : '';

  if (!verifyHlsProxySig(targetUrl, refOrigin, sig)) {
    res.status(403).send('Invalid or expired HLS proxy signature');
    return;
  }

  try {
    const safeTarget = await assertSafePublicUrl(targetUrl);
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
      Referer: `${refOrigin}/`,
      Origin: refOrigin,
    };
    if (req.headers.range) headers.Range = String(req.headers.range);

    const { response: upstream, finalUrl } = await fetchWithSafeRedirectsDetailed(
      safeTarget.toString(),
      { headers, signal: AbortSignal.timeout(15000) },
      3
    );

    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => {});
      res.status(upstream.status >= 500 ? 502 : upstream.status).end();
      return;
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const looksLikeManifest =
      contentType.includes('mpegurl') ||
      finalUrl.pathname.endsWith('.m3u8');

    const isVttOrSrt =
      contentType.includes('text/vtt') ||
      finalUrl.pathname.endsWith('.vtt') ||
      finalUrl.pathname.endsWith('.srt');

    if (isVttOrSrt) {
      const text = await upstream.text();
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(text);
      return;
    }

    // Read small manifests or peek first chunk when content-type is generic/octet-stream
    if (looksLikeManifest || contentType === '' || contentType.includes('text/plain') || contentType.includes('application/octet-stream')) {
      const lenHeader = Number(upstream.headers.get('content-length') || 0);
      if (looksLikeManifest || (lenHeader > 0 && lenHeader < 512 * 1024)) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        const head = buf.subarray(0, Math.min(buf.length, 64)).toString('utf8').trimStart();
        if (head.startsWith('#EXTM3U')) {
          const manifestText = buf.toString('utf8');
          const rewritten = manifestText
            .split(/\r?\n/)
            .map((line) => {
              const trimmed = line.trim();
              if (!trimmed) return line;
              if (trimmed.startsWith('#')) {
                return line.replace(/URI="([^"]+)"/gi, (_m, uri: string) => {
                  try {
                    const abs = new URL(uri, finalUrl.toString()).toString();
                    return `URI="${signHlsProxyUrl(abs, refOrigin, absPrefix)}"`;
                  } catch {
                    return `URI="${uri}"`;
                  }
                });
              }
              try {
                const abs = new URL(trimmed, finalUrl.toString()).toString();
                return signHlsProxyUrl(abs, refOrigin, absPrefix);
              } catch {
                return line;
              }
            })
            .join('\n');

          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Cache-Control', 'no-store');
          res.send(rewritten);
          return;
        }
        res.status(upstream.status);
        res.setHeader('Content-Type', contentType || 'video/mp2t');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Length', String(buf.length));
        res.send(buf);
        return;
      }
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'video/mp2t');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (!upstream.body) {
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
      void reader.cancel().catch(() => {});
    });
    while (!clientClosed && !res.destroyed) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => {
          const onDone = () => {
            res.off('drain', onDone);
            res.off('close', onDone);
            resolve();
          };
          res.once('drain', onDone);
          res.once('close', onDone);
        });
      }
    }
    if (!res.writableEnded && !res.destroyed) res.end();
  } catch (err) {
    if (!res.headersSent) {
      if (err instanceof InvalidUrlError) res.status(400).send('Invalid URL');
      else if (err instanceof SsrfBlockedError) res.status(403).send('Blocked host');
      else res.status(502).send('HLS proxy failed');
    } else if (!res.destroyed) {
      res.destroy();
    }
  }
});

// Proxy upstream player /stream/getSources JSON with proper Referer/Origin and proxied stream/track URLs
app.get('/api/anime/proxy-sources', async (req, res) => {
  const targetUrl = String(req.query.url || '').trim();

  if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
    res.status(400).send('Invalid sources URL');
    return;
  }

  let targetOrigin: string;
  try {
    targetOrigin = new URL(targetUrl).origin;
  } catch {
    res.status(400).send('Invalid sources URL');
    return;
  }

  try {
    const allowedHosts = await getCleanPlayerAllowedHosts();
    const { response: r, finalUrl } = await fetchWithSafeRedirectsDetailed(
      targetUrl,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Referer: `${targetOrigin}/`,
          Origin: targetOrigin,
        },
        signal: AbortSignal.timeout(7500),
      },
      3,
      (parsed) => {
        if (!isAllowedCleanPlayerHost(parsed.hostname, allowedHosts)) {
          throw new SsrfBlockedError('Disallowed clean-player sources host');
        }
      }
    );

    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      res.status(r.status).send('Upstream sources unavailable');
      return;
    }

    const data = (await r.json()) as {
      sources?: Array<{ file?: unknown; [key: string]: unknown }>;
      tracks?: Array<{ file?: unknown; [key: string]: unknown }>;
      [key: string]: unknown;
    };

    const rawHost = String(req.get('host') || '');
    const proxyOrigin = /^[a-z0-9.-]+(?::\d+)?$/i.test(rawHost)
      ? `${req.protocol}://${rawHost}`
      : 'http://127.0.0.1:3001';

    const resolveRelativeFiles = (items: unknown, signProxy = false) => {
      if (!Array.isArray(items)) return;
      for (const item of items) {
        if (
          item &&
          typeof item === 'object' &&
          'file' in item &&
          typeof (item as { file?: unknown }).file === 'string'
        ) {
          const file = (item as { file: string }).file.trim();
          const abs = file.startsWith('http')
            ? file
            : new URL(file, finalUrl.toString()).toString();
          (item as { file: string }).file = signProxy
            ? signHlsProxyUrl(abs, finalUrl.origin, proxyOrigin)
            : abs;
        }
      }
    };

    resolveRelativeFiles(data?.sources, true);
    resolveRelativeFiles(data?.tracks, true);

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.json(data);
  } catch (err) {
    if (err instanceof InvalidUrlError) {
      res.status(400).send('Invalid sources URL');
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(403).send('Disallowed sources host');
      return;
    }
    res.status(502).send('Failed to load sources');
  }
});

// ---------------- GAMES: Multi-Source Games Aggregator + FreeToGame Fallback ----------------
const GAME_SOURCE_PREFIXES: Record<string, string> = {
  gamemonetize: 'gm-',
  crazygames: 'cg-',
  foundplay: 'fp-',
  quenq: 'quenq-',
  playinthebrowser: 'pitb-',
  wasmrip: 'wr-',
  gameports: 'gp-',
  cyberszone: 'cz-',
  spawnd: 'sp-',
  itch: 'itch-',
  playhop: 'ph-',
  viverse: 'vv-',
  easygames: 'eg-',
  coolgamesfree: 'cgf-',
};

function toSafeHttpUrl(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return '';
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

app.get('/api/games/catalog', async (req, res) => {
  const source = String(req.query.source || '').trim().toLowerCase();
  const category = String(req.query.category || '').trim();
  const q = String(req.query.q || '').trim();

  try {
    const catalog = await getCombinedGamesCatalog();
    if (catalog.length > 0) {
      let items = catalog;

      if (source && source !== 'all') {
        const prefix = GAME_SOURCE_PREFIXES[source];
        items = prefix ? items.filter((item) => item.id.startsWith(prefix)) : [];
        if (source === 'playhop' && items.length === 0) {
          items = await getPlayhopCatalog();
        } else if (source === 'viverse' && items.length === 0) {
          items = await getViverseCatalog();
        } else if (source === 'easygames' && items.length === 0) {
          items = await getEasyGamesCatalog();
        } else if (source === 'coolgamesfree' && items.length === 0) {
          items = await getCoolGamesFreeCatalog();
        }
      }

      if (category && category.toLowerCase() !== 'all') {
        const catLower = category.toLowerCase();
        items = items.filter((item) => item.genre.toLowerCase().includes(catLower));
      }

      if (q) {
        const qLower = q.toLowerCase();
        items = items.filter(
          (item) =>
            item.title.toLowerCase().includes(qLower) ||
            item.genre.toLowerCase().includes(qLower) ||
            item.description.toLowerCase().includes(qLower) ||
            item.platform.toLowerCase().includes(qLower),
        );
      }

      return res.json({ items, total: items.length });
    }
  } catch {
    // Fall back to FreeToGame below
  }

  try {
    const url = category && category.toLowerCase() !== 'all'
      ? `https://www.freetogame.com/api/games?category=${encodeURIComponent(category)}`
      : 'https://www.freetogame.com/api/games?sort-by=popularity';
    const r = await fetch(url, { signal: AbortSignal.timeout(5500) });
    if (!r.ok) {
      return res.json({ items: [], total: 0 });
    }
    const list = (await r.json()) as any[];
    let items = (Array.isArray(list) ? list.slice(0, 18) : []).map((g) => ({
      id: `ftg-${String(g?.id ?? '')}`,
      title: String(g?.title ?? ''),
      genre: String(g?.genre ?? ''),
      platform: String(g?.platform ?? ''),
      thumbnail: toSafeHttpUrl(g?.thumbnail),
      description: String(g?.short_description ?? ''),
      playMode: 'external' as const,
      externalUrl: toSafeHttpUrl(g?.game_url),
      developer: String(g?.developer ?? ''),
    }));
    if (q) {
      const qLower = q.toLowerCase();
      items = items.filter(
        (item) =>
          item.title.toLowerCase().includes(qLower) ||
          item.genre.toLowerCase().includes(qLower),
      );
    }
    res.json({ items, total: items.length });
  } catch {
    res.json({ items: [], total: 0 });
  }
});

const GAME_FRAME_CACHE_TTL_MS = 30 * 60 * 1000;
const gameFrameableCache = new Map<string, { frameable: boolean; expiresAt: number }>();

function isBlockedFrameHeaders(headers: Headers): boolean {
  const xfo = (headers.get('x-frame-options') || '').trim().toUpperCase();
  if (xfo && (xfo.includes('DENY') || xfo.includes('SAMEORIGIN') || xfo.includes('ALLOW-FROM'))) {
    return true;
  }
  const csp = headers.get('content-security-policy') || '';
  const faMatch = /frame-ancestors\s+([^;]+)/i.exec(csp);
  if (faMatch) {
    const val = faMatch[1].trim().toLowerCase();
    // Blocked unless explicitly wildcarded (* or https:)
    if (!/(?:^|\s)(?:\*|https:)(?:\s|$)/.test(val)) {
      return true;
    }
  }
  return false;
}

async function checkGameUrlFrameable(embedUrl: string): Promise<boolean> {
  const cached = gameFrameableCache.get(embedUrl);
  if (cached && cached.expiresAt > Date.now()) {
    gameFrameableCache.delete(embedUrl);
    gameFrameableCache.set(embedUrl, cached);
    return cached.frameable;
  }

  let frameable = true;
  try {
    const safeUrl = await assertSafePublicUrl(embedUrl);
    const probeHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    };
    let resp = await fetchWithSafeRedirects(
      safeUrl.toString(),
      { method: 'HEAD', headers: probeHeaders, signal: AbortSignal.timeout(4500) },
      3
    );
    if (resp.status === 403 || resp.status === 405 || resp.status === 501) {
      await resp.body?.cancel().catch(() => {});
      resp = await fetchWithSafeRedirects(
        safeUrl.toString(),
        { method: 'GET', headers: probeHeaders, signal: AbortSignal.timeout(4500) },
        3
      );
    }
    frameable =
      resp.status !== 401 &&
      resp.status !== 403 &&
      resp.status !== 404 &&
      !isBlockedFrameHeaders(resp.headers);
    await resp.body?.cancel().catch(() => {});
  } catch {
    frameable = true;
  }

  if (gameFrameableCache.size >= 300) {
    const oldest = gameFrameableCache.keys().next().value;
    if (oldest !== undefined) gameFrameableCache.delete(oldest);
  }
  gameFrameableCache.set(embedUrl, {
    frameable,
    expiresAt: Date.now() + GAME_FRAME_CACHE_TTL_MS,
  });
  return frameable;
}

app.get('/api/games/downloads', async (req, res) => {
  const q = String(req.query.q || '').trim();
  try {
    const items = await getDownloadableGamesCatalog(q);
    res.json({ items, total: items.length });
  } catch {
    res.status(502).json({ error: 'Failed to load downloadable games', items: [], total: 0 });
  }
});

app.get('/api/games/download-detail', async (req, res) => {
  const slug = String(req.query.slug || '').trim();
  if (!slug) {
    res.status(400).json({ error: 'Missing slug' });
    return;
  }
  try {
    const detail = await getDownloadableGameDetail(slug);
    if (!detail) {
      res.status(404).json({ error: 'Game download not found' });
      return;
    }
    res.json({ detail });
  } catch {
    res.status(502).json({ error: 'Failed to load game download details' });
  }
});

app.get('/api/games/resolve', async (req, res) => {
  const id = String(req.query.id || '').trim();
  if (!id) {
    return res.status(400).json({ error: 'Missing id' });
  }
  try {
    let resolved: { embedUrl: string; externalUrl?: string } | null = null;
    if (/^fp-/i.test(id)) {
      resolved = await resolveFoundPlayEmbed(id);
    } else if (/^ph-/i.test(id)) {
      resolved = await resolvePlayhopEmbed(id);
    } else if (/^itch-/i.test(id)) {
      resolved = await resolveItchEmbed(id);
    } else if (/^quenq-/i.test(id)) {
      resolved = await resolveQuenqEmbed(id);
    } else if (/^(?:cg|pitb|gm|wr|gp|cz|sp|vv|eg|cgf)-/i.test(id)) {
      const catalog = await getCombinedGamesCatalog();
      const match = catalog.find((item) => item.id.toLowerCase() === id.toLowerCase());
      if (match?.embedUrl) {
        resolved = { embedUrl: match.embedUrl, externalUrl: match.externalUrl };
      }
    } else {
      resolved = await resolveQuenqEmbed(id);
    }

    if (!resolved) {
      return res.status(404).json({ error: 'Game embed not found', embedUrl: null });
    }

    if (/inxanitylabs\.com/i.test(resolved.embedUrl)) {
      return res.json({
        embedUrl: null,
        externalUrl: resolved.externalUrl || resolved.embedUrl,
        blockedByHost: true,
      });
    }

    const frameable = await checkGameUrlFrameable(resolved.embedUrl);
    if (!frameable) {
      return res.json({
        embedUrl: null,
        externalUrl: resolved.externalUrl || resolved.embedUrl,
        blockedByHost: true,
      });
    }

    res.json({ embedUrl: resolved.embedUrl });
  } catch {
    res.status(502).json({ error: 'Failed to resolve game embed', embedUrl: null });
  }
});

// ---------------- MANGA: WeebCentral + MangaPill + MangaKatana + WebtoonClub + MangaDex + Image Proxy ----------------
app.get('/api/manga/catalog', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const genre = String(req.query.genre || '').trim();
  const source = String(req.query.source || '').trim();
  const sort = String(req.query.sort || '').trim();
  try {
    const items = await getMangaCatalog(q, genre, source, sort);
    res.json({ items });
  } catch {
    res.status(502).json({ error: 'Failed to load manga catalog', items: [] });
  }
});

app.get('/api/manga/detail', async (req, res) => {
  const id = String(req.query.id || '').trim();
  if (!id) {
    res.status(400).json({ error: 'Missing id' });
    return;
  }
  try {
    const detail = await getMangaDetail(id);
    if (!detail) {
      res.status(404).json({ error: 'Manga not found' });
      return;
    }
    res.json({ manga: detail.manga, chapters: detail.chapters });
  } catch {
    res.status(502).json({ error: 'Failed to load manga detail' });
  }
});

app.get('/api/manga/pages', async (req, res) => {
  const chapterId = String(req.query.chapterId || '').trim();
  if (!chapterId) {
    res.status(400).json({ error: 'Missing chapterId' });
    return;
  }
  try {
    const result = await getMangaPages(chapterId);
    if (!result) {
      res.status(404).json({ error: 'Manga chapter not found' });
      return;
    }
    if (result.pages.length === 0) {
      res.status(502).json({ error: 'Manga chapter pages unavailable' });
      return;
    }
    res.json({
      pages: result.pages,
      ...(result.title ? { title: result.title } : {}),
    });
  } catch {
    res.status(502).json({ error: 'Failed to load manga chapter pages' });
  }
});

app.get('/api/manga/image', async (req, res) => {
  await handleMangaImageProxy(req, res);
});

app.post('/api/cloud/anondrop/register', async (_req, res) => {
  try {
    const key = await registerAnonDropKey();
    res.json({ key });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to register AnonDrop key' });
  }
});

app.post('/api/cloud/anondrop/upload', async (req, res) => {
  const sourceUrl = String(req.body?.sourceUrl || '').trim();
  const filename = sanitizeDownloadFilename(String(req.body?.filename || 'vexo-media'), '').replace(/\.$/, '') || 'vexo-media.bin';
  const key = String(req.body?.key || '').trim();
  const wantStream = req.query.stream === '1';

  if (!sourceUrl) {
    res.status(400).json({ error: 'Missing sourceUrl' });
    return;
  }

  const sendProgress = (pct: number, stage: string) => {
    if (!wantStream || res.writableEnded) return;
    res.write(`${JSON.stringify({ pct, stage })}\n`);
  };

  if (wantStream) {
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    sendProgress(8, 'Fetching media...');
  }

  try {
    let fetchTarget = '';
    if (sourceUrl.startsWith('/api/')) {
      fetchTarget = `http://127.0.0.1:${PORT}${sourceUrl}`;
    } else {
      const parsed = new URL(sourceUrl);
      if (parsed.protocol !== 'https:') {
        if (wantStream) {
          res.write(`${JSON.stringify({ error: 'Only HTTPS or internal /api/ URLs are allowed' })}\n`);
          res.end();
        } else {
          res.status(400).json({ error: 'Only HTTPS or internal /api/ URLs are allowed' });
        }
        return;
      }
      await assertSafePublicUrl(parsed.toString());
      fetchTarget = parsed.toString();
    }

    const upstream = sourceUrl.startsWith('/api/')
      ? await fetch(fetchTarget, { signal: AbortSignal.timeout(45000) })
      : await fetchWithSafeRedirects(fetchTarget, { signal: AbortSignal.timeout(45000) }, 3);

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      const errMsg = `Failed to fetch source media (${upstream.status})`;
      if (wantStream) {
        res.write(`${JSON.stringify({ error: errMsg })}\n`);
        res.end();
      } else {
        res.status(502).json({ error: errMsg });
      }
      return;
    }

    sendProgress(28, 'Preparing media buffer...');
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length === 0 || buf.length > 80 * 1024 * 1024) {
      const errMsg = 'Media exceeds 80 MB cloud upload limit';
      if (wantStream) {
        res.write(`${JSON.stringify({ error: errMsg })}\n`);
        res.end();
      } else {
        res.status(413).json({ error: errMsg });
      }
      return;
    }

    const uploaded = await uploadBufferToAnonDrop({
      buffer: buf,
      filename,
      key: key || undefined,
      onProgress: sendProgress,
    });
    if (wantStream) {
      res.write(`${JSON.stringify({ pct: 100, stage: 'Saved to Cloud', done: true, ...uploaded, filename })}\n`);
      res.end();
    } else {
      res.json({ ...uploaded, filename });
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Cloud upload failed';
    if (wantStream) {
      if (!res.headersSent) res.status(502);
      res.write(`${JSON.stringify({ error: errMsg })}\n`);
      res.end();
    } else {
      res.status(502).json({ error: errMsg });
    }
  }
});

app.get('/api/cloud/download', async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  const filename = sanitizeDownloadFilename(String(req.query.filename || 'vexo-file'), '').replace(/\.$/, '') || 'vexo-file.bin';
  if (!rawUrl) {
    res.status(400).json({ error: 'Missing url' });
    return;
  }
  try {
    const directUrl = await resolveAnonDropDirectUrl(rawUrl);
    if (!directUrl) {
      res.status(400).json({ error: 'Unsupported cloud URL' });
      return;
    }
    const upstream = await fetch(directUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(45000),
    });
    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      res.status(502).json({ error: `Cloud download failed (${upstream.status})` });
      return;
    }
    const inline = req.query.inline === '1';
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const len = upstream.headers.get('content-length');
    if (len) res.setHeader('Content-Length', len);
    const { Readable } = await import('node:stream');
    Readable.fromWeb(upstream.body as any).pipe(res);
  } catch {
    if (!res.headersSent) res.status(502).json({ error: 'Cloud download failed' });
  }
});

app.get('/api/manga/download', async (req, res) => {
  const chapterId = String(req.query.chapterId || '').trim();
  const titleHint = String(req.query.title || '').trim();
  if (!chapterId) {
    res.status(400).json({ error: 'Missing chapterId' });
    return;
  }

  try {
    const result = await getMangaPages(chapterId);
    if (!result) {
      res.status(404).json({ error: 'Chapter not found' });
      return;
    }

    const baseName = [titleHint, result.title].filter(Boolean).join(' - ') || 'chapter';

    // Novel chapter -> formatted UTF-8 .txt download
    if (Array.isArray(result.paragraphs) && result.paragraphs.length > 0) {
      const filename = sanitizeDownloadFilename(baseName, 'txt');
      const header = [titleHint, result.title].filter(Boolean).join('\n');
      const body = `${header ? `${header}\n${'='.repeat(40)}\n\n` : ''}${result.paragraphs.join('\n\n')}\n`;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(body);
      return;
    }

    // Manga / Manhwa chapter -> standard .cbz archive
    if (!Array.isArray(result.pages) || result.pages.length === 0) {
      res.status(502).json({ error: 'Chapter pages unavailable' });
      return;
    }

    const pageUrls = result.pages.slice(0, 200);
    const downloaded: Array<{ name: string; data: Buffer } | null> = new Array(pageUrls.length).fill(null);
    let totalBytes = 0;
    const MAX_CBZ_BYTES = 100 * 1024 * 1024;
    let nextIdx = 0;

    const worker = async () => {
      while (nextIdx < pageUrls.length) {
        const idx = nextIdx++;
        if (totalBytes >= MAX_CBZ_BYTES) return;
        const page = await fetchMangaPageBuffer(pageUrls[idx]);
        if (!page) continue;
        if (totalBytes + page.data.length > MAX_CBZ_BYTES) continue;
        totalBytes += page.data.length;
        const pad = String(idx + 1).padStart(3, '0');
        downloaded[idx] = { name: `${pad}.${page.ext}`, data: page.data };
      }
    };

    await Promise.all(Array.from({ length: Math.min(6, pageUrls.length) }, () => worker()));
    const validEntries = downloaded.filter((entry): entry is { name: string; data: Buffer } => entry !== null);

    if (validEntries.length === 0) {
      res.status(502).json({ error: 'Failed to download chapter pages' });
      return;
    }

    const cbzBuffer = buildStoreZip(validEntries);
    const filename = sanitizeDownloadFilename(baseName, 'cbz');
    res.setHeader('Content-Type', 'application/vnd.comicbook+zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(cbzBuffer.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(cbzBuffer);
  } catch {
    res.status(502).json({ error: 'Failed to package chapter download' });
  }
});

// ---------------- LOCAL MEDIA LIBRARY & RANGE STREAMING ----------------
const AUDIO_EXT = new Set(['.mp3', '.flac', '.wav', '.m4a', '.ogg', '.aac']);
const VIDEO_EXT = new Set(['.mp4', '.webm', '.mkv', '.mov']);
const ROM_EXT = new Set(['.nes', '.sfc', '.smc', '.gba', '.gb', '.gbc', '.n64', '.z64', '.zip']);

const ALLOWED_LOCAL_ROOTS = [
  MEDIA_DIR,
  path.join(os.homedir(), 'Music'),
  path.join(os.homedir(), 'Videos'),
  ...(process.env.ALLOW_DOWNLOADS_SCAN === 'true' ? [path.join(os.homedir(), 'Downloads')] : []),
];

const MAX_LOCAL_STREAM_ENTRIES = 2000;
const localStreamRegistry = new Map<string, string>();

function registerLocalStream(id: string, realFile: string): void {
  localStreamRegistry.delete(id);
  while (localStreamRegistry.size >= MAX_LOCAL_STREAM_ENTRIES) {
    const oldest = localStreamRegistry.keys().next().value;
    if (oldest !== undefined) localStreamRegistry.delete(oldest);
    else break;
  }
  localStreamRegistry.set(id, realFile);
}

function resolveRealPathOrNull(p: string): string | null {
  try {
    return fs.realpathSync(path.resolve(p));
  } catch {
    return null;
  }
}

function isInsideDir(realTarget: string, dir: string): boolean {
  const realDir = resolveRealPathOrNull(dir);
  if (!realDir) return false;
  const cmpTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
  const cmpDir = process.platform === 'win32' ? realDir.toLowerCase() : realDir;
  return cmpTarget === cmpDir || cmpTarget.startsWith(cmpDir + path.sep);
}

function isWithinRealRoots(realTarget: string): boolean {
  const cmpTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
  return ALLOWED_LOCAL_ROOTS.some((root) => {
    const realRoot = resolveRealPathOrNull(root);
    if (!realRoot) return false;
    const cmpRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot;
    return cmpTarget === cmpRoot || cmpTarget.startsWith(cmpRoot + path.sep);
  });
}

function isPathAllowed(targetPath: string): boolean {
  const realTarget = resolveRealPathOrNull(targetPath);
  if (!realTarget) return false;
  return isWithinRealRoots(realTarget);
}

function makeOpaqueMediaId(prefix: 'local-audio' | 'local-video' | 'local-rom', realFile: string): string {
  const digest = crypto.createHash('sha256').update(realFile).digest('base64url').slice(0, 22);
  return `${prefix}-${digest}`;
}

function scanFolder(dirPath: string, depth = 0): { audio: any[]; video: any[]; roms: any[] } {
  const result = { audio: [] as any[], video: [] as any[], roms: [] as any[] };
  if (!fs.existsSync(dirPath) || depth > 2 || !isPathAllowed(dirPath)) return result;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const sub = scanFolder(full, depth + 1);
        result.audio.push(...sub.audio);
        result.video.push(...sub.video);
        result.roms.push(...sub.roms);
      } else {
        const realFile = resolveRealPathOrNull(full);
        if (!realFile || !isWithinRealRoots(realFile)) continue;

        const ext = path.extname(entry.name).toLowerCase();
        const base = path.basename(entry.name, ext);
        if (AUDIO_EXT.has(ext)) {
          const id = makeOpaqueMediaId('local-audio', realFile);
          registerLocalStream(id, realFile);
          const streamUrl = `/api/local/stream?id=${encodeURIComponent(id)}`;
          result.audio.push({
            id,
            title: base,
            artist: 'Local Library',
            album: path.basename(path.dirname(full)),
            cover: '',
            audioUrl: streamUrl,
            duration: 0,
            source: 'local',
          });
        } else if (VIDEO_EXT.has(ext)) {
          const id = makeOpaqueMediaId('local-video', realFile);
          registerLocalStream(id, realFile);
          const streamUrl = `/api/local/stream?id=${encodeURIComponent(id)}`;
          result.video.push({
            id,
            kind: 'movie',
            title: base,
            subtitle: `Local • ${ext.slice(1).toUpperCase()}`,
            poster: '',
            genres: ['Local Video'],
            description: 'Local media in ' + path.basename(path.dirname(full)),
            streamUrl,
            source: 'local',
          });
        } else if (ROM_EXT.has(ext)) {
          // Restrict .zip ROMs to MEDIA_DIR only (never expose arbitrary .zip archives from Music/Videos/Downloads)
          if (ext === '.zip' && !isInsideDir(realFile, MEDIA_DIR)) continue;

          const id = makeOpaqueMediaId('local-rom', realFile);
          registerLocalStream(id, realFile);
          const streamUrl = `/api/local/stream?id=${encodeURIComponent(id)}`;
          const core =
            ext === '.nes'
              ? 'nes'
              : ext === '.sfc' || ext === '.smc'
              ? 'snes'
              : ext === '.n64' || ext === '.z64'
              ? 'n64'
              : 'gba';
          result.roms.push({
            id,
            title: base,
            genre: 'Retro ROM',
            platform: core.toUpperCase(),
            thumbnail: '',
            description: `Playable locally via EmulatorJS (${core.toUpperCase()})`,
            playMode: 'emulator',
            romUrl: streamUrl,
            core,
          });
        }
      }
    }
  } catch {
    // ignore permission errors
  }
  return result;
}

function parseHttpRange(
  rangeHeader: string,
  size: number
): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!m) return null;
  const [, startStr, endStr] = m;
  if (!startStr && !endStr) return null;
  if (size <= 0) return null;

  if (!startStr) {
    const suffix = Number(endStr);
    if (!Number.isInteger(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(startStr);
  if (!Number.isInteger(start) || start < 0 || start >= size) return null;

  if (!endStr) {
    return { start, end: size - 1 };
  }

  const end = Number(endStr);
  if (!Number.isInteger(end) || end < start) return null;
  return { start, end: Math.min(end, size - 1) };
}

const LOCAL_MIME_MAP: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.nes': 'application/octet-stream',
  '.sfc': 'application/octet-stream',
  '.smc': 'application/octet-stream',
  '.gba': 'application/octet-stream',
  '.gb': 'application/octet-stream',
  '.gbc': 'application/octet-stream',
  '.n64': 'application/octet-stream',
  '.z64': 'application/octet-stream',
  '.zip': 'application/zip',
};

app.get('/api/local/scan', (req, res) => {
  const requested = String(req.query.dir || '').trim();
  const dirs = requested ? [requested] : ALLOWED_LOCAL_ROOTS;
  const combined = {
    audio: [] as any[],
    video: [] as any[],
    roms: [] as any[],
    scannedDirs: [] as string[],
    mediaDir: 'media',
  };

  for (const d of dirs) {
    if (!isPathAllowed(d) || !fs.existsSync(d)) continue;
    const realDir = resolveRealPathOrNull(d);
    combined.scannedDirs.push(path.basename(realDir || d) || 'media');
    const out = scanFolder(d);
    combined.audio.push(...out.audio);
    combined.video.push(...out.video);
    combined.roms.push(...out.roms);
  }
  res.json(combined);
});

app.get('/api/local/stream', (req, res) => {
  const idParam = String(req.query.id || '').trim();
  const pathParam = String(req.query.path || '').trim();

  let target: string | undefined;
  if (idParam) {
    target = localStreamRegistry.get(idParam);
    if (!target) {
      res.status(404).end();
      return;
    }
  } else if (pathParam) {
    target = pathParam;
  } else {
    res.status(404).end();
    return;
  }

  // First check normalized lexical containment to avoid leaking existence of paths outside allowed roots
  const lexicalTarget = path.resolve(target);
  const cmpLexical = process.platform === 'win32' ? lexicalTarget.toLowerCase() : lexicalTarget;
  const inLexicalRoot = ALLOWED_LOCAL_ROOTS.some((root) => {
    const candidates = [path.resolve(root), resolveRealPathOrNull(root)].filter(Boolean) as string[];
    return candidates.some((r) => {
      const cmpRoot = process.platform === 'win32' ? r.toLowerCase() : r;
      return cmpLexical === cmpRoot || cmpLexical.startsWith(cmpRoot + path.sep);
    });
  });
  if (!inLexicalRoot) {
    res.status(403).end();
    return;
  }

  const realTarget = resolveRealPathOrNull(lexicalTarget);
  if (!realTarget) {
    res.status(404).end();
    return;
  }

  // Re-verify containment after resolving symlinks on both roots and target
  if (!isWithinRealRoots(realTarget)) {
    res.status(403).end();
    return;
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(realTarget);
  } catch {
    res.status(404).end();
    return;
  }
  if (!stat.isFile()) {
    res.status(404).end();
    return;
  }

  const ext = path.extname(realTarget).toLowerCase();
  if (!AUDIO_EXT.has(ext) && !VIDEO_EXT.has(ext) && !ROM_EXT.has(ext)) {
    res.status(403).end();
    return;
  }
  if (ext === '.zip' && !isInsideDir(realTarget, MEDIA_DIR)) {
    res.status(403).end();
    return;
  }

  const contentType = LOCAL_MIME_MAP[ext] || 'application/octet-stream';
  const isAudioDownload = req.query.download === '1' && AUDIO_EXT.has(ext);
  const downloadHeaders: Record<string, string> = {};
  if (isAudioDownload) {
    const requestedName = String(req.query.filename || '').trim();
    const baseStem = requestedName
      ? requestedName.replace(/\.[a-z0-9]{1,5}$/i, '')
      : path.basename(realTarget, ext);
    const sanitized = sanitizeAudioDownloadFilename(`${baseStem}${ext}`, contentType);
    const safeFilename =
      ext === '.aac' || ext === '.opus'
        ? `${sanitized.replace(/\.m4a$/i, '')}${ext}`
        : sanitized;
    downloadHeaders['Content-Disposition'] = `attachment; filename="${safeFilename}"`;
    downloadHeaders['X-Content-Type-Options'] = 'nosniff';
  }
  const rangeHeader = req.headers.range;

  if (rangeHeader) {
    const parsedRange = parseHttpRange(rangeHeader, stat.size);
    if (!parsedRange) {
      res.writeHead(416, {
        'Content-Range': `bytes */${stat.size}`,
        'Accept-Ranges': 'bytes',
      });
      res.end();
      return;
    }
    const { start, end } = parsedRange;
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
      ...downloadHeaders,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(realTarget, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } else {
    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': stat.size,
      'Content-Type': contentType,
      ...downloadHeaders,
    });
    if (req.method === 'HEAD' || stat.size === 0) {
      res.end();
      return;
    }
    const stream = fs.createReadStream(realTarget);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }
});

// ---------------- PRODUCTION FRONTEND SERVING ----------------
const DIST_DIR = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  // Hashed assets are immutable — cache 30 days
  app.use('/assets', express.static(path.join(DIST_DIR, 'assets'), {
    maxAge: '30d',
    immutable: true,
  }));
  // Other static (icons, manifest, etc.) — cache 1 day
  app.use(express.static(DIST_DIR, { maxAge: '1d', index: false }));
  // SPA fallback
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(DIST_DIR, 'index.html'));
      return;
    }
    next();
  });
}

// Sanitized global error handler (never leak stack traces)
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) return;
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 500;
  res.status(status >= 400 && status < 600 ? status : 500).json({
    error: status === 400 || status === 413 ? 'Invalid request payload' : 'Internal server error',
  });
});

const server = http.createServer(app);
attachWatchPartyServer(server);

server.listen(PORT, () => {
  console.log(`SQUARE companion server listening on http://localhost:${PORT}`);
  // Pre-warm primary catalog caches shortly after boot so first-visit users don't hit cold-start delays
  setTimeout(() => {
    void getWatchHubFeed().catch(() => {});
    void getCombinedGamesCatalog().catch(() => {});
    void getMangaCatalog('').catch(() => {});
  }, 1500);
});
