import React from 'react';
import {
  Compass,
  Disc3,
  FileAudio,
  Flame,
  Headphones,
  Heart,
  ListMusic,
  Mic2,
  Pause,
  Play,
  Plus,
  Radio,
} from 'lucide-react';
import type { Artist, Track, UserPlaylist } from '../../types/media';
import { formatTime } from '../../utils/lrcParser';
import { MediaImage } from '../glass/MediaImage';

export type SourceFilter = 'all' | 'ytmusic' | 'saavn' | 'audius' | 'local';
export type StudioSectionView = 'home' | 'artists' | 'albums';

export const MUSIC_MOODS = [
  'Latest Hits',
  'English Pop',
  'Billboard Hot 100',
  'R&B & Soul',
  'Hip-Hop',
  'Synthwave',
  'Anime OST',
] as const;

export interface MusicStudioLeftRailProps {
  sectionView: StudioSectionView;
  sourceFilter: SourceFilter;
  activeQuery: string;
  localCount: number;
  favoritesCount: number;
  currentTrack: Track | null;
  isPlaying: boolean;
  userPlaylists: UserPlaylist[];
  activeUserPlaylistId: string | null;
  onSelectUserPlaylist: (id: string | null) => void;
  onOpenCreatePlaylist: () => void;
  onDiscover: () => void;
  onCharts: () => void;
  onFilterSource: (source: SourceFilter) => void;
  onSelectSection: (view: StudioSectionView) => void;
  onSelectMood: (mood: string) => void;
  onOpenPlayer: () => void;
}

