import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Clapperboard,
  Download,
  FolderOpen,
  Gamepad2,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Music2,
  Play,
  Search,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { AppTab, CinemaItem, GameItem, MangaItem, Track, UserPlaylist } from '../../types/media';
import type { DownloadableGameItem } from '../games/GameDownloadsModal';
import { triggerTrackDownload } from '../../utils/musicDownload';
import { MediaImage } from '../glass/MediaImage';

type SearchContext = AppTab | 'all';
type CinemaTypeFilter = 'all' | 'movies' | 'tv' | 'local';
type AnimeTypeFilter = 'all' | 'series' | 'movies';
type MusicSourceFilter = 'all' | 'ytmusic' | 'saavn' | 'audius' | 'local';
type GameModeFilter = 'all' | 'pc' | 'web' | 'retro' | 'local';
type LibraryScopeFilter = 'all' | 'playlists' | 'audio' | 'video' | 'roms';

const CONTEXT_META: Record<
  SearchContext,
  { badge: string; shortLabel: string; placeholder: string }
> = {
  cinema: {
    badge: 'Movies & TV Search',
    shortLabel: 'Movies & TV',
    placeholder: 'Search movies, TV series, or local videos...',
  },
  anime: {
    badge: 'Anime Search',
    shortLabel: 'Anime',
    placeholder: 'Search anime series or movies...',
  },
  music: {
    badge: 'Music Search',
    shortLabel: 'Music',
    placeholder: 'Search songs, artists, albums, or moods...',
  },
  games: {
    badge: 'Games Search',
    shortLabel: 'Games',
    placeholder: 'Filter games, genres, platforms, or ROMs...',
  },
  manga: {
    badge: 'Manga Search',
    shortLabel: 'Manga',
    placeholder: 'Search manga titles & genres...',
  },
  library: {
    badge: 'Library Search',
    shortLabel: 'Library',
    placeholder: 'Filter playlists, local audio, video, or ROMs...',
  },
  all: {
    badge: 'All Hubs Search',
    shortLabel: 'All Hubs',
    placeholder: 'Search music, movies, TV series, anime, games, manga, and local files...',
  },
};

const CONTEXT_ORDER: SearchContext[] = ['music', 'cinema', 'anime', 'games', 'manga', 'library', 'all'];

const CINEMA_MOVIE_GENRES = [
  'Trending',
  'Action',
  'Sci-Fi',
  'Animation',
  'Comedy',
  'Drama',
  'Horror',
  'Adventure',
] as const;

const CINEMA_TV_GENRES = [
  'Trending',
  'Drama',
  'Crime',
  'Sci-Fi',
  'Action',
  'Comedy',
  'Animation',
  'Mystery',
  'Thriller',
] as const;

const ANIME_GENRES = [
  'Trending',
  'Action',
  'Adventure',
  'Fantasy',
  'Sci-Fi',
  'Comedy',
  'Drama',
  'Mystery',
  'Romance',
  'Supernatural',
  'Thriller',
] as const;

const MUSIC_MOODS = [
  'Latest Hits',
  'Chill Vibes',
  'Workout Pump',
  'Focus & Lo-Fi',
  'Late Night Drive',
  'Synthwave',
  'Anime OST',
] as const;

const GAME_GENRES = [
  'All',
  'Action',
  'Adventure',
  'Puzzle',
  'Racing',
  'Shooter',
  'Sports',
  'Platformer',
  'Strategy',
  'RPG',
] as const;

const MANGA_GENRES = [
  'All',
  'Action',
  'Adventure',
  'Fantasy',
  'Sci-Fi',
  'Comedy',
  'Drama',
  'Mystery',
  'Romance',
  'Supernatural',
  'Thriller',
] as const;

