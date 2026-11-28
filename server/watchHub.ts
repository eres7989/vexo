import type { CinemaItem, CinemaSeasonInfo, VideoEpisode, WatchHubPayload } from '../src/types/media.js';
import { getMovieCatalogFallback, getTvSeriesCatalog } from './torrentclaw.js';

const WATCH_HUB_TTL_MS = 15 * 60 * 1000; // 15 minutes
const FETCH_TIMEOUT_MS = 7000;

const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';
const USER_AGENT = 'SQUARE-Liquid-Glass/1.0';
const IMDB_ID_RE = /^tt\d{5,10}$/i;
const DEFAULT_MOVIE_DESC = 'Streamable directly in Liquid Glass Cinema in high definition.';
const DEFAULT_TV_DESC = 'Streamable directly in Liquid Glass Cinema.';

interface WatchHubCacheEntry {
  payload: WatchHubPayload;
  builtAt: number;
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

async function fetchCinemetaCatalog(
  catalogPath: string,
  mediaType: 'movie' | 'tv'
): Promise<MappedCinemetaItem[]> {
  const res = await fetch(`${CINEMETA_BASE}${catalogPath}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return [];
  }
  const json = (await res.json()) as { metas?: any[] };
  const mapped: MappedCinemetaItem[] = [];
  for (const meta of json.metas || []) {
    if (!meta?.poster || (!meta?.moviedb_id && !meta?.id)) continue;
    const entry = mapCinemetaMeta(meta, mediaType);
    if (entry) mapped.push(entry);
  }
  return sortMappedCinemetaItems(mapped);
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

  return media.map((m): CinemaItem => {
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
  });
}

async function buildWatchHubPayload(): Promise<WatchHubPayload> {
  const [
    topMoviesRes,
    tcTvRes,
    cinemetaTvRes,
    animeSeriesRes,
    animeMoviesRes,
    actionRes,
    thrillerRes,
  ] = await Promise.allSettled([
    fetchCinemetaCatalog('/catalog/movie/top.json', 'movie'),
    getTvSeriesCatalog({}),
    fetchCinemetaCatalog('/catalog/series/top.json', 'tv'),
    fetchAniListRail('series'),
    fetchAniListRail('movie'),
    fetchCinemetaCatalog('/catalog/movie/top/genre=Action.json', 'movie'),
    fetchCinemetaCatalog('/catalog/movie/top/genre=Thriller.json', 'movie'),
  ]);

  const topMoviesMapped = topMoviesRes.status === 'fulfilled' ? topMoviesRes.value : [];

  let hero: CinemaItem[] = [];
  let movies: CinemaItem[] = [];
  let top10: CinemaItem[] = [];

  if (topMoviesMapped.length > 0) {
    hero = selectHeroItems(topMoviesMapped, 5);
    movies = topMoviesMapped.slice(0, 18).map((entry) => entry.item);
    top10 = selectTop10(topMoviesMapped, 10);
  } else {
    try {
      const fallbackMovies = await getMovieCatalogFallback({});
      movies = fallbackMovies.slice(0, 18);
      hero = fallbackMovies.filter((m) => Boolean(m.banner && m.description && m.year)).slice(0, 5);
      if (hero.length === 0) hero = fallbackMovies.slice(0, 5);
      top10 = fallbackMovies.filter((m) => Boolean(m.banner)).slice(0, 10);
    } catch {
      movies = [];
      hero = [];
      top10 = [];
    }
  }

  const tcShows = tcTvRes.status === 'fulfilled' ? tcTvRes.value : [];
  const cinemetaSeries = cinemetaTvRes.status === 'fulfilled' ? cinemetaTvRes.value : [];
  const tvSeries = buildTvSeriesRail(tcShows, cinemetaSeries, 16);

  const anime = animeSeriesRes.status === 'fulfilled' ? animeSeriesRes.value.slice(0, 16) : [];
  const animeMovies = animeMoviesRes.status === 'fulfilled' ? animeMoviesRes.value.slice(0, 16) : [];
  const action = actionRes.status === 'fulfilled' ? actionRes.value.slice(0, 16).map((e) => e.item) : [];
  const thriller =
    thrillerRes.status === 'fulfilled' ? thrillerRes.value.slice(0, 16).map((e) => e.item) : [];

  return {
    hero,
    movies,
    top10,
    tvSeries,
    anime,
    animeMovies,
    action,
    thriller,
  };
}

/**
 * Returns the aggregated Watch Hub feed across Movies, TV Series, Anime Series,
 * Anime Movies, Action, and Thriller rails with a 15-minute cache and
 * in-flight promise deduplication.
 */
export async function getWatchHubFeed(): Promise<WatchHubPayload> {
  if (watchHubCache && Date.now() - watchHubCache.builtAt < WATCH_HUB_TTL_MS) {
    return watchHubCache.payload;
  }

  if (watchHubInflight) {
    return watchHubInflight;
  }

  watchHubInflight = (async () => {
    const payload = await buildWatchHubPayload();
    const hasContent =
      payload.hero.length > 0 ||
      payload.movies.length > 0 ||
      payload.tvSeries.length > 0 ||
      payload.anime.length > 0 ||
      payload.animeMovies.length > 0 ||
      payload.action.length > 0 ||
      payload.thriller.length > 0;

    if (hasContent) {
      watchHubCache = { payload, builtAt: Date.now() };
    }
    return payload;
  })().finally(() => {
    watchHubInflight = null;
  });

  return watchHubInflight;
}
