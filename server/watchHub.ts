import { load } from 'cheerio';
import type { CinemaItem, CinemaSeasonInfo, VideoEpisode, WatchHubPayload } from '../src/types/media.js';
import { fetchAllAnimeCatalog } from './allanime.js';
import { getToonPlayHome } from './toonplay.js';
import { getMovieCatalogFallback, getTvSeriesCatalog } from './torrentclaw.js';

const WATCH_HUB_TTL_MS = 15 * 60 * 1000; // 15 minutes
const DEGRADED_WATCH_HUB_TTL_MS = 30 * 1000; // 30 seconds on fallback so full catalog recovers rapidly
const FETCH_TIMEOUT_MS = 9500;

export const CINEMETA_ORIGINS = [
  'https://v3-cinemeta.strem.io',
  'https://cinemeta-catalogs.strem.io/top',
] as const;
const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';
const ITUNES_TOP_MOVIES_URL = 'https://itunes.apple.com/us/rss/topmovies/limit=30/json';
const TVMAZE_SHOWS_URL = 'https://api.tvmaze.com/shows?page=0';
export const CINEMA_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IMDB_ID_RE = /^tt\d{5,10}$/i;
const DEFAULT_MOVIE_DESC = 'Streamable directly in Liquid Glass Cinema in high definition.';
const DEFAULT_TV_DESC = 'Streamable directly in Liquid Glass Cinema.';

interface WatchHubCacheEntry {
  payload: WatchHubPayload;
  builtAt: number;
  degraded: boolean;
}

interface MappedCinemetaItem {
  item: CinemaItem;
  hasLandscapeBanner: boolean;
  hasRichDescription: boolean;
  hasRating: boolean;
  popularity: number;
}

let watchHubCache: WatchHubCacheEntry | null = null;
let watchHubInflight: Promise<WatchHubPayload> | null = null;

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractImdbId(meta: any): string | undefined {
  if (typeof meta?.id === 'string' && IMDB_ID_RE.test(meta.id.trim())) {
    return meta.id.trim();
  }
  if (typeof meta?.imdb_id === 'string' && IMDB_ID_RE.test(meta.imdb_id.trim())) {
    return meta.imdb_id.trim();
  }
  return undefined;
}

function resolveLogoUrl(meta: any, imdbId?: string): string | undefined {
  if (typeof meta?.logo === 'string' && meta.logo.trim()) {
    return meta.logo.trim();
  }
  if (imdbId && imdbId.startsWith('tt')) {
    return `https://images.metahub.space/logo/medium/${imdbId}/img`;
  }
  return undefined;
}

function upgradePosterUrl(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return '';
  return s
    .replace('/poster/small/', '/poster/large/')
    .replace('/poster/medium/', '/poster/large/');
}

function upgradeBannerUrl(rawBackground: unknown, fallbackPoster: string): string {
  const bg = typeof rawBackground === 'string' ? rawBackground.trim() : '';
  if (bg) {
    return bg
      .replace('/background/small/', '/background/large/')
      .replace('/background/medium/', '/background/large/');
  }
  return fallbackPoster;
}

function buildTvSeasonData(
  itemId: string,
  videos: any[] | undefined,
  thumbnail: string
): { seasons?: CinemaSeasonInfo[]; episodes?: VideoEpisode[] } {
  if (!Array.isArray(videos) || videos.length === 0) return {};
  const counts = new Map<number, number>();
  for (const v of videos) {
    const sNum = Number(v?.season);
    if (Number.isInteger(sNum) && sNum > 0) {
      counts.set(sNum, (counts.get(sNum) || 0) + 1);
    }
  }
  if (counts.size === 0) return {};

  const seasons: CinemaSeasonInfo[] = Array.from(counts.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([season, episodeCount]) => ({ season, episodeCount }));

  const firstSeason = seasons.find((s) => s.season === 1) || seasons[0];
  if (!firstSeason || firstSeason.episodeCount <= 0) {
    return { seasons };
  }

  const epCount = Math.min(firstSeason.episodeCount, 100);
  const episodes: VideoEpisode[] = [];
  for (let ep = 1; ep <= epCount; ep++) {
    episodes.push({
      id: `${itemId}-s${firstSeason.season}-e${ep}`,
      number: ep,
      title: `Episode ${ep}`,
      thumbnail,
    });
  }
  return { seasons, episodes };
}

