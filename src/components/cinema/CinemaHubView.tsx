import React, { useMemo } from 'react';
import { Users } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useWatchPartyStore } from '../../store/useWatchPartyStore';
import type { CinemaItem } from '../../types/media';
import { WatchHeroBillboard } from './WatchHeroBillboard';
import { WatchHubSkeleton } from './WatchHubSkeleton';
import { WatchMediaRail } from './WatchMediaRail';

export const CinemaHubView: React.FC = () => {
  const { watchHub, watchHubLoading, movies, tvShows, openCinema, favoriteIds, toggleFavorite } = useAppStore();
  const { roomCode, setJoinModalOpen, setDrawerOpen } = useWatchPartyStore();

  const handleToggleFavorite = (item: CinemaItem) => {
    void toggleFavorite(item, 'movie');
  };

  const showcaseData = useMemo(() => {
    const hero = watchHub?.hero?.length ? watchHub.hero : movies.slice(0, 5);
    const moviesRail = watchHub?.movies?.length ? watchHub.movies : movies;
    const top10 = watchHub?.top10?.length ? watchHub.top10 : movies.slice(0, 10);
    const tvSeries = watchHub?.tvSeries?.length ? watchHub.tvSeries : tvShows;
    const action = watchHub?.action?.length
      ? watchHub.action
      : movies.filter((m) => m.genres.some((g) => g.toLowerCase().includes('action')));
    const thriller = watchHub?.thriller?.length
      ? watchHub.thriller
      : [...movies, ...tvShows].filter((m) =>
          m.genres.some((g) => /thriller|mystery|crime|horror|suspense/i.test(g))
        );
    const dramas = watchHub?.dramas ?? [];

    return {
      hero,
      moviesRail,
      top10,
      tvSeries,
      action,
      thriller,
      dramas,
    };
  }, [watchHub, movies, tvShows]);

  if (!watchHub && watchHubLoading) {
    return <WatchHubSkeleton />;
  }

  return (
    <div className="space-y-6 pb-8">
      <div className="relative z-20 flex justify-end">
        <button
          type="button"
          onClick={() => {
            if (roomCode) setDrawerOpen(true);
            else setJoinModalOpen(true);
          }}
          className="liquid-pill px-3.5 py-2 text-xs font-bold text-white flex items-center gap-1.5 hover:bg-white/20 transition cursor-pointer"
        >
          <Users className="w-3.5 h-3.5 text-emerald-300" />
          <span>{roomCode ? `Watch Party: ${roomCode}` : 'Join Watch Party'}</span>
        </button>
      </div>

      <WatchHeroBillboard
        items={showcaseData.hero}
        favoriteIds={favoriteIds}
        onPlay={(item) => openCinema(item)}
        onToggleFavorite={handleToggleFavorite}
      />

      {/* 5 Horizontal Streaming Rails */}
      <div className="space-y-8 pt-2">
        <WatchMediaRail
          title="Movies"
          items={showcaseData.moviesRail}
          variant="movies-mixed"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        <WatchMediaRail
          title="Top 10"
          items={showcaseData.top10}
          variant="top10"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        <WatchMediaRail
          title="TV Series"
          items={showcaseData.tvSeries}
          variant="landscape"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        <WatchMediaRail
          title="Action"
          items={showcaseData.action}
          variant="landscape"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        <WatchMediaRail
          title="Thrillers & Suspense"
          items={showcaseData.thriller}
          variant="portrait"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        {showcaseData.dramas.length > 0 && (
          <WatchMediaRail
            title="Asian Dramas"
            items={showcaseData.dramas}
            variant="portrait"
            onSelect={(item) => openCinema(item)}
            favoriteIds={favoriteIds}
          />
        )}
      </div>
    </div>
  );
};
