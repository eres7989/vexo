import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  FolderSync,
  Gamepad2,
  Heart,
  HeartOff,
  History,
  ListMusic,
  Music2,
  Palette,
  Play,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Trophy,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { db, type FavoriteEntry } from '../../db/storage';
import { useAppStore } from '../../store/useAppStore';
import type {
  ActivityEntry,
  CinemaItem,
  DownloadEntry,
  GameItem,
  GlassFinish,
  MediaKind,
  MangaItem,
  SeekBarStyle,
  Track,
  UserPlaylist,
  VisualizerStyle,
} from '../../types/media';
import { triggerTrackDownload } from '../../utils/musicDownload';
import { getOfflineBlobUrl } from '../../lib/offlineStorage';
import { MediaImage } from '../glass/MediaImage';

type LibrarySection = 'overview' | 'history' | 'most-played' | 'playlists' | 'downloads' | 'local';
type MediaFilter = 'all' | MediaKind;
type LocalFilter = 'all' | 'audio' | 'video' | 'roms';

interface NoticeState {
  tone: 'success' | 'error' | 'info';
  message: string;
}

const SECTION_TABS: Array<{ id: LibrarySection; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'history', label: 'Recents & History' },
  { id: 'most-played', label: 'Most Played / Watched' },
  { id: 'playlists', label: 'Playlists & Likes' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'local', label: 'Local Media' },
];

const MEDIA_FILTERS: Array<{ id: MediaFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'music', label: 'Music' },
  { id: 'movie', label: 'Movies' },
  { id: 'anime', label: 'Anime' },
  { id: 'game', label: 'Games' },
];

const KIND_META: Record<
  MediaKind,
  { label: string; badgeClass: string; icon: React.FC<{ className?: string }> }
> = {
  music: {
    label: 'Music',
    badgeClass: 'bg-emerald-400/15 text-emerald-200 border-emerald-300/25',
    icon: Music2,
  },
  movie: {
    label: 'Movie',
    badgeClass: 'bg-sky-400/15 text-sky-200 border-sky-300/25',
    icon: Film,
  },
  anime: {
    label: 'Anime',
    badgeClass: 'bg-rose-400/15 text-rose-200 border-rose-300/25',
    icon: Tv,
  },
  game: {
    label: 'Game',
    badgeClass: 'bg-violet-400/15 text-violet-200 border-violet-300/25',
    icon: Gamepad2,
  },
};

function formatRelativeTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return 'Recently';
  const now = Date.now();
  const diffMs = Math.max(0, now - timestamp);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 6) return `${hours}h ago`;

  const date = new Date(timestamp);
  const today = new Date();
  if (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  ) {
    return 'Today';
  }

  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return 'Yesterday';
  }

  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatPlayCount(count: number, kind: MediaKind): string {
  const safe = Math.max(0, Math.floor(count));
  if (kind === 'music') return `${safe} ${safe === 1 ? 'play' : 'plays'}`;
  if (kind === 'game') return `${safe} ${safe === 1 ? 'launch' : 'launches'}`;
  return `${safe} ${safe === 1 ? 'watch' : 'watches'}`;
}

function formatEpisodeBadge(
  seasonNumber?: number,
  episodeNumber?: number,
  entry?: ActivityEntry
): string | null {
  if (entry && entry.kind === 'movie') {
    const c = entry.item as CinemaItem | undefined;
    const episodic =
      c &&
      (c.mediaType === 'tv' ||
        Boolean(c.episodes?.length) ||
        Boolean(c.seasons?.length) ||
        c.season !== undefined);
    if (!episodic) return null;
  }
  if (seasonNumber && episodeNumber) return `S${seasonNumber} • E${episodeNumber}`;
  if (episodeNumber) return `E${episodeNumber}`;
  if (seasonNumber) return `S${seasonNumber}`;
  return null;
}

function readStoredTorrentClawKey(): string {
  try {
    const raw = (localStorage.getItem('sq_torrentclaw_key') || '').trim();
    return /^[\x21-\x7e]{1,256}$/.test(raw) ? raw : '';
  } catch {
    return '';
  }
}

function isSafeDownloadUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'magnet:' ||
      parsed.protocol === 'blob:'
    );
  } catch {
    return false;
  }
}

function getFavoriteMeta(fav: FavoriteEntry): { title: string; subtitle: string; cover: string } {
  if (fav.kind === 'music') {
    const track = fav.item as Track;
    return {
      title: track.title,
      subtitle: track.artist || track.album || 'Music',
      cover: track.cover,
    };
  }
  if (fav.kind === 'game') {
    const game = fav.item as GameItem;
    return {
      title: game.title,
      subtitle: game.genre ? `${game.platform} • ${game.genre}` : game.platform || 'Game',
      cover: game.thumbnail,
    };
  }
  const cinema = fav.item as CinemaItem;
  return {
    title: cinema.title,
    subtitle: cinema.subtitle || cinema.genres?.[0] || (fav.kind === 'anime' ? 'Anime' : 'Movie'),
    cover: cinema.poster || cinema.banner || '',
  };
}

function matchesSearch(query: string, ...fields: Array<string | undefined>): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => (f ? f.toLowerCase().includes(q) : false));
}

function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}