function mapCinemetaMeta(meta: any, mediaType: 'movie' | 'tv'): MappedCinemetaItem | null {
  const posterUrl = upgradePosterUrl(meta?.poster);
  if (!posterUrl) return null;

  const tmdbNumeric = meta?.moviedb_id ? Number(meta.moviedb_id) : undefined;
  const tmdbId = tmdbNumeric && Number.isFinite(tmdbNumeric) && tmdbNumeric > 0 ? tmdbNumeric : undefined;
  const imdbId = extractImdbId(meta);
  if (!tmdbId && !imdbId && !meta?.id) return null;

  const hasLandscapeBanner = typeof meta?.background === 'string' && meta.background.trim().length > 0;
  const bannerUrl = upgradeBannerUrl(meta?.background, posterUrl);
  const logoUrl = resolveLogoUrl(meta, imdbId);

  const yearStr = String(meta?.year || meta?.releaseInfo || '').slice(0, 4);
  const parsedYear = yearStr ? Number(yearStr) : undefined;
  const year = parsedYear && Number.isFinite(parsedYear) && parsedYear > 1800 ? parsedYear : undefined;

  const hasRating = Boolean(meta?.imdbRating && String(meta.imdbRating).trim());
  const ratingStr = hasRating ? `${String(meta.imdbRating).trim()} ★` : 'HD';

  const rawDesc = typeof meta?.description === 'string' ? meta.description.trim() : '';
  const hasRichDescription = rawDesc.length >= 25;
  const description = rawDesc || (mediaType === 'tv' ? DEFAULT_TV_DESC : DEFAULT_MOVIE_DESC);

  const genres =
    Array.isArray(meta?.genres) && meta.genres.length > 0
      ? meta.genres.slice(0, 3)
      : Array.isArray(meta?.genre) && meta.genre.length > 0
      ? meta.genre.slice(0, 3)
      : mediaType === 'tv'
      ? ['TV Series']
      : ['Featured', 'Cinema'];

  const trailerYoutubeId =
    Array.isArray(meta?.trailers) && meta.trailers[0]?.source
      ? String(meta.trailers[0].source)
      : undefined;

  const id =
    mediaType === 'tv'
      ? tmdbId
        ? `tmdb-tv-${tmdbId}`
        : `imdb-${meta.id}`
      : tmdbId
      ? `tmdb-${tmdbId}`
      : `imdb-${meta.id}`;

  const tvData =
    mediaType === 'tv' ? buildTvSeasonData(id, meta?.videos, bannerUrl || posterUrl) : {};

  const subtitle =
    mediaType === 'tv'
      ? `${year ? `${year} • ` : ''}${ratingStr} • ${
          tvData.seasons && tvData.seasons.length > 0
            ? `${tvData.seasons.length} Season${tvData.seasons.length > 1 ? 's' : ''}`
            : 'TV Series'
        }`
      : `${year ? `${year} • ` : ''}${ratingStr} • HD Stream`;

  const popularity = Number(meta?.popularities?.moviedb || meta?.popularities?.trakt || 0);

  const item: CinemaItem = {
    id,
    tmdbId,
    imdbId,
    kind: 'movie',
    mediaType,
    hasTorrents: true,
    title: meta?.name || (mediaType === 'tv' ? 'TV Series' : 'Movie'),
    subtitle,
    poster: posterUrl,
    banner: bannerUrl,
    logo: logoUrl,
    year,
    rating: ratingStr,
    genres,
    description,
    trailerYoutubeId,
    durationLabel: typeof meta?.runtime === 'string' ? meta.runtime : undefined,
    ...tvData,
    source: 'tmdb',
  };

  return {
    item,
    hasLandscapeBanner,
    hasRichDescription,
    hasRating,
    popularity: Number.isFinite(popularity) ? popularity : 0,
  };
}

function sortMappedCinemetaItems(items: MappedCinemetaItem[]): MappedCinemetaItem[] {
  return [...items].sort((a, b) => {
    if (a.hasLandscapeBanner !== b.hasLandscapeBanner) {
      return a.hasLandscapeBanner ? -1 : 1;
    }
    if (a.hasRating !== b.hasRating) {
      return a.hasRating ? -1 : 1;
    }
    const aModern = (a.item.year || 0) >= 2000 ? 1 : 0;
    const bModern = (b.item.year || 0) >= 2000 ? 1 : 0;
    if (aModern !== bModern) {
      return bModern - aModern;
    }
    return b.popularity - a.popularity;
  });
}

function cleanPlainSummary(raw: unknown): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return '';
  return load(val).text().replace(/\s+/g, ' ').trim();
}

