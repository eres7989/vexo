import type { CinemaItem, CinemaSeasonInfo } from '../src/types/media';

const ANIME_API_BASE = 'https://animesalt.streamindia.co.in/api';
const EXTRACT_API_BASE = 'https://anime.streamindia.co.in/api/extract';
const ANIME_SITE_BASE = 'https://animesalt.cx';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 10000;
const HOME_TTL_MS = 15 * 60 * 1000;
const INFO_TTL_MS = 10 * 60 * 1000;
const SEARCH_TTL_MS = 5 * 60 * 1000;

interface RawToonPlayItem {
  id?: string;
  title?: string;
  image?: string;
  banner?: string;
  backdrop?: string;
  poster?: string;
  overview?: string;
  description?: string;
  year?: number | string;
  genres?: string[];
  languages?: string[];
  type?: string;
  rating?: string | number;
}

interface RawToonPlayEpisode {
  number?: number;
  title?: string;
  id?: string;
  image?: string;
}

interface RawToonPlaySeason {
  season?: number;
  episodeCount?: number;
  episodes?: RawToonPlayEpisode[];
}

export interface ToonPlayEpisode {
  number: number;
  title: string;
  id: string;
  image?: string;
}

export interface ToonPlayServer {
  serverName: string;
  iframe: string;
  type: 'sub' | 'dub';
}

export interface ToonPlayHomeResult {
  trending: CinemaItem[];
  latestReleases: CinemaItem[];
  popularSeries: CinemaItem[];
  popularMovies: CinemaItem[];
}

let homeCache: { data: ToonPlayHomeResult; expiresAt: number } | null = null;
const infoCache = new Map<
  string,
  {
    seasons: CinemaSeasonInfo[];
    seasonsMap: Map<number, ToonPlayEpisode[]>;
    languages: string[];
    isMovie: boolean;
    expiresAt: number;
  }
>();
const searchCache = new Map<string, { items: CinemaItem[]; expiresAt: number }>();

function normalizeToonPlayItem(raw: RawToonPlayItem, forceMovie = false): CinemaItem | null {
  const rawId = String(raw?.id || '').trim();
  const title = String(raw?.title || '').trim();
  if (!rawId || !title) return null;

  const isMovie = forceMovie || /^movies[-_/]/i.test(rawId) || String(raw?.type || '').toLowerCase() === 'movie';
  const poster = String(raw?.image || raw?.poster || '').trim() || '/covers/cover-fallback.svg';
  const banner = String(raw?.banner || raw?.backdrop || '').trim() || undefined;
  const languages = Array.isArray(raw?.languages) ? raw.languages.filter(Boolean) : [];
  const genres = Array.isArray(raw?.genres) ? raw.genres.filter(Boolean) : [];
  if (genres.length === 0) genres.push(isMovie ? 'Anime Movie' : 'Animation');

  const parsedYear =
    typeof raw?.year === 'number'
      ? raw.year
      : typeof raw?.year === 'string'
        ? parseInt(raw.year, 10) || undefined
        : undefined;

  return {
    id: `tp:${rawId}`,
    kind: 'anime',
    title,
    subtitle:
      languages.length > 0
        ? languages.slice(0, 3).join(' • ')
        : isMovie
          ? 'Multi-Audio Movie'
          : 'Hindi / Multi-Dub',
    poster,
    ...(banner ? { banner } : {}),
    ...(parsedYear && parsedYear >= 1950 ? { year: parsedYear } : {}),
    ...(raw?.rating ? { rating: String(raw.rating) } : {}),
    genres,
    description:
      String(raw?.overview || raw?.description || '').trim() ||
      `${title} — Multi-language dubbed animation & anime.`,
    source: 'toonplay',
    mediaType: isMovie ? 'movie' : 'tv',
  };
}

