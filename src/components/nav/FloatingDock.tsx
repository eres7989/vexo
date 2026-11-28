import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Clapperboard,
  Cloud,
  FolderHeart,
  Gamepad2,
  Music2,
  Pause,
  Play,
  Search,
  Settings,
  SkipForward,
  Tv,
  User,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { AppTab, Track } from '../../types/media';
import { LiveMiniWaveform } from '../glass/LiquidGlassUI';

const NAV_ITEMS: { id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'music', label: 'Music', icon: Music2 },
  { id: 'cinema', label: 'Movies', icon: Clapperboard },
  { id: 'anime', label: 'Anime', icon: Tv },
  { id: 'games', label: 'Games', icon: Gamepad2 },
  { id: 'manga', label: 'Manga', icon: BookOpen },
];

const DEFAULT_COVER = '/covers/cover-fallback.svg';

interface MiniPlayerPillProps {
  track: Track;
  isPlaying: boolean;
  onExpand: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
}

const MiniPlayerPill: React.FC<MiniPlayerPillProps> = ({
  track,
  isPlaying,
  onExpand,
  onTogglePlay,
  onNext,
}) => (
  <div className="pointer-events-auto liquid-chrome glass-sheen rounded-[26px] md:rounded-full px-3 md:px-4 py-2 flex items-center gap-2 sm:gap-3 transition-transform">
    <button
      type="button"
      onClick={onExpand}
      aria-label={`Open Now Playing: ${track.title} by ${track.artist}`}
      className="min-w-0 flex-1 flex items-center gap-3 text-left cursor-pointer rounded-full active:scale-[0.99] transition-transform"
    >
      <img
        src={track.cover || DEFAULT_COVER}
        alt={track.title}
        className="w-11 h-11 rounded-[14px] md:rounded-full object-cover shrink-0 shadow-md border border-white/15"
      />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold truncate leading-tight text-white">
          {track.title}
        </p>
        <p className="text-[12px] truncate text-white/65 leading-tight mt-0.5">
          {track.artist}
        </p>
      </div>
    </button>

    <div className="hidden sm:flex items-center shrink-0">
      <LiveMiniWaveform isPlaying={isPlaying} />
    </div>

    <button
      type="button"
      aria-label={isPlaying ? 'Pause' : 'Play'}
      onClick={onTogglePlay}
      className="w-11 h-11 md:w-9 md:h-9 rounded-full flex items-center justify-center hover:bg-white/15 transition cursor-pointer text-white shrink-0"
    >
      {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
    </button>

    <button
      type="button"
      aria-label="Next track"
      onClick={onNext}
      className="w-11 h-11 md:w-9 md:h-9 rounded-full flex items-center justify-center hover:bg-white/15 transition cursor-pointer text-white/85 shrink-0"
    >
      <SkipForward className="w-4 h-4 fill-current" />
    </button>
  </div>
);

interface ProfileMenuProps {
  direction: 'down' | 'up';
  hasMiniPlayer?: boolean;
  buttonClassName: string;
  iconClassName: string;
  activeTab: AppTab;
  profileName: string;
  cloudUser: { id: string; email: string } | null;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
}

const ProfileMenu: React.FC<ProfileMenuProps> = ({
  direction,
  hasMiniPlayer = false,
  buttonClassName,
  iconClassName,
  activeTab,
  profileName,
  cloudUser,
  onOpenLibrary,
  onOpenSettings,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const getMenuItems = () =>
      Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);

    const focusRaf = window.requestAnimationFrame(() => {
      getMenuItems()[0]?.focus();
    });

    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const handleFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (next && containerRef.current && !containerRef.current.contains(next)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (!menuRef.current?.contains(document.activeElement)) return;
      const items = getMenuItems();
      if (items.length === 0) return;

      const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(currentIdx + 1) % items.length]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(currentIdx - 1 + items.length) % items.length]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1]?.focus();
      }
    };

    const containerEl = containerRef.current;
    document.addEventListener('pointerdown', handlePointerDown);
    containerEl?.addEventListener('focusout', handleFocusOut);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusRaf);
      document.removeEventListener('pointerdown', handlePointerDown);
      containerEl?.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const initial = (profileName.trim()[0] || 'S').toUpperCase();
  const isLibraryActive = activeTab === 'library';

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Open profile menu"
        aria-haspopup="menu"
        aria-expanded={open}
        title={profileName}
        onClick={() => setOpen((prev) => !prev)}
        className={`relative ${buttonClassName}`}
      >
        <User className={iconClassName} />
        {cloudUser && (
          <span
            aria-hidden="true"
            className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-black/60 shadow-[0_0_8px_rgba(16,185,129,0.85)]"
          />
        )}
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Profile menu"
          className={`absolute right-0 w-64 z-50 ${
            direction === 'down'
              ? 'top-full mt-2.5 origin-top-right'
              : hasMiniPlayer
              ? 'bottom-[calc(100%+84px)] origin-bottom-right max-h-[min(70dvh,320px)] overflow-y-auto'
              : 'bottom-full mb-2.5 origin-bottom-right max-h-[min(70dvh,320px)] overflow-y-auto'
          }`}
        >
          <div className="liquid-glass-strong glass-sheen rounded-[22px] p-2 shadow-2xl border border-white/15">
          {/* Profile Header */}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenSettings();
            }}
            className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-[16px] text-left hover:bg-white/10 transition cursor-pointer"
          >
            <div className="w-9 h-9 rounded-full bg-emerald-500/20 border border-emerald-400/45 text-emerald-300 text-xs font-extrabold flex items-center justify-center shrink-0">
              {initial}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="text-[13px] font-bold text-white truncate">{profileName}</p>
                {cloudUser && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-[9px] font-bold uppercase tracking-wider text-emerald-300 shrink-0">
                    <Cloud className="w-2.5 h-2.5" />
                    <span>Synced</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-white/60 truncate mt-0.5">
                {cloudUser ? cloudUser.email : 'Local Studio • Sign in via Settings'}
              </p>
            </div>
          </button>

          <div role="separator" className="my-1.5 h-px bg-white/10" />

          {/* Library */}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onOpenLibrary();
              setOpen(false);
            }}
            className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-[14px] text-[13px] font-semibold transition cursor-pointer border ${
              isLibraryActive
                ? 'bg-emerald-500/20 text-white border-emerald-400/35 shadow-[0_0_14px_rgba(16,185,129,0.2)]'
                : 'text-white/85 hover:text-white hover:bg-white/10 border-transparent'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <FolderHeart className={`w-4 h-4 shrink-0 ${isLibraryActive ? 'text-emerald-300' : 'text-white/75'}`} />
              <span>Library</span>
            </span>
            {isLibraryActive && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
            )}
          </button>

          {/* Settings */}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onOpenSettings();
              setOpen(false);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[14px] text-[13px] font-semibold text-white/85 hover:text-white hover:bg-white/10 transition cursor-pointer mt-0.5 border border-transparent"
          >
            <Settings className="w-4 h-4 shrink-0 text-white/75" />
            <span>Settings</span>
          </button>
          </div>
        </div>
      )}
    </div>
  );
};

