export type MediaKind = 'music' | 'movie' | 'anime' | 'game';

export type GlassFinish = 'adaptive' | 'clear' | 'obsidian' | 'sand';
export type SeekBarStyle = 'liquid' | 'waveform' | 'glow';
export type VisualizerStyle = 'bars' | 'halo' | 'wave';
export type LyricStyle = 'kinetic' | 'neon' | 'typewriter' | 'classic';
export type AudioQuality = '320k' | '160k' | 'auto';

export type AppTab = 'music' | 'cinema' | 'anime' | 'games' | 'manga' | 'library';

export interface Palette {
  primary: string;
  secondary: string;
  accent: string;
  isLight: boolean;
}

export interface LyricLine {
  time: number; // seconds
  text: string;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  artistImage?: string;
  album?: string;
  albumId?: string;
  cover: string;
  audioUrl: string;
  videoUrl?: string;
  duration: number; // seconds
  source: 'saavn' | 'audius' | 'itunes' | 'archive' | 'local' | 'synth' | 'ytmusic';
  palette?: Palette;
  genre?: string;
  year?: number;
  syncedLyrics?: string;
  plainLyrics?: string;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  cover: string;
  year?: number;
  genre?: string;
  description?: string;
  tracks: Track[];
  palette?: Palette;
}

export interface Artist {
  id: string;
  name: string;
  image: string;
  bio?: string;
  followers?: string;
  topTracks: Track[];
  albums?: Album[];
}

export interface VideoEpisode {
  id: string;
  number: number;
  title: string;
  thumbnail?: string;
  streamUrl?: string;
  duration?: number;
}

export interface CinemaSeasonInfo {
  season: number;
  episodeCount: number;
  posterUrl?: string;
}

export interface TorrentRelease {
  id: string;
  infoHash?: string;
  rawTitle: string;
  quality?: string | null;
  codec?: string | null;
  sourceType?: string | null;
  hdrType?: string | null;
  sizeBytes?: number | null;
  sizeLabel?: string;
  seeders?: number | null;
  leechers?: number | null;
  qualityScore?: number | null;
  verified?: boolean;
  releaseGroup?: string | null;
  audioSummary?: string | null;
  subtitleSummary?: string | null;
  season?: number | null;
  episode?: number | null;
  packEpisodes?: string | null;
  magnetUrl?: string | null;
  torrentUrl?: string | null;
  source?: string | null;
}

export interface CinemaItem {
  id: string;
  kind: 'movie' | 'anime';
  title: string;
  subtitle?: string;
  poster: string;
  banner?: string;
  logo?: string;
  year?: number;
  rating?: string;
  genres: string[];
  description: string;
  streamUrl?: string;
  trailerYoutubeId?: string;
  subtitleUrl?: string;
  episodes?: VideoEpisode[];
  seasons?: CinemaSeasonInfo[];
  source: 'archive' | 'anilist' | 'tvmaze' | 'local' | 'demo' | 'zanix' | 'tmdb' | 'toonplay';
  anilistId?: number;
  tmdbId?: number;
  imdbId?: string;
  season?: number;
  episode?: number;
  mediaType?: 'movie' | 'tv';
  durationLabel?: string;
  hasTorrents?: boolean;
}

export interface GameItem {
  id: string;
  title: string;
  genre: string;
  platform: string;
  thumbnail: string;
  description: string;
  playMode: 'builtin' | 'emulator' | 'embed' | 'external';
  builtinSlug?: 'neon-pulse' | 'orbit-breaker' | 'cyber-snake';
  romUrl?: string;
  core?: 'nes' | 'snes' | 'gba' | 'n64' | 'psx';
  embedUrl?: string;
  externalUrl?: string;
  developer?: string;
}

export interface WatchProgress {
  id: string;
  kind: MediaKind;
  title: string;
  subtitle: string;
  cover: string;
  progressSeconds: number;
  durationSeconds: number;
  updatedAt: number;
}

export interface ActivityEntry extends WatchProgress {
  playCount: number;
  episodeNumber?: number;
  seasonNumber?: number;
  item?: Track | CinemaItem | GameItem;
}

export interface DownloadEntry {
  id: string;
  kind: MediaKind;
  title: string;
  subtitle: string;
  cover: string;
  filename: string;
  downloadUrl: string;
  source: string;
  downloadedAt: number;
  item?: Track | CinemaItem | GameItem | MangaItem;
}

export interface WatchHubPayload {
  hero: CinemaItem[];
  movies: CinemaItem[];
  top10: CinemaItem[];
  tvSeries: CinemaItem[];
  anime: CinemaItem[];
  animeMovies: CinemaItem[];
  animeNewest?: CinemaItem[];
  animeTopAiring?: CinemaItem[];
  animeUpcoming?: CinemaItem[];
  animeJustFinished?: CinemaItem[];
  animeCartoons?: CinemaItem[];
  action: CinemaItem[];
  thriller: CinemaItem[];
  dramas?: CinemaItem[];
}

export interface MangaChapter {
  id: string;
  title: string;
  number: number;
  chapterLabel: string;
  publishedAt?: string;
}

export interface MangaItem {
  id: string;
  kind?: 'manga' | 'manhwa' | 'novel';
  title: string;
  subtitle?: string;
  cover: string;
  banner?: string;
  genres: string[];
  status?: string;
  description: string;
  latestChapter?: string;
  recentChapters?: MangaChapter[];
  rating?: number;
  updatedAt?: string;
  source:
    | 'weebcentral'
    | 'mangapill'
    | 'mangakatana'
    | 'webtoonclub'
    | 'asurascans'
    | 'vortexscans'
    | 'mangadot'
    | 'webtoons'
    | 'baetoon'
    | 'wuxiaclick'
    | 'novelping'
    | 'novelphoenix'
    | 'novelbuddy'
    | 'mangadex';
  chapters?: MangaChapter[];
}

export interface UserPlaylist {
  id: string;
  name: string;
  description?: string;
  tracks: Track[];
  createdAt: number;
  updatedAt: number;
}
