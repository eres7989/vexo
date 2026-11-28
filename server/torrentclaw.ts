import crypto from 'node:crypto';
import type {
  CinemaItem,
  CinemaSeasonInfo,
  TorrentRelease,
  VideoEpisode,
} from '../src/types/media.js';
import { fetchWithSafeRedirectsDetailed, SsrfBlockedError } from './netGuard.js';

const TORRENTCLAW_ORIGIN = 'https://torrentclaw.com';
const CINEMETA_ORIGIN = 'https://v3-cinemeta.strem.io';
export const TORRENTCLAW_REGISTER_URL = 'https://torrentclaw.com/register';

const USER_AGENT = 'SQUARE-Media-Hub/1.0';
const REQUEST_TIMEOUT_MS = 8000;
const CINEMETA_TIMEOUT_MS = 6000;

const CATALOG_TTL_MS = 15 * 60 * 1000; // 15 minutes
const TORRENTS_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_CACHE_ENTRIES = 100;
const MAX_TORRENT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export const INFO_HASH_RE = /^[a-f0-9]{40}$/i;
const IMDB_ID_RE = /^tt\d{5,10}$/i;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class BoundedTtlCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = MAX_CACHE_ENTRIES
  ) {}

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    // Refresh recency for LRU-like eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

export interface TorrentClawSearchResponse {
  total?: number;
  page?: number;
  pageSize?: number;
  _notice?: string;
  results?: TorrentClawMediaRecord[];
}

export interface TorrentClawMediaRecord {
  id: number;
  imdbId?: string | null;
  tmdbId?: number | null;
  contentType?: string | null;
  title?: string | null;
  titleOriginal?: string | null;
  year?: number | null;
  overview?: string | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  genres?: string[] | null;
  rating?: string | null;
  ratingImdb?: string | null;
  ratingTmdb?: string | null;
  hasTorrents?: boolean;
  seasons?: Array<{
    season?: number;
    episodeCount?: number;
    posterUrl?: string | null;
  }> | null;
  torrents?: TorrentClawRawTorrent[] | null;
}

interface TorrentClawTrendingResponse {
  items?: Array<{
    id: number;
    title?: string | null;
    year?: number | null;
    contentType?: string | null;
    posterUrl?: string | null;
    rating?: string | null;
    ratingImdb?: string | null;
    ratingTmdb?: string | null;
    overview?: string | null;
    maxSeeders?: number | null;
  }>;
}

interface TorrentClawRawTorrent {
  rawTitle?: string | null;
  infoHash?: string | null;
  magnet?: string | null;
  quality?: string | null;
  codec?: string | null;
  sourceType?: string | null;
  hdrType?: string | null;
  sizeBytes?: number | null;
  seeders?: number | null;
  leechers?: number | null;
  source?: string | null;
  qualityScore?: number | null;
  languages?: string[] | null;
  audioCodec?: string | null;
  audioChannels?: number | null;
  audioTracks?: Array<{
    lang?: string | null;
    codec?: string | null;
    channels?: number | null;
  }> | null;
  subtitleLanguages?: string[] | null;
  subtitleTracks?: Array<{ lang?: string | null }> | null;
  videoInfo?: { hdr?: string | null; codec?: string | null; bitDepth?: number | null } | null;
  scanStatus?: string | null;
  threatLevel?: string | null;
  verified?: boolean | null;
  releaseGroup?: string | null;
  season?: number | null;
  episode?: number | null;
  packEpisodes?: number[] | string | null;
}

interface StremioStreamEntry {
  name?: string;
  title?: string;
  infoHash?: string;
  sources?: string[];
  behaviorHints?: {
    tcAction?: string;
    tcSource?: string;
    filename?: string;
    videoSize?: number;
    notWebReady?: boolean;
  };
}

interface StremioStreamsResponse {
  streams?: StremioStreamEntry[];
}

export interface CinemaTorrentsResponse {
  imdbId: string | null;
  tmdbId: number | null;
  title: string;
  type: 'movie' | 'tv';
  season: number | null;
  episode: number | null;
  hasApiKey: boolean;
  torrentDownloadRequiresKey: boolean;
  notice: string | null;
  releases: TorrentRelease[];
}

export type TorrentFileDownloadResult =
  | {
      ok: true;
      buffer: Buffer;
      filename: string;
      contentType: 'application/x-bittorrent';
    }
  | {
      ok: false;
      status: 400 | 401 | 404 | 502;
      error: string;
      requiresApiKey?: boolean;
      registerUrl?: string;
    };

const tvCatalogCache = new BoundedTtlCache<CinemaItem[]>(CATALOG_TTL_MS);
const movieFallbackCache = new BoundedTtlCache<CinemaItem[]>(CATALOG_TTL_MS);
const seasonsCache = new BoundedTtlCache<{
  imdbId: string | null;
  tmdbId: number | null;
  seasons: CinemaSeasonInfo[];
}>(CATALOG_TTL_MS);
const imdbResolveCache = new BoundedTtlCache<string | null>(CATALOG_TTL_MS);
const torrentsCache = new BoundedTtlCache<CinemaTorrentsResponse>(TORRENTS_TTL_MS);

const SAFE_API_KEY_RE = /^[\x21-\x7e]{1,256}$/;

function sanitizeApiKey(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_API_KEY_RE.test(trimmed)) return '';
  return trimmed;
}

/**
 * Resolves and sanitizes the TorrentClaw API key, preferring an explicit
 * request key and falling back to `process.env.TORRENTCLAW_API_KEY`.
 */
export function resolveApiKey(requestKey?: string): string {
  return sanitizeApiKey(requestKey) || sanitizeApiKey(process.env.TORRENTCLAW_API_KEY);
}

function getCacheKeyScope(apiKey: string): string {
  if (!apiKey) return 'anon';
  return `key:${crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16)}`;
}

export function isValidInfoHash(hash: unknown): hash is string {
  return typeof hash === 'string' && INFO_HASH_RE.test(hash.trim());
}

/**
 * Formats byte counts into human-readable labels such as `1.9 GB` or `640 MB`.
 */
export function formatBytes(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / 1024 ** idx;
  if (idx === 0) return `${Math.round(val)} B`;
  if (idx === 1 && val >= 10) return `${Math.round(val)} KB`;
  return `${val.toFixed(1).replace(/\.0$/, '')} ${units[idx]}`;
}

function parseSizeLabelToBytes(label?: string | null): number | null {
  if (!label) return null;
  const match = label.trim().match(/^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|TB)$/i);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num < 0) return null;
  const unit = match[2].toUpperCase();
  const multipliers: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4,
  };
  return Math.round(num * (multipliers[unit] || 1));
}

function extractTrackers(sources?: unknown): string[] {
  if (!Array.isArray(sources)) return [];
  const seen = new Set<string>();
  const trackers: string[] = [];

  for (const raw of sources) {
    if (typeof raw !== 'string') continue;
    let candidate = raw.trim();
    if (!candidate || /^dht:/i.test(candidate)) continue;
    if (/^tracker:/i.test(candidate)) {
      candidate = candidate.slice('tracker:'.length).trim();
    }
    if (!/^(?:udp|https):\/\//i.test(candidate)) continue;
    if (/[\s\r\n]/.test(candidate)) continue;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'udp:' && parsed.protocol !== 'https:') continue;
    } catch {
      continue;
    }
    if (!seen.has(candidate)) {
      seen.add(candidate);
      trackers.push(candidate);
      if (trackers.length >= 12) break;
    }
  }
  return trackers;
}

/**
 * Constructs a magnet URI from a 40-hex BitTorrent v1 infoHash, title, and up to 12 trackers.
 */
