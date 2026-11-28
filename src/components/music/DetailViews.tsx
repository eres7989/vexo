import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Heart,
  Info,
  ListMusic,
  ListPlus,
  Play,
  Plus,
  Search,
  Shuffle,
  Star,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { Track } from '../../types/media';
import { triggerTrackDownload } from '../../utils/musicDownload';
import { MediaImage } from '../glass/MediaImage';
import { SourceIconBadge } from '../glass/ProviderIcons';

export const DetailViews: React.FC = () => {
  const {
    selectedAlbum,
    selectedArtist,
    closeDetail,
    playTrack,
    setPlayerOpen,
    setQueueOpen,
    setSearchOpen,
    addToQueue,
    favoriteIds,
    toggleFavorite,
    openPlaylistModal,
  } = useAppStore();
  const [expandedBio, setExpandedBio] = useState(false);
  const [queuedFeedback, setQueuedFeedback] = useState(false);
  const [downloadedTrackId, setDownloadedTrackId] = useState<string | null>(null);
  const downloadTimerRef = useRef<number | null>(null);

  const isOpen = Boolean(selectedAlbum || selectedArtist);

  useEffect(() => {
    setExpandedBio(false);
    setQueuedFeedback(false);
    setDownloadedTrackId(null);
    if (downloadTimerRef.current !== null) {
      window.clearTimeout(downloadTimerRef.current);
      downloadTimerRef.current = null;
    }
  }, [selectedArtist?.id, selectedAlbum?.id]);

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) {
        window.clearTimeout(downloadTimerRef.current);
      }
    };
  }, []);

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

  const renderTrackRowActions = (track: Track, list: Track[]) => (
    <div className="flex items-center gap-1 sm:gap-0.5 shrink-0">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          openPlaylistModal(track);
        }}
        aria-label={`Add ${track.title} to playlist`}
        title="Add to playlist"
        className="w-9 h-9 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-full text-white/55 hover:text-emerald-300 transition cursor-pointer"
      >
        <ListPlus className="w-4 h-4" />
      </button>
      {track.source !== 'synth' && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleDownloadTrack(track);
          }}
          aria-label={`Download ${track.title}`}
          title="Download track"
          className={`w-9 h-9 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-full transition cursor-pointer ${
            downloadedTrackId === track.id
              ? 'text-emerald-400'
              : 'text-white/55 hover:text-white'
          }`}
        >
          {downloadedTrackId === track.id ? (
            <Check className="w-4 h-4" />
          ) : (
            <Download className="w-4 h-4" />
          )}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          void playTrack(track, list);
          setPlayerOpen(true);
        }}
        aria-label={`Play ${track.title}`}
        title="Play track"
        className="w-9 h-9 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-full text-white/60 hover:text-white transition cursor-pointer"
      >
        <Play className="w-4 h-4" />
      </button>
    </div>
  );

  useEffect(() => {
    if (!queuedFeedback) return;
    const timer = window.setTimeout(() => setQueuedFeedback(false), 1500);
    return () => window.clearTimeout(timer);
  }, [queuedFeedback]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useAppStore.getState().playlistModalOpen) {
        closeDetail();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeDetail]);

  if (selectedAlbum) {
    const isAlbumFav = Boolean(selectedAlbum.tracks[0] && favoriteIds.has(selectedAlbum.tracks[0].id));
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto no-scrollbar bg-[#131210] pb-[max(24px,env(safe-area-inset-bottom))]">
        {/* Top Blurred Hero Backdrop */}
        <div className="relative min-h-[430px] md:min-h-[380px] flex flex-col justify-between p-4 pt-[max(16px,env(safe-area-inset-top))] sm:pt-8">
          <MediaImage
            src={selectedAlbum.cover}
            alt=""
            className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-55 scale-110"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-black/35 to-[#131210]" />

          <div className="relative z-10 w-full max-w-none mx-auto px-4 md:px-10 lg:px-14 xl:px-20 space-y-6">
            {/* Top Pills */}
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={closeDetail}
                aria-label="Back"
                className="w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedAlbum.tracks.length > 0) {
                      addToQueue(selectedAlbum.tracks);
                      setQueuedFeedback(true);
                    }
                  }}
                  aria-label="Add album to queue"
                  title="Add album to Up Next queue"
                  className={`w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer ${
                    queuedFeedback ? 'text-emerald-300' : ''
                  }`}
                >
                  {queuedFeedback ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Search"
                  className="w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedAlbum.tracks.length > 0) {
                      addToQueue(selectedAlbum.tracks);
                    }
                    setQueueOpen(true);
                    setPlayerOpen(true);
                  }}
                  aria-label="Open queue in Now Playing"
                  title="Queue & Open Up Next"
                  className="w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
                >
                  <ListMusic className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Hero Split on Desktop / Centered on Mobile */}
            <div className="flex flex-col items-center text-center md:flex-row md:items-end md:text-left gap-6 pb-2">
              <MediaImage
                src={selectedAlbum.cover}
                alt={selectedAlbum.title}
                className="w-52 h-52 md:w-56 md:h-56 rounded-[26px] object-cover shadow-[0_24px_50px_rgba(0,0,0,0.65)] border border-white/25 shrink-0"
              />
              <div className="flex-1 min-w-0 flex flex-col items-center md:items-start">
                <span className="text-[11px] uppercase tracking-widest text-white/60">
                  Album • {selectedAlbum.year || 2026}
                </span>
                <h1 className="text-2xl md:text-4xl font-extrabold mt-1 tracking-tight">
                  {selectedAlbum.title}
                </h1>
                <p className="text-sm md:text-base text-white/80 font-medium mt-1">
                  {selectedAlbum.artist}
                </p>

                {/* Shuffle + White Play + Favorite Pills */}
                <div className="flex items-center gap-3 mt-5">
                  <button
                    type="button"
                    onClick={() => {
                      const list = selectedAlbum.tracks;
                      const pick = list[Math.floor(Math.random() * list.length)];
                      if (pick) {
                        void playTrack(pick, list);
                        setPlayerOpen(true);
                      }
                    }}
                    aria-label="Shuffle album"
                    className="w-11 h-11 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
                  >
                    <Shuffle className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (selectedAlbum.tracks[0]) {
                        void playTrack(selectedAlbum.tracks[0], selectedAlbum.tracks);
                        setPlayerOpen(true);
                      }
                    }}
                    className="bg-white text-black font-bold text-sm px-7 py-2.5 rounded-full inline-flex items-center gap-2 shadow-xl cursor-pointer hover:bg-white/90"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Play
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (selectedAlbum.tracks[0]) {
                        void toggleFavorite(selectedAlbum.tracks[0], 'music');
                      }
                    }}
                    aria-label={isAlbumFav ? 'Remove album from favorites' : 'Favorite album'}
                    title={isAlbumFav ? 'Favorited' : 'Favorite'}
                    className={`w-11 h-11 rounded-full liquid-pill flex items-center justify-center cursor-pointer ${
                      isAlbumFav ? 'text-rose-400' : ''
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isAlbumFav ? 'fill-current' : ''}`} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Description + Songs Tracklist */}
        <div className="w-full max-w-none mx-auto px-4 md:px-10 lg:px-14 xl:px-20 space-y-6 mt-2">
          {selectedAlbum.description && (
            <div className="text-xs md:text-sm text-white/70 leading-relaxed max-w-3xl">
              <p className={expandedBio ? '' : 'line-clamp-2'}>{selectedAlbum.description}</p>
              <button
                type="button"
                onClick={() => setExpandedBio(!expandedBio)}
                className="text-white font-bold uppercase tracking-wider text-[10px] mt-1 cursor-pointer"
              >
                {expandedBio ? 'LESS' : 'MORE'}
              </button>
            </div>
          )}

          <div>
            <h2 className="text-lg font-bold mb-3">Songs ({selectedAlbum.tracks.length})</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
              {selectedAlbum.tracks.map((track, idx) => (
                <div
                  key={track.id}
                  className="w-full liquid-glass rounded-[18px] p-2.5 flex items-center gap-2 hover:bg-white/15 transition"
                >
                  <button
                    type="button"
                    onClick={() => {
                      void playTrack(track, selectedAlbum.tracks);
                      setPlayerOpen(true);
                    }}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <span className="w-5 text-center text-xs font-bold text-white/50 shrink-0">
                      {idx + 1}
                    </span>
                    <MediaImage
                      src={track.cover}
                      alt={track.title}
                      className="w-11 h-11 rounded-[12px] object-cover shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold truncate">{track.title}</p>
                      <div className="flex items-center gap-1.5 text-xs text-white/60 min-w-0">
                        <SourceIconBadge source={track.source} showLabel={false} size={12} className="shrink-0" />
                        <span className="truncate">{track.artist}</span>
                      </div>
                    </div>
                  </button>
                  {renderTrackRowActions(track, selectedAlbum.tracks)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (selectedArtist) {
    const isStarred = favoriteIds.has(selectedArtist.topTracks[0]?.id || '');
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto no-scrollbar bg-[#0b0b0f] pb-[max(24px,env(safe-area-inset-bottom))]">
        {/* Hero Portrait fading into dark background */}
        <div className="relative min-h-[430px] flex flex-col justify-between p-4 pt-[max(16px,env(safe-area-inset-top))] sm:pt-8">
          <MediaImage
            src={selectedArtist.image}
            alt={selectedArtist.name}
            className="absolute inset-0 w-full h-full object-cover object-top"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-black/35 to-[#0b0b0f]" />

          <div className="relative z-10 w-full max-w-none mx-auto px-4 md:px-10 lg:px-14 xl:px-20">
            <button
              type="button"
              onClick={closeDetail}
              aria-label="Back"
              className="w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          </div>

          <div className="relative z-10 w-full max-w-none mx-auto px-4 md:px-10 lg:px-14 xl:px-20 pb-2 flex flex-col items-center text-center md:flex-row md:items-end md:justify-between md:text-left gap-6">
            <div>
              <h1 className="text-4xl md:text-5xl font-black tracking-tight uppercase">
                {selectedArtist.name}
              </h1>
              <p className="text-xs md:text-sm text-white/70 mt-1">
                {selectedArtist.followers || 'Featured Artist'}
              </p>
            </div>

            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => setExpandedBio((v) => !v)}
                aria-label="Artist info"
                className="w-11 h-11 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
              >
                <Info className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedArtist.topTracks[0]) {
                    void playTrack(selectedArtist.topTracks[0], selectedArtist.topTracks);
                    setPlayerOpen(true);
                  }
                }}
                aria-label="Play artist top tracks"
                className="w-14 h-14 rounded-full bg-white text-black flex items-center justify-center shadow-2xl cursor-pointer hover:scale-105 transition"
              >
                <Play className="w-6 h-6 fill-current ml-0.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedArtist.topTracks[0]) {
                    void toggleFavorite(selectedArtist.topTracks[0], 'music');
                  }
                }}
                aria-label="Favorite artist"
                className={`w-11 h-11 rounded-full liquid-pill flex items-center justify-center cursor-pointer ${
                  isStarred ? 'text-amber-300' : ''
                }`}
              >
                <Star className={`w-4 h-4 ${isStarred ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedArtist.topTracks.length > 0) {
                    addToQueue(selectedArtist.topTracks);
                  }
                  setQueueOpen(true);
                  setPlayerOpen(true);
                }}
                aria-label="Queue artist top tracks"
                title="Add top tracks to Up Next queue"
                className="w-11 h-11 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
              >
                <ListMusic className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="w-full max-w-none mx-auto px-4 md:px-10 lg:px-14 xl:px-20 space-y-6 mt-2">
          {expandedBio && selectedArtist.bio && (
            <div className="liquid-glass rounded-[20px] p-4 text-xs md:text-sm text-white/80 leading-relaxed max-w-3xl">
              {selectedArtist.bio}
            </div>
          )}

          <div>
            <h2 className="text-lg font-bold mb-3">Top Songs</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
              {selectedArtist.topTracks.map((track) => (
                <div
                  key={track.id}
                  className="w-full liquid-glass rounded-[18px] p-2.5 flex items-center gap-2 hover:bg-white/15 transition"
                >
                  <button
                    type="button"
                    onClick={() => {
                      void playTrack(track, selectedArtist.topTracks);
                      setPlayerOpen(true);
                    }}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <MediaImage
                      src={track.cover}
                      alt={track.title}
                      className="w-12 h-12 rounded-[12px] object-cover shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold truncate">{track.title}</p>
                      <div className="flex items-center gap-1.5 text-xs text-white/60 min-w-0">
                        <SourceIconBadge source={track.source} showLabel={false} size={12} className="shrink-0" />
                        <span className="truncate">
                          {track.album} • {track.year || 2026}
                        </span>
                      </div>
                    </div>
                  </button>
                  {renderTrackRowActions(track, selectedArtist.topTracks)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