function dedupeCinema(items: CinemaItem[]): CinemaItem[] {
  const seen = new Set<string>();
  const out: CinemaItem[] = [];
  for (const item of items) {
    const key =
      item.kind === 'anime' && item.anilistId
        ? `anilist-${item.anilistId}`
        : item.tmdbId
        ? `${item.mediaType || 'movie'}-tmdb-${item.tmdbId}`
        : item.id;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function dedupeAnime(items: CinemaItem[]): CinemaItem[] {
  const seen = new Set<string>();
  const out: CinemaItem[] = [];
  for (const item of items) {
    const key = item.anilistId ? `anilist-${item.anilistId}` : item.id;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function dedupeTracks(items: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const t of items) {
    if (!seen.has(t.id)) {
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}

function dedupeGames(items: GameItem[]): GameItem[] {
  const seen = new Set<string>();
  const out: GameItem[] = [];
  for (const g of items) {
    if (g && g.id && !seen.has(g.id)) {
      seen.add(g.id);
      out.push(g);
    }
  }
  return out;
}

function dedupeManga(items: MangaItem[]): MangaItem[] {
  const seen = new Set<string>();
  const out: MangaItem[] = [];
  for (const item of items) {
    if (item && item.id && !seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

function isAnimeMovieItem(item: CinemaItem): boolean {
  return (
    item.mediaType === 'movie' ||
    /\bmovie\b/i.test(item.subtitle || '') ||
    item.genres.some((g) => /\bmovie\b/i.test(g))
  );
}

function musicSourceLabel(src: Track['source']): string {
  if (src === 'saavn') return '320K';
  if (src === 'ytmusic') return 'MUSIC';
  if (src === 'audius') return 'AUDIUS';
  if (src === 'local') return 'LOCAL';
  return 'HI-FI';
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return (err instanceof Error && err.name === 'AbortError') || Boolean(signal?.aborted);
}

async function fetchJsonChecked<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const SearchModal: React.FC = () => {
  const {
    activeTab,
    searchOpen,
    setSearchOpen,
    tracks,
    movies,
    tvShows,
    anime,
    watchHub,
    games,
    manga,
    localTracks,
    localVideos,
    localRoms,
    userPlaylists,
    favoriteIds,
    playTrack,
    setPlayerOpen,
    openCinema,
    openGame,
    openPcGameDownload,
    openManga,
    openPlaylistModal,
    selectUserPlaylist,
    setTab,
  } = useAppStore();

  const [searchContext, setSearchContext] = useState<SearchContext>(activeTab);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Context-specific sub-filters
  const [cinemaType, setCinemaType] = useState<CinemaTypeFilter>('all');
  const [cinemaGenre, setCinemaGenre] = useState<string>('Trending');

  const [animeType, setAnimeType] = useState<AnimeTypeFilter>('all');
  const [animeGenre, setAnimeGenre] = useState<string>('Trending');

  const [musicSource, setMusicSource] = useState<MusicSourceFilter>('all');
  const [activeMood, setActiveMood] = useState<string | null>(null);

  const [gameMode, setGameMode] = useState<GameModeFilter>('all');
  const [gameGenre, setGameGenre] = useState<string>('All');

  const [mangaGenre, setMangaGenre] = useState<string>('All');

  const [libraryScope, setLibraryScope] = useState<LibraryScopeFilter>('all');

  // Remote result caches (null = showing curated/local store items)
  const [remoteMovieHits, setRemoteMovieHits] = useState<CinemaItem[] | null>(null);
  const [remoteTvHits, setRemoteTvHits] = useState<CinemaItem[] | null>(null);
  const [remoteAnimeHits, setRemoteAnimeHits] = useState<CinemaItem[] | null>(null);
  const [remoteMusicHits, setRemoteMusicHits] = useState<Track[] | null>(null);
  const [remoteMangaHits, setRemoteMangaHits] = useState<MangaItem[] | null>(null);
  const [remotePcGames, setRemotePcGames] = useState<DownloadableGameItem[] | null>(null);
  const [allHubHits, setAllHubHits] = useState<{
    music: Track[];
    movies: CinemaItem[];
    tv: CinemaItem[];
    anime: CinemaItem[];
    manga: MangaItem[];
    pcGames: DownloadableGameItem[];
  }>({ music: [], movies: [], tv: [], anime: [], manga: [], pcGames: [] });

  const [downloadedTrackId, setDownloadedTrackId] = useState<string | null>(null);

  const searchAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);
  const wasOpenRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const downloadTimerRef = useRef<number | null>(null);

  const cancelPendingFetch = useCallback(() => {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    searchSeqRef.current += 1;
    setLoading(false);
  }, []);

  const resetRemoteAndFilters = useCallback(() => {
    setError(null);
    setCinemaType('all');
    setCinemaGenre('Trending');
    setAnimeType('all');
    setAnimeGenre('Trending');
    setMusicSource('all');
    setActiveMood(null);
    setGameMode('all');
    setGameGenre('All');
    setMangaGenre('All');
    setLibraryScope('all');
    setRemoteMovieHits(null);
    setRemoteTvHits(null);
    setRemoteAnimeHits(null);
    setRemoteMusicHits(null);
    setRemoteMangaHits(null);
    setRemotePcGames(null);
    setAllHubHits({ music: [], movies: [], tv: [], anime: [], manga: [], pcGames: [] });
  }, []);

  // Context initialization on open + Escape / cleanup handling
  useEffect(() => {
    if (!searchOpen) {
      wasOpenRef.current = false;
      cancelPendingFetch();
      return;
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      cancelPendingFetch();
      setSearchContext(activeTab);
      setQuery('');
      resetRemoteAndFilters();
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useAppStore.getState().playlistModalOpen) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      cancelPendingFetch();
    };
  }, [searchOpen, activeTab, setSearchOpen, cancelPendingFetch, resetRemoteAndFilters]);

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) {
        window.clearTimeout(downloadTimerRef.current);
      }
    };
  }, []);

  const beginRequest = () => {
    searchAbortRef.current?.abort();
    const seq = ++searchSeqRef.current;
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setLoading(true);
    setError(null);
    return { seq, controller };
  };

  const fetchCinema = async (
    type: CinemaTypeFilter,
    opts: { q?: string; genre?: string }
  ) => {
    if (type === 'local') {
      cancelPendingFetch();
      setRemoteMovieHits(null);
      setRemoteTvHits(null);
      return;
    }

    const term = opts.q?.trim() || '';
    const genre = opts.genre && opts.genre !== 'Trending' ? opts.genre : '';

    if (!term && !genre) {
      cancelPendingFetch();
      setRemoteMovieHits(null);
      setRemoteTvHits(null);
      return;
    }

    const { seq, controller } = beginRequest();

    try {
      const fetchMovies = type === 'all' || type === 'movies';
      const fetchTv = type === 'all' || type === 'tv';

      const movieUrl = term
        ? `/api/movies/catalog?q=${encodeURIComponent(term)}`
        : `/api/movies/catalog?q=${encodeURIComponent(genre)}`;
      const tvUrl = term
        ? `/api/tv/catalog?q=${encodeURIComponent(term)}`
        : `/api/tv/catalog?genre=${encodeURIComponent(genre)}`;

      const [mvRes, tvRes] = await Promise.allSettled([
        fetchMovies
          ? fetchJsonChecked<{ items?: CinemaItem[] }>(movieUrl, controller.signal)
          : Promise.resolve({ items: [] as CinemaItem[] }),
        fetchTv
          ? fetchJsonChecked<{ items?: CinemaItem[] }>(tvUrl, controller.signal)
          : Promise.resolve({ items: [] as CinemaItem[] }),
      ]);

      if (controller.signal.aborted || searchSeqRef.current !== seq) return;

      const mvFailed = fetchMovies && mvRes.status === 'rejected';
      const tvFailed = fetchTv && tvRes.status === 'rejected';
      if ((fetchMovies && fetchTv && mvFailed && tvFailed) || (!fetchTv && mvFailed) || (!fetchMovies && tvFailed)) {
        setError('Could not load Movies & TV results right now.');
      }

      setRemoteMovieHits(
        fetchMovies && mvRes.status === 'fulfilled' ? mvRes.value.items || [] : []
      );
      setRemoteTvHits(
        fetchTv && tvRes.status === 'fulfilled' ? tvRes.value.items || [] : []
      );
    } catch (err) {
      if (isAbortError(err, controller.signal) || searchSeqRef.current !== seq) return;
      setError('Could not load Movies & TV results right now.');
      setRemoteMovieHits([]);
      setRemoteTvHits([]);
    } finally {
      if (!controller.signal.aborted && searchSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const fetchAnime = async (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) {
      cancelPendingFetch();
      setRemoteAnimeHits(null);
      return;
    }

    const { seq, controller } = beginRequest();

    try {
      const encoded = encodeURIComponent(trimmed);
      const [aniRes, streamRes] = await Promise.allSettled([
        fetchJsonChecked<{ items?: CinemaItem[] }>(`/api/anime/catalog?q=${encoded}`, controller.signal),
        fetchJsonChecked<{ items?: CinemaItem[] }>(`/api/anime/stream-catalog?q=${encoded}`, controller.signal),
      ]);

      if (controller.signal.aborted || searchSeqRef.current !== seq) return;

      const aniItems = aniRes.status === 'fulfilled' ? aniRes.value.items || [] : [];
      const streamItems = streamRes.status === 'fulfilled' ? streamRes.value.items || [] : [];

      if (aniRes.status === 'rejected' && streamRes.status === 'rejected') {
        setError('Could not load anime search results right now.');
        setRemoteAnimeHits([]);
      } else {
        setRemoteAnimeHits(dedupeAnime([...streamItems, ...aniItems]));
      }
    } catch (err) {
      if (isAbortError(err, controller.signal) || searchSeqRef.current !== seq) return;
      setError('Could not load anime search results right now.');
      setRemoteAnimeHits([]);
    } finally {
      if (!controller.signal.aborted && searchSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const fetchMusic = async (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) {
      cancelPendingFetch();
      setRemoteMusicHits(null);
      return;
    }

    const { seq, controller } = beginRequest();

    try {
      const data = await fetchJsonChecked<{ tracks?: Track[] }>(
        `/api/music/discover?q=${encodeURIComponent(trimmed)}`,
        controller.signal
      );
      if (controller.signal.aborted || searchSeqRef.current !== seq) return;
      setRemoteMusicHits(dedupeTracks(data.tracks || []));
    } catch (err) {
      if (isAbortError(err, controller.signal) || searchSeqRef.current !== seq) return;
      setError('Could not load music results right now.');
      setRemoteMusicHits([]);
    } finally {
      if (!controller.signal.aborted && searchSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const fetchManga = async (term: string, genreOverride?: string) => {
    const trimmed = term.trim();
    const activeGenre = genreOverride !== undefined ? genreOverride : mangaGenre;
    const hasGenre = activeGenre && activeGenre !== 'All';
    if (!trimmed && !hasGenre) {
      cancelPendingFetch();
      setRemoteMangaHits(null);
      return;
    }

    const { seq, controller } = beginRequest();

    try {
      const params = new URLSearchParams();
      if (trimmed) params.set('q', trimmed);
      if (hasGenre) params.set('genre', activeGenre);
      const data = await fetchJsonChecked<{ items?: MangaItem[] }>(
        `/api/manga/catalog?${params.toString()}`,
        controller.signal
      );
      if (controller.signal.aborted || searchSeqRef.current !== seq) return;
      setRemoteMangaHits(dedupeManga(data.items || []));
    } catch (err) {
      if (isAbortError(err, controller.signal) || searchSeqRef.current !== seq) return;
      setError('Could not load manga search results right now.');
      setRemoteMangaHits([]);
    } finally {
      if (!controller.signal.aborted && searchSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const fetchPcGames = useCallback(async (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) {
      setRemotePcGames(null);
      return;
    }
    try {
      const res = await fetch(`/api/games/downloads?q=${encodeURIComponent(trimmed)}`);
      const data = (res.ok ? await res.json() : {}) as { items?: DownloadableGameItem[] };
      setRemotePcGames(Array.isArray(data.items) ? data.items : []);
    } catch {
      setRemotePcGames([]);
    }
  }, []);

  useEffect(() => {
    if (!searchOpen || (searchContext !== 'games' && searchContext !== 'all')) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setRemotePcGames(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchPcGames(trimmed);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchOpen, searchContext, query, fetchPcGames]);

  const fetchAllHubs = async (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) {
      cancelPendingFetch();
      setAllHubHits({ music: [], movies: [], tv: [], anime: [], manga: [], pcGames: [] });
      return;
    }

    const { seq, controller } = beginRequest();

    try {
      const encoded = encodeURIComponent(trimmed);
      const [mRes, mvRes, tvRes, anRes, anStreamRes, mangaRes, pcGamesRes] = await Promise.allSettled([
        fetchJsonChecked<{ tracks?: Track[] }>(`/api/music/discover?q=${encoded}`, controller.signal),
        fetchJsonChecked<{ items?: CinemaItem[] }>(`/api/movies/catalog?q=${encoded}`, controller.signal),
        fetchJsonChecked<{ items?: CinemaItem[] }>(`/api/tv/catalog?q=${encoded}`, controller.signal),
        fetchJsonChecked<{ items?: CinemaItem[] }>(`/api/anime/catalog?q=${encoded}`, controller.signal),
        fetchJsonChecked<{ items?: CinemaItem[] }>(`/api/anime/stream-catalog?q=${encoded}`, controller.signal),
        fetchJsonChecked<{ items?: MangaItem[] }>(`/api/manga/catalog?q=${encoded}`, controller.signal),
        fetchJsonChecked<{ items?: DownloadableGameItem[] }>(`/api/games/downloads?q=${encoded}`, controller.signal),
      ]);

      if (controller.signal.aborted || searchSeqRef.current !== seq) return;

      const animeCombined = dedupeAnime([
        ...(anStreamRes.status === 'fulfilled' ? anStreamRes.value.items || [] : []),
        ...(anRes.status === 'fulfilled' ? anRes.value.items || [] : []),
      ]);

      setAllHubHits({
        music: mRes.status === 'fulfilled' ? mRes.value.tracks || [] : [],
        movies: mvRes.status === 'fulfilled' ? mvRes.value.items || [] : [],
        tv: tvRes.status === 'fulfilled' ? tvRes.value.items || [] : [],
        anime: animeCombined,
        manga: mangaRes.status === 'fulfilled' ? dedupeManga(mangaRes.value.items || []) : [],
        pcGames: pcGamesRes.status === 'fulfilled' ? pcGamesRes.value.items || [] : [],
      });
    } catch (err) {
      if (isAbortError(err, controller.signal) || searchSeqRef.current !== seq) return;
      setError('Could not complete cross-hub search.');
    } finally {
      if (!controller.signal.aborted && searchSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const handleContextSwitch = (nextContext: SearchContext) => {
    if (nextContext === searchContext) return;
    cancelPendingFetch();
    resetRemoteAndFilters();
    setSearchContext(nextContext);

    const trimmed = query.trim();
    if (trimmed) {
      if (nextContext === 'cinema') void fetchCinema('all', { q: trimmed });
      else if (nextContext === 'anime') void fetchAnime(trimmed);
      else if (nextContext === 'music') void fetchMusic(trimmed);
      else if (nextContext === 'games') void fetchPcGames(trimmed);
      else if (nextContext === 'manga') void fetchManga(trimmed);
      else if (nextContext === 'all') void fetchAllHubs(trimmed);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    if (searchContext === 'cinema') {
      void fetchCinema(cinemaType, { q: trimmed });
    } else if (searchContext === 'anime') {
      void fetchAnime(trimmed);
    } else if (searchContext === 'music') {
      setActiveMood(null);
      void fetchMusic(trimmed);
    } else if (searchContext === 'games') {
      void fetchPcGames(trimmed);
    } else if (searchContext === 'manga') {
      void fetchManga(trimmed);
    } else if (searchContext === 'all') {
      void fetchAllHubs(trimmed);
    }
  };

  const handleQueryChange = (val: string) => {
    setQuery(val);
    if (searchContext === 'music') {
      setActiveMood(null);
      setRemoteMusicHits(null);
    } else if (searchContext === 'manga') {
      setRemoteMangaHits(null);
    }
    if (!val.trim()) {
      setActiveMood(null);
      setError(null);
      if (searchContext === 'cinema') {
        if (cinemaGenre === 'Trending') {
          cancelPendingFetch();
          setRemoteMovieHits(null);
          setRemoteTvHits(null);
        } else if (cinemaType !== 'local') {
          void fetchCinema(cinemaType, { genre: cinemaGenre });
        }
      } else if (searchContext === 'anime') {
        cancelPendingFetch();
        setRemoteAnimeHits(null);
      } else if (searchContext === 'music') {
        cancelPendingFetch();
        setRemoteMusicHits(null);
      } else if (searchContext === 'manga') {
        cancelPendingFetch();
        setRemoteMangaHits(null);
      } else if (searchContext === 'all') {
        cancelPendingFetch();
        setAllHubHits({ music: [], movies: [], tv: [], anime: [], manga: [], pcGames: [] });
      }
    }
  };

  const handleClearQuery = () => {
    setQuery('');
    handleQueryChange('');
    inputRef.current?.focus();
  };

  const handleDownloadTrack = (track: Track) => {
    if (!triggerTrackDownload(track)) return;
    setDownloadedTrackId(track.id);
    if (downloadTimerRef.current !== null) {
      window.clearTimeout(downloadTimerRef.current);
    }
    downloadTimerRef.current = window.setTimeout(() => {
      setDownloadedTrackId((prev) => (prev === track.id ? null : prev));
      downloadTimerRef.current = null;
    }, 1500);
  };

  const qLower = query.trim().toLowerCase();

  // ─── Curated + Filtered Computations ────────────────────────────────────────

  const curatedCinema = useMemo(() => {
    const moviePool = dedupeCinema([
      ...(watchHub?.movies || []),
      ...(watchHub?.top10 || []).filter((i) => i.mediaType !== 'tv'),
      ...(watchHub?.action || []).filter((i) => i.mediaType !== 'tv'),
      ...movies,
    ]);
    const tvPool = dedupeCinema([...(watchHub?.tvSeries || []), ...tvShows]);
    const allPool = dedupeCinema([...tvPool, ...moviePool]);
    return { moviePool, tvPool, allPool };
  }, [watchHub, movies, tvShows]);

  const cinemaResults = useMemo(() => {
    if (cinemaType === 'local') {
      if (!qLower) return localVideos;
      return localVideos.filter(
        (v) =>
          (v.title || '').toLowerCase().includes(qLower) ||
          (v.subtitle || '').toLowerCase().includes(qLower) ||
          v.genres.some((g) => g.toLowerCase().includes(qLower))
      );
    }

    if (remoteMovieHits !== null || remoteTvHits !== null) {
      const mList = remoteMovieHits || [];
      const tList = remoteTvHits || [];
      if (cinemaType === 'movies') return dedupeCinema(mList);
      if (cinemaType === 'tv') return dedupeCinema(tList);
      return dedupeCinema([...tList, ...mList]);
    }

    if (cinemaType === 'movies') return curatedCinema.moviePool;
    if (cinemaType === 'tv') return curatedCinema.tvPool;
    return curatedCinema.allPool;
  }, [cinemaType, qLower, localVideos, remoteMovieHits, remoteTvHits, curatedCinema]);

  const curatedAnimePool = useMemo(
    () =>
      dedupeAnime([
        ...(watchHub?.anime || []),
        ...(watchHub?.animeMovies || []),
        ...anime,
      ]),
    [watchHub, anime]
  );

  const animeResults = useMemo(() => {
    const base = remoteAnimeHits !== null ? remoteAnimeHits : curatedAnimePool;
    const byType =
      animeType === 'movies'
        ? base.filter(isAnimeMovieItem)
        : animeType === 'series'
        ? base.filter((item) => !isAnimeMovieItem(item))
        : base;

    if (remoteAnimeHits === null && animeGenre && animeGenre !== 'Trending') {
      const gLower = animeGenre.toLowerCase();
      return byType.filter((item) =>
        item.genres.some((g) => g.toLowerCase().includes(gLower))
      );
    }
    return byType;
  }, [remoteAnimeHits, curatedAnimePool, animeType, animeGenre]);

  const musicResults = useMemo(() => {
    if (musicSource === 'local') {
      if (!qLower) return localTracks;
      return localTracks.filter(
        (t) =>
          (t.title || '').toLowerCase().includes(qLower) ||
          (t.artist || '').toLowerCase().includes(qLower) ||
          (t.album || '').toLowerCase().includes(qLower) ||
          (t.genre || '').toLowerCase().includes(qLower)
      );
    }

    const base =
      remoteMusicHits !== null
        ? remoteMusicHits
        : dedupeTracks([...localTracks, ...tracks]);

    if (musicSource === 'all') return base;
    return base.filter((t) => t.source === musicSource);
  }, [musicSource, qLower, localTracks, remoteMusicHits, tracks]);

  const gameResults = useMemo(() => {
    if (gameMode === 'pc') return [];
    const pool =
      gameMode === 'local'
        ? localRoms
        : dedupeGames([...localRoms, ...games]);

    return pool.filter((g) => {
      if (gameMode === 'web' && g.playMode !== 'builtin' && g.playMode !== 'embed') {
        return false;
      }
      if (gameMode === 'retro' && g.playMode !== 'emulator') {
        return false;
      }
      if (gameGenre !== 'All' && !(g.genre || '').toLowerCase().includes(gameGenre.toLowerCase())) {
        return false;
      }
      if (!qLower) return true;
      return (
        (g.title || '').toLowerCase().includes(qLower) ||
        (g.genre || '').toLowerCase().includes(qLower) ||
        (g.platform || '').toLowerCase().includes(qLower) ||
        (g.description || '').toLowerCase().includes(qLower)
      );
    });
  }, [gameMode, gameGenre, qLower, localRoms, games]);

  const pcGameResults = useMemo(() => {
    if (gameMode === 'web' || gameMode === 'retro' || gameMode === 'local') return [];
    const list = remotePcGames || [];
    if (gameGenre === 'All') return list;
    return list.filter((g) =>
      g.genres.some((genre) => genre.toLowerCase().includes(gameGenre.toLowerCase()))
    );
  }, [gameMode, gameGenre, remotePcGames]);

  const mangaResults = useMemo(() => {
    const localFiltered = manga.filter((m) => {
      if (
        mangaGenre !== 'All' &&
        !m.genres.some((g) => g.toLowerCase().includes(mangaGenre.toLowerCase()))
      ) {
        return false;
      }
      if (!qLower) return true;
      return (
        (m.title || '').toLowerCase().includes(qLower) ||
        (m.subtitle || '').toLowerCase().includes(qLower) ||
        m.genres.some((g) => g.toLowerCase().includes(qLower))
      );
    });

    if (remoteMangaHits !== null) {
      const remoteFiltered =
        mangaGenre !== 'All'
          ? remoteMangaHits.filter((m) =>
              m.genres.some((g) => g.toLowerCase().includes(mangaGenre.toLowerCase()))
            )
          : remoteMangaHits;
      return dedupeManga([...remoteFiltered, ...localFiltered]);
    }

    return localFiltered;
  }, [manga, mangaGenre, qLower, remoteMangaHits]);

  const libraryResults = useMemo(() => {
    const matchText = (parts: Array<string | undefined>) =>
      !qLower || parts.some((p) => (p || '').toLowerCase().includes(qLower));

    const playlists =
      libraryScope === 'all' || libraryScope === 'playlists'
        ? userPlaylists.filter((pl) =>
            matchText([
              pl.name,
              pl.description,
              ...pl.tracks.flatMap((t) => [t.title, t.artist]),
            ])
          )
        : [];

    const audio =
      libraryScope === 'all' || libraryScope === 'audio'
        ? localTracks.filter((t) => matchText([t.title, t.artist, t.album]))
        : [];

    const video =
      libraryScope === 'all' || libraryScope === 'video'
        ? localVideos.filter((v) => matchText([v.title, v.subtitle, ...v.genres]))
        : [];

    const roms =
      libraryScope === 'all' || libraryScope === 'roms'
        ? localRoms.filter((r) => matchText([r.title, r.genre, r.platform]))
        : [];

    return { playlists, audio, video, roms };
  }, [libraryScope, qLower, userPlaylists, localTracks, localVideos, localRoms]);

  // All Hubs local matches
  const allHubGames = useMemo(() => {
    if (!qLower) return [];
    return dedupeGames([...localRoms, ...games]).filter(
      (g) =>
        (g.title || '').toLowerCase().includes(qLower) ||
        (g.genre || '').toLowerCase().includes(qLower) ||
        (g.platform || '').toLowerCase().includes(qLower)
    );
  }, [qLower, localRoms, games]);

  const allHubLocalTracks = useMemo(
    () =>
      qLower
        ? localTracks.filter(
            (t) =>
              (t.title || '').toLowerCase().includes(qLower) ||
              (t.artist || '').toLowerCase().includes(qLower)
          )
        : [],
    [qLower, localTracks]
  );

  const allHubLocalVideos = useMemo(
    () =>
      qLower ? localVideos.filter((v) => (v.title || '').toLowerCase().includes(qLower)) : [],
    [qLower, localVideos]
  );

  const allHubLocalRoms = useMemo(
    () => (qLower ? localRoms.filter((r) => (r.title || '').toLowerCase().includes(qLower)) : []),
    [qLower, localRoms]
  );

  const allHubManga = useMemo(() => {
    const localMatches = qLower
      ? manga.filter(
          (m) =>
            (m.title || '').toLowerCase().includes(qLower) ||
            (m.subtitle || '').toLowerCase().includes(qLower) ||
            m.genres.some((g) => g.toLowerCase().includes(qLower))
        )
      : [];
    return dedupeManga([...allHubHits.manga, ...localMatches]);
  }, [qLower, manga, allHubHits.manga]);

  if (!searchOpen) return null;

  const cinemaGenreList = cinemaType === 'tv' ? CINEMA_TV_GENRES : CINEMA_MOVIE_GENRES;

  const renderTrackCard = (t: Track, list: Track[]) => {
    const isDownloaded = downloadedTrackId === t.id;
    const isFav = favoriteIds.has(t.id);
    const canDownload = t.source !== 'synth' && Boolean(t.audioUrl);

    return (
      <div
        key={t.id}
        className="w-full liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-2.5 hover:bg-white/15 transition"
      >
        <button
          type="button"
          onClick={() => {
            void playTrack(t, qLower ? [t] : list);
            setSearchOpen(false);
            setPlayerOpen(true);
          }}
          className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
        >
          <div className="relative shrink-0">
            <MediaImage
              src={t.cover}
              alt={t.title}
              className="w-12 h-12 rounded-[12px] object-cover"
            />
            <span className="absolute inset-0 rounded-[12px] bg-black/35 opacity-0 hover:opacity-100 flex items-center justify-center transition">
              <Play className="w-4 h-4 fill-white text-white" />
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="text-sm font-semibold truncate">{t.title}</p>
              {isFav && <Heart className="w-3 h-3 text-rose-400 fill-rose-400 shrink-0" />}
            </div>
            <p className="text-xs text-white/60 truncate">{t.artist}</p>
            <span className="inline-block mt-1 px-1.5 py-0.5 rounded-full bg-white/10 text-[9px] font-bold tracking-wider uppercase text-white/70">
              {musicSourceLabel(t.source)}
            </span>
          </div>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openPlaylistModal(t);
            }}
            aria-label={`Add ${t.title} to playlist`}
            title="Add to playlist"
            className="w-10 h-10 sm:w-8 sm:h-8 rounded-full liquid-pill flex items-center justify-center text-white/80 hover:text-white cursor-pointer transition"
          >
            <ListPlus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
          {canDownload && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleDownloadTrack(t);
              }}
              aria-label={`Download ${t.title}`}
              title="Download track"
              className="w-10 h-10 sm:w-8 sm:h-8 rounded-full liquid-pill flex items-center justify-center text-white/80 hover:text-white cursor-pointer transition"
            >
              {isDownloaded ? (
                <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-300" />
              ) : (
                <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderCinemaCard = (item: CinemaItem) => {
    const isFav = favoriteIds.has(item.id);
    const isTv = item.mediaType === 'tv';
    const isAnimeMovie = item.kind === 'anime' && isAnimeMovieItem(item);

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setSearchOpen(false);
          openCinema(item);
        }}
        className="w-full min-w-0 liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3.5 text-left cursor-pointer hover:bg-white/15 transition"
      >
        <MediaImage
          src={item.poster}
          alt={item.title}
          className="w-14 h-20 object-cover rounded-[12px] shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-1.5">
            <p className="text-sm font-semibold line-clamp-2">{item.title}</p>
            {isFav && <Heart className="w-3.5 h-3.5 text-rose-400 fill-rose-400 shrink-0 mt-0.5" />}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            {item.source === 'local' ? (
              <span className="px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-200 border border-emerald-300/30 text-[10px] font-bold uppercase tracking-wider">
                LOCAL
              </span>
            ) : isTv ? (
              <span className="px-2 py-0.5 rounded-full bg-sky-400/20 text-sky-200 border border-sky-300/30 text-[10px] font-bold uppercase tracking-wider">
                TV SERIES
              </span>
            ) : item.kind === 'anime' ? (
              <span className="px-2 py-0.5 rounded-full bg-fuchsia-400/20 text-fuchsia-200 border border-fuchsia-300/30 text-[10px] font-bold uppercase tracking-wider">
                {isAnimeMovie ? 'ANIME MOVIE' : 'ANIME SERIES'}
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full bg-white/15 text-white/80 text-[10px] font-bold uppercase tracking-wider">
                MOVIE
              </span>
            )}
            {item.year && <span className="text-[11px] text-white/50">{item.year}</span>}
            {item.rating && <span className="text-[11px] text-amber-300/90">★ {item.rating}</span>}
          </div>
          {item.genres.length > 0 && (
            <p className="text-[11px] text-white/50 truncate mt-1">
              {item.genres.slice(0, 2).join(' • ')}
            </p>
          )}
        </div>
      </button>
    );
  };

  const renderGameCard = (g: GameItem) => {
    const isFav = favoriteIds.has(g.id);
    return (
      <button
        key={g.id}
        type="button"
        onClick={() => {
          setSearchOpen(false);
          openGame(g);
        }}
        className="w-full liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3 text-left cursor-pointer hover:bg-white/15 transition"
      >
        <MediaImage
          src={g.thumbnail}
          alt={g.title}
          className="w-12 h-12 rounded-[12px] object-cover shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="text-sm font-semibold truncate">{g.title}</p>
            {isFav && <Heart className="w-3 h-3 text-rose-400 fill-rose-400 shrink-0" />}
          </div>
          <p className="text-xs text-white/60 truncate">
            {g.genre} • {g.platform}
          </p>
          <span className="inline-block mt-1 px-1.5 py-0.5 rounded-full bg-white/10 text-[9px] font-bold uppercase tracking-wider text-white/70">
            {g.playMode === 'emulator' ? 'Retro Vault' : 'Web & Built-In'}
          </span>
        </div>
      </button>
    );
  };

  const renderPcGameCard = (g: DownloadableGameItem) => (
    <button
      key={`pc-${g.slug}`}
      type="button"
      onClick={() => {
        setSearchOpen(false);
        openPcGameDownload(g);
      }}
      className="w-full liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3 text-left cursor-pointer hover:bg-white/15 transition"
    >
      <MediaImage
        src={g.coverVertical || g.cover || '/covers/cover-fallback.svg'}
        alt={g.title}
        className="w-12 h-12 rounded-[12px] object-cover shrink-0"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold truncate">{g.title}</p>
        <p className="text-xs text-white/60 truncate">
          {g.genres.slice(0, 2).join(' • ') || 'PC Game'}
        </p>
        <div className="flex items-center gap-1.5 mt-1">
          <span className="inline-block px-1.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-[9px] font-bold uppercase tracking-wider text-emerald-300">
            PC Download
          </span>
          {g.downloadSize && (
            <span className="text-[10px] text-white/55">{g.downloadSize}</span>
          )}
        </div>
      </div>
    </button>
  );

  const renderMangaCard = (item: MangaItem) => (
    <button
      key={item.id}
      type="button"
      onClick={() => {
        setSearchOpen(false);
        openManga(item);
      }}
      className="w-full min-w-0 liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3.5 text-left cursor-pointer hover:bg-white/15 transition"
    >
      <MediaImage
        src={item.cover}
        alt={item.title}
        className="w-14 h-20 object-cover rounded-[12px] shrink-0"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold line-clamp-2">{item.title}</p>
        <div className="flex flex-wrap items-center gap-1.5 mt-1">
          <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 border border-amber-300/30 text-[10px] font-bold uppercase tracking-wider">
            MANGA
          </span>
          {item.latestChapter && (
            <span className="text-[11px] text-white/60 truncate">{item.latestChapter}</span>
          )}
          {item.status && (
            <span className="text-[11px] text-emerald-300/90 capitalize">{item.status}</span>
          )}
        </div>
        {item.genres.length > 0 && (
          <p className="text-[11px] text-white/50 truncate mt-1">
            {item.genres.slice(0, 2).join(' • ')}
          </p>
        )}
      </div>
    </button>
  );

  const renderPlaylistCard = (pl: UserPlaylist) => (
    <button
      key={pl.id}
      type="button"
      onClick={() => {
        setTab('music');
        selectUserPlaylist(pl.id);
        setSearchOpen(false);
      }}
      className="w-full liquid-glass glass-sheen rounded-[20px] p-3.5 flex items-center gap-3 text-left cursor-pointer hover:bg-white/15 transition"
    >
      {pl.tracks[0]?.cover ? (
        <MediaImage
          src={pl.tracks[0].cover}
          alt={pl.name}
          className="w-12 h-12 rounded-[12px] object-cover shrink-0"
        />
      ) : (
        <div className="w-12 h-12 rounded-[12px] bg-white/10 flex items-center justify-center shrink-0">
          <ListMusic className="w-5 h-5 text-white/70" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold truncate">{pl.name}</p>
        <p className="text-xs text-white/60 truncate">
          {pl.tracks.length} {pl.tracks.length === 1 ? 'track' : 'tracks'}
        </p>
      </div>
    </button>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={CONTEXT_META[searchContext].badge}
      onClick={(e) => {
        if (e.target === e.currentTarget) setSearchOpen(false);
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-2xl overflow-y-auto px-2 sm:px-4 md:px-6 lg:px-10 pt-[max(20px,env(safe-area-inset-top))] md:pt-12 pb-[max(6rem,calc(4rem+env(safe-area-inset-bottom)))]"
    >
      <div className="w-full max-w-none px-1 sm:px-2 md:px-4 lg:px-10 xl:px-16 mx-auto space-y-5">
        {/* Top Context Badge + Quick Hub Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="liquid-active-pill rounded-full px-3.5 py-1.5 text-xs font-bold tracking-wide text-white inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
              {CONTEXT_META[searchContext].badge}
            </span>

            <button
              type="button"
              onClick={() =>
                handleContextSwitch(searchContext === 'all' ? activeTab : 'all')
              }
              aria-pressed={searchContext === 'all'}
              className={`min-h-[38px] sm:min-h-0 px-3.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition ${
                searchContext === 'all'
                  ? 'liquid-active-pill text-white'
                  : 'liquid-pill text-white/80 hover:text-white'
              }`}
            >
              {searchContext === 'all'
                ? `Back to ${CONTEXT_META[activeTab].shortLabel}`
                : 'All Hubs'}
            </button>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {CONTEXT_ORDER.map((ctx) => (
              <button
                key={ctx}
                type="button"
                onClick={() => handleContextSwitch(ctx)}
                aria-pressed={searchContext === ctx}
                className={`min-h-[38px] sm:min-h-0 px-3.5 sm:px-3 py-1.5 sm:py-1 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition ${
                  searchContext === ctx
                    ? 'liquid-active-pill text-white'
                    : 'liquid-pill text-white/70 hover:text-white'
                }`}
              >
                {CONTEXT_META[ctx].shortLabel}
              </button>
            ))}
          </div>
        </div>

        {/* Liquid Chrome Search Capsule */}
        <form onSubmit={handleSubmit} className="flex items-center gap-2.5 sm:gap-3">
          <div className="flex-1 min-w-0 liquid-chrome glass-sheen rounded-full px-4 sm:px-5 py-3 sm:py-3.5 flex items-center gap-3">
            <Search className="w-4 h-4 text-white/70 shrink-0 relative z-10" />
            <input
              ref={inputRef}
              autoFocus
              type="text"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder={CONTEXT_META[searchContext].placeholder}
              aria-label={CONTEXT_META[searchContext].placeholder}
              className="bg-transparent outline-none text-sm sm:text-base w-full min-w-0 placeholder:text-white/45 relative z-10"
            />
            {loading && <Loader2 className="w-4 h-4 animate-spin text-white/70 shrink-0 relative z-10" />}
            {query && (
              <button
                type="button"
                onClick={handleClearQuery}
                aria-label="Clear search query"
                className="w-9 h-9 sm:w-7 sm:h-7 rounded-full hover:bg-white/15 flex items-center justify-center text-white/70 hover:text-white transition cursor-pointer shrink-0 relative z-10"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            aria-label="Close search"
            className="w-12 h-12 rounded-full liquid-pill flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </form>

        {/* Context-Specific Filter Controls */}
        {searchContext === 'cinema' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'movies', label: 'Movies' },
                  { id: 'tv', label: 'TV Series' },
                  { id: 'local', label: `Local (${localVideos.length})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={cinemaType === pill.id}
                  onClick={() => {
                    const nextType = pill.id;
                    const allowedGenres: readonly string[] =
                      nextType === 'tv' ? CINEMA_TV_GENRES : CINEMA_MOVIE_GENRES;
                    const nextGenre = allowedGenres.includes(cinemaGenre)
                      ? cinemaGenre
                      : 'Trending';
                    setCinemaType(nextType);
                    setCinemaGenre(nextGenre);

                    if (nextType === 'local') {
                      cancelPendingFetch();
                      setRemoteMovieHits(null);
                      setRemoteTvHits(null);
                      return;
                    }
                    const trimmed = query.trim();
                    if (trimmed) {
                      void fetchCinema(nextType, { q: trimmed });
                    } else if (nextGenre !== 'Trending') {
                      void fetchCinema(nextType, { genre: nextGenre });
                    } else {
                      cancelPendingFetch();
                      setRemoteMovieHits(null);
                      setRemoteTvHits(null);
                    }
                  }}
                  className={`min-h-[38px] sm:min-h-0 px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition ${
                    cinemaType === pill.id
                      ? 'liquid-active-pill text-white'
                      : 'liquid-pill text-white/75 hover:text-white'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {cinemaType !== 'local' && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {cinemaGenreList.map((genre) => (
                  <button
                    key={genre}
                    type="button"
                    aria-pressed={cinemaGenre === genre}
                    onClick={() => {
                      setQuery('');
                      setCinemaGenre(genre);
                      if (genre === 'Trending') {
                        cancelPendingFetch();
                        setRemoteMovieHits(null);
                        setRemoteTvHits(null);
                      } else {
                        void fetchCinema(cinemaType, { genre });
                      }
                    }}
                    className={`min-h-[38px] sm:min-h-0 px-3.5 sm:px-3 py-1.5 sm:py-1 rounded-full text-xs font-medium shrink-0 cursor-pointer transition ${
                      cinemaGenre === genre
                        ? 'liquid-active-pill text-white'
                        : 'liquid-pill text-white/70 hover:text-white'
                    }`}
                  >
                    {genre}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {searchContext === 'anime' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'series', label: 'Anime Series' },
                  { id: 'movies', label: 'Anime Movies' },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={animeType === pill.id}
                  onClick={() => setAnimeType(pill.id)}
                  className={`min-h-[38px] sm:min-h-0 px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition ${
                    animeType === pill.id
                      ? 'liquid-active-pill text-white'
                      : 'liquid-pill text-white/75 hover:text-white'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {ANIME_GENRES.map((genre) => (
                <button
                  key={genre}
                  type="button"
                  aria-pressed={remoteAnimeHits === null && animeGenre === genre}
                  onClick={() => {
                    cancelPendingFetch();
                    setQuery('');
                    setRemoteAnimeHits(null);
                    setAnimeGenre(genre);
                  }}
                  className={`min-h-[38px] sm:min-h-0 px-3.5 sm:px-3 py-1.5 sm:py-1 rounded-full text-xs font-medium shrink-0 cursor-pointer transition ${
                    remoteAnimeHits === null && animeGenre === genre
                      ? 'liquid-active-pill text-white'
                      : 'liquid-pill text-white/70 hover:text-white'
                  }`}
                >
                  {genre}
                </button>
              ))}
            </div>
          </div>
        )}

        {searchContext === 'music' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: 'All Sources' },
                  { id: 'ytmusic', label: 'Music' },
                  { id: 'saavn', label: '320K Hi-Fi' },
                  { id: 'audius', label: 'Audius' },
                  { id: 'local', label: `Local (${localTracks.length})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={musicSource === pill.id}
                  onClick={() => {
                    setMusicSource(pill.id);
                    if (pill.id === 'local') {
                      cancelPendingFetch();
                    } else if (query.trim() && remoteMusicHits === null) {
                      void fetchMusic(query.trim());
                    }
                  }}
                  className={`min-h-[38px] sm:min-h-0 px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition ${
                    musicSource === pill.id
                      ? 'liquid-active-pill text-white'
                      : 'liquid-pill text-white/75 hover:text-white'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {MUSIC_MOODS.map((mood) => (
                <button
                  key={mood}
                  type="button"
                  aria-pressed={activeMood === mood}
                  onClick={() => {
                    setQuery(mood);
                    setActiveMood(mood);
                    if (musicSource === 'local') {
                      cancelPendingFetch();
                      setRemoteMusicHits(null);
                    } else {
                      void fetchMusic(mood);
                    }
                  }}
                  className={`min-h-[38px] sm:min-h-0 px-3.5 sm:px-3 py-1.5 sm:py-1 rounded-full text-xs font-medium shrink-0 cursor-pointer transition ${
                    activeMood === mood
                      ? 'liquid-active-pill text-white'
                      : 'liquid-pill text-white/70 hover:text-white'
                  }`}
                >
                  {mood}
                </button>
              ))}
            </div>
          </div>
        )}

        {searchContext === 'games' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'pc', label: 'PC Downloads' },
                  { id: 'web', label: 'Web & Built-In' },
                  { id: 'retro', label: 'Retro Vault' },
                  { id: 'local', label: `Local ROMs (${localRoms.length})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={gameMode === pill.id}
                  onClick={() => setGameMode(pill.id)}
                  className={`min-h-[38px] sm:min-h-0 px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition ${
                    gameMode === pill.id
                      ? 'liquid-active-pill text-white'
                      : 'liquid-pill text-white/75 hover:text-white'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {GAME_GENRES.map((genre) => (
                <button
                  key={genre}
                  type="button"
                  aria-pressed={gameGenre === genre}
                  onClick={() => setGameGenre(genre)}
                  className={`min-h-[38px] sm:min-h-0 px-3.5 sm:px-3 py-1.5 sm:py-1 rounded-full text-xs font-medium shrink-0 cursor-pointer transition ${
                    gameGenre === genre
                      ? 'liquid-active-pill text-white'
                      : 'liquid-pill text-white/70 hover:text-white'
                  }`}
                >
                  {genre}
                </button>
              ))}
            </div>
          </div>
        )}

        {searchContext === 'manga' && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {MANGA_GENRES.map((genre) => (
              <button
                key={genre}
                type="button"
                aria-pressed={mangaGenre === genre}
                onClick={() => {
                  setMangaGenre(genre);
                  void fetchManga(query.trim(), genre);
                }}
                className={`min-h-[38px] sm:min-h-0 px-3.5 sm:px-3 py-1.5 sm:py-1 rounded-full text-xs font-medium shrink-0 cursor-pointer transition ${
                  mangaGenre === genre
                    ? 'liquid-active-pill text-white'
                    : 'liquid-pill text-white/70 hover:text-white'
                }`}
              >
                {genre}
              </button>
            ))}
          </div>
        )}

        {searchContext === 'library' && (
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'playlists', label: `Playlists (${userPlaylists.length})` },
                { id: 'audio', label: `Audio (${localTracks.length})` },
                { id: 'video', label: `Video (${localVideos.length})` },
                { id: 'roms', label: `ROMs (${localRoms.length})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                aria-pressed={libraryScope === pill.id}
                onClick={() => setLibraryScope(pill.id)}
                className={`min-h-[38px] sm:min-h-0 px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition ${
                  libraryScope === pill.id
                    ? 'liquid-active-pill text-white'
                    : 'liquid-pill text-white/75 hover:text-white'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        )}

        {/* Error banner */}
        {error && (
          <div className="liquid-glass rounded-[18px] px-4 py-3 text-xs text-rose-200 border border-rose-400/30">
            {error}
          </div>
        )}

        {/* ─── Context Results ─────────────────────────────────────────────── */}

        {searchContext === 'cinema' && (
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
              <Clapperboard className="w-3.5 h-3.5" />
              {cinemaType === 'local'
                ? 'Local Videos'
                : remoteMovieHits !== null || remoteTvHits !== null
                ? 'Search Results'
                : `${cinemaGenre} ${
                    cinemaType === 'movies'
                      ? 'Movies'
                      : cinemaType === 'tv'
                      ? 'TV Series'
                      : 'Movies & TV'
                  }`}{' '}
              ({cinemaResults.length})
            </h3>
            {cinemaResults.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                {cinemaResults.slice(0, 30).map(renderCinemaCard)}
              </div>
            ) : (
              !loading && (
                <div className="liquid-glass rounded-[20px] p-6 text-center text-sm text-white/60">
                  No matching movies or TV series found.
                </div>
              )
            )}
          </section>
        )}

        {searchContext === 'anime' && (
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
              <Tv className="w-3.5 h-3.5" />
              {remoteAnimeHits !== null
                ? 'Anime Search Results'
                : `${animeGenre} ${
                    animeType === 'movies'
                      ? 'Anime Movies'
                      : animeType === 'series'
                      ? 'Anime Series'
                      : 'Anime'
                  }`}{' '}
              ({animeResults.length})
            </h3>
            {animeResults.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                {animeResults.slice(0, 30).map(renderCinemaCard)}
              </div>
            ) : (
              !loading && (
                <div className="liquid-glass rounded-[20px] p-6 text-center text-sm text-white/60">
                  No matching anime titles found.
                </div>
              )
            )}
          </section>
        )}

        {searchContext === 'music' && (
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
              <Music2 className="w-3.5 h-3.5" />
              {remoteMusicHits !== null ? 'Music Results' : 'Curated & Local Tracks'} ({musicResults.length})
            </h3>
            {musicResults.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                {musicResults.slice(0, 30).map((t) => renderTrackCard(t, musicResults))}
              </div>
            ) : (
              !loading && (
                <div className="liquid-glass rounded-[20px] p-6 text-center text-sm text-white/60">
                  No matching tracks found for this source filter.
                </div>
              )
            )}
          </section>
        )}

        {searchContext === 'games' && (
          <div className="space-y-6">
            {pcGameResults.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5 text-emerald-400" /> PC Game Downloads ({pcGameResults.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {pcGameResults.slice(0, 35).map(renderPcGameCard)}
                </div>
              </section>
            )}

            {(gameResults.length > 0 || pcGameResults.length === 0) && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <Gamepad2 className="w-3.5 h-3.5" /> Games ({gameResults.length})
                </h3>
                {gameResults.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                    {gameResults.slice(0, 35).map(renderGameCard)}
                  </div>
                ) : (
                  <div className="liquid-glass rounded-[20px] p-6 text-center text-sm text-white/60">
                    No matching games found.
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {searchContext === 'manga' && (
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5" />
              {remoteMangaHits !== null ? 'Manga Search Results' : 'Manga Catalog'} ({mangaResults.length})
            </h3>
            {mangaResults.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                {mangaResults.slice(0, 30).map(renderMangaCard)}
              </div>
            ) : (
              !loading && (
                <div className="liquid-glass rounded-[20px] p-6 text-center text-sm text-white/60">
                  No matching manga titles found. Press Enter to search online catalog.
                </div>
              )
            )}
          </section>
        )}

        {searchContext === 'library' && (
          <div className="space-y-6">
            {libraryResults.playlists.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <ListMusic className="w-3.5 h-3.5" /> Playlists ({libraryResults.playlists.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {libraryResults.playlists.map(renderPlaylistCard)}
                </div>
              </section>
            )}

            {libraryResults.audio.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <Music2 className="w-3.5 h-3.5" /> Local Audio ({libraryResults.audio.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {libraryResults.audio.map((t) => renderTrackCard(t, localTracks))}
                </div>
              </section>
            )}

            {libraryResults.video.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <Clapperboard className="w-3.5 h-3.5" /> Local Video ({libraryResults.video.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {libraryResults.video.map(renderCinemaCard)}
                </div>
              </section>
            )}

            {libraryResults.roms.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <Gamepad2 className="w-3.5 h-3.5" /> Local ROMs ({libraryResults.roms.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {libraryResults.roms.map(renderGameCard)}
                </div>
              </section>
            )}

            {libraryResults.playlists.length +
              libraryResults.audio.length +
              libraryResults.video.length +
              libraryResults.roms.length ===
              0 && (
              <div className="liquid-glass rounded-[20px] p-6 text-center text-sm text-white/60">
                No matching playlists or local media found in your library.
              </div>
            )}
          </div>
        )}

        {searchContext === 'all' && (
          <div className="space-y-6">
            {!qLower &&
              allHubHits.music.length === 0 &&
              allHubHits.movies.length === 0 &&
              allHubHits.tv.length === 0 &&
              allHubHits.anime.length === 0 &&
              allHubManga.length === 0 && (
                <div className="liquid-glass rounded-[22px] p-6 text-center text-sm text-white/65">
                  Type a query and press Enter to search across Music, Movies & TV, Anime, Games, Manga, and Local Files.
                </div>
              )}

            {allHubHits.music.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <Music2 className="w-3.5 h-3.5" /> Music
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {allHubHits.music.slice(0, 10).map((t) => renderTrackCard(t, allHubHits.music))}
                </div>
              </section>
            )}

            {(allHubHits.anime.length > 0 ||
              allHubHits.movies.length > 0 ||
              allHubHits.tv.length > 0) && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <Clapperboard className="w-3.5 h-3.5" /> Movies, TV & Anime
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {dedupeCinema([
                    ...allHubHits.tv.slice(0, 5),
                    ...allHubHits.movies.slice(0, 5),
                    ...allHubHits.anime.slice(0, 5),
                  ]).map(renderCinemaCard)}
                </div>
              </section>
            )}

            {(allHubHits.pcGames.length > 0 || (remotePcGames && remotePcGames.length > 0)) && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5 text-emerald-400" /> PC Game Downloads
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {(allHubHits.pcGames.length > 0 ? allHubHits.pcGames : remotePcGames || [])
                    .slice(0, 10)
                    .map(renderPcGameCard)}
                </div>
              </section>
            )}

            {allHubGames.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <Gamepad2 className="w-3.5 h-3.5" /> Games
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {allHubGames.slice(0, 10).map(renderGameCard)}
                </div>
              </section>
            )}

            {allHubManga.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" /> Manga
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {allHubManga.slice(0, 10).map(renderMangaCard)}
                </div>
              </section>
            )}

            {allHubLocalTracks.length + allHubLocalVideos.length + allHubLocalRoms.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5" /> Local Files
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {allHubLocalTracks.map((t) => renderTrackCard(t, localTracks))}
                  {allHubLocalVideos.map(renderCinemaCard)}
                  {allHubLocalRoms.map(renderGameCard)}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
