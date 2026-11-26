import React from 'react';
import {
  Clapperboard,
  FolderHeart,
  Gamepad2,
  Music2,
  Pause,
  Play,
  Search,
  Settings,
  SkipForward,
  Tv,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { AppTab, Track } from '../../types/media';
import { LiveMiniWaveform } from '../glass/LiquidGlassUI';

const NAV_ITEMS: { id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'music', label: 'Music', icon: Music2 },
  { id: 'cinema', label: 'Movies', icon: Clapperboard },
  { id: 'anime', label: 'Anime', icon: Tv },
  { id: 'games', label: 'Games', icon: Gamepad2 },
  { id: 'library', label: 'Library', icon: FolderHeart },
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
  <div className="pointer-events-auto liquid-chrome glass-sheen rounded-[26px] md:rounded-full px-3 md:px-4 py-2 flex items-center gap-3 transition-transform">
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

    <LiveMiniWaveform isPlaying={isPlaying} />

    <button
      type="button"
      aria-label={isPlaying ? 'Pause' : 'Play'}
      onClick={onTogglePlay}
      className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/15 transition cursor-pointer text-white shrink-0"
    >
      {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
    </button>

    <button
      type="button"
      aria-label="Next track"
      onClick={onNext}
      className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/15 transition cursor-pointer text-white/85 shrink-0"
    >
      <SkipForward className="w-4 h-4 fill-current" />
    </button>
  </div>
);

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

        {/* Right: Detached Circular Search & Settings Orbs */}
        <div className="pointer-events-auto flex items-center gap-1.5 lg:gap-2.5 shrink-0">
          <button
            type="button"
            aria-label="Global Search"
            onClick={() => setSearchOpen(true)}
            className="w-9 h-9 lg:w-11 lg:h-11 rounded-full liquid-chrome glass-sheen flex items-center justify-center text-white hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            type="button"
            aria-label="Open Settings"
            title="Settings"
            onClick={() => setSettingsOpen(true)}
            className="w-9 h-9 lg:w-11 lg:h-11 rounded-full liquid-chrome glass-sheen flex items-center justify-center text-white hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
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
      <div className="fixed bottom-0 left-0 right-0 z-40 md:hidden pointer-events-none pb-[max(14px,env(safe-area-inset-bottom))] px-3 sm:px-5">
        <div className="max-w-[500px] mx-auto flex flex-col gap-2.5">
          {currentTrack && (
            <MiniPlayerPill
              track={currentTrack}
              isPlaying={isPlaying}
              onExpand={() => setPlayerOpen(true)}
              onTogglePlay={() => void togglePlay()}
              onNext={() => void nextTrack()}
            />
          )}

          {/* BeatWave Floating Pill Tab Bar + Detached Circular Search & Settings Buttons */}
          <div className="flex items-center gap-2 pointer-events-auto">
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
                    className={`flex-1 min-w-0 py-2 px-0.5 rounded-full flex flex-col items-center justify-center gap-0.5 transition-all duration-150 cursor-pointer [text-shadow:0_1px_2px_rgba(0,0,0,0.45)] ${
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
              className="w-12 h-12 shrink-0 rounded-full liquid-chrome glass-sheen flex items-center justify-center text-white hover:scale-105 active:scale-95 transition-transform cursor-pointer"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>

            {/* Detached Circular Settings Glass Button */}
            <button
              type="button"
              aria-label="Open Settings"
              title="Settings"
              onClick={() => setSettingsOpen(true)}
              className="w-12 h-12 shrink-0 rounded-full liquid-chrome glass-sheen flex items-center justify-center text-white hover:scale-105 active:scale-95 transition-transform cursor-pointer"
            >
              <Settings className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