export const FloatingDock: React.FC = () => {
  const {
    activeTab,
    setTab,
    setSearchOpen,
    setSettingsOpen,
    currentTrack,
    isPlaying,
    togglePlay,
    nextTrack,
    setPlayerOpen,
    profileName,
    cloudUser,
  } = useAppStore();

  return (
    <>
      {/* Desktop & Tablet Top Floating Glass Header */}
      <header className="fixed top-4 left-0 right-0 px-4 lg:px-10 xl:px-12 2xl:px-16 z-40 hidden md:flex items-center justify-between gap-2 lg:gap-4 pointer-events-none">
        {/* Left: Brand Logo */}
        <button
          type="button"
          onClick={() => setTab('music')}
          aria-label="Home"
          className="pointer-events-auto liquid-chrome glass-sheen rounded-full px-3.5 py-2 flex items-center justify-center cursor-pointer hover:bg-white/15 transition shrink-0"
        >
          <img
            src="/brand-logo.png"
            alt=""
            className="h-6 lg:h-7 w-auto object-contain select-none drop-shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
          />
        </button>

        {/* Center: Floating Pill Nav */}
        <nav
          aria-label="Primary navigation"
          className="pointer-events-auto liquid-chrome glass-sheen rounded-full p-1 lg:p-1.5 flex items-center gap-0.5 lg:gap-1 shrink-0"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(item.id)}
                className={`px-2.5 lg:px-5 py-2 rounded-full flex items-center gap-1.5 lg:gap-2 text-xs lg:text-[13px] font-semibold whitespace-nowrap transition-all duration-150 cursor-pointer [text-shadow:0_1px_2px_rgba(0,0,0,0.45)] ${
                  active
                    ? 'liquid-active-pill text-white'
                    : 'text-white/80 hover:text-white hover:bg-white/10 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Detached Circular Search & Profile Orbs */}
        <div className="pointer-events-auto flex items-center gap-1.5 lg:gap-2.5 shrink-0">
          <button
            type="button"
            aria-label="Global Search"
            onClick={() => setSearchOpen(true)}
            className="w-9 h-9 lg:w-11 lg:h-11 rounded-full liquid-chrome glass-sheen flex items-center justify-center text-white hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          >
            <Search className="w-4 h-4" />
          </button>

          <ProfileMenu
            direction="down"
            buttonClassName="w-9 h-9 lg:w-11 lg:h-11 rounded-full liquid-chrome glass-sheen flex items-center justify-center text-white hover:scale-105 active:scale-95 transition-transform cursor-pointer"
            iconClassName="w-4 h-4"
            activeTab={activeTab}
            profileName={profileName}
            cloudUser={cloudUser}
            onOpenLibrary={() => setTab('library')}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </div>
      </header>

      {/* Desktop & Tablet Bottom Centered Floating Mini-Player Pill */}
      {currentTrack && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-[780px] xl:max-w-[840px] z-40 hidden md:block pointer-events-none">
          <MiniPlayerPill
            track={currentTrack}
            isPlaying={isPlaying}
            onExpand={() => setPlayerOpen(true)}
            onTogglePlay={() => void togglePlay()}
            onNext={() => void nextTrack()}
          />
        </div>
      )}

      {/* Mobile Bottom Floating Stack (< md) */}
      <div className="fixed bottom-0 left-0 right-0 z-40 md:hidden pointer-events-none pb-[max(14px,env(safe-area-inset-bottom))] px-2.5 sm:px-5">
        <div className="max-w-[500px] mx-auto flex flex-col gap-2.5">
          {currentTrack && (
            <div className="relative z-10">
              <MiniPlayerPill
                track={currentTrack}
                isPlaying={isPlaying}
                onExpand={() => setPlayerOpen(true)}
                onTogglePlay={() => void togglePlay()}
                onNext={() => void nextTrack()}
              />
            </div>
          )}

          {/* BeatWave Floating Pill Tab Bar + Detached Circular Search & Settings Buttons */}
          <div className="relative z-20 flex items-center gap-1.5 sm:gap-2 pointer-events-auto">
            <nav
              aria-label="Mobile primary navigation"
              className="flex-1 min-w-0 liquid-chrome glass-sheen rounded-full p-1 flex items-center justify-between"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setTab(item.id)}
                    className={`flex-1 min-w-0 min-h-[44px] py-1.5 px-0.5 rounded-full flex flex-col items-center justify-center gap-0.5 transition-all duration-150 cursor-pointer [text-shadow:0_1px_2px_rgba(0,0,0,0.45)] ${
                      active
                        ? 'liquid-active-pill text-white'
                        : 'text-white/75 hover:text-white border border-transparent'
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" />
                    <span className="text-[10px] font-medium tracking-tight">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Detached Circular Search Glass Button (BeatWave signature) */}
            <button
              type="button"
              aria-label="Global Search"
              onClick={() => setSearchOpen(true)}
              className="w-11 h-11 sm:w-12 sm:h-12 shrink-0 rounded-full liquid-chrome glass-sheen flex items-center justify-center text-white hover:scale-105 active:scale-95 transition-transform cursor-pointer"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>

            {/* Detached Circular Profile Glass Button */}
            <ProfileMenu
              direction="up"
              hasMiniPlayer={Boolean(currentTrack)}
              buttonClassName="w-11 h-11 sm:w-12 sm:h-12 shrink-0 rounded-full liquid-chrome glass-sheen flex items-center justify-center text-white hover:scale-105 active:scale-95 transition-transform cursor-pointer"
              iconClassName="w-[18px] h-[18px]"
              activeTab={activeTab}
              profileName={profileName}
              cloudUser={cloudUser}
              onOpenLibrary={() => setTab('library')}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          </div>
        </div>
      </div>
    </>
  );
};
