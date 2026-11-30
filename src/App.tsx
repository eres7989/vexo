import React, { lazy, Suspense, useEffect } from 'react';
import { useAppStore } from './store/useAppStore';
import { useWatchPartyStore } from './store/useWatchPartyStore';
import { AdaptiveBackdrop, finishClass } from './components/glass/LiquidGlassUI';
import { AmbientEdgeGlow } from './components/glass/AmbientEdgeGlow';
import { DownloadChoiceModal } from './components/common/DownloadChoiceModal';
import { JoinWatchPartyModal } from './components/cinema/WatchPartyPanel';
import { WelcomeAuthModal } from './components/auth/WelcomeAuthModal';
import { FloatingDock } from './components/nav/FloatingDock';
import { MusicHubView } from './components/music/MusicHubView';
import { DetailViews } from './components/music/DetailViews';

// Lazy-loaded heavy views & modals
const CinemaHubView = lazy(() => import('./components/cinema/CinemaHubView').then(m => ({ default: m.CinemaHubView })));
const AnimeHubView = lazy(() => import('./components/anime/AnimeHubView').then(m => ({ default: m.AnimeHubView })));
const GamesHubView = lazy(() => import('./components/games/GamesHubView').then(m => ({ default: m.GamesHubView })));
const MangaHubView = lazy(() => import('./components/manga/MangaHubView').then(m => ({ default: m.MangaHubView })));
const LibraryView = lazy(() => import('./components/library/LibraryView').then(m => ({ default: m.LibraryView })));
const NowPlayingModal = lazy(() => import('./components/music/NowPlayingModal').then(m => ({ default: m.NowPlayingModal })));
const CinemaPlayerModal = lazy(() => import('./components/cinema/CinemaPlayerModal').then(m => ({ default: m.CinemaPlayerModal })));
const GamePlayerModal = lazy(() => import('./components/games/GamePlayerModal').then(m => ({ default: m.GamePlayerModal })));
const MangaReaderModal = lazy(() => import('./components/manga/MangaReaderModal').then(m => ({ default: m.MangaReaderModal })));
const SearchModal = lazy(() => import('./components/search/SearchModal').then(m => ({ default: m.SearchModal })));
const SettingsModal = lazy(() => import('./components/settings/SettingsModal').then(m => ({ default: m.SettingsModal })));
const PlaylistModal = lazy(() => import('./components/music/PlaylistModal').then(m => ({ default: m.PlaylistModal })));

export const App: React.FC = () => {
  const {
    activeTab,
    glassFinish,
    activePalette,
    currentTrack,
    loadInitialData,
    downloadChoiceTarget,
    closeDownloadChoice,
  } = useAppStore();

  useEffect(() => {
    void loadInitialData();
    const partyParam = new URLSearchParams(window.location.search).get('party');
    if (partyParam) {
      useWatchPartyStore.getState().joinParty(partyParam);
    }
  }, [loadInitialData]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeTab]);

  return (
    <div className={`min-h-[100dvh] relative overflow-x-clip ${finishClass(glassFinish)}`}>
      <AdaptiveBackdrop
        palette={activePalette}
        finish={glassFinish}
        coverUrl={currentTrack?.cover}
      />

      {/* Responsive Liquid Glass Shell (390px mobile -> 768px tablet -> 1440px+ desktop) */}
      <main className="w-full max-w-none mx-auto px-4 sm:px-6 lg:px-10 xl:px-12 2xl:px-16 pt-[max(12px,env(safe-area-inset-top))] md:pt-24 pb-[calc(11.5rem+env(safe-area-inset-bottom))] md:pb-28 min-h-[100dvh]">
        {activeTab === 'music' && <MusicHubView />}
        {activeTab === 'cinema' && (
          <Suspense fallback={null}>
            <CinemaHubView />
          </Suspense>
        )}
        {activeTab === 'anime' && (
          <Suspense fallback={null}>
            <AnimeHubView />
          </Suspense>
        )}
        {activeTab === 'games' && (
          <Suspense fallback={null}>
            <GamesHubView />
          </Suspense>
        )}
        {activeTab === 'manga' && (
          <Suspense fallback={null}>
            <MangaHubView />
          </Suspense>
        )}
        {activeTab === 'library' && (
          <Suspense fallback={null}>
            <LibraryView />
          </Suspense>
        )}
      </main>

      {/* Overlays & Modals */}
      <DetailViews />
      <FloatingDock />
      <Suspense fallback={null}>
        <NowPlayingModal />
      </Suspense>
      <Suspense fallback={null}>
        <CinemaPlayerModal />
      </Suspense>
      <Suspense fallback={null}>
        <GamePlayerModal />
      </Suspense>
      <Suspense fallback={null}>
        <MangaReaderModal />
      </Suspense>
      <Suspense fallback={null}>
        <SearchModal />
      </Suspense>
      <Suspense fallback={null}>
        <SettingsModal />
      </Suspense>
      <Suspense fallback={null}>
        <PlaylistModal />
      </Suspense>
      <DownloadChoiceModal target={downloadChoiceTarget} onClose={closeDownloadChoice} />
      <JoinWatchPartyModal />
      <WelcomeAuthModal />
      <AmbientEdgeGlow />
    </div>
  );
};

export default App;
