import { create } from 'zustand';
import { fetchJsonWithRetry } from '../lib/fetchWithRetry';
import { removeOfflineBlob } from '../lib/offlineStorage';
import type { DownloadChoiceTarget } from '../components/common/DownloadChoiceModal';
import type {
  ActivityEntry,
  Album,
  AppTab,
  Artist,
  AudioQuality,
  CinemaItem,
  DownloadEntry,
  GameItem,
  GlassFinish,
  LyricStyle,
  MangaItem,
  MediaKind,
  Palette,
  SeekBarStyle,
  Track,
  UserPlaylist,
  VisualizerStyle,
  WatchHubPayload,
} from '../types/media';
import { SEED_ALBUMS, SEED_ARTISTS, SEED_GAMES, SEED_MOVIES, SEED_TRACKS } from '../data/seedCatalog';
import { audioEngine } from '../audio/audioEngine';
import { getCachedOfficialVideoId, prefetchTrackVideos } from '../components/music/MusicVideoStage';
import { loadYouTubeIframeAPI } from '../lib/youtubeApi';
import { extractPaletteFromImage, hashPalette } from '../utils/colorExtract';
import { db, type FavoriteEntry } from '../db/storage';
import { supabase } from '../lib/supabase';
import {
  mergeAndSyncCloud,
  syncDownloadDelete,
  syncDownloadsClear,
  syncDownloadUpsert,
  syncFavoriteDelete,
  syncFavoriteUpsert,
  syncHistoryClear,
  syncHistoryDelete,
  syncHistoryUpsert,
  syncPlaylistDelete,
  syncPlaylistUpsert,
  syncPreferencesUpsert,
} from '../db/cloudSync';

interface AppState {
  activeTab: AppTab;
  searchOpen: boolean;
  settingsOpen: boolean;
  playerOpen: boolean;
  lyricsMode: boolean;
  queueOpen: boolean;

  // Appearance & Music Pro customization
  glassFinish: GlassFinish;
  seekBarStyle: SeekBarStyle;
  visualizerStyle: VisualizerStyle;
  lyricStyle: LyricStyle;
  edgeGlowEnabled: boolean;
  startupTab: AppTab;
  profileName: string;
  normalizeVolume: boolean;
  audioQuality: AudioQuality;
  verifiedTorrentsOnly: boolean;
  activePalette: Palette;

  // Music Playback
  tracks: Track[];
  queue: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  shuffle: boolean;
  repeat: boolean;
  favoriteIds: Set<string>;
  favoritesList: FavoriteEntry[];
  historyEntries: ActivityEntry[];
  downloadEntries: DownloadEntry[];
  userPlaylists: UserPlaylist[];
  activeUserPlaylistId: string | null;
  playlistModalOpen: boolean;
  playlistModalTrack: Track | null;

  // Detail Overlays (SQUARE Album & Artist views)
  selectedAlbum: Album | null;
  selectedArtist: Artist | null;

  // Cinema & Anime
  watchHub: WatchHubPayload | null;
  watchHubLoading: boolean;
  movies: CinemaItem[];
  tvShows: CinemaItem[];
  anime: CinemaItem[];
  activeCinema: CinemaItem | null;
  activeEpisodeNumber: number;
  activeSeasonNumber: number;

  // Games
  games: GameItem[];
  activeGame: GameItem | null;
  pcGameDownloadTarget: {
    slug: string;
    title: string;
    cover: string;
    coverVertical: string;
    description: string;
    genres: string[];
    downloadSize?: string;
  } | null;

  // Manga
  manga: MangaItem[];
  activeManga: MangaItem | null;
  activeMangaChapterId: string | null;

  // Local media
  localTracks: Track[];
  localVideos: CinemaItem[];
  localRoms: GameItem[];

  // Cloud Sync (Supabase)
  cloudUser: { id: string; email: string } | null;
  cloudSyncing: boolean;
  cloudLastSyncedAt: number | null;
  cloudError: string | null;
  initCloudAuth: () => Promise<void>;
  signInWithCloud: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signUpWithCloud: (
    email: string,
    password: string
  ) => Promise<{ ok: boolean; needsEmailConfirm?: boolean; error?: string }>;
  signOutCloud: () => Promise<void>;
  syncCloudNow: () => Promise<void>;

  // Actions
  setTab: (tab: AppTab) => void;
  prefetchTracks: (tracks: Track[], limit?: number) => void;
  setSearchOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setPlayerOpen: (open: boolean) => void;
  setLyricsMode: (lyrics: boolean) => void;
  setQueueOpen: (open: boolean) => void;
  setGlassFinish: (finish: GlassFinish) => void;
  setSeekBarStyle: (style: SeekBarStyle) => void;
  setVisualizerStyle: (style: VisualizerStyle) => void;
  setLyricStyle: (style: LyricStyle) => void;
  setEdgeGlowEnabled: (enabled: boolean) => void;
  setStartupTab: (tab: AppTab) => void;
  setProfileName: (name: string) => void;
  setNormalizeVolume: (enabled: boolean) => void;
  setAudioQuality: (quality: AudioQuality) => void;
  setVerifiedTorrentsOnly: (enabled: boolean) => void;
  resetPreferences: () => void;

  playTrack: (track: Track, list?: Track[]) => Promise<void>;
  togglePlay: () => Promise<void>;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  seekTo: (sec: number) => void;
  setVolume: (vol: number) => void;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  removeFromQueue: (id: string) => void;
  addToQueue: (tracks: Track[]) => void;

  openAlbum: (album: Album) => void;
  openArtist: (artist: Artist) => void;
  closeDetail: () => void;

  openCinema: (item: CinemaItem, episodeNumber?: number, seasonNumber?: number) => void;
  closeCinema: () => void;
  openGame: (game: GameItem) => void;
  closeGame: () => void;
  openPcGameDownload: (game: {
    slug: string;
    title: string;
    cover: string;
    coverVertical: string;
    description: string;
    genres: string[];
    downloadSize?: string;
  }) => void;
  clearPcGameDownloadTarget: () => void;
  openManga: (item: MangaItem, chapterId?: string) => void;
  setActiveMangaChapterId: (chapterId: string | null) => void;
  closeManga: () => void;

  toggleFavorite: (item: Track | CinemaItem | GameItem, kind: 'music' | 'movie' | 'anime' | 'game') => Promise<void>;
  recordActivity: (
    item: Track | CinemaItem | GameItem,
    kind: MediaKind,
    opts?: { seasonNumber?: number; episodeNumber?: number }
  ) => Promise<void>;
  removeHistoryItem: (id: string) => Promise<void>;
  clearHistory: () => Promise<void>;
  recordDownload: (entry: Omit<DownloadEntry, 'downloadedAt'>) => Promise<void>;
  removeDownloadEntry: (id: string) => Promise<void>;
  clearDownloads: () => Promise<void>;
  downloadChoiceTarget: DownloadChoiceTarget | null;
  openDownloadChoice: (target: DownloadChoiceTarget) => void;
  closeDownloadChoice: () => void;
  importLibraryBackup: (payload: unknown) => Promise<{
    importedPlaylists: number;
    importedFavorites: number;
    importedHistory: number;
    importedDownloads: number;
  }>;
  createPlaylist: (name: string, initialTracks?: Track | Track[]) => Promise<UserPlaylist | null>;
  renamePlaylist: (playlistId: string, name: string) => Promise<void>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, track: Track) => Promise<void>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  selectUserPlaylist: (playlistId: string | null) => void;
  openPlaylistModal: (track?: Track | null) => void;
  closePlaylistModal: () => void;
  loadInitialData: () => Promise<void>;
  addLocalFiles: (files: FileList) => void;
  scanServerLocalMedia: (dir?: string) => Promise<{ ok: boolean; count: number; error?: string }>;
}

const DEFAULT_PALETTE: Palette = {
  primary: '#7c1d24',
  secondary: '#172347',
  accent: '#f87171',
  isLight: false,
};

const MUSIC_STATE_KEY = 'vexo_music_state_v1';
let lastSavedMusicTimeAt = 0;

function readSavedMusicState(): { track: Track; currentTime: number } | null {
  try {
    const raw = safeStorageGet(MUSIC_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { track?: Track; currentTime?: number };
    if (!parsed?.track || typeof parsed.track.id !== 'string' || typeof parsed.track.title !== 'string') {
      return null;
    }
    if (parsed.track.audioUrl?.startsWith('blob:')) return null;
    const ct = typeof parsed.currentTime === 'number' && Number.isFinite(parsed.currentTime) && parsed.currentTime >= 0
      ? parsed.currentTime
      : 0;
    return { track: parsed.track, currentTime: ct };
  } catch {
    return null;
  }
}

function writeSavedMusicState(track: Track | null, currentTime = 0): void {
  if (!track || track.source === 'synth' || track.audioUrl?.startsWith('blob:')) return;
  safeStorageSet(
    MUSIC_STATE_KEY,
    JSON.stringify({
      track,
      currentTime: Number.isFinite(currentTime) && currentTime > 0 ? Math.floor(currentTime) : 0,
    })
  );
}

const VALID_TABS: readonly AppTab[] = ['music', 'cinema', 'anime', 'games', 'manga', 'library'];
const VALID_QUALITIES: readonly AudioQuality[] = ['320k', '160k', 'auto'];
const VALID_FINISHES: readonly GlassFinish[] = ['adaptive', 'clear', 'obsidian', 'sand'];
const VALID_SEEK_STYLES: readonly SeekBarStyle[] = ['liquid', 'waveform', 'glow'];
const VALID_VIS_STYLES: readonly VisualizerStyle[] = ['bars', 'halo', 'wave'];
const VALID_LYRIC_STYLES: readonly LyricStyle[] = ['kinetic', 'neon', 'typewriter', 'classic'];

function safeStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage restrictions or quota errors
  }
}

function safeSessionGet(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // ignore storage restrictions or quota errors
  }
}

function safeSessionRemove(key: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
}

interface ParsedHashRoute {
  tab: AppTab | null;
  mangaId: string | null;
  chapterId: string | null;
}

function readHashRoute(): ParsedHashRoute {
  if (typeof window === 'undefined') {
    return { tab: null, mangaId: null, chapterId: null };
  }
  const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
  if (!rawHash) {
    return { tab: null, mangaId: null, chapterId: null };
  }
  const qIdx = rawHash.indexOf('?');
  const rawPath = qIdx >= 0 ? rawHash.slice(0, qIdx) : rawHash;
  const rawQuery = qIdx >= 0 ? rawHash.slice(qIdx + 1) : '';
  const seg = rawPath.split('/')[0]?.trim().toLowerCase() as AppTab;
  const tab = VALID_TABS.includes(seg) ? seg : null;
  const params = new URLSearchParams(rawQuery);
  const mangaId = clampString(params.get('id'), 180) || null;
  const chapterId = clampString(params.get('ch'), 220) || null;
  return { tab, mangaId, chapterId };
}

function writeHashRoute(tab: AppTab, mangaId?: string | null, chapterId?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    let nextHash = `#/${tab}`;
    if (tab === 'manga' && mangaId) {
      const qs = new URLSearchParams({ id: mangaId });
      if (chapterId) qs.set('ch', chapterId);
      nextHash = `#/manga?${qs.toString()}`;
    }
    if (window.location.hash !== nextHash) {
      const nextUrl = `${window.location.pathname}${window.location.search}${nextHash}`;
      window.history.replaceState(null, '', nextUrl);
    }
  } catch {
    // ignore history errors
  }
}

function compactMangaForSession(item: MangaItem): MangaItem {
  return {
    ...item,
    chapters: undefined,
    recentChapters: item.recentChapters?.slice(0, 3),
  };
}

function readEnumStorage<T extends string>(key: string, valid: readonly T[], fallback: T): T {
  const raw = safeStorageGet(key) as T | null;
  return raw && valid.includes(raw) ? raw : fallback;
}

function readBoolStorage(key: string, fallback: boolean): boolean {
  const raw = safeStorageGet(key);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return fallback;
}

function readProfileName(): string {
  const raw = (safeStorageGet('sq_profile_name') || '').trim();
  return raw ? raw.slice(0, 40) : 'SQUARE Studio';
}