export function buildMagnetUrl(
  infoHash: string,
  rawTitle: string,
  trackers?: string[]
): string {
  const cleanHash = infoHash.trim().toLowerCase();
  if (!INFO_HASH_RE.test(cleanHash)) {
    throw new Error('Invalid infoHash for magnet URL');
  }
  const dn = encodeURIComponent((rawTitle || cleanHash).trim());
  const cleanTrackers = extractTrackers(trackers);
  const trackerParams = cleanTrackers.map((tr) => `&tr=${encodeURIComponent(tr)}`).join('');
  return `magnet:?xt=urn:btih:${cleanHash}&dn=${dn}${trackerParams}`;
}

async function fetchOriginJson<T>(
  origin: string,
  pathAndQuery: string,
  options: { apiKey?: string; timeoutMs?: number } = {}
): Promise<T | null> {
  const target = new URL(pathAndQuery, origin);
  if (target.origin !== origin || target.protocol !== 'https:') {
    throw new SsrfBlockedError(`Refused unexpected origin: ${target.origin}`);
  }

  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
  };
  if (options.apiKey && origin === TORRENTCLAW_ORIGIN) {
    headers.Authorization = `Bearer ${options.apiKey}`;
  }

  const { response } = await fetchWithSafeRedirectsDetailed(
    target.toString(),
    {
      headers,
      signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
    },
    3,
    (parsed) => {
      if (parsed.origin !== origin || parsed.protocol !== 'https:') {
        throw new SsrfBlockedError(`Blocked redirect outside ${origin}`);
      }
    }
  );

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return null;
  }

  return (await response.json()) as T;
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeSeasons(
  seasons?: TorrentClawMediaRecord['seasons']
): CinemaSeasonInfo[] | undefined {
  if (!Array.isArray(seasons) || seasons.length === 0) return undefined;
  const cleaned: CinemaSeasonInfo[] = [];
  for (const s of seasons) {
    const seasonNum = Number(s?.season);
    const episodeCount = Number(s?.episodeCount);
    if (!Number.isInteger(seasonNum) || seasonNum <= 0) continue;
    if (!Number.isInteger(episodeCount) || episodeCount <= 0) continue;
    cleaned.push({
      season: seasonNum,
      episodeCount,
      posterUrl: typeof s?.posterUrl === 'string' && s.posterUrl ? s.posterUrl : undefined,
    });
  }
  if (cleaned.length === 0) return undefined;
  cleaned.sort((a, b) => a.season - b.season);
  return cleaned;
}

function buildInitialSeasonEpisodes(
  itemId: string,
  seasons?: CinemaSeasonInfo[],
  bannerOrPoster?: string
): VideoEpisode[] | undefined {
  const firstSeason = seasons?.find((s) => s.season === 1) || seasons?.[0];
  if (!firstSeason || firstSeason.episodeCount <= 0) return undefined;
  const count = Math.min(firstSeason.episodeCount, 100);
  const episodes: VideoEpisode[] = [];
  for (let ep = 1; ep <= count; ep++) {
    episodes.push({
      id: `${itemId}-s${firstSeason.season}-e${ep}`,
      number: ep,
      title: `Episode ${ep}`,
      thumbnail: firstSeason.posterUrl || bannerOrPoster,
    });
  }
  return episodes;
}

function mapShowRecordToCinemaItem(show: TorrentClawMediaRecord): CinemaItem {
  const tmdbId =
    typeof show.tmdbId === 'number' && Number.isFinite(show.tmdbId) && show.tmdbId > 0
      ? show.tmdbId
      : undefined;
  const imdbId =
    typeof show.imdbId === 'string' && IMDB_ID_RE.test(show.imdbId.trim())
      ? show.imdbId.trim()
      : undefined;
  const id = tmdbId ? `tmdb-tv-${tmdbId}` : `tc-show-${show.id}`;
  const title = (show.title || show.titleOriginal || 'TV Series').trim();
  const year =
    typeof show.year === 'number' && Number.isFinite(show.year) && show.year > 1800
      ? show.year
      : undefined;
  const rawRating = show.rating || show.ratingImdb || show.ratingTmdb;
  const rating = rawRating ? `${rawRating} ★` : 'HD';
  const seasons = normalizeSeasons(show.seasons);
  const poster =
    typeof show.posterUrl === 'string' && show.posterUrl
      ? show.posterUrl
      : '/covers/cover-fallback.svg';
  const banner =
    typeof show.backdropUrl === 'string' && show.backdropUrl
      ? show.backdropUrl
      : typeof show.posterUrl === 'string' && show.posterUrl
      ? show.posterUrl
      : '';
  const seasonLabel =
    seasons && seasons.length > 0
      ? `${seasons.length} Season${seasons.length > 1 ? 's' : ''}`
      : 'TV Series';
  const subtitle = `${year ? `${year} • ` : ''}${rating} • ${seasonLabel}`;
  const genres =
    Array.isArray(show.genres) && show.genres.length > 0
      ? show.genres.slice(0, 3)
      : ['TV Series'];

  return {
    id,
    kind: 'movie',
    mediaType: 'tv',
    tmdbId,
    imdbId,
    title,
    subtitle,
    poster,
    banner,
    year,
    rating,
    genres,
    description:
      typeof show.overview === 'string' && show.overview.trim()
        ? show.overview.trim()
        : 'Streamable directly in Liquid Glass Cinema.',
    seasons,
    episodes: buildInitialSeasonEpisodes(id, seasons, banner || poster),
    hasTorrents: typeof show.hasTorrents === 'boolean' ? show.hasTorrents : true,
    source: 'tmdb',
  };
}

function mapCinemetaSeriesToCinemaItem(m: any): CinemaItem {
  const tmdbId = m.moviedb_id ? Number(m.moviedb_id) : undefined;
  const imdbId =
    typeof m.id === 'string' && IMDB_ID_RE.test(m.id)
      ? m.id
      : typeof m.imdb_id === 'string' && IMDB_ID_RE.test(m.imdb_id)
      ? m.imdb_id
      : undefined;
  const id = tmdbId && Number.isFinite(tmdbId) ? `tmdb-tv-${tmdbId}` : `imdb-${m.id}`;
  const yearStr = String(m.year || m.releaseInfo || '').slice(0, 4);
  const yearNum = yearStr ? Number(yearStr) : undefined;
  const year = yearNum && Number.isFinite(yearNum) ? yearNum : undefined;
  const rating = m.imdbRating ? `${m.imdbRating} ★` : 'HD';
  const poster = String(m.poster || '/covers/cover-fallback.svg')
    .replace('/poster/small/', '/poster/large/')
    .replace('/poster/medium/', '/poster/large/');
  const banner = String(m.background || poster)
    .replace('/background/small/', '/background/large/')
    .replace('/background/medium/', '/background/large/');
  const trailerYoutubeId =
    Array.isArray(m.trailers) && m.trailers[0]?.source
      ? String(m.trailers[0].source)
      : undefined;

  let seasons: CinemaSeasonInfo[] | undefined;
  if (Array.isArray(m.videos) && m.videos.length > 0) {
    const counts = new Map<number, number>();
    for (const v of m.videos) {
      const sNum = Number(v?.season);
      if (Number.isInteger(sNum) && sNum > 0) {
        counts.set(sNum, (counts.get(sNum) || 0) + 1);
      }
    }
    if (counts.size > 0) {
      seasons = Array.from(counts.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([season, episodeCount]) => ({ season, episodeCount }));
    }
  }

  return {
    id,
    kind: 'movie',
    mediaType: 'tv',
    tmdbId: tmdbId && Number.isFinite(tmdbId) ? tmdbId : undefined,
    imdbId,
    title: m.name || 'TV Series',
    subtitle: `${year ? `${year} • ` : ''}${rating} • ${
      seasons && seasons.length > 0
        ? `${seasons.length} Season${seasons.length > 1 ? 's' : ''}`
        : 'TV Series'
    }`,
    poster,
    banner,
    year,
    rating,
    genres:
      Array.isArray(m.genres) && m.genres.length > 0
        ? m.genres.slice(0, 3)
        : Array.isArray(m.genre) && m.genre.length > 0
        ? m.genre.slice(0, 3)
        : ['TV Series'],
    description:
      typeof m.description === 'string' && m.description
        ? m.description
        : 'Streamable directly in Liquid Glass Cinema.',
    trailerYoutubeId,
    durationLabel: typeof m.runtime === 'string' ? m.runtime : undefined,
    seasons,
    episodes: buildInitialSeasonEpisodes(id, seasons, banner || poster),
    hasTorrents: true,
    source: 'tmdb',
  };
}

/**
 * Fetches trending, genre-filtered, or searched TV Series from TorrentClaw with
 * automatic fallback to Stremio Cinemeta.
 */
export async function getTvSeriesCatalog(params: {
  q?: string;
  genre?: string;
  apiKey?: string;
}): Promise<CinemaItem[]> {
  const q = (params.q || '').trim();
  const genre = (params.genre || '').trim();
  const key = resolveApiKey(params.apiKey);
  const cacheKey = `tv|${q.toLowerCase()}|${genre.toLowerCase()}|${getCacheKeyScope(key)}`;

  const cached = tvCatalogCache.get(cacheKey);
  if (cached) return cached;

  let items: CinemaItem[] = [];

  try {
    if (q) {
      const searchRes = await fetchOriginJson<TorrentClawSearchResponse>(
        TORRENTCLAW_ORIGIN,
        `/api/v1/search?q=${encodeURIComponent(q)}&type=show&include=seasons&limit=24`,
        { apiKey: key }
      );
      items = (searchRes?.results || [])
        .filter((r) => Boolean(r.posterUrl))
        .map(mapShowRecordToCinemaItem);
    } else if (genre) {
      const genreRes = await fetchOriginJson<TorrentClawSearchResponse>(
        TORRENTCLAW_ORIGIN,
        `/api/v1/search?type=show&genre=${encodeURIComponent(genre)}&include=seasons&limit=24`,
        { apiKey: key }
      );
      items = (genreRes?.results || [])
        .filter((r) => Boolean(r.posterUrl))
        .map(mapShowRecordToCinemaItem);
    } else {
      const [trendingRes, popularRes] = await Promise.allSettled([
        fetchOriginJson<TorrentClawTrendingResponse>(
          TORRENTCLAW_ORIGIN,
          '/api/v1/trending?period=weekly',
          { apiKey: key }
        ),
        fetchOriginJson<TorrentClawSearchResponse>(
          TORRENTCLAW_ORIGIN,
          '/api/v1/search?type=show&votes_min=1000&include=seasons&limit=24',
          { apiKey: key }
        ),
      ]);

      const popularResults =
        popularRes.status === 'fulfilled' ? popularRes.value?.results || [] : [];
      const popularById = new Map<number, TorrentClawMediaRecord>();
      const popularByTitle = new Map<string, TorrentClawMediaRecord>();
      for (const show of popularResults) {
        popularById.set(show.id, show);
        if (show.title) {
          popularByTitle.set(`${normalizeTitleKey(show.title)}|${show.year || ''}`, show);
        }
      }

      const combined: CinemaItem[] = [];
      const seenKeys = new Set<string>();

      const addRecord = (record: TorrentClawMediaRecord) => {
        if (!record.posterUrl || !record.title) return;
        const dedupeKey = record.imdbId
          ? `imdb:${record.imdbId}`
          : record.tmdbId
          ? `tmdb:${record.tmdbId}`
          : `title:${normalizeTitleKey(record.title)}|${record.year || ''}`;
        if (seenKeys.has(dedupeKey)) return;
        seenKeys.add(dedupeKey);
        combined.push(mapShowRecordToCinemaItem(record));
      };

      if (trendingRes.status === 'fulfilled' && trendingRes.value?.items) {
        const trendingShows = trendingRes.value.items.filter(
          (item) => item.contentType === 'show' && Boolean(item.posterUrl && item.title)
        );
        for (const tItem of trendingShows) {
          const enriched =
            popularById.get(tItem.id) ||
            (tItem.title
              ? popularByTitle.get(`${normalizeTitleKey(tItem.title)}|${tItem.year || ''}`)
              : undefined);
          if (enriched) {
            addRecord(enriched);
          } else if (tItem.overview || tItem.rating || tItem.ratingImdb) {
            addRecord({
              id: tItem.id,
              title: tItem.title,
              year: tItem.year,
              contentType: 'show',
              posterUrl: tItem.posterUrl,
              rating: tItem.rating,
              ratingImdb: tItem.ratingImdb,
              ratingTmdb: tItem.ratingTmdb,
              overview: tItem.overview,
              hasTorrents: true,
            });
          }
        }
      }

      for (const pop of popularResults) {
        addRecord(pop);
      }

      items = combined.slice(0, 24);
    }
  } catch {
    items = [];
  }

  // Fallback to Stremio Cinemeta if TorrentClaw failed or returned nothing
  if (items.length === 0) {
    try {
      const path = q
        ? `/catalog/series/top/search=${encodeURIComponent(q)}.json`
        : genre
        ? `/catalog/series/top/genre=${encodeURIComponent(genre)}.json`
        : '/catalog/series/top.json';
      const cjson = await fetchOriginJson<{ metas?: any[] }>(CINEMETA_ORIGIN, path, {
        timeoutMs: CINEMETA_TIMEOUT_MS,
      });
      const metas = (cjson?.metas || []).filter((m) => Boolean(m?.poster && m?.id));
      items = metas.slice(0, 24).map(mapCinemetaSeriesToCinemaItem);
    } catch {
      items = [];
    }
  }

  if (items.length > 0) {
    tvCatalogCache.set(cacheKey, items);
  }
  return items;
}

/**
 * Fallback movie catalog using TorrentClaw when Cinemeta is unavailable.
 */
export async function getMovieCatalogFallback(params: {
  q?: string;
  apiKey?: string;
}): Promise<CinemaItem[]> {
  const q = (params.q || '').trim();
  const key = resolveApiKey(params.apiKey);
  const cacheKey = `movie-fb|${q.toLowerCase()}|${getCacheKeyScope(key)}`;
  const cached = movieFallbackCache.get(cacheKey);
  if (cached) return cached;

  try {
    const path = q
      ? `/api/v1/search?q=${encodeURIComponent(q)}&type=movie&limit=24`
      : '/api/v1/search?type=movie&votes_min=10000&limit=24';
    const json = await fetchOriginJson<TorrentClawSearchResponse>(TORRENTCLAW_ORIGIN, path, {
      apiKey: key,
    });
    const items: CinemaItem[] = (json?.results || [])
      .filter((m) => Boolean(m.posterUrl && m.title))
      .slice(0, 24)
      .map((m) => {
        const tmdbId =
          typeof m.tmdbId === 'number' && Number.isFinite(m.tmdbId) ? m.tmdbId : undefined;
        const imdbId =
          typeof m.imdbId === 'string' && IMDB_ID_RE.test(m.imdbId) ? m.imdbId : undefined;
        const rating = m.rating || m.ratingImdb ? `${m.rating || m.ratingImdb} ★` : 'HD';
        const year = typeof m.year === 'number' ? m.year : undefined;
        return {
          id: tmdbId ? `tmdb-${tmdbId}` : imdbId ? `imdb-${imdbId}` : `tc-movie-${m.id}`,
          tmdbId,
          imdbId,
          kind: 'movie',
          mediaType: 'movie',
          title: m.title || 'Movie',
          subtitle: `${year ? `${year} • ` : ''}${rating} • HD Stream`,
          poster: m.posterUrl || '/covers/cover-fallback.svg',
          banner: m.backdropUrl || m.posterUrl || '',
          year,
          rating,
          genres: Array.isArray(m.genres) && m.genres.length > 0 ? m.genres.slice(0, 3) : ['Cinema'],
          description: m.overview || 'Streamable directly in Liquid Glass Cinema.',
          hasTorrents: typeof m.hasTorrents === 'boolean' ? m.hasTorrents : true,
          source: 'tmdb',
        };
      });

    if (items.length > 0) {
      movieFallbackCache.set(cacheKey, items);
    }
    return items;
  } catch {
    return [];
  }
}

