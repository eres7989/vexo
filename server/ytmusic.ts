import type { Request, Response } from 'express';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  assertSafePublicUrl,
  fetchWithSafeRedirects,
  InvalidUrlError,
  SsrfBlockedError,
} from './netGuard.js';
import {
  findBestSaavnFallbackEnc,
  proxySaavnStream,
  sanitizeAudioDownloadFilename,
} from './jiosaavn.js';

export interface YTMusicTrack {
  id: string;
  videoId: string;
  title: string;
  artist: string;
  album: string;
  cover: string;
  audioUrl: string;
  duration: number;
  source: 'ytmusic';
  genre?: string;
}

export type MusicVideoVariant = 'official' | 'lyric';

export interface OfficialMusicVideo {
  videoId: string;
  title: string;
  channel: string;
  thumbnail: string;
  streamUrl: string;
  embedUrl: string;
}

const YT_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const TRACK_YT_ID_RE = /^yt-([a-zA-Z0-9_-]{11})$/;

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee',
  'https://pipedapi.leptons.xyz',
];

const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://yt.artemislena.eu',
];

type CachedStreamEntry = { url: string; mime: string; ua?: string; expiresAt: number };

const MAX_STREAM_CACHE = 500;
const streamCache = new Map<string, CachedStreamEntry>();
const videoStreamCache = new Map<string, CachedStreamEntry>();

const MAX_VIDEO_SEARCH_CACHE = 300;
const VIDEO_SEARCH_TTL_MS = 6 * 60 * 60 * 1000;
const videoSearchCache = new Map<string, { value: OfficialMusicVideo; expiresAt: number }>();

const MAX_TRACK_META = 1500;
const ytTrackMetaCache = new Map<string, { title: string; artist: string }>();

const MAX_SAAVN_FALLBACK_CACHE = 500;
const SAAVN_FALLBACK_TTL_MS = 25 * 60 * 1000;
const saavnAudioFallbackCache = new Map<string, { enc: string | null; expiresAt: number }>();

const YT_BLOCKED_COOLDOWN_MS = process.env.RENDER ? 60 * 60 * 1000 : 3 * 60 * 1000;
let ytDirectBlockedUntil = 0;

export function isYtStreamDegraded(): boolean {
  return Date.now() < ytDirectBlockedUntil;
}

function recordYtTrackMeta(tracks: YTMusicTrack[]): void {
  for (const t of tracks) {
    const vid = String(t.videoId || t.id || '').replace(/^yt-/, '').trim();
    if (!YT_VIDEO_ID_RE.test(vid) || !t.title) continue;
    setBoundedCache(ytTrackMetaCache, MAX_TRACK_META, vid, {
      title: t.title,
      artist: t.artist || '',
    });
  }
}

async function resolveTrackMetaForVideo(
  videoId: string
): Promise<{ title: string; artist: string } | null> {
  const cached = ytTrackMetaCache.get(videoId);
  if (cached) {
    ytTrackMetaCache.delete(videoId);
    ytTrackMetaCache.set(videoId, cached);
    return cached;
  }

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const data = await fetchJson<{ title?: string; author_name?: string }>(oembedUrl, undefined, 2500);
    if (data?.title) {
      const meta = {
        title: String(data.title).trim(),
        artist: String(data.author_name || '').replace(/\s*-\s*topic$/i, '').trim(),
      };
      setBoundedCache(ytTrackMetaCache, MAX_TRACK_META, videoId, meta);
      return meta;
    }
  } catch {
    // ignore oembed failure
  }
  return null;
}

async function resolveSaavnEncForYouTube(videoId: string): Promise<string | null> {
  const cached = saavnAudioFallbackCache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) {
    saavnAudioFallbackCache.delete(videoId);
    saavnAudioFallbackCache.set(videoId, cached);
    return cached.enc;
  }

  const meta = await resolveTrackMetaForVideo(videoId);
  if (!meta?.title) return null;

  const enc = await findBestSaavnFallbackEnc(meta.title, meta.artist).catch(() => null);
  setBoundedCache(saavnAudioFallbackCache, MAX_SAAVN_FALLBACK_CACHE, videoId, {
    enc,
    expiresAt: Date.now() + SAAVN_FALLBACK_TTL_MS,
  });
  return enc;
}

function setBoundedCache<V>(cache: Map<string, V>, maxEntries: number, key: string, value: V): void {
  cache.delete(key);
  while (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
  cache.set(key, value);
}

function getFreshStreamCache(
  cache: Map<string, CachedStreamEntry>,
  videoId: string
): { url: string; mime: string; ua?: string } | null {
  const cached = cache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) {
    cache.delete(videoId);
    cache.set(videoId, cached);
    return { url: cached.url, mime: cached.mime, ua: cached.ua };
  }
  return null;
}

