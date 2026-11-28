import * as cheerio from 'cheerio';
import { fetchWithSafeRedirects, SsrfBlockedError } from './netGuard.js';

export type SpotifyKind = 'track' | 'album' | 'playlist' | 'artist';

export interface SpotifyParsedUrl {
  kind: SpotifyKind;
  id: string;
}

export interface SpotifyEmbedTrack {
  title: string;
  subtitle: string;
  artists: string[];
  duration: number;
  audioPreview?: string;
  uri?: string;
}

export interface SpotifyEmbedEntity {
  kind: SpotifyKind;
  id: string;
  name: string;
  subtitle?: string;
  cover?: string;
  trackList: SpotifyEmbedTrack[];
}

export interface ResolveArtworkOptions {
  title?: string;
  artist?: string;
  kind?: 'track' | 'album' | 'artist';
}

const SPOTIFY_KINDS = new Set<string>(['track', 'album', 'playlist', 'artist']);
const SPOTIFY_ID_RE = /^[A-Za-z0-9]{10,32}$/;

const SPOTIFY_EMBED_TTL_MS = 30 * 60 * 1000; // 30 min
const ARTWORK_HIT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const ARTWORK_MISS_TTL_MS = 30 * 60 * 1000; // 30 min
const MAX_EMBED_CACHE = 100;
const MAX_ARTWORK_CACHE = 500;

const spotifyEmbedCache = new Map<string, { entity: SpotifyEmbedEntity; expiresAt: number }>();
const artworkCache = new Map<string, { url: string | null; expiresAt: number }>();
const inFlightArtwork = new Map<string, Promise<string | null>>();

function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && (value.startsWith('https://') || value.startsWith('http://'));
}

function setBoundedCache<K, V>(cache: Map<K, V>, key: K, value: V, maxSize: number): void {
  cache.delete(key);
  while (cache.size >= maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
  cache.set(key, value);
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const MUSICBRAINZ_UA = 'SQUARE-Media-Hub/1.0 (https://github.com/square-media-hub)';

/**
 * Parses an open.spotify.com URL or spotify:<kind>:<id> URI into its kind and ID.
 */
export function parseSpotifyUrl(rawUrl: string): SpotifyParsedUrl | null {
  const input = String(rawUrl || '').trim();
  if (!input) return null;

  const uriMatch = /^spotify:(track|album|playlist|artist):([A-Za-z0-9]{10,32})$/i.exec(input);
  if (uriMatch) {
    return {
      kind: uriMatch[1].toLowerCase() as SpotifyKind,
      id: uriMatch[2],
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.hostname.toLowerCase() !== 'open.spotify.com') return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments[0] && /^intl-[a-z]{2}(?:-[a-z]{2})?$/i.test(segments[0])) {
    segments.shift();
  }
  if (segments[0]?.toLowerCase() === 'embed') {
    segments.shift();
  }

  if (segments.length < 2) return null;
  const kind = segments[0].toLowerCase();
  const id = segments[1];
  if (!SPOTIFY_KINDS.has(kind) || !SPOTIFY_ID_RE.test(id)) return null;

  return { kind: kind as SpotifyKind, id };
}

function upgradeSpotifyCoverUrl(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  return url
    .replace(/ab67616d00001e02/g, 'ab67616d0000b273')
    .replace(/ab67616d00004851/g, 'ab67616d0000b273');
}

function pickHighestResImage(sources: unknown): string | undefined {
  if (!Array.isArray(sources) || sources.length === 0) return undefined;
  const candidates = sources
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const url = typeof item.url === 'string' ? item.url : '';
      const rawWidth = Number(item.width ?? item.maxWidth ?? 0);
      const width = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 0;
      const rawHeight = Number(item.height ?? item.maxHeight ?? width);
      const height = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : width;
      const area = Number.isFinite(width * height) ? width * height : 0;
      return { url, area, width };
    })
    .filter((item) => isHttpUrl(item.url));

  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => b.area - a.area || b.width - a.width);
  return upgradeSpotifyCoverUrl(candidates[0].url);
}

function extractEntityFromHtml(html: string): Record<string, any> | null {
  const $ = cheerio.load(html);

  const nextDataRaw = $('#__NEXT_DATA__').html();
  if (nextDataRaw) {
    try {
      const nextData = JSON.parse(nextDataRaw) as any;
      const entity =
        nextData?.props?.pageProps?.state?.data?.entity ??
        nextData?.props?.pageProps?.state?.data ??
        null;
      if (entity && typeof entity === 'object') return entity;
    } catch {
      // fall through to initial-state fallback
    }
  }

  const initialStateRaw = $('#initial-state').html();
  if (initialStateRaw) {
    try {
      const decoded = Buffer.from(initialStateRaw.trim(), 'base64').toString('utf8');
      const state = JSON.parse(decoded) as any;
      const entity = state?.data?.entity ?? state?.entity ?? state;
      if (entity && typeof entity === 'object') return entity;
    } catch {
      // unable to parse initial-state
    }
  }

  return null;
}