export const MusicStudioLeftRail: React.FC<MusicStudioLeftRailProps> = ({
  sectionView,
  sourceFilter,
  activeQuery,
  localCount,
  favoritesCount,
  currentTrack,
  isPlaying,
  userPlaylists,
  activeUserPlaylistId,
  onSelectUserPlaylist,
  onOpenCreatePlaylist,
  onDiscover,
  onCharts,
  onFilterSource,
  onSelectSection,
  onSelectMood,
  onOpenPlayer,
}) => {
  const hasActiveUserPlaylist = activeUserPlaylistId !== null;
  const normalizedQuery = activeQuery.trim().toLowerCase();
  const isChartsActive =
    !hasActiveUserPlaylist &&
    sectionView === 'home' &&
    sourceFilter === 'all' &&
    normalizedQuery === 'billboard hot 100';
  const isDiscoverActive =
    !hasActiveUserPlaylist &&
    sectionView === 'home' &&
    sourceFilter === 'all' &&
    (!normalizedQuery || normalizedQuery === 'latest hits');

  const menuItems: Array<{
    id: string;
    label: string;
    icon: React.ReactNode;
    active: boolean;
    badge?: string;
    onClick: () => void;
  }> = [
    {
      id: 'discover',
      label: 'Discover',
      icon: <Compass className="w-4 h-4 shrink-0" />,
      active: isDiscoverActive,
      onClick: onDiscover,
    },
    {
      id: 'charts',
      label: 'Charts',
      icon: <Flame className="w-4 h-4 shrink-0" />,
      active: isChartsActive,
      onClick: onCharts,
    },
    {
      id: 'hifi',
      label: '320K Hi-Fi',
      icon: <Headphones className="w-4 h-4 shrink-0" />,
      active: !hasActiveUserPlaylist && sectionView === 'home' && sourceFilter === 'saavn',
      onClick: () => onFilterSource('saavn'),
    },
    {
      id: 'artists',
      label: 'Artists',
      icon: <Mic2 className="w-4 h-4 shrink-0" />,
      active: !hasActiveUserPlaylist && sectionView === 'artists',
      onClick: () => onSelectSection('artists'),
    },
    {
      id: 'albums',
      label: 'Albums',
      icon: <Disc3 className="w-4 h-4 shrink-0" />,
      active: !hasActiveUserPlaylist && sectionView === 'albums',
      onClick: () => onSelectSection('albums'),
    },
    {
      id: 'local',
      label: 'Local Audio',
      icon: <FileAudio className="w-4 h-4 shrink-0" />,
      active: !hasActiveUserPlaylist && sectionView === 'home' && sourceFilter === 'local',
      badge: String(localCount),
      onClick: () => onFilterSource('local'),
    },
  ];

  return (
    <aside
      aria-label="Music studio navigation"
      className="liquid-glass-strong rounded-[24px] p-3.5 flex flex-col gap-3.5 max-h-[calc(100dvh-11.5rem)] overflow-y-auto no-scrollbar"
    >
      {/* MENU Section */}
      <div className="space-y-1.5">
        <p className="text-[10px] font-bold uppercase tracking-widest text-white/45 px-2">
          Menu
        </p>
        <nav className="space-y-0.5">
          {menuItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-current={item.active ? 'page' : undefined}
              className={`relative w-full flex items-center justify-between gap-2.5 pl-3 pr-2.5 py-1.5 rounded-[12px] text-xs font-semibold transition cursor-pointer ${
                item.active
                  ? 'bg-white/[0.1] text-white'
                  : 'text-white/60 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              {item.active && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 rounded-r-full bg-[#10b981] shadow-[0_0_12px_rgba(16,185,129,0.75)]"
                />
              )}
              <span className="flex items-center gap-2.5 min-w-0">
                <span className={item.active ? 'text-[#10b981]' : 'text-white/55'}>
                  {item.icon}
                </span>
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                    item.active ? 'bg-[#10b981]/20 text-emerald-300' : 'bg-white/10 text-white/60'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>
      </div>

      {/* PLAYLISTS / Custom & Curated Moods Section */}
      <div className="space-y-1.5 pt-1 border-t border-white/10">
        <div className="flex items-center justify-between px-2 pt-1.5">
          <p className="text-[10px] font-bold uppercase tracking-widest text-white/45">
            Playlists
          </p>
          <button
            type="button"
            onClick={onOpenCreatePlaylist}
            aria-label="Create playlist"
            title="Create Playlist"
            className="w-6 h-6 rounded-full bg-white/[0.08] hover:bg-[#10b981]/20 border border-white/10 hover:border-[#10b981]/50 text-white/70 hover:text-emerald-300 flex items-center justify-center transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-0.5">
          {userPlaylists.map((pl) => {
            const isPlActive = activeUserPlaylistId === pl.id;
            return (
              <button
                key={pl.id}
                type="button"
                onClick={() => onSelectUserPlaylist(pl.id)}
                aria-current={isPlActive ? 'page' : undefined}
                className={`relative w-full flex items-center justify-between gap-2 pl-3 pr-2.5 py-1.5 rounded-[10px] text-xs font-medium transition cursor-pointer ${
                  isPlActive
                    ? 'bg-emerald-500/15 text-emerald-300 font-semibold'
                    : 'text-white/75 hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                {isPlActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-4 rounded-r-full bg-[#10b981] shadow-[0_0_10px_rgba(16,185,129,0.75)]"
                  />
                )}
                <span className="flex items-center gap-2.5 min-w-0">
                  <ListMusic
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isPlActive ? 'text-[#10b981]' : 'text-emerald-400/70'
                    }`}
                  />
                  <span className="truncate">{pl.name}</span>
                </span>
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 tabular-nums ${
                    isPlActive
                      ? 'bg-[#10b981]/20 text-emerald-300'
                      : 'bg-white/10 text-white/55'
                  }`}
                >
                  {pl.tracks.length}
                </span>
              </button>
            );
          })}

          {userPlaylists.length > 0 && (
            <div className="my-1 border-t border-white/8" aria-hidden="true" />
          )}

          {MUSIC_MOODS.map((mood) => {
            const isMoodActive =
              !hasActiveUserPlaylist &&
              sectionView === 'home' &&
              ((mood === 'Latest Hits' && (!normalizedQuery || normalizedQuery === 'latest hits')) ||
                normalizedQuery === mood.toLowerCase());
            return (
              <button
                key={mood}
                type="button"
                onClick={() => onSelectMood(mood)}
                className={`relative w-full flex items-center gap-2.5 pl-3 pr-2.5 py-1 rounded-[10px] text-xs font-medium transition cursor-pointer ${
                  isMoodActive
                    ? 'bg-emerald-500/12 text-emerald-300 font-semibold'
                    : 'text-white/60 hover:text-white hover:bg-white/[0.05]'
                }`}
              >
                {isMoodActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-4 rounded-r-full bg-[#10b981]"
                  />
                )}
                <ListMusic
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isMoodActive ? 'text-[#10b981]' : 'text-white/40'
                  }`}
                />
                <span className="truncate">{mood}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Engine Footer Card */}
      <div className="pt-2 border-t border-white/10 space-y-2.5">
        {currentTrack ? (
          <button
            type="button"
            onClick={onOpenPlayer}
            aria-label={`Open player for ${currentTrack.title}`}
            className="w-full rounded-[16px] bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 p-2.5 flex items-center gap-2.5 text-left transition cursor-pointer group"
          >
            <MediaImage
              src={currentTrack.cover}
              alt={currentTrack.title}
              className="w-9 h-9 rounded-[10px] object-cover shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold text-white truncate group-hover:text-emerald-300 transition">
                {currentTrack.title}
              </p>
              <p className="text-[10px] text-white/55 truncate flex items-center gap-1">
                <span
                  className={`inline-block w-1.5 h-1.5 rounded-full ${
                    isPlaying ? 'bg-[#10b981] animate-pulse' : 'bg-white/40'
                  }`}
                />
                <span className="truncate">{currentTrack.artist}</span>
              </p>
            </div>
          </button>
        ) : (
          <div className="rounded-[16px] bg-white/[0.05] border border-white/10 px-3 py-2.5 flex items-center gap-2">
            <Radio className="w-3.5 h-3.5 text-[#10b981] shrink-0" />
            <span className="text-[11px] font-semibold text-white/80 truncate">
              SQUARE Audio Engine • Live
            </span>
          </div>
        )}

        <div className="flex items-center justify-between px-2.5 py-1.5 rounded-full bg-white/[0.05] border border-white/10">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-white/75">
            <Heart className="w-3.5 h-3.5 text-rose-400 fill-rose-400" />
            Saved Favorites
          </span>
          <span className="text-[11px] font-bold text-white">{favoritesCount}</span>
        </div>
      </div>
    </aside>
  );
};

export interface MusicStudioRightRailProps {
  topSongs: Track[];
  artists: Artist[];
  currentTrackId?: string;
  isPlaying: boolean;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onPlayAll: () => void;
  onOpenArtist: (artist: Artist) => void;
  onViewAllArtists: () => void;
}

export const MusicStudioRightRail: React.FC<MusicStudioRightRailProps> = ({
  topSongs,
  artists,
  currentTrackId,
  isPlaying,
  onPlayTrack,
  onPlayAll,
  onOpenArtist,
  onViewAllArtists,
}) => {
  const rankedTracks = topSongs.slice(0, 4);
  const portraitArtists = artists.slice(0, 6);

  return (
    <aside
      aria-label="Top songs and related artists"
      className="space-y-3.5 min-w-0 max-h-[calc(100dvh-11.5rem)] overflow-y-auto no-scrollbar"
    >
      {/* Top Song Panel */}
      <section className="liquid-glass-strong rounded-[24px] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold tracking-tight text-white">Top Song</h2>
          {rankedTracks.length > 0 && (
            <button
              type="button"
              onClick={onPlayAll}
              className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 transition cursor-pointer"
            >
              Play All
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          {rankedTracks.map((track, idx) => {
            const isActive = currentTrackId === track.id;
            const isTrackPlaying = isActive && isPlaying;
            return (
              <div
                key={track.id}
                className={`rounded-[13px] p-1.5 flex items-center gap-2 transition border ${
                  isActive
                    ? 'bg-white/[0.12] border-emerald-500/35'
                    : 'bg-white/[0.06] hover:bg-white/[0.12] border-transparent'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onPlayTrack(track, topSongs)}
                  className="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer"
                >
                  <span
                    className={`w-5 text-center text-[11px] font-extrabold shrink-0 ${
                      isActive ? 'text-[#10b981]' : 'text-white/45'
                    }`}
                  >
                    #{idx + 1}
                  </span>

                  <MediaImage
                    src={track.cover}
                    alt={track.title}
                    className="w-9 h-9 rounded-[9px] object-cover shrink-0"
                  />

                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-xs font-semibold truncate ${
                        isActive ? 'text-emerald-300' : 'text-white'
                      }`}
                    >
                      {track.title}
                    </p>
                    <p className="text-[11px] text-white/55 truncate">{track.artist}</p>
                  </div>
                </button>

                {track.duration > 0 && (
                  <span className="text-[10px] font-medium text-white/45 shrink-0 tabular-nums">
                    {formatTime(track.duration)}
                  </span>
                )}

                <button
                  type="button"
                  aria-label={isTrackPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                  onClick={() => onPlayTrack(track, topSongs)}
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition cursor-pointer ${
                    isActive
                      ? 'bg-[#10b981] text-black shadow-[0_0_12px_rgba(16,185,129,0.5)]'
                      : 'bg-white/12 text-white hover:bg-white/25'
                  }`}
                >
                  {isTrackPlaying ? (
                    <Pause className="w-3 h-3 fill-current" />
                  ) : (
                    <Play className="w-3 h-3 fill-current ml-0.5" />
                  )}
                </button>
              </div>
            );
          })}
          {rankedTracks.length === 0 && (
            <p className="text-xs text-white/45 py-4 text-center">No tracks available</p>
          )}
        </div>
      </section>

      {/* Fans Also Like Panel */}
      <section className="liquid-glass-strong rounded-[24px] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold tracking-tight text-white">Fans Also Like</h2>
          <button
            type="button"
            onClick={onViewAllArtists}
            className="text-[11px] font-semibold text-white/60 hover:text-white transition cursor-pointer"
          >
            Artists
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {portraitArtists.map((artist) => (
            <button
              key={artist.id}
              type="button"
              onClick={() => onOpenArtist(artist)}
              aria-label={`View artist ${artist.name}`}
              className="aspect-[4/3] rounded-[12px] overflow-hidden relative group cursor-pointer bg-white/[0.06] border border-white/10"
            >
              <MediaImage
                src={artist.image}
                alt={artist.name}
                className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent opacity-80 group-hover:opacity-95 transition"
              />
              <span className="absolute inset-x-1.5 bottom-1.5 text-[10px] font-semibold text-white truncate text-left drop-shadow">
                {artist.name}
              </span>
            </button>
          ))}
        </div>
      </section>
    </aside>
  );
};
