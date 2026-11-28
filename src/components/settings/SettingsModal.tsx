import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getSavedAnonDropKey, setSavedAnonDropKey } from '../../lib/offlineStorage';
import {
  Check,
  Cloud,
  CloudOff,
  Disc3,
  Eye,
  EyeOff,
  Film,
  FolderSearch,
  Heart,
  Info,
  Library,
  ListMusic,
  Loader2,
  LogOut,
  Music2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Volume2,
  X,
  Shuffle,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { finishClass } from '../glass/LiquidGlassUI';
import { formatTime } from '../../utils/lrcParser';
import type {
  AppTab,
  AudioQuality,
  GlassFinish,
  LyricStyle,
  SeekBarStyle,
  VisualizerStyle,
} from '../../types/media';

type SettingsCategory = 'system' | 'audio' | 'appearance' | 'watch' | 'about';

interface NavCategoryItem {
  id: SettingsCategory;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
}

interface SettingDescriptor {
  id: string;
  category: Exclude<SettingsCategory, 'about'>;
  categoryLabel: string;
  title: string;
  description: string;
  keywords: string;
  render: () => React.ReactNode;
}

const NAV_CATEGORIES: NavCategoryItem[] = [
  { id: 'system', label: 'System & Settings', shortLabel: 'System', icon: <Sliders className="w-4 h-4" /> },
  { id: 'audio', label: 'Music & Audio', shortLabel: 'Audio', icon: <Music2 className="w-4 h-4" /> },
  { id: 'appearance', label: 'Appearance & Glass', shortLabel: 'Appearance', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'watch', label: 'Movies, Anime & Downloads', shortLabel: 'Movies & Anime', icon: <Film className="w-4 h-4" /> },
  { id: 'about', label: 'About', shortLabel: 'About', icon: <Info className="w-4 h-4" /> },
];

const GLASS_FINISHES: { id: GlassFinish; label: string; desc: string; swatch: string }[] = [
  { id: 'adaptive', label: 'Adaptive', desc: 'Dynamic track aura', swatch: 'from-rose-500/40 to-indigo-500/40' },
  { id: 'clear', label: 'Clear', desc: 'Crisp studio prism', swatch: 'from-white/25 to-sky-300/20' },
  { id: 'obsidian', label: 'Obsidian', desc: 'Deep OLED charcoal', swatch: 'from-zinc-700/60 to-black/80' },
  { id: 'sand', label: 'Sand', desc: 'Warm studio amber', swatch: 'from-amber-400/35 to-stone-700/60' },
];

const VISUALIZER_STYLES: { id: VisualizerStyle; label: string; desc: string }[] = [
  { id: 'bars', label: 'Bars', desc: 'Crisp EQ spectrum' },
  { id: 'halo', label: 'Halo', desc: 'Radial pulse ring' },
  { id: 'wave', label: 'Wave', desc: 'Fluid harmonic curve' },
];

const SEEK_BAR_STYLES: { id: SeekBarStyle; label: string; desc: string }[] = [
  { id: 'liquid', label: 'Liquid', desc: 'Smooth glass pill' },
  { id: 'waveform', label: 'Waveform', desc: 'Audio bar scrub' },
  { id: 'glow', label: 'Glow', desc: 'Luminous neon beam' },
];

const LYRIC_STYLES: { id: LyricStyle; label: string }[] = [
  { id: 'kinetic', label: 'Kinetic' },
  { id: 'neon', label: 'Neon' },
  { id: 'typewriter', label: 'Typewriter' },
  { id: 'classic', label: 'Classic' },
];

const STARTUP_TABS: { id: AppTab; label: string }[] = [
  { id: 'music', label: 'Music' },
  { id: 'cinema', label: 'Movies' },
  { id: 'anime', label: 'Anime' },
  { id: 'games', label: 'Games' },
  { id: 'manga', label: 'Manga' },
  { id: 'library', label: 'Library' },
];

const AUDIO_QUALITIES: { id: AudioQuality; label: string }[] = [
  { id: '320k', label: '320K Hi-Fi (JioSaavn)' },
  { id: '160k', label: 'Standard 160K' },
  { id: 'auto', label: 'Auto Adaptive' },
];

const EmeraldSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}> = ({ checked, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-all duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
      checked
        ? 'bg-[#10b981] border-emerald-300/50 shadow-[0_0_16px_rgba(16,185,129,0.45)]'
        : 'bg-white/12 border-white/20 hover:bg-white/18'
    }`}
  >
    <span
      className={`inline-block h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-200 ${
        checked ? 'translate-x-6' : 'translate-x-1'
      }`}
    />
  </button>
);

export const SettingsModal: React.FC = () => {
  const {
    settingsOpen,
    setSettingsOpen,
    startupTab,
    setStartupTab,
    profileName,
    setProfileName,
    normalizeVolume,
    setNormalizeVolume,
    audioQuality,
    setAudioQuality,
    verifiedTorrentsOnly,
    setVerifiedTorrentsOnly,
    resetPreferences,
    glassFinish,
    setGlassFinish,
    seekBarStyle,
    setSeekBarStyle,
    visualizerStyle,
    setVisualizerStyle,
    lyricStyle,
    setLyricStyle,
    edgeGlowEnabled,
    setEdgeGlowEnabled,
    activePalette,
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    volume,
    shuffle,
    togglePlay,
    nextTrack,
    prevTrack,
    toggleShuffle,
    setVolume,
    favoriteIds,
    toggleFavorite,
    setTab,
    setQueueOpen,
    setPlayerOpen,
    scanServerLocalMedia,
    tracks,
    movies,
    tvShows,
    anime,
    games,
    manga,
    localTracks,
    localVideos,
    localRoms,
    cloudUser,
    cloudSyncing,
    cloudLastSyncedAt,
    cloudError,
    signInWithCloud,
    signUpWithCloud,
    signOutCloud,
    syncCloudNow,
  } = useAppStore();

  const [activeCategory, setActiveCategory] = useState<SettingsCategory>('system');
  const [searchQuery, setSearchQuery] = useState('');
  const [draftProfileName, setDraftProfileName] = useState(profileName);
  const [profileSavedFlash, setProfileSavedFlash] = useState(false);
  const [resetFlash, setResetFlash] = useState(false);

  // Supabase cloud sync form state
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  // Local folder scan state
  const [scanDir, setScanDir] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [anonKey, setAnonKey] = useState(() => getSavedAnonDropKey());
  const [anonGenBusy, setAnonGenBusy] = useState(false);

  const resetTimerRef = useRef<number | null>(null);
  const profileTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!settingsOpen) return;
    setDraftProfileName(useAppStore.getState().profileName);
  }, [settingsOpen]);

  useEffect(() => {
    setDraftProfileName(profileName);
  }, [profileName]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, setSettingsOpen]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
      if (profileTimerRef.current) window.clearTimeout(profileTimerRef.current);
    };
  }, []);

  const handleSaveProfile = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setProfileName(draftProfileName);
    setProfileSavedFlash(true);
    if (profileTimerRef.current) window.clearTimeout(profileTimerRef.current);
    profileTimerRef.current = window.setTimeout(() => setProfileSavedFlash(false), 1800);
  };

  const handleReset = () => {
    resetPreferences();
    setResetFlash(true);
    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = window.setTimeout(() => setResetFlash(false), 2000);
  };

  const handleCloudAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = authEmail.trim();
    if (!email || authPassword.length < 6) {
      setAuthNotice({ ok: false, msg: 'Enter a valid email and a password of at least 6 characters.' });
      return;
    }
    setAuthBusy(true);
    setAuthNotice(null);
    if (authMode === 'signin') {
      const res = await signInWithCloud(email, authPassword);
      if (res.ok) {
        setAuthPassword('');
        setAuthNotice({ ok: true, msg: 'Signed in & synced with Supabase.' });
      } else {
        setAuthNotice({ ok: false, msg: res.error || 'Could not sign in.' });
      }
    } else {
      const res = await signUpWithCloud(email, authPassword);
      if (res.ok) {
        setAuthPassword('');
        setAuthNotice({
          ok: true,
          msg: res.needsEmailConfirm
            ? 'Account created! Check your inbox to confirm your email, then sign in.'
            : 'Account created & synced with Supabase.',
        });
      } else {
        setAuthNotice({ ok: false, msg: res.error || 'Could not create account.' });
      }
    }
    setAuthBusy(false);
  };

  const handleScanLocalFolders = async () => {
    setIsScanning(true);
    setScanStatus(null);
    const res = await scanServerLocalMedia(scanDir.trim() || undefined);
    if (res.ok) {
      setScanStatus({
        ok: true,
        msg: `${res.count} local item${res.count === 1 ? '' : 's'} found.`,
      });
    } else {
      setScanStatus({
        ok: false,
        msg: res.error || 'Scan failed. Ensure local SQUARE server is running.',
      });
    }
    setIsScanning(false);
  };

  const localTotalCount = localTracks.length + localVideos.length + localRoms.length;
  const volumePercent = Math.round(volume * 100);
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const isCurrentFavorite = currentTrack ? favoriteIds.has(currentTrack.id) : false;
  const profileInitial = (profileName.trim()[0] || 'S').toUpperCase();

  const descriptors: SettingDescriptor[] = useMemo(
    () => [
      // SYSTEM & SETTINGS
      {
        id: 'cloud-sync',
        category: 'system',
        categoryLabel: 'System & Settings',
        title: 'Cloud Sync & Account (Supabase)',
        description:
          'Sync your playlists, favorites, watch history, downloads, and preferences across devices.',
        keywords: 'cloud sync account login signup supabase playlists history backup',
        render: () =>
          cloudUser ? (
            <div className="w-full space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-emerald-500/12 border border-emerald-400/30 px-3.5 py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <Cloud className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{cloudUser.email}</div>
                    <div className="text-[11px] text-emerald-200/80">
                      {cloudSyncing
                        ? 'Syncing changes...'
                        : cloudLastSyncedAt
                          ? `Synced at ${new Date(cloudLastSyncedAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : 'Connected'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={cloudSyncing}
                    onClick={() => void syncCloudNow()}
                    className="liquid-pill px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${cloudSyncing ? 'animate-spin' : ''}`} />
                    <span>Sync Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void signOutCloud();
                      setAuthNotice(null);
                    }}
                    className="liquid-pill px-3 py-1.5 text-xs font-semibold text-white/85 hover:bg-rose-500/20 hover:text-rose-200 cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
              {cloudError && <p className="text-[11px] font-medium text-rose-300">{cloudError}</p>}
            </div>
          ) : (
            <form onSubmit={(e) => void handleCloudAuthSubmit(e)} className="w-full space-y-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signin');
                    setAuthNotice(null);
                  }}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer transition ${
                    authMode === 'signin'
                      ? 'bg-[#10b981] text-black border-emerald-300'
                      : 'bg-white/8 text-white/75 border-white/15 hover:text-white'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signup');
                    setAuthNotice(null);
                  }}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer transition ${
                    authMode === 'signup'
                      ? 'bg-[#10b981] text-black border-emerald-300'
                      : 'bg-white/8 text-white/75 border-white/15 hover:text-white'
                  }`}
                >
                  Create Account
                </button>
                <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-white/50">
                  <CloudOff className="w-3 h-3" />
                  <span>Local only</span>
                </span>
              </div>
              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
                <input
                  type="email"
                  required
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="Email address"
                  aria-label="Cloud sync email"
                  className="w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[170px] bg-[#141418] text-white placeholder:text-white/35 border border-white/20 rounded-full px-4 py-2.5 sm:py-2 text-xs outline-none focus:border-emerald-400"
                />
                <div className="relative w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[150px]">
                  <input
                    type={showAuthPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="Password (6+ chars)"
                    aria-label="Cloud sync password"
                    className="w-full bg-[#141418] text-white placeholder:text-white/35 border border-white/20 rounded-full pl-4 pr-9 py-2.5 sm:py-2 text-xs outline-none focus:border-emerald-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAuthPassword((v) => !v)}
                    aria-label={showAuthPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/55 hover:text-white cursor-pointer"
                  >
                    {showAuthPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={authBusy}
                  className="min-h-[40px] sm:min-h-0 px-4 py-2 rounded-full text-xs font-bold bg-[#10b981] text-black hover:bg-emerald-400 transition-colors cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {authBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5" />
                  )}
                  <span>{authMode === 'signin' ? 'Sign In & Sync' : 'Create & Sync'}</span>
                </button>
              </div>
              {(authNotice || cloudError) && (
                <p
                  className={`text-[11px] font-medium ${
                    authNotice?.ok ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {authNotice?.msg || cloudError}
                </p>
              )}
            </form>
          ),
      },
      {
        id: 'anondrop-cloud-key',
        category: 'system',
        categoryLabel: 'System & Settings',
        title: 'AnonDrop Cloud Storage Key',
        description: 'Anonymous key used when saving downloads to AnonDrop Cloud across devices.',
        keywords: 'anondrop cloud storage key upload downloads offline',
        render: () => (
          <div className="flex flex-wrap items-center gap-2 w-full">
            <input
              type="text"
              value={anonKey}
              onChange={(e) => {
                setAnonKey(e.target.value);
                setSavedAnonDropKey(e.target.value);
              }}
              placeholder="Auto-generated on first cloud upload"
              className="flex-1 min-w-[180px] rounded-full bg-white/10 border border-white/15 px-3.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-white/40"
            />
            <button
              type="button"
              disabled={anonGenBusy}
              onClick={async () => {
                setAnonGenBusy(true);
                try {
                  const r = await fetch('/api/cloud/anondrop/register', { method: 'POST' });
                  const d = (await r.json()) as { key?: string };
                  if (d?.key) {
                    setAnonKey(d.key);
                    setSavedAnonDropKey(d.key);
                  }
                } finally {
                  setAnonGenBusy(false);
                }
              }}
              className="liquid-pill px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
            >
              {anonGenBusy ? 'Generating...' : 'Generate Key'}
            </button>
          </div>
        ),
      },
      {
        id: 'profile-name',
        category: 'system',
        categoryLabel: 'System & Settings',
        title: 'Profile Display Name',
        description: 'Personalize your studio identity shown across SQUARE.',
        keywords: 'profile display name user account studio',
        render: () => (
          <form onSubmit={handleSaveProfile} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              maxLength={40}
              value={draftProfileName}
              onChange={(e) => setDraftProfileName(e.target.value)}
              placeholder="SQUARE Studio"
              aria-label="Profile Display Name"
              className="w-full sm:w-52 bg-[#141418] text-white placeholder:text-white/35 border border-white/20 rounded-full px-4 py-2.5 sm:py-2 text-xs font-medium outline-none focus:border-emerald-400 transition-colors"
            />
            <button
              type="submit"
              className="liquid-pill min-h-[40px] sm:min-h-0 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500/25 hover:border-emerald-400/50 transition-colors cursor-pointer inline-flex items-center gap-1.5"
            >
              {profileSavedFlash ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">Saved</span>
                </>
              ) : (
                'Save'
              )}
            </button>
          </form>
        ),
      },
      {
        id: 'startup-tab',
        category: 'system',
        categoryLabel: 'System & Settings',
        title: 'Default Startup Hub',
        description: 'Choose which SQUARE hub opens automatically when launching the app.',
        keywords: 'startup hub default tab music movies anime games manga library',
        render: () => (
          <select
            aria-label="Default Startup Hub"
            value={startupTab}
            onChange={(e) => setStartupTab(e.target.value as AppTab)}
            className="bg-[#141418] text-white border border-white/20 rounded-full px-4 py-2 text-xs font-semibold outline-none focus:border-emerald-400 cursor-pointer"
          >
            {STARTUP_TABS.map((t) => (
              <option key={t.id} value={t.id} className="bg-[#141418] text-white">
                {t.label}
              </option>
            ))}
          </select>
        ),
      },
      {
        id: 'edge-glow',
        category: 'system',
        categoryLabel: 'System & Settings',
        title: 'Ambient Screen-Edge Lighting (Lumn)',
        description: 'Project soft album-reactive luminance along the viewport perimeter.',
        keywords: 'ambient edge glow lumn lighting adaptive aura',
        render: () => (
          <EmeraldSwitch
            checked={edgeGlowEnabled}
            onChange={setEdgeGlowEnabled}
            label="Ambient Screen-Edge Lighting"
          />
        ),
      },
      {
        id: 'normalize-volume',
        category: 'system',
        categoryLabel: 'System & Settings',
        title: 'Volume Normalization',
        description: 'Level loudness across tracks and streaming providers for consistent playback.',
        keywords: 'normalize volume loudness audio gain replaygain',
        render: () => (
          <EmeraldSwitch
            checked={normalizeVolume}
            onChange={setNormalizeVolume}
            label="Volume Normalization"
          />
        ),
      },
      {
        id: 'reset-preferences',
        category: 'system',
        categoryLabel: 'System & Settings',
        title: 'Reset Preferences',
        description: 'Restore glass finish, audio defaults, startup hub, and visualizers.',
        keywords: 'reset defaults restore factory preferences',
        render: () => (
          <button
            type="button"
            onClick={handleReset}
            className="liquid-pill px-4 py-2 text-xs font-bold tracking-wider uppercase text-white hover:bg-white/20 transition-colors cursor-pointer inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5 text-emerald-400" />
            <span>{resetFlash ? 'Reset!' : 'RESET DEFAULTS'}</span>
          </button>
        ),
      },

      // MUSIC & AUDIO
      {
        id: 'audio-quality',
        category: 'audio',
        categoryLabel: 'Music & Audio',
        title: 'Streaming Quality',
        description: 'Select preferred audio bitrate for streaming music discovery & playback.',
        keywords: 'streaming quality bitrate 320k 160k auto hifi jiosaavn',
        render: () => (
          <select
            aria-label="Streaming Quality"
            value={audioQuality}
            onChange={(e) => setAudioQuality(e.target.value as AudioQuality)}
            className="bg-[#141418] text-white border border-white/20 rounded-full px-4 py-2 text-xs font-semibold outline-none focus:border-emerald-400 cursor-pointer"
          >
            {AUDIO_QUALITIES.map((q) => (
              <option key={q.id} value={q.id} className="bg-[#141418] text-white">
                {q.label}
              </option>
            ))}
          </select>
        ),
      },
      {
        id: 'lyric-style',
        category: 'audio',
        categoryLabel: 'Music & Audio',
        title: 'Lyrics Style (Verci)',
        description: 'Switch real-time synced lyric typography and motion choreography.',
        keywords: 'lyrics verci kinetic neon typewriter classic',
        render: () => (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lyrics Style">
            {LYRIC_STYLES.map((st) => {
              const active = lyricStyle === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setLyricStyle(st.id)}
                  aria-pressed={active}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer border ${
                    active
                      ? 'bg-[#10b981] text-black border-emerald-300 shadow-[0_0_14px_rgba(16,185,129,0.4)]'
                      : 'bg-white/8 text-white/75 border-white/15 hover:text-white hover:bg-white/14'
                  }`}
                >
                  {st.label}
                </button>
              );
            })}
          </div>
        ),
      },
      {
        id: 'master-volume',
        category: 'audio',
        categoryLabel: 'Music & Audio',
        title: 'Master Volume',
        description: 'Fine-tune studio output gain with real-time audio engine feedback.',
        keywords: 'master volume slider output gain level sound',
        render: () => (
          <div className="flex items-center gap-3 w-full sm:w-56">
            <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <input
              type="range"
              min={0}
              max={100}
              value={volumePercent}
              onChange={(e) => setVolume(Number(e.target.value) / 100)}
              aria-label="Master Volume"
              className="w-full accent-[#10b981] cursor-pointer h-1.5 rounded-full bg-white/20"
            />
            <span className="text-xs font-mono font-semibold text-white/85 w-9 text-right">
              {volumePercent}%
            </span>
          </div>
        ),
      },
      {
        id: 'queue-player',
        category: 'audio',
        categoryLabel: 'Music & Audio',
        title: 'Playback Queue & Studio Player',
        description: 'Jump directly into the Up Next queue drawer or full-screen Music Pro player.',
        keywords: 'playback queue studio player full screen drawer',
        render: () => (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPlayerOpen(true);
                setQueueOpen(true);
                setSettingsOpen(false);
              }}
              className="liquid-pill px-3.5 py-2 text-xs font-bold tracking-wide text-white hover:bg-white/20 cursor-pointer inline-flex items-center gap-1.5"
            >
              <ListMusic className="w-3.5 h-3.5 text-emerald-400" />
              <span>OPEN QUEUE</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPlayerOpen(true);
                setSettingsOpen(false);
              }}
              className="px-3.5 py-2 rounded-full text-xs font-bold tracking-wide bg-[#10b981] text-black hover:bg-emerald-400 transition-colors cursor-pointer inline-flex items-center gap-1.5 shadow-[0_0_16px_rgba(16,185,129,0.35)]"
            >
              <Disc3 className="w-3.5 h-3.5" />
              <span>OPEN PLAYER</span>
            </button>
          </div>
        ),
      },

      // APPEARANCE & GLASS
      {
        id: 'glass-finish',
        category: 'appearance',
        categoryLabel: 'Appearance & Glass',
        title: 'Liquid Glass Finish',
        description: 'Customize frosted refraction, backdrop tint, and specular edge highlights.',
        keywords: 'liquid glass finish adaptive clear obsidian sand theme',
        render: () => (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full">
            {GLASS_FINISHES.map((item) => {
              const active = glassFinish === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setGlassFinish(item.id)}
                  aria-pressed={active}
                  className={`text-left rounded-2xl p-2.5 border transition-all cursor-pointer ${
                    active
                      ? 'bg-emerald-500/20 border-emerald-400 text-white shadow-[0_0_18px_rgba(16,185,129,0.28)]'
                      : 'bg-white/6 border-white/15 text-white/75 hover:bg-white/12 hover:text-white'
                  }`}
                >
                  <div className={`h-2.5 w-full rounded-full bg-gradient-to-r ${item.swatch} mb-2 border border-white/15`} />
                  <div className="text-xs font-bold flex items-center justify-between">
                    <span>{item.label}</span>
                    {active && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                  </div>
                  <div className="text-[10px] text-white/55 truncate mt-0.5">{item.desc}</div>
                </button>
              );
            })}
          </div>
        ),
      },
      {
        id: 'visualizer-style',
        category: 'appearance',
        categoryLabel: 'Appearance & Glass',
        title: 'Visualizer Style',
        description: 'Select the live frequency animation rendered behind Now Playing.',
        keywords: 'visualizer style bars halo wave spectrum',
        render: () => (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Visualizer Style">
            {VISUALIZER_STYLES.map((vis) => {
              const active = visualizerStyle === vis.id;
              return (
                <button
                  key={vis.id}
                  type="button"
                  onClick={() => setVisualizerStyle(vis.id)}
                  aria-pressed={active}
                  className={`px-4 py-2 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                    active
                      ? 'bg-[#10b981] text-black border-emerald-300 shadow-[0_0_14px_rgba(16,185,129,0.4)]'
                      : 'bg-white/8 text-white/75 border-white/15 hover:text-white hover:bg-white/14'
                  }`}
                >
                  {vis.label}
                </button>
              );
            })}
          </div>
        ),
      },
      {
        id: 'seekbar-style',
        category: 'appearance',
        categoryLabel: 'Appearance & Glass',
        title: 'Seek Bar Style',
        description: 'Choose the interactive scrubber geometry in the player and mini dock.',
        keywords: 'seek bar style liquid waveform glow scrubber progress',
        render: () => (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Seek Bar Style">
            {SEEK_BAR_STYLES.map((sb) => {
              const active = seekBarStyle === sb.id;
              return (
                <button
                  key={sb.id}
                  type="button"
                  onClick={() => setSeekBarStyle(sb.id)}
                  aria-pressed={active}
                  className={`px-4 py-2 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                    active
                      ? 'bg-[#10b981] text-black border-emerald-300 shadow-[0_0_14px_rgba(16,185,129,0.4)]'
                      : 'bg-white/8 text-white/75 border-white/15 hover:text-white hover:bg-white/14'
                  }`}
                >
                  {sb.label}
                </button>
              );
            })}
          </div>
        ),
      },

      // WATCH & DOWNLOADS
      {
        id: 'verified-torrents',
        category: 'watch',
        categoryLabel: 'Movies, Anime & Downloads',
        title: 'Verified Releases Only',
        description: 'Filter Watch Hub download results to verified release groups.',
        keywords: 'verified releases torrents only watch downloads filter',
        render: () => (
          <EmeraldSwitch
            checked={verifiedTorrentsOnly}
            onChange={setVerifiedTorrentsOnly}
            label="Verified Releases Only"
          />
        ),
      },
      {
        id: 'scan-local-media',
        category: 'watch',
        categoryLabel: 'Movies, Anime & Downloads',
        title: 'Scan Local PC Media Folder',
        description: `Index audio, video, and retro ROMs from disk (${localTotalCount} loaded).`,
        keywords: 'scan local pc media folder music video roms library',
        render: () => (
          <div className="w-full space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={scanDir}
                onChange={(e) => setScanDir(e.target.value)}
                placeholder="Optional folder path (leave blank for default)"
                aria-label="Local media folder path"
                className="w-full sm:w-auto flex-1 min-w-0 sm:min-w-[200px] bg-[#141418] text-white placeholder:text-white/35 border border-white/20 rounded-full px-4 py-2.5 sm:py-2 text-xs outline-none focus:border-emerald-400"
              />
              <button
                type="button"
                disabled={isScanning}
                onClick={() => void handleScanLocalFolders()}
                className="liquid-pill min-h-[40px] sm:min-h-0 px-4 py-2 text-xs font-bold tracking-wide text-white hover:bg-emerald-500/25 hover:border-emerald-400/50 transition-colors cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {isScanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                ) : (
                  <FolderSearch className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span>{isScanning ? 'SCANNING...' : 'SCAN FOLDERS'}</span>
              </button>
            </div>
            {scanStatus && (
              <p className={`text-[11px] font-medium ${scanStatus.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                {scanStatus.msg}
              </p>
            )}
          </div>
        ),
      },
    ],
    [
      draftProfileName,
      profileSavedFlash,
      startupTab,
      edgeGlowEnabled,
      normalizeVolume,
      resetFlash,
      audioQuality,
      lyricStyle,
      volumePercent,
      glassFinish,
      visualizerStyle,
      seekBarStyle,
      verifiedTorrentsOnly,
      scanDir,
      isScanning,
      scanStatus,
      localTotalCount,
      cloudUser,
      cloudSyncing,
      cloudLastSyncedAt,
      cloudError,
      authMode,
      authEmail,
      authPassword,
      authBusy,
      authNotice,
      setStartupTab,
      setEdgeGlowEnabled,
      setNormalizeVolume,
      setAudioQuality,
      setLyricStyle,
      setVolume,
      setQueueOpen,
      setPlayerOpen,
      setSettingsOpen,
      setGlassFinish,
      setVisualizerStyle,
      setSeekBarStyle,
      setVerifiedTorrentsOnly,
    ]
  );

  if (!settingsOpen) return null;

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;

  const visibleDescriptors = isSearching
    ? descriptors.filter(
        (d) =>
          d.title.toLowerCase().includes(trimmedQuery) ||
          d.description.toLowerCase().includes(trimmedQuery) ||
          d.keywords.toLowerCase().includes(trimmedQuery) ||
          d.categoryLabel.toLowerCase().includes(trimmedQuery)
      )
    : descriptors.filter((d) => d.category === activeCategory);

  const activeCategoryLabel = isSearching
    ? `Search Results for "${searchQuery.trim()}"`
    : NAV_CATEGORIES.find((c) => c.id === activeCategory)?.label || 'Settings';

  const navigateAndClose = (tab: AppTab) => {
    setTab(tab);
    setSettingsOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SQUARE Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setSettingsOpen(false);
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-0 md:p-6 bg-black/60 backdrop-blur-xl"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[1160px] h-[100dvh] md:h-[min(90dvh,760px)] rounded-none md:rounded-[32px] liquid-glass-strong glass-sheen overflow-y-auto md:overflow-hidden no-scrollbar relative flex flex-col md:flex-row shadow-2xl ${finishClass(
          glassFinish
        )}`}
      >
        {/* Scoped translucent Liquid Glass ambient tint */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none overflow-hidden z-0"
        >
          <div
            className="absolute -top-24 -left-16 w-80 h-80 rounded-full blur-[115px] opacity-30"
            style={{ background: `radial-gradient(circle, ${activePalette.primary} 0%, transparent 70%)` }}
          />
          <div
            className="absolute -top-24 right-10 w-80 h-80 rounded-full blur-[110px] opacity-25"
            style={{ background: 'radial-gradient(circle, #10b981 0%, transparent 70%)' }}
          />
          <div
            className="absolute -bottom-24 left-1/3 w-96 h-72 rounded-full blur-[120px] opacity-20"
            style={{ background: `radial-gradient(circle, ${activePalette.accent} 0%, transparent 70%)` }}
          />
        </div>

        {/* LEFT COLUMN */}
        <aside className="md:w-[295px] lg:w-[315px] shrink-0 flex flex-col justify-between gap-2.5 md:gap-3 px-3.5 pb-3.5 pt-[max(14px,env(safe-area-inset-top))] md:p-5 bg-black/30 border-b md:border-b-0 md:border-r border-white/10 relative z-10">
          {/* Top Branding Row */}
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-3">
              <div className="h-9 px-2.5 rounded-xl liquid-glass flex items-center justify-center border border-white/15">
                <img
                  src="/brand-logo.png"
                  alt=""
                  className="h-5 w-auto object-contain select-none"
                />
              </div>
              <div className="text-[10px] font-bold tracking-[0.2em] uppercase text-[#10b981]">
                PRO STUDIO
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              aria-label="Close settings"
              className="md:hidden liquid-pill w-11 h-11 flex items-center justify-center text-white/85 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Inner Glass Menu Card */}
          <div className="liquid-glass rounded-[22px] p-3 md:p-4 flex-1 flex flex-col gap-2.5 md:gap-3 min-h-0">
            <h2 className="text-lg md:text-xl font-extrabold tracking-tight text-white">Settings</h2>

            {/* Search Settings pill input */}
            <div className="liquid-glass rounded-full px-3.5 py-2 flex items-center gap-2 focus-within:border-emerald-400/60 transition-colors">
              <Search className="w-3.5 h-3.5 text-white/55 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search settings..."
                aria-label="Search settings"
                className="w-full bg-transparent text-xs text-white placeholder:text-white/45 outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="text-white/55 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Navigation categories */}
            <nav
              aria-label="Settings Categories"
              className="flex md:flex-col gap-1.5 md:gap-1 overflow-x-auto no-scrollbar md:overflow-y-auto md:flex-1 pr-0.5"
            >
              {NAV_CATEGORIES.map((cat) => {
                const isActive = !isSearching && activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setActiveCategory(cat.id);
                    }}
                    className={`relative shrink-0 md:shrink flex items-center gap-2 md:gap-2.5 min-h-[40px] md:min-h-0 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer text-left ${
                      isActive
                        ? 'bg-white/12 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]'
                        : 'text-white/55 hover:text-white hover:bg-white/6'
                    }`}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="hidden md:block absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-[#10b981] shadow-[0_0_10px_#10b981]"
                      />
                    )}
                    <span className={isActive ? 'text-[#10b981]' : 'text-current'}>{cat.icon}</span>
                    <span className="md:hidden whitespace-nowrap">{cat.shortLabel}</span>
                    <span className="hidden md:inline truncate">{cat.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Action pills row */}
            <div className="grid grid-cols-2 gap-2 pt-0.5 md:pt-1">
              <button
                type="button"
                onClick={() => navigateAndClose('library')}
                className="liquid-pill min-h-[38px] md:min-h-0 py-2 px-2.5 text-[10px] font-bold tracking-wider uppercase text-white hover:bg-white/20 transition-colors cursor-pointer inline-flex items-center justify-center gap-1"
              >
                <Library className="w-3 h-3 text-emerald-400" />
                <span>VIEW LIBRARY</span>
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="liquid-pill min-h-[38px] md:min-h-0 py-2 px-2.5 text-[10px] font-bold tracking-wider uppercase text-white hover:bg-white/20 transition-colors cursor-pointer inline-flex items-center justify-center gap-1"
              >
                <RotateCcw className="w-3 h-3 text-emerald-400" />
                <span>{resetFlash ? 'Reset!' : 'RESET'}</span>
              </button>
            </div>
          </div>

          {/* Bottom-Left Compact Mini Now Playing Card */}
          {currentTrack && (
            <div className="hidden md:block liquid-glass rounded-[18px] p-3 space-y-2.5">
              <div className="flex items-center gap-2.5">
                <img
                  src={currentTrack.cover || '/covers/cover-fallback.svg'}
                  alt={currentTrack.title}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallbackApplied) {
                      img.dataset.fallbackApplied = '1';
                      img.src = '/covers/cover-fallback.svg';
                    }
                  }}
                  className="w-10 h-10 rounded-[10px] object-cover shrink-0 border border-white/15"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-white truncate">{currentTrack.title}</div>
                  <div className="text-[11px] text-white/60 truncate">{currentTrack.artist}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void togglePlay()}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="w-8 h-8 rounded-full bg-[#10b981] text-black flex items-center justify-center hover:bg-emerald-400 transition-colors shrink-0 cursor-pointer shadow-[0_0_14px_rgba(16,185,129,0.4)]"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
                </button>
              </div>

              <div className="flex items-center justify-between text-white/65 px-0.5">
                <button
                  type="button"
                  onClick={() => void prevTrack()}
                  aria-label="Previous track"
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={toggleShuffle}
                  aria-label="Toggle shuffle"
                  aria-pressed={shuffle}
                  className={`transition-colors cursor-pointer ${
                    shuffle ? 'text-[#10b981]' : 'hover:text-white'
                  }`}
                >
                  <Shuffle className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void nextTrack()}
                  aria-label="Next track"
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void toggleFavorite(currentTrack, 'music')}
                  aria-label={isCurrentFavorite ? 'Remove from favorites' : 'Add to favorites'}
                  aria-pressed={isCurrentFavorite}
                  className={`transition-colors cursor-pointer ${
                    isCurrentFavorite ? 'text-[#10b981]' : 'hover:text-white'
                  }`}
                >
                  <Heart className={`w-3.5 h-3.5 ${isCurrentFavorite ? 'fill-current' : ''}`} />
                </button>
                <span className="text-[10px] font-mono text-white/50">
                  {formatTime(currentTime)}
                </span>
              </div>

              <div className="h-1 w-full rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#1db954] transition-[width] duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}
        </aside>

        {/* RIGHT MAIN CONTENT PANEL */}
        <section
          aria-label="Settings details"
          className="flex-none md:flex-1 flex flex-col min-w-0 md:overflow-y-auto no-scrollbar px-4 pt-4 pb-[max(24px,env(safe-area-inset-bottom))] sm:p-6 md:p-8 relative z-10"
        >
          {/* Top Bar */}
          <header className="flex flex-wrap items-center justify-between gap-3 pb-5 mb-5 border-b border-white/10">
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                {activeCategoryLabel}
              </h1>
              <p className="text-xs text-white/55 mt-0.5">
                {isSearching
                  ? `${visibleDescriptors.length} matching setting${visibleDescriptors.length === 1 ? '' : 's'}`
                  : 'Configure studio playback, Liquid Glass aesthetics, and local media sources.'}
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="liquid-glass rounded-full pl-3 pr-1.5 py-1 flex items-center gap-2.5">
                <div className="text-right leading-tight">
                  <div className="text-xs font-bold text-white max-w-[130px] truncate">{profileName}</div>
                  <div className="text-[10px] text-white/65 flex items-center justify-end gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                    <span>{favoriteIds.size} Saved</span>
                  </div>
                </div>
                <div className="w-7 h-7 rounded-full bg-[#10b981]/25 border border-emerald-400/50 text-emerald-300 text-xs font-extrabold flex items-center justify-center">
                  {profileInitial}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close settings"
                className="hidden md:flex liquid-pill w-9 h-9 items-center justify-center text-white/85 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Content Body */}
          {!isSearching && activeCategory === 'about' ? (
            <div className="space-y-6">
              <div className="liquid-glass rounded-[22px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-bold tracking-widest uppercase text-emerald-300 mb-2">
                    <ShieldCheck className="w-3 h-3" />
                    <span>Liquid Glass Hub</span>
                  </div>
                  <h3 className="text-lg font-extrabold text-white">All-in-One Studio Media Architecture</h3>
                  <p className="text-xs text-white/60 mt-1 max-w-xl">
                    Unified Hi-Fi music streaming, Verci synced lyrics, Watch Hub cinema & anime discovery, retro emulation, and local PC media indexing.
                  </p>
                </div>
              </div>

              {/* Live library & catalog counters grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {[
                  { label: 'Songs', value: tracks.length },
                  { label: 'Watch Titles', value: movies.length + tvShows.length },
                  { label: 'Anime', value: anime.length },
                  { label: 'Games', value: games.length },
                  { label: 'Manga', value: manga.length },
                  { label: 'Local Items', value: localTotalCount },
                  { label: 'Favorites', value: favoriteIds.size },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="liquid-glass rounded-[20px] p-4 flex flex-col justify-between border border-white/12"
                  >
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-white/55">
                      {stat.label}
                    </span>
                    <span className="text-2xl font-black text-white mt-1 tabular-nums">
                      {stat.value}
                    </span>
                  </div>
                ))}
              </div>

              {/* Quick-launch hub buttons */}
              <div className="liquid-glass rounded-[22px] p-5 space-y-3">
                <h3 className="text-sm font-bold text-white">Quick-Launch Hubs</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  {[
                    { label: 'Open Music', tab: 'music' as AppTab },
                    { label: 'Open Movies', tab: 'cinema' as AppTab },
                    { label: 'Open Anime', tab: 'anime' as AppTab },
                    { label: 'Open Games', tab: 'games' as AppTab },
                    { label: 'Open Manga', tab: 'manga' as AppTab },
                    { label: 'Open Library', tab: 'library' as AppTab },
                  ].map((hub) => (
                    <button
                      key={hub.tab}
                      type="button"
                      onClick={() => navigateAndClose(hub.tab)}
                      className="liquid-pill py-2.5 px-4 text-xs font-bold text-white hover:bg-[#10b981] hover:text-black hover:border-emerald-300 transition-all cursor-pointer"
                    >
                      {hub.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : visibleDescriptors.length === 0 ? (
            <div className="liquid-glass rounded-[24px] p-10 text-center space-y-3 my-auto">
              <Search className="w-8 h-8 text-white/40 mx-auto" />
              <div className="text-sm font-bold text-white">No settings match "{searchQuery.trim()}"</div>
              <p className="text-xs text-white/55">
                Try searching for volume, glass, lyrics, startup, torrent, or local folders.
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="liquid-pill px-4 py-2 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
              >
                Clear Search
              </button>
            </div>
          ) : (
            <div className="space-y-3.5 pb-4">
              {visibleDescriptors.map((item) => {
                const isWideControl =
                  item.id === 'cloud-sync' ||
                  item.id === 'glass-finish' ||
                  item.id === 'scan-local-media';

                return (
                  <section
                    key={item.id}
                    className={`liquid-glass rounded-[20px] p-4 sm:p-5 flex ${
                      isWideControl
                        ? 'flex-col gap-3.5'
                        : 'flex-col sm:flex-row sm:items-center justify-between gap-3.5'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      {isSearching && (
                        <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                          {item.categoryLabel}
                        </span>
                      )}
                      <h3 className="text-sm font-bold text-white">{item.title}</h3>
                      <p className="text-xs text-white/60 leading-relaxed">{item.description}</p>
                    </div>
                    <div className={isWideControl ? 'w-full' : 'shrink-0 flex items-center'}>
                      {item.render()}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