// ---------------- Warm Python Resolver (ytmusicapi + pytubefix + yt-dlp) ----------------
function isRunnablePython(bin: string): boolean {
  try {
    const check = spawnSync(bin, ['--version'], { stdio: 'ignore', timeout: 2500 });
    return !check.error && check.status === 0;
  } catch {
    return false;
  }
}

function findPythonBin(): string | null {
  const envBin = process.env.PYTHON_BIN?.trim();
  if (envBin) {
    if (path.isAbsolute(envBin) || envBin.includes(path.sep) || envBin.includes('/')) {
      if (fs.existsSync(envBin)) return envBin;
    } else if (isRunnablePython(envBin)) {
      return envBin;
    }
  }

  const venvCandidates = [
    path.resolve(process.cwd(), '.venv', 'Scripts', 'python.exe'),
    path.resolve(process.cwd(), '.venv', 'bin', 'python'),
  ];
  for (const venvPath of venvCandidates) {
    if (fs.existsSync(venvPath)) return venvPath;
  }

  const systemCandidates = process.platform === 'win32' ? ['python3', 'python', 'py'] : ['python3', 'python'];
  for (const candidate of systemCandidates) {
    if (isRunnablePython(candidate)) return candidate;
  }

  return null;
}

let pyWorker: ChildProcessWithoutNullStreams | null = null;
let pyReqSeq = 1;
let pyHandledSinceSpawn = 0;
const MAX_PY_PENDING = 24;
const MAX_PY_REQS_PER_WORKER = 200;
const pyPending = new Map<
  number,
  { resolve: (val: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
>();

function rejectAllPending(reason: string): void {
  for (const [id, entry] of pyPending.entries()) {
    clearTimeout(entry.timer);
    entry.reject(new Error(reason));
    pyPending.delete(id);
  }
}

function ensurePythonWorker(): ChildProcessWithoutNullStreams | null {
  if (pyWorker && !pyWorker.killed) return pyWorker;
  const scriptPath = path.resolve(process.cwd(), 'server', 'yt_resolver.py');
  if (!fs.existsSync(scriptPath)) return null;

  const pythonBin = findPythonBin();
  if (!pythonBin) return null;

  let proc: ChildProcessWithoutNullStreams;
  try {
    proc = spawn(pythonBin, ['-u', scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch {
    return null;
  }

  const rl = readline.createInterface({ input: proc.stdout });

  rl.on('line', (line) => {
    try {
      const msg = JSON.parse(line) as { id?: number; ok?: boolean; data?: any };
      if (!msg.id) return;
      const entry = pyPending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pyPending.delete(msg.id);
      pyHandledSinceSpawn++;
      if (msg.ok) entry.resolve(msg.data);
      else entry.reject(new Error(msg.data?.error || 'Python resolver error'));
      if (pyHandledSinceSpawn >= MAX_PY_REQS_PER_WORKER && pyPending.size === 0 && pyWorker === proc) {
        pyWorker = null;
        try { proc.kill(); } catch {}
      }
    } catch {
      // ignore non-JSON log lines
    }
  });

  // Drain stderr without crashing so pipe buffers never stall the worker
  proc.stderr.on('data', () => {});
  proc.stderr.on('error', () => {});
  proc.stdin.on('error', () => {});

  proc.on('error', (err) => {
    if (pyWorker === proc) pyWorker = null;
    rl.close();
    rejectAllPending(`Python worker error: ${err.message}`);
  });

  proc.on('exit', () => {
    if (pyWorker === proc) pyWorker = null;
    rl.close();
    rejectAllPending('Python worker exited');
  });

  pyHandledSinceSpawn = 0;
  pyWorker = proc;
  return proc;
}

function callPythonWorker<T>(payload: Record<string, unknown>, timeoutMs = 9000): Promise<T> {
  if (pyPending.size >= MAX_PY_PENDING) {
    return Promise.reject(new Error('Python worker busy'));
  }
  const proc = ensurePythonWorker();
  if (!proc) return Promise.reject(new Error('Python worker unavailable'));

  const id = pyReqSeq++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pyPending.delete(id);
      reject(new Error('Python worker timeout'));
    }, timeoutMs);
    pyPending.set(id, { resolve, reject, timer });
    try {
      proc.stdin.write(JSON.stringify({ ...payload, id }) + '\n');
    } catch (err) {
      clearTimeout(timer);
      pyPending.delete(id);
      reject(err instanceof Error ? err : new Error('Failed to write to Python worker'));
    }
  });
}

// ---------------- Fallback Piped / Invidious / InnerTube ----------------
async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 4500): Promise<T> {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'User-Agent': 'SQUARE-Liquid-Glass/1.0',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Upgrades YouTube / Google thumbnail URLs to high-resolution variants without
 * introducing 404s on tracks that lack 1280px maxresdefault assets.
 */
export function upgradeYtThumbUrl(rawUrl?: string): string {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!url) return '';

  if (/(?:googleusercontent\.com|ggpht\.com)/i.test(url)) {
    return url.replace(/(?:=w\d+-h\d+|=s\d+)[^"'\s]*$/i, '=w1200-h1200-l90-rj');
  }

  if (/(?:i\.ytimg\.com|img\.youtube\.com)/i.test(url)) {
    return url.replace(/\/(?:mqdefault|default)\.(jpg|webp)(?:\?[^"'\s]*)?$/i, '/hqdefault.$1');
  }

  return url;
}

function upgradeWorkerTracks(tracks: YTMusicTrack[]): YTMusicTrack[] {
  return tracks.map((track) => ({
    ...track,
    cover: upgradeYtThumbUrl(track.cover) || `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`,
  }));
}

function normalizeTrack(
  videoId: string,
  title: string,
  artist: string,
  duration: number,
  thumbnail?: string
): YTMusicTrack {
  return {
    id: `yt-${videoId}`,
    videoId,
    title: title || 'Untitled Track',
    artist: artist || 'Unknown Artist',
    album: 'Music',
    cover: upgradeYtThumbUrl(thumbnail) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    audioUrl: `/api/music/yt-stream?id=${encodeURIComponent(videoId)}`,
    duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 200,
    source: 'ytmusic',
    genre: '',
  };
}

async function fetchInnerTubeVideoRenderers(searchQuery: string): Promise<any[]> {
  const htmlRes = await fetch(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery)}`,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(5000),
    }
  );
  const html = await htmlRes.text();
  const marker = 'var ytInitialData = ';
  const start = html.indexOf(marker);
  if (start === -1) return [];
  const end = html.indexOf(';</script>', start);
  if (end === -1) return [];
  const json = JSON.parse(html.slice(start + marker.length, end));
  const sections =
    json?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
  const renderers: any[] = [];

  for (const sec of sections) {
    const items = sec?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const vr = item?.videoRenderer;
      if (vr?.videoId) renderers.push(vr);
    }
  }
  return renderers;
}

async function searchInnerTubeFallback(query: string): Promise<YTMusicTrack[]> {
  const renderers = await fetchInnerTubeVideoRenderers(`${query} audio`);
  const tracks: YTMusicTrack[] = [];

  for (const vr of renderers) {
    const title = vr.title?.runs?.[0]?.text || 'Unknown Track';
    const artist = vr.ownerText?.runs?.[0]?.text || 'YouTube Music';
    const durText = vr.lengthText?.simpleText || '3:20';
    const parts = durText.split(':').map(Number);
    const secTotal =
      parts.length === 2
        ? parts[0] * 60 + parts[1]
        : parts.length === 3
        ? parts[0] * 3600 + parts[1] * 60 + parts[2]
        : 200;
    const thumb = vr.thumbnail?.thumbnails?.slice(-1)?.[0]?.url;
    tracks.push(normalizeTrack(vr.videoId, title, artist, secTotal, thumb));
    if (tracks.length >= 14) return tracks;
  }
  return tracks;
}

const COMPILATION_MIX_RE =
  /\b(?:full album|1 hour|2 hours|nonstop|mega ?mix|top hits 202\d|billboard.*(?:top 100|hot 100|top 50)|spotify playlist|playlist|mix)\b/i;

function filterSingleTracks(tracks: YTMusicTrack[]): YTMusicTrack[] {
  if (tracks.length === 0) return tracks;
  return tracks.filter(
    (t) => !(Number(t.duration) > 600 || COMPILATION_MIX_RE.test(String(t.title || '')))
  );
}

export async function searchYTMusic(query: string): Promise<YTMusicTrack[]> {
  const q = query.trim() || 'top pop hits';
  try {
    const pyRes = await callPythonWorker<{ tracks?: YTMusicTrack[] }>({ action: 'search', query: q }, 6000);
    if (pyRes.tracks && pyRes.tracks.length > 0) {
      const singles = filterSingleTracks(upgradeWorkerTracks(pyRes.tracks));
      recordYtTrackMeta(singles);
      if (singles.length > 0) return singles;
    }
  } catch {
    // fallback to InnerTube
  }
  try {
    const singles = filterSingleTracks(await searchInnerTubeFallback(q));
    recordYtTrackMeta(singles);
    return singles;
  } catch {
    return [];
  }
}

let trendingCache: { tracks: YTMusicTrack[]; expiresAt: number } | null = null;
const TRENDING_TTL = 15 * 60 * 1000; // 15 min

export async function getYTMusicTrending(): Promise<YTMusicTrack[]> {
  // Serve from in-memory cache if fresh
  if (trendingCache && Date.now() < trendingCache.expiresAt) {
    return trendingCache.tracks;
  }

  let chartSingles: YTMusicTrack[] = [];
  try {
    const pyRes = await callPythonWorker<{ tracks?: YTMusicTrack[] }>({ action: 'charts' }, 7000);
    if (pyRes.tracks && pyRes.tracks.length > 0) {
      chartSingles = filterSingleTracks(upgradeWorkerTracks(pyRes.tracks)).filter(
        (t) => Number(t.duration) <= 600
      );
      recordYtTrackMeta(chartSingles);
      if (chartSingles.length >= 4) {
        trendingCache = { tracks: chartSingles, expiresAt: Date.now() + TRENDING_TTL };
        return chartSingles;
      }
    }
  } catch {
    // fallback to search
  }

  const fallback = (await searchYTMusic('top global hits 2026')).filter(
    (t) => Number(t.duration) <= 600
  );

  const seenIds = new Set<string>();
  const combined: YTMusicTrack[] = [];
  for (const track of [...chartSingles, ...fallback]) {
    if (!track.videoId || seenIds.has(track.videoId)) continue;
    seenIds.add(track.videoId);
    combined.push(track);
  }

  if (combined.length > 0) {
    recordYtTrackMeta(combined);
    trendingCache = { tracks: combined, expiresAt: Date.now() + TRENDING_TTL };
  }
  return combined;
}

async function resolveViaPiped(
  videoId: string,
  kind: 'audio' | 'video'
): Promise<{ url: string; mime: string } | null> {
  try {
    return await Promise.any(
      PIPED_INSTANCES.map(async (base) => {
        const data = await fetchJson<{ audioStreams?: any[]; videoStreams?: any[] }>(
          `${base}/streams/${videoId}`,
          undefined,
          2500
        );
        if (kind === 'video') {
          const streams = (data.videoStreams || []).filter(
            (s) => s.url && !s.videoOnly && String(s.mimeType || '').includes('mp4')
          );
          if (streams.length === 0) throw new Error('No piped video streams');
          const under720 = streams.filter((s) => Number(s.height || 0) <= 720);
          const pool = under720.length > 0 ? under720 : streams;
          pool.sort(
            (a, b) =>
              Number(b.height || 0) - Number(a.height || 0) ||
              Number(b.bitrate || 0) - Number(a.bitrate || 0)
          );
          return { url: pool[0].url, mime: String(pool[0].mimeType || 'video/mp4').split(';')[0] };
        }
        const streams = (data.audioStreams || []).filter((s) => s.url);
        if (streams.length === 0) throw new Error('No piped audio streams');
        streams.sort((a, b) => Number(b.bitrate || 0) - Number(a.bitrate || 0));
        const best = streams.find((s) => String(s.mimeType || '').includes('mp4')) || streams[0];
        return { url: best.url, mime: best.mimeType || 'audio/mp4' };
      })
    );
  } catch {
    return null;
  }
}

async function resolveViaInvidious(
  videoId: string,
  kind: 'audio' | 'video'
): Promise<{ url: string; mime: string } | null> {
  try {
    return await Promise.any(
      INVIDIOUS_INSTANCES.map(async (base) => {
        const data = await fetchJson<{ adaptiveFormats?: any[]; formatStreams?: any[] }>(
          `${base}/api/v1/videos/${videoId}`,
          undefined,
          2500
        );
        if (kind === 'video') {
          const progressive = (data.formatStreams || []).filter(
            (f) => f.url && String(f.type || '').includes('video/mp4')
          );
          if (progressive.length === 0) throw new Error('No invidious video streams');
          const under720 = progressive.filter(
            (f) => Number.parseInt(String(f.resolution || '0'), 10) <= 720
          );
          const pool = under720.length > 0 ? under720 : progressive;
          pool.sort(
            (a, b) =>
              Number.parseInt(String(b.resolution || '0'), 10) -
              Number.parseInt(String(a.resolution || '0'), 10)
          );
          return { url: pool[0].url, mime: String(pool[0].type || 'video/mp4').split(';')[0] };
        }
        const audio = (data.adaptiveFormats || []).filter(
          (f) => f.url && String(f.type || '').startsWith('audio/')
        );
        if (audio.length === 0) throw new Error('No invidious audio streams');
        audio.sort((a, b) => Number(b.bitrate || 0) - Number(a.bitrate || 0));
        const best = audio.find((a) => String(a.type).includes('audio/mp4')) || audio[0];
        return { url: best.url, mime: String(best.type || 'audio/mp4').split(';')[0] };
      })
    );
  } catch {
    return null;
  }
}

async function resolveStreamByKind(
  videoId: string,
  kind: 'audio' | 'video'
): Promise<{ url: string; mime: string; ua?: string } | null> {
  const cache = kind === 'video' ? videoStreamCache : streamCache;
  const cached = getFreshStreamCache(cache, videoId);
  if (cached) return cached;

  // Fast-skip YouTube extraction while on cooldown (prevents multi-second hangs on cloud IPs)
  if (Date.now() < ytDirectBlockedUntil) {
    return null;
  }

  const action = kind === 'video' ? 'video_stream' : 'stream';
  const defaultMime = kind === 'video' ? 'video/mp4' : 'audio/mp4';

  // 1. Warm Python pytubefix (ANDROID_VR non-SABR) + yt-dlp (in-memory only, zero disk writes)
  try {
    const pyRes = await callPythonWorker<{ url?: string; mime?: string; ua?: string }>(
      { action, videoId },
      9000
    );
    if (pyRes.url) {
      ytDirectBlockedUntil = 0;
      const entry = {
        url: pyRes.url,
        mime: pyRes.mime || defaultMime,
        ua: pyRes.ua,
        expiresAt: Date.now() + 4 * 60 * 60 * 1000,
      };
      setBoundedCache(cache, MAX_STREAM_CACHE, videoId, entry);
      return { url: entry.url, mime: entry.mime, ua: entry.ua };
    }
  } catch {
    // fallback to Piped / Invidious
  }

  const resolved = await Promise.any([
    resolveViaPiped(videoId, kind).then((r) => {
      if (!r) throw new Error('piped empty');
      return r;
    }),
    resolveViaInvidious(videoId, kind).then((r) => {
      if (!r) throw new Error('invidious empty');
      return r;
    }),
  ]).catch(() => null);

  if (resolved) {
    ytDirectBlockedUntil = 0;
    setBoundedCache(cache, MAX_STREAM_CACHE, videoId, {
      ...resolved,
      expiresAt: Date.now() + 25 * 60 * 1000,
    });
    return resolved;
  }

  ytDirectBlockedUntil = Date.now() + YT_BLOCKED_COOLDOWN_MS;
  return null;
}

export async function resolveYTMusicStream(
  videoId: string
): Promise<{ url: string; mime: string; ua?: string } | null> {
  const cleanId = String(videoId || '').replace(/^yt-/, '').trim();
  if (!YT_VIDEO_ID_RE.test(cleanId)) return null;
  return resolveStreamByKind(cleanId, 'audio');
}

export async function resolveYTMusicVideoStream(
  videoId: string
): Promise<{ url: string; mime: string; ua?: string } | null> {
  const cleanId = String(videoId || '').replace(/^yt-/, '').trim();
  if (!YT_VIDEO_ID_RE.test(cleanId)) return null;
  return resolveStreamByKind(cleanId, 'video');
}

export async function prefetchYTMusicStream(videoId: string): Promise<boolean> {
  if (!YT_VIDEO_ID_RE.test(videoId)) return false;
  const resolved = await resolveYTMusicStream(videoId);
  return Boolean(resolved);
}

function parseTotalFromContentRange(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const m = /\/(\d+)$/.exec(contentRange.trim());
  return m ? Number.parseInt(m[1], 10) : null;
}

async function proxyYTStream(
  req: Request,
  res: Response,
  rawVideoId: string,
  kind: 'audio' | 'video'
): Promise<void> {
  const videoId = String(rawVideoId || '').replace(/^yt-/, '').trim();
  if (!YT_VIDEO_ID_RE.test(videoId)) {
    res.status(400).json({ error: 'Invalid YouTube video ID' });
    return;
  }

  const cache = kind === 'video' ? videoStreamCache : streamCache;
  const resolveStream = kind === 'video' ? resolveYTMusicVideoStream : resolveYTMusicStream;

  let resolved = await resolveStream(videoId);
  if (!resolved) {
    if (kind === 'audio') {
      const saavnEnc = await resolveSaavnEncForYouTube(videoId).catch(() => null);
      if (saavnEnc) {
        await proxySaavnStream(req, res, saavnEnc);
        return;
      }
    }
    res.status(502).json({ error: 'Could not resolve stream URL' });
    return;
  }

  const rangeHeader = req.headers.range;

  const fetchUpstream = async (range?: string): Promise<globalThis.Response> => {
    const doFetch = async (info: { url: string; mime: string; ua?: string }) => {
      const safeUrl = await assertSafePublicUrl(info.url);
      const headers: Record<string, string> = {
        'User-Agent': info.ua || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      };
      if (range) headers['Range'] = range;

      return fetchWithSafeRedirects(safeUrl.toString(), {
        headers,
      });
    };

    let upstream = await doFetch(resolved!);
    if (upstream.status === 403 || upstream.status === 410) {
      await upstream.body?.cancel().catch(() => {});
      cache.delete(videoId);
      const fresh = await resolveStream(videoId);
      if (fresh) {
        resolved = fresh;
        upstream = await doFetch(resolved);
      }
    }
    return upstream;
  };

  try {
    await assertSafePublicUrl(resolved.url);

    // HEAD request: probe byte range or fetch HEAD to return headers with total length
    if (req.method === 'HEAD') {
      const probe = await fetchUpstream(rangeHeader || 'bytes=0-0');
      const total = parseTotalFromContentRange(probe.headers.get('content-range')) || probe.headers.get('content-length');
      const probeOk = probe.ok || probe.status === 206;
      const probeStatus = probe.status || 502;
      const probeContentType = probe.headers.get('content-type') || resolved.mime;
      await probe.body?.cancel().catch(() => {});
      if (!probeOk) {
        cache.delete(videoId);
        if (kind === 'audio') {
          const saavnEnc = await resolveSaavnEncForYouTube(videoId).catch(() => null);
          if (saavnEnc) {
            await proxySaavnStream(req, res, saavnEnc);
            return;
          }
        }
        res.status(probeStatus).end();
        return;
      }
      res.status(200);
      res.setHeader('Content-Type', probeContentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Access-Control-Allow-Headers', 'Range, Accept-Encoding');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
      if (kind === 'audio' && req.query.download === '1') {
        const safeFilename = sanitizeAudioDownloadFilename(
          String(req.query.filename || ''),
          resolved.mime
        );
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
        res.setHeader('Cache-Control', 'no-store');
      }
      if (total) res.setHeader('Content-Length', String(total));
      res.end();
      return;
    }

    // Standard Range request: forward range directly to upstream (e.g. bytes=0- or bytes=2500000-)
    const upstream = await fetchUpstream(rangeHeader || 'bytes=0-');

    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => {});
      cache.delete(videoId);
      if (kind === 'audio') {
        const saavnEnc = await resolveSaavnEncForYouTube(videoId).catch(() => null);
        if (saavnEnc) {
          await proxySaavnStream(req, res, saavnEnc);
          return;
        }
      }
      res.status(upstream.status).end();
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || resolved.mime);
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Accept-Encoding');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
    if (kind === 'audio' && req.query.download === '1') {
      const safeFilename = sanitizeAudioDownloadFilename(
        String(req.query.filename || ''),
        resolved.mime
      );
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('Cache-Control', 'no-store');
    }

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

    try {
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
    cache.delete(videoId);
    if (!res.headersSent) {
      if (err instanceof SsrfBlockedError) {
        res.status(403).json({ error: 'Blocked upstream stream host' });
      } else if (err instanceof InvalidUrlError) {
        res.status(502).json({ error: 'Invalid upstream stream URL' });
      } else {
        res.status(502).end();
      }
    } else if (!res.destroyed) {
      res.destroy();
    }
  }
}

export async function resolveYtAudioTarget(
  rawVideoId: string
): Promise<
  | { mode: 'stream'; url: string; direct: boolean; meta: { title: string; artist: string } | null }
  | { mode: 'yt_iframe'; videoId: string; meta: { title: string; artist: string } | null }
  | null
> {
  const videoId = String(rawVideoId || '').replace(/^yt-/, '').trim();
  if (!YT_VIDEO_ID_RE.test(videoId)) return null;

  const meta = await resolveTrackMetaForVideo(videoId).catch(() => null);
  const direct = await resolveYTMusicStream(videoId).catch(() => null);
  if (direct?.url) {
    return {
      mode: 'stream',
      url: `/api/music/yt-stream?id=${encodeURIComponent(videoId)}`,
      direct: true,
      meta,
    };
  }

  const saavnEnc = await resolveSaavnEncForYouTube(videoId).catch(() => null);
  if (saavnEnc) {
    return {
      mode: 'stream',
      url: `/api/music/saavn-stream?enc=${encodeURIComponent(saavnEnc)}`,
      direct: false,
      meta,
    };
  }

  return {
    mode: 'yt_iframe',
    videoId,
    meta,
  };
}

export async function proxyYTAudioStream(req: Request, res: Response, rawVideoId: string): Promise<void> {
  return proxyYTStream(req, res, rawVideoId, 'audio');
}

export async function proxyYTVideoStream(req: Request, res: Response, rawVideoId: string): Promise<void> {
  return proxyYTStream(req, res, rawVideoId, 'video');
}

const TRAILING_VIDEO_NOISE_RE =
  /(?:\s*-\s*Topic|\s*(?:[-–—|]\s*)?\b(?:(?:HQ|HD|4K)\s*Audio|Official\s+(?:Audio|Video|Music\s+Video)|Lyric(?:s)?\s*(?:Video)?)\b)\s*$/i;

const GENERIC_VIDEO_UPLOADERS = new Set([
  'hypemusic',
  'music audio',
  'musicklife',
  'unknown artist',
  'youtube',
  'youtube music',
]);

function cleanVideoSearchField(raw: string): string {
  let stripped = String(raw || '')
    .replace(/\((?:feat|ft)\.?\s+[^)]*\)/gi, ' ')
    .replace(/\[(?:feat|ft)\.?\s+[^\]]*\]/gi, ' ')
    .replace(/\((?:official|lyric|audio|visualizer)[^)]*\)/gi, ' ')
    .replace(/\[(?:official|lyric|audio|visualizer)[^\]]*\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  while (TRAILING_VIDEO_NOISE_RE.test(stripped)) {
    const next = stripped.replace(TRAILING_VIDEO_NOISE_RE, '').trim();
    if (next === stripped) break;
    stripped = next;
  }

  return stripped || String(raw || '').trim();
}

const SPAM_VIDEO_CHANNELS = new Set([
  'hypemusic',
  'music audio',
  'musicklife',
  'beatstream',
  'covers culture',
  'karaoke all keys',
  'lyrics hub',
  'audio hub',
  'top lyrics',
  'vibe music',
  'syrebralvibes',
]);

function normalizeVideoToken(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreOfficialVideoCandidate(
  title: string,
  channel: string,
  idx: number,
  variant: MusicVideoVariant = 'official',
  expectedArtist = '',
  expectedTitle = ''
): number {
  const tLow = title.toLowerCase();
  const chLow = channel.toLowerCase();
  const normCh = normalizeVideoToken(channel);
  const normTitle = normalizeVideoToken(title);
  const normArtist = normalizeVideoToken(expectedArtist);
  const normExpectedTitle = normalizeVideoToken(expectedTitle);
  let score = Math.max(0, 10 - idx);

  if (normExpectedTitle) {
    const titleWords = normExpectedTitle.split(' ').filter((w) => w.length >= 2);
    const matchesPhrase = normTitle.includes(normExpectedTitle);
    const matchedWords = titleWords.filter((w) => normTitle.includes(w));
    if (matchesPhrase) {
      score += 90;
    } else if (titleWords.length > 0 && matchedWords.length >= Math.ceil(titleWords.length * 0.7)) {
      score += 55;
    } else if (matchedWords.length === 0) {
      score -= 130;
    }
  }

  const artistCompact = normArtist.replace(/\s+/g, '');
  const chCompact = normCh.replace(/\s+/g, '');
  const artistMatchedInChannel = Boolean(
    normArtist &&
      normArtist.length >= 2 &&
      !GENERIC_VIDEO_UPLOADERS.has(normArtist) &&
      (chCompact.includes(artistCompact) ||
        normArtist
          .split(' ')
          .filter((w) => w.length >= 3)
          .some((w) => normCh.includes(w)))
  );

  if (SPAM_VIDEO_CHANNELS.has(normCh) || /\b(?:karaoke|covers?\s*culture|beatstream)\b/i.test(chLow)) {
    score -= 70;
  }

  if (variant === 'lyric') {
    if (tLow.includes('official lyric video') || tLow.includes('official lyrics video')) score += 60;
    else if (tLow.includes('lyric video') || tLow.includes('lyrics video')) score += 48;
    else if (tLow.includes('with lyrics')) score += 32;
    else if (tLow.includes('lyric')) score += 22;

    if (artistMatchedInChannel) score += 35;
    if (chLow.includes('vevo') || chLow.includes('official')) score += 12;

    for (const penalty of ['reaction', 'karaoke', '8d audio', 'slowed', 'reverb', 'nightcore']) {
      if (tLow.includes(penalty)) score -= 45;
    }
    if (/\b(?:cover|live)\b/.test(tLow)) score -= 45;

    if (tLow.includes('official music video') && !tLow.includes('lyric')) {
      score -= 25;
    }

    return score;
  }

  if (tLow.includes('official music video')) score += 50;
  else if (tLow.includes('official video')) score += 35;
  else if (tLow.includes('music video')) score += 20;
  else if (tLow.includes('official')) score += 10;

  if (artistMatchedInChannel) score += 55;
  if (chLow.includes('vevo') || chLow.includes('official')) score += 25;
  if (artistMatchedInChannel && (chLow.includes('vevo') || chLow.includes('official'))) score += 20;
  if (chLow.includes('- topic')) score -= 18;
  if (normArtist && !artistMatchedInChannel && !chLow.includes('vevo')) score -= 25;

  // Penalize award-show medleys and live concert performances vs official studio music videos
  if (/\b(?:live\s+(?:from|at|on)|vma|vmas|grammy|brit\s+awards|coachella|snl|tiny\s+desk|medley|mashup|bbc\s+radio)\b/i.test(tLow)) {
    score -= 75;
  }
  if (title.includes('/')) {
    score -= 20;
  }

  for (const penalty of ['reaction', 'cover', 'karaoke', '8d audio', 'slowed', 'reverb', 'sped up', 'nightcore', 'live performance']) {
    if (tLow.includes(penalty)) score -= 50;
  }

  return score;
}

function buildOfficialVideoResult(
  videoId: string,
  title: string,
  channel: string,
  thumbnail?: string
): OfficialMusicVideo | null {
  const cleanId = String(videoId || '').replace(/^yt-/, '').trim();
  if (!YT_VIDEO_ID_RE.test(cleanId)) return null;
  const encodedId = encodeURIComponent(cleanId);
  return {
    videoId: cleanId,
    title: title.trim() || 'Official Music Video',
    channel: channel.trim() || 'YouTube',
    thumbnail: upgradeYtThumbUrl(thumbnail) || `https://i.ytimg.com/vi/${cleanId}/hqdefault.jpg`,
    streamUrl: `/api/music/yt-video-stream?id=${encodedId}`,
    embedUrl:
      `https://www.youtube.com/embed/${encodedId}` +
      '?autoplay=1&mute=1&controls=0&rel=0&modestbranding=1&playsinline=1&enablejsapi=1',
  };
}

async function searchInnerTubeOfficialVideo(
  title: string,
  artist: string,
  variant: MusicVideoVariant = 'official'
): Promise<OfficialMusicVideo | null> {
  const suffix = variant === 'lyric' ? 'lyrics video' : 'official music video';
  const query = `${title} ${artist} ${suffix}`.replace(/\s+/g, ' ').trim();
  if (!query) return null;
  const renderers = await fetchInnerTubeVideoRenderers(query);
  let best: OfficialMusicVideo | null = null;
  let bestScore = -1e9;

  for (let i = 0; i < Math.min(renderers.length, 8); i++) {
    const vr = renderers[i];
    const vid = String(vr?.videoId || '').trim();
    if (!YT_VIDEO_ID_RE.test(vid)) continue;
    const vrTitle =
      vr.title?.runs?.[0]?.text || (variant === 'lyric' ? 'Lyric Video' : 'Official Music Video');
    if (variant === 'lyric' && !vrTitle.toLowerCase().includes('lyric')) continue;
    const vrChannel = vr.ownerText?.runs?.[0]?.text || 'YouTube';
    const vrThumb = vr.thumbnail?.thumbnails?.slice(-1)?.[0]?.url;
    const score = scoreOfficialVideoCandidate(vrTitle, vrChannel, i, variant, artist, title);
    if (variant === 'lyric' && score <= 0) continue;
    if (score > bestScore) {
      const candidate = buildOfficialVideoResult(vid, vrTitle, vrChannel, vrThumb);
      if (candidate) {
        bestScore = score;
        best = candidate;
      }
    }
  }
  return best;
}

export async function searchOfficialMusicVideo(params: {
  title: string;
  artist: string;
  trackId?: string;
  variant?: MusicVideoVariant;
}): Promise<OfficialMusicVideo | null> {
  const variant: MusicVideoVariant = params.variant === 'lyric' ? 'lyric' : 'official';
  const cleanTitle = cleanVideoSearchField(params.title || '');
  const cleanArtist = cleanVideoSearchField(params.artist || '');
  const cacheKey = `${variant}|${cleanTitle.toLowerCase()}|${cleanArtist.toLowerCase()}`;

  if (cleanTitle || cleanArtist) {
    const cached = videoSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      videoSearchCache.delete(cacheKey);
      videoSearchCache.set(cacheKey, cached);
      return isYtStreamDegraded() ? { ...cached.value, streamUrl: '' } : cached.value;
    }
  }

  let resolved: OfficialMusicVideo | null = null;
  const artistLow = cleanArtist.toLowerCase();
  const hasArtistTitlePrefix = /\s[-–—]\s/.test(cleanTitle);
  const titlePrefix = hasArtistTitlePrefix
    ? cleanTitle.split(/\s[-–—]\s/)[0].trim().toLowerCase()
    : '';
  const omitArtistInQuery =
    !artistLow ||
    GENERIC_VIDEO_UPLOADERS.has(artistLow) ||
    (hasArtistTitlePrefix && !titlePrefix.includes(artistLow));
  const effectiveArtist = omitArtistInQuery ? '' : cleanArtist;
  const searchQuery = omitArtistInQuery ? cleanTitle : `${cleanTitle} ${cleanArtist}`.trim();

  if (searchQuery) {
    try {
      const pyRes = await callPythonWorker<{
        videoId?: string;
        title?: string;
        channel?: string;
        thumbnail?: string;
      }>(
        {
          action: 'video_search',
          query: searchQuery,
          variant,
          artist: effectiveArtist,
          title: cleanTitle,
        },
        8000
      );
      if (pyRes?.videoId) {
        resolved = buildOfficialVideoResult(
          pyRes.videoId,
          pyRes.title || cleanTitle,
          pyRes.channel || cleanArtist,
          pyRes.thumbnail
        );
      }
    } catch {
      // fallback to InnerTube HTML search
    }

    if (!resolved) {
      try {
        resolved = await searchInnerTubeOfficialVideo(cleanTitle, effectiveArtist, variant);
      } catch {
        // fallback to existing trackId
      }
    }
  }

  if (!resolved && variant !== 'lyric' && params.trackId) {
    const match = TRACK_YT_ID_RE.exec(String(params.trackId).trim());
    if (match) {
      resolved = buildOfficialVideoResult(
        match[1],
        cleanTitle || params.title || 'Music Video',
        cleanArtist || params.artist || 'YouTube'
      );
    }
  }

  if (resolved && (cleanTitle || cleanArtist)) {
    setBoundedCache(videoSearchCache, MAX_VIDEO_SEARCH_CACHE, cacheKey, {
      value: resolved,
      expiresAt: Date.now() + VIDEO_SEARCH_TTL_MS,
    });
  }

  if (resolved && isYtStreamDegraded()) {
    return { ...resolved, streamUrl: '' };
  }

  return resolved;
}