function toSafeHttpImageUrl(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

/** Fetch Cinemeta catalog across primary and mirror Stremio catalog origins. */
export async function fetchCinemetaCatalogJson(catalogPath: string): Promise<{ metas?: any[] } | null> {
  const normalizedPath = catalogPath.startsWith('/') ? catalogPath : `/${catalogPath}`;
  const isSearchPath = normalizedPath.includes('/search=');
  for (const origin of CINEMETA_ORIGINS) {
    try {
      const res = await fetch(`${origin}${normalizedPath}`, {
        headers: {
          'User-Agent': CINEMA_USER_AGENT,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        continue;
      }
      const json = (await res.json()) as { metas?: any[] };
      if (Array.isArray(json?.metas) && (json.metas.length > 0 || isSearchPath)) {
        return json;
      }
    } catch {
      // try next Cinemeta origin
    }
  }
  return null;
}

async function fetchCinemetaCatalog(
  catalogPath: string,
  mediaType: 'movie' | 'tv'
): Promise<MappedCinemetaItem[]> {
  const json = await fetchCinemetaCatalogJson(catalogPath);
  if (!json?.metas) return [];
  const mapped: MappedCinemetaItem[] = [];
  for (const meta of json.metas) {
    if (!meta?.poster || (!meta?.moviedb_id && !meta?.id)) continue;
    const entry = mapCinemetaMeta(meta, mediaType);
    if (entry) mapped.push(entry);
  }
  return sortMappedCinemetaItems(mapped);
}

/** Key-free public Apple iTunes Top Movies RSS fallback when Cinemeta is unreachable. */
export async function fetchITunesTopMovies(): Promise<CinemaItem[]> {
  try {
    const res = await fetch(ITUNES_TOP_MOVIES_URL, {
      headers: { 'User-Agent': CINEMA_USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return [];
    }
    const json = (await res.json()) as { feed?: { entry?: any[] } };
    const entries = Array.isArray(json?.feed?.entry) ? json.feed.entry : [];
    const items: CinemaItem[] = [];

    for (const entry of entries) {
      const title = String(entry?.['im:name']?.label || '').trim();
      if (!title) continue;
      const images = Array.isArray(entry?.['im:image']) ? entry['im:image'] : [];
      const bestImg = images[images.length - 1]?.label || images[0]?.label || '';
      const poster = toSafeHttpImageUrl(
        typeof bestImg === 'string'
          ? bestImg.replace(/\/\d+x\d+bb\./i, '/1000x1000bb.')
          : ''
      );
      if (!poster) continue;

      const rawId = String(entry?.id?.attributes?.['im:id'] || '').trim() || normalizeTitleKey(title).replace(/\s+/g, '-');
      const relDate = String(entry?.['im:releaseDate']?.label || '').slice(0, 4);
      const yearNum = relDate && /^\d{4}$/.test(relDate) ? Number(relDate) : undefined;
      const genreLabel = String(entry?.category?.attributes?.label || 'Cinema').trim();
      const summary = cleanPlainSummary(entry?.summary?.label);

      items.push({
        id: `itunes-${rawId}`,
        kind: 'movie',
        mediaType: 'movie',
        hasTorrents: true,
        title,
        subtitle: `${yearNum ? `${yearNum} • ` : ''}${genreLabel} • HD Stream`,
        poster,
        banner: poster,
        year: yearNum,
        rating: 'HD',
        genres: [genreLabel, 'Featured'].filter((v, idx, arr) => v && arr.indexOf(v) === idx),
        description: summary || DEFAULT_MOVIE_DESC,
        source: 'tmdb',
      });
    }

    return items;
  } catch {
    return [];
  }
}

/** Key-free TVMaze shows fallback when Cinemeta TV + TorrentClaw return too few series. */
export async function fetchTvMazeShowsFallback(): Promise<CinemaItem[]> {
  try {
    const res = await fetch(TVMAZE_SHOWS_URL, {
      headers: { 'User-Agent': CINEMA_USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return [];
    }
    const shows = (await res.json()) as any[];
    if (!Array.isArray(shows)) return [];

    const ranked = [...shows]
      .filter((s) => Boolean(s?.name && (s?.image?.original || s?.image?.medium)))
      .sort((a, b) => Number(b?.weight || 0) - Number(a?.weight || 0))
      .slice(0, 24);

    return ranked.map((s): CinemaItem => {
      const imdbId =
        typeof s?.externals?.imdb === 'string' && IMDB_ID_RE.test(s.externals.imdb)
          ? s.externals.imdb
          : undefined;
      const poster = toSafeHttpImageUrl(s.image?.original || s.image?.medium);
      const banner =
        imdbId
          ? `https://images.metahub.space/background/large/${imdbId}/img`
          : poster;
      const yearStr = String(s?.premiered || '').slice(0, 4);
      const year = yearStr && /^\d{4}$/.test(yearStr) ? Number(yearStr) : undefined;
      const ratingNum = Number(s?.rating?.average);
      const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? `${ratingNum.toFixed(1)} ★` : 'HD';
      const genres = Array.isArray(s?.genres) && s.genres.length > 0 ? s.genres.slice(0, 3) : ['TV Series'];
      const summary = cleanPlainSummary(s?.summary);

      return {
        id: imdbId ? `imdb-${imdbId}` : `tvmaze-${s.id}`,
        imdbId,
        kind: 'movie',
        mediaType: 'tv',
        hasTorrents: true,
        title: String(s.name),
        subtitle: `${year ? `${year} • ` : ''}${rating} • TV Series`,
        poster,
        banner,
        logo: imdbId ? `https://images.metahub.space/logo/medium/${imdbId}/img` : undefined,
        year,
        rating,
        genres,
        description: summary || DEFAULT_TV_DESC,
        source: 'tmdb',
      };
    });
  } catch {
    return [];
  }
}

function selectHeroItems(candidates: MappedCinemetaItem[], count = 5): CinemaItem[] {
  const selected: CinemaItem[] = [];
  const seenIds = new Set<string>();
  const seenBanners = new Set<string>();

  const tryPick = (requireRichDesc: boolean, requireYear: boolean, requireLandscape: boolean) => {
    for (const entry of candidates) {
      if (selected.length >= count) break;
      const { item } = entry;
      if (seenIds.has(item.id)) continue;
      if (!item.banner || seenBanners.has(item.banner)) continue;
      if (requireLandscape && !entry.hasLandscapeBanner) continue;
      if (requireRichDesc && !entry.hasRichDescription) continue;
      if (requireYear && !item.year) continue;
      seenIds.add(item.id);
      seenBanners.add(item.banner);
      selected.push(item);
    }
  };

  tryPick(true, true, true);
  if (selected.length < count) tryPick(false, true, true);
  if (selected.length < count) tryPick(false, false, false);

  return selected;
}

function selectTop10(candidates: MappedCinemetaItem[], count = 10): CinemaItem[] {
  const selected: CinemaItem[] = [];
  const seenIds = new Set<string>();

  for (const entry of candidates) {
    if (selected.length >= count) break;
    if (!entry.hasLandscapeBanner || !entry.item.banner) continue;
    if (seenIds.has(entry.item.id)) continue;
    seenIds.add(entry.item.id);
    selected.push(entry.item);
  }

  if (selected.length < count) {
    for (const entry of candidates) {
      if (selected.length >= count) break;
      if (!entry.item.banner || seenIds.has(entry.item.id)) continue;
      seenIds.add(entry.item.id);
      selected.push(entry.item);
    }
  }

  return selected;
}

function buildTvSeriesRail(
  tcShows: CinemaItem[],
  cinemetaSeries: MappedCinemetaItem[],
  targetCount = 16
): CinemaItem[] {
  const byImdb = new Map<string, MappedCinemetaItem>();
  const byTmdb = new Map<number, MappedCinemetaItem>();
  const byTitle = new Map<string, MappedCinemetaItem>();

  for (const entry of cinemetaSeries) {
    const { item } = entry;
    if (item.imdbId) byImdb.set(item.imdbId.toLowerCase(), entry);
    if (item.tmdbId) byTmdb.set(item.tmdbId, entry);
    byTitle.set(normalizeTitleKey(item.title), entry);
  }

  const enriched: Array<{ item: CinemaItem; isRich: boolean }> = [];
  const seenKeys = new Set<string>();

  const registerSeen = (item: CinemaItem) => {
    if (item.imdbId) seenKeys.add(`imdb:${item.imdbId.toLowerCase()}`);
    if (item.tmdbId) seenKeys.add(`tmdb:${item.tmdbId}`);
    seenKeys.add(`title:${normalizeTitleKey(item.title)}`);
  };

  const isAlreadySeen = (item: CinemaItem): boolean => {
    if (item.imdbId && seenKeys.has(`imdb:${item.imdbId.toLowerCase()}`)) return true;
    if (item.tmdbId && seenKeys.has(`tmdb:${item.tmdbId}`)) return true;
    return seenKeys.has(`title:${normalizeTitleKey(item.title)}`);
  };

  for (const show of tcShows) {
    if (isAlreadySeen(show)) continue;
    const match =
      (show.imdbId ? byImdb.get(show.imdbId.toLowerCase()) : undefined) ||
      (show.tmdbId ? byTmdb.get(show.tmdbId) : undefined) ||
      byTitle.get(normalizeTitleKey(show.title));

    const imdbId = show.imdbId || match?.item.imdbId;
    const tmdbId = show.tmdbId || match?.item.tmdbId;
    const hasOwnLandscape = Boolean(show.banner && show.banner !== show.poster);
    const banner = hasOwnLandscape
      ? show.banner
      : match?.hasLandscapeBanner
      ? match.item.banner
      : show.banner || match?.item.banner || show.poster;
    const logo =
      show.logo ||
      match?.item.logo ||
      (imdbId && imdbId.startsWith('tt')
        ? `https://images.metahub.space/logo/medium/${imdbId}/img`
        : undefined);

    const merged: CinemaItem = {
      ...show,
      imdbId,
      tmdbId,
      banner,
      logo,
      trailerYoutubeId: show.trailerYoutubeId || match?.item.trailerYoutubeId,
      durationLabel: show.durationLabel || match?.item.durationLabel,
    };

    const hasLandscape = hasOwnLandscape || Boolean(match?.hasLandscapeBanner);
    const isRich = Boolean(hasLandscape && imdbId && tmdbId && logo);
    registerSeen(merged);
    enriched.push({ item: merged, isRich });
  }

  // Prefer shows with full landscape banner + imdbId + tmdbId + logo first
  const ordered: CinemaItem[] = [
    ...enriched.filter((e) => e.isRich).map((e) => e.item),
    ...enriched.filter((e) => !e.isRich).map((e) => e.item),
  ];

  // Supplement with Cinemeta series if under targetCount (or if rich shows < 12)
  const richCount = enriched.filter((e) => e.isRich).length;
  if (ordered.length < targetCount || richCount < 12) {
    const richOrdered = enriched.filter((e) => e.isRich).map((e) => e.item);
    const nonRichOrdered = enriched.filter((e) => !e.isRich).map((e) => e.item);
    const combined: CinemaItem[] = [...richOrdered];

    for (const entry of cinemetaSeries) {
      if (combined.length >= targetCount) break;
      if (isAlreadySeen(entry.item)) continue;
      registerSeen(entry.item);
      combined.push(entry.item);
    }

    for (const item of nonRichOrdered) {
      if (combined.length >= targetCount) break;
      combined.push(item);
    }

    return combined.slice(0, targetCount);
  }

  return ordered.slice(0, targetCount);
}

const ANILIST_SERIES_QUERY = `
  query {
    Page(page: 1, perPage: 16) {
      media(type: ANIME, format_in: [TV, ONA, OVA, SPECIAL], sort: TRENDING_DESC, isAdult: false) {
        id
        title { romaji english }
        description(asHtml: false)
        seasonYear
        averageScore
        episodes
        duration
        genres
        coverImage { extraLarge large color }
        bannerImage
        trailer { id site }
        streamingEpisodes { title thumbnail url }
      }
    }
  }
`;

const ANILIST_MOVIES_QUERY = `
  query {
    Page(page: 1, perPage: 16) {
      media(type: ANIME, format: MOVIE, sort: POPULARITY_DESC, isAdult: false) {
        id
        title { romaji english }
        description(asHtml: false)
        seasonYear
        averageScore
        episodes
        duration
        genres
        coverImage { extraLarge large color }
        bannerImage
        trailer { id site }
      }
    }
  }
`;

function mapAniListMedia(m: any, mode: 'series' | 'movie'): CinemaItem {
  const title = m.title?.english || m.title?.romaji || 'Anime';
  const poster = m.coverImage?.extraLarge || m.coverImage?.large || '';
  const banner = m.bannerImage || m.coverImage?.extraLarge || '';
  const description = String(m.description || '').replace(/<[^>]+>/g, '').trim();
  const duration = typeof m.duration === 'number' && m.duration > 0 ? m.duration : undefined;

  const episodes: VideoEpisode[] =
    mode === 'movie'
      ? [
          {
            id: `anilist-${m.id}-ep-1`,
            number: 1,
            title,
            thumbnail: banner || poster || undefined,
          },
        ]
      : Array.from({ length: Math.min(Math.max(Number(m.episodes || 12), 1), 24) }, (_, idx) => {
          const ep = m.streamingEpisodes?.[idx];
          return {
            id: `anilist-${m.id}-ep-${idx + 1}`,
            number: idx + 1,
            title: ep?.title || `Episode ${idx + 1}`,
            thumbnail: ep?.thumbnail || banner || undefined,
          };
        });

  return {
    id: `anilist-${m.id}`,
    anilistId: m.id,
    kind: 'anime',
    mediaType: mode === 'movie' ? 'movie' : 'tv',
    title,
    subtitle:
      mode === 'movie'
        ? `${m.seasonYear || 'Film'} • ${duration ? `${duration} min` : 'Movie'}`
        : `${m.seasonYear || 'Series'} • ${m.episodes || '?'} eps`,
    poster,
    banner,
    year: typeof m.seasonYear === 'number' ? m.seasonYear : undefined,
    rating: m.averageScore ? `${(m.averageScore / 10).toFixed(1)} ★` : 'ANIME',
    genres: Array.isArray(m.genres) && m.genres.length > 0 ? m.genres.slice(0, 3) : ['Anime'],
    description: description || 'Streamable directly in Liquid Glass Cinema.',
    trailerYoutubeId: m.trailer?.site === 'youtube' && m.trailer?.id ? String(m.trailer.id) : undefined,
    durationLabel: duration ? `${duration} min` : undefined,
    episodes,
    source: 'anilist',
  };
}

const ANILIST_CATEGORY_RAILS_QUERY = `
  query {
    newest: Page(page: 1, perPage: 16) {
      media(type: ANIME, status: RELEASING, sort: START_DATE_DESC, isAdult: false) {
        id title { romaji english } description(asHtml: false) seasonYear averageScore episodes duration genres
        coverImage { extraLarge large color } bannerImage trailer { id site }
      }
    }
    airing: Page(page: 1, perPage: 16) {
      media(type: ANIME, status: RELEASING, sort: POPULARITY_DESC, isAdult: false) {
        id title { romaji english } description(asHtml: false) seasonYear averageScore episodes duration genres
        coverImage { extraLarge large color } bannerImage trailer { id site }
      }
    }
    upcoming: Page(page: 1, perPage: 16) {
      media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: false) {
        id title { romaji english } description(asHtml: false) seasonYear averageScore episodes duration genres
        coverImage { extraLarge large color } bannerImage trailer { id site }
      }
    }
    finished: Page(page: 1, perPage: 16) {
      media(type: ANIME, status: FINISHED, sort: END_DATE_DESC, isAdult: false) {
        id title { romaji english } description(asHtml: false) seasonYear averageScore episodes duration genres
        coverImage { extraLarge large color } bannerImage trailer { id site }
      }
    }
  }
`;

async function fetchAniListCategoryRails(): Promise<{
  newest: CinemaItem[];
  airing: CinemaItem[];
  upcoming: CinemaItem[];
  finished: CinemaItem[];
}> {
  try {
    const res = await fetch(ANILIST_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: ANILIST_CATEGORY_RAILS_QUERY }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { newest: [], airing: [], upcoming: [], finished: [] };
    }
    const json = (await res.json()) as {
      data?: {
        newest?: { media?: any[] };
        airing?: { media?: any[] };
        upcoming?: { media?: any[] };
        finished?: { media?: any[] };
      };
    };
    const mapList = (list?: any[]) => (Array.isArray(list) ? list.map((m) => mapAniListMedia(m, 'series')) : []);
    return {
      newest: mapList(json.data?.newest?.media),
      airing: mapList(json.data?.airing?.media),
      upcoming: mapList(json.data?.upcoming?.media),
      finished: mapList(json.data?.finished?.media),
    };
  } catch {
    return { newest: [], airing: [], upcoming: [], finished: [] };
  }
}

async function fetchAniListRail(mode: 'series' | 'movie'): Promise<CinemaItem[]> {
  const query = mode === 'movie' ? ANILIST_MOVIES_QUERY : ANILIST_SERIES_QUERY;
  const res = await fetch(ANILIST_GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return [];
  }

  const json = (await res.json()) as { data?: { Page?: { media?: any[] } } };
  const media = json.data?.Page?.media || [];
  return media.map((m) => mapAniListMedia(m, mode));
}

async function fetchAsianDramasCatalog(): Promise<CinemaItem[]> {
  const items: CinemaItem[] = [];
  const seen = new Set<string>();

  const addDramaItem = (rawTitle: string, rawPoster: string, slug: string, prefix: string) => {
    const clean = rawTitle.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 2) return;
    const yearMatch = clean.match(/\((19\d\d|20\d\d)\)\s*$/);
    const year = yearMatch ? Number(yearMatch[1]) : undefined;
    const title = clean.replace(/\s*\((?:19|20)\d{2}\)\s*$/, '').trim();
    const key = normalizeTitleKey(title);
    if (!title || !key || seen.has(key)) return;
    let poster = '';
    try {
      const parsed = new URL(rawPoster.trim(), 'https://dramanice.cl/');
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        poster = parsed.toString();
      }
    } catch {
      poster = '';
    }
    if (!poster) return;
    seen.add(key);
    items.push({
      id: `${prefix}-${slug}`,
      kind: 'movie',
      mediaType: 'tv',
      title,
      subtitle: year ? `${year} • Asian Drama` : 'Asian Drama',
      poster,
      banner: poster,
      year,
      rating: 'DRAMA',
      genres: ['Asian Drama', 'Series'],
      description: `${title} — Asian Drama Series.`,
      source: 'tvmaze',
    });
  };

  try {
    const res = await fetch('https://dramanice.cl/', {
      headers: { 'User-Agent': CINEMA_USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.ok) {
      const $ = load(await res.text());
      $('a[href*="/drama/"]').each((_i, el) => {
        if (items.length >= 24) return false;
        const href = ($(el).attr('href') || '').trim();
        const m = /\/drama\/([a-z0-9._-]+)\/?$/i.exec(href);
        if (!m) return;
        const img = $(el).find('img').first();
        const poster = img.attr('data-original') || img.attr('data-src') || img.attr('src') || '';
        const title = $(el).attr('title') || $(el).find('h3, .title').first().text() || $(el).text();
        addDramaItem(title, poster, m[1].toLowerCase(), 'dn-tv');
      });
    }
  } catch {
    // non-fatal drama catalog fetch
  }

  // Fallback to TVMaze top K-Dramas & C-Dramas (batched gently to avoid TVMaze 429 rate limits)
  if (items.length < 6) {
    const fallbackTitles = [
      'Crash Landing on You',
      'Squid Game',
      'All of Us Are Dead',
      'Sweet Home',
      'Alchemy of Souls',
      'Itaewon Class',
      'My Demon',
      'Queen of Tears',
      'Business Proposal',
      'Weak Hero',
      'Alice in Borderland',
      'Extraordinary Attorney Woo',
      'The Glory',
      'Vincenzo',
      'Moving',
      'Kingdom',
      'The Untamed',
      'Hidden Love',
      'Love Between Fairy and Devil',
      'Falling Into Your Smile',
      'Lighter & Princess',
      'Go Ahead',
      'Meteor Garden',
      'Joy of Life',
    ];

    const pushTvMazeShow = (show: any) => {
      if (!show || items.length >= 24) return;
      const title = String(show.name || '').trim();
      const key = normalizeTitleKey(title);
      const poster = String(show.image?.original || show.image?.medium || '').trim();
      if (!title || !key || seen.has(key) || !poster) return;
      seen.add(key);
      const imdbId =
        typeof show.externals?.imdb === 'string' && IMDB_ID_RE.test(show.externals.imdb)
          ? show.externals.imdb
          : undefined;
      const year =
        typeof show.premiered === 'string' ? Number(show.premiered.slice(0, 4)) || undefined : undefined;
      const ratingNum = typeof show.rating?.average === 'number' ? show.rating.average : undefined;
      items.push({
        id: imdbId || `tvmaze-${show.id}`,
        ...(imdbId ? { imdbId } : {}),
        kind: 'movie',
        mediaType: 'tv',
        title,
        subtitle: year ? `${year} • Asian Drama` : 'Asian Drama',
        poster,
        banner: poster,
        ...(year ? { year } : {}),
        rating: ratingNum ? `${ratingNum.toFixed(1)} ★` : 'DRAMA',
        genres:
          Array.isArray(show.genres) && show.genres.length > 0
            ? show.genres.slice(0, 3)
            : ['Asian Drama', 'Series'],
        description:
          String(show.summary || '').replace(/<[^>]+>/g, '').trim() || `${title} — Asian Drama Series.`,
        source: 'tvmaze',
      });
    };

    const BATCH_SIZE = 3;
    for (let i = 0; i < fallbackTitles.length && items.length < 24; i += BATCH_SIZE) {
      const batch = fallbackTitles.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        batch.map((q) =>
          fetch(`https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(q)}`, {
            headers: { 'User-Agent': CINEMA_USER_AGENT, Accept: 'application/json' },
            signal: AbortSignal.timeout(6000),
          }).then((r) => (r.ok ? (r.json() as Promise<any>) : null))
        )
      );
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) pushTvMazeShow(r.value);
      }
      if (i + BATCH_SIZE < fallbackTitles.length && items.length < 24) {
        await new Promise((r) => setTimeout(r, 450));
      }
    }
  }

  return items.slice(0, 24);
}

async function buildWatchHubPayload(): Promise<{ payload: WatchHubPayload; degraded: boolean }> {
  const [
    topMoviesRes,
    tcTvRes,
    cinemetaTvRes,
    animeSeriesRes,
    animeMoviesRes,
    animeCategoriesRes,
    allAnimeSeriesRes,
    allAnimeLatestRes,
    allAnimeMoviesRes,
    actionRes,
    thrillerRes,
    dramasRes,
    toonPlayRes,
  ] = await Promise.allSettled([
    fetchCinemetaCatalog('/catalog/movie/top.json', 'movie'),
    getTvSeriesCatalog({}),
    fetchCinemetaCatalog('/catalog/series/top.json', 'tv'),
    fetchAniListRail('series'),
    fetchAniListRail('movie'),
    fetchAniListCategoryRails(),
    fetchAllAnimeCatalog({ mode: 'series', limit: 24 }),
    fetchAllAnimeCatalog({ mode: 'latest', limit: 16 }),
    fetchAllAnimeCatalog({ mode: 'movie', limit: 20 }),
    fetchCinemetaCatalog('/catalog/movie/top/genre=Action.json', 'movie'),
    fetchCinemetaCatalog('/catalog/movie/top/genre=Thriller.json', 'movie'),
    fetchAsianDramasCatalog(),
    getToonPlayHome(),
  ]);

  const topMoviesMapped = topMoviesRes.status === 'fulfilled' ? topMoviesRes.value : [];
  const usedMovieFallback = topMoviesMapped.length === 0;

  let hero: CinemaItem[] = [];
  let movies: CinemaItem[] = [];
  let top10: CinemaItem[] = [];

  if (!usedMovieFallback) {
    hero = selectHeroItems(topMoviesMapped, 5);
    movies = topMoviesMapped.slice(0, 28).map((entry) => entry.item);
    top10 = selectTop10(topMoviesMapped, 10);
  } else {
    const [tcFallback, itunesFallback] = await Promise.allSettled([
      getMovieCatalogFallback({}),
      fetchITunesTopMovies(),
    ]);
    const mergedFallback: CinemaItem[] = [];
    const seenFallback = new Set<string>();
    const appendItems = (list: CinemaItem[]) => {
      for (const m of list) {
        const key = normalizeTitleKey(m.title) || m.id;
        if (seenFallback.has(key)) continue;
        seenFallback.add(key);
        mergedFallback.push(m);
      }
    };
    if (tcFallback.status === 'fulfilled') appendItems(tcFallback.value);
    if (itunesFallback.status === 'fulfilled') appendItems(itunesFallback.value);

    movies = mergedFallback.slice(0, 28);
    hero = mergedFallback.filter((m) => Boolean(m.banner && m.description && m.year)).slice(0, 5);
    if (hero.length === 0) hero = mergedFallback.slice(0, 5);
    top10 = mergedFallback.filter((m) => Boolean(m.banner)).slice(0, 10);
  }

  const tcShows = tcTvRes.status === 'fulfilled' ? tcTvRes.value : [];
  const cinemetaSeries = cinemetaTvRes.status === 'fulfilled' ? cinemetaTvRes.value : [];
  let tvSeries = buildTvSeriesRail(tcShows, cinemetaSeries, 24);
  let usedTvFallback = false;
  if (tvSeries.length < 6) {
    usedTvFallback = true;
    const tvMazeShows = await fetchTvMazeShowsFallback();
    if (tvMazeShows.length > 0) {
      const seenKeys = new Set(tvSeries.map((s) => normalizeTitleKey(s.title) || s.id));
      for (const show of tvMazeShows) {
        if (tvSeries.length >= 24) break;
        const key = normalizeTitleKey(show.title) || show.id;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        tvSeries.push(show);
      }
    }
  }

  const mergeAnimeLists = (lists: CinemaItem[][], maxItems: number): CinemaItem[] => {
    const merged: CinemaItem[] = [];
    const seen = new Set<string>();
    for (const list of lists) {
      for (const item of list) {
        if (merged.length >= maxItems) return merged;
        const key = item.anilistId
          ? `anilist-${item.anilistId}`
          : normalizeTitleKey(item.title) || item.id;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }
    }
    return merged;
  };

  const categoryRails =
    animeCategoriesRes.status === 'fulfilled'
      ? animeCategoriesRes.value
      : { newest: [], airing: [], upcoming: [], finished: [] };
  const allAnimeLatest = allAnimeLatestRes.status === 'fulfilled' ? allAnimeLatestRes.value : [];
  const anilistSeries = animeSeriesRes.status === 'fulfilled' ? animeSeriesRes.value : [];
  const allAnimeSeries = allAnimeSeriesRes.status === 'fulfilled' ? allAnimeSeriesRes.value : [];

  // Newest: prioritise recently-aired titles (categoryRails.newest + allAnimeLatest)
  const animeNewest = mergeAnimeLists([categoryRails.newest, allAnimeLatest], 24);
  const animeTopAiring = mergeAnimeLists([categoryRails.airing], 20);
  const animeUpcoming = mergeAnimeLists([categoryRails.upcoming], 20);
  const animeJustFinished = mergeAnimeLists([categoryRails.finished], 20);

  // Top Trending: AniList series + all-anime series data (deliberately excludes allAnimeLatest
  // so the Top Trending rail differs from Newest)
  const anime = mergeAnimeLists(
    [
      anilistSeries,
      allAnimeSeries,
      animeTopAiring,
    ],
    40
  );
  const toonPlayHome =
    toonPlayRes.status === 'fulfilled'
      ? toonPlayRes.value
      : { trending: [], latestReleases: [], popularSeries: [], popularMovies: [] };

  const animeCartoons = mergeAnimeLists(
    [toonPlayHome.trending, toonPlayHome.popularSeries, toonPlayHome.latestReleases],
    36
  );

  const animeMovies = mergeAnimeLists(
    [
      animeMoviesRes.status === 'fulfilled' ? animeMoviesRes.value : [],
      allAnimeMoviesRes.status === 'fulfilled' ? allAnimeMoviesRes.value : [],
      toonPlayHome.popularMovies,
    ],
    36
  );
  const rawAction = actionRes.status === 'fulfilled' ? actionRes.value.slice(0, 24).map((e) => e.item) : [];
  const rawThriller =
    thrillerRes.status === 'fulfilled' ? thrillerRes.value.slice(0, 24).map((e) => e.item) : [];

  const action =
    rawAction.length > 0
      ? rawAction
      : movies.filter((m) => m.genres.some((g) => /action|adventure|sci-fi/i.test(g))).slice(0, 24);
  const thriller =
    rawThriller.length > 0
      ? rawThriller
      : movies.filter((m) => m.genres.some((g) => /thriller|mystery|crime|horror|drama/i.test(g))).slice(0, 24);

  const dramas = dramasRes.status === 'fulfilled' ? dramasRes.value : [];

  return {
    payload: {
      hero,
      movies,
      top10,
      tvSeries,
      anime,
      animeMovies,
      animeNewest,
      animeTopAiring,
      animeUpcoming,
      animeJustFinished,
      animeCartoons,
      action,
      thriller,
      dramas,
    },
    degraded:
      usedMovieFallback ||
      usedTvFallback ||
      anime.length < 15 ||
      animeMovies.length < 10 ||
      action.length < 12 ||
      thriller.length < 12 ||
      dramas.length < 8,
  };
}

/**
 * Returns the aggregated Watch Hub feed across Movies, TV Series, Anime Series,
 * Anime Movies, Action, and Thriller rails with stale-while-revalidate caching
 * and in-flight promise deduplication so watchers never wait on cache refreshes.
 */
export async function getWatchHubFeed(): Promise<WatchHubPayload> {
  const startRefresh = () => {
    if (watchHubInflight) return watchHubInflight;
    watchHubInflight = (async () => {
      const { payload, degraded } = await buildWatchHubPayload();
      const hasContent =
        payload.hero.length > 0 ||
        payload.movies.length > 0 ||
        payload.tvSeries.length > 0 ||
        payload.anime.length > 0 ||
        payload.animeMovies.length > 0 ||
        payload.action.length > 0 ||
        payload.thriller.length > 0;

      if (hasContent) {
        watchHubCache = { payload, builtAt: Date.now(), degraded };
      }
      return payload;
    })().finally(() => {
      watchHubInflight = null;
    });
    return watchHubInflight;
  };

  if (watchHubCache) {
    const ttl = watchHubCache.degraded ? DEGRADED_WATCH_HUB_TTL_MS : WATCH_HUB_TTL_MS;
    if (Date.now() - watchHubCache.builtAt >= ttl) {
      void startRefresh().catch(() => {});
    }
    return watchHubCache.payload;
  }

  return startRefresh();
}