/**
 * Fetches and parses Spotify embed metadata (__NEXT_DATA__ / initial-state fallback)
 * with a 30-minute in-memory cache.
 */
export async function fetchSpotifyEmbed(
  kind: SpotifyKind,
  id: string
): Promise<SpotifyEmbedEntity | null> {
  if (!SPOTIFY_KINDS.has(kind) || !SPOTIFY_ID_RE.test(id)) return null;

  const cacheKey = `${kind}:${id}`;
  const cached = spotifyEmbedCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    spotifyEmbedCache.delete(cacheKey);
    spotifyEmbedCache.set(cacheKey, cached);
    return cached.entity;
  }

  const embedUrl = `https://open.spotify.com/embed/${kind}/${encodeURIComponent(id)}`;
  const response = await fetchWithSafeRedirects(
    embedUrl,
    {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(6500),
    },
    3,
    (parsed) => {
      if (parsed.hostname.toLowerCase() !== 'open.spotify.com') {
        throw new SsrfBlockedError('Disallowed Spotify embed host');
      }
    }
  );

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return null;
  }

  const html = await response.text();
  const rawEntity = extractEntityFromHtml(html);
  if (!rawEntity) return null;

  const fallbackCover = upgradeSpotifyCoverUrl(rawEntity.visualIdentity?.image?.[0]?.url);
  const cover =
    pickHighestResImage(rawEntity.coverArt?.sources) ||
    pickHighestResImage(rawEntity.visualIdentity?.image) ||
    pickHighestResImage(rawEntity.images) ||
    (isHttpUrl(fallbackCover) ? fallbackCover : undefined);

  const rawTracks: any[] = Array.isArray(rawEntity.trackList) ? rawEntity.trackList : [];
  const trackList: SpotifyEmbedTrack[] = rawTracks
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const subtitle = String(item.subtitle || '').trim();
      const artists = Array.isArray(item.artists)
        ? item.artists
            .map((a: any) => (typeof a === 'string' ? a : String(a?.name || '')))
            .map((s: string) => s.trim())
            .filter(Boolean)
        : subtitle
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);

      const rawAudioPreview =
        typeof item.audioPreview?.url === 'string'
          ? item.audioPreview.url
          : typeof item.audioPreview === 'string'
          ? item.audioPreview
          : undefined;
      const audioPreview = isHttpUrl(rawAudioPreview) ? rawAudioPreview : undefined;

      return {
        title: String(item.title || item.name || 'Untitled').trim(),
        subtitle,
        artists,
        duration:
          typeof item.duration === 'number' && Number.isFinite(item.duration) ? item.duration : 0,
        audioPreview,
        uri: typeof item.uri === 'string' ? item.uri : undefined,
      };
    });

  const entity: SpotifyEmbedEntity = {
    kind,
    id,
    name: String(rawEntity.name || rawEntity.title || 'Spotify').trim(),
    subtitle: typeof rawEntity.subtitle === 'string' ? rawEntity.subtitle.trim() : undefined,
    cover,
    trackList,
  };

  setBoundedCache(
    spotifyEmbedCache,
    cacheKey,
    {
      entity,
      expiresAt: Date.now() + SPOTIFY_EMBED_TTL_MS,
    },
    MAX_EMBED_CACHE
  );

  return entity;
}

function cleanMusicTitle(raw?: string): string {
  if (!raw) return '';
  const stripped = raw
    .replace(
      /\s*[\(\[](?:official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?\s*video|visualizer)|lyrics?|audio|hd|4k|explicit|remastered(?:\s*\d{4})?)[\)\]]/gi,
      ''
    )
    .replace(/\s*\|\s*.*$/, '')
    .trim();
  return stripped || raw.trim();
}

function cleanArtistName(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*VEVO$/i, '')
    .trim();
}

function primaryArtistSegment(artist: string): string {
  return artist.split(/\s*(?:,|&|feat\.?|ft\.?|x)\s*/i)[0]?.trim() || artist;
}

function escapeLucene(value: string): string {
  return value.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').replace(/\s+/g, ' ').trim();
}