function resolveAudioUrlForQuality(
  audioUrl: string,
  source: Track['source'],
  quality: AudioQuality
): string {
  if (!audioUrl) return audioUrl;
  let effective = quality;
  if (quality === 'auto') {
    const conn = (navigator as unknown as { connection?: { effectiveType?: string } }).connection;
    const netType = conn?.effectiveType || '';
    effective = netType === 'slow-2g' || netType === '2g' || netType === '3g' ? '160k' : '320k';
  }
  if (source === 'saavn' && effective === '160k' && /_320\.mp4(\?|$)/i.test(audioUrl)) {
    return audioUrl.replace(/_320\.mp4(\?|$)/i, '_160.mp4$1');
  }
  if (source === 'ytmusic' && audioUrl.startsWith('/api/music/stream')) {
    const sep = audioUrl.includes('?') ? '&' : '?';
    return `${audioUrl}${sep}quality=${encodeURIComponent(effective)}`;
  }
  return audioUrl;
}

const VALID_MEDIA_KINDS: readonly MediaKind[] = ['music', 'movie', 'anime', 'game'];
const VALID_TRACK_SOURCES: readonly Track['source'][] = [
  'saavn',
  'audius',
  'itunes',
  'archive',
  'local',
  'synth',
  'ytmusic',
];
const VALID_CINEMA_SOURCES: readonly CinemaItem['source'][] = [
  'archive',
  'anilist',
  'tvmaze',
  'local',
  'demo',
  'zanix',
  'tmdb',
];
const VALID_PLAY_MODES: readonly GameItem['playMode'][] = ['builtin', 'emulator', 'embed', 'external'];
const VALID_GAME_CORES: readonly NonNullable<GameItem['core']>[] = ['nes', 'snes', 'gba', 'n64', 'psx'];
const VALID_MANGA_SOURCES: readonly MangaItem['source'][] = [
  'weebcentral',
  'mangapill',
  'mangakatana',
  'webtoonclub',
  'asurascans',
  'vortexscans',
  'mangadot',
  'webtoons',
  'baetoon',
  'wuxiaclick',
  'novelping',
  'novelphoenix',
  'novelbuddy',
  'mangadex',
];
const VALID_BUILTIN_SLUGS: readonly NonNullable<GameItem['builtinSlug']>[] = [
  'neon-pulse',
  'orbit-breaker',
  'cyber-snake',
];
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_BACKUP_SECTION_ITEMS = 1000;
const MAX_PLAYLIST_TRACKS = 500;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenKeys(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object') return false;
  if (depth > 8) return true;
  if (Array.isArray(value)) {
    return value.some((entry) => hasForbiddenKeys(entry, depth + 1));
  }
  if (!isPlainObject(value)) return true;
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) return true;
    if (hasForbiddenKeys(value[key], depth + 1)) return true;
  }
  return false;
}

function clampString(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function sanitizeSafeUrl(value: unknown, maxLen = 2048): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, maxLen);
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'blob:' ||
      parsed.protocol === 'magnet:'
    ) {
      return trimmed;
    }
  } catch {
    return '';
  }
  return '';
}

function finiteNumber(value: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function sanitizeTrack(raw: unknown): Track | null {
  if (!isPlainObject(raw) || hasForbiddenKeys(raw)) return null;
  const id = clampString(raw.id, 160);
  const title = clampString(raw.title, 200);
  if (!id || !title) return null;

  const source =
    typeof raw.source === 'string' && VALID_TRACK_SOURCES.includes(raw.source as Track['source'])
      ? (raw.source as Track['source'])
      : 'local';

  const artistId = clampString(raw.artistId, 160);
  const artistImage = sanitizeSafeUrl(raw.artistImage);
  const album = clampString(raw.album, 200);
  const albumId = clampString(raw.albumId, 160);
  const videoUrl = sanitizeSafeUrl(raw.videoUrl);
  const genre = clampString(raw.genre, 80);
  const syncedLyrics = clampString(raw.syncedLyrics, 50000);
  const plainLyrics = clampString(raw.plainLyrics, 50000);

  return {
    id,
    ...(raw.kind === 'manga' || raw.kind === 'manhwa' || raw.kind === 'novel' ? { kind: raw.kind } : {}),
    title,
    artist: clampString(raw.artist, 160) || 'Unknown Artist',
    ...(artistId ? { artistId } : {}),
    ...(artistImage ? { artistImage } : {}),
    ...(album ? { album } : {}),
    ...(albumId ? { albumId } : {}),
    cover: sanitizeSafeUrl(raw.cover) || '/covers/cover-fallback.svg',
    audioUrl: sanitizeSafeUrl(raw.audioUrl),
    ...(videoUrl ? { videoUrl } : {}),
    duration: finiteNumber(raw.duration, 0, 0, 86400),
    source,
    ...(genre ? { genre } : {}),
    ...(typeof raw.year === 'number' && Number.isFinite(raw.year)
      ? { year: Math.floor(finiteNumber(raw.year, 2024, 1900, 2100)) }
      : {}),
    ...(syncedLyrics ? { syncedLyrics } : {}),
    ...(plainLyrics ? { plainLyrics } : {}),
  };
}

function sanitizeCinemaItem(raw: unknown): CinemaItem | null {
  if (!isPlainObject(raw) || hasForbiddenKeys(raw)) return null;
  const id = clampString(raw.id, 160);
  const title = clampString(raw.title, 200);
  if (!id || !title) return null;

  const kind: CinemaItem['kind'] = raw.kind === 'anime' ? 'anime' : 'movie';
  const source =
    typeof raw.source === 'string' && VALID_CINEMA_SOURCES.includes(raw.source as CinemaItem['source'])
      ? (raw.source as CinemaItem['source'])
      : 'local';
  const genres = Array.isArray(raw.genres)
    ? raw.genres
        .slice(0, 15)
        .map((g) => clampString(g, 40))
        .filter(Boolean)
    : [];

  const subtitle = clampString(raw.subtitle, 200);
  const banner = sanitizeSafeUrl(raw.banner);
  const logo = sanitizeSafeUrl(raw.logo);
  const rating = clampString(raw.rating, 24);
  const streamUrl = sanitizeSafeUrl(raw.streamUrl);
  const trailerYoutubeId = clampString(raw.trailerYoutubeId, 40);
  const subtitleUrl = sanitizeSafeUrl(raw.subtitleUrl);
  const imdbId = clampString(raw.imdbId, 32);
  const durationLabel = clampString(raw.durationLabel, 40);

  return {
    id,
    kind,
    title,
    ...(subtitle ? { subtitle } : {}),
    poster: sanitizeSafeUrl(raw.poster) || '/covers/cover-fallback.svg',
    ...(banner ? { banner } : {}),
    ...(logo ? { logo } : {}),
    ...(typeof raw.year === 'number' && Number.isFinite(raw.year)
      ? { year: Math.floor(finiteNumber(raw.year, 2024, 1888, 2100)) }
      : {}),
    ...(rating ? { rating } : {}),
    genres,
    description: clampString(raw.description, 2000),
    ...(streamUrl ? { streamUrl } : {}),
    ...(trailerYoutubeId ? { trailerYoutubeId } : {}),
    ...(subtitleUrl ? { subtitleUrl } : {}),
    source,
    ...(typeof raw.anilistId === 'number' && Number.isFinite(raw.anilistId)
      ? { anilistId: Math.floor(raw.anilistId) }
      : {}),
    ...(typeof raw.tmdbId === 'number' && Number.isFinite(raw.tmdbId)
      ? { tmdbId: Math.floor(raw.tmdbId) }
      : {}),
    ...(imdbId ? { imdbId } : {}),
    ...(typeof raw.season === 'number' && Number.isFinite(raw.season)
      ? { season: Math.max(1, Math.floor(raw.season)) }
      : {}),
    ...(typeof raw.episode === 'number' && Number.isFinite(raw.episode)
      ? { episode: Math.max(1, Math.floor(raw.episode)) }
      : {}),
    ...(raw.mediaType === 'movie' || raw.mediaType === 'tv' ? { mediaType: raw.mediaType } : {}),
    ...(durationLabel ? { durationLabel } : {}),
    ...(typeof raw.hasTorrents === 'boolean' ? { hasTorrents: raw.hasTorrents } : {}),
  };
}

function sanitizeGameItem(raw: unknown): GameItem | null {
  if (!isPlainObject(raw) || hasForbiddenKeys(raw)) return null;
  const id = clampString(raw.id, 160);
  const title = clampString(raw.title, 200);
  if (!id || !title) return null;

  const playMode =
    typeof raw.playMode === 'string' && VALID_PLAY_MODES.includes(raw.playMode as GameItem['playMode'])
      ? (raw.playMode as GameItem['playMode'])
      : 'builtin';
  const builtinSlug =
    typeof raw.builtinSlug === 'string' &&
    VALID_BUILTIN_SLUGS.includes(raw.builtinSlug as NonNullable<GameItem['builtinSlug']>)
      ? (raw.builtinSlug as GameItem['builtinSlug'])
      : undefined;
  const core =
    typeof raw.core === 'string' && VALID_GAME_CORES.includes(raw.core as NonNullable<GameItem['core']>)
      ? (raw.core as GameItem['core'])
      : undefined;
  const romUrl = sanitizeSafeUrl(raw.romUrl);
  const embedUrl = sanitizeSafeUrl(raw.embedUrl);
  const externalUrl = sanitizeSafeUrl(raw.externalUrl);
  const developer = clampString(raw.developer, 120);

  return {
    id,
    ...(raw.kind === 'manga' || raw.kind === 'manhwa' || raw.kind === 'novel' ? { kind: raw.kind } : {}),
    title,
    genre: clampString(raw.genre, 80) || 'Arcade',
    platform: clampString(raw.platform, 80) || 'Web',
    thumbnail: sanitizeSafeUrl(raw.thumbnail) || '/covers/cover-fallback.svg',
    description: clampString(raw.description, 2000),
    playMode,
    ...(builtinSlug ? { builtinSlug } : {}),
    ...(romUrl ? { romUrl } : {}),
    ...(core ? { core } : {}),
    ...(embedUrl ? { embedUrl } : {}),
    ...(externalUrl ? { externalUrl } : {}),
    ...(developer ? { developer } : {}),
  };
}

function sanitizeMediaItem(raw: unknown, kind: MediaKind): Track | CinemaItem | GameItem | null {
  if (kind === 'music') return sanitizeTrack(raw);
  if (kind === 'movie' || kind === 'anime') return sanitizeCinemaItem(raw);
  return sanitizeGameItem(raw);
}

function sanitizeMangaItem(raw: unknown): MangaItem | null {
  if (!isPlainObject(raw) || hasForbiddenKeys(raw)) return null;
  const id = clampString(raw.id, 180);
  const title = clampString(raw.title, 220);
  if (!id || !title) return null;

  const source =
    typeof raw.source === 'string' && VALID_MANGA_SOURCES.includes(raw.source as MangaItem['source'])
      ? (raw.source as MangaItem['source'])
      : 'weebcentral';
  const genres = Array.isArray(raw.genres)
    ? raw.genres
        .slice(0, 15)
        .map((g) => clampString(g, 40))
        .filter(Boolean)
    : [];
  const recentChapters = Array.isArray(raw.recentChapters)
    ? raw.recentChapters
        .slice(0, 3)
        .filter((ch) => isPlainObject(ch) && !hasForbiddenKeys(ch))
        .map((ch) => ({
          id: clampString(ch.id, 220),
          title: clampString(ch.title, 200),
          number: finiteNumber(ch.number, 0, 0, 100_000),
          chapterLabel: clampString(ch.chapterLabel, 80),
          ...(typeof ch.publishedAt === 'string' ? { publishedAt: clampString(ch.publishedAt, 64) } : {}),
        }))
        .filter((ch) => Boolean(ch.id))
    : undefined;

  const subtitle = clampString(raw.subtitle, 200);
  const banner = sanitizeSafeUrl(raw.banner);
  const status = clampString(raw.status, 40);
  const latestChapter = clampString(raw.latestChapter, 80);
  const updatedAt = clampString(raw.updatedAt, 64);

  return {
    id,
    ...(raw.kind === 'manga' || raw.kind === 'manhwa' || raw.kind === 'novel' ? { kind: raw.kind } : {}),
    title,
    ...(subtitle ? { subtitle } : {}),
    cover: sanitizeSafeUrl(raw.cover) || '/covers/cover-fallback.svg',
    ...(banner ? { banner } : {}),
    genres,
    ...(status ? { status } : {}),
    description: clampString(raw.description, 2000),
    ...(latestChapter ? { latestChapter } : {}),
    ...(recentChapters && recentChapters.length > 0 ? { recentChapters } : {}),
    ...(typeof raw.rating === 'number' && Number.isFinite(raw.rating)
      ? { rating: finiteNumber(raw.rating, 0, 0, 10) }
      : {}),
    ...(updatedAt ? { updatedAt } : {}),
    source,
  };
}

function isAnimeCinemaItem(item: CinemaItem): boolean {
  const source = item.source as string;
  return (
    item.kind === 'anime' ||
    Boolean(item.anilistId) ||
    source === 'anilist' ||
    source === 'hianime' ||
    source === 'zanix'
  );
}

function buildActivityEntry(
  item: Track | CinemaItem | GameItem,
  kind: MediaKind,
  existing?: ActivityEntry,
  opts?: { seasonNumber?: number; episodeNumber?: number }
): ActivityEntry {
  let title = item.title;
  let subtitle = '';
  let cover = '';
  let durationSeconds = existing?.durationSeconds ?? 0;

  if (kind === 'music') {
    const track = item as Track;
    title = track.title;
    subtitle = track.artist || track.album || 'Music';
    cover = track.cover;
    durationSeconds = track.duration || durationSeconds;
  } else if (kind === 'movie' || kind === 'anime') {
    const cinema = item as CinemaItem;
    title = cinema.title;
    subtitle = cinema.subtitle || cinema.genres?.[0] || (kind === 'anime' ? 'Anime' : 'Movie');
    cover = cinema.poster || cinema.banner || '';
  } else {
    const game = item as GameItem;
    title = game.title;
    subtitle = game.genre ? `${game.platform} • ${game.genre}` : game.platform || 'Game';
    cover = game.thumbnail;
  }

  return {
    id: item.id,
    kind,
    title,
    subtitle,
    cover,
    progressSeconds: existing?.progressSeconds ?? 0,
    durationSeconds,
    updatedAt: Date.now(),
    playCount: (existing?.playCount ?? 0) + 1,
    ...(opts?.episodeNumber !== undefined
      ? { episodeNumber: opts.episodeNumber }
      : existing?.episodeNumber !== undefined
        ? { episodeNumber: existing.episodeNumber }
        : {}),
    ...(opts?.seasonNumber !== undefined
      ? { seasonNumber: opts.seasonNumber }
      : existing?.seasonNumber !== undefined
        ? { seasonNumber: existing.seasonNumber }
        : {}),
    item,
  };
}

function mergeByIdDesc<T extends { id: string }>(
  existing: T[],
  incoming: T[],
  sortField: keyof T
): T[] {
  const map = new Map<string, T>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) {
    const prev = map.get(item.id);
    if (!prev || Number(item[sortField]) >= Number(prev[sortField])) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values()).sort((a, b) => Number(b[sortField]) - Number(a[sortField]));
}

