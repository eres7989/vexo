import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Link2,
  ListMusic,
  Loader2,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { Track } from '../../types/media';
import { finishClass } from '../glass/LiquidGlassUI';
import { MediaImage } from '../glass/MediaImage';

const FALLBACK_COVER = '/covers/cover-fallback.svg';

type ModalMode = 'create' | 'import';

interface SpotifyImportResponse {
  name?: string;
  kind?: string;
  cover?: string;
  totalFound?: number;
  importedCount?: number;
  tracks?: Track[];
  error?: string;
}

/**
 * Modal dialog for creating custom playlists, adding/removing tracks,
 * and importing public Spotify playlists.
 */
export const PlaylistModal: React.FC = () => {
  const {
    playlistModalOpen,
    playlistModalTrack,
    userPlaylists,
    createPlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    selectUserPlaylist,
    closePlaylistModal,
    setTab,
    glassFinish,
    activePalette,
  } = useAppStore();

  const [mode, setMode] = useState<ModalMode>('create');
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<string | null>(null);

  const [spotifyUrl, setSpotifyUrl] = useState('');
  const [customImportName, setCustomImportName] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const spotifyUrlInputRef = useRef<HTMLInputElement>(null);
  const importAbortRef = useRef<AbortController | null>(null);

  const abortImportRequest = useCallback(() => {
    if (importAbortRef.current) {
      importAbortRef.current.abort();
      importAbortRef.current = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    abortImportRequest();
    closePlaylistModal();
  }, [abortImportRequest, closePlaylistModal]);

  useEffect(() => {
    if (!playlistModalOpen) {
      abortImportRequest();
      setMode('create');
      setNewName('');
      setSubmitting(false);
      setConfirmation(null);
      setSpotifyUrl('');
      setCustomImportName('');
      setImporting(false);
      setImportError(null);
      const prevEl = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prevEl && typeof prevEl.focus === 'function' && prevEl.isConnected) {
        window.requestAnimationFrame(() => prevEl.focus());
      }
      return;
    }

    if (!previousFocusRef.current && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || !dialogRef.current.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !dialogRef.current.contains(document.activeElement))) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [playlistModalOpen, playlistModalTrack?.id, handleClose, abortImportRequest]);

  useEffect(() => {
    if (!playlistModalOpen) return;
    const focusTimer = window.setTimeout(() => {
      if (mode === 'import') {
        spotifyUrlInputRef.current?.focus();
      } else {
        inputRef.current?.focus();
      }
    }, 30);
    return () => window.clearTimeout(focusTimer);
  }, [playlistModalOpen, mode, playlistModalTrack?.id]);

  useEffect(() => {
    return () => {
      abortImportRequest();
    };
  }, [abortImportRequest]);

  if (!playlistModalOpen) return null;

  const isAddMode = Boolean(playlistModalTrack);
  const dialogTitle =
    mode === 'import'
      ? 'Import Spotify Playlist'
      : isAddMode
        ? 'Add to Playlist'
        : 'Create Playlist';

  const switchMode = (nextMode: ModalMode) => {
    if (nextMode === mode) return;
    if (mode === 'import') {
      abortImportRequest();
      setImporting(false);
    }
    setImportError(null);
    setConfirmation(null);
    setMode(nextMode);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || submitting) return;

    setSubmitting(true);
    setConfirmation(null);
    try {
      const pl = await createPlaylist(trimmed, playlistModalTrack || undefined);
      if (!pl) return;

      if (!playlistModalTrack) {
        selectUserPlaylist(pl.id);
        setTab('music');
        handleClose();
      } else {
        setNewName('');
        setConfirmation(`Created '${pl.name}' & added track!`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = spotifyUrl.trim();
    if (!trimmedUrl || importing) return;

    abortImportRequest();
    const controller = new AbortController();
    importAbortRef.current = controller;

    setImporting(true);
    setImportError(null);

    try {
      const response = await fetch('/api/music/spotify-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmedUrl }),
        signal: controller.signal,
      });

      let data: SpotifyImportResponse | null = null;
      try {
        data = (await response.json()) as SpotifyImportResponse;
      } catch {
        data = null;
      }

      if (controller.signal.aborted) return;

      if (!response.ok) {
        setImportError(
          data?.error || `Import failed (HTTP ${response.status}). Check that the playlist is Public.`
        );
        return;
      }

      const matchedTracks = Array.isArray(data?.tracks) ? data.tracks : [];
      if (matchedTracks.length === 0) {
        setImportError(
          data?.error ||
            'No playable tracks matched from this Spotify link. Make sure the playlist is Public and contains songs.'
        );
        return;
      }

      const finalName = (
        customImportName.trim() ||
        data?.name?.trim() ||
        'Imported Spotify Playlist'
      ).slice(0, 60);

      const pl = await createPlaylist(finalName, matchedTracks);
      if (controller.signal.aborted) return;

      if (!pl) {
        setImportError('Could not save the imported playlist. Please try again.');
        return;
      }

      selectUserPlaylist(pl.id);
      setTab('music');
      handleClose();
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      setImportError(
        err instanceof Error && err.message
          ? err.message
          : 'Network error while importing Spotify playlist.'
      );
    } finally {
      if (importAbortRef.current === controller) {
        importAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setImporting(false);
      }
    }
  };

  const handleRowClick = async (playlistId: string, hasTrack: boolean) => {
    if (playlistModalTrack) {
      if (hasTrack) {
        await removeTrackFromPlaylist(playlistId, playlistModalTrack.id);
      } else {
        await addTrackToPlaylist(playlistId, playlistModalTrack);
      }
      return;
    }

    selectUserPlaylist(playlistId);
    setTab('music');
    handleClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={dialogTitle}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center px-3 sm:px-5 pt-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))] bg-black/65 backdrop-blur-xl"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[500px] max-h-[90dvh] liquid-glass-strong glass-sheen rounded-[28px] overflow-hidden relative flex flex-col shadow-2xl border border-white/15 ${finishClass(
          glassFinish
        )}`}
      >
        {/* Subtle Liquid Glass ambient tint */}
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden z-0">
          <div
            className="absolute -top-20 -left-16 w-64 h-64 rounded-full blur-[95px] opacity-25"
            style={{ background: `radial-gradient(circle, ${activePalette.primary} 0%, transparent 70%)` }}
          />
          <div
            className="absolute -top-16 -right-12 w-64 h-64 rounded-full blur-[95px] opacity-25"
            style={{ background: 'radial-gradient(circle, #10b981 0%, transparent 70%)' }}
          />
        </div>

        {/* Header */}
        <div className="relative z-10 flex items-start justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-5 pb-3.5 sm:pb-4 border-b border-white/10">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-xl bg-[#10b981]/15 border border-[#10b981]/35 flex items-center justify-center text-[#10b981]">
                {mode === 'import' ? <Link2 className="w-4 h-4" /> : <ListMusic className="w-4 h-4" />}
              </span>
              <h2 className="text-lg font-extrabold tracking-tight text-white">{dialogTitle}</h2>
            </div>
            <p className="text-xs text-white/60 mt-1">
              {mode === 'import'
                ? 'Paste a public Spotify playlist URL and stream every matched track in 320K.'
                : isAddMode
                  ? 'Save this track to an existing playlist or spin up a new one.'
                  : 'Name a new playlist, import from Spotify, or jump into your mixes.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close playlist modal"
            className="w-10 h-10 rounded-full liquid-pill flex items-center justify-center text-white/80 hover:text-white hover:bg-white/15 transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative z-10 p-4 sm:p-6 space-y-5 overflow-y-auto no-scrollbar">
          {/* Liquid Glass Mode Switch */}
          {!isAddMode ? (
            <div
              role="tablist"
              aria-label="Playlist creation mode"
              className="grid grid-cols-2 p-1 rounded-full bg-white/[0.06] border border-white/12 backdrop-blur-md"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'create'}
                onClick={() => switchMode('create')}
                className={`px-3 py-2 rounded-full text-xs font-bold tracking-wide transition inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  mode === 'create'
                    ? 'bg-white/18 text-white shadow-[0_2px_14px_rgba(255,255,255,0.12)] border border-white/20'
                    : 'text-white/60 hover:text-white/90 border border-transparent'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create &amp; Add</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'import'}
                onClick={() => switchMode('import')}
                className={`px-3 py-2 rounded-full text-xs font-bold tracking-wide transition inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  mode === 'import'
                    ? 'bg-[#10b981]/25 text-emerald-200 shadow-[0_0_18px_rgba(16,185,129,0.28)] border border-[#10b981]/45'
                    : 'text-white/60 hover:text-white/90 border border-transparent'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-[#10b981]" />
                <span>Import Spotify</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-widest text-white/45">
                {mode === 'import' ? 'Spotify Importer' : 'Quick Actions'}
              </span>
              <button
                type="button"
                onClick={() => switchMode(mode === 'import' ? 'create' : 'import')}
                className="px-3 py-1.5 rounded-full liquid-pill text-[11px] font-bold text-emerald-300 border border-[#10b981]/30 hover:bg-[#10b981]/15 transition inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-[#10b981]" />
                <span>{mode === 'import' ? 'Back to Add Track' : 'Import Spotify Playlist'}</span>
              </button>
            </div>
          )}

          {mode === 'import' ? (
            <form onSubmit={(e) => void handleImportSubmit(e)} className="space-y-3.5">
              <div className="space-y-1.5">
                <label
                  htmlFor="spotify-playlist-url"
                  className="block text-[10px] font-bold uppercase tracking-widest text-white/50"
                >
                  Spotify Playlist URL
                </label>
                <input
                  ref={spotifyUrlInputRef}
                  id="spotify-playlist-url"
                  type="url"
                  required
                  value={spotifyUrl}
                  onChange={(e) => {
                    setSpotifyUrl(e.target.value);
                    if (importError) setImportError(null);
                  }}
                  placeholder="https://open.spotify.com/playlist/..."
                  aria-label="Spotify playlist URL"
                  disabled={importing}
                  className="w-full rounded-full bg-white/[0.07] border border-white/15 focus:border-[#10b981] px-4 py-2.5 text-sm text-white placeholder:text-white/40 outline-none transition disabled:opacity-60"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="spotify-custom-name"
                  className="block text-[10px] font-bold uppercase tracking-widest text-white/50"
                >
                  Playlist Name (Optional)
                </label>
                <input
                  id="spotify-custom-name"
                  type="text"
                  maxLength={60}
                  value={customImportName}
                  onChange={(e) => {
                    setCustomImportName(e.target.value);
                    if (importError) setImportError(null);
                  }}
                  placeholder="Optional playlist name (defaults to Spotify title)"
                  aria-label="Optional custom playlist name"
                  disabled={importing}
                  className="w-full rounded-full bg-white/[0.07] border border-white/15 focus:border-[#10b981] px-4 py-2.5 text-sm text-white placeholder:text-white/40 outline-none transition disabled:opacity-60"
                />
              </div>

              <div className="rounded-[18px] bg-white/[0.045] border border-white/10 px-3.5 py-2.5 text-[11px] leading-relaxed text-white/65">
                Set your Spotify playlist to Public, copy its link, and paste it here (up to 40 tracks matched to 320K / Hi-Fi streams).
              </div>

              {importError && (
                <div
                  role="alert"
                  className="rounded-[16px] bg-rose-500/12 border border-rose-400/35 px-3.5 py-2.5 text-xs font-medium text-rose-200 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{importError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={!spotifyUrl.trim() || importing}
                className="w-full px-4 py-3 rounded-full bg-[#10b981] hover:bg-emerald-400 disabled:opacity-45 disabled:hover:bg-[#10b981] text-black text-xs font-extrabold tracking-wide transition shadow-[0_0_22px_rgba(16,185,129,0.35)] cursor-pointer disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
              >
                {importing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Importing Spotify tracks...</span>
                  </>
                ) : (
                  <>
                    <Link2 className="w-4 h-4" />
                    <span>Import Playlist</span>
                  </>
                )}
              </button>
            </form>
          ) : (
            <>
              {/* Track Preview Chip */}
              {playlistModalTrack && (
                <div className="rounded-[18px] bg-white/[0.06] border border-white/10 p-2.5 flex items-center gap-3">
                  <MediaImage
                    src={playlistModalTrack.cover || FALLBACK_COVER}
                    alt={playlistModalTrack.title}
                    className="w-11 h-11 rounded-[12px] object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-white truncate">{playlistModalTrack.title}</p>
                    <p className="text-[11px] text-white/60 truncate">{playlistModalTrack.artist}</p>
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#10b981]/15 text-emerald-300 border border-[#10b981]/30 shrink-0">
                    Selected
                  </span>
                </div>
              )}

              {/* Create New Playlist Form */}
              <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-2.5">
                <label
                  htmlFor="new-playlist-name"
                  className="block text-[10px] font-bold uppercase tracking-widest text-white/50"
                >
                  New Playlist
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    ref={inputRef}
                    id="new-playlist-name"
                    type="text"
                    maxLength={60}
                    value={newName}
                    onChange={(e) => {
                      setNewName(e.target.value);
                      if (confirmation) setConfirmation(null);
                    }}
                    placeholder="Playlist name (e.g. Late Night Vibes)..."
                    aria-label="New playlist name"
                    className="flex-1 min-w-0 rounded-full bg-white/[0.07] border border-white/15 focus:border-[#10b981] px-4 py-2.5 text-sm text-white placeholder:text-white/40 outline-none transition"
                  />
                  <button
                    type="submit"
                    disabled={!newName.trim() || submitting}
                    className="px-4 py-2.5 rounded-full bg-[#10b981] hover:bg-emerald-400 disabled:opacity-45 disabled:hover:bg-[#10b981] text-black text-xs font-extrabold tracking-wide transition shadow-[0_0_20px_rgba(16,185,129,0.35)] cursor-pointer disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.6]" />
                    <span>{isAddMode ? 'Create & Add' : 'Create Playlist'}</span>
                  </button>
                </div>
                {confirmation && (
                  <p
                    role="status"
                    className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5 pt-0.5"
                  >
                    <Check className="w-3.5 h-3.5 text-[#10b981] shrink-0" />
                    <span>{confirmation}</span>
                  </p>
                )}
              </form>

              {/* Existing Playlists List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-white/50">
                    Your Playlists
                  </p>
                  <span className="text-[11px] font-semibold text-white/45 tabular-nums">
                    {userPlaylists.length}
                  </span>
                </div>

                {userPlaylists.length === 0 ? (
                  <div className="rounded-[20px] bg-white/[0.04] border border-dashed border-white/12 px-4 py-7 text-center">
                    <ListMusic className="w-6 h-6 text-white/30 mx-auto mb-2" />
                    <p className="text-xs font-medium text-white/55">
                      No custom playlists yet. Create one above!
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-[270px] overflow-y-auto no-scrollbar pr-0.5">
                    {userPlaylists.map((pl) => {
                      const hasTrack = Boolean(
                        playlistModalTrack && pl.tracks.some((t) => t.id === playlistModalTrack.id)
                      );
                      const coverSrc = pl.tracks[0]?.cover || FALLBACK_COVER;

                      return (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => void handleRowClick(pl.id, hasTrack)}
                          className={`w-full rounded-[16px] p-2.5 flex items-center gap-3 text-left transition border cursor-pointer ${
                            hasTrack
                              ? 'bg-emerald-500/12 border-[#10b981]/35 hover:bg-emerald-500/18'
                              : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/10'
                          }`}
                        >
                          {pl.tracks.length >= 4 ? (
                            <div className="w-11 h-11 rounded-[12px] overflow-hidden grid grid-cols-2 grid-rows-2 gap-[1px] bg-black/40 shrink-0">
                              {pl.tracks.slice(0, 4).map((t) => (
                                <MediaImage
                                  key={t.id}
                                  src={t.cover || FALLBACK_COVER}
                                  alt={t.title}
                                  className="w-full h-full object-cover"
                                />
                              ))}
                            </div>
                          ) : (
                            <MediaImage
                              src={coverSrc}
                              alt={pl.name}
                              className="w-11 h-11 rounded-[12px] object-cover shrink-0"
                            />
                          )}

                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-white truncate">{pl.name}</p>
                            <p className="text-[11px] text-white/55">
                              {pl.tracks.length} {pl.tracks.length === 1 ? 'track' : 'tracks'}
                            </p>
                          </div>

                          {isAddMode ? (
                            <span
                              className={`px-3 py-1 rounded-full text-[11px] font-bold shrink-0 transition ${
                                hasTrack
                                  ? 'bg-[#10b981] text-black shadow-[0_0_12px_rgba(16,185,129,0.45)]'
                                  : 'bg-white/10 text-white/85 border border-white/15'
                              }`}
                            >
                              {hasTrack ? 'Added ✓' : '+ Add'}
                            </span>
                          ) : (
                            <span className="w-7 h-7 rounded-full bg-white/8 flex items-center justify-center text-white/60 shrink-0">
                              <ChevronRight className="w-4 h-4" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