async function queryDeezerArtistImage(artist: string): Promise<string | null> {
  if (!artist) return null;
  try {
    const url = `https://api.deezer.com/search/artist?q=${encodeURIComponent(artist)}&limit=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(2200) });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: any[] };
    const hit = json.data?.[0];
    if (!hit) return null;
    const candidate = hit.picture_xl || hit.picture_big || hit.picture_medium || null;
    if (typeof candidate === 'string' && candidate.startsWith('http') && !candidate.includes('artist//')) {
      return candidate;
    }
  } catch {
    // ignore upstream failure
  }
  return null;
}

async function queryItunesCover(term: string, kind: 'track' | 'album'): Promise<string | null> {
  if (!term) return null;
  try {
    const entity = kind === 'album' ? 'album' : 'song';
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=${entity}&limit=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(2200) });
    if (!res.ok) return null;
    const json = (await res.json()) as { results?: any[] };
    const art = json.results?.[0]?.artworkUrl100;
    if (typeof art === 'string' && art.startsWith('http')) {
      return art.replace(/\d+x\d+bb/g, '1000x1000bb');
    }
  } catch {
    // ignore upstream failure
  }
  return null;
}

async function queryDeezerCover(term: string, kind: 'track' | 'album'): Promise<string | null> {
  if (!term) return null;
  try {
    const endpoint =
      kind === 'album'
        ? `https://api.deezer.com/search/album?q=${encodeURIComponent(term)}&limit=1`
        : `https://api.deezer.com/search?q=${encodeURIComponent(term)}&limit=1`;
    const res = await fetch(endpoint, { signal: AbortSignal.timeout(2200) });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: any[] };
    const hit = json.data?.[0];
    if (!hit) return null;
    const candidate =
      kind === 'album'
        ? hit.cover_xl || hit.cover_big
        : hit.album?.cover_xl || hit.album?.cover_big || hit.cover_xl || hit.cover_big;
    if (typeof candidate === 'string' && candidate.startsWith('http') && !candidate.includes('cover//')) {
      return candidate;
    }
  } catch {
    // ignore upstream failure
  }
  return null;
}

async function queryMusicBrainzCover(title: string, artist: string): Promise<string | null> {
  const safeTitle = escapeLucene(title);
  const safeArtist = escapeLucene(artist);
  const query =
    safeTitle && safeArtist
      ? `release:"${safeTitle}" AND artist:"${safeArtist}"`
      : safeTitle || safeArtist;
  if (!query) return null;

  try {
    const mbUrl = `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(query)}&fmt=json&limit=1`;
    const res = await fetch(mbUrl, {
      headers: {
        'User-Agent': MUSICBRAINZ_UA,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(2200),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { releases?: Array<{ id?: string }> };
    const mbid = json.releases?.[0]?.id;
    if (!mbid) return null;

    const baseCaaUrl = `https://coverartarchive.org/release/${encodeURIComponent(mbid)}`;
    for (const sizeVariant of ['front-1200', 'front-500']) {
      try {
        const caaUrl = `${baseCaaUrl}/${sizeVariant}`;
        const caaRes = await fetch(caaUrl, {
          method: 'HEAD',
          signal: AbortSignal.timeout(2000),
        });
        if (caaRes.ok) {
          return caaRes.url || caaUrl;
        }
        await caaRes.body?.cancel().catch(() => {});
      } catch {
        // try next Cover Art Archive resolution
      }
    }
  } catch {
    // ignore upstream failure
  }
  return null;
}

/**
 * Resolves official high-resolution square album/track cover art or artist portraits
 * using zero-key public APIs (iTunes Search, Deezer Search, MusicBrainz + Cover Art Archive)
 * with a 24-hour in-memory cache.
 */
export async function resolveOfficialArtwork(
  opts: ResolveArtworkOptions
): Promise<string | null> {
  const kind = opts.kind === 'artist' || opts.kind === 'album' ? opts.kind : 'track';
  const cleanedTitle = cleanMusicTitle(opts.title);
  const cleanedArtist = cleanArtistName(opts.artist);

  if (kind === 'artist') {
    const artistTarget = cleanedArtist || cleanedTitle;
    if (!artistTarget) return null;
    const primary = primaryArtistSegment(artistTarget);
    const cacheKey = `artist::${primary.toLowerCase()}`;

    const cached = artworkCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      artworkCache.delete(cacheKey);
      artworkCache.set(cacheKey, cached);
      return cached.url;
    }

    const existing = inFlightArtwork.get(cacheKey);
    if (existing) return existing;

    const promise = (async () => {
      const url =
        (await queryDeezerArtistImage(primary)) ||
        (primary !== artistTarget ? await queryDeezerArtistImage(artistTarget) : null);
      setBoundedCache(
        artworkCache,
        cacheKey,
        {
          url,
          expiresAt: Date.now() + (url ? ARTWORK_HIT_TTL_MS : ARTWORK_MISS_TTL_MS),
        },
        MAX_ARTWORK_CACHE
      );
      return url;
    })().finally(() => {
      inFlightArtwork.delete(cacheKey);
    });

    inFlightArtwork.set(cacheKey, promise);
    return promise;
  }

  const primaryArtist = cleanedArtist ? primaryArtistSegment(cleanedArtist) : '';
  const searchTerm = [cleanedTitle, primaryArtist].filter(Boolean).join(' ').trim();
  if (!searchTerm) return null;

  const cacheKey = `${kind}::${cleanedTitle.toLowerCase()}::${primaryArtist.toLowerCase()}`;
  const cached = artworkCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    artworkCache.delete(cacheKey);
    artworkCache.set(cacheKey, cached);
    return cached.url;
  }

  const existing = inFlightArtwork.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    const url =
      (await queryItunesCover(searchTerm, kind)) ||
      (await queryDeezerCover(searchTerm, kind)) ||
      (await queryMusicBrainzCover(cleanedTitle, primaryArtist));

    setBoundedCache(
      artworkCache,
      cacheKey,
      {
        url,
        expiresAt: Date.now() + (url ? ARTWORK_HIT_TTL_MS : ARTWORK_MISS_TTL_MS),
      },
      MAX_ARTWORK_CACHE
    );
    return url;
  })().finally(() => {
    inFlightArtwork.delete(cacheKey);
  });

  inFlightArtwork.set(cacheKey, promise);
  return promise;
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current], current);
    }
  }

  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function needsOfficialCover(cover?: string): boolean {
  if (!cover || typeof cover !== 'string') return true;
  if (!cover.startsWith('http://') && !cover.startsWith('https://')) return true;
  return (
    cover.includes('i.ytimg.com') ||
    cover.includes('ytimg.com') ||
    cover.includes('audius-nodes.com')
  );
}