const createdBlobUrls = new Set<string>();

export const useAppStore = create<AppState>((set, get) => {
  let playRequestSeq = 0;
  const failedTrackIds = new Set<string>();
  let consecutiveAutoSkips = 0;
  let isLoadingNewTrack = false;
  let isTogglingPlay = false;
  let lastManualToggleAt = 0;
  let cloudAuthInitialized = false;

  const persistCurrentPreferencesToCloud = () => {
    const now = Date.now();
    safeStorageSet('sq_prefs_updated_at', String(now));
    const s = get();
    if (!s.cloudUser) return;
    void syncPreferencesUpsert({
      profileName: s.profileName,
      glassFinish: s.glassFinish,
      seekBarStyle: s.seekBarStyle,
      visualizerStyle: s.visualizerStyle,
      lyricStyle: s.lyricStyle,
      edgeGlowEnabled: s.edgeGlowEnabled,
      startupTab: s.startupTab,
      normalizeVolume: s.normalizeVolume,
      audioQuality: s.audioQuality,
      verifiedTorrentsOnly: s.verifiedTorrentsOnly,
      updatedAt: now,
    });
  };

  const MAX_FAILED_TRACK_IDS = 200;
  const markTrackFailed = (id: string) => {
    if (!id) return;
    if (failedTrackIds.has(id)) {
      failedTrackIds.delete(id);
    } else if (failedTrackIds.size >= MAX_FAILED_TRACK_IDS) {
      const oldest = failedTrackIds.values().next().value;
      if (oldest !== undefined) failedTrackIds.delete(oldest);
    }
    failedTrackIds.add(id);
  };

  const TRENDING_MIX_RE =
    /\b(?:best\s+(?:\d+|of\s+\d+)|top\s+\d+(?:\s+\w+)?\s+(?:songs|hits|global|tracks)|playlist|nonstop|jukebox|megamix|full\s+album|1\s+hour|viral\s+music)\b/i;

  const normalizeCoreSongTitle = (rawTitle: string, rawArtist?: string): string => {
    let working = (rawTitle || '')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(
        /\s+[-–—]\s*(?:official(?:\s+(?:music|lyric|audio|video))?.*|hq\s*audio.*|hd|4k|full\s*song.*|lyrical.*|audio.*|video.*)$/i,
        ' '
      )
      .replace(/\s+/g, ' ')
      .trim();

    const dashParts = working.split(/\s+[-–—]\s+/);
    if (dashParts.length >= 2) {
      const left = dashParts[0].trim();
      const right = dashParts.slice(1).join(' ').trim();
      const normArtist = (rawArtist || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').trim();
      const normLeft = left.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').trim();
      const normRight = right.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').trim();
      if (normArtist && normRight && (normRight === normArtist || normArtist.includes(normRight))) {
        working = left;
      } else if (normArtist && normLeft && (normLeft === normArtist || normArtist.includes(normLeft))) {
        working = right;
      } else if (
        right &&
        !/^(?:part\s+\d+|pt\.?\s*\d+|remix|acoustic|live|slowed|reverb|sped\s+up|instrumental|karaoke)/i.test(
          right
        )
      ) {
        working = right;
      }
    }

    return working
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  };

  const getSourcePriority = (source: Track['source']): number => {
    if (source === 'ytmusic' || source === 'saavn') return 0;
    if (source !== 'audius') return 1;
    return 2;
  };

  const pickTrendingUpNext = (
    pool: Track[],
    seedTrack?: Track | null,
    excludeIds?: Set<string>
  ): Track[] => {
    const seedCore = seedTrack?.title
      ? normalizeCoreSongTitle(seedTrack.title, seedTrack.artist)
      : '';
    const seenIds = new Set<string>();
    const seenCoreTitles = new Set<string>();

    const ranked = pool
      .filter((t) => {
        if (!t || !t.id || !t.audioUrl) return false;
        if (t.id === seedTrack?.id) return false;
        if (failedTrackIds.has(t.id) || excludeIds?.has(t.id)) return false;
        if (Number(t.duration || 0) > 600) return false;
        if (TRENDING_MIX_RE.test(t.title || '')) return false;
        const core = normalizeCoreSongTitle(t.title || '', t.artist);
        if (seedCore && core && core === seedCore) return false;
        return true;
      })
      .map((t, idx) => ({
        track: t,
        tier: getSourcePriority(t.source),
        score: idx * 0.25 + Math.random() * 4,
      }))
      .sort((a, b) => a.tier - b.tier || a.score - b.score);

    const picked: Track[] = [];
    for (const { track } of ranked) {
      if (seenIds.has(track.id)) continue;
      const core = normalizeCoreSongTitle(track.title || '', track.artist);
      if (core && seenCoreTitles.has(core)) continue;
      seenIds.add(track.id);
      if (core) seenCoreTitles.add(core);
      picked.push(track);
    }
    return picked;
  };

  const fetchDiscoverRadioTracks = async (
    seedTrack?: Track | null,
    excludeIds?: Set<string>
  ): Promise<Track[]> => {
    let remoteTracks: Track[] = [];
    try {
      const res = await fetch('/api/music/discover');
      if (res.ok) {
        const data = (await res.json()) as { tracks?: Track[] };
        if (Array.isArray(data?.tracks)) {
          remoteTracks = data.tracks;
        }
      }
    } catch {
      // Fall back to existing store tracks below
    }
    return pickTrendingUpNext([...remoteTracks, ...get().tracks], seedTrack, excludeIds);
  };

  let activeLyricsAbort: AbortController | null = null;
  let inFlightLyricsKey = '';
  let inFlightLyricsTrackId = '';
  let inFlightLyricsDur = 0;
  const lyricsCache = new Map<string, { syncedLyrics?: string; plainLyrics?: string }>();

  const fetchAndAttachLyrics = (track: Track, durSec?: number) => {
    if (!track || track.source === 'local' || !track.title) return;
    const dur = typeof durSec === 'number' && Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec) : 0;
    const fetchKey = `${track.id}:${dur}`;

    const cached = lyricsCache.get(fetchKey);
    if (cached) {
      if ((cached.syncedLyrics || cached.plainLyrics) && get().currentTrack?.id === track.id) {
        set((s) => {
          const cur = s.currentTrack;
          if (!cur || cur.id !== track.id) return s;
          const syncedLyrics = cached.syncedLyrics ?? cur.syncedLyrics;
          const plainLyrics = cached.plainLyrics ?? cur.plainLyrics;
          return {
            currentTrack: {
              ...cur,
              ...(!cur.duration && dur > 0 ? { duration: dur } : {}),
              syncedLyrics,
              plainLyrics,
            },
            queue: s.queue.map((q) =>
              q.id === track.id
                ? { ...q, ...(!q.duration && dur > 0 ? { duration: dur } : {}), syncedLyrics, plainLyrics }
                : q
            ),
          };
        });
      }
      return;
    }

    if (
      inFlightLyricsTrackId === track.id &&
      (inFlightLyricsKey === fetchKey || (dur > 0 && inFlightLyricsDur > 0 && Math.abs(dur - inFlightLyricsDur) < 4))
    ) {
      return;
    }

    activeLyricsAbort?.abort();
    const controller = new AbortController();
    activeLyricsAbort = controller;
    inFlightLyricsKey = fetchKey;
    inFlightLyricsTrackId = track.id;
    inFlightLyricsDur = dur;

    const url = `/api/music/lyrics?artist=${encodeURIComponent(track.artist)}&title=${encodeURIComponent(track.title)}${
      dur > 0 ? `&duration=${dur}` : ''
    }`;

    fetch(url, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<{ syncedLyrics?: string; plainLyrics?: string }>;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (inFlightLyricsKey === fetchKey) {
          inFlightLyricsKey = '';
          inFlightLyricsTrackId = '';
          inFlightLyricsDur = 0;
        }
        const entry = {
          syncedLyrics: data?.syncedLyrics || undefined,
          plainLyrics: data?.plainLyrics || undefined,
        };
        if (lyricsCache.size >= 200) {
          const oldestKey = lyricsCache.keys().next().value;
          if (oldestKey !== undefined) lyricsCache.delete(oldestKey);
        }
        lyricsCache.set(fetchKey, entry);

        if ((!entry.syncedLyrics && !entry.plainLyrics) || get().currentTrack?.id !== track.id) return;

        set((s) => {
          const cur = s.currentTrack;
          if (!cur || cur.id !== track.id) return s;
          const syncedLyrics = entry.syncedLyrics ?? cur.syncedLyrics;
          const plainLyrics = entry.plainLyrics ?? cur.plainLyrics;
          return {
            currentTrack: {
              ...cur,
              ...(!cur.duration && dur > 0 ? { duration: dur } : {}),
              syncedLyrics,
              plainLyrics,
            },
            queue: s.queue.map((q) =>
              q.id === track.id
                ? { ...q, ...(!q.duration && dur > 0 ? { duration: dur } : {}), syncedLyrics, plainLyrics }
                : q
            ),
          };
        });
      })
      .catch(() => {
        if (!controller.signal.aborted && inFlightLyricsKey === fetchKey) {
          inFlightLyricsKey = '';
          inFlightLyricsTrackId = '';
          inFlightLyricsDur = 0;
        }
      });
  };

  const prefetchedLyricsIds = new Set<string>();
  const prefetchLyricsInBackground = (track: Track) => {
    if (!track || track.source === 'local' || !track.title || track.syncedLyrics) return;
    const dur =
      typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0
        ? Math.round(track.duration)
        : 0;
    const fetchKey = `${track.id}:${dur}`;
    if (lyricsCache.has(fetchKey) || prefetchedLyricsIds.has(track.id)) return;
    prefetchedLyricsIds.add(track.id);
    if (prefetchedLyricsIds.size > 200) {
      const oldest = prefetchedLyricsIds.values().next().value;
      if (oldest !== undefined) prefetchedLyricsIds.delete(oldest);
    }

    const url = `/api/music/lyrics?artist=${encodeURIComponent(track.artist)}&title=${encodeURIComponent(track.title)}${
      dur > 0 ? `&duration=${dur}` : ''
    }`;

    fetch(url)
      .then((r) => (r.ok ? (r.json() as Promise<{ syncedLyrics?: string; plainLyrics?: string }>) : null))
      .then((data) => {
        if (!data) return;
        const entry = {
          syncedLyrics: data.syncedLyrics || undefined,
          plainLyrics: data.plainLyrics || undefined,
        };
        if (lyricsCache.size >= 200) {
          const oldestKey = lyricsCache.keys().next().value;
          if (oldestKey !== undefined) lyricsCache.delete(oldestKey);
        }
        lyricsCache.set(fetchKey, entry);
      })
      .catch(() => {});
  };

  // Attach unified audio engine listeners once (supports both HTMLAudio and YouTube IFrame audio)
  const el = audioEngine.getElement();
  const initialNormalize = readBoolStorage('sq_normalize_vol', true);
  const initialStartupTab = readEnumStorage('sq_startup_tab', VALID_TABS, 'music');
  const savedMusicState = readSavedMusicState();
  const initialHashRoute = readHashRoute();
  const initialSessionManga = (() => {
    const raw = safeSessionGet('sq_session_manga');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!isPlainObject(parsed) || hasForbiddenKeys(parsed)) return null;
      const item = sanitizeMangaItem(parsed.item);
      if (!item) return null;
      const chapterId = clampString(parsed.chapterId, 220) || null;
      return { item, chapterId };
    } catch {
      return null;
    }
  })();
  const initialSessionCinema = (() => {
    const raw = safeSessionGet('sq_session_cinema');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!isPlainObject(parsed) || hasForbiddenKeys(parsed)) return null;
      const item = sanitizeCinemaItem(parsed.item);
      if (!item || item.source === 'local' || item.streamUrl?.startsWith('blob:')) return null;
      const episodeNumber = Math.max(1, Math.floor(finiteNumber(parsed.episodeNumber, 1, 1, 10_000)));
      const seasonNumber = Math.max(1, Math.floor(finiteNumber(parsed.seasonNumber, 1, 1, 1_000)));
      return { item, episodeNumber, seasonNumber };
    } catch {
      return null;
    }
  })();
  const initialSessionGame = (() => {
    const raw = safeSessionGet('sq_session_game');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const item = sanitizeGameItem(parsed);
      if (!item || item.romUrl?.startsWith('blob:')) return null;
      return item;
    } catch {
      return null;
    }
  })();
  const rawSessionTab = safeSessionGet('sq_session_tab') as AppTab | null;
  const restoredManga =
    initialSessionManga &&
    (!initialHashRoute.tab || initialHashRoute.tab === 'manga') &&
    (!initialHashRoute.mangaId || initialHashRoute.mangaId === initialSessionManga.item.id)
      ? initialSessionManga.item
      : null;
  const restoredMangaChapterId =
    restoredManga
      ? initialHashRoute.chapterId ?? initialSessionManga?.chapterId ?? null
      : null;
  const restoredCinema =
    initialSessionCinema &&
    (!initialHashRoute.tab ||
      initialHashRoute.tab === 'cinema' ||
      initialHashRoute.tab === 'anime')
      ? initialSessionCinema
      : null;
  const restoredGame =
    initialSessionGame && (!initialHashRoute.tab || initialHashRoute.tab === 'games')
      ? initialSessionGame
      : null;
  const initialActiveTab: AppTab =
    initialHashRoute.tab ||
    (restoredManga ? 'manga' : null) ||
    (rawSessionTab && VALID_TABS.includes(rawSessionTab) ? rawSessionTab : null) ||
    initialStartupTab;
  audioEngine.setVolume(initialNormalize ? Math.min(0.88, 0.9) : 0.9);
  audioEngine.setHandlers({
    onTimeUpdate: (curTime, rawDur) => {
      set({
        currentTime: curTime,
        duration: rawDur > 0 ? rawDur : get().currentTrack?.duration || 0,
      });
      const now = Date.now();
      if (now - lastSavedMusicTimeAt >= 2000) {
        lastSavedMusicTimeAt = now;
        writeSavedMusicState(get().currentTrack, curTime);
      }
    },
    onLoadedMetadata: (rawDur) => {
      const loadedDur = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 0;
      const cur = get().currentTrack;
      const nextDuration = loadedDur || cur?.duration || 0;

      if (
        cur &&
        cur.source !== 'local' &&
        (!cur.syncedLyrics ||
          (loadedDur > 0 && (cur.duration <= 0 || Math.abs(loadedDur - cur.duration) >= 4)))
      ) {
        const updatedTrack =
          loadedDur > 0 && loadedDur !== cur.duration ? { ...cur, duration: loadedDur } : cur;
        set((s) => ({
          duration: nextDuration,
          currentTrack: s.currentTrack?.id === cur.id ? updatedTrack : s.currentTrack,
          queue:
            loadedDur > 0
              ? s.queue.map((t) => (t.id === cur.id ? { ...t, duration: loadedDur } : t))
              : s.queue,
        }));
        fetchAndAttachLyrics(updatedTrack, loadedDur);
      } else {
        set({ duration: nextDuration });
      }
    },
    onEnded: () => {
      if (get().repeat) {
        audioEngine.seek(0);
        void audioEngine.togglePlay(true).catch(() => {});
      } else {
        consecutiveAutoSkips = 0;
        void get().nextTrack();
      }
    },
    onError: () => {
      if (isLoadingNewTrack || !audioEngine.hasActiveSource()) return;
      if (Date.now() - lastManualToggleAt < 4000) {
        set({ isPlaying: false });
        return;
      }
      const cur = get().currentTrack;
      if (cur && consecutiveAutoSkips < 4) {
        markTrackFailed(cur.id);
        consecutiveAutoSkips += 1;
        set((s) => ({
          queue: s.queue.length > 1 ? s.queue.filter((t) => t.id !== cur.id) : s.queue,
        }));
        void get().nextTrack();
      } else {
        set({ isPlaying: false });
      }
    },
    onPlaying: () => set({ isPlaying: true }),
    onPause: () => set({ isPlaying: false }),
  });

  const playTrackWithSkip = async (
    track: Track,
    list?: Track[],
    autoSkipDepth = 0
  ): Promise<void> => {
    const seq = ++playRequestSeq;
    isLoadingNewTrack = true;
    if (autoSkipDepth === 0) {
      consecutiveAutoSkips = 0;
    }

    const shouldPopulateTrending =
      autoSkipDepth === 0 &&
      ((list && list.length === 1) ||
        ((!list || list.length === 0) && !get().queue.some((t) => t.id === track.id)));

    let finalQueue: Track[];
    let trendingUpNextCount = 0;

    if (shouldPopulateTrending) {
      const trendingUpNext = pickTrendingUpNext(get().tracks, track).slice(0, 14);
      trendingUpNextCount = trendingUpNext.length;
      finalQueue = [track, ...trendingUpNext];
    } else {
      const nextQueue = list && list.length > 0 ? list : get().queue;
      const exists = nextQueue.some((t) => t.id === track.id);
      finalQueue = exists ? nextQueue : [track, ...nextQueue];
    }

    set({
      currentTrack: track,
      queue: finalQueue,
      isPlaying: false,
      currentTime: 0,
      duration: track.duration || 180,
    });
    writeSavedMusicState(track, 0);
    void get().recordActivity(track, 'music');

    if (shouldPopulateTrending && trendingUpNextCount < 6) {
      void fetchDiscoverRadioTracks(track).then((freshTracks) => {
        if (
          seq !== playRequestSeq ||
          freshTracks.length === 0 ||
          get().currentTrack?.id !== track.id ||
          failedTrackIds.has(track.id)
        ) {
          return;
        }
        set((s) => {
          if (s.queue.length >= 15) return s;
          const existingIds = new Set(s.queue.map((t) => t.id));
          const existingCores = new Set(
            s.queue.map((t) => normalizeCoreSongTitle(t.title || '', t.artist)).filter(Boolean)
          );
          const additions: Track[] = [];
          for (const cand of freshTracks) {
            if (additions.length >= 14 || s.queue.length + additions.length >= 15) break;
            if (existingIds.has(cand.id)) continue;
            const core = normalizeCoreSongTitle(cand.title || '', cand.artist);
            if (core && existingCores.has(core)) continue;
            existingIds.add(cand.id);
            if (core) existingCores.add(core);
            additions.push(cand);
          }
          if (additions.length === 0) return s;
          return { queue: [...s.queue, ...additions] };
        });
      });
    }

    // Extract adaptive palette asynchronously
    if (track.palette) {
      set({ activePalette: track.palette });
    } else {
      void extractPaletteFromImage(track.cover, track.title).then((p) => {
        if (get().currentTrack?.id === track.id) {
          set({ activePalette: p });
        }
      });
    }

    // Fetch synced lyrics from LRCLIB if missing
    if (!track.syncedLyrics && !track.plainLyrics && track.source !== 'local') {
      fetchAndAttachLyrics(track, track.duration);
    }

    // Update OS MediaSession
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || 'SQUARE Liquid Glass',
        artwork: track.cover ? [{ src: track.cover, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.playbackState = 'playing';
      navigator.mediaSession.setActionHandler('play', () => {
        if (!get().isPlaying) void get().togglePlay();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (get().isPlaying) void get().togglePlay();
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          get().seekTo(details.seekTime);
        }
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => void get().nextTrack());
      navigator.mediaSession.setActionHandler('previoustrack', () => void get().prevTrack());
    }

    const preferCors =
      track.audioUrl.startsWith('/') ||
      track.audioUrl.startsWith('blob:') ||
      track.source === 'saavn' ||
      track.source === 'local' ||
      track.source === 'ytmusic';

    const prefetchedCoverUrls = new Set<string>();
    const prefetchSingleTrackBundle = (candidate: Track) => {
      if (!candidate?.id) return;
      if (candidate.cover && !prefetchedCoverUrls.has(candidate.cover) && typeof window !== 'undefined') {
        prefetchedCoverUrls.add(candidate.cover);
        if (prefetchedCoverUrls.size > 300) {
          const oldest = prefetchedCoverUrls.values().next().value;
          if (oldest !== undefined) prefetchedCoverUrls.delete(oldest);
        }
        const img = new Image();
        img.src = candidate.cover;
      }
      if (candidate.source === 'ytmusic') {
        audioEngine.prefetchAudio(candidate.audioUrl);
        void fetch(`/api/music/prefetch?id=${encodeURIComponent(candidate.id)}`).catch(() => {});
      }
      prefetchTrackVideos(candidate);
      prefetchLyricsInBackground(candidate);
    };

    const scheduleTrackBundlePrefetch = (list: Track[], limit = 6) => {
      if (typeof window === 'undefined' || !Array.isArray(list) || list.length === 0) return;
      const slice = list.slice(0, Math.max(1, limit));
      slice.forEach((item, idx) => {
        if (!item?.id) return;
        window.setTimeout(() => {
          prefetchSingleTrackBundle(item);
        }, Math.floor(idx / 2) * 220);
      });
    };

    // Pre-fetch current track videos + next 5 queue tracks (cover, audio resolve, official/lyric videos, lyrics)
    prefetchTrackVideos(track);
    const curIdx = finalQueue.findIndex((t) => t.id === track.id);
    const upcomingTracks: Track[] = [];
    for (let offset = 1; offset <= 5; offset++) {
      if (finalQueue.length <= offset) break;
      const cand = finalQueue[(Math.max(0, curIdx) + offset) % finalQueue.length];
      if (cand && cand.id !== track.id) upcomingTracks.push(cand);
    }
    scheduleTrackBundlePrefetch(upcomingTracks, 5);
    const preferredAudioUrl = resolveAudioUrlForQuality(
      track.audioUrl,
      track.source,
      get().audioQuality
    );

    const handleLoadSuccess = () => {
      if (seq !== playRequestSeq) return;
      isLoadingNewTrack = false;
      consecutiveAutoSkips = 0;
      failedTrackIds.delete(track.id);
      set({ isPlaying: true });
    };

    const altYtVideoId = getCachedOfficialVideoId(track.id);

    try {
      await audioEngine.loadAndPlay(preferredAudioUrl, preferCors, altYtVideoId);
      handleLoadSuccess();
    } catch {
      if (seq !== playRequestSeq) return;
      const shouldRetryWithoutCors =
        preferredAudioUrl !== track.audioUrl || (preferCors && !track.audioUrl.startsWith('/'));
      try {
        if (!shouldRetryWithoutCors) throw new Error('Skip duplicate failing local request');
        await audioEngine.loadAndPlay(track.audioUrl, false, altYtVideoId);
        handleLoadSuccess();
      } catch {
        if (seq !== playRequestSeq) return;
        markTrackFailed(track.id);

        let nextCandidate: Track | null = null;
        if (finalQueue.length > 1) {
          const start = curIdx >= 0 ? curIdx : 0;
          for (let offset = 1; offset < finalQueue.length; offset++) {
            const cand = finalQueue[(start + offset) % finalQueue.length];
            if (
              cand &&
              cand.id !== track.id &&
              !failedTrackIds.has(cand.id) &&
              (track.source !== 'ytmusic' || cand.source !== 'ytmusic')
            ) {
              nextCandidate = cand;
              break;
            }
          }
          if (!nextCandidate) {
            for (let offset = 1; offset < finalQueue.length; offset++) {
              const cand = finalQueue[(start + offset) % finalQueue.length];
              if (cand && cand.id !== track.id && !failedTrackIds.has(cand.id)) {
                nextCandidate = cand;
                break;
              }
            }
          }
        }

        const nextQueueWithoutBad =
          finalQueue.length > 1 ? finalQueue.filter((t) => t.id !== track.id) : finalQueue;
        if (nextQueueWithoutBad.length !== finalQueue.length) {
          set({ queue: nextQueueWithoutBad });
        }

        if (autoSkipDepth < 4 && nextCandidate) {
          consecutiveAutoSkips = autoSkipDepth + 1;
          isLoadingNewTrack = false;
          void playTrackWithSkip(nextCandidate, nextQueueWithoutBad, autoSkipDepth + 1);
          return;
        }

        if (autoSkipDepth < 4) {
          const freshTracks = await fetchDiscoverRadioTracks(track);
          if (seq !== playRequestSeq) return;
          const picked = freshTracks[0];
          if (picked) {
            const latestQueue = get().queue;
            const existingIds = new Set(latestQueue.map((t) => t.id));
            const mergedQueue = [
              ...latestQueue,
              ...freshTracks.filter((t) => !existingIds.has(t.id)),
            ];
            consecutiveAutoSkips = autoSkipDepth + 1;
            isLoadingNewTrack = false;
            void playTrackWithSkip(picked, mergedQueue, autoSkipDepth + 1);
            return;
          }
        }

        isLoadingNewTrack = false;
        set({ isPlaying: false });
      }
    }
  };

  return {
    activeTab: initialActiveTab,
    searchOpen: false,
    settingsOpen: false,
    playerOpen: false,
    lyricsMode: false,
    queueOpen: false,

    glassFinish: readEnumStorage('sq_finish', VALID_FINISHES, 'clear'),
    seekBarStyle: readEnumStorage('sq_seek', VALID_SEEK_STYLES, 'liquid'),
    visualizerStyle: readEnumStorage('sq_vis', VALID_VIS_STYLES, 'bars'),
    lyricStyle: readEnumStorage('sq_lyric_style', VALID_LYRIC_STYLES, 'kinetic'),
    edgeGlowEnabled: readBoolStorage('sq_edge_glow', true),
    startupTab: initialStartupTab,
    profileName: readProfileName(),
    normalizeVolume: initialNormalize,
    audioQuality: readEnumStorage('sq_audio_quality', VALID_QUALITIES, '320k'),
    verifiedTorrentsOnly: readBoolStorage('sq_verified_only', false),
    activePalette: DEFAULT_PALETTE,

    tracks: SEED_TRACKS,
    queue: savedMusicState?.track
      ? [savedMusicState.track, ...SEED_TRACKS.filter((t) => t.id !== savedMusicState.track.id)]
      : SEED_TRACKS,
    currentTrack: savedMusicState?.track || SEED_TRACKS[0],
    isPlaying: false,
    currentTime: savedMusicState?.currentTime || 0,
    duration: savedMusicState?.track?.duration || SEED_TRACKS[0].duration,
    volume: 0.9,
    shuffle: false,
    repeat: false,
    favoriteIds: new Set<string>(),
    favoritesList: [],
    historyEntries: [],
    downloadEntries: [],
    downloadChoiceTarget: null,
    openDownloadChoice: (target) => set({ downloadChoiceTarget: target }),
    closeDownloadChoice: () => set({ downloadChoiceTarget: null }),
    userPlaylists: [],
    activeUserPlaylistId: null,
    playlistModalOpen: false,
    playlistModalTrack: null,

    selectedAlbum: null,
    selectedArtist: null,

    watchHub: null,
    watchHubLoading: true,
    movies: SEED_MOVIES,
    tvShows: [],
    anime: [],
    activeCinema: restoredCinema?.item ?? null,
    activeEpisodeNumber: restoredCinema?.episodeNumber ?? 1,
    activeSeasonNumber: restoredCinema?.seasonNumber ?? 1,

    games: SEED_GAMES,
    activeGame: restoredGame ?? null,
    pcGameDownloadTarget: null,

    manga: [],
    activeManga: restoredManga,
    activeMangaChapterId: restoredMangaChapterId,

    localTracks: [],
    localVideos: [],
    localRoms: [],

    cloudUser: null,
    cloudSyncing: false,
    cloudLastSyncedAt: null,
    cloudError: null,

    initCloudAuth: async () => {
      if (cloudAuthInitialized) return;
      cloudAuthInitialized = true;
      try {
        const { data } = await supabase.auth.getSession();
        const user = data.session?.user;
        if (user) {
          set({ cloudUser: { id: user.id, email: user.email || 'Account' } });
          void get().syncCloudNow();
        }
        supabase.auth.onAuthStateChange((event, session) => {
          const nextUser = session?.user
            ? { id: session.user.id, email: session.user.email || 'Account' }
            : null;
          set({ cloudUser: nextUser, cloudError: null });
          if (nextUser && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
            void get().syncCloudNow();
          }
        });
      } catch {
        // non-fatal if offline
      }
    },

    signInWithCloud: async (email, password) => {
      set({ cloudError: null });
      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) {
          set({ cloudError: error.message });
          return { ok: false, error: error.message };
        }
        if (data.user) {
          set({ cloudUser: { id: data.user.id, email: data.user.email || email.trim() } });
          await get().syncCloudNow();
        }
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sign-in failed.';
        set({ cloudError: msg });
        return { ok: false, error: msg };
      }
    },

    signUpWithCloud: async (email, password) => {
      set({ cloudError: null });
      try {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (error) {
          set({ cloudError: error.message });
          return { ok: false, error: error.message };
        }
        if (data.session?.user) {
          set({
            cloudUser: { id: data.session.user.id, email: data.session.user.email || email.trim() },
          });
          await get().syncCloudNow();
          return { ok: true, needsEmailConfirm: false };
        }
        return { ok: true, needsEmailConfirm: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sign-up failed.';
        set({ cloudError: msg });
        return { ok: false, error: msg };
      }
    },

    signOutCloud: async () => {
      try {
        await supabase.auth.signOut();
      } catch {
        // ignore network errors on sign out
      }
      set({ cloudUser: null, cloudError: null });
    },

    syncCloudNow: async () => {
      const user = get().cloudUser;
      if (!user || get().cloudSyncing) return;
      set({ cloudSyncing: true, cloudError: null });
      try {
        const state = get();
        const prefsUpdatedAt = Number(safeStorageGet('sq_prefs_updated_at') || '0') || 0;
        const merged = await mergeAndSyncCloud(user.id, {
          playlists: state.userPlaylists,
          favorites: state.favoritesList,
          history: state.historyEntries,
          downloads: state.downloadEntries,
          preferences: {
            profileName: state.profileName,
            glassFinish: state.glassFinish,
            seekBarStyle: state.seekBarStyle,
            visualizerStyle: state.visualizerStyle,
            lyricStyle: state.lyricStyle,
            edgeGlowEnabled: state.edgeGlowEnabled,
            startupTab: state.startupTab,
            normalizeVolume: state.normalizeVolume,
            audioQuality: state.audioQuality,
            verifiedTorrentsOnly: state.verifiedTorrentsOnly,
            updatedAt: prefsUpdatedAt,
          },
        });

        const prefs = merged.preferences;
        safeStorageSet('sq_finish', prefs.glassFinish);
        safeStorageSet('sq_seek', prefs.seekBarStyle);
        safeStorageSet('sq_vis', prefs.visualizerStyle);
        safeStorageSet('sq_lyric_style', prefs.lyricStyle);
        safeStorageSet('sq_edge_glow', String(prefs.edgeGlowEnabled));
        safeStorageSet('sq_startup_tab', prefs.startupTab);
        safeStorageSet('sq_profile_name', prefs.profileName);
        safeStorageSet('sq_normalize_vol', String(prefs.normalizeVolume));
        safeStorageSet('sq_audio_quality', prefs.audioQuality);
        safeStorageSet('sq_verified_only', String(prefs.verifiedTorrentsOnly));
        if (prefs.updatedAt) {
          safeStorageSet('sq_prefs_updated_at', String(prefs.updatedAt));
        }
        audioEngine.setVolume(
          prefs.normalizeVolume ? Math.min(0.88, state.volume) : state.volume
        );

        set({
          userPlaylists: merged.playlists,
          favoritesList: merged.favorites,
          favoriteIds: new Set(merged.favorites.map((f) => f.id)),
          historyEntries: merged.history,
          downloadEntries: merged.downloads,
          profileName: prefs.profileName,
          glassFinish: prefs.glassFinish,
          seekBarStyle: prefs.seekBarStyle,
          visualizerStyle: prefs.visualizerStyle,
          lyricStyle: prefs.lyricStyle,
          edgeGlowEnabled: prefs.edgeGlowEnabled,
          startupTab: prefs.startupTab,
          normalizeVolume: prefs.normalizeVolume,
          audioQuality: prefs.audioQuality,
          verifiedTorrentsOnly: prefs.verifiedTorrentsOnly,
          cloudLastSyncedAt: Date.now(),
        });
      } catch (err) {
        set({ cloudError: err instanceof Error ? err.message : 'Cloud sync failed.' });
      } finally {
        set({ cloudSyncing: false });
      }
    },

    setTab: (tab) => {
      safeSessionSet('sq_session_tab', tab);
      const curManga = get().activeManga;
      const curChap = get().activeMangaChapterId;
      writeHashRoute(tab, tab === 'manga' ? curManga?.id : null, tab === 'manga' ? curChap : null);
      set({ activeTab: tab, selectedAlbum: null, selectedArtist: null });
    },
    prefetchTracks: (trackList, limit = 6) => {
      if (typeof window === 'undefined' || !Array.isArray(trackList) || trackList.length === 0) return;
      void loadYouTubeIframeAPI().catch(() => {});
      const slice = trackList.slice(0, Math.max(1, limit));
      slice.forEach((cand, idx) => {
        if (!cand?.id) return;
        window.setTimeout(() => {
          if (cand.cover) {
            const img = new Image();
            img.src = cand.cover;
          }
          if (cand.source === 'ytmusic') {
            audioEngine.prefetchAudio(cand.audioUrl);
            void fetch(`/api/music/prefetch?id=${encodeURIComponent(cand.id)}`).catch(() => {});
          }
          prefetchTrackVideos(cand);
          prefetchLyricsInBackground(cand);
        }, Math.floor(idx / 2) * 200);
      });
    },
    setSearchOpen: (open) => set({ searchOpen: open }),
    setSettingsOpen: (open) => set({ settingsOpen: open }),
    setPlayerOpen: (open) => set({ playerOpen: open }),
    setLyricsMode: (lyrics) => set({ lyricsMode: lyrics }),
    setQueueOpen: (open) => set({ queueOpen: open }),

    setGlassFinish: (finish) => {
      if (VALID_FINISHES.includes(finish)) {
        safeStorageSet('sq_finish', finish);
        set({ glassFinish: finish });
        persistCurrentPreferencesToCloud();
      }
    },
    setSeekBarStyle: (style) => {
      if (VALID_SEEK_STYLES.includes(style)) {
        safeStorageSet('sq_seek', style);
        set({ seekBarStyle: style });
        persistCurrentPreferencesToCloud();
      }
    },
    setVisualizerStyle: (style) => {
      if (VALID_VIS_STYLES.includes(style)) {
        safeStorageSet('sq_vis', style);
        set({ visualizerStyle: style });
        persistCurrentPreferencesToCloud();
      }
    },
    setLyricStyle: (style) => {
      if (VALID_LYRIC_STYLES.includes(style)) {
        safeStorageSet('sq_lyric_style', style);
        set({ lyricStyle: style });
        persistCurrentPreferencesToCloud();
      }
    },
    setEdgeGlowEnabled: (enabled) => {
      safeStorageSet('sq_edge_glow', String(enabled));
      set({ edgeGlowEnabled: enabled });
      persistCurrentPreferencesToCloud();
    },
    setStartupTab: (tab) => {
      if (VALID_TABS.includes(tab)) {
        safeStorageSet('sq_startup_tab', tab);
        set({ startupTab: tab });
        persistCurrentPreferencesToCloud();
      }
    },
    setProfileName: (name) => {
      const cleaned = name.trim().slice(0, 40) || 'SQUARE Studio';
      safeStorageSet('sq_profile_name', cleaned);
      set({ profileName: cleaned });
      persistCurrentPreferencesToCloud();
    },
    setNormalizeVolume: (enabled) => {
      safeStorageSet('sq_normalize_vol', String(enabled));
      const vol = get().volume;
      audioEngine.setVolume(enabled ? Math.min(0.88, vol) : vol);
      set({ normalizeVolume: enabled });
      persistCurrentPreferencesToCloud();
    },
    setAudioQuality: (quality) => {
      if (VALID_QUALITIES.includes(quality)) {
        safeStorageSet('sq_audio_quality', quality);
        set({ audioQuality: quality });
        persistCurrentPreferencesToCloud();
      }
    },
    setVerifiedTorrentsOnly: (enabled) => {
      safeStorageSet('sq_verified_only', String(enabled));
      set({ verifiedTorrentsOnly: enabled });
      persistCurrentPreferencesToCloud();
    },
    resetPreferences: () => {
      safeStorageSet('sq_finish', 'clear');
      safeStorageSet('sq_seek', 'liquid');
      safeStorageSet('sq_vis', 'bars');
      safeStorageSet('sq_lyric_style', 'kinetic');
      safeStorageSet('sq_edge_glow', 'true');
      safeStorageSet('sq_startup_tab', 'music');
      safeStorageSet('sq_profile_name', 'SQUARE Studio');
      safeStorageSet('sq_normalize_vol', 'true');
      safeStorageSet('sq_audio_quality', '320k');
      safeStorageSet('sq_verified_only', 'false');
      audioEngine.setVolume(Math.min(0.88, get().volume));
      set({
        glassFinish: 'clear',
        seekBarStyle: 'liquid',
        visualizerStyle: 'bars',
        lyricStyle: 'kinetic',
        edgeGlowEnabled: true,
        startupTab: 'music',
        profileName: 'SQUARE Studio',
        normalizeVolume: true,
        audioQuality: '320k',
        verifiedTorrentsOnly: false,
      });
      persistCurrentPreferencesToCloud();
    },

    playTrack: async (track, list) => {
      await playTrackWithSkip(track, list, 0);
    },

    togglePlay: async () => {
      const { currentTrack } = get();
      if (!currentTrack || isTogglingPlay || isLoadingNewTrack) return;
      lastManualToggleAt = Date.now();
      isTogglingPlay = true;
      try {
        if (!audioEngine.hasActiveSource()) {
          const resumeSec = get().currentTime;
          await get().playTrack(currentTrack);
          if (resumeSec > 1 && get().currentTrack?.id === currentTrack.id) {
            audioEngine.seek(resumeSec);
            set({ currentTime: resumeSec });
          }
          return;
        }
        const wantPlaying = audioEngine.isPaused();
        try {
          await audioEngine.togglePlay(wantPlaying);
          set({ isPlaying: !audioEngine.isPaused() });
        } catch {
          set({ isPlaying: !audioEngine.isPaused() });
        }
      } finally {
        isTogglingPlay = false;
      }
    },

    nextTrack: async () => {
      const { queue, currentTrack, shuffle, repeat } = get();
      if (queue.length === 0 && !currentTrack) return;

      if (shuffle && queue.length > 1) {
        const unfailed = queue.filter((t) => t.id !== currentTrack?.id && !failedTrackIds.has(t.id));
        if (unfailed.length > 0) {
          const pick = unfailed[Math.floor(Math.random() * unfailed.length)];
          await playTrackWithSkip(pick, undefined, consecutiveAutoSkips);
          return;
        }
      }

      if (!repeat) {
        let nextCandidate: Track | null = null;
        if (queue.length > 1) {
          const idx = queue.findIndex((t) => t.id === currentTrack?.id);
          const count = idx >= 0 ? queue.length - 1 : queue.length;
          for (let offset = 1; offset <= count; offset++) {
            const cand = queue[(idx + offset) % queue.length];
            if (cand && cand.id !== currentTrack?.id && !failedTrackIds.has(cand.id)) {
              nextCandidate = cand;
              break;
            }
          }
        }

        if (nextCandidate) {
          await playTrackWithSkip(nextCandidate, undefined, consecutiveAutoSkips);
          return;
        }

        const seqBeforeDiscover = playRequestSeq;
        const latestBefore = get().queue;
        const existingIdsBefore = new Set(latestBefore.map((t) => t.id));
        const freshTracks = (await fetchDiscoverRadioTracks(currentTrack, existingIdsBefore)).slice(0, 14);
        if (seqBeforeDiscover !== playRequestSeq) return;
        if (freshTracks.length > 0) {
          const latestQueue = get().queue;
          const existingIds = new Set(latestQueue.map((t) => t.id));
          const mergedQueue = [...latestQueue, ...freshTracks.filter((t) => !existingIds.has(t.id))];
          await playTrackWithSkip(freshTracks[0], mergedQueue, consecutiveAutoSkips);
          return;
        }

        // If discover returned nothing and all queue entries were previously failed, allow manual retry
        if (consecutiveAutoSkips === 0 && queue.length > 1) {
          const idx = queue.findIndex((t) => t.id === currentTrack?.id);
          const fallback = queue[(idx + 1) % queue.length];
          if (fallback && fallback.id !== currentTrack?.id) {
            await playTrackWithSkip(fallback, undefined, 0);
            return;
          }
        }

        set({ isPlaying: false });
        return;
      }

      if (queue.length === 0) return;
      const idx = queue.findIndex((t) => t.id === currentTrack?.id);
      for (let offset = 1; offset <= queue.length; offset++) {
        const cand = queue[(idx + offset) % queue.length];
        if (cand && !failedTrackIds.has(cand.id)) {
          await playTrackWithSkip(cand, undefined, consecutiveAutoSkips);
          return;
        }
      }
      set({ isPlaying: false });
    },

    prevTrack: async () => {
      const { queue, currentTrack, currentTime } = get();
      if (currentTime > 3) {
        audioEngine.seek(0);
        return;
      }
      if (queue.length === 0) return;
      const idx = queue.findIndex((t) => t.id === currentTrack?.id);
      const prev = queue[(idx - 1 + queue.length) % queue.length];
      await get().playTrack(prev);
    },

    seekTo: (sec) => {
      audioEngine.seek(sec);
      set({ currentTime: sec });
    },

    setVolume: (vol) => {
      const normalized = get().normalizeVolume ? Math.min(0.88, vol) : vol;
      audioEngine.setVolume(normalized);
      set({ volume: vol });
    },

    toggleShuffle: () => set((s) => ({ shuffle: !s.shuffle })),
    toggleRepeat: () => set((s) => ({ repeat: !s.repeat })),

    reorderQueue: (fromIndex, toIndex) =>
      set((s) => {
        const arr = [...s.queue];
        const [moved] = arr.splice(fromIndex, 1);
        arr.splice(toIndex, 0, moved);
        return { queue: arr };
      }),

    removeFromQueue: (id) =>
      set((s) => ({
        queue: s.queue.filter((t) => t.id !== id),
      })),

    addToQueue: (tracks) =>
      set((s) => {
        if (tracks.length === 0) return s;
        const existing = new Set(s.queue.map((t) => t.id));
        const additions = tracks.filter((t) => !existing.has(t.id));
        if (additions.length === 0) return s;
        return { queue: [...s.queue, ...additions] };
      }),

    openAlbum: (album) => {
      set({ selectedAlbum: album, selectedArtist: null });
      if (album.palette) {
        set({ activePalette: album.palette });
      } else {
        void extractPaletteFromImage(album.cover, album.title).then((p) => {
          if (get().selectedAlbum?.id === album.id) {
            set({ activePalette: p });
          }
        });
      }
      if (album.tracks.length < 3 && album.id.startsWith('live-')) {
        void fetch(`/api/music/discover?q=${encodeURIComponent(`${album.title} ${album.artist}`)}`)
          .then((r) => r.json())
          .then((data: { tracks?: Track[] }) => {
            const current = get().selectedAlbum;
            if (!current || current.id !== album.id || !Array.isArray(data.tracks)) return;
            const seen = new Set(current.tracks.map((t) => t.id));
            const merged = [...current.tracks, ...data.tracks.filter((t) => !seen.has(t.id))].slice(0, 10);
            set({ selectedAlbum: { ...current, tracks: merged } });
          })
          .catch(() => {});
      }
    },

    openArtist: (artist) => {
      set({ selectedArtist: artist, selectedAlbum: null });
      if (artist.image) {
        void extractPaletteFromImage(artist.image, artist.name).then((p) => {
          if (get().selectedArtist?.id === artist.id) {
            set({ activePalette: p });
          }
        });
      }
      const isNonSeedArtist = !artist.id.startsWith('artist-');
      if (isNonSeedArtist) {
        void fetch(`/api/music/artwork?kind=artist&artist=${encodeURIComponent(artist.name)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((data: { url?: string; image?: string; artwork?: string; artistImage?: string } | null) => {
            const portrait = data?.url || data?.image || data?.artwork || data?.artistImage;
            if (!portrait || typeof portrait !== 'string') return;
            const current = get().selectedArtist;
            if (!current || current.id !== artist.id) return;
            set({ selectedArtist: { ...current, image: portrait } });
            void extractPaletteFromImage(portrait, current.name).then((p) => {
              if (get().selectedArtist?.id === artist.id) {
                set({ activePalette: p });
              }
            });
          })
          .catch(() => {});
      }
      if (artist.topTracks.length < 4 && isNonSeedArtist) {
        void fetch(`/api/music/discover?q=${encodeURIComponent(artist.name)}`)
          .then((r) => r.json())
          .then((data: { tracks?: Track[] }) => {
            const current = get().selectedArtist;
            if (!current || current.id !== artist.id || !Array.isArray(data.tracks)) return;
            const seen = new Set(current.topTracks.map((t) => t.id));
            const merged = [...current.topTracks, ...data.tracks.filter((t) => !seen.has(t.id))].slice(0, 12);
            set({ selectedArtist: { ...current, topTracks: merged } });
          })
          .catch(() => {});
      }
    },

    closeDetail: () => set({ selectedAlbum: null, selectedArtist: null }),

    openCinema: (item, episodeNumber = 1, seasonNumber) => {
      // Pause music when launching cinema
      if (get().isPlaying) {
        void audioEngine.togglePlay(false);
        set({ isPlaying: false });
      }
      const kind: MediaKind = isAnimeCinemaItem(item) ? 'anime' : 'movie';
      const isEpisodic =
        kind === 'anime' ||
        item.mediaType === 'tv' ||
        Boolean(item.episodes?.length) ||
        Boolean(item.seasons?.length) ||
        seasonNumber !== undefined ||
        item.season !== undefined;
      const resolvedSeason = seasonNumber ?? item.season ?? 1;
      set({
        activeCinema: item,
        activeEpisodeNumber: episodeNumber,
        activeSeasonNumber: resolvedSeason,
      });
      if (item.source === 'local' || item.streamUrl?.startsWith('blob:')) {
        safeSessionRemove('sq_session_cinema');
      } else {
        safeSessionSet(
          'sq_session_cinema',
          JSON.stringify({
            item: { ...item, episodes: undefined },
            episodeNumber,
            seasonNumber: resolvedSeason,
          })
        );
      }
      void get().recordActivity(
        item,
        kind,
        isEpisodic
          ? {
              seasonNumber: resolvedSeason,
              episodeNumber,
            }
          : undefined
      );
      if (item.poster) {
        void extractPaletteFromImage(item.poster, item.title).then((p) => {
          if (get().activeCinema?.id === item.id) {
            set({ activePalette: p });
          }
        });
      } else {
        set({ activePalette: hashPalette(item.title) });
      }
    },

    closeCinema: () => {
      safeSessionRemove('sq_session_cinema');
      writeHashRoute(get().activeTab);
      set({ activeCinema: null });
    },

    openGame: (game) => {
      if (game.romUrl?.startsWith('blob:')) {
        safeSessionRemove('sq_session_game');
      } else {
        safeSessionSet('sq_session_game', JSON.stringify(game));
      }
      set({ activeGame: game });
      void get().recordActivity(game, 'game');
    },
    closeGame: () => {
      safeSessionRemove('sq_session_game');
      writeHashRoute(get().activeTab);
      set({ activeGame: null });
    },
    openPcGameDownload: (game) => {
      writeHashRoute('games');
      set({ activeTab: 'games', pcGameDownloadTarget: game });
    },
    clearPcGameDownloadTarget: () => {
      set({ pcGameDownloadTarget: null });
    },

    openManga: (item, chapterId) => {
      const nextChapterId = chapterId ?? null;
      const compactItem = compactMangaForSession(item);
      safeSessionSet('sq_session_tab', 'manga');
      safeSessionSet(
        'sq_session_manga',
        JSON.stringify({ item: compactItem, chapterId: nextChapterId })
      );
      writeHashRoute('manga', item.id, nextChapterId);
      set({
        activeTab: 'manga',
        activeManga: item,
        activeMangaChapterId: nextChapterId,
      });
    },
    setActiveMangaChapterId: (chapterId) => {
      const curManga = get().activeManga;
      set({ activeMangaChapterId: chapterId });
      if (curManga) {
        safeSessionSet(
          'sq_session_manga',
          JSON.stringify({ item: compactMangaForSession(curManga), chapterId })
        );
        writeHashRoute('manga', curManga.id, chapterId);
      }
    },
    closeManga: () => {
      safeSessionRemove('sq_session_manga');
      const curTab = get().activeTab;
      writeHashRoute(curTab);
      set({ activeManga: null, activeMangaChapterId: null });
    },

    toggleFavorite: async (item, kind) => {
      const next = new Set(get().favoriteIds);
      const currentList = get().favoritesList;
      if (next.has(item.id)) {
        next.delete(item.id);
        set({
          favoriteIds: next,
          favoritesList: currentList.filter((f) => f.id !== item.id),
        });
        try {
          await db.favorites.delete(item.id);
        } catch {
          // ignore db error
        }
        void syncFavoriteDelete(item.id);
      } else {
        const entry: FavoriteEntry = { id: item.id, kind, item, addedAt: Date.now() };
        next.add(item.id);
        set({
          favoriteIds: next,
          favoritesList: [entry, ...currentList.filter((f) => f.id !== item.id)],
        });
        try {
          await db.favorites.put(entry);
        } catch {
          // ignore db error
        }
        void syncFavoriteUpsert(entry);
      }
    },

    recordActivity: async (item, kind, opts) => {
      if (!item?.id) return;
      const existing = get().historyEntries.find((entry) => entry.id === item.id);
      const nextEntry = buildActivityEntry(item, kind, existing, opts);
      set((s) => ({
        historyEntries: [nextEntry, ...s.historyEntries.filter((entry) => entry.id !== item.id)],
      }));
      try {
        await db.history.put(nextEntry);
      } catch {
        // ignore db error
      }
      void syncHistoryUpsert(nextEntry);
    },

    removeHistoryItem: async (id) => {
      set((s) => ({
        historyEntries: s.historyEntries.filter((entry) => entry.id !== id),
      }));
      try {
        await db.history.delete(id);
      } catch {
        // ignore db error
      }
      void syncHistoryDelete(id);
    },

    clearHistory: async () => {
      set({ historyEntries: [] });
      try {
        await db.history.clear();
      } catch {
        // ignore db error
      }
      void syncHistoryClear();
    },

    recordDownload: async (entry) => {
      if (!entry?.id) return;
      const fullEntry: DownloadEntry = {
        ...entry,
        downloadedAt: Date.now(),
      };
      set((s) => ({
        downloadEntries: [fullEntry, ...s.downloadEntries.filter((d) => d.id !== fullEntry.id)],
      }));
      try {
        await db.downloads.put(fullEntry);
      } catch {
        // ignore db error
      }
      void syncDownloadUpsert(fullEntry);
    },

    removeDownloadEntry: async (id) => {
      void removeOfflineBlob(id);
      set((s) => ({
        downloadEntries: s.downloadEntries.filter((d) => d.id !== id),
      }));
      try {
        await db.downloads.delete(id);
      } catch {
        // ignore db error
      }
      void syncDownloadDelete(id);
    },

    clearDownloads: async () => {
      set({ downloadEntries: [] });
      try {
        await db.downloads.clear();
      } catch {
        // ignore db error
      }
      void syncDownloadsClear();
    },

    importLibraryBackup: async (payload) => {
      if (!isPlainObject(payload) || hasForbiddenKeys(payload)) {
        throw new Error('Invalid library backup payload.');
      }

      const validateArray = (arr: unknown, label: string): unknown[] => {
        if (arr === undefined) return [];
        if (!Array.isArray(arr)) {
          throw new Error(`Invalid ${label} collection in backup.`);
        }
        if (arr.length > MAX_BACKUP_SECTION_ITEMS) {
          throw new Error(`Backup ${label} exceeds maximum limit of ${MAX_BACKUP_SECTION_ITEMS} items.`);
        }
        return arr;
      };

      const playlistCandidates = validateArray(payload.playlists ?? payload.userPlaylists, 'playlists');
      const favoriteCandidates = validateArray(payload.favorites ?? payload.favoritesList, 'favorites');
      const historyCandidates = validateArray(payload.history ?? payload.historyEntries, 'history');
      const downloadCandidates = validateArray(payload.downloads ?? payload.downloadEntries, 'downloads');

      const now = Date.now();
      const validPlaylists: UserPlaylist[] = [];
      for (const candidate of playlistCandidates) {
        if (!isPlainObject(candidate) || hasForbiddenKeys(candidate)) continue;
        const id = clampString(candidate.id, 160);
        const name = clampString(candidate.name, 80);
        if (!id || !name || !Array.isArray(candidate.tracks)) continue;
        if (candidate.tracks.length > MAX_PLAYLIST_TRACKS) continue;
        const seenTrackIds = new Set<string>();
        const tracks: Track[] = [];
        for (const rawTrack of candidate.tracks) {
          const cleanTrack = sanitizeTrack(rawTrack);
          if (cleanTrack && !seenTrackIds.has(cleanTrack.id)) {
            seenTrackIds.add(cleanTrack.id);
            tracks.push(cleanTrack);
          }
        }
        const description = clampString(candidate.description, 300);
        validPlaylists.push({
          id,
          name,
          ...(description ? { description } : {}),
          tracks,
          createdAt: finiteNumber(candidate.createdAt, now, 0),
          updatedAt: finiteNumber(candidate.updatedAt, now, 0),
        });
      }

      const validFavorites: FavoriteEntry[] = [];
      for (const candidate of favoriteCandidates) {
        if (!isPlainObject(candidate) || hasForbiddenKeys(candidate)) continue;
        const id = clampString(candidate.id, 160);
        const kind = candidate.kind;
        if (!id || typeof kind !== 'string' || !VALID_MEDIA_KINDS.includes(kind as MediaKind)) continue;
        const mediaKind = kind as MediaKind;
        const cleanItem = sanitizeMediaItem(candidate.item, mediaKind);
        if (!cleanItem) continue;
        validFavorites.push({
          id,
          kind: mediaKind,
          item: cleanItem,
          addedAt: finiteNumber(candidate.addedAt, now, 0),
        });
      }

      const validHistory: ActivityEntry[] = [];
      for (const candidate of historyCandidates) {
        if (!isPlainObject(candidate) || hasForbiddenKeys(candidate)) continue;
        const id = clampString(candidate.id, 160);
        const kind = candidate.kind;
        const title = clampString(candidate.title, 200);
        if (!id || !title || typeof kind !== 'string' || !VALID_MEDIA_KINDS.includes(kind as MediaKind)) {
          continue;
        }
        const mediaKind = kind as MediaKind;
        const cleanItem =
          candidate.item !== undefined ? sanitizeMediaItem(candidate.item, mediaKind) : undefined;
        validHistory.push({
          id,
          kind: mediaKind,
          title,
          subtitle: clampString(candidate.subtitle, 240),
          cover: sanitizeSafeUrl(candidate.cover),
          progressSeconds: finiteNumber(candidate.progressSeconds, 0, 0, 86400 * 10),
          durationSeconds: finiteNumber(candidate.durationSeconds, 0, 0, 86400 * 10),
          updatedAt: finiteNumber(candidate.updatedAt, now, 0),
          playCount: Math.floor(finiteNumber(candidate.playCount, 1, 1, 1_000_000)),
          ...(typeof candidate.episodeNumber === 'number' && Number.isFinite(candidate.episodeNumber)
            ? { episodeNumber: Math.max(1, Math.floor(candidate.episodeNumber)) }
            : {}),
          ...(typeof candidate.seasonNumber === 'number' && Number.isFinite(candidate.seasonNumber)
            ? { seasonNumber: Math.max(1, Math.floor(candidate.seasonNumber)) }
            : {}),
          ...(cleanItem ? { item: cleanItem } : {}),
        });
      }

      const validDownloads: DownloadEntry[] = [];
      for (const candidate of downloadCandidates) {
        if (!isPlainObject(candidate) || hasForbiddenKeys(candidate)) continue;
        const id = clampString(candidate.id, 160);
        const kind = candidate.kind;
        const title = clampString(candidate.title, 200);
        const downloadUrl = sanitizeSafeUrl(candidate.downloadUrl);
        if (
          !id ||
          !title ||
          !downloadUrl ||
          typeof kind !== 'string' ||
          !VALID_MEDIA_KINDS.includes(kind as MediaKind)
        ) {
          continue;
        }
        const mediaKind = kind as MediaKind;
        const cleanItem =
          candidate.item !== undefined ? sanitizeMediaItem(candidate.item, mediaKind) : undefined;
        validDownloads.push({
          id,
          kind: mediaKind,
          title,
          subtitle: clampString(candidate.subtitle, 240),
          cover: sanitizeSafeUrl(candidate.cover),
          filename: clampString(candidate.filename, 240) || title,
          downloadUrl,
          source: clampString(candidate.source, 60) || 'local',
          downloadedAt: finiteNumber(candidate.downloadedAt, now, 0),
          ...(cleanItem ? { item: cleanItem } : {}),
        });
      }

      try {
        await Promise.all([
          validPlaylists.length > 0 ? db.playlists.bulkPut(validPlaylists) : Promise.resolve(),
          validFavorites.length > 0 ? db.favorites.bulkPut(validFavorites) : Promise.resolve(),
          validHistory.length > 0 ? db.history.bulkPut(validHistory) : Promise.resolve(),
          validDownloads.length > 0 ? db.downloads.bulkPut(validDownloads) : Promise.resolve(),
        ]);
        const [favs, playlists, history, downloads] = await Promise.all([
          db.favorites.orderBy('addedAt').reverse().toArray(),
          db.playlists.orderBy('updatedAt').reverse().toArray(),
          db.history.orderBy('updatedAt').reverse().toArray(),
          db.downloads.orderBy('downloadedAt').reverse().toArray(),
        ]);
        set((s) => {
          const mergedFavorites = mergeByIdDesc(favs, s.favoritesList, 'addedAt');
          return {
            favoriteIds: new Set(mergedFavorites.map((f) => f.id)),
            favoritesList: mergedFavorites,
            userPlaylists: mergeByIdDesc(playlists, s.userPlaylists, 'updatedAt'),
            historyEntries: mergeByIdDesc(history, s.historyEntries, 'updatedAt'),
            downloadEntries: mergeByIdDesc(downloads, s.downloadEntries, 'downloadedAt'),
          };
        });
      } catch {
        set((s) => {
          const mergedPlaylists = mergeByIdDesc(s.userPlaylists, validPlaylists, 'updatedAt');
          const mergedFavorites = mergeByIdDesc(s.favoritesList, validFavorites, 'addedAt');
          const mergedHistory = mergeByIdDesc(s.historyEntries, validHistory, 'updatedAt');
          const mergedDownloads = mergeByIdDesc(s.downloadEntries, validDownloads, 'downloadedAt');
          return {
            favoriteIds: new Set(mergedFavorites.map((f) => f.id)),
            favoritesList: mergedFavorites,
            userPlaylists: mergedPlaylists,
            historyEntries: mergedHistory,
            downloadEntries: mergedDownloads,
          };
        });
      }

      if (get().cloudUser) {
        void get().syncCloudNow();
      }

      return {
        importedPlaylists: validPlaylists.length,
        importedFavorites: validFavorites.length,
        importedHistory: validHistory.length,
        importedDownloads: validDownloads.length,
      };
    },

    createPlaylist: async (name, initialTracks) => {
      const cleaned = name.trim().slice(0, 60);
      if (!cleaned) return null;
      const rawTracks = Array.isArray(initialTracks)
        ? initialTracks
        : initialTracks
          ? [initialTracks]
          : [];
      const seenIds = new Set<string>();
      const tracks: Track[] = [];
      for (const track of rawTracks) {
        if (track && track.id && !seenIds.has(track.id)) {
          seenIds.add(track.id);
          tracks.push(track);
        }
      }
      const now = Date.now();
      const playlist: UserPlaylist = {
        id: `pl-${now}-${Math.random().toString(36).slice(2, 7)}`,
        name: cleaned,
        tracks,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await db.playlists.put(playlist);
      } catch {
        // persist in memory if IndexedDB unavailable
      }
      set((s) => ({
        userPlaylists: [playlist, ...s.userPlaylists],
      }));
      void syncPlaylistUpsert(playlist);
      return playlist;
    },

    renamePlaylist: async (playlistId, name) => {
      const cleaned = name.trim().slice(0, 60);
      if (!cleaned) return;
      let updated: UserPlaylist | null = null;
      set((s) => ({
        userPlaylists: s.userPlaylists.map((p) => {
          if (p.id !== playlistId) return p;
          updated = { ...p, name: cleaned, updatedAt: Date.now() };
          return updated;
        }),
      }));
      if (!updated) return;
      try {
        await db.playlists.put(updated);
      } catch {
        // ignore db error
      }
      void syncPlaylistUpsert(updated);
    },

    deletePlaylist: async (playlistId) => {
      set((s) => ({
        userPlaylists: s.userPlaylists.filter((p) => p.id !== playlistId),
        activeUserPlaylistId: s.activeUserPlaylistId === playlistId ? null : s.activeUserPlaylistId,
      }));
      try {
        await db.playlists.delete(playlistId);
      } catch {
        // ignore db error
      }
      void syncPlaylistDelete(playlistId);
    },

    addTrackToPlaylist: async (playlistId, track) => {
      let updated: UserPlaylist | null = null;
      set((s) => ({
        userPlaylists: s.userPlaylists.map((p) => {
          if (p.id !== playlistId || p.tracks.some((t) => t.id === track.id)) return p;
          updated = {
            ...p,
            tracks: [...p.tracks, track],
            updatedAt: Date.now(),
          };
          return updated;
        }),
      }));
      if (!updated) return;
      try {
        await db.playlists.put(updated);
      } catch {
        // ignore db error
      }
      void syncPlaylistUpsert(updated);
    },

    removeTrackFromPlaylist: async (playlistId, trackId) => {
      let updated: UserPlaylist | null = null;
      set((s) => ({
        userPlaylists: s.userPlaylists.map((p) => {
          if (p.id !== playlistId) return p;
          updated = {
            ...p,
            tracks: p.tracks.filter((t) => t.id !== trackId),
            updatedAt: Date.now(),
          };
          return updated;
        }),
      }));
      if (!updated) return;
      try {
        await db.playlists.put(updated);
      } catch {
        // ignore db error
      }
      void syncPlaylistUpsert(updated);
    },

    selectUserPlaylist: (playlistId) => set({ activeUserPlaylistId: playlistId }),
    openPlaylistModal: (track = null) => set({ playlistModalOpen: true, playlistModalTrack: track }),
    closePlaylistModal: () => set({ playlistModalOpen: false, playlistModalTrack: null }),

    loadInitialData: async () => {
      try {
        const [favs, playlists, history, downloads] = await Promise.all([
          db.favorites.orderBy('addedAt').reverse().toArray(),
          db.playlists.orderBy('updatedAt').reverse().toArray(),
          db.history.orderBy('updatedAt').reverse().toArray(),
          db.downloads.orderBy('downloadedAt').reverse().toArray(),
        ]);
        set((s) => {
          const mergedFavorites = mergeByIdDesc(favs, s.favoritesList, 'addedAt');
          return {
            favoriteIds: new Set(mergedFavorites.map((f) => f.id)),
            favoritesList: mergedFavorites,
            userPlaylists: mergeByIdDesc(playlists, s.userPlaylists, 'updatedAt'),
            historyEntries: mergeByIdDesc(history, s.historyEntries, 'updatedAt'),
            downloadEntries: mergeByIdDesc(downloads, s.downloadEntries, 'downloadedAt'),
          };
        });
      } catch {
        // ignore db error
      }

      void get().initCloudAuth();

      // Fetch live free catalogs independently with automatic retry so each tab renders reliably
      void fetchJsonWithRetry<{ tracks?: Track[] }>('/api/music/discover').then((musicVal) => {
        if (Array.isArray(musicVal?.tracks) && musicVal.tracks.length > 0) {
          const liveTracks: Track[] = musicVal.tracks;
          const merged = [...liveTracks, ...SEED_TRACKS];
          const firstLive = liveTracks[0];
          const curTrack = get().currentTrack;
          const hasSavedTrack = Boolean(savedMusicState?.track);
          const shouldPromote = !hasSavedTrack && !get().isPlaying && curTrack?.id === SEED_TRACKS[0].id;
          const queueList =
            curTrack && !merged.some((t) => t.id === curTrack.id) ? [curTrack, ...merged] : merged;
          set({
            tracks: merged,
            queue: queueList,
            ...(shouldPromote && firstLive ? { currentTrack: firstLive, duration: firstLive.duration || 200 } : {}),
          });
          const paletteTarget = shouldPromote ? firstLive : curTrack;
          if (paletteTarget?.cover) {
            void extractPaletteFromImage(paletteTarget.cover, paletteTarget.title).then((p) => {
              if (get().currentTrack?.id === paletteTarget.id) {
                set({ activePalette: p });
              }
            });
          }
          get().prefetchTracks(liveTracks.slice(0, 6), 6);
        }
      });

      void fetchJsonWithRetry<WatchHubPayload>('/api/cinema/watch-hub')
        .then((watchHubVal) => {
          if (watchHubVal && typeof watchHubVal === 'object' && Array.isArray(watchHubVal.hero)) {
            set({ watchHub: watchHubVal });
          }
        })
        .finally(() => {
          set({ watchHubLoading: false });
        });

      void fetchJsonWithRetry<{ items?: CinemaItem[] }>('/api/movies/catalog').then((moviesVal) => {
        if (Array.isArray(moviesVal?.items) && moviesVal.items.length > 0) {
          const liveMovies: CinemaItem[] = moviesVal.items;
          const seen = new Set<string>();
          const deduped: CinemaItem[] = [];
          for (const m of [...liveMovies, ...SEED_MOVIES]) {
            const key = m.tmdbId ? `tmdb-${m.tmdbId}` : m.id;
            if (!seen.has(key)) {
              seen.add(key);
              deduped.push(m);
            }
          }
          set({ movies: deduped });
        }
      });

      void fetchJsonWithRetry<{ items?: CinemaItem[] }>('/api/tv/catalog').then((tvVal) => {
        if (Array.isArray(tvVal?.items)) {
          const liveTv: CinemaItem[] = tvVal.items;
          const seen = new Set<string>();
          const deduped: CinemaItem[] = [];
          for (const t of liveTv) {
            const key = t.tmdbId ? `tmdb-${t.tmdbId}` : t.id;
            if (!seen.has(key)) {
              seen.add(key);
              deduped.push(t);
            }
          }
          set({ tvShows: deduped });
        }
      });

      void fetchJsonWithRetry<{ items?: CinemaItem[] }>('/api/anime/catalog').then((animeVal) => {
        if (Array.isArray(animeVal?.items)) {
          set({ anime: animeVal.items });
        }
      });

      void fetchJsonWithRetry<{ items?: GameItem[] }>('/api/games/catalog').then((gamesVal) => {
        if (Array.isArray(gamesVal?.items)) {
          const seen = new Set<string>();
          const deduped: GameItem[] = [];
          for (const g of [...SEED_GAMES, ...gamesVal.items]) {
            if (g && g.id && !seen.has(g.id)) {
              seen.add(g.id);
              deduped.push(g);
            }
          }
          set({ games: deduped });
        }
      });

      void fetchJsonWithRetry<{ items?: MangaItem[] }>('/api/manga/catalog').then((mangaVal) => {
        if (Array.isArray(mangaVal?.items) && mangaVal.items.length > 0) {
          set({ manga: mangaVal.items });
        }
      });

      void get().scanServerLocalMedia();

      // Hydrate Manga deep-link hash when opened without sessionStorage cache
      const hashRoute = readHashRoute();
      if (hashRoute.tab === 'manga' && hashRoute.mangaId && !get().activeManga) {
        fetch(`/api/manga/detail?id=${encodeURIComponent(hashRoute.mangaId)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((data: { manga?: MangaItem; chapters?: any[] } | null) => {
            if (data?.manga && !get().activeManga && get().activeTab === 'manga') {
              const fullManga: MangaItem = Array.isArray(data.chapters)
                ? { ...data.manga, chapters: data.chapters }
                : data.manga;
              get().openManga(fullManga, hashRoute.chapterId ?? undefined);
            }
          })
          .catch(() => {});
      }
    },

    addLocalFiles: (files) => {
      const newAudio: Track[] = [];
      const newVideo: CinemaItem[] = [];
      const newRoms: GameItem[] = [];

      Array.from(files).forEach((file) => {
        const url = URL.createObjectURL(file);
        createdBlobUrls.add(url);
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const base = file.name.replace(/\.[^/.]+$/, '');
        if (['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac'].includes(ext)) {
          newAudio.push({
            id: `drop-audio-${file.name}-${file.size}`,
            title: base,
            artist: 'Local File',
            album: 'Imported Audio',
            cover: '/covers/cover-fallback.svg',
            audioUrl: url,
            duration: 0,
            source: 'local',
          });
        } else if (['mp4', 'webm', 'mkv', 'mov'].includes(ext)) {
          newVideo.push({
            id: `drop-video-${file.name}-${file.size}`,
            kind: 'movie',
            title: base,
            subtitle: `Imported • ${ext.toUpperCase()}`,
            poster: '/covers/cover-fallback.svg',
            genres: ['Local Video'],
            description: `Local video file (${Math.round(file.size / 1024 / 1024)} MB)`,
            streamUrl: url,
            source: 'local',
          });
        } else if (['nes', 'sfc', 'smc', 'gba', 'gb', 'gbc', 'n64', 'z64', 'zip'].includes(ext)) {
          const core = ext === 'nes' ? 'nes' : ext === 'sfc' || ext === 'smc' ? 'snes' : ext === 'n64' || ext === 'z64' ? 'n64' : 'gba';
          newRoms.push({
            id: `drop-rom-${file.name}-${file.size}`,
            title: base,
            genre: 'Retro ROM',
            platform: core.toUpperCase(),
            thumbnail: '/covers/cover-fallback.svg',
            description: `Playable locally in EmulatorJS (${core.toUpperCase()} core)`,
            playMode: 'emulator',
            romUrl: url,
            core,
          });
        }
      });

      set((s) => ({
        localTracks: [...newAudio, ...s.localTracks],
        localVideos: [...newVideo, ...s.localVideos],
        localRoms: [...newRoms, ...s.localRoms],
        tracks: [...newAudio, ...s.tracks],
      }));
    },

    scanServerLocalMedia: async (dir) => {
      try {
        const q = dir ? `?dir=${encodeURIComponent(dir)}` : '';
        const r = await fetch(`/api/local/scan${q}`);
        if (!r.ok) {
          return { ok: false, count: 0, error: `Server returned status ${r.status}` };
        }
        const data = (await r.json()) as { audio?: Track[]; video?: CinemaItem[]; roms?: GameItem[] };
        for (const url of createdBlobUrls) {
          if (url.startsWith('blob:')) {
            URL.revokeObjectURL(url);
          }
        }
        createdBlobUrls.clear();
        const audio = data.audio || [];
        const video = data.video || [];
        const roms = data.roms || [];
        set((s) => ({
          localTracks: audio,
          localVideos: video,
          localRoms: roms,
          tracks: s.tracks.filter((t) => !t.id.startsWith('drop-audio-')),
        }));
        return { ok: true, count: audio.length + video.length + roms.length };
      } catch {
        return { ok: false, count: 0, error: 'Could not reach local SQUARE server.' };
      }
    },
  };
});

export { SEED_ALBUMS, SEED_ARTISTS };