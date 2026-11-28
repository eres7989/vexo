import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import { SEED_ALBUMS, SEED_ARTISTS, useAppStore } from '../../store/useAppStore';
import type { Artist, Track } from '../../types/media';
import { deriveAlbumsAndArtists } from '../../utils/catalogDerive';
import { formatTime } from '../../utils/lrcParser';
import { triggerTrackDownload } from '../../utils/musicDownload';
import { MediaImage } from '../glass/MediaImage';
import { SourceIconBadge } from '../glass/ProviderIcons';
import {
  MUSIC_MOODS,
  MusicStudioLeftRail,
  MusicStudioRightRail,
  type SourceFilter,
  type StudioSectionView,
} from './MusicStudioSidebars';

function sourceLabel(src: string): string {
  if (src === 'saavn') return '320K';
  if (src === 'ytmusic') return 'MUSIC';
  if (src === 'audius') return 'AUDIUS';
  if (src === 'local') return 'LOCAL';
  return 'HI-FI';
}

const EqualizerBars: React.FC<{ active: boolean }> = ({ active }) => (
  <span className="inline-flex items-end justify-center gap-[2px] h-3.5 w-4" aria-hidden="true">
    <span
      className={`w-[3px] rounded-full bg-[#10b981] ${
        active ? 'h-3 animate-pulse' : 'h-1.5'
      }`}
    />
    <span
      className={`w-[3px] rounded-full bg-[#10b981] ${
        active ? 'h-3.5 animate-pulse [animation-delay:150ms]' : 'h-2.5'
      }`}
    />
    <span
      className={`w-[3px] rounded-full bg-[#10b981] ${
        active ? 'h-2 animate-pulse [animation-delay:300ms]' : 'h-1.5'
      }`}
    />
  </span>
);