/**
 * Enriches discover tracks with official square covers (replacing 16:9 YouTube,
 * flaky audius-nodes.com thumbnails, and shared compilation covers) and real
 * artist portraits (`artistImage`) using bounded concurrency (6) and a 2.5s timeout.
 */
export async function enrichDiscoverTracks<T extends Record<string, any>>(tracks: T[]): Promise<T[]> {
  if (!Array.isArray(tracks) || tracks.length === 0) return [];

  // Detect compilation covers shared by >= 2 tracks with different titles in the batch
  const titlesByCover = new Map<string, Set<string>>();
  for (const track of tracks) {
    const cover = typeof track?.cover === 'string' ? track.cover.trim() : '';
    if (!cover || needsOfficialCover(cover)) continue;
    const normalizedTitle = String(track?.title || '').trim().toLowerCase();
    if (!normalizedTitle) continue;
    let titles = titlesByCover.get(cover);
    if (!titles) {
      titles = new Set<string>();
      titlesByCover.set(cover, titles);
    }
    titles.add(normalizedTitle);
  }

  const sharedCompilationCovers = new Set<string>();
  for (const [cover, titles] of titlesByCover.entries()) {
    if (titles.size >= 2) {
      sharedCompilationCovers.add(cover);
    }
  }

  const uniqueArtists: string[] = [];
  const seenArtists = new Set<string>();
  for (const track of tracks) {
    const artist = primaryArtistSegment(cleanArtistName(String(track?.artist || '')));
    const key = artist.toLowerCase();
    if (!key || key === 'unknown artist' || key === 'local library' || seenArtists.has(key)) {
      continue;
    }
    seenArtists.add(key);
    uniqueArtists.push(artist);
    if (uniqueArtists.length >= 16) break;
  }

  const artistImageMap = new Map<string, string>();
  const artistPromise = mapWithConcurrency(uniqueArtists, 6, async (artist) => {
    const img = await withTimeout(
      resolveOfficialArtwork({ artist, kind: 'artist' }),
      2500,
      null
    );
    if (img) {
      artistImageMap.set(artist.toLowerCase(), img);
    }
  });

  const coverPromise = mapWithConcurrency(tracks, 6, async (track) => {
    const existingCover = typeof track?.cover === 'string' ? track.cover.trim() : '';
    if (!needsOfficialCover(existingCover) && !sharedCompilationCovers.has(existingCover)) {
      return existingCover;
    }
    const official = await withTimeout(
      resolveOfficialArtwork({
        title: String(track?.title || ''),
        artist: String(track?.artist || ''),
        kind: 'track',
      }),
      2500,
      null
    );
    return official || existingCover || '';
  });

  const [, resolvedCovers] = await Promise.all([artistPromise, coverPromise]);

  return tracks.map((track, index) => {
    const artistKey = primaryArtistSegment(
      cleanArtistName(String(track?.artist || ''))
    ).toLowerCase();
    const artistImage = artistImageMap.get(artistKey);
    const cover = resolvedCovers[index];

    return {
      ...track,
      cover,
      ...(artistImage ? { artistImage } : {}),
    };
  });
}
