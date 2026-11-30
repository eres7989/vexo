import React, { useMemo } from 'react';
import { useAppStore } from '../../store/useAppStore';
import type { CinemaItem } from '../../types/media';
import { WatchHeroBillboard } from '../cinema/WatchHeroBillboard';
import { WatchHubSkeleton } from '../cinema/WatchHubSkeleton';
import { WatchMediaRail } from '../cinema/WatchMediaRail';

function getAnimeDedupeKey(item: CinemaItem): string {
  return item.anilistId ? `anilist-${item.anilistId}` : item.id;
}

function dedupeAnime(items: CinemaItem[]): CinemaItem[] {
  const seen = new Set<string>();
  const result: CinemaItem[] = [];
  for (const item of items) {
    const key = getAnimeDedupeKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(item);
    }
  }
  return result;
}

function isAnimeMovieItem(item: CinemaItem): boolean {
  return (
    item.mediaType === 'movie' ||
    /\bmovie\b/i.test(item.subtitle || '') ||
    item.genres.some((g) => /\bmovie\b/i.test(g))
  );
}

export const AnimeHubView: React.FC = () => {
  const { watchHub, watchHubLoading, anime, openCinema, favoriteIds, toggleFavorite } = useAppStore();

  const showcaseData = useMemo(() => {
    const newestAnime = dedupeAnime(watchHub?.animeNewest || []);
    const topAiring = dedupeAnime(watchHub?.animeTopAiring || []);
    const upcomingAnime = dedupeAnime(watchHub?.animeUpcoming || []);
    const justFinished = dedupeAnime(watchHub?.animeJustFinished || []);
    const cartoonsAndDubbed = dedupeAnime(watchHub?.animeCartoons || []);

    const allAnime = dedupeAnime([
      ...(watchHub?.anime || []),
      ...(watchHub?.animeMovies || []),
      ...newestAnime,
      ...topAiring,
      ...upcomingAnime,
      ...justFinished,
      ...cartoonsAndDubbed,
      ...anime,
    ]);

    const animeMovies = dedupeAnime([
      ...(watchHub?.animeMovies || []),
      ...allAnime.filter(isAnimeMovieItem),
    ]);

    const animeMovieKeys = new Set(animeMovies.map(getAnimeDedupeKey));
    const topAnime = (watchHub?.anime?.length ? dedupeAnime(watchHub.anime) : allAnime).slice(0, 10);
    const shownKeys = new Set([
      ...topAnime.map(getAnimeDedupeKey),
      ...newestAnime.slice(0, 8).map(getAnimeDedupeKey),
    ]);
    const allSeries = allAnime.filter(
      (item) => !isAnimeMovieItem(item) && !animeMovieKeys.has(getAnimeDedupeKey(item))
    );
    const freshSeries = allSeries.filter((item) => !shownKeys.has(getAnimeDedupeKey(item)));
    const animeSeries = freshSeries.length >= 6 ? freshSeries : allSeries;

    const bannerHero = allAnime.filter((item) => Boolean(item.banner)).slice(0, 5);
    const heroAnime = bannerHero.length > 0 ? bannerHero : allAnime.slice(0, 5);

    const actionShounen = allAnime.filter((item) =>
      item.genres.some((g) => /action|adventure|martial/i.test(g))
    );
    const fantasySciFi = allAnime.filter((item) =>
      item.genres.some((g) => /fantasy|sci-fi|mecha|magic|supernatural/i.test(g))
    );
    const mysteryDramaThriller = allAnime.filter((item) =>
      item.genres.some((g) => /mystery|drama|thriller|psychological|horror/i.test(g))
    );

    return {
      heroAnime,
      topAnime,
      newestAnime,
      topAiring,
      upcomingAnime,
      justFinished,
      cartoonsAndDubbed,
      animeSeries,
      animeMovies,
      actionShounen,
      fantasySciFi,
      mysteryDramaThriller,
    };
  }, [watchHub, anime]);

  if (!watchHub && watchHubLoading) {
    return <WatchHubSkeleton />;
  }

  return (
    <div className="space-y-6 pb-8">
      <WatchHeroBillboard
        items={showcaseData.heroAnime}
        favoriteIds={favoriteIds}
        onPlay={(item) => openCinema(item)}
        onToggleFavorite={(item) => void toggleFavorite(item, 'anime')}
      />

      <div className="space-y-8 pt-2">
        <WatchMediaRail
          title="Top Trending Anime"
          items={showcaseData.topAnime}
          variant="top10"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        {showcaseData.cartoonsAndDubbed.length > 0 && (
          <WatchMediaRail
            title="Cartoons & Hindi / Multi-Dub"
            items={showcaseData.cartoonsAndDubbed}
            variant="portrait"
            onSelect={(item) => openCinema(item)}
            favoriteIds={favoriteIds}
          />
        )}
        {showcaseData.newestAnime.length > 0 && (
          <WatchMediaRail
            title="Newest"
            items={showcaseData.newestAnime}
            variant="landscape"
            onSelect={(item) => openCinema(item)}
            favoriteIds={favoriteIds}
          />
        )}
        {showcaseData.topAiring.length > 0 && (
          <WatchMediaRail
            title="Top Airing"
            items={showcaseData.topAiring}
            variant="portrait"
            onSelect={(item) => openCinema(item)}
            favoriteIds={favoriteIds}
          />
        )}
        {showcaseData.upcomingAnime.length > 0 && (
          <WatchMediaRail
            title="Upcoming"
            items={showcaseData.upcomingAnime}
            variant="landscape"
            onSelect={(item) => openCinema(item)}
            favoriteIds={favoriteIds}
          />
        )}
        {showcaseData.justFinished.length > 0 && (
          <WatchMediaRail
            title="Just Finished"
            items={showcaseData.justFinished}
            variant="portrait"
            onSelect={(item) => openCinema(item)}
            favoriteIds={favoriteIds}
          />
        )}
        <WatchMediaRail
          title="Anime Series"
          items={showcaseData.animeSeries}
          variant="landscape"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        <WatchMediaRail
          title="Anime Movies"
          items={showcaseData.animeMovies}
          variant="portrait"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        <WatchMediaRail
          title="Action & Shounen"
          items={showcaseData.actionShounen}
          variant="portrait"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        <WatchMediaRail
          title="Fantasy & Sci-Fi"
          items={showcaseData.fantasySciFi}
          variant="landscape"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
        <WatchMediaRail
          title="Mystery, Drama & Thriller"
          items={showcaseData.mysteryDramaThriller}
          variant="portrait"
          onSelect={(item) => openCinema(item)}
          favoriteIds={favoriteIds}
        />
      </div>
    </div>
  );
};