/**
 * Resolves an IMDB ID (`tt...`) from `imdbId`, `tmdbId`, or `title` using
 * TorrentClaw `/api/v1/search` and falling back to Stremio Cinemeta.
 */
export async function resolveImdbId(params: {
  imdbId?: string;
  tmdbId?: number;
  title?: string;
  type?: 'movie' | 'tv';
  apiKey?: string;
}): Promise<string | null> {
  const direct = params.imdbId?.trim();
  if (direct && IMDB_ID_RE.test(direct)) return direct;

  const tmdbId =
    typeof params.tmdbId === 'number' && Number.isFinite(params.tmdbId) && params.tmdbId > 0
      ? Math.trunc(params.tmdbId)
      : undefined;
  const title = (params.title || '').trim();
  const type = params.type === 'tv' ? 'tv' : 'movie';
  if (!tmdbId && !title) return null;

  const key = resolveApiKey(params.apiKey);
  const cacheKey = `imdb|${type}|${tmdbId || ''}|${normalizeTitleKey(title)}|${getCacheKeyScope(key)}`;
  const cached = imdbResolveCache.get(cacheKey);
  if (cached !== null) return cached;

  const tcType = type === 'tv' ? 'show' : 'movie';

  try {
    if (tmdbId) {
      const byTmdb = await fetchOriginJson<TorrentClawSearchResponse>(
        TORRENTCLAW_ORIGIN,
        `/api/v1/search?tmdbid=${tmdbId}&type=${tcType}&limit=3`,
        { apiKey: key }
      );
      const hit =
        byTmdb?.results?.find((r) => r.tmdbId === tmdbId && r.imdbId && IMDB_ID_RE.test(r.imdbId)) ||
        byTmdb?.results?.find((r) => r.imdbId && IMDB_ID_RE.test(r.imdbId));
      if (hit?.imdbId) {
        imdbResolveCache.set(cacheKey, hit.imdbId);
        return hit.imdbId;
      }
    }

    if (title) {
      const byTitle = await fetchOriginJson<TorrentClawSearchResponse>(
        TORRENTCLAW_ORIGIN,
        `/api/v1/search?q=${encodeURIComponent(title)}&type=${tcType}&limit=5`,
        { apiKey: key }
      );
      const norm = normalizeTitleKey(title);
      const results = byTitle?.results || [];
      const exact =
        results.find(
          (r) =>
            r.imdbId &&
            IMDB_ID_RE.test(r.imdbId) &&
            ((tmdbId && r.tmdbId === tmdbId) ||
              (r.title && normalizeTitleKey(r.title) === norm))
        ) || results.find((r) => r.imdbId && IMDB_ID_RE.test(r.imdbId));
      if (exact?.imdbId) {
        imdbResolveCache.set(cacheKey, exact.imdbId);
        return exact.imdbId;
      }
    }
  } catch {
    // proceed to Cinemeta fallback
  }

  if (title) {
    try {
      const kind = type === 'tv' ? 'series' : 'movie';
      const cjson = await fetchOriginJson<{ metas?: any[] }>(
        CINEMETA_ORIGIN,
        `/catalog/${kind}/top/search=${encodeURIComponent(title)}.json`,
        { timeoutMs: CINEMETA_TIMEOUT_MS }
      );
      const metas = cjson?.metas || [];
      const norm = normalizeTitleKey(title);
      const hit =
        (tmdbId
          ? metas.find((m) => Number(m?.moviedb_id) === tmdbId && IMDB_ID_RE.test(String(m?.id || '')))
          : undefined) ||
        metas.find(
          (m) =>
            IMDB_ID_RE.test(String(m?.id || '')) &&
            typeof m?.name === 'string' &&
            normalizeTitleKey(m.name) === norm
        ) ||
        metas.find((m) => IMDB_ID_RE.test(String(m?.id || '')));

      if (hit?.id && IMDB_ID_RE.test(String(hit.id))) {
        const resolved = String(hit.id);
        imdbResolveCache.set(cacheKey, resolved);
        return resolved;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

/**
 * Resolves metadata (tmdbId, imdbId, artwork, overview) via TorrentClaw as a
 * secondary fallback for `/api/cinema/resolve-tmdb`.
 */
export async function resolveTitleViaTorrentClaw(params: {
  title: string;
  type: 'movie' | 'tv';
  apiKey?: string;
}): Promise<{
  tmdbId?: number;
  imdbId?: string;
  title?: string;
  year?: string;
  poster?: string;
  banner?: string;
  overview?: string;
} | null> {
  const title = params.title.trim();
  if (!title) return null;
  const key = resolveApiKey(params.apiKey);
  const tcType = params.type === 'tv' ? 'show' : 'movie';
  try {
    const json = await fetchOriginJson<TorrentClawSearchResponse>(
      TORRENTCLAW_ORIGIN,
      `/api/v1/search?q=${encodeURIComponent(title)}&type=${tcType}&limit=5`,
      { apiKey: key }
    );
    const results = json?.results || [];
    const norm = normalizeTitleKey(title);
    const hit =
      results.find((r) => r.title && normalizeTitleKey(r.title) === norm && (r.tmdbId || r.imdbId)) ||
      results.find((r) => Boolean(r.tmdbId || r.imdbId));
    if (!hit) return null;
    return {
      tmdbId: typeof hit.tmdbId === 'number' ? hit.tmdbId : undefined,
      imdbId: hit.imdbId && IMDB_ID_RE.test(hit.imdbId) ? hit.imdbId : undefined,
      title: hit.title || undefined,
      year: hit.year ? String(hit.year) : undefined,
      poster: hit.posterUrl || undefined,
      banner: hit.backdropUrl || hit.posterUrl || undefined,
      overview: hit.overview || undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Fetches TV series season/episode breakdown from TorrentClaw (`include=seasons`),
 * falling back to Stremio Cinemeta `meta/series/{imdbId}.json`.
 */
export async function getCinemaSeasons(params: {
  imdbId?: string;
  tmdbId?: number;
  title?: string;
  apiKey?: string;
}): Promise<{ imdbId: string | null; tmdbId: number | null; seasons: CinemaSeasonInfo[] }> {
  const directImdb = params.imdbId?.trim();
  const validImdb = directImdb && IMDB_ID_RE.test(directImdb) ? directImdb : undefined;
  const tmdbId =
    typeof params.tmdbId === 'number' && Number.isFinite(params.tmdbId) && params.tmdbId > 0
      ? Math.trunc(params.tmdbId)
      : undefined;
  const title = (params.title || '').trim();
  const key = resolveApiKey(params.apiKey);

  const cacheKey = `seasons|${validImdb || ''}|${tmdbId || ''}|${normalizeTitleKey(title)}|${getCacheKeyScope(key)}`;
  const cached = seasonsCache.get(cacheKey);
  if (cached) return cached;

  let resolvedImdb: string | null = validImdb || null;
  let resolvedTmdb: number | null = tmdbId ?? null;
  let seasons: CinemaSeasonInfo[] = [];

  try {
    let path: string | null = null;
    if (validImdb) {
      path = `/api/v1/search?imdbid=${encodeURIComponent(validImdb)}&type=show&include=seasons&limit=1`;
    } else if (tmdbId) {
      path = `/api/v1/search?tmdbid=${tmdbId}&type=show&include=seasons&limit=1`;
    } else if (title) {
      path = `/api/v1/search?q=${encodeURIComponent(title)}&type=show&include=seasons&limit=3`;
    }

    if (path) {
      const json = await fetchOriginJson<TorrentClawSearchResponse>(TORRENTCLAW_ORIGIN, path, {
        apiKey: key,
      });
      const results = json?.results || [];
      const norm = normalizeTitleKey(title);
      const hit =
        (validImdb ? results.find((r) => r.imdbId === validImdb) : undefined) ||
        (tmdbId ? results.find((r) => r.tmdbId === tmdbId) : undefined) ||
        (title ? results.find((r) => r.title && normalizeTitleKey(r.title) === norm) : undefined) ||
        results[0];

      if (hit) {
        if (!resolvedImdb && hit.imdbId && IMDB_ID_RE.test(hit.imdbId)) {
          resolvedImdb = hit.imdbId;
        }
        if (!resolvedTmdb && typeof hit.tmdbId === 'number' && hit.tmdbId > 0) {
          resolvedTmdb = hit.tmdbId;
        }
        seasons = normalizeSeasons(hit.seasons) || [];
      }
    }
  } catch {
    // fallback below
  }

  if (seasons.length === 0) {
    if (!resolvedImdb) {
      resolvedImdb = await resolveImdbId({
        imdbId: validImdb,
        tmdbId: resolvedTmdb ?? undefined,
        title,
        type: 'tv',
        apiKey: key,
      });
    }
    if (resolvedImdb) {
      try {
        const metaRes = await fetchOriginJson<{ meta?: any }>(
          CINEMETA_ORIGIN,
          `/meta/series/${encodeURIComponent(resolvedImdb)}.json`,
          { timeoutMs: CINEMETA_TIMEOUT_MS }
        );
        const meta = metaRes?.meta;
        if (meta) {
          if (!resolvedTmdb && meta.moviedb_id && Number.isFinite(Number(meta.moviedb_id))) {
            resolvedTmdb = Number(meta.moviedb_id);
          }
          if (Array.isArray(meta.videos)) {
            const counts = new Map<number, number>();
            for (const v of meta.videos) {
              const sNum = Number(v?.season);
              if (Number.isInteger(sNum) && sNum > 0) {
                counts.set(sNum, (counts.get(sNum) || 0) + 1);
              }
            }
            seasons = Array.from(counts.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([season, episodeCount]) => ({ season, episodeCount }));
          }
        }
      } catch {
        // ignore
      }
    }
  }

  const result = { imdbId: resolvedImdb, tmdbId: resolvedTmdb, seasons };
  if (seasons.length > 0) {
    seasonsCache.set(cacheKey, result);
  }
  return result;
}

function parseStremioStream(
  stream: StremioStreamEntry,
  context: { fallbackTitle: string; season?: number; episode?: number }
): TorrentRelease | null {
  if (!stream || stream.behaviorHints?.tcAction || !isValidInfoHash(stream.infoHash)) {
    return null;
  }

  const infoHash = stream.infoHash.trim().toLowerCase();
  const cleanName = (stream.name || '').replace(/^[^\w\d]+/, '').trim();
  const nameParts = cleanName
    .split('·')
    .map((p) => p.trim())
    .filter(Boolean);
  const quality = nameParts[0] || null;
  const sourceType = nameParts[1] || null;

  const rawText = typeof stream.title === 'string' ? stream.title : '';
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let qualityScore: number | null = null;
  let seeders: number | null = null;
  let verified = /TrueSpec\s*Verified/i.test(rawText) || rawText.includes('✅');
  let codec: string | null = null;
  let hdrType: string | null = null;
  let audioSummary: string | null = null;
  let subtitleSummary: string | null = null;
  let sizeLabel: string | undefined;
  let releaseGroup: string | null = null;

  for (const line of lines) {
    const scoreMatch = line.match(/(\d{1,3})\/100/);
    if (scoreMatch && qualityScore === null) {
      qualityScore = Number(scoreMatch[1]);
    }
    const seedMatch = line.match(/👤\s*([\d,]+)/);
    if (seedMatch && seeders === null) {
      seeders = Number(seedMatch[1].replace(/,/g, ''));
    }
    if (/TrueSpec\s*Verified/i.test(line)) {
      verified = true;
    }

    if (line.startsWith('🎞️') || line.startsWith('🎞')) {
      const stripped = line.replace(/^🎞️?\s*/, '').trim();
      const parts = stripped
        .split('·')
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts[0]) codec = parts[0];
      const hdrMatch = parts.find((p) =>
        /(?:HDR10\+|HDR10|HDR|Dolby\s*Vision|\bDV\b|HLG)/i.test(p)
      );
      if (hdrMatch) hdrType = hdrMatch;
    } else if (line.startsWith('🔊')) {
      audioSummary = line.replace(/^🔊\s*/, '').trim() || null;
    } else if (line.startsWith('💬')) {
      subtitleSummary = line.replace(/^💬\s*/, '').trim() || null;
    } else if (line.startsWith('💾')) {
      sizeLabel = line.replace(/^💾\s*/, '').trim() || undefined;
    } else if (line.startsWith('🏷️') || line.startsWith('🏷')) {
      releaseGroup = line.replace(/^🏷️?\s*/, '').trim() || null;
    }
  }

  const videoSize =
    typeof stream.behaviorHints?.videoSize === 'number' &&
    Number.isFinite(stream.behaviorHints.videoSize) &&
    stream.behaviorHints.videoSize > 0
      ? stream.behaviorHints.videoSize
      : parseSizeLabelToBytes(sizeLabel);

  if (!sizeLabel && videoSize) {
    sizeLabel = formatBytes(videoSize);
  }

  const hintFilename =
    typeof stream.behaviorHints?.filename === 'string'
      ? stream.behaviorHints.filename.trim()
      : '';
  const rawTitle =
    hintFilename ||
    [
      context.fallbackTitle || 'Release',
      quality,
      sourceType,
      releaseGroup ? `-${releaseGroup}` : '',
    ]
      .filter(Boolean)
      .join(' ');

  return {
    id: `tc-${infoHash}`,
    infoHash,
    rawTitle,
    quality,
    codec,
    sourceType,
    hdrType,
    sizeBytes: videoSize ?? null,
    sizeLabel,
    seeders,
    leechers: null,
    qualityScore,
    verified,
    releaseGroup,
    audioSummary,
    subtitleSummary,
    season: context.season ?? null,
    episode: context.episode ?? null,
    packEpisodes: null,
    magnetUrl: buildMagnetUrl(infoHash, rawTitle, stream.sources),
    torrentUrl: `/api/cinema/torrent-file?hash=${infoHash}`,
    source: stream.behaviorHints?.tcSource || 'torrentclaw-stremio',
  };
}

function formatPackEpisodes(packEpisodes: TorrentClawRawTorrent['packEpisodes']): string | null {
  if (typeof packEpisodes === 'string') {
    return packEpisodes.trim() || null;
  }
  if (!Array.isArray(packEpisodes) || packEpisodes.length === 0) return null;
  const nums = packEpisodes
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n > 0)
    .sort((a, b) => a - b);
  if (nums.length === 0) return null;
  if (nums.length === 1) return `E${String(nums[0]).padStart(2, '0')}`;
  const isContiguous = nums.every((n, i) => i === 0 || n === nums[i - 1] + 1);
  if (isContiguous) {
    return `E${String(nums[0]).padStart(2, '0')}-E${String(nums[nums.length - 1]).padStart(2, '0')} (${nums.length} eps)`;
  }
  return `${nums.join(', ')} (${nums.length} eps)`;
}

function buildAudioSummary(t: TorrentClawRawTorrent): string | null {
  const parts: string[] = [];
  const primaryTrack = t.audioTracks?.[0];
  const codec = primaryTrack?.codec || t.audioCodec;
  const channels = primaryTrack?.channels || t.audioChannels;
  const langs =
    t.audioTracks && t.audioTracks.length > 0
      ? Array.from(new Set(t.audioTracks.map((a) => a.lang).filter(Boolean)))
      : t.languages || [];

  if (codec) parts.push(codec);
  if (channels === 8) parts.push('7.1');
  else if (channels === 6) parts.push('5.1');
  else if (channels === 2) parts.push('2.0');
  if (langs.length > 0) parts.push(langs.slice(0, 3).join('/'));
  return parts.length > 0 ? parts.join(' · ') : null;
}

function buildSubtitleSummary(t: TorrentClawRawTorrent): string | null {
  const langs =
    t.subtitleLanguages && t.subtitleLanguages.length > 0
      ? t.subtitleLanguages
      : t.subtitleTracks?.map((s) => s.lang).filter(Boolean) || [];
  if (langs.length === 0) return null;
  const unique = Array.from(new Set(langs)).slice(0, 4);
  return unique.join(', ');
}

function parseSearchTorrent(t: TorrentClawRawTorrent): TorrentRelease | null {
  const rawTitle = typeof t?.rawTitle === 'string' ? t.rawTitle.trim() : '';
  if (!rawTitle) return null;

  const infoHash = isValidInfoHash(t.infoHash) ? t.infoHash.trim().toLowerCase() : undefined;
  const sizeBytes =
    typeof t.sizeBytes === 'number' && Number.isFinite(t.sizeBytes) && t.sizeBytes > 0
      ? t.sizeBytes
      : null;
  const sizeLabel = sizeBytes != null ? formatBytes(sizeBytes) : undefined;
  const magnetUrl =
    typeof t.magnet === 'string' && t.magnet.startsWith('magnet:?')
      ? t.magnet
      : infoHash
      ? buildMagnetUrl(infoHash, rawTitle)
      : null;
  const torrentUrl = infoHash ? `/api/cinema/torrent-file?hash=${infoHash}` : null;
  const hdrType = t.hdrType || (t.videoInfo?.hdr ? t.videoInfo.hdr : null) || null;
  const id = infoHash
    ? `tc-${infoHash}`
    : `tc-meta-${crypto.createHash('sha1').update(rawTitle).digest('hex').slice(0, 12)}`;

  return {
    id,
    infoHash,
    rawTitle,
    quality: t.quality || null,
    codec: t.codec || t.videoInfo?.codec || null,
    sourceType: t.sourceType || null,
    hdrType,
    sizeBytes,
    sizeLabel,
    seeders: typeof t.seeders === 'number' && Number.isFinite(t.seeders) ? t.seeders : null,
    leechers: typeof t.leechers === 'number' && Number.isFinite(t.leechers) ? t.leechers : null,
    qualityScore:
      typeof t.qualityScore === 'number' && Number.isFinite(t.qualityScore)
        ? t.qualityScore
        : null,
    verified: Boolean(t.verified || t.scanStatus === 'success' || t.threatLevel === 'clean'),
    releaseGroup: t.releaseGroup || null,
    audioSummary: buildAudioSummary(t),
    subtitleSummary: buildSubtitleSummary(t),
    season: typeof t.season === 'number' ? t.season : null,
    episode: typeof t.episode === 'number' ? t.episode : null,
    packEpisodes: formatPackEpisodes(t.packEpisodes),
    magnetUrl,
    torrentUrl,
    source: t.source || 'torrentclaw-search',
  };
}

function mergeReleaseMetadata(primary: TorrentRelease, secondary: TorrentRelease): TorrentRelease {
  return {
    ...secondary,
    ...primary,
    infoHash: primary.infoHash || secondary.infoHash,
    quality: primary.quality || secondary.quality,
    codec: primary.codec || secondary.codec,
    sourceType: primary.sourceType || secondary.sourceType,
    hdrType: primary.hdrType || secondary.hdrType,
    sizeBytes: primary.sizeBytes ?? secondary.sizeBytes,
    sizeLabel: primary.sizeLabel || secondary.sizeLabel,
    seeders: primary.seeders ?? secondary.seeders,
    leechers: primary.leechers ?? secondary.leechers,
    qualityScore: primary.qualityScore ?? secondary.qualityScore,
    verified: Boolean(primary.verified || secondary.verified),
    releaseGroup: primary.releaseGroup || secondary.releaseGroup,
    audioSummary: primary.audioSummary || secondary.audioSummary,
    subtitleSummary: primary.subtitleSummary || secondary.subtitleSummary,
    season: primary.season ?? secondary.season,
    episode: primary.episode ?? secondary.episode,
    packEpisodes: primary.packEpisodes || secondary.packEpisodes,
    // Prefer magnet with trackers if primary lacks tr= and secondary has tr=
    magnetUrl:
      secondary.magnetUrl &&
      secondary.magnetUrl.includes('&tr=') &&
      (!primary.magnetUrl || !primary.magnetUrl.includes('&tr='))
        ? secondary.magnetUrl
        : primary.magnetUrl || secondary.magnetUrl,
    torrentUrl: primary.torrentUrl || secondary.torrentUrl,
  };
}

function sortAndDedupeReleases(releases: TorrentRelease[]): TorrentRelease[] {
  const deduped = new Map<string, TorrentRelease>();

  for (const rel of releases) {
    const key = rel.infoHash ? `hash:${rel.infoHash.toLowerCase()}` : `title:${rel.rawTitle.toLowerCase()}`;
    const existing = deduped.get(key);
    if (existing) {
      deduped.set(key, mergeReleaseMetadata(existing, rel));
    } else {
      deduped.set(key, rel);
    }
  }

  return Array.from(deduped.values()).sort((a, b) => {
    const verifiedDiff = (b.verified ? 1 : 0) - (a.verified ? 1 : 0);
    if (verifiedDiff !== 0) return verifiedDiff;
    const scoreDiff = (b.qualityScore ?? -1) - (a.qualityScore ?? -1);
    if (scoreDiff !== 0) return scoreDiff;
    const seedDiff = (b.seeders ?? -1) - (a.seeders ?? -1);
    if (seedDiff !== 0) return seedDiff;
    return (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1);
  });
}

function parseQualityFromTitle(title: string): string | null {
  if (/2160p|4k|uhd/i.test(title)) return '2160p';
  if (/1080p/i.test(title)) return '1080p';
  if (/720p/i.test(title)) return '720p';
  if (/480p/i.test(title)) return '480p';
  return null;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

async function fetchNyaaAnimeReleases(
  title: string,
  episode?: number,
  packOnly?: boolean
): Promise<TorrentRelease[]> {
  const cleanTitle = title.replace(/[:!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanTitle) return [];
  const epStr =
    !packOnly && typeof episode === 'number' && episode > 0
      ? ` ${String(episode).padStart(2, '0')}`
      : '';
  const query = `${cleanTitle}${epStr}`;

  try {
    const res = await fetch(
      `https://nyaa.si/?page=rss&q=${encodeURIComponent(query)}&c=1_2&f=0`,
      {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    );
    if (!res.ok) return [];
    const xml = await res.text();
    const releases: TorrentRelease[] = [];
    const items = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
    for (const match of items) {
      if (releases.length >= 25) break;
      const block = match[1];
      const tag = (name: string) => {
        const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i').exec(block);
        return m ? decodeXmlEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim()) : '';
      };
      const rawTitle = tag('title');
      const torrentLink = tag('link');
      const infoHash = tag('nyaa:infoHash').toLowerCase();
      const seeders = Number(tag('nyaa:seeders') || 0);
      const leechers = Number(tag('nyaa:leechers') || 0);
      const sizeLabel = tag('nyaa:size');
      const trusted = tag('nyaa:trusted').toLowerCase() === 'yes';
      if (!rawTitle || !INFO_HASH_RE.test(infoHash)) continue;

      const quality = parseQualityFromTitle(rawTitle);
      const magnetUrl = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(rawTitle)}`;
      releases.push({
        id: `nyaa-${infoHash}`,
        infoHash,
        rawTitle,
        quality,
        sizeLabel: sizeLabel || undefined,
        seeders: Number.isFinite(seeders) ? seeders : 0,
        leechers: Number.isFinite(leechers) ? leechers : 0,
        qualityScore: quality === '1080p' ? 90 : quality === '720p' ? 70 : 50,
        verified: trusted,
        releaseGroup: /^\[([^\]]+)\]/.exec(rawTitle)?.[1] || 'Nyaa',
        episode: episode ?? null,
        magnetUrl,
        torrentUrl: torrentLink.startsWith('https://nyaa.si/download/') ? torrentLink : null,
        source: 'nyaa',
      });
    }
    return releases;
  } catch {
    return [];
  }
}

async function fetchSubsPleaseReleases(
  title: string,
  episode?: number
): Promise<TorrentRelease[]> {
  const cleanTitle = title.replace(/[:!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanTitle) return [];
  try {
    const res = await fetch(
      `https://subsplease.org/api/?f=search&tz=UTC&s=${encodeURIComponent(cleanTitle)}`,
      {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as Record<
      string,
      {
        show?: string;
        episode?: string;
        downloads?: { res?: string; magnet?: string }[];
      }
    >;
    if (!data || typeof data !== 'object') return [];

    const releases: TorrentRelease[] = [];
    for (const [key, entry] of Object.entries(data)) {
      const epNum = Number(entry?.episode);
      if (episode && Number.isFinite(epNum) && epNum !== episode) continue;
      const downloads = Array.isArray(entry?.downloads) ? entry.downloads : [];
      for (const dl of downloads) {
        const magnet = (dl?.magnet || '').trim();
        if (!magnet.startsWith('magnet:?')) continue;
        const hashMatch = /btih:([a-f0-9]{40})/i.exec(magnet);
        const infoHash = hashMatch ? hashMatch[1].toLowerCase() : undefined;
        const resLabel = dl?.res ? `${dl.res}p` : null;
        releases.push({
          id: `sp-${key}-${dl?.res || 'hd'}`,
          infoHash,
          rawTitle: `[SubsPlease] ${entry?.show || cleanTitle} - ${entry?.episode || ''} (${resLabel || 'HD'})`,
          quality: resLabel,
          verified: true,
          releaseGroup: 'SubsPlease',
          episode: Number.isFinite(epNum) ? epNum : null,
          qualityScore: resLabel === '1080p' ? 92 : resLabel === '720p' ? 72 : 52,
          magnetUrl: magnet,
          source: 'subsplease',
        });
      }
    }
    return releases.slice(0, 20);
  } catch {
    return [];
  }
}

/**
 * Fetches torrent and magnet releases for a movie or TV series/episode from TorrentClaw,
 * combining Stremio instant-magnet streams with `/api/v1/search` full metadata & season packs.
 */
export async function getCinemaTorrents(params: {
  imdbId?: string;
  tmdbId?: number;
  title?: string;
  type?: 'movie' | 'tv';
  kind?: 'movie' | 'anime';
  season?: number;
  episode?: number;
  packOnly?: boolean;
  apiKey?: string;
}): Promise<CinemaTorrentsResponse> {
  const type: 'movie' | 'tv' = params.type === 'tv' ? 'tv' : 'movie';
  const isAnime = params.kind === 'anime';
  const season =
    typeof params.season === 'number' && Number.isInteger(params.season) && params.season > 0
      ? params.season
      : undefined;
  const episode =
    typeof params.episode === 'number' && Number.isInteger(params.episode) && params.episode > 0
      ? params.episode
      : undefined;
  const packOnly = Boolean(params.packOnly);
  const tmdbId =
    typeof params.tmdbId === 'number' && Number.isFinite(params.tmdbId) && params.tmdbId > 0
      ? Math.trunc(params.tmdbId)
      : undefined;
  const titleInput = (params.title || '').trim();
  const key = resolveApiKey(params.apiKey);
  const hasApiKey = Boolean(key);

  const cacheKey = [
    'torrents',
    isAnime ? 'anime' : 'cinema',
    type,
    params.imdbId?.trim() || '',
    tmdbId || '',
    normalizeTitleKey(titleInput),
    season || '',
    episode || '',
    packOnly ? 'pack' : 'all',
    getCacheKeyScope(key),
  ].join('|');

  const cached = torrentsCache.get(cacheKey);
  if (cached) return cached;

  const resolvedImdb = await resolveImdbId({
    imdbId: params.imdbId,
    tmdbId,
    title: titleInput,
    type,
    apiKey: key,
  });

  let resolvedTmdb = tmdbId ?? null;
  let resolvedTitle = titleInput;
  let upstreamNotice: string | null = null;

  const shouldQueryStremio =
    !packOnly &&
    Boolean(resolvedImdb) &&
    (type === 'movie' || (season !== undefined && episode !== undefined));

  const shouldQuerySearch =
    hasApiKey ||
    packOnly ||
    !resolvedImdb ||
    (type === 'tv' && (season === undefined || episode === undefined));

  const buildSearchPath = (): string | null => {
    const tcType = type === 'tv' ? 'show' : 'movie';
    if (resolvedImdb) {
      return `/api/v1/search?imdbid=${encodeURIComponent(resolvedImdb)}&type=${tcType}&limit=1`;
    }
    if (resolvedTmdb) {
      return `/api/v1/search?tmdbid=${resolvedTmdb}&type=${tcType}&limit=1`;
    }
    if (titleInput) {
      return `/api/v1/search?q=${encodeURIComponent(titleInput)}&type=${tcType}&limit=3`;
    }
    return null;
  };

  const stremioPath = shouldQueryStremio
    ? type === 'movie'
      ? `/api/stremio/stream/movie/${encodeURIComponent(resolvedImdb!)}.json`
      : `/api/stremio/stream/series/${encodeURIComponent(resolvedImdb!)}:${season}:${episode}.json`
    : null;

  const searchPath = shouldQuerySearch ? buildSearchPath() : null;

  const [stremioRes, searchResInitial, animeNyaa, animeSubsPlease] = await Promise.all([
    stremioPath
      ? fetchOriginJson<StremioStreamsResponse>(TORRENTCLAW_ORIGIN, stremioPath, {
          apiKey: key,
        }).catch(() => null)
      : Promise.resolve(null),
    searchPath
      ? fetchOriginJson<TorrentClawSearchResponse>(TORRENTCLAW_ORIGIN, searchPath, {
          apiKey: key,
        }).catch(() => null)
      : Promise.resolve(null),
    isAnime && titleInput
      ? fetchNyaaAnimeReleases(titleInput, episode, packOnly)
      : Promise.resolve([]),
    isAnime && titleInput && !packOnly
      ? fetchSubsPleaseReleases(titleInput, episode)
      : Promise.resolve([]),
  ]);

  const stremioReleases: TorrentRelease[] = [];
  for (const stream of stremioRes?.streams || []) {
    const parsed = parseStremioStream(stream, {
      fallbackTitle: resolvedTitle || resolvedImdb || 'Release',
      season,
      episode,
    });
    if (parsed) {
      stremioReleases.push(parsed);
    }
  }

  let searchRes = searchResInitial;
  // If Stremio had no streams and we didn't query search yet, query search for metadata/packs/notice
  if (!searchRes && stremioReleases.length === 0) {
    const fallbackSearchPath = buildSearchPath();
    if (fallbackSearchPath) {
      searchRes = await fetchOriginJson<TorrentClawSearchResponse>(
        TORRENTCLAW_ORIGIN,
        fallbackSearchPath,
        { apiKey: key }
      ).catch(() => null);
    }
  }

  const searchReleases: TorrentRelease[] = [];
  if (searchRes) {
    if (typeof searchRes._notice === 'string' && searchRes._notice.trim()) {
      upstreamNotice = searchRes._notice.trim();
    }
    const results = searchRes.results || [];
    const norm = normalizeTitleKey(titleInput);
    const hit =
      (resolvedImdb ? results.find((r) => r.imdbId === resolvedImdb) : undefined) ||
      (resolvedTmdb ? results.find((r) => r.tmdbId === resolvedTmdb) : undefined) ||
      (titleInput ? results.find((r) => r.title && normalizeTitleKey(r.title) === norm) : undefined) ||
      results[0];

    if (hit) {
      if (!resolvedTmdb && typeof hit.tmdbId === 'number' && hit.tmdbId > 0) {
        resolvedTmdb = hit.tmdbId;
      }
      if (!resolvedTitle && hit.title) {
        resolvedTitle = hit.title;
      }
      const rawTorrents = Array.isArray(hit.torrents) ? hit.torrents : [];
      const filteredTorrents = rawTorrents.filter((t) => {
        if (type !== 'tv') return true;
        if (packOnly) {
          const isPack = t.episode == null;
          if (!isPack) return false;
          return season === undefined || t.season === season;
        }
        if (season !== undefined && episode !== undefined) {
          const exactEp = t.season === season && t.episode === episode;
          const seasonPack = t.season === season && t.episode == null;
          return exactEp || seasonPack;
        }
        if (season !== undefined) {
          return t.season === season;
        }
        return true;
      });

      for (const raw of filteredTorrents) {
        const parsed = parseSearchTorrent(raw);
        if (!parsed) continue;
        // Include keyless metadata rows when packOnly is requested or when Stremio returned no actionable releases
        if (parsed.infoHash || packOnly || stremioReleases.length === 0) {
          searchReleases.push(parsed);
        }
      }
    }
  }

  // Prefer search releases (richer metadata + season packs when API key present), merged with Stremio & anime releases
  const releases = sortAndDedupeReleases([
    ...animeSubsPlease,
    ...animeNyaa,
    ...searchReleases,
    ...stremioReleases,
  ]);

  const notice = hasApiKey
    ? null
    : upstreamNotice ||
      (packOnly
        ? 'Select an episode above for instant magnet streaming.'
        : null);

  const payload: CinemaTorrentsResponse = {
    imdbId: resolvedImdb,
    tmdbId: resolvedTmdb,
    title: resolvedTitle || resolvedImdb || 'Title',
    type,
    season: season ?? null,
    episode: episode ?? null,
    hasApiKey,
    torrentDownloadRequiresKey: !hasApiKey,
    notice,
    releases,
  };

  torrentsCache.set(cacheKey, payload);
  return payload;
}

function sanitizeTorrentFilename(disposition: string | null, infoHash: string): string {
  const fallback = `${infoHash}.torrent`;
  if (!disposition) return fallback;

  const starMatch = disposition.match(/filename\*\s*=\s*(?:UTF-8'')?([^;\r\n]+)/i);
  const plainMatch = disposition.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
  let raw = (starMatch?.[1] || plainMatch?.[1] || '').trim();
  if (!raw) return fallback;

  try {
    raw = decodeURIComponent(raw);
  } catch {
    // keep raw if malformed percent encoding
  }

  const base = raw.split(/[/\\]/).pop() || '';
  const cleaned = base
    .replace(/[\r\n\0"]/g, '')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.toLowerCase().endsWith('.torrent') ? cleaned : `${cleaned}.torrent`;
}

/**
 * Downloads a `.torrent` binary file from TorrentClaw for a validated 40-hex
 * infoHash using a resolved API key, capping response size at 10 MB.
 */
export async function downloadTorrentFile(params: {
  infoHash: string;
  apiKey?: string;
}): Promise<TorrentFileDownloadResult> {
  const rawHash = (params.infoHash || '').trim();
  if (!INFO_HASH_RE.test(rawHash)) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid infoHash: expected 40 hexadecimal characters.',
    };
  }
  const cleanHash = rawHash.toLowerCase();

  const key = resolveApiKey(params.apiKey);
  if (!key) {
    return {
      ok: false,
      status: 401,
      error: 'TorrentClaw API key required to download .torrent files.',
      requiresApiKey: true,
      registerUrl: TORRENTCLAW_REGISTER_URL,
    };
  }

  const targetUrl = `${TORRENTCLAW_ORIGIN}/api/v1/torrent/${cleanHash}`;

  try {
    const { response } = await fetchWithSafeRedirectsDetailed(
      targetUrl,
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/x-bittorrent, application/octet-stream, application/json;q=0.5',
          Authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      3,
      (parsed) => {
        if (parsed.origin !== TORRENTCLAW_ORIGIN || parsed.protocol !== 'https:') {
          throw new SsrfBlockedError('Blocked redirect outside torrentclaw.com');
        }
      }
    );

    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => {});
      return {
        ok: false,
        status: 401,
        error: 'TorrentClaw rejected the API key. Check your key or register a free one.',
        requiresApiKey: true,
        registerUrl: TORRENTCLAW_REGISTER_URL,
      };
    }

    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      return {
        ok: false,
        status: 404,
        error: 'Torrent file not found on TorrentClaw.',
      };
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return {
        ok: false,
        status: 502,
        error: `Upstream TorrentClaw error (${response.status}).`,
      };
    }

    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_TORRENT_FILE_BYTES) {
      await response.body?.cancel().catch(() => {});
      return {
        ok: false,
        status: 502,
        error: 'Upstream .torrent file exceeds 10 MB limit.',
      };
    }

    const reader = response.body?.getReader();
    if (!reader) {
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.byteLength > MAX_TORRENT_FILE_BYTES) {
        return { ok: false, status: 502, error: 'Upstream .torrent file exceeds 10 MB limit.' };
      }
      return {
        ok: true,
        buffer: buf,
        filename: sanitizeTorrentFilename(response.headers.get('content-disposition'), cleanHash),
        contentType: 'application/x-bittorrent',
      };
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_TORRENT_FILE_BYTES) {
          await reader.cancel().catch(() => {});
          return {
            ok: false,
            status: 502,
            error: 'Upstream .torrent file exceeds 10 MB limit.',
          };
        }
        chunks.push(value);
      }
    }

    const buffer = Buffer.concat(chunks, totalBytes);
    const filename = sanitizeTorrentFilename(response.headers.get('content-disposition'), cleanHash);
    return {
      ok: true,
      buffer,
      filename,
      contentType: 'application/x-bittorrent',
    };
  } catch {
    return {
      ok: false,
      status: 502,
      error: 'Failed to reach TorrentClaw for .torrent download.',
    };
  }
}