function mapRawList(list: unknown, forceMovie = false): CinemaItem[] {
  if (!Array.isArray(list)) return [];
  const out: CinemaItem[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    const item = normalizeToonPlayItem(entry as RawToonPlayItem, forceMovie);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export async function getToonPlayHome(): Promise<ToonPlayHomeResult> {
  if (homeCache && homeCache.expiresAt > Date.now()) {
    return homeCache.data;
  }

  try {
    const res = await fetch(`${ANIME_API_BASE}/home`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return homeCache?.data || { trending: [], latestReleases: [], popularSeries: [], popularMovies: [] };
    }

    const json = (await res.json()) as {
      success?: boolean;
      data?: {
        trending?: unknown[];
        latest_releases?: unknown[];
        popular_series?: unknown[];
        popular_movies?: unknown[];
      };
    };

    const data: ToonPlayHomeResult = {
      trending: mapRawList(json?.data?.trending),
      latestReleases: mapRawList(json?.data?.latest_releases),
      popularSeries: mapRawList(json?.data?.popular_series),
      popularMovies: mapRawList(json?.data?.popular_movies, true),
    };

    if (
      data.trending.length > 0 ||
      data.popularSeries.length > 0 ||
      data.popularMovies.length > 0
    ) {
      homeCache = { data, expiresAt: Date.now() + HOME_TTL_MS };
    }
    return data;
  } catch {
    return homeCache?.data || { trending: [], latestReleases: [], popularSeries: [], popularMovies: [] };
  }
}

export async function searchToonPlay(rawQuery: string): Promise<CinemaItem[]> {
  const q = rawQuery.trim();
  if (!q) return [];
  const key = q.toLowerCase();
  const cached = searchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  try {
    const res = await fetch(`${ANIME_API_BASE}/search?q=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return [];
    }
    const json = (await res.json()) as { data?: unknown[]; results?: unknown[] };
    const items = mapRawList(json?.data || json?.results || []);
    if (searchCache.size >= 100) {
      const oldest = searchCache.keys().next().value;
      if (oldest !== undefined) searchCache.delete(oldest);
    }
    searchCache.set(key, { items, expiresAt: Date.now() + SEARCH_TTL_MS });
    return items;
  } catch {
    return [];
  }
}

export async function getToonPlayEpisodes(
  rawId: string,
  seasonNumber = 1
): Promise<{
  episodes: ToonPlayEpisode[];
  seasons: CinemaSeasonInfo[];
  languages: string[];
}> {
  const cleanId = rawId.replace(/^tp:/i, '').trim();
  if (!cleanId) return { episodes: [], seasons: [], languages: [] };

  let entry = infoCache.get(cleanId);
  if (!entry || entry.expiresAt <= Date.now()) {
    try {
      const res = await fetch(`${ANIME_API_BASE}/info?id=${encodeURIComponent(cleanId)}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return { episodes: [], seasons: [], languages: [] };
      }
      const json = (await res.json()) as {
        anime?: {
          languages?: string[];
          seasonsList?: RawToonPlaySeason[];
          watchServers?: Array<{ name?: string; url?: string }>;
        };
      };

      const anime = json?.anime;
      const languages = Array.isArray(anime?.languages) ? anime.languages.filter(Boolean) : [];
      const seasonsList = Array.isArray(anime?.seasonsList) ? anime.seasonsList : [];
      const seasons: CinemaSeasonInfo[] = [];
      const seasonsMap = new Map<number, ToonPlayEpisode[]>();

      for (let i = 0; i < seasonsList.length; i++) {
        const s = seasonsList[i];
        const sNum = Number(s?.season) || i + 1;
        const eps: ToonPlayEpisode[] = [];
        for (let j = 0; j < (s?.episodes?.length || 0); j++) {
          const ep = s.episodes![j];
          const epId = String(ep?.id || '').trim();
          if (!epId) continue;
          eps.push({
            number: Number(ep?.number) || j + 1,
            title: String(ep?.title || `Episode ${j + 1}`).trim(),
            id: epId,
            ...(ep?.image ? { image: String(ep.image) } : {}),
          });
        }
        if (eps.length > 0) {
          seasons.push({
            season: sNum,
            episodeCount: eps.length,
          });
          seasonsMap.set(sNum, eps);
        }
      }

      const isMovie = seasonsMap.size === 0 && /^movies[-_/]/i.test(cleanId);
      if (isMovie) {
        const moviePath = cleanId.replace(/^movies[-_]/i, 'movies/');
        seasonsMap.set(1, [{ number: 1, title: 'Full Movie', id: moviePath }]);
      }

      entry = {
        seasons,
        seasonsMap,
        languages,
        isMovie,
        expiresAt: Date.now() + INFO_TTL_MS,
      };
      if (infoCache.size >= 150) {
        const oldest = infoCache.keys().next().value;
        if (oldest !== undefined) infoCache.delete(oldest);
      }
      infoCache.set(cleanId, entry);
    } catch {
      return { episodes: [], seasons: [], languages: [] };
    }
  }

  const targetSeason = entry.seasonsMap.has(seasonNumber)
    ? seasonNumber
    : entry.seasons[0]?.season || 1;

  return {
    episodes: entry.seasonsMap.get(targetSeason) || [],
    seasons: entry.seasons,
    languages: entry.languages,
  };
}

export async function getToonPlayServers(episodeId: string): Promise<ToonPlayServer[]> {
  const cleanEp = episodeId.replace(/^\/+|\/+$/g, '').trim();
  if (!cleanEp) return [];

  const targetUrl = /^https?:\/\//i.test(cleanEp)
    ? cleanEp
    : `${ANIME_SITE_BASE}/${cleanEp}/`;

  try {
    const res = await fetch(`${EXTRACT_API_BASE}?url=${encodeURIComponent(targetUrl)}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return [];
    }

    const json = (await res.json()) as {
      success?: boolean;
      data?: {
        watchServers?: Array<{ name?: string; url?: string }>;
        videoPlayerUrls?: string[];
      };
    };

    const rawServers = json?.data?.watchServers || [];
    const servers: ToonPlayServer[] = [];
    const seenUrls = new Set<string>();

    const addServer = (serverName: string, iframe: string, type: 'sub' | 'dub' = 'dub') => {
      if (!iframe || !/^https:\/\//i.test(iframe) || seenUrls.has(iframe)) return;
      if (/pixdrive\.cfd/i.test(iframe)) return;
      seenUrls.add(iframe);
      servers.push({ serverName, iframe, type });
    };

    for (const srv of rawServers) {
      const url = String(srv?.url || '').trim();
      if (!url) continue;

      // Decode multi-language plyr/player.php?data=<base64> wrapper into clean per-language servers
      if (url.includes('player.php?data=')) {
        try {
          const parsed = new URL(url);
          const b64 = parsed.searchParams.get('data');
          if (b64) {
            const decoded = Buffer.from(b64, 'base64').toString('utf8');
            const tracks = JSON.parse(decoded) as Array<{ language?: string; link?: string }>;
            if (Array.isArray(tracks)) {
              for (const tr of tracks) {
                const lang = String(tr?.language || '').trim();
                const link = String(tr?.link || '').trim();
                if (link) {
                  addServer(
                    lang ? `${lang} • Multi-Audio` : 'Multi-Audio',
                    link,
                    /jap|sub/i.test(lang) ? 'sub' : 'dub'
                  );
                }
              }
              continue;
            }
          }
        } catch {
          // fallback to adding raw URL below if decode fails
        }
      }

      let hostLabel = 'HD Mirror';
      try {
        const host = new URL(url).hostname.replace(/^www\./, '').split('.')[0];
        if (host && !/animesalt|toonplay/i.test(host)) {
          hostLabel = `${host.charAt(0).toUpperCase() + host.slice(1)} HD`;
        }
      } catch {
        // keep default label
      }
      addServer(hostLabel, url, 'dub');
    }

    return servers;
  } catch {
    return [];
  }
}