export const MusicHubView: React.FC = () => {
  const {
    tracks,
    localTracks,
    currentTrack,
    isPlaying,
    playTrack,
    togglePlay,
    setPlayerOpen,
    setQueueOpen,
    addToQueue,
    openAlbum,
    openArtist,
    favoriteIds,
    toggleFavorite,
    userPlaylists,
    activeUserPlaylistId,
    selectUserPlaylist,
    openPlaylistModal,
    prefetchTracks,
    renamePlaylist,
    deletePlaylist,
    removeTrackFromPlaylist,
  } = useAppStore();

  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [sectionView, setSectionView] = useState<StudioSectionView>('home');
  const [results, setResults] = useState<Track[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [showAllTracks, setShowAllTracks] = useState(false);
  const [downloadedTrackId, setDownloadedTrackId] = useState<string | null>(null);
  const [editingPlaylistName, setEditingPlaylistName] = useState(false);
  const [playlistNameDraft, setPlaylistNameDraft] = useState('');
  const [confirmDeletePlaylist, setConfirmDeletePlaylist] = useState(false);

  const searchAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);
  const albumShelfRef = useRef<HTMLDivElement | null>(null);
  const downloadTimerRef = useRef<number | null>(null);

  useEffect(() => () => searchAbortRef.current?.abort(), []);
  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) {
        window.clearTimeout(downloadTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setEditingPlaylistName(false);
    setConfirmDeletePlaylist(false);
    if (activeUserPlaylistId) {
      searchAbortRef.current?.abort();
      searchSeqRef.current += 1;
      setLoading(false);
      setQuery('');
      setResults(null);
      setSectionView('home');
      setShowAllTracks(false);
    }
  }, [activeUserPlaylistId]);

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

  const searchMusic = async (term: string) => {
    setQuery(term);
    setSectionView('home');
    setShowAllTracks(false);
    if (term.trim()) {
      selectUserPlaylist(null);
    }
    searchAbortRef.current?.abort();
    const seq = ++searchSeqRef.current;

    if (!term.trim() || term === 'Latest Hits') {
      setResults(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    searchAbortRef.current = controller;
    setLoading(true);
    try {
      const r = await fetch(`/api/music/discover?q=${encodeURIComponent(term)}`, {
        signal: controller.signal,
      });
      if (seq !== searchSeqRef.current) return;
      const data = (await r.json()) as { tracks?: Track[] };
      if (seq !== searchSeqRef.current) return;
      const found = data.tracks || [];
      setResults(found);
      if (found.length > 0) {
        prefetchTracks(found, 6);
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || seq !== searchSeqRef.current) return;
      setResults([]);
    } finally {
      if (seq === searchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const activeUserPlaylist = useMemo(
    () =>
      !results && sectionView === 'home' && activeUserPlaylistId
        ? userPlaylists.find((p) => p.id === activeUserPlaylistId) || null
        : null,
    [results, sectionView, activeUserPlaylistId, userPlaylists]
  );

  useEffect(() => {
    if (activeUserPlaylist?.tracks?.length) {
      prefetchTracks(activeUserPlaylist.tracks, 8);
    }
  }, [activeUserPlaylist?.id, activeUserPlaylist?.tracks, prefetchTracks]);

  const baseTracks = useMemo(() => {
    const raw = results ?? (activeUserPlaylist ? activeUserPlaylist.tracks : [...localTracks, ...tracks]);
    const seen = new Set<string>();
    const deduped: Track[] = [];
    for (const track of raw) {
      if (!seen.has(track.id)) {
        seen.add(track.id);
        deduped.push(track);
      }
    }
    return deduped;
  }, [results, activeUserPlaylist, localTracks, tracks]);
  const displayTracks = useMemo(() => {
    if (sourceFilter === 'all') return baseTracks;
    return baseTracks.filter((t) => t.source === sourceFilter);
  }, [baseTracks, sourceFilter]);

  const { albums: liveAlbums, artists: liveArtists } = useMemo(
    () => deriveAlbumsAndArtists(tracks),
    [tracks]
  );
  const hubAlbums = liveAlbums.length > 0 ? liveAlbums : SEED_ALBUMS;
  const hubArtists = liveArtists.length > 0 ? liveArtists : SEED_ARTISTS;

  const spotlightArtist: Artist = useMemo(() => {
    const isCompilationName = (name: string) => /\btop \d+\b|\bmix\b|\bplaylist\b|sunset/i.test(name);
    if (currentTrack && !isCompilationName(currentTrack.artist)) {
      const primaryName = currentTrack.artist.split(/,|&|\bfeat\.?\b/i)[0].trim().toLowerCase();
      const matched = hubArtists.find(
        (a) =>
          (currentTrack.artistId && a.id === currentTrack.artistId) ||
          a.name.toLowerCase() === primaryName
      );
      if (matched) return matched;
    }
    const realArtist =
      hubArtists.find((a) => !isCompilationName(a.name) && a.topTracks.length > 0) ||
      hubArtists[0] ||
      SEED_ARTISTS[0];
    return realArtist;
  }, [currentTrack, hubArtists]);

  const heroImage = results
    ? displayTracks[0]?.artistImage || displayTracks[0]?.cover || spotlightArtist?.image
    : spotlightArtist?.image || displayTracks[0]?.artistImage || displayTracks[0]?.cover;

  const visibleTracks = useMemo(
    () => (showAllTracks ? displayTracks : displayTracks.slice(0, 6)),
    [displayTracks, showAllTracks]
  );

  const handleRowPlay = (track: Track, list: Track[]) => {
    if (currentTrack?.id === track.id) {
      if (!isPlaying) {
        void togglePlay();
      }
      setPlayerOpen(true);
    } else {
      const nextList = results ? [track] : list;
      void playTrack(track, nextList);
      setPlayerOpen(true);
    }
  };

  const handleButtonPlayPause = (track: Track, list: Track[]) => {
    if (currentTrack?.id === track.id) {
      void togglePlay();
    } else {
      const nextList = results ? [track] : list;
      void playTrack(track, nextList);
      setPlayerOpen(true);
    }
  };

  const handleDiscoverReset = () => {
    selectUserPlaylist(null);
    setSourceFilter('all');
    setSectionView('home');
    void searchMusic('');
  };

  const handleChartsSelect = () => {
    selectUserPlaylist(null);
    setSourceFilter('all');
    void searchMusic('Billboard Hot 100');
  };

  const handleSourceChange = (source: SourceFilter) => {
    selectUserPlaylist(null);
    setSourceFilter(source);
    setSectionView('home');
    setShowAllTracks(false);
  };

  const scrollAlbums = (direction: -1 | 1) => {
    albumShelfRef.current?.scrollBy({ left: direction * 340, behavior: 'smooth' });
  };

  const normalizedQuery = query.trim().toLowerCase();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start pb-6 pt-1">
      {/* Left Studio Rail (Desktop lg+) */}
      <div className="hidden lg:block lg:col-span-3 xl:col-span-2 min-w-0 lg:sticky lg:top-24">
        <MusicStudioLeftRail
          sectionView={sectionView}
          sourceFilter={sourceFilter}
          activeQuery={query}
          localCount={localTracks.length}
          favoritesCount={favoriteIds.size}
          userPlaylists={userPlaylists}
          activeUserPlaylistId={activeUserPlaylistId}
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          onDiscover={handleDiscoverReset}
          onCharts={handleChartsSelect}
          onFilterSource={handleSourceChange}
          onSelectSection={setSectionView}
          onSelectMood={(mood) => void searchMusic(mood)}
          onSelectUserPlaylist={(id) => {
            searchAbortRef.current?.abort();
            searchSeqRef.current += 1;
            setLoading(false);
            setQuery('');
            setResults(null);
            selectUserPlaylist(id);
            setSectionView('home');
            setShowAllTracks(false);
          }}
          onOpenCreatePlaylist={() => openPlaylistModal(null)}
          onOpenPlayer={() => setPlayerOpen(true)}
        />
      </div>

      {/* Center Studio */}
      <div className="lg:col-span-6 xl:col-span-7 space-y-5 min-w-0">
        {/* Top Toolbar */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            {/* Liquid Glass Search Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void searchMusic(query);
              }}
              className="liquid-glass rounded-full px-4 py-2.5 flex items-center gap-2.5 flex-1 min-w-0"
            >
              <Search className="w-4 h-4 text-white/60 shrink-0" />
              <input
                type="text"
                aria-label="Search music"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search songs, artists, or albums..."
                className="bg-transparent outline-none text-sm w-full placeholder:text-white/45"
              />
              {query && !loading && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => void searchMusic('')}
                  className="text-white/50 hover:text-white transition cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {loading && <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />}
            </form>

            {/* Play All & Shuffle Pills */}
            {displayTracks.length > 0 && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void playTrack(displayTracks[0], displayTracks);
                    setPlayerOpen(true);
                  }}
                  className="bg-[#10b981] hover:bg-emerald-400 text-black font-bold text-xs px-4 py-2.5 rounded-full inline-flex items-center gap-1.5 shadow-[0_8px_20px_rgba(16,185,129,0.3)] cursor-pointer transition"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Play All
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const pick = displayTracks[Math.floor(Math.random() * displayTracks.length)];
                    void playTrack(pick, displayTracks);
                    setPlayerOpen(true);
                  }}
                  className="liquid-pill rounded-full font-semibold text-xs px-3.5 py-2.5 inline-flex items-center gap-1.5 cursor-pointer text-white"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  Shuffle
                </button>
              </div>
            )}
          </div>

          {/* Source Filter Pills */}
          <div className="flex gap-2 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'all', label: 'All Sources' },
                { id: 'ytmusic', label: 'Music' },
                { id: 'saavn', label: '320K Hi-Fi' },
                { id: 'audius', label: 'Audius' },
                { id: 'local', label: `Local (${localTracks.length})` },
              ] as const
            ).map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => handleSourceChange(src.id)}
                className={`px-3.5 py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-xs font-semibold shrink-0 cursor-pointer transition inline-flex items-center gap-1.5 ${
                  sourceFilter === src.id
                    ? 'bg-white text-black shadow'
                    : 'liquid-pill text-white/80 hover:text-white'
                }`}
              >
                {src.id !== 'all' && (
                  <SourceIconBadge
                    source={src.id}
                    showLabel={false}
                    size={13}
                    active={sourceFilter === src.id}
                  />
                )}
                <span>{src.label}</span>
              </button>
            ))}
          </div>

          {/* Mobile (< lg) Compact Horizontal Menu & Mood Strip */}
          <div className="lg:hidden flex gap-2 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => openPlaylistModal(null)}
              className="px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition inline-flex items-center gap-1 bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/30"
            >
              <Plus className="w-3 h-3" />
              Playlist
            </button>
            <button
              type="button"
              onClick={handleDiscoverReset}
              className={`px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition inline-flex items-center ${
                sectionView === 'home' && !results && !activeUserPlaylistId
                  ? 'bg-[#10b981] text-black'
                  : 'liquid-glass text-white/80'
              }`}
            >
              Discover
            </button>
            {userPlaylists.map((pl) => {
              const isPlActive = sectionView === 'home' && !results && activeUserPlaylistId === pl.id;
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    searchAbortRef.current?.abort();
                    searchSeqRef.current += 1;
                    setLoading(false);
                    setQuery('');
                    setResults(null);
                    selectUserPlaylist(pl.id);
                    setSectionView('home');
                    setShowAllTracks(false);
                  }}
                  className={`px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition inline-flex items-center gap-1 ${
                    isPlActive ? 'bg-[#10b981] text-black' : 'liquid-glass text-white/80'
                  }`}
                >
                  <span className="truncate max-w-[120px]">{pl.name}</span>
                  <span className="opacity-65 text-[10px]">({pl.tracks.length})</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSectionView('artists')}
              className={`px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition inline-flex items-center ${
                sectionView === 'artists'
                  ? 'bg-[#10b981] text-black'
                  : 'liquid-glass text-white/80'
              }`}
            >
              Artists
            </button>
            <button
              type="button"
              onClick={() => setSectionView('albums')}
              className={`px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition inline-flex items-center ${
                sectionView === 'albums'
                  ? 'bg-[#10b981] text-black'
                  : 'liquid-glass text-white/80'
              }`}
            >
              Albums
            </button>
            {MUSIC_MOODS.map((mood) => {
              const activeMood =
                sectionView === 'home' &&
                !activeUserPlaylistId &&
                ((mood === 'Latest Hits' && !results) || normalizedQuery === mood.toLowerCase());
              return (
                <button
                  key={mood}
                  type="button"
                  onClick={() => void searchMusic(mood)}
                  className={`px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition inline-flex items-center ${
                    activeMood
                      ? 'bg-emerald-500/25 border border-emerald-400/40 text-emerald-200'
                      : 'liquid-glass text-white/75 hover:bg-white/15'
                  }`}
                >
                  {mood}
                </button>
              );
            })}
          </div>
        </div>

        {/* Dedicated Artists Grid View */}
        {sectionView === 'artists' && (
          <section className="liquid-glass-strong rounded-[24px] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold tracking-tight text-white">Artists</h2>
                <p className="text-xs text-white/55">
                  Explore trending creators and live releases
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSectionView('home')}
                className="liquid-pill px-3.5 py-1.5 text-xs font-semibold text-white/85 cursor-pointer"
              >
                Back to Studio
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {hubArtists.map((artist) => (
                <button
                  key={artist.id}
                  type="button"
                  onClick={() => openArtist(artist)}
                  className="text-center cursor-pointer group p-2 rounded-[18px] bg-white/[0.04] hover:bg-white/[0.1] transition"
                >
                  <div className="aspect-square w-full rounded-full overflow-hidden liquid-glass">
                    <MediaImage
                      src={artist.image}
                      alt={artist.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                    />
                  </div>
                  <p className="text-xs font-semibold mt-2.5 truncate text-white">{artist.name}</p>
                  <p className="text-[11px] text-white/50 truncate">
                    {artist.topTracks.length} {artist.topTracks.length === 1 ? 'Track' : 'Tracks'}
                  </p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Dedicated Albums Grid View */}
        {sectionView === 'albums' && (
          <section className="liquid-glass-strong rounded-[24px] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold tracking-tight text-white">Albums</h2>
                <p className="text-xs text-white/55">
                  Curated studio releases and full tracklists
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSectionView('home')}
                className="liquid-pill px-3.5 py-1.5 text-xs font-semibold text-white/85 cursor-pointer"
              >
                Back to Studio
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {hubAlbums.map((album) => (
                <button
                  key={album.id}
                  type="button"
                  onClick={() => openAlbum(album)}
                  className="text-left cursor-pointer group"
                >
                  <div className="aspect-square w-full rounded-[18px] overflow-hidden relative glass-sheen liquid-glass">
                    <MediaImage
                      src={album.cover}
                      alt={album.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                    />
                  </div>
                  <p className="text-xs font-semibold mt-2 truncate text-white">{album.title}</p>
                  <p className="text-[11px] text-white/55 truncate">
                    {album.artist}
                    {album.year ? ` • ${album.year}` : ''}
                  </p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Hero Banner (Custom Playlist or Spotlight Studio View) */}
        {sectionView === 'home' && activeUserPlaylist && (
          <section className="rounded-[24px] overflow-hidden relative min-h-[190px] sm:min-h-[215px] lg:min-h-[225px] liquid-glass-strong flex items-center">
            <MediaImage
              src={activeUserPlaylist.tracks[0]?.cover || '/covers/cover-fallback.svg'}
              alt={activeUserPlaylist.name}
              className="absolute inset-0 w-full h-full object-cover object-center scale-105"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(90deg, rgba(10,10,14,0.96) 0%, rgba(10,10,14,0.78) 54%, rgba(10,10,14,0.28) 100%)',
              }}
            />
            <div className="relative z-10 w-full min-w-0 p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
              <MediaImage
                src={activeUserPlaylist.tracks[0]?.cover || '/covers/cover-fallback.svg'}
                alt={activeUserPlaylist.name}
                className="w-24 h-24 sm:w-28 sm:h-28 rounded-[18px] object-cover shrink-0 border border-white/20 shadow-[0_14px_34px_rgba(0,0,0,0.55)]"
              />
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
                    <ListMusic className="w-4 h-4 text-[#10b981]" />
                    <span>Custom Playlist</span>
                  </span>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white/10 text-white/80">
                    {activeUserPlaylist.tracks.length}{' '}
                    {activeUserPlaylist.tracks.length === 1 ? 'Track' : 'Tracks'}
                  </span>
                </div>

                {editingPlaylistName ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const cleaned = playlistNameDraft.trim();
                      if (cleaned) {
                        void renamePlaylist(activeUserPlaylist.id, cleaned);
                      }
                      setEditingPlaylistName(false);
                    }}
                    className="flex flex-wrap items-center gap-2 max-w-md"
                  >
                    <input
                      type="text"
                      aria-label="Playlist name"
                      value={playlistNameDraft}
                      onChange={(e) => setPlaylistNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setEditingPlaylistName(false);
                        }
                      }}
                      maxLength={60}
                      autoFocus
                      className="liquid-glass rounded-full px-4 py-1.5 text-sm font-bold text-white outline-none flex-1 min-w-[160px]"
                    />
                    <button
                      type="submit"
                      className="bg-[#10b981] hover:bg-emerald-400 text-black font-bold text-xs px-3.5 py-1.5 rounded-full cursor-pointer transition"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPlaylistName(false)}
                      className="liquid-pill text-xs font-semibold px-3 py-1.5 text-white/80 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <h1 className="text-2xl sm:text-3xl xl:text-4xl font-black tracking-tight text-white leading-tight truncate">
                      {activeUserPlaylist.name}
                    </h1>
                    <button
                      type="button"
                      aria-label="Rename playlist"
                      title="Rename playlist"
                      onClick={() => {
                        setPlaylistNameDraft(activeUserPlaylist.name);
                        setEditingPlaylistName(true);
                      }}
                      className="w-9 h-9 sm:w-8 sm:h-8 rounded-full liquid-pill flex items-center justify-center text-white/75 hover:text-white shrink-0 cursor-pointer transition"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {displayTracks.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          void playTrack(displayTracks[0], displayTracks);
                          setPlayerOpen(true);
                        }}
                        className="bg-[#10b981] hover:bg-emerald-400 text-black font-bold text-xs px-4 py-2 rounded-full inline-flex items-center gap-1.5 shadow-[0_8px_24px_rgba(16,185,129,0.35)] cursor-pointer transition"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Play All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const pick =
                            displayTracks[Math.floor(Math.random() * displayTracks.length)];
                          void playTrack(pick, displayTracks);
                          setPlayerOpen(true);
                        }}
                        className="liquid-pill font-semibold text-xs px-3.5 py-2 inline-flex items-center gap-1.5 cursor-pointer text-white"
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                        Shuffle
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          addToQueue(displayTracks);
                          setQueueOpen(true);
                        }}
                        className="liquid-pill font-semibold text-xs px-3.5 py-2 inline-flex items-center gap-1.5 cursor-pointer text-white"
                      >
                        <ListPlus className="w-3.5 h-3.5" />
                        Queue
                      </button>
                    </>
                  )}
                  {confirmDeletePlaylist ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          void deletePlaylist(activeUserPlaylist.id);
                          setConfirmDeletePlaylist(false);
                        }}
                        className="px-3.5 py-2 rounded-full text-xs font-bold bg-rose-500 hover:bg-rose-400 text-white inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Confirm Delete?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePlaylist(false)}
                        className="liquid-pill text-xs font-semibold px-3 py-2 text-white/75 hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePlaylist(true)}
                      aria-label={`Delete playlist ${activeUserPlaylist.name}`}
                      className="liquid-pill font-semibold text-xs px-3.5 py-2 inline-flex items-center gap-1.5 cursor-pointer text-rose-300 hover:text-rose-200"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Spotlight Hero Banner (Default Studio View) */}
        {sectionView === 'home' && !activeUserPlaylist && (
          <section className="rounded-[24px] overflow-hidden relative min-h-[190px] sm:min-h-[215px] lg:min-h-[225px] liquid-glass-strong flex items-center">
            {heroImage && (
              <MediaImage
                src={heroImage}
                alt={results ? query : spotlightArtist.name}
                className="absolute inset-0 w-full h-full object-cover object-[75%_25%] scale-105"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(90deg, rgba(10,10,14,0.95) 0%, rgba(10,10,14,0.72) 48%, rgba(10,10,14,0.18) 100%)',
              }}
            />
            <div className="relative z-10 w-full min-w-0 p-5 sm:p-7 max-w-xl space-y-3">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
                <BadgeCheck className="w-4 h-4 text-[#10b981]" />
                <span>{results ? 'Search Studio' : 'Artist'}</span>
              </div>

              <h1 className="text-3xl sm:text-4xl xl:text-5xl font-black tracking-tight text-white leading-none truncate">
                {results ? query || 'Search Results' : spotlightArtist.name}
              </h1>

              <p className="text-xs sm:text-sm text-white/70 font-medium">
                {results
                  ? `${displayTracks.length} Live ${displayTracks.length === 1 ? 'Track' : 'Tracks'} Found • ${
                      sourceFilter === 'all' ? 'All Sources' : sourceLabel(sourceFilter)
                    } Ready`
                  : `Trending Live • ${spotlightArtist.topTracks.length} Featured ${
                      spotlightArtist.topTracks.length === 1 ? 'Track' : 'Tracks'
                    } • 320K Hi-Fi Ready`}
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {results ? (
                  <>
                    {displayTracks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          void playTrack(displayTracks[0], displayTracks);
                          setPlayerOpen(true);
                        }}
                        className="bg-[#10b981] hover:bg-emerald-400 text-black font-bold text-xs px-5 py-2.5 rounded-full inline-flex items-center gap-1.5 shadow-[0_8px_24px_rgba(16,185,129,0.35)] cursor-pointer transition"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Play Results
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void searchMusic('')}
                      className="liquid-pill font-semibold text-xs px-4 py-2.5 inline-flex items-center gap-1.5 cursor-pointer text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                      Clear Search
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const spotlightList =
                          spotlightArtist.topTracks.length > 0
                            ? spotlightArtist.topTracks
                            : displayTracks;
                        if (spotlightList.length > 0) {
                          void playTrack(spotlightList[0], spotlightList);
                          setPlayerOpen(true);
                        }
                      }}
                      className="bg-[#10b981] hover:bg-emerald-400 text-black font-bold text-xs px-5 py-2.5 rounded-full inline-flex items-center gap-1.5 shadow-[0_8px_24px_rgba(16,185,129,0.35)] cursor-pointer transition"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Play Spotlight
                    </button>
                    <button
                      type="button"
                      onClick={() => openArtist(spotlightArtist)}
                      className="liquid-pill font-semibold text-xs px-4 py-2.5 inline-flex items-center gap-1.5 cursor-pointer text-white"
                    >
                      View Artist
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Numbered Track Table (Playlist) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white truncate">
                {activeUserPlaylist
                  ? activeUserPlaylist.name
                  : results
                  ? `Results for "${query}"`
                  : 'Playlist'}
              </h2>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-white/70 shrink-0">
                {displayTracks.length}
              </span>
            </div>

            {displayTracks.length > 0 && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    addToQueue(displayTracks);
                    setQueueOpen(true);
                  }}
                  aria-label="Add playlist tracks to queue"
                  className="text-xs font-semibold text-white/65 hover:text-white inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <ListPlus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Queue</span>
                </button>
                <span className="text-white/25" aria-hidden="true">
                  •
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const pick = displayTracks[Math.floor(Math.random() * displayTracks.length)];
                    void playTrack(pick, displayTracks);
                    setPlayerOpen(true);
                  }}
                  className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition cursor-pointer"
                >
                  Shuffle
                </button>
                {displayTracks.length > 6 && (
                  <>
                    <span className="text-white/25" aria-hidden="true">
                      •
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAllTracks((v) => !v)}
                      aria-expanded={showAllTracks}
                      className="text-xs font-semibold text-white/75 hover:text-white transition cursor-pointer"
                    >
                      {showAllTracks ? 'Show less' : `See all (${displayTracks.length})`}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="liquid-glass rounded-[24px] p-2 sm:p-3 space-y-1">
            {visibleTracks.map((track, idx) => {
              const fav = favoriteIds.has(track.id);
              const isActive = currentTrack?.id === track.id;
              const isThisPlaying = isActive && isPlaying;
              const label = sourceLabel(track.source);

              return (
                <div
                  key={track.id}
                  className={`rounded-[16px] px-2.5 py-2 flex items-center gap-2.5 sm:gap-3 transition border ${
                    isActive
                      ? 'bg-white/12 border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.28)]'
                      : 'border-transparent hover:bg-white/[0.07]'
                  }`}
                >
                  {/* Clickable Track Main Area (Rank + Cover + Title/Artist) */}
                  <button
                    type="button"
                    onClick={() => handleRowPlay(track, displayTracks)}
                    className="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0 text-left cursor-pointer"
                  >
                    {/* 1. Rank or Equalizer */}
                    <div className="w-7 flex items-center justify-center shrink-0">
                      {isActive ? (
                        <EqualizerBars active={isPlaying} />
                      ) : (
                        <span className="text-xs font-bold text-white/45 tabular-nums">
                          #{idx + 1}
                        </span>
                      )}
                    </div>

                    {/* 2. Cover Thumbnail */}
                    <MediaImage
                      src={track.cover}
                      alt={track.title}
                      className="w-10 h-10 rounded-[10px] object-cover shrink-0"
                    />

                    {/* 3. Track Title + Artist */}
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-semibold truncate ${
                          isActive ? 'text-[#10b981]' : 'text-white'
                        }`}
                      >
                        {track.title}
                      </p>
                      <p className="text-xs text-white/55 truncate">{track.artist}</p>
                    </div>
                  </button>

                  {/* 4. Source Quality Badge (sm+) */}
                  <div className="hidden sm:flex items-center shrink-0">
                    <SourceIconBadge
                      source={track.source}
                      label={label}
                      showLabel={Boolean(label)}
                      size={12}
                      className="px-2 py-1 rounded-full bg-white/[0.06] text-[10px] font-bold text-emerald-300/90"
                    />
                  </div>

                  {/* 5. Duration */}
                  <span className="hidden sm:inline-block text-xs font-medium text-white/50 tabular-nums w-10 text-right shrink-0">
                    {track.duration > 0 ? formatTime(track.duration) : '--:--'}
                  </span>

                  {/* 6. Download, Playlist, Favorite + Play Controls */}
                  <div className="flex items-center gap-1 shrink-0">
                    {track.source !== 'synth' && (
                      <button
                        type="button"
                        aria-label={`Download ${track.title}`}
                        title="Download track"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDownloadTrack(track);
                        }}
                        className={`hidden sm:inline-flex items-center justify-center p-1.5 sm:p-2 rounded-full cursor-pointer transition ${
                          downloadedTrackId === track.id
                            ? 'text-emerald-400'
                            : 'text-white/50 hover:text-white'
                        }`}
                      >
                        {downloadedTrackId === track.id ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                      </button>
                    )}
                    {activeUserPlaylist ? (
                      <button
                        type="button"
                        aria-label={`Remove ${track.title} from ${activeUserPlaylist.name}`}
                        title="Remove from playlist"
                        onClick={(e) => {
                          e.stopPropagation();
                          void removeTrackFromPlaylist(activeUserPlaylist.id, track.id);
                        }}
                        className="w-9 h-9 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-full cursor-pointer transition text-white/50 hover:text-rose-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Add ${track.title} to playlist`}
                        title="Add to playlist"
                        onClick={(e) => {
                          e.stopPropagation();
                          openPlaylistModal(track);
                        }}
                        className="hidden sm:inline-flex items-center justify-center p-1.5 sm:p-2 rounded-full cursor-pointer transition text-white/50 hover:text-emerald-300"
                      >
                        <ListPlus className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={fav ? `Remove ${track.title} from favorites` : `Favorite ${track.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleFavorite(track, 'music');
                      }}
                      className={`w-10 h-10 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-full cursor-pointer transition ${
                        fav ? 'text-rose-400' : 'text-white/50 hover:text-white'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${fav ? 'fill-current' : ''}`} />
                    </button>
                    <button
                      type="button"
                      aria-label={isThisPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleButtonPlayPause(track, displayTracks);
                      }}
                      className={`w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition ${
                        isActive
                          ? 'bg-[#10b981] text-black shadow-[0_0_14px_rgba(16,185,129,0.5)]'
                          : 'bg-white/12 text-white hover:bg-white/25'
                      }`}
                    >
                      {isThisPlaying ? (
                        <Pause className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}

            {displayTracks.length > 6 && (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => setShowAllTracks((v) => !v)}
                  aria-expanded={showAllTracks}
                  className="w-full py-2 rounded-[14px] text-xs font-semibold text-white/70 hover:text-white hover:bg-white/[0.06] transition cursor-pointer"
                >
                  {showAllTracks ? 'Collapse Playlist' : `Show All ${displayTracks.length} Tracks`}
                </button>
              </div>
            )}

            {displayTracks.length === 0 && (
              <div className="py-10 px-4 text-center space-y-3">
                <p className="text-sm font-semibold text-white/70">
                  {activeUserPlaylist
                    ? activeUserPlaylist.tracks.length === 0
                      ? `"${activeUserPlaylist.name}" has no tracks yet. Add songs from Discover or Search.`
                      : 'No tracks in this playlist match the selected source filter.'
                    : sourceFilter === 'local'
                    ? 'No local audio tracks imported yet.'
                    : 'No matching tracks found for this filter.'}
                </p>
                {activeUserPlaylist ? (
                  <button
                    type="button"
                    onClick={() => {
                      selectUserPlaylist(null);
                      setSourceFilter('all');
                    }}
                    className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    Browse Discover
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleDiscoverReset}
                    className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    Reset to Discover
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Bottom New Albums Horizontal Shelf */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
              New Albums
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Scroll albums left"
                onClick={() => scrollAlbums(-1)}
                className="w-9 h-9 sm:w-8 sm:h-8 rounded-full liquid-pill flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Scroll albums right"
                onClick={() => scrollAlbums(1)}
                className="w-9 h-9 sm:w-8 sm:h-8 rounded-full liquid-pill flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            ref={albumShelfRef}
            className="flex gap-3.5 overflow-x-auto no-scrollbar scroll-smooth pb-1"
          >
            {hubAlbums.map((album) => (
              <button
                key={album.id}
                type="button"
                onClick={() => openAlbum(album)}
                aria-label={`Open album ${album.title} by ${album.artist}`}
                className="w-[140px] sm:w-[158px] shrink-0 aspect-square rounded-[18px] overflow-hidden relative glass-sheen liquid-glass group cursor-pointer text-left"
              >
                <MediaImage
                  src={album.cover}
                  alt={album.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-transparent"
                />
                <div className="absolute inset-x-0 bottom-0 p-3">
                  <p className="text-xs font-bold text-white truncate">{album.title}</p>
                  <p className="text-[10px] text-white/65 truncate mt-0.5">
                    {album.artist}
                    {album.year ? ` • ${album.year}` : ''}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Right Studio Rail */}
      <div className="hidden lg:block lg:col-span-3 min-w-0 lg:sticky lg:top-24">
        <MusicStudioRightRail
          topSongs={displayTracks}
          artists={hubArtists}
          currentTrackId={currentTrack?.id}
          isPlaying={isPlaying}
          onPlayTrack={handleButtonPlayPause}
          onPlayAll={() => {
            if (displayTracks.length > 0) {
              void playTrack(displayTracks[0], displayTracks);
              setPlayerOpen(true);
            }
          }}
          onOpenArtist={openArtist}
          onViewAllArtists={() => setSectionView('artists')}
        />
      </div>
    </div>
  );
};
