import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Gamepad2,
  Mic,
  Moon,
  Music2,
  Play,
  Shuffle,
  Sparkles,
  TrendingUp,
  Tv,
} from 'lucide-react';
import { SEED_ALBUMS, SEED_ARTISTS, useAppStore } from '../../store/useAppStore';
import type { GlassFinish } from '../../types/media';
import { deriveAlbumsAndArtists } from '../../utils/catalogDerive';
import { formatTime } from '../../utils/lrcParser';
import { MediaImage } from '../glass/MediaImage';
import { SourceIconBadge } from '../glass/ProviderIcons';

const FINISH_ORDER: GlassFinish[] = ['adaptive', 'clear', 'obsidian', 'sand'];

function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function sourceBadge(source: string): string {
  if (source === 'saavn') return '320K';
  if (source === 'ytmusic') return '';
  if (source === 'audius') return 'AUDIUS';
  if (source === 'local') return 'LOCAL';
  return 'HI-FI';
}

export const HomeView: React.FC = () => {
  const {
    tracks,
    movies,
    tvShows,
    anime,
    games,
    glassFinish,
    setGlassFinish,
    playTrack,
    openAlbum,
    openArtist,
    openCinema,
    openGame,
    setTab,
    setSearchOpen,
    setPlayerOpen,
  } = useAppStore();

  const [filter, setFilter] = useState<'all' | 'music' | 'movies' | 'tv' | 'anime' | 'games'>('all');
  const [featuredIndex, setFeaturedIndex] = useState(0);
  const [carouselPaused, setCarouselPaused] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const featuredTracks = useMemo(() => tracks.slice(0, 6), [tracks]);
  const safeFeaturedIndex = featuredTracks.length > 0 ? featuredIndex % featuredTracks.length : 0;
  const featuredTrack = featuredTracks[safeFeaturedIndex];
  const chartTracks = useMemo(() => {
    const apiCharts = tracks.filter((t) => t.source === 'ytmusic' || t.source === 'saavn');
    return (apiCharts.length > 0 ? apiCharts : tracks).slice(0, 6);
  }, [tracks]);
  const { albums: liveAlbums, artists: liveArtists } = useMemo(() => deriveAlbumsAndArtists(tracks), [tracks]);
  const homeAlbums = liveAlbums.length > 0 ? liveAlbums.slice(0, 4) : SEED_ALBUMS.slice(0, 4);
  const homeArtists = liveArtists.length > 0 ? liveArtists.slice(0, 4) : SEED_ARTISTS.slice(0, 4);
  const greeting = useMemo(() => getGreeting(), []);

  const cinemaList = useMemo(() => {
    if (filter === 'anime') return anime.slice(0, 16);
    if (filter === 'movies') return movies.slice(0, 16);
    if (filter === 'tv') return tvShows.slice(0, 16);
    return [...movies.slice(0, 6), ...tvShows.slice(0, 5), ...anime.slice(0, 5)];
  }, [filter, movies, tvShows, anime]);

  useEffect(() => {
    if (carouselPaused || featuredTracks.length <= 1) return;
    const timer = window.setInterval(() => {
      setFeaturedIndex((prev) => (prev + 1) % featuredTracks.length);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [carouselPaused, featuredTracks.length]);

  const goToFeatured = (idx: number) => {
    if (featuredTracks.length === 0) return;
    setFeaturedIndex((idx + featuredTracks.length) % featuredTracks.length);
  };

  const cycleFinish = () => {
    const idx = FINISH_ORDER.indexOf(glassFinish);
    setGlassFinish(FINISH_ORDER[(idx + 1) % FINISH_ORDER.length]);
  };

  const handleShuffleAll = () => {
    if (tracks.length === 0) return;
    const pick = tracks[Math.floor(Math.random() * tracks.length)];
    void playTrack(pick, tracks);
    setPlayerOpen(true);
  };

  return (
    <div className="space-y-7 pb-6">
      {/* Top Brand Bar (Mobile only — Desktop uses Top Floating Header in FloatingDock) */}
      <header className="flex md:hidden items-center justify-between pt-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full liquid-glass flex items-center justify-center shadow-lg">
            <svg
              viewBox="0 0 24 24"
              className="w-5 h-5"
              fill="none"
              stroke="#4ade80"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 12h4V6h5v12h5v-6h4" />
            </svg>
          </div>
          <span
            className="text-lg font-bold tracking-[0.14em]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            SQUARE
          </span>
        </div>

        <button
          type="button"
          onClick={cycleFinish}
          title={`Glass Finish: ${glassFinish}`}
          className="liquid-pill rounded-full px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
          <span className="capitalize">{glassFinish}</span>
        </button>
      </header>

      {/* BeatWave Greeting + Moon Orb */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-[32px] md:text-[38px] font-extrabold tracking-tight leading-none">{greeting}</h1>
          <p className="text-sm text-white/60 mt-1.5">Unwind with the latest English hits</p>
        </div>
        <button
          type="button"
          onClick={cycleFinish}
          aria-label="Cycle glass finish"
          className="w-11 h-11 rounded-full liquid-glass flex items-center justify-center overflow-hidden shadow-lg cursor-pointer hover:scale-105 transition shrink-0"
        >
          <Moon className="w-5 h-5 text-stone-200" />
        </button>
      </div>

      {/* Category Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'music', label: 'Music' },
            { id: 'movies', label: 'Movies' },
            { id: 'tv', label: 'TV Series' },
            { id: 'anime', label: 'Anime' },
            { id: 'games', label: 'Games' },
          ] as const
        ).map((pill) => (
          <button
            key={pill.id}
            type="button"
            onClick={() => setFilter(pill.id)}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer shrink-0 ${
              filter === pill.id
                ? 'bg-white text-black shadow-md'
                : 'liquid-pill text-white/80 hover:text-white'
            }`}
          >
            {pill.label}
          </button>
        ))}
      </div>

      {/* Hero Bento: Featured Hero Carousel + Global Charts Glass Panel */}
      {(filter === 'all' || filter === 'music') && (featuredTrack || chartTracks.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {featuredTrack && (
            <section
              onMouseEnter={() => setCarouselPaused(true)}
              onMouseLeave={() => setCarouselPaused(false)}
              onTouchStart={(e) => {
                touchStartX.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                if (touchStartX.current === null) return;
                const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
                touchStartX.current = null;
                if (Math.abs(dx) > 40) {
                  goToFeatured(safeFeaturedIndex + (dx < 0 ? 1 : -1));
                }
              }}
              className={`${
                chartTracks.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'
              } relative rounded-[30px] overflow-hidden liquid-glass aspect-[16/11] sm:aspect-[16/9] lg:aspect-auto lg:min-h-[380px] shadow-2xl group select-none`}
            >
              <MediaImage
                key={featuredTrack.id}
                src={featuredTrack.cover}
                alt={featuredTrack.title}
                className="absolute inset-0 w-full h-full object-cover transition-all duration-700 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/15" />

              <div className="relative h-full p-5 sm:p-6 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="liquid-pill rounded-full px-3 py-1 text-[11px] font-bold tracking-wider uppercase inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span>FEATURED</span>
                    <span className="text-white/40">•</span>
                    <SourceIconBadge
                      source={featuredTrack.source}
                      label={sourceBadge(featuredTrack.source)}
                      size={13}
                    />
                  </span>

                  {featuredTracks.length > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Previous featured song"
                        onClick={() => goToFeatured(safeFeaturedIndex - 1)}
                        className="liquid-pill rounded-full w-8 h-8 flex items-center justify-center hover:bg-white/25 transition cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next featured song"
                        onClick={() => goToFeatured(safeFeaturedIndex + 1)}
                        className="liquid-pill rounded-full w-8 h-8 flex items-center justify-center hover:bg-white/25 transition cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <h2 className="text-[26px] sm:text-[30px] font-extrabold leading-tight tracking-tight line-clamp-1">
                    {featuredTrack.title}
                  </h2>
                  <p className="text-sm text-white/75 mt-0.5 truncate">{featuredTrack.artist}</p>

                  <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          void playTrack(featuredTrack, tracks);
                          setPlayerOpen(true);
                        }}
                        className="bg-white text-black font-semibold text-sm px-5 sm:px-6 py-2.5 rounded-full inline-flex items-center gap-2 shadow-lg hover:bg-white/90 active:scale-95 transition cursor-pointer"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        Play
                      </button>
                      <button
                        type="button"
                        onClick={handleShuffleAll}
                        className="liquid-pill rounded-full font-semibold text-sm px-4 sm:px-5 py-2.5 inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Shuffle className="w-4 h-4" />
                        Shuffle
                      </button>
                    </div>

                    {featuredTracks.length > 1 && (
                      <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full liquid-glass shrink-0">
                        {featuredTracks.map((item, idx) => (
                          <button
                            key={item.id}
                            type="button"
                            aria-label={`Show featured song ${idx + 1}: ${item.title}`}
                            onClick={() => goToFeatured(idx)}
                            className={`h-1.5 rounded-full transition-all cursor-pointer ${
                              idx === safeFeaturedIndex
                                ? 'w-5 bg-white'
                                : 'w-1.5 bg-white/40 hover:bg-white/70'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Global Top Charts Quick List / Bento Right Panel */}
          {chartTracks.length > 0 && (
            <section
              className={`${
                featuredTrack ? 'lg:col-span-5' : 'lg:col-span-12'
              } liquid-glass glass-sheen rounded-[30px] p-4 sm:p-5 flex flex-col justify-between gap-3`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold tracking-tight flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-300" />
                  Global Charts
                </h3>
                <button
                  type="button"
                  onClick={() => setTab('music')}
                  className="text-xs text-white/65 hover:text-white cursor-pointer"
                >
                  Open Music Hub
                </button>
              </div>
              <div className="space-y-2 flex-1 flex flex-col justify-center">
                {chartTracks.map((track, idx) => (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => {
                      void playTrack(track, tracks);
                      setPlayerOpen(true);
                    }}
                    className="w-full bg-white/[0.06] hover:bg-white/15 border border-white/10 rounded-[18px] p-2 flex items-center gap-3 text-left transition cursor-pointer"
                  >
                    <span className="w-5 text-center text-xs font-extrabold text-white/50">{idx + 1}</span>
                    <MediaImage
                      src={track.cover}
                      alt={track.title}
                      className="w-10 h-10 rounded-[11px] object-cover shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold truncate">{track.title}</p>
                      <div className="flex items-center gap-1.5 text-xs text-white/60 min-w-0">
                        <SourceIconBadge source={track.source} showLabel={false} size={12} className="shrink-0" />
                        <span className="truncate">{track.artist}</span>
                      </div>
                    </div>
                    <span className="text-[11px] text-white/50 font-medium pr-1">
                      {formatTime(track.duration)}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* BeatWave Latest Hits Rail (Mobile) -> Responsive Grid (Tablet/Desktop) */}
      {(filter === 'all' || filter === 'music') && (
        <section className="relative space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-xl font-bold tracking-tight">Latest Hits</h3>
            <div className="flex items-center gap-2">
              <div className="hidden md:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Voice or text search"
                  className="w-9 h-9 rounded-full liquid-pill flex items-center justify-center hover:scale-105 transition cursor-pointer"
                >
                  <Mic className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleShuffleAll}
                  aria-label="Shuffle mix"
                  className="w-9 h-9 rounded-full liquid-pill flex items-center justify-center hover:scale-105 transition cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setTab('music')}
                className="text-xs text-white/65 hover:text-white cursor-pointer"
              >
                See all
              </button>
            </div>
          </div>

          <div className="relative">
            <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2 md:grid md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8 md:gap-4 md:overflow-visible md:pb-0">
              {tracks.slice(0, 16).map((track) => (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => {
                    void playTrack(track, tracks);
                    setPlayerOpen(true);
                  }}
                  className="w-[175px] sm:w-[195px] md:w-auto shrink-0 text-left cursor-pointer group"
                >
                  <div className="relative aspect-square rounded-[24px] overflow-hidden liquid-glass shadow-xl">
                    <MediaImage
                      src={track.cover}
                      alt={track.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                    />
                    <span className="absolute top-2.5 left-2.5 liquid-pill px-2 py-0.5 text-[10px] font-bold inline-flex items-center gap-1">
                      <SourceIconBadge
                        source={track.source}
                        label={sourceBadge(track.source)}
                        showLabel={Boolean(sourceBadge(track.source))}
                        size={12}
                      />
                    </span>
                    <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition" />
                  </div>
                  <p className="text-sm font-semibold mt-2 truncate">{track.title}</p>
                  <p className="text-xs text-white/60 truncate">{track.artist}</p>
                </button>
              ))}
            </div>

            {/* Mobile right-edge quick floating action circles (BeatWave style) */}
            <div className="flex md:hidden flex-col gap-2.5 absolute right-1.5 top-8 z-10">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Voice or text search"
                className="w-11 h-11 rounded-full liquid-glass-strong flex items-center justify-center hover:scale-105 transition cursor-pointer shadow-xl"
              >
                <Mic className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleShuffleAll}
                aria-label="Shuffle mix"
                className="w-11 h-11 rounded-full liquid-glass-strong flex items-center justify-center hover:scale-105 transition cursor-pointer shadow-xl"
              >
                <Shuffle className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* SQUARE Albums & Artists Showcase */}
      {(filter === 'all' || filter === 'music') && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xl font-bold tracking-tight flex items-center gap-2">
              <Music2 className="w-5 h-5 text-white/75" />
              Albums & Artists
            </h3>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8 gap-4">
            {homeAlbums.map((album) => (
              <button
                key={album.id}
                type="button"
                onClick={() => openAlbum(album)}
                className="liquid-glass glass-sheen rounded-[22px] p-2.5 text-left hover:bg-white/15 transition cursor-pointer"
              >
                <MediaImage
                  src={album.cover}
                  alt={album.title}
                  className="w-full aspect-square object-cover rounded-[16px]"
                />
                <p className="text-sm font-semibold mt-2 truncate">{album.title}</p>
                <p className="text-xs text-white/60 truncate">Album • {album.artist}</p>
              </button>
            ))}
            {homeArtists.map((artist) => (
              <button
                key={artist.id}
                type="button"
                onClick={() => openArtist(artist)}
                className="liquid-glass glass-sheen rounded-[22px] p-2.5 text-left hover:bg-white/15 transition cursor-pointer"
              >
                <MediaImage
                  src={artist.image}
                  alt={artist.name}
                  className="w-full aspect-square object-cover rounded-full"
                />
                <p className="text-sm font-semibold mt-2 truncate text-center uppercase">{artist.name}</p>
                <p className="text-xs text-white/60 truncate text-center">Artist Profile</p>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Movies, TV Series & Anime Section */}
      {(filter === 'all' || filter === 'movies' || filter === 'tv' || filter === 'anime') && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xl font-bold tracking-tight flex items-center gap-2">
              {filter === 'anime' || filter === 'tv' ? (
                <Tv className="w-5 h-5 text-pink-300" />
              ) : (
                <Film className="w-5 h-5 text-sky-300" />
              )}
              {filter === 'anime'
                ? 'Trending Anime'
                : filter === 'tv'
                ? 'Trending TV Series'
                : filter === 'movies'
                ? 'Featured Movies'
                : 'Cinema & Anime'}
            </h3>
            <button
              type="button"
              onClick={() => setTab('cinema')}
              className="text-xs text-white/65 hover:text-white cursor-pointer"
            >
              Open Watch Hub
            </button>
          </div>
          <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-1 md:grid md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8 md:overflow-visible md:gap-4 md:pb-0">
            {cinemaList.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openCinema(item)}
                className="w-[155px] md:w-auto shrink-0 text-left group cursor-pointer"
              >
                <div className="relative aspect-[2/3] rounded-[20px] overflow-hidden liquid-glass shadow-lg">
                  <MediaImage
                    src={item.poster}
                    alt={item.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                  />
                  <span
                    className={`absolute top-2 left-2 liquid-pill px-2 py-0.5 text-[10px] font-bold uppercase ${
                      item.mediaType === 'tv' ? 'text-sky-200 border border-sky-300/35' : ''
                    }`}
                  >
                    {item.mediaType === 'tv' ? 'SERIES' : item.kind}
                  </span>
                </div>
                <p className="text-xs font-semibold mt-2 truncate">{item.title}</p>
                <p className="text-[11px] text-white/55 truncate">{item.rating || item.subtitle}</p>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Games Arcade Quick Launch */}
      {(filter === 'all' || filter === 'games') && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xl font-bold tracking-tight flex items-center gap-2">
              <Gamepad2 className="w-5 h-5 text-emerald-300" />
              Instant Arcade
            </h3>
            <button
              type="button"
              onClick={() => setTab('games')}
              className="text-xs text-white/65 hover:text-white cursor-pointer"
            >
              See all ({games.length})
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4">
            {games.slice(0, 10).map((game) => (
              <button
                key={game.id}
                type="button"
                onClick={() => openGame(game)}
                className="liquid-glass glass-sheen rounded-[22px] p-3 flex items-center gap-3 text-left hover:bg-white/15 transition cursor-pointer"
              >
                <MediaImage
                  src={game.thumbnail}
                  alt={game.title}
                  className="w-16 h-16 rounded-[14px] object-cover shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{game.title}</p>
                  <p className="text-xs text-white/60 truncate">{game.genre}</p>
                  <span className="inline-block mt-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-200 font-medium">
                    Play Now
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
