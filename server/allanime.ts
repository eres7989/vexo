import type { CinemaItem, VideoEpisode } from '../src/types/media.js';

const ALLANIME_API_URL = 'https://api.allanime.day/api';
const ALLANIME_REFERER = 'https://allanime.to';
const FETCH_TIMEOUT_MS = 8500;

interface AllAnimeEdge {
  _id?: string;
  name?: string;
  englishName?: string | null;
  thumbnail?: string | null;
  banner?: string | null;
  episodeCount?: string | number | null;
  description?: string | null;
  averageScore?: number | null;
  genres?: string[] | null;
  type?: string | null;
  airedStart?: { year?: number | null } | null;
  aniListId?: number | string | null;
  malId?: number | string | null;
}

const SHOWS_QUERY = `
  query ($search: SearchInput, $limit: Int, $page: Int) {
    shows(search: $search, limit: $limit, page: $page) {
      edges {
        _id
        name
        englishName
        thumbnail
        banner
        episodeCount
        description
        averageScore
        genres
        type
        airedStart
        aniListId
        malId
      }
    }
  }
`;

function upgradeAllAnimeCoverUrl(raw: string | null | undefined): string {
  const url = String(raw || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) return '';
  return url.replace('/cover/medium/', '/cover/large/');
}

function extractAnilistId(edge: AllAnimeEdge, posterUrl: string): number | undefined {
  const direct = Number(edge.aniListId);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const fromThumb = /\/bx(\d+)-/i.exec(posterUrl)?.[1];
  if (fromThumb) {
    const parsed = Number(fromThumb);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function mapAllAnimeEdge(edge: AllAnimeEdge, forceMovie = false): CinemaItem | null {
  const id = String(edge._id || '').trim();
  const title = String(edge.englishName || edge.name || '').trim();
  if (!id || !title) return null;

  const poster = upgradeAllAnimeCoverUrl(edge.thumbnail);
  if (!poster) return null;

  const bannerRaw = upgradeAllAnimeCoverUrl(edge.banner);
  const banner = bannerRaw || poster;
  const anilistId = extractAnilistId(edge, poster);
  const isMovie = forceMovie || /^movie$/i.test(String(edge.type || '').trim());
  const epCount = Math.max(1, Math.min(Number(edge.episodeCount || (isMovie ? 1 : 12)) || 12, 24));
  const year = typeof edge.airedStart?.year === 'number' && edge.airedStart.year > 1950 ? edge.airedStart.year : undefined;
  const score = typeof edge.averageScore === 'number' && edge.averageScore > 0 ? edge.averageScore : undefined;
  const genres = Array.isArray(edge.genres) && edge.genres.length > 0 ? edge.genres.slice(0, 3) : ['Anime'];
  const description = String(edge.description || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const episodes: VideoEpisode[] = isMovie
    ? [
        {
          id: anilistId ? `anilist-${anilistId}-ep-1` : `aa-${id}-ep-1`,
          number: 1,
          title,
          thumbnail: banner,
        },
      ]
    : Array.from({ length: epCount }, (_, idx) => ({
        id: anilistId ? `anilist-${anilistId}-ep-${idx + 1}` : `aa-${id}-ep-${idx + 1}`,
        number: idx + 1,
        title: `Episode ${idx + 1}`,
        thumbnail: banner,
      }));

  return {
    id: anilistId ? `anilist-${anilistId}` : `aa-${id}`,
    ...(anilistId ? { anilistId } : {}),
    kind: 'anime',
    mediaType: isMovie ? 'movie' : 'tv',
    title,
    subtitle: isMovie
      ? `${year || 'Film'} • Movie`
      : `${year || 'Series'} • ${edge.episodeCount || epCount} eps`,
    poster,
    banner,
    ...(year ? { year } : {}),
    rating: score ? `${(score / 10).toFixed(1)} ★` : 'ANIME',
    genres,
    description: description || 'Streamable directly in Liquid Glass Cinema.',
    episodes,
    source: 'anilist',
  };
}

export async function fetchAllAnimeCatalog(options: {
  query?: string;
  mode?: 'series' | 'movie' | 'latest';
  limit?: number;
} = {}): Promise<CinemaItem[]> {
  const q = String(options.query || '').trim();
  const mode = options.mode || 'series';
  const limit = Math.min(Math.max(options.limit ?? 24, 1), 40);

  const search: Record<string, unknown> = {
    allowAdult: false,
    sortBy: mode === 'latest' && !q ? 'Latest_Update' : 'Top',
  };
  if (q) search.query = q;
  if (mode === 'movie' && !q) search.types = ['Movie'];

  try {
    const res = await fetch(ALLANIME_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        Referer: ALLANIME_REFERER,
        Origin: ALLANIME_REFERER,
      },
      body: JSON.stringify({
        query: SHOWS_QUERY,
        variables: { search, limit, page: 1 },
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return [];
    }

    const json = (await res.json()) as { data?: { shows?: { edges?: AllAnimeEdge[] } } };
    const edges = json.data?.shows?.edges || [];
    const items: CinemaItem[] = [];
    for (const edge of edges) {
      const mapped = mapAllAnimeEdge(edge, mode === 'movie');
      if (mapped) items.push(mapped);
    }
    return items;
  } catch {
    return [];
  }
}
