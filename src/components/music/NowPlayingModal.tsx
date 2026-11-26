import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Download,
  Film,
  Heart,
  Image as ImageIcon,
  ListMusic,
  ListPlus,
  MessageSquareQuote,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { formatTime, parseLrc } from '../../utils/lrcParser';
import { triggerTrackDownload } from '../../utils/musicDownload';
import { AdaptiveBackdrop } from '../glass/LiquidGlassUI';
import { GlassSeekBar } from './VisualizersAndSeek';
import { KineticLyricsView } from './KineticLyricsView';
import { MusicVideoStage, type StageVisualMode } from './MusicVideoStage';
import type { GlassFinish, LyricStyle, SeekBarStyle, VisualizerStyle } from '../../types/media';

type DesktopPanelTab = 'lyrics' | 'queue' | 'style';

export const NowPlayingModal: React.FC = () => {
  const {
    playerOpen,
    setPlayerOpen,
    currentTrack,
    isPlaying,
    togglePlay,
    nextTrack,
    prevTrack,
    currentTime,
    duration,
    seekTo,
    volume,
    setVolume,
    shuffle,
    repeat,
    toggleShuffle,
    toggleRepeat,
    lyricsMode,
    setLyricsMode,
    queueOpen,
    setQueueOpen,
    queue,
    playTrack,
    reorderQueue,
    removeFromQueue,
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
    favoriteIds,
    toggleFavorite,
    openPlaylistModal,
  } = useAppStore();

  const [showStyleSheet, setShowStyleSheet] = useState(false);
  const [desktopTab, setDesktopTab] = useState<DesktopPanelTab>('lyrics');
  const [stageVisualMode, setStageVisualMode] = useState<StageVisualMode>('video');
  const [lyricAlign, setLyricAlign] = useState<'left' | 'right'>('right');
  const [downloadedFeedback, setDownloadedFeedback] = useState(false);
  const downloadTimerRef = useRef<number | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );

  useEffect(() => {
    setDownloadedFeedback(false);
    if (downloadTimerRef.current !== null) {
      window.clearTimeout(downloadTimerRef.current);
      downloadTimerRef.current = null;
    }
  }, [currentTrack?.id]);

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) {
        window.clearTimeout(downloadTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Close on Escape key (only if PlaylistModal is not open above it)
  useEffect(() => {
    if (!playerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useAppStore.getState().playlistModalOpen) {
        setPlayerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playerOpen, setPlayerOpen]);

  // Sync desktop tab if queueOpen / lyricsMode are changed externally
  useEffect(() => {
    if (queueOpen) setDesktopTab('queue');
    else if (showStyleSheet) setDesktopTab('style');
    else if (lyricsMode) setDesktopTab('lyrics');
  }, [queueOpen, lyricsMode, showStyleSheet]);

  const parsedLyrics = useMemo(() => parseLrc(currentTrack?.syncedLyrics), [currentTrack?.syncedLyrics]);

  if (!playerOpen || !currentTrack) return null;

  const isFav = favoriteIds.has(currentTrack.id);
  const remaining = Math.max(0, (duration || 0) - currentTime);

  const handleDownloadCurrent = () => {
    if (!triggerTrackDownload(currentTrack)) return;
    setDownloadedFeedback(true);
    if (downloadTimerRef.current !== null) {
      window.clearTimeout(downloadTimerRef.current);
    }
    downloadTimerRef.current = window.setTimeout(() => {
      setDownloadedFeedback(false);
      downloadTimerRef.current = null;
    }, 1500);
  };

  const renderTrackActionPills = (sizeClass = 'w-11 h-11') => (
    <>
      <button
        type="button"
        onClick={() => openPlaylistModal(currentTrack)}
        aria-label="Add to playlist"
        title="Add to playlist"
        className={`${sizeClass} shrink-0 rounded-full liquid-pill flex items-center justify-center cursor-pointer text-white/85 hover:text-white transition`}
      >
        <ListPlus className="w-4 h-4" />
      </button>
      {currentTrack.source !== 'synth' && (
        <button
          type="button"
          onClick={handleDownloadCurrent}
          aria-label="Download song"
          title="Download song"
          className={`${sizeClass} shrink-0 rounded-full liquid-pill flex items-center justify-center cursor-pointer transition ${
            downloadedFeedback ? 'text-emerald-400' : 'text-white/85 hover:text-white'
          }`}
        >
          {downloadedFeedback ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
        </button>
      )}
    </>
  );

  const selectDesktopTab = (tab: DesktopPanelTab) => {
    setDesktopTab(tab);
    if (tab === 'queue') {
      setQueueOpen(true);
      setShowStyleSheet(false);
    } else if (tab === 'style') {
      setQueueOpen(false);
      setShowStyleSheet(true);
    } else {
      setQueueOpen(false);
      setShowStyleSheet(false);
      setLyricsMode(true);
    }
  };

  const renderArtStage = (maxWidthClass: string) => (
    <div className="flex flex-col items-center justify-center gap-3.5 w-full">
      <div
        className={`relative w-full ${
          stageVisualMode === 'lyrics' ? 'aspect-video rounded-[22px]' : `${maxWidthClass} aspect-square rounded-[28px]`
        } overflow-hidden shadow-[0_24px_64px_rgba(0,0,0,0.6)] border border-white/20 bg-black`}
      >
        <MusicVideoStage
          track={currentTrack}
          isPlaying={isPlaying}
          currentTime={currentTime}
          visualMode={stageVisualMode}
          compact
        />
      </div>
      {renderStageModePills(true)}
    </div>
  );

  const renderQueueBody = () => (
    <div className="flex-1 overflow-y-auto no-scrollbar space-y-2 pr-0.5">
      {queue.map((item, idx) => {
        const active = item.id === currentTrack.id;
        return (
          <div
            key={`${item.id}-${idx}`}
            className={`flex items-center gap-3 p-2 rounded-[18px] transition ${
              active ? 'bg-white/18 border border-white/25' : 'bg-white/5 hover:bg-white/10'
            }`}
          >
            <button
              type="button"
              onClick={() => void playTrack(item, queue)}
              className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
            >
              <img
                src={item.cover || '/covers/cover-fallback.svg'}
                alt={item.title}
                className="w-11 h-11 rounded-[12px] object-cover shrink-0"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{item.title}</p>
                <p className="text-xs text-white/60 truncate">{item.artist}</p>
              </div>
            </button>
            <div className="flex items-center gap-1">
              {idx > 0 && (
                <button
                  type="button"
                  onClick={() => reorderQueue(idx, idx - 1)}
                  aria-label="Move up"
                  className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer text-white/70"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
              )}
              {idx < queue.length - 1 && (
                <button
                  type="button"
                  onClick={() => reorderQueue(idx, idx + 1)}
                  aria-label="Move down"
                  className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer text-white/70"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              )}
              {!active && (
                <button
                  type="button"
                  onClick={() => removeFromQueue(item.id)}
                  aria-label="Remove from queue"
                  className="p-1.5 rounded-full hover:bg-rose-500/30 cursor-pointer text-white/65"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderLyricsBody = (theaterMode = false) => (
    <KineticLyricsView
      parsedLyrics={parsedLyrics}
      plainLyrics={currentTrack.plainLyrics}
      currentTime={currentTime}
      isPlaying={isPlaying}
      onSeek={seekTo}
      accentColor={activePalette.accent}
      secondaryColor={activePalette.secondary}
      lyricStyle={lyricStyle}
      onChangeLyricStyle={setLyricStyle}
      trackId={currentTrack.id}
      align={theaterMode ? lyricAlign : 'left'}
      onChangeAlign={theaterMode ? setLyricAlign : undefined}
      theaterMode={theaterMode}
    />
  );

  const renderStyleControls = (showCloseButton: boolean) => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wider text-white/75 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5" /> Music Pro Styles
        </span>
        {showCloseButton && (
          <button
            type="button"
            onClick={() => setShowStyleSheet(false)}
            className="text-xs text-white/70 hover:text-white cursor-pointer"
          >
            Close
          </button>
        )}
      </div>

      {/* 4 Finishes */}
      <div>
        <p className="text-[11px] text-white/60 mb-1.5">4 Glass Finishes</p>
        <div className="grid grid-cols-4 gap-1.5">
          {(['adaptive', 'clear', 'obsidian', 'sand'] as GlassFinish[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setGlassFinish(f)}
              className={`py-1.5 rounded-full text-[11px] font-semibold capitalize cursor-pointer transition ${
                glassFinish === f ? 'bg-white text-black' : 'bg-white/10 text-white/80 hover:bg-white/15'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* 3 Seek Bar Styles */}
      <div>
        <p className="text-[11px] text-white/60 mb-1.5">3 Seek Bar Styles</p>
        <div className="grid grid-cols-3 gap-1.5">
          {(['liquid', 'waveform', 'glow'] as SeekBarStyle[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSeekBarStyle(s)}
              className={`py-1.5 rounded-full text-[11px] font-semibold capitalize cursor-pointer transition ${
                seekBarStyle === s ? 'bg-white text-black' : 'bg-white/10 text-white/80 hover:bg-white/15'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* 3 Visualizer Styles */}
      <div>
        <p className="text-[11px] text-white/60 mb-1.5">3 Visualizer Styles</p>
        <div className="grid grid-cols-3 gap-1.5">
          {(['bars', 'halo', 'wave'] as VisualizerStyle[]).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setVisualizerStyle(v)}
              className={`py-1.5 rounded-full text-[11px] font-semibold capitalize cursor-pointer transition ${
                visualizerStyle === v ? 'bg-white text-black' : 'bg-white/10 text-white/80 hover:bg-white/15'
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {/* Lyric Style (Verci) */}
      <div>
        <p className="text-[11px] text-white/60 mb-1.5">Lyric Style (Verci)</p>
        <div className="grid grid-cols-4 gap-1.5">
          {(['kinetic', 'neon', 'typewriter', 'classic'] as LyricStyle[]).map((ls) => (
            <button
              key={ls}
              type="button"
              onClick={() => {
                setLyricStyle(ls);
                setLyricsMode(true);
              }}
              className={`py-1.5 rounded-full text-[11px] font-semibold capitalize cursor-pointer transition ${
                lyricStyle === ls ? 'bg-white text-black' : 'bg-white/10 text-white/80 hover:bg-white/15'
              }`}
            >
              {ls}
            </button>
          ))}
        </div>
      </div>

      {/* Ambient Edge Lighting (Lumn) */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <p className="text-[11px] text-white/60">Ambient Edge Lighting (Lumn)</p>
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
              edgeGlowEnabled
                ? 'bg-emerald-400/15 text-emerald-200 border-emerald-300/30'
                : 'bg-white/8 text-white/55 border-white/15'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                edgeGlowEnabled ? 'bg-emerald-300 animate-pulse' : 'bg-white/40'
              }`}
            />
            {edgeGlowEnabled ? 'Live' : 'Off'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setEdgeGlowEnabled(true)}
            className={`py-1.5 rounded-full text-[11px] font-semibold cursor-pointer transition ${
              edgeGlowEnabled ? 'bg-white text-black' : 'bg-white/10 text-white/80 hover:bg-white/15'
            }`}
          >
            On
          </button>
          <button
            type="button"
            onClick={() => setEdgeGlowEnabled(false)}
            className={`py-1.5 rounded-full text-[11px] font-semibold cursor-pointer transition ${
              !edgeGlowEnabled ? 'bg-white text-black' : 'bg-white/10 text-white/80 hover:bg-white/15'
            }`}
          >
            Off
          </button>
        </div>
      </div>
    </div>
  );

  const renderSeekBar = () => (
    <div>
      <GlassSeekBar
        styleMode={seekBarStyle}
        currentTime={currentTime}
        duration={duration}
        onSeek={seekTo}
      />
      <div className="flex items-center justify-between text-[11px] font-medium text-white/60 px-0.5">
        <span>{formatTime(currentTime)}</span>
        <span>-{formatTime(remaining)}</span>
      </div>
    </div>
  );

  const renderTransport = () => (
    <div className="flex items-center justify-between px-1">
      <button
        type="button"
        onClick={toggleShuffle}
        aria-label="Shuffle"
        className={`w-10 h-10 rounded-full flex items-center justify-center cursor-pointer transition ${
          shuffle ? 'text-white bg-white/20' : 'text-white/60 hover:text-white'
        }`}
      >
        <Shuffle className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={() => void prevTrack()}
        aria-label="Previous track"
        className="w-12 h-12 rounded-full flex items-center justify-center text-white hover:bg-white/10 cursor-pointer"
      >
        <SkipBack className="w-6 h-6 fill-current" />
      </button>

      <button
        type="button"
        onClick={() => void togglePlay()}
        aria-label={isPlaying ? 'Pause' : 'Play'}
        className="w-16 h-16 rounded-full liquid-glass-strong glass-sheen flex items-center justify-center text-white shadow-2xl hover:scale-105 active:scale-95 transition cursor-pointer"
      >
        {isPlaying ? <Pause className="w-7 h-7 fill-current" /> : <Play className="w-7 h-7 fill-current ml-0.5" />}
      </button>

      <button
        type="button"
        onClick={() => void nextTrack()}
        aria-label="Next track"
        className="w-12 h-12 rounded-full flex items-center justify-center text-white hover:bg-white/10 cursor-pointer"
      >
        <SkipForward className="w-6 h-6 fill-current" />
      </button>

      <button
        type="button"
        onClick={toggleRepeat}
        aria-label="Repeat"
        className={`w-10 h-10 rounded-full flex items-center justify-center cursor-pointer transition ${
          repeat ? 'text-white bg-white/20' : 'text-white/60 hover:text-white'
        }`}
      >
        <Repeat className="w-4 h-4" />
      </button>
    </div>
  );

  const STAGE_MODES: Array<{ id: StageVisualMode; label: string; icon: React.ReactNode }> = [
    { id: 'video', label: 'Video', icon: <Film className="w-3 h-3" /> },
    { id: 'art', label: 'Cover', icon: <ImageIcon className="w-3 h-3" /> },
    { id: 'lyrics', label: 'Lyrics', icon: <MessageSquareQuote className="w-3 h-3" /> },
  ];

  const renderStageModePills = (compactMode = false) => (
    <div
      role="group"
      aria-label="Stage visual mode"
      className="inline-flex items-center gap-0.5 liquid-glass rounded-full p-1"
    >
      {STAGE_MODES.map((m) => {
        const active = stageVisualMode === m.id;
        return (
          <button
            key={m.id}
            type="button"
            aria-pressed={active}
            onClick={() => setStageVisualMode(m.id)}
            className={`${
              compactMode ? 'px-2.5 py-1 text-[10px]' : 'px-3 py-1 text-[11px]'
            } rounded-full font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              active ? 'bg-white text-black shadow-sm' : 'text-white/75 hover:text-white hover:bg-white/10'
            }`}
          >
            {m.icon}
            {m.label}
          </button>
        );
      })}
    </div>
  );

  const renderDesktopTabBar = () => (
    <div className="flex items-center gap-1.5 liquid-glass p-1 rounded-full">
      <button
        type="button"
        onClick={() => selectDesktopTab('lyrics')}
        className={`px-4 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
          desktopTab === 'lyrics' ? 'bg-white text-black shadow-sm' : 'text-white/75 hover:text-white'
        }`}
      >
        <MessageSquareQuote className="w-3.5 h-3.5" />
        Lyrics Theater
      </button>
      <button
        type="button"
        onClick={() => selectDesktopTab('queue')}
        className={`px-4 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
          desktopTab === 'queue' ? 'bg-white text-black shadow-sm' : 'text-white/75 hover:text-white'
        }`}
      >
        <ListMusic className="w-3.5 h-3.5" />
        Up Next ({queue.length})
      </button>
      <button
        type="button"
        onClick={() => selectDesktopTab('style')}
        className={`px-4 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
          desktopTab === 'style' ? 'bg-white text-black shadow-sm' : 'text-white/75 hover:text-white'
        }`}
      >
        <Sparkles className="w-3.5 h-3.5" />
        Music Pro Style
      </button>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Music player"
      className="fixed inset-0 z-50 flex flex-col justify-between overflow-hidden"
    >
      <AdaptiveBackdrop palette={activePalette} finish={glassFinish} coverUrl={currentTrack.cover} />

      {/* Main Content Container */}
      <div className="relative z-10 max-w-[480px] lg:max-w-none w-full mx-auto h-full flex flex-col px-5 lg:px-10 xl:px-14 2xl:px-20 pt-[max(16px,env(safe-area-inset-top))] pb-[max(20px,env(safe-area-inset-bottom))]">
        {/* Top Bar */}
        <div className="flex items-center justify-between py-2 shrink-0 gap-3">
          <button
            type="button"
            onClick={() => setPlayerOpen(false)}
            aria-label="Close player"
            className="w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer shrink-0"
          >
            <ChevronDown className="w-5 h-5" />
          </button>

          {/* Mobile Title Badge */}
          <div className="text-center min-w-0 px-3 lg:hidden">
            <p className="text-xs font-semibold uppercase tracking-widest text-white/65 truncate">
              {lyricsMode ? 'Lyrics' : currentTrack.artist}
            </p>
          </div>

          {/* Desktop 1-Click Tab Switcher */}
          <div className="hidden lg:flex items-center justify-center min-w-0">
            {renderDesktopTabBar()}
          </div>

          <button
            type="button"
            onClick={() => {
              setShowStyleSheet((v) => {
                const next = !v;
                if (next) {
                  setQueueOpen(false);
                  setDesktopTab('style');
                } else {
                  setDesktopTab(queueOpen ? 'queue' : 'lyrics');
                }
                return next;
              });
            }}
            aria-label="Customize finishes, seek bars, visualizers"
            className={`w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer shrink-0 ${
              showStyleSheet ? 'bg-white/25' : ''
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>

        {/* DESKTOP SPLIT STAGE (lg+) — mounted exclusively on desktop to avoid duplicate video streams */}
        {isDesktop ? (
          desktopTab === 'lyrics' ? (
            <div className="grid grid-cols-12 flex-1 min-h-0 rounded-[32px] liquid-glass-strong overflow-hidden relative shadow-2xl mt-2 mb-1">
            {/* Unified full-card atmospheric base across all 12 columns */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
              <img
                src={currentTrack.cover || '/covers/cover-fallback.svg'}
                alt=""
                className="w-full h-full object-cover scale-125 blur-3xl opacity-35 saturate-150"
              />
              <div
                className="absolute inset-0 opacity-45"
                style={{
                  background: `radial-gradient(circle at 78% 28%, ${activePalette.accent}38 0%, transparent 58%), radial-gradient(circle at 35% 75%, ${activePalette.primary}44 0%, transparent 62%)`,
                }}
              />
              <div className="absolute inset-0 bg-black/55" />
            </div>

            {/* Visual stage: full-bleed in Lyrics Video mode, or softly masked past center in Video/Cover mode */}
            <div
              className={
                stageVisualMode === 'lyrics'
                  ? 'pointer-events-none absolute inset-0 w-full h-full z-[1]'
                  : 'pointer-events-none absolute inset-y-0 left-0 w-[64%] z-[1]'
              }
              style={
                stageVisualMode === 'lyrics'
                  ? undefined
                  : {
                      maskImage:
                        'linear-gradient(to right, #000 0%, #000 50%, rgba(0,0,0,0.65) 70%, rgba(0,0,0,0.2) 86%, transparent 100%)',
                      WebkitMaskImage:
                        'linear-gradient(to right, #000 0%, #000 50%, rgba(0,0,0,0.65) 70%, rgba(0,0,0,0.2) 86%, transparent 100%)',
                    }
              }
            >
              <MusicVideoStage
                track={currentTrack}
                isPlaying={isPlaying}
                currentTime={currentTime}
                visualMode={stageVisualMode}
                blendRightEdge={stageVisualMode !== 'lyrics'}
              />
            </div>

            {/* Left Side: Top Mode Pills + Compact Player Dock */}
            <div
              className={`relative z-10 flex flex-col justify-between overflow-hidden ${
                stageVisualMode === 'lyrics' ? 'lg:col-span-12' : 'lg:col-span-6'
              }`}
            >
              {/* Feathered Blend Scrims */}
              {stageVisualMode === 'lyrics' ? (
                <>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-24 z-[3] bg-gradient-to-b from-black/55 via-black/20 to-transparent"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-44 z-[3] bg-gradient-to-t from-black/85 via-black/40 to-transparent"
                  />
                </>
              ) : (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-56 z-[3] bg-gradient-to-t from-black/80 via-black/30 to-transparent"
                  style={{
                    maskImage: 'linear-gradient(to right, #000 0%, #000 72%, transparent 100%)',
                    WebkitMaskImage: 'linear-gradient(to right, #000 0%, #000 72%, transparent 100%)',
                  }}
                />
              )}

              {/* Top-Left Visual Mode Switcher + Live Video Badge floating over full-bleed stage */}
              <div className="relative z-10 p-5 xl:p-7 flex items-center justify-between gap-3 flex-wrap shrink-0">
                {renderStageModePills()}
                {(stageVisualMode === 'video' || stageVisualMode === 'lyrics') && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full liquid-glass text-[11px] font-semibold text-white/90">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-white/50'
                      }`}
                    />
                    {stageVisualMode === 'lyrics' ? 'Lyrics Video' : 'Official Video'}
                  </span>
                )}
              </div>

              {/* Bottom-Left Compact Player Dock */}
              <div className="relative z-10 p-5 xl:p-7 space-y-3 mt-auto shrink-0">
                {/* Compact Track Pill + Favorite */}
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-3 flex-1 min-w-0 liquid-glass rounded-[18px] p-2 pr-4">
                    <img
                      src={currentTrack.cover || '/covers/cover-fallback.svg'}
                      alt={currentTrack.title}
                      className="w-12 h-12 rounded-[12px] object-cover shrink-0 shadow-md"
                    />
                    <div className="min-w-0">
                      <p className="text-sm xl:text-base font-bold truncate">{currentTrack.title}</p>
                      <p className="text-xs text-white/70 truncate">{currentTrack.artist}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void toggleFavorite(currentTrack, 'music')}
                    aria-label="Favorite track"
                    className={`w-11 h-11 shrink-0 rounded-full liquid-pill flex items-center justify-center cursor-pointer ${
                      isFav ? 'text-rose-400' : 'text-white/85'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                  </button>
                  {renderTrackActionPills('w-11 h-11')}
                </div>

                {/* Seek Bar */}
                {renderSeekBar()}

                {/* Compact Transport & Volume Bar */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1 xl:gap-1.5">
                    <button
                      type="button"
                      onClick={toggleShuffle}
                      aria-label="Shuffle"
                      className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition ${
                        shuffle ? 'text-white bg-white/20' : 'text-white/65 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      <Shuffle className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void prevTrack()}
                      aria-label="Previous track"
                      className="w-10 h-10 rounded-full flex items-center justify-center text-white hover:bg-white/10 cursor-pointer transition"
                    >
                      <SkipBack className="w-5 h-5 fill-current" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void togglePlay()}
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                      className="w-12 h-12 rounded-full liquid-glass-strong glass-sheen flex items-center justify-center text-white shadow-xl hover:scale-105 active:scale-95 transition cursor-pointer"
                    >
                      {isPlaying ? (
                        <Pause className="w-5 h-5 fill-current" />
                      ) : (
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void nextTrack()}
                      aria-label="Next track"
                      className="w-10 h-10 rounded-full flex items-center justify-center text-white hover:bg-white/10 cursor-pointer transition"
                    >
                      <SkipForward className="w-5 h-5 fill-current" />
                    </button>
                    <button
                      type="button"
                      onClick={toggleRepeat}
                      aria-label="Repeat"
                      className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition ${
                        repeat ? 'text-white bg-white/20' : 'text-white/65 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      <Repeat className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Compact Volume Pill */}
                  <div className="liquid-glass rounded-full px-3 py-1.5 flex items-center gap-2 w-32 xl:w-40 shrink-0">
                    <Volume2 className="w-3.5 h-3.5 text-white/70 shrink-0" />
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={volume}
                      onChange={(e) => setVolume(parseFloat(e.target.value))}
                      aria-label="Volume"
                      className="w-full accent-white h-1 bg-white/25 rounded-full cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Right Side: Oversized Kinetic Synced Lyrics Stage (hidden when viewing Lyrics Video) */}
            {stageVisualMode !== 'lyrics' && (
              <div className="lg:col-span-6 relative z-10 flex flex-col min-h-0 p-6 xl:p-8">
                <div className="relative z-10 flex-1 min-h-0 flex flex-col">
                  {renderLyricsBody(true)}
                </div>
              </div>
            )}
          </div>
        ) : (
            <div className="grid grid-cols-12 gap-8 lg:gap-10 xl:gap-14 items-start flex-1 min-h-0 py-4">
            {/* Left Stage: Art / Video Stage + Info + Seek + Transport + Volume */}
            <div className="lg:col-span-5 flex flex-col justify-center space-y-5 my-auto">
              <div className="flex flex-col items-center justify-center gap-3">
                <div
                  className={`relative w-full ${
                    stageVisualMode === 'lyrics'
                      ? 'max-w-[520px] aspect-video rounded-[22px]'
                      : 'max-w-[360px] xl:max-w-[420px] 2xl:max-w-[460px] aspect-square rounded-[28px]'
                  } overflow-hidden shadow-[0_24px_64px_rgba(0,0,0,0.6)] border border-white/20 bg-black`}
                >
                  <MusicVideoStage
                    track={currentTrack}
                    isPlaying={isPlaying}
                    currentTime={currentTime}
                    visualMode={stageVisualMode}
                  />
                </div>
                {renderStageModePills()}
              </div>

              {/* Track Info + Favorite */}
              <div className="flex items-center gap-3">
                <div className="flex-1 min-w-0 liquid-glass rounded-[22px] px-4 py-2.5">
                  <p className="text-base font-bold truncate">{currentTrack.title}</p>
                  <p className="text-xs text-white/65 truncate">{currentTrack.artist}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleFavorite(currentTrack, 'music')}
                  aria-label="Favorite track"
                  className={`w-12 h-12 shrink-0 rounded-full liquid-pill flex items-center justify-center cursor-pointer ${
                    isFav ? 'text-rose-400' : 'text-white/85'
                  }`}
                >
                  <Heart className={`w-5 h-5 ${isFav ? 'fill-current' : ''}`} />
                </button>
                {renderTrackActionPills('w-12 h-12')}
              </div>

              {renderSeekBar()}
              {renderTransport()}

              {/* Volume Slider */}
              <div className="liquid-glass rounded-full px-4 py-2.5 flex items-center gap-3">
                <Volume2 className="w-4 h-4 text-white/70 shrink-0" />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={volume}
                  onChange={(e) => setVolume(parseFloat(e.target.value))}
                  aria-label="Volume"
                  className="w-full accent-white h-1.5 bg-white/25 rounded-full cursor-pointer"
                />
                <span className="text-[11px] font-medium text-white/60 w-9 text-right">
                  {Math.round(volume * 100)}%
                </span>
              </div>
            </div>

            {/* Right Stage: Queue / Music Pro Style Card */}
            <div className="lg:col-span-7 w-full h-full max-h-[calc(100vh-110px)] liquid-glass-strong rounded-[30px] p-6 flex flex-col overflow-hidden">
              <div className="flex items-center justify-between gap-2 pb-4 border-b border-white/10 shrink-0">
                <p className="text-sm font-bold tracking-tight">
                  {desktopTab === 'queue' ? 'Up Next Queue' : 'Music Pro Style'}
                </p>
                <span className="text-[11px] text-white/50 hidden xl:inline">Esc to close</span>
              </div>

              <div className="flex-1 min-h-0 flex flex-col pt-3 overflow-hidden">
                {desktopTab === 'queue' && (
                  <>
                    <p className="text-xs text-white/60 mb-3 shrink-0">
                      {queue.length} tracks • Click to play, reorder, or remove
                    </p>
                    {renderQueueBody()}
                  </>
                )}
                {desktopTab === 'style' && (
                  <div className="overflow-y-auto no-scrollbar py-2">
                    {renderStyleControls(false)}
                  </div>
                )}
              </div>
            </div>
          </div>
          )
        ) : (
          /* MOBILE SINGLE-COLUMN PLAYER (< lg) — mounted exclusively on < 1024px */
          <div className="flex-1 min-h-0 flex flex-col justify-between overflow-y-auto no-scrollbar">
          <div className="flex-1 min-h-0 flex flex-col overflow-y-auto no-scrollbar my-2 relative">
            <div
              className={`my-auto w-full flex flex-col ${
                (queueOpen || lyricsMode) && !showStyleSheet ? 'h-full min-h-0' : ''
              }`}
            >
              {queueOpen ? (
                <div
                  className={`${
                    showStyleSheet ? 'h-[260px]' : 'h-full'
                  } min-h-0 liquid-glass-strong rounded-[28px] p-4 flex flex-col overflow-hidden`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h3 className="text-base font-bold">Up Next Queue</h3>
                      <p className="text-xs text-white/60">{queue.length} tracks • Tap to play or reorder</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQueueOpen(false)}
                      className="liquid-pill px-3 py-1 text-xs font-medium cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                  {renderQueueBody()}
                </div>
              ) : lyricsMode ? (
                showStyleSheet ? (
                  <div className="h-[260px] min-h-0">{renderLyricsBody(false)}</div>
                ) : (
                  <div className="flex-1 min-h-0 flex flex-col justify-center">
                    {/* Compact 16:9 Music Video / Cover / Full Lyrics Video Stage */}
                    <div
                      className={`relative aspect-video w-full rounded-[22px] overflow-hidden shrink-0 border border-white/15 shadow-xl bg-black ${
                        stageVisualMode === 'lyrics' ? '' : 'mb-3'
                      }`}
                    >
                      <MusicVideoStage
                        track={currentTrack}
                        isPlaying={isPlaying}
                        currentTime={currentTime}
                        visualMode={stageVisualMode}
                        compact
                      />
                      <div className="absolute top-2.5 left-2.5 z-10">
                        {renderStageModePills(true)}
                      </div>
                    </div>
                    {stageVisualMode !== 'lyrics' && (
                      <div className="flex-1 min-h-0">{renderLyricsBody(false)}</div>
                    )}
                  </div>
                )
              ) : (
                renderArtStage('max-w-[330px]')
              )}

              {showStyleSheet && (
                <div className="w-full liquid-glass-strong rounded-[26px] p-4 z-20 mt-3 shrink-0">
                  {renderStyleControls(true)}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Floating Glass Controls Dock */}
          <div className="space-y-3 pt-1 shrink-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <div className="flex-1 min-w-0 liquid-glass rounded-[22px] px-3.5 sm:px-4 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{currentTrack.title}</p>
                  <p className="text-xs text-white/65 truncate">{currentTrack.artist}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setQueueOpen(false);
                  setLyricsMode(!lyricsMode);
                }}
                aria-label="Toggle Lyrics"
                className={`w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-full liquid-pill flex items-center justify-center cursor-pointer ${
                  lyricsMode && !queueOpen ? 'bg-white text-black' : 'text-white/85'
                }`}
              >
                <MessageSquareQuote className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setQueueOpen(!queueOpen)}
                aria-label="Toggle Queue"
                className={`w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-full liquid-pill flex items-center justify-center cursor-pointer ${
                  queueOpen ? 'bg-white text-black' : 'text-white/85'
                }`}
              >
                <ListMusic className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void toggleFavorite(currentTrack, 'music')}
                aria-label="Favorite track"
                className={`w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-full liquid-pill flex items-center justify-center cursor-pointer ${
                  isFav ? 'text-rose-400' : 'text-white/85'
                }`}
              >
                <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
              </button>
              {renderTrackActionPills('w-10 h-10 sm:w-11 sm:h-11')}
            </div>

            {renderSeekBar()}
            {renderTransport()}

            <div className="liquid-glass rounded-full px-4 py-2 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setQueueOpen(false);
                  setLyricsMode(!lyricsMode);
                }}
                className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                  lyricsMode && !queueOpen ? 'bg-white text-black' : 'text-white/80 hover:text-white'
                }`}
              >
                <MessageSquareQuote className="w-3.5 h-3.5" />
                Lyrics
              </button>

              <div className="flex items-center gap-2 flex-1 max-w-[140px]">
                <Volume2 className="w-3.5 h-3.5 text-white/65 shrink-0" />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={volume}
                  onChange={(e) => setVolume(parseFloat(e.target.value))}
                  aria-label="Volume"
                  className="w-full accent-white h-1 bg-white/25 rounded-full cursor-pointer"
                />
              </div>

              <button
                type="button"
                onClick={() => setQueueOpen(!queueOpen)}
                className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                  queueOpen ? 'bg-white text-black' : 'text-white/80 hover:text-white'
                }`}
              >
                <ListMusic className="w-3.5 h-3.5" />
                Queue
              </button>
            </div>
          </div>
          </div>
        )}
      </div>
    </div>
  );
};