const KindBadge: React.FC<{ kind: MediaKind }> = ({ kind }) => {
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border shrink-0 ${meta.badgeClass}`}
    >
      <Icon className="w-2.5 h-2.5" />
      {meta.label}
    </span>
  );
};

const PlaylistCollage: React.FC<{ playlist: UserPlaylist; className?: string }> = ({
  playlist,
  className = 'w-14 h-14',
}) => {
  const covers = playlist.tracks
    .map((t) => t.cover)
    .filter((c): c is string => Boolean(c))
    .slice(0, 4);

  if (covers.length === 0) {
    return (
      <div
        className={`${className} rounded-[14px] bg-gradient-to-br from-emerald-400/25 via-sky-500/20 to-violet-500/25 border border-white/15 flex items-center justify-center shrink-0`}
      >
        <ListMusic className="w-6 h-6 text-white/80" />
      </div>
    );
  }

  if (covers.length === 1) {
    return (
      <MediaImage
        src={covers[0]}
        alt={playlist.name}
        className={`${className} rounded-[14px] object-cover shrink-0 border border-white/15`}
      />
    );
  }

  return (
    <div
      className={`${className} rounded-[14px] overflow-hidden grid grid-cols-2 grid-rows-2 gap-0.5 bg-white/10 border border-white/15 shrink-0`}
    >
      {[0, 1, 2, 3].map((slot) =>
        covers[slot] ? (
          <MediaImage
            key={`${playlist.id}-cov-${slot}`}
            src={covers[slot]}
            alt={playlist.name}
            className="w-full h-full object-cover"
          />
        ) : (
          <div
            key={`${playlist.id}-empty-${slot}`}
            className="w-full h-full bg-white/5 flex items-center justify-center"
          >
            <Music2 className="w-3 h-3 text-white/30" />
          </div>
        )
      )}
    </div>
  );
};

export const LibraryView: React.FC = () => {
  const {
    favoritesList,
    historyEntries,
    downloadEntries,
    userPlaylists,
    localTracks,
    localVideos,
    localRoms,
    glassFinish,
    seekBarStyle,
    visualizerStyle,
    playTrack,
    setPlayerOpen,
    openCinema,
    openGame,
    openManga,
    toggleFavorite,
    selectUserPlaylist,
    openPlaylistModal,
    setTab,
    removeHistoryItem,
    clearHistory,
    removeDownloadEntry,
    clearDownloads,
    importLibraryBackup,
    addLocalFiles,
    scanServerLocalMedia,
    setSettingsOpen,
    setGlassFinish,
    setSeekBarStyle,
    setVisualizerStyle,
    cloudUser,
    cloudSyncing,
    syncCloudNow,
  } = useAppStore();

  const [activeSection, setActiveSection] = useState<LibrarySection>(() => {
    try {
      const pending = sessionStorage.getItem('vexo_library_section');
      if (pending === 'downloads') {
        sessionStorage.removeItem('vexo_library_section');
        return 'downloads';
      }
    } catch {
      // ignore
    }
    return 'overview';
  });

  useEffect(() => {
    const onOpenDownloads = () => {
      try {
        sessionStorage.removeItem('vexo_library_section');
      } catch {
        // ignore
      }
      setActiveSection('downloads');
    };
    window.addEventListener('vexo:open-downloads', onOpenDownloads);
    return () => window.removeEventListener('vexo:open-downloads', onOpenDownloads);
  }, []);
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [localFilter, setLocalFilter] = useState<LocalFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [customDir, setCustomDir] = useState('');
  const [scanningLocal, setScanningLocal] = useState(false);
  const [localDragActive, setLocalDragActive] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [confirmClearDownloads, setConfirmClearDownloads] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setConfirmClearHistory(false);
    setConfirmClearDownloads(false);
  }, [activeSection]);

  const totalLocalCount = localTracks.length + localVideos.length + localRoms.length;

  const launchEntry = (
    kind: MediaKind,
    item: Track | CinemaItem | GameItem | MangaItem | undefined,
    opts?: { seasonNumber?: number; episodeNumber?: number; musicQueue?: Track[] }
  ) => {
    if (!item) {
      if (kind === 'music') setTab('music');
      else if (kind === 'movie') setTab('cinema');
      else if (kind === 'anime') setTab('anime');
      else setTab('games');
      return;
    }
    if (kind === 'music') {
      void playTrack(item as Track, opts?.musicQueue);
      setPlayerOpen(true);
    } else if (kind === 'game') {
      openGame(item as GameItem);
    } else if (item && 'chapters' in item) {
      openManga(item as MangaItem);
    } else {
      openCinema(item as CinemaItem, opts?.episodeNumber, opts?.seasonNumber);
    }
  };

  const openCloudMangaEntry = async (entry: DownloadEntry) => {
    const chapterId = entry.id.replace(/^manga-/i, '').replace(/-(?:cloud|offline)$/i, '');
    if (entry.item && ('chapters' in entry.item || entry.id.startsWith('manga-'))) {
      openManga(entry.item as MangaItem, chapterId || undefined);
      return;
    }
    const baseTitle = entry.title.split(' — ')[0].trim();
    if (baseTitle) {
      try {
        const res = await fetch(`/api/manga/catalog?q=${encodeURIComponent(baseTitle)}`);
        if (res.ok) {
          const data = (await res.json()) as { items?: MangaItem[] };
          const items = data.items || [];
          const match =
            items.find((m) => m.title.trim().toLowerCase() === baseTitle.toLowerCase()) ||
            items[0];
          if (match) {
            openManga(match, chapterId || undefined);
            return;
          }
        }
      } catch {
        // fallback below
      }
    }
    setNotice({ tone: 'info', message: `Opening Manga tab for "${baseTitle || entry.title}"...` });
    setTab('manga');
  };

  const handleOpenPlaylist = (playlistId: string) => {
    selectUserPlaylist(playlistId);
    setTab('music');
  };

  const handlePlayAllPlaylist = (playlist: UserPlaylist) => {
    if (playlist.tracks.length === 0) {
      handleOpenPlaylist(playlist.id);
      return;
    }
    void playTrack(playlist.tracks[0], playlist.tracks);
    setPlayerOpen(true);
  };

  const handleExportBackup = async () => {
    try {
      const [dbPlaylists, dbFavorites, dbHistory, dbDownloads] = await Promise.all([
        db.playlists.orderBy('updatedAt').reverse().toArray().catch(() => []),
        db.favorites.orderBy('addedAt').reverse().toArray().catch(() => []),
        db.history.orderBy('updatedAt').reverse().toArray().catch(() => []),
        db.downloads.orderBy('downloadedAt').reverse().toArray().catch(() => []),
      ]);

      const payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        playlists: dbPlaylists.length > 0 ? dbPlaylists : userPlaylists,
        favorites: dbFavorites.length > 0 ? dbFavorites : favoritesList,
        history: dbHistory.length > 0 ? dbHistory : historyEntries,
        downloads: dbDownloads.length > 0 ? dbDownloads : downloadEntries,
      };

      const dateTag = new Date().toISOString().slice(0, 10);
      downloadJsonFile(`square-library-backup-${dateTag}.json`, payload);
      setNotice({
        tone: 'success',
        message: `Exported backup (${payload.playlists.length} playlists, ${payload.favorites.length} favorites, ${payload.history.length} history, ${payload.downloads.length} downloads).`,
      });
    } catch {
      setNotice({
        tone: 'error',
        message: 'Could not export your library backup.',
      });
    }
  };

  const handleImportBackup = async (file: File) => {
    try {
      const rawText = await file.text();
      const parsed: unknown = JSON.parse(rawText);
      const summary = await importLibraryBackup(parsed);
      setNotice({
        tone: 'success',
        message: `Imported ${summary.importedPlaylists} playlists, ${summary.importedFavorites} favorites, ${summary.importedHistory} history, ${summary.importedDownloads} downloads.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Invalid backup JSON file.',
      });
    }
  };

  const handleRedownload = async (entry: DownloadEntry) => {
    if (entry.kind === 'music' && entry.item && 'audioUrl' in entry.item) {
      const started = triggerTrackDownload(entry.item as Track);
      if (started) {
        setNotice({ tone: 'info', message: `Downloading "${entry.title}"...` });
        return;
      }
    }

    const rawUrl = (entry.downloadUrl || '').trim();
    const url = /^https:\/\/anondrop\.net\//i.test(rawUrl)
      ? `/api/cloud/download?url=${encodeURIComponent(rawUrl)}&filename=${encodeURIComponent(entry.filename || 'vexo-file')}`
      : rawUrl;
    if (!isSafeDownloadUrl(url)) {
      setNotice({ tone: 'error', message: 'Cannot re-download: invalid or unsupported URL.' });
      return;
    }

    if (url.startsWith('/api/cinema/torrent-file')) {
      try {
        const headers: Record<string, string> = {};
        const key = readStoredTorrentClawKey();
        if (key) headers['X-TorrentClaw-Key'] = key;
        const res = await fetch(url, { headers });
        if (!res.ok) {
          let errMsg = `Re-download failed (${res.status})`;
          try {
            const payload = (await res.json()) as { error?: string };
            if (payload.error) errMsg = payload.error;
          } catch {
            // ignore non-json error
          }
          setNotice({ tone: 'error', message: errMsg });
          return;
        }
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = entry.filename || 'release.torrent';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        window.setTimeout(() => {
          a.remove();
          URL.revokeObjectURL(blobUrl);
        }, 1000);
        setNotice({ tone: 'success', message: `Downloaded "${entry.title}".` });
      } catch {
        setNotice({ tone: 'error', message: 'Could not re-download .torrent file.' });
      }
      return;
    }

    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener noreferrer';
    if (url.startsWith('/') || url.startsWith('blob:')) {
      if (entry.filename) a.download = entry.filename;
    } else if (!/^magnet:/i.test(url)) {
      a.target = '_blank';
      if (entry.filename) a.download = entry.filename;
    }
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => a.remove(), 500);
    setNotice({ tone: 'info', message: `Triggered download for "${entry.title}".` });
  };

  const handleScanLocal = async () => {
    setScanningLocal(true);
    try {
      const result = await scanServerLocalMedia(customDir.trim() || undefined);
      if (result.ok) {
        setNotice({
          tone: 'success',
          message: `Scanned PC folders: found ${result.count} local media ${result.count === 1 ? 'file' : 'files'}.`,
        });
      } else {
        setNotice({
          tone: 'error',
          message: result.error || 'Local folder scan failed.',
        });
      }
    } finally {
      setScanningLocal(false);
    }
  };

  const sortedHistory = useMemo(
    () => [...historyEntries].sort((a, b) => b.updatedAt - a.updatedAt),
    [historyEntries]
  );

  const filteredHistory = useMemo(
    () =>
      sortedHistory.filter(
        (entry) =>
          (mediaFilter === 'all' || entry.kind === mediaFilter) &&
          matchesSearch(searchQuery, entry.title, entry.subtitle, KIND_META[entry.kind].label)
      ),
    [sortedHistory, mediaFilter, searchQuery]
  );

  const mostPlayedAll = useMemo(
    () =>
      [...historyEntries]
        .filter((e) => (e.playCount || 0) > 0)
        .sort((a, b) => b.playCount - a.playCount || b.updatedAt - a.updatedAt),
    [historyEntries]
  );

  const filteredMostPlayed = useMemo(
    () =>
      mostPlayedAll.filter(
        (entry) =>
          (mediaFilter === 'all' || entry.kind === mediaFilter) &&
          matchesSearch(searchQuery, entry.title, entry.subtitle, KIND_META[entry.kind].label)
      ),
    [mostPlayedAll, mediaFilter, searchQuery]
  );

  const filteredPlaylists = useMemo(
    () =>
      userPlaylists.filter((pl) =>
        matchesSearch(
          searchQuery,
          pl.name,
          pl.description,
          ...pl.tracks.slice(0, 12).map((t) => `${t.title} ${t.artist}`)
        )
      ),
    [userPlaylists, searchQuery]
  );

  const filteredFavorites = useMemo(
    () =>
      favoritesList.filter((fav) => {
        if (mediaFilter !== 'all' && fav.kind !== mediaFilter) return false;
        const meta = getFavoriteMeta(fav);
        return matchesSearch(searchQuery, meta.title, meta.subtitle, KIND_META[fav.kind].label);
      }),
    [favoritesList, mediaFilter, searchQuery]
  );

  const likedMusicTracks = useMemo(
    () =>
      favoritesList
        .filter((fav) => fav.kind === 'music')
        .map((fav) => fav.item as Track),
    [favoritesList]
  );

  const filteredDownloads = useMemo(
    () =>
      [...downloadEntries]
        .sort((a, b) => b.downloadedAt - a.downloadedAt)
        .filter(
          (entry) =>
            (mediaFilter === 'all' || entry.kind === mediaFilter) &&
            matchesSearch(searchQuery, entry.title, entry.subtitle, entry.filename, entry.source)
        ),
    [downloadEntries, mediaFilter, searchQuery]
  );

  const filteredLocalTracks = useMemo(
    () =>
      localTracks.filter((t) =>
        matchesSearch(searchQuery, t.title, t.artist, t.album, t.genre)
      ),
    [localTracks, searchQuery]
  );

  const filteredLocalVideos = useMemo(
    () =>
      localVideos.filter((v) =>
        matchesSearch(searchQuery, v.title, v.subtitle, ...v.genres)
      ),
    [localVideos, searchQuery]
  );

  const filteredLocalRoms = useMemo(
    () =>
      localRoms.filter((r) =>
        matchesSearch(searchQuery, r.title, r.platform, r.genre)
      ),
    [localRoms, searchQuery]
  );

  const topPlayedItem = mostPlayedAll[0];

  const kpiCards: Array<{
    section: LibrarySection;
    label: string;
    value: number;
    sublabel: string;
    icon: React.FC<{ className?: string }>;
    accentClass: string;
  }> = [
    {
      section: 'history',
      label: 'Recents & History',
      value: historyEntries.length,
      sublabel: sortedHistory[0] ? `Last: ${sortedHistory[0].title}` : 'No recent activity',
      icon: History,
      accentClass: 'text-sky-300',
    },
    {
      section: 'most-played',
      label: 'Most Played',
      value: mostPlayedAll.length,
      sublabel: topPlayedItem ? `Top: ${topPlayedItem.title}` : 'Play or watch to rank',
      icon: Trophy,
      accentClass: 'text-emerald-300',
    },
    {
      section: 'playlists',
      label: 'Playlists & Likes',
      value: userPlaylists.length + favoritesList.length,
      sublabel: `${userPlaylists.length} playlists • ${favoritesList.length} likes`,
      icon: Heart,
      accentClass: 'text-rose-300',
    },
    {
      section: 'downloads',
      label: 'Downloads',
      value: downloadEntries.length,
      sublabel:
        downloadEntries.length > 0
          ? `Latest: ${downloadEntries[0].title}`
          : 'Tracks & torrent releases',
      icon: Download,
      accentClass: 'text-amber-300',
    },
    {
      section: 'local',
      label: 'Local Files',
      value: totalLocalCount,
      sublabel: `${localTracks.length} audio • ${localVideos.length} video • ${localRoms.length} ROMs`,
      icon: FolderOpen,
      accentClass: 'text-violet-300',
    },
  ];

  const renderSectionTabCount = (section: LibrarySection): string | null => {
    if (section === 'local') return `${totalLocalCount}`;
    if (section === 'history' && historyEntries.length > 0) return `${historyEntries.length}`;
    if (section === 'most-played' && mostPlayedAll.length > 0) return `${mostPlayedAll.length}`;
    if (section === 'downloads' && downloadEntries.length > 0) return `${downloadEntries.length}`;
    return null;
  };

  const renderHistoryCard = (entry: ActivityEntry, compact = false) => {
    const epBadge = formatEpisodeBadge(entry.seasonNumber, entry.episodeNumber, entry);
    return (
      <div
        key={entry.id}
        className="liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3 min-w-0 group hover:bg-white/15 transition"
      >
        <button
          type="button"
          onClick={() =>
            launchEntry(entry.kind, entry.item, {
              seasonNumber: entry.seasonNumber,
              episodeNumber: entry.episodeNumber,
            })
          }
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          <div className="relative w-12 h-12 sm:w-14 sm:h-14 rounded-[14px] overflow-hidden shrink-0 border border-white/15 bg-white/5">
            <MediaImage
              src={entry.cover}
              alt={entry.title}
              className="w-full h-full object-cover"
            />
            <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
              <Play className="w-4 h-4 text-white fill-current" />
            </span>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <KindBadge kind={entry.kind} />
              {epBadge && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/15 text-white/90 shrink-0">
                  {epBadge}
                </span>
              )}
              <span className="text-[11px] text-white/55 inline-flex items-center gap-1 shrink-0">
                <Clock className="w-3 h-3" />
                {formatRelativeTime(entry.updatedAt)}
              </span>
            </div>

            <p className="text-sm font-bold text-white truncate">{entry.title}</p>
            <p className="text-xs text-white/60 truncate">
              {entry.subtitle || KIND_META[entry.kind].label}
              {!compact && entry.playCount > 0
                ? ` • ${formatPlayCount(entry.playCount, entry.kind)}`
                : ''}
            </p>
          </div>
        </button>

        {!compact && (
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full bg-white/10 text-[11px] font-semibold text-white/80">
              {formatPlayCount(entry.playCount, entry.kind)}
            </span>
            <button
              type="button"
              onClick={() => void removeHistoryItem(entry.id)}
              aria-label={`Remove ${entry.title} from history`}
              title="Remove from history"
              className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-white/10 hover:bg-rose-500/25 text-white/70 hover:text-rose-200 flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderMostPlayedCard = (entry: ActivityEntry, rank: number, compact = false) => {
    const epBadge = formatEpisodeBadge(entry.seasonNumber, entry.episodeNumber, entry);
    const rankClass =
      rank === 1
        ? 'bg-emerald-400/25 text-emerald-200 border-emerald-300/45 shadow-[0_0_18px_rgba(52,211,153,0.22)]'
        : rank === 2
          ? 'bg-sky-400/20 text-sky-200 border-sky-300/35'
          : rank === 3
            ? 'bg-amber-400/20 text-amber-200 border-amber-300/35'
            : 'bg-white/10 text-white/80 border-white/15';

    return (
      <div
        key={`${entry.id}-rank`}
        className={`liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3 min-w-0 group hover:bg-white/15 transition ${
          rank <= 3 ? 'border-white/25' : ''
        }`}
      >
        <span
          className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full border flex items-center justify-center text-xs font-extrabold shrink-0 ${rankClass}`}
        >
          #{rank}
        </span>

        <button
          type="button"
          onClick={() =>
            launchEntry(entry.kind, entry.item, {
              seasonNumber: entry.seasonNumber,
              episodeNumber: entry.episodeNumber,
            })
          }
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          <div className="relative w-12 h-12 rounded-[14px] overflow-hidden shrink-0 border border-white/15 bg-white/5">
            <MediaImage
              src={entry.cover}
              alt={entry.title}
              className="w-full h-full object-cover"
            />
            <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
              <Play className="w-4 h-4 text-white fill-current" />
            </span>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <KindBadge kind={entry.kind} />
              {epBadge && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/15 text-white/90">
                  {epBadge}
                </span>
              )}
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-400/15 text-emerald-200 border border-emerald-300/25">
                {formatPlayCount(entry.playCount, entry.kind)}
              </span>
            </div>
            <p className="text-sm font-bold text-white truncate">{entry.title}</p>
            <p className="text-xs text-white/60 truncate">
              {entry.subtitle || KIND_META[entry.kind].label}
              {!compact ? ` • ${formatRelativeTime(entry.updatedAt)}` : ''}
            </p>
          </div>
        </button>

        {!compact && (
          <button
            type="button"
            onClick={() =>
              launchEntry(entry.kind, entry.item, {
                seasonNumber: entry.seasonNumber,
                episodeNumber: entry.episodeNumber,
              })
            }
            className="liquid-pill px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1.5 hover:bg-white/20 transition cursor-pointer shrink-0"
          >
            <Play className="w-3 h-3 fill-current" />
            <span className="hidden sm:inline">
              {entry.kind === 'music' ? 'Play' : entry.kind === 'game' ? 'Launch' : 'Watch'}
            </span>
          </button>
        )}
      </div>
    );
  };

  const renderPlaylistCard = (playlist: UserPlaylist) => (
    <div
      key={playlist.id}
      className="liquid-glass glass-sheen rounded-[22px] p-3.5 flex items-center gap-3.5 min-w-0 hover:bg-white/15 transition group"
    >
      <button
        type="button"
        onClick={() => handleOpenPlaylist(playlist.id)}
        className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer"
      >
        <PlaylistCollage playlist={playlist} className="w-14 h-14 sm:w-16 sm:h-16" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-bold text-white truncate">{playlist.name}</p>
          <p className="text-xs text-white/65 truncate">
            {playlist.tracks.length} {playlist.tracks.length === 1 ? 'track' : 'tracks'}
            {playlist.description ? ` • ${playlist.description}` : ''}
          </p>
          <p className="text-[11px] text-white/45">
            Updated {formatRelativeTime(playlist.updatedAt)}
          </p>
        </div>
      </button>

      <button
        type="button"
        onClick={() => handlePlayAllPlaylist(playlist)}
        aria-label={`Play all tracks in ${playlist.name}`}
        className="liquid-pill px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1.5 hover:bg-white/20 transition cursor-pointer shrink-0"
      >
        <Play className="w-3 h-3 fill-current text-emerald-300" />
        <span>Play All</span>
      </button>
    </div>
  );

  const renderFavoriteCard = (fav: FavoriteEntry) => {
    const meta = getFavoriteMeta(fav);
    return (
      <div
        key={fav.id}
        className="liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3 min-w-0 hover:bg-white/15 transition group"
      >
        <button
          type="button"
          onClick={() =>
            launchEntry(fav.kind, fav.item, {
              musicQueue: fav.kind === 'music' ? likedMusicTracks : undefined,
            })
          }
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          <div className="relative w-12 h-12 rounded-[14px] overflow-hidden shrink-0 border border-white/15 bg-white/5">
            <MediaImage src={meta.cover} alt={meta.title} className="w-full h-full object-cover" />
            <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
              <Play className="w-4 h-4 text-white fill-current" />
            </span>
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5">
              <KindBadge kind={fav.kind} />
              <span className="text-[11px] text-white/45 truncate">
                {formatRelativeTime(fav.addedAt)}
              </span>
            </div>
            <p className="text-sm font-bold text-white truncate">{meta.title}</p>
            <p className="text-xs text-white/60 truncate">{meta.subtitle}</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => void toggleFavorite(fav.item, fav.kind)}
          aria-label={`Remove ${meta.title} from favorites`}
          title="Unfavorite"
          className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-white/10 hover:bg-rose-500/25 text-rose-300 flex items-center justify-center transition cursor-pointer shrink-0"
        >
          <HeartOff className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  const renderDownloadCard = (entry: DownloadEntry, compact = false) => (
    <div
      key={entry.id}
      className="liquid-glass glass-sheen rounded-[20px] p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 min-w-0 hover:bg-white/15 transition"
    >
      <button
        type="button"
        onClick={async () => {
          if (entry.id.startsWith('manga-')) {
            void openCloudMangaEntry(entry);
            return;
          }
          if (entry.source === 'offline') {
            const blobUrl = await getOfflineBlobUrl(entry.id);
            if (blobUrl && entry.kind === 'music' && entry.item) {
              const offlineTrack = { ...(entry.item as Track), audioUrl: blobUrl };
              void playTrack(offlineTrack, [offlineTrack]);
              setPlayerOpen(true);
              return;
            }
            if (blobUrl) {
              const a = document.createElement('a');
              a.href = blobUrl;
              a.download = entry.filename;
              a.click();
              return;
            }
          }
          // Cloud entries: open & play/read in-app when item metadata exists;
          // for cloud music without inline stream, play via /api/cloud/download?inline=1
          if (entry.source === 'cloud' || entry.source === 'anondrop-cloud') {
            const rawUrl = (entry.downloadUrl || '').trim();
            if (entry.kind === 'music' && entry.item && /^https:\/\/anondrop\.net\//i.test(rawUrl)) {
              const cloudAudioUrl = `/api/cloud/download?url=${encodeURIComponent(rawUrl)}&filename=${encodeURIComponent(entry.filename || 'audio.mp3')}&inline=1`;
              const cloudTrack = { ...(entry.item as Track), audioUrl: cloudAudioUrl };
              void playTrack(cloudTrack, [cloudTrack]);
              setPlayerOpen(true);
              return;
            }
            if (entry.item) {
              launchEntry(entry.kind, entry.item);
              return;
            }
            void handleRedownload(entry);
            return;
          }
          if (entry.item) launchEntry(entry.kind, entry.item);
          else handleRedownload(entry);
        }}
        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
      >
        <div className="w-12 h-12 rounded-[14px] overflow-hidden shrink-0 border border-white/15 bg-white/5">
          <MediaImage src={entry.cover} alt={entry.title} className="w-full h-full object-cover" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <KindBadge kind={entry.kind} />
            <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-white/10 text-white/75 shrink-0">
              {entry.source === 'anondrop-cloud' || entry.source === 'cloud' ? 'Cloud' : (entry.source || 'File')}
            </span>
            <span className="text-[11px] text-white/50 shrink-0">
              {formatRelativeTime(entry.downloadedAt)}
            </span>
          </div>
          <p className="text-sm font-bold text-white truncate">{entry.title}</p>
          <p className="text-xs text-white/60 truncate">
            {entry.subtitle || entry.filename}
          </p>
        </div>
      </button>

      <div className="flex items-center gap-1.5 shrink-0 ml-auto">
        {entry.item && (
          <button
            type="button"
            onClick={() => launchEntry(entry.kind, entry.item)}
            className="liquid-pill px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1 hover:bg-white/20 transition cursor-pointer"
          >
            <Play className="w-3 h-3 fill-current text-emerald-300" />
            {!compact && <span>Play</span>}
          </button>
        )}
        <button
          type="button"
          onClick={() => handleRedownload(entry)}
          aria-label={`Re-download ${entry.title}`}
          title="Re-download"
          className="liquid-pill px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1 hover:bg-white/20 transition cursor-pointer"
        >
          {entry.downloadUrl.startsWith('magnet:') ? (
            <ExternalLink className="w-3 h-3 text-sky-300" />
          ) : (
            <Download className="w-3 h-3 text-sky-300" />
          )}
          {!compact && <span>Re-download</span>}
        </button>
        {!compact && (
          <button
            type="button"
            onClick={() => void removeDownloadEntry(entry.id)}
            aria-label={`Remove ${entry.title} from downloads`}
            title="Remove download record"
            className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-white/10 hover:bg-rose-500/25 text-white/70 hover:text-rose-200 flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );

  const renderLocalScannerPanel = (compact = false) => (
    <section className="liquid-glass glass-sheen rounded-[26px] p-4 sm:p-5 space-y-3.5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FolderOpen className="w-4 h-4 text-violet-300 shrink-0" />
          <h3 className="text-sm font-bold text-white truncate">
            Local Media Scanner ({totalLocalCount})
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleScanLocal()}
            disabled={scanningLocal}
            className="liquid-pill px-3.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold flex items-center gap-1.5 text-white hover:bg-white/20 transition cursor-pointer disabled:opacity-60"
          >
            <FolderSync className={`w-3.5 h-3.5 text-sky-300 ${scanningLocal ? 'animate-spin' : ''}`} />
            {scanningLocal ? 'Scanning...' : 'Scan PC Folders'}
          </button>
          {compact && (
            <button
              type="button"
              onClick={() => setActiveSection('local')}
              className="text-xs font-semibold text-white/75 hover:text-white transition cursor-pointer min-h-[38px] sm:min-h-0 inline-flex items-center"
            >
              View all →
            </button>
          )}
        </div>
      </div>

      <input
        type="text"
        value={customDir}
        onChange={(e) => setCustomDir(e.target.value)}
        placeholder="Optional folder path inside Music / Videos / Downloads..."
        aria-label="Optional local folder path"
        className="w-full bg-white/10 border border-white/15 rounded-full px-4 py-2 text-xs text-white outline-none placeholder:text-white/45 focus:border-white/35 transition"
      />

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setLocalDragActive(true);
        }}
        onDragLeave={() => setLocalDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setLocalDragActive(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            addLocalFiles(e.dataTransfer.files);
            setNotice({
              tone: 'success',
              message: `Added ${e.dataTransfer.files.length} local ${e.dataTransfer.files.length === 1 ? 'file' : 'files'}.`,
            });
          }
        }}
        className={`border border-dashed rounded-[20px] p-4 sm:p-5 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition text-center ${
          localDragActive
            ? 'border-emerald-300 bg-emerald-400/10'
            : 'border-white/25 hover:bg-white/5'
        }`}
      >
        <Upload className="w-5 h-5 text-white/80" />
        <span className="text-xs font-semibold text-white">
          Import MP3 / FLAC / MP4 / MKV / Retro ROMs
        </span>
        <span className="text-[11px] text-white/55">
          Drag & drop or browse files for instant zero-upload playback
        </span>
        <input
          type="file"
          multiple
          accept="audio/*,video/*,.nes,.sfc,.smc,.gba,.gb,.gbc,.n64,.z64,.zip"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              const count = e.target.files.length;
              addLocalFiles(e.target.files);
              setNotice({
                tone: 'success',
                message: `Imported ${count} local ${count === 1 ? 'file' : 'files'}.`,
              });
            }
            e.currentTarget.value = '';
          }}
          className="hidden"
        />
      </label>
    </section>
  );

  return (
    <div className="space-y-5 pb-8 pt-2 min-w-0">
      {/* 1. Header & Backup / Create Actions */}
      <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-emerald-300/90 mb-1">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Personal Media Vault</span>
          </div>
          <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-white">
            Your Library
          </h1>
          <p className="text-xs sm:text-sm text-white/65 mt-1 max-w-2xl">
            Recents, most played & watched, downloads, playlists & saved favorites across Music,
            Movies, Anime & Games
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => (cloudUser ? void syncCloudNow() : setSettingsOpen(true))}
            className="liquid-pill px-3.5 py-2 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1.5 hover:bg-white/20 transition cursor-pointer"
          >
            <Cloud className={`w-3.5 h-3.5 ${cloudUser ? 'text-emerald-400' : 'text-white/70'} ${cloudSyncing ? 'animate-pulse' : ''}`} />
            <span>
              {cloudUser
                ? cloudSyncing
                  ? 'Syncing...'
                  : 'Cloud Synced'
                : 'Cloud Sync'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => openPlaylistModal(null)}
            className="liquid-active-pill rounded-full px-3.5 py-2 min-h-[38px] sm:min-h-0 text-xs font-bold text-white flex items-center gap-1.5 hover:brightness-110 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-emerald-300" />
            <span>+ Playlist / Spotify</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportBackup()}
            className="liquid-pill px-3.5 py-2 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1.5 hover:bg-white/20 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-sky-300" />
            <span>Export Backup</span>
          </button>

          <button
            type="button"
            onClick={() => backupInputRef.current?.click()}
            className="liquid-pill px-3.5 py-2 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1.5 hover:bg-white/20 transition cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-violet-300" />
            <span>Import Backup</span>
          </button>
          <input
            ref={backupInputRef}
            type="file"
            accept=".json,application/json"
            aria-label="Import library backup JSON"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleImportBackup(file);
              }
              e.currentTarget.value = '';
            }}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="liquid-pill px-3.5 py-2 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1.5 hover:bg-white/20 transition cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-white/80" />
            <span>Settings</span>
          </button>
        </div>
      </header>

      {/* Inline Status / Backup Notification */}
      {notice && (
        <div
          role="status"
          className={`liquid-glass rounded-[18px] px-4 py-2.5 flex items-center justify-between gap-3 text-xs font-medium ${
            notice.tone === 'error'
              ? 'border-rose-400/40 text-rose-100 bg-rose-500/15'
              : notice.tone === 'success'
                ? 'border-emerald-400/40 text-emerald-100 bg-emerald-500/15'
                : 'border-sky-400/40 text-sky-100 bg-sky-500/15'
          }`}
        >
          <span className="min-w-0 truncate">{notice.message}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
            className="w-9 h-9 sm:w-6 sm:h-6 rounded-full hover:bg-white/15 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 2. Stats Summary Cards (5 clickable Liquid Glass KPI cards) */}
      <section aria-label="Library summary statistics" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {kpiCards.map((card, index) => {
          const Icon = card.icon;
          const isActive = activeSection === card.section;
          return (
            <button
              key={card.section}
              type="button"
              onClick={() => setActiveSection(card.section)}
              className={`liquid-glass glass-sheen rounded-[22px] p-4 text-left transition cursor-pointer min-w-0 ${
                index === kpiCards.length - 1 ? 'col-span-2 sm:col-span-1' : ''
              } ${
                isActive
                  ? 'ring-2 ring-white/45 bg-white/15'
                  : 'hover:bg-white/12'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[11px] font-semibold text-white/70 truncate">
                  {card.label}
                </span>
                <span className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                  <Icon className={`w-3.5 h-3.5 ${card.accentClass}`} />
                </span>
              </div>
              <p className="text-2xl font-extrabold tracking-tight text-white">
                {card.value}
              </p>
              <p className="text-[11px] text-white/55 truncate mt-1">{card.sublabel}</p>
            </button>
          );
        })}
      </section>

      {/* 3. Section Tabs + Global Media-Type Filter Strip + In-Library Quick Search */}
      <section className="liquid-glass glass-sheen rounded-[24px] p-3.5 sm:p-4 space-y-3 min-w-0">
        <div
          role="tablist"
          aria-label="Library sections"
          className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar items-center gap-2"
        >
          {SECTION_TABS.map((tab) => {
            const isActive = activeSection === tab.id;
            const countBadge = renderSectionTabCount(tab.id);
            const label =
              tab.id === 'local' ? `Local Media (${totalLocalCount})` : tab.label;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                className={`rounded-full px-3.5 py-1.5 min-h-[40px] sm:min-h-0 shrink-0 whitespace-nowrap text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                  isActive
                    ? 'liquid-active-pill text-white'
                    : 'bg-white/8 text-white/70 hover:text-white hover:bg-white/15 border border-white/10'
                }`}
              >
                <span>{label}</span>
                {tab.id !== 'local' && countBadge && (
                  <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px] font-bold text-white/90">
                    {countBadge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1 border-t border-white/10">
          {activeSection === 'local' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${totalLocalCount})` },
                  { id: 'audio', label: `Audio (${localTracks.length})` },
                  { id: 'video', label: `Video (${localVideos.length})` },
                  { id: 'roms', label: `ROMs (${localRoms.length})` },
                ] as Array<{ id: LocalFilter; label: string }>
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setLocalFilter(pill.id)}
                  className={`rounded-full px-3 py-1 min-h-[38px] sm:min-h-0 text-xs font-semibold transition cursor-pointer ${
                    localFilter === pill.id
                      ? 'liquid-active-pill text-white'
                      : 'bg-white/8 text-white/70 hover:text-white hover:bg-white/15'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Filter by media type">
              {MEDIA_FILTERS.map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setMediaFilter(pill.id)}
                  className={`rounded-full px-3 py-1 min-h-[38px] sm:min-h-0 text-xs font-semibold transition cursor-pointer ${
                    mediaFilter === pill.id
                      ? 'liquid-active-pill text-white'
                      : 'bg-white/8 text-white/70 hover:text-white hover:bg-white/15'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          )}

          <div className="relative w-full md:w-72 shrink-0">
            <Search className="w-3.5 h-3.5 text-white/50 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeSection === 'local'
                  ? 'Filter local files...'
                  : 'Search library items...'
              }
              aria-label="Filter active library section"
              className="w-full bg-white/10 border border-white/15 rounded-full pl-9 pr-9 sm:pr-8 py-2 sm:py-1.5 text-xs text-white outline-none placeholder:text-white/45 focus:border-white/35 transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear library search"
                className="w-8 h-8 sm:w-auto sm:h-auto flex items-center justify-center absolute right-1 sm:right-2.5 top-1/2 -translate-y-1/2 text-white/55 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 4. Active Section Body */}
      {activeSection === 'overview' && (
        <div className="space-y-6 min-w-0">
          {/* Jump Back In (Recently Played & Watched) */}
          <section className="space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-sky-300" />
                Jump Back In
                <span className="text-xs font-semibold text-white/50">
                  ({filteredHistory.length})
                </span>
              </h2>
              {filteredHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveSection('history')}
                  className="text-xs font-semibold text-white/75 hover:text-white transition cursor-pointer min-h-[38px] sm:min-h-0 inline-flex items-center"
                >
                  View all →
                </button>
              )}
            </div>

            {filteredHistory.length === 0 ? (
              <div className="liquid-glass rounded-[22px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-white/65">
                  {historyEntries.length === 0
                    ? 'Nothing played or watched yet. Launch any track, movie, anime, or game to build your Jump Back In shelf.'
                    : 'No recent items match your current filter.'}
                </p>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setTab('music')}
                    className="liquid-pill px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white cursor-pointer"
                  >
                    Explore Music
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('cinema')}
                    className="liquid-pill px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white cursor-pointer"
                  >
                    Movies & TV
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('anime')}
                    className="liquid-pill px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white cursor-pointer"
                  >
                    Anime
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('games')}
                    className="liquid-pill px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white cursor-pointer"
                  >
                    Games
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {filteredHistory.slice(0, 8).map((entry) => renderHistoryCard(entry, true))}
              </div>
            )}
          </section>

          {/* Most Played & Most Watched */}
          <section className="space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Trophy className="w-4 h-4 text-emerald-300" />
                Most Played & Most Watched
              </h2>
              {filteredMostPlayed.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveSection('most-played')}
                  className="text-xs font-semibold text-white/75 hover:text-white transition cursor-pointer min-h-[38px] sm:min-h-0 inline-flex items-center"
                >
                  View all →
                </button>
              )}
            </div>

            {filteredMostPlayed.length === 0 ? (
              <div className="liquid-glass rounded-[22px] p-5 text-xs text-white/60">
                {mostPlayedAll.length === 0
                  ? 'Your top songs, movies, anime, and games will rank here automatically as you play.'
                  : 'No ranked items match your current filter.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {filteredMostPlayed
                  .slice(0, 8)
                  .map((entry, idx) => renderMostPlayedCard(entry, idx + 1, true))}
              </div>
            )}
          </section>

          {/* Your Playlists */}
          <section className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <ListMusic className="w-4 h-4 text-emerald-300" />
                Your Playlists ({filteredPlaylists.length})
              </h2>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => openPlaylistModal(null)}
                  className="liquid-pill px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1.5 hover:bg-white/20 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-300" />
                  Create / Import Spotify
                </button>
                {filteredPlaylists.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setActiveSection('playlists')}
                    className="text-xs font-semibold text-white/75 hover:text-white transition cursor-pointer min-h-[38px] sm:min-h-0 inline-flex items-center"
                  >
                    View all →
                  </button>
                )}
              </div>
            </div>

            {filteredPlaylists.length === 0 ? (
              <div className="liquid-glass rounded-[22px] p-5 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-white/60">
                  {userPlaylists.length === 0
                    ? 'Create a custom playlist or import a public Spotify playlist in one click.'
                    : 'No playlists match your current search.'}
                </p>
                <button
                  type="button"
                  onClick={() => openPlaylistModal(null)}
                  className="liquid-pill px-3.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white cursor-pointer"
                >
                  + New Playlist
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {filteredPlaylists.slice(0, 6).map(renderPlaylistCard)}
              </div>
            )}
          </section>

          {/* Recent Downloads & Saved Favorites Preview */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 min-w-0">
            <section className="space-y-3 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Download className="w-4 h-4 text-amber-300" />
                  Recent Downloads ({filteredDownloads.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveSection('downloads')}
                  className="text-xs font-semibold text-white/75 hover:text-white transition cursor-pointer min-h-[38px] sm:min-h-0 inline-flex items-center"
                >
                  View all →
                </button>
              </div>
              {filteredDownloads.length === 0 ? (
                <div className="liquid-glass rounded-[22px] p-5 text-xs text-white/60">
                  Music track downloads and cinema/anime magnet or .torrent downloads appear here.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredDownloads.slice(0, 6).map((entry) => renderDownloadCard(entry, true))}
                </div>
              )}
            </section>

            <section className="space-y-3 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Heart className="w-4 h-4 text-rose-400 fill-current" />
                  Saved Favorites ({filteredFavorites.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveSection('playlists')}
                  className="text-xs font-semibold text-white/75 hover:text-white transition cursor-pointer min-h-[38px] sm:min-h-0 inline-flex items-center"
                >
                  View all →
                </button>
              </div>
              {filteredFavorites.length === 0 ? (
                <div className="liquid-glass rounded-[22px] p-5 text-xs text-white/60">
                  Tap the heart icon on any song, movie, anime, or game to save it here.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredFavorites.slice(0, 6).map(renderFavoriteCard)}
                </div>
              )}
            </section>
          </div>

          {/* Compact Local Scanner & Collapsible Liquid Glass Style Strip */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start min-w-0">
            <div className="lg:col-span-7 min-w-0">{renderLocalScannerPanel(true)}</div>

            <section className="lg:col-span-5 liquid-glass glass-sheen rounded-[26px] p-4 sm:p-5 space-y-3 min-w-0">
              <button
                type="button"
                aria-expanded={styleOpen}
                onClick={() => setStyleOpen((prev) => !prev)}
                className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Palette className="w-4 h-4 text-emerald-300 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">
                      Liquid Glass & Music Pro Style
                    </p>
                    <p className="text-[11px] text-white/55 capitalize truncate">
                      {glassFinish} finish • {seekBarStyle} seek • {visualizerStyle} visualizer
                    </p>
                  </div>
                </div>
                <span className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                  {styleOpen ? (
                    <ChevronUp className="w-4 h-4 text-white/80" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-white/80" />
                  )}
                </span>
              </button>

              {styleOpen && (
                <div className="space-y-4 pt-2 border-t border-white/10">
                  <div>
                    <p className="text-[11px] text-white/60 mb-1.5">Glass Finish</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(['adaptive', 'clear', 'obsidian', 'sand'] as GlassFinish[]).map((finish) => (
                        <button
                          key={finish}
                          type="button"
                          onClick={() => setGlassFinish(finish)}
                          className={`py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-xs font-semibold capitalize cursor-pointer transition ${
                            glassFinish === finish
                              ? 'bg-white text-black shadow-md'
                              : 'bg-white/10 text-white/80 hover:bg-white/15'
                          }`}
                        >
                          {finish}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-[11px] text-white/60 mb-1.5">Seek Bar</p>
                      <div className="flex flex-col gap-1.5">
                        {(['liquid', 'waveform', 'glow'] as SeekBarStyle[]).map((style) => (
                          <button
                            key={style}
                            type="button"
                            onClick={() => setSeekBarStyle(style)}
                            className={`py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-xs font-semibold capitalize cursor-pointer transition ${
                              seekBarStyle === style
                                ? 'bg-white text-black shadow-md'
                                : 'bg-white/10 text-white/80 hover:bg-white/15'
                            }`}
                          >
                            {style}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <p className="text-[11px] text-white/60 mb-1.5">Visualizer</p>
                      <div className="flex flex-col gap-1.5">
                        {(['bars', 'halo', 'wave'] as VisualizerStyle[]).map((vis) => (
                          <button
                            key={vis}
                            type="button"
                            onClick={() => setVisualizerStyle(vis)}
                            className={`py-1.5 min-h-[38px] sm:min-h-0 rounded-full text-xs font-semibold capitalize cursor-pointer transition ${
                              visualizerStyle === vis
                                ? 'bg-white text-black shadow-md'
                                : 'bg-white/10 text-white/80 hover:bg-white/15'
                            }`}
                          >
                            {vis}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {activeSection === 'history' && (
        <section className="space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <History className="w-4 h-4 text-sky-300" />
                Recents & Full History ({filteredHistory.length})
              </h2>
              <p className="text-xs text-white/55">
                Sorted by most recently played, watched, or launched
              </p>
            </div>

            {historyEntries.length > 0 && (
              <div className="flex items-center gap-2">
                {confirmClearHistory ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void clearHistory();
                        setConfirmClearHistory(false);
                        setNotice({ tone: 'info', message: 'Library history cleared.' });
                      }}
                      className="rounded-full px-3.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-bold bg-rose-500 text-white hover:bg-rose-400 transition cursor-pointer"
                    >
                      Confirm Clear?
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearHistory(false)}
                      className="liquid-pill px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white/80 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearHistory(true)}
                    className="liquid-pill px-3.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear History
                  </button>
                )}
              </div>
            )}
          </div>

          {filteredHistory.length === 0 ? (
            <div className="liquid-glass rounded-[24px] p-8 text-center text-xs text-white/60">
              {historyEntries.length === 0
                ? 'Your playback and watch history is empty.'
                : 'No history entries match your current media filter or search.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredHistory.map((entry) => renderHistoryCard(entry, false))}
            </div>
          )}
        </section>
      )}

      {activeSection === 'most-played' && (
        <section className="space-y-4 min-w-0">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Trophy className="w-4 h-4 text-emerald-300" />
              Most Played & Watched Leaderboard ({filteredMostPlayed.length})
            </h2>
            <p className="text-xs text-white/55">
              Ranked by total plays, watches, and game launches
            </p>
          </div>

          {filteredMostPlayed.length === 0 ? (
            <div className="liquid-glass rounded-[24px] p-8 text-center text-xs text-white/60">
              {mostPlayedAll.length === 0
                ? 'Play music, watch movies/anime, or launch games to populate your leaderboard.'
                : 'No ranked items match your current filter or search.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredMostPlayed.map((entry, idx) => renderMostPlayedCard(entry, idx + 1, false))}
            </div>
          )}
        </section>
      )}

      {activeSection === 'playlists' && (
        <div className="space-y-6 min-w-0">
          {/* Custom Playlists */}
          <section className="space-y-3.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <ListMusic className="w-4 h-4 text-emerald-300" />
                  Custom Playlists ({filteredPlaylists.length})
                </h2>
                <p className="text-xs text-white/55">
                  Click any playlist to open it in Music Studio or press Play All
                </p>
              </div>
              <button
                type="button"
                onClick={() => openPlaylistModal(null)}
                className="liquid-active-pill rounded-full px-3.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-300" />
                + New / Import Spotify
              </button>
            </div>

            {filteredPlaylists.length === 0 ? (
              <div className="liquid-glass rounded-[24px] p-6 text-center text-xs text-white/60">
                {userPlaylists.length === 0
                  ? 'No playlists yet. Create one or import a Spotify playlist.'
                  : 'No playlists match your search.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {filteredPlaylists.map(renderPlaylistCard)}
              </div>
            )}
          </section>

          {/* Saved Favorites */}
          <section className="space-y-3.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Heart className="w-4 h-4 text-rose-400 fill-current" />
                  Saved Favorites ({filteredFavorites.length})
                </h2>
                <p className="text-xs text-white/55">
                  Liked songs, movies, anime & games across your hub
                </p>
              </div>

              {likedMusicTracks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    void playTrack(likedMusicTracks[0], likedMusicTracks);
                    setPlayerOpen(true);
                  }}
                  className="liquid-pill px-3.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white flex items-center gap-1.5 hover:bg-white/20 transition cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current text-emerald-300" />
                  Play All Liked Songs ({likedMusicTracks.length})
                </button>
              )}
            </div>

            {filteredFavorites.length === 0 ? (
              <div className="liquid-glass rounded-[24px] p-6 text-center text-xs text-white/60">
                {favoritesList.length === 0
                  ? 'Tap the heart icon on any song, movie, anime, or game to pin it here.'
                  : 'No saved favorites match your current filter or search.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {filteredFavorites.map(renderFavoriteCard)}
              </div>
            )}
          </section>
        </div>
      )}

      {activeSection === 'downloads' && (
        <section className="space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <Download className="w-4 h-4 text-amber-300" />
                Downloads ({filteredDownloads.length})
              </h2>
              <p className="text-xs text-white/55">
                Music tracks and movie/anime .torrent or magnet releases
              </p>
            </div>

            {downloadEntries.length > 0 && (
              <div className="flex items-center gap-2">
                {confirmClearDownloads ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void clearDownloads();
                        setConfirmClearDownloads(false);
                        setNotice({ tone: 'info', message: 'Download history cleared.' });
                      }}
                      className="rounded-full px-3.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-bold bg-rose-500 text-white hover:bg-rose-400 transition cursor-pointer"
                    >
                      Confirm Clear?
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearDownloads(false)}
                      className="liquid-pill px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-white/80 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearDownloads(true)}
                    className="liquid-pill px-3.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear Downloads
                  </button>
                )}
              </div>
            )}
          </div>

          {filteredDownloads.length === 0 ? (
            <div className="liquid-glass rounded-[24px] p-8 text-center text-xs text-white/60">
              {downloadEntries.length === 0
                ? 'No recorded downloads yet.'
                : 'No downloads match your current media filter or search.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredDownloads.map((entry) => renderDownloadCard(entry, false))}
            </div>
          )}
        </section>
      )}

      {activeSection === 'local' && (
        <div className="space-y-5 min-w-0">
          {renderLocalScannerPanel(false)}

          {totalLocalCount === 0 ? (
            <div className="liquid-glass rounded-[24px] p-8 text-center text-xs text-white/60">
              Import MP3/FLAC/MP4/MKV/ROM files above or scan your PC folders to see local media here.
            </div>
          ) : (
            <div className="space-y-5 min-w-0">
              {(localFilter === 'all' || localFilter === 'audio') &&
                filteredLocalTracks.length > 0 && (
                  <section className="space-y-3 min-w-0">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Music2 className="w-4 h-4 text-emerald-300" />
                      Local Audio ({filteredLocalTracks.length})
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                      {filteredLocalTracks.map((track) => (
                        <div
                          key={track.id}
                          className="liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3 min-w-0 hover:bg-white/15 transition"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              void playTrack(track, localTracks);
                              setPlayerOpen(true);
                            }}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <span className="w-10 h-10 rounded-[12px] bg-emerald-400/15 border border-emerald-300/25 flex items-center justify-center shrink-0">
                              <Music2 className="w-4 h-4 text-emerald-300" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-white truncate">
                                {track.title}
                              </p>
                              <p className="text-xs text-white/60 truncate">
                                Audio • {track.artist || 'Local File'}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => openPlaylistModal(track)}
                              aria-label={`Add ${track.title} to playlist`}
                              title="Add to playlist"
                              className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-white/10 hover:bg-white/20 text-white/80 hover:text-white flex items-center justify-center transition cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const ok = triggerTrackDownload(track);
                                setNotice(
                                  ok
                                    ? { tone: 'info', message: `Downloading "${track.title}"...` }
                                    : { tone: 'error', message: 'Download unavailable for this file.' }
                                );
                              }}
                              aria-label={`Download ${track.title}`}
                              title="Download"
                              className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-white/10 hover:bg-white/20 text-sky-300 flex items-center justify-center transition cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

              {(localFilter === 'all' || localFilter === 'video') &&
                filteredLocalVideos.length > 0 && (
                  <section className="space-y-3 min-w-0">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Film className="w-4 h-4 text-sky-300" />
                      Local Videos ({filteredLocalVideos.length})
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                      {filteredLocalVideos.map((video) => (
                        <button
                          key={video.id}
                          type="button"
                          onClick={() => openCinema(video)}
                          className="liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3 text-left min-w-0 cursor-pointer hover:bg-white/15 transition"
                        >
                          <span className="w-10 h-10 rounded-[12px] bg-sky-400/15 border border-sky-300/25 flex items-center justify-center shrink-0">
                            <Film className="w-4 h-4 text-sky-300" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold text-white truncate">{video.title}</p>
                            <p className="text-xs text-white/60 truncate">
                              {video.subtitle || 'Local Video'}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

              {(localFilter === 'all' || localFilter === 'roms') &&
                filteredLocalRoms.length > 0 && (
                  <section className="space-y-3 min-w-0">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Gamepad2 className="w-4 h-4 text-violet-300" />
                      Local ROMs ({filteredLocalRoms.length})
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                      {filteredLocalRoms.map((rom) => (
                        <button
                          key={rom.id}
                          type="button"
                          onClick={() => openGame(rom)}
                          className="liquid-glass glass-sheen rounded-[20px] p-3 flex items-center gap-3 text-left min-w-0 cursor-pointer hover:bg-white/15 transition"
                        >
                          <span className="w-10 h-10 rounded-[12px] bg-violet-400/15 border border-violet-300/25 flex items-center justify-center shrink-0">
                            <Gamepad2 className="w-4 h-4 text-violet-300" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold text-white truncate">{rom.title}</p>
                            <p className="text-xs text-white/60 truncate">
                              ROM • {rom.platform}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

              {((localFilter === 'audio' && filteredLocalTracks.length === 0) ||
                (localFilter === 'video' && filteredLocalVideos.length === 0) ||
                (localFilter === 'roms' && filteredLocalRoms.length === 0) ||
                (localFilter === 'all' &&
                  filteredLocalTracks.length === 0 &&
                  filteredLocalVideos.length === 0 &&
                  filteredLocalRoms.length === 0)) && (
                <div className="liquid-glass rounded-[22px] p-6 text-center text-xs text-white/60">
                  No local files match your current sub-filter or search.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
