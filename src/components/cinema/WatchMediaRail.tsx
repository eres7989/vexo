import React, { useRef, useState } from 'react';
import { Bookmark, ChevronLeft, ChevronRight, Play } from 'lucide-react';
import type { CinemaItem } from '../../types/media';
import { MediaImage } from '../glass/MediaImage';

export interface WatchMediaRailProps {
  title: string;
  items: CinemaItem[];
  variant: 'movies-mixed' | 'top10' | 'landscape' | 'portrait';
  onSelect: (item: CinemaItem) => void;
  favoriteIds?: Set<string>;
}

export function formatRatingBadge(rating?: string): string | null {
  if (!rating) return null;
  const clean = rating.replace(/★/g, '').trim();
  if (!clean) return null;
  const numeric = Number.parseFloat(clean);
  if (Number.isFinite(numeric) && /^\d+(\.\d+)?$/.test(clean)) {
    return `★ ${clean}`;
  }
  return clean;
}

export const WatchMediaRail: React.FC<WatchMediaRailProps> = ({
  title,
  items,
  variant,
  onSelect,
  favoriteIds,
}) => {
  const railRef = useRef<HTMLDivElement | null>(null);
  const [brokenLogos, setBrokenLogos] = useState<Record<string, boolean>>({});

  const visibleItems = variant === 'top10' ? items.slice(0, 10) : items;
  if (visibleItems.length === 0) {
    return null;
  }

  const scrollRail = (direction: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    const offset = Math.max(320, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: direction * offset, behavior: 'smooth' });
  };

  const markLogoBroken = (id: string) => {
    setBrokenLogos((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  };

  return (
    <section className="space-y-3" aria-label={title}>
      {/* Row Header */}
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg md:text-xl font-bold tracking-tight text-white">{title}</h2>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => scrollRail(-1)}
            aria-label={`Scroll ${title} left`}
            className="liquid-pill w-8 h-8 hidden sm:inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => scrollRail(1)}
            aria-label={`Scroll ${title} right`}
            className="liquid-pill w-8 h-8 hidden sm:inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Rail */}
      <div
        ref={railRef}
        className="flex gap-3.5 md:gap-4 overflow-x-auto no-scrollbar scroll-smooth pb-2"
      >
        {visibleItems.map((item, idx) => {
          const isSaved = Boolean(favoriteIds?.has(item.id));
          const hasLogo = Boolean(item.logo && !brokenLogos[item.id]);
          const ratingLabel = formatRatingBadge(item.rating);

          if (variant === 'movies-mixed') {
            if (idx === 0) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item)}
                  className="relative w-[310px] sm:w-[370px] lg:w-[420px] h-[250px] sm:h-[285px] lg:h-[305px] shrink-0 rounded-[18px] overflow-hidden bg-white/5 border border-white/15 group text-left cursor-pointer"
                >
                  <MediaImage
                    src={item.banner || item.poster}
                    alt={item.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/92 via-black/40 to-black/15" />

                  <div className="absolute top-3 left-3 flex items-center gap-1.5">
                    <span className="bg-amber-400/95 text-black px-2.5 py-0.5 rounded-full text-[10px] font-extrabold tracking-wider uppercase shadow-sm">
                      FEATURED
                    </span>
                    {item.source === 'tmdb' && (
                      <span className="bg-emerald-500/90 text-black px-1.5 py-0.5 rounded-md text-[9px] font-extrabold shadow-sm">
                        HD
                      </span>
                    )}
                  </div>

                  {isSaved && (
                    <span
                      aria-label="Saved"
                      className="absolute top-3 right-3 liquid-pill w-7 h-7 inline-flex items-center justify-center"
                    >
                      <Bookmark className="w-3.5 h-3.5 fill-white text-white" />
                    </span>
                  )}

                  <div className="absolute inset-x-0 bottom-0 p-4 flex items-end justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="text-base sm:text-lg font-bold text-white truncate drop-shadow">
                        {item.title}
                      </p>
                      <div className="flex items-center gap-2 text-xs text-white/75">
                        {ratingLabel && (
                          <span className="text-amber-300 font-bold">{ratingLabel}</span>
                        )}
                        {item.year && <span>{item.year}</span>}
                        {item.genres[0] && (
                          <span className="truncate text-white/65">{item.genres[0]}</span>
                        )}
                      </div>
                    </div>

                    <span className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow-lg shrink-0 group-hover:scale-105 transition">
                      <Play className="w-4 h-4 fill-black ml-0.5" />
                    </span>
                  </div>
                </button>
              );
            }

            const score = Number.parseFloat(String(item.rating || '').replace(/★/g, '').trim());
            const isFeaturedTag = Number.isFinite(score) && score >= 8.0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item)}
                className="relative w-[155px] sm:w-[178px] lg:w-[192px] h-[250px] sm:h-[285px] lg:h-[305px] shrink-0 rounded-[16px] overflow-hidden bg-white/5 border border-white/12 group text-left cursor-pointer"
              >
                <MediaImage
                  src={item.poster}
                  alt={item.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent opacity-90" />

                {isFeaturedTag ? (
                  <span className="absolute top-2.5 left-2.5 bg-amber-400/95 text-black px-2 py-0.5 rounded-full text-[9px] font-extrabold tracking-wider uppercase shadow-sm">
                    FEATURED
                  </span>
                ) : ratingLabel ? (
                  <span className="absolute top-2.5 left-2.5 liquid-pill px-2 py-0.5 text-[10px] font-bold text-white">
                    {ratingLabel}
                  </span>
                ) : null}

                {item.source === 'tmdb' && (
                  <span className="absolute top-2.5 right-2.5 bg-emerald-500/90 text-black px-1.5 py-0.5 text-[9px] font-extrabold rounded-md shadow-sm">
                    HD
                  </span>
                )}

                {item.mediaType === 'tv' && (
                  <span className="absolute bottom-11 left-2.5 liquid-pill px-2 py-0.5 text-[9px] font-extrabold tracking-wider uppercase text-sky-200 border border-sky-300/35">
                    SERIES
                  </span>
                )}

                <div className="absolute inset-x-0 bottom-0 p-2.5">
                  <p className="text-xs sm:text-sm font-semibold text-white truncate drop-shadow">
                    {item.title}
                  </p>
                  <p className="text-[10px] text-white/60 truncate">
                    {item.year ? `${item.year} • ` : ''}
                    {item.genres[0] || item.subtitle || 'Movie'}
                  </p>
                </div>
              </button>
            );
          }

          if (variant === 'top10') {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item)}
                className="relative w-[250px] sm:w-[290px] lg:w-[320px] shrink-0 group cursor-pointer text-left pl-4 sm:pl-5 pb-1"
              >
                <div className="relative aspect-video w-full rounded-[16px] overflow-hidden bg-white/5 border border-white/12">
                  <MediaImage
                    src={item.banner || item.poster}
                    alt={item.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />

                  <div className="absolute top-2 right-2 flex items-center gap-1.5">
                    {item.mediaType === 'tv' && (
                      <span className="liquid-pill px-2 py-0.5 text-[9px] font-extrabold tracking-wider uppercase text-sky-200 border border-sky-300/35">
                        SERIES
                      </span>
                    )}
                    {item.source === 'tmdb' && (
                      <span className="bg-emerald-500/90 text-black px-1.5 py-0.5 text-[9px] font-extrabold rounded-md shadow-sm">
                        HD
                      </span>
                    )}
                  </div>

                  <div className="absolute inset-x-0 bottom-0 pl-12 sm:pl-14 pr-3 pb-2.5 flex items-end justify-between gap-2">
                    <div className="min-w-0">
                      {hasLogo ? (
                        <img
                          src={item.logo}
                          alt={item.title}
                          onError={() => markLogoBroken(item.id)}
                          className="max-h-8 max-w-[160px] object-contain object-left drop-shadow"
                        />
                      ) : (
                        <p className="text-xs sm:text-sm font-bold text-white truncate drop-shadow">
                          {item.title}
                        </p>
                      )}
                      <p className="text-[10px] text-white/65 truncate mt-0.5">
                        {ratingLabel || ''}
                        {ratingLabel && item.genres[0] ? ' · ' : ''}
                        {item.genres[0] || ''}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Large Outlined Netflix-Style Top 10 Rank */}
                <span
                  aria-hidden="true"
                  className="top10-stroke-num absolute left-0 bottom-0 z-20 text-[72px] md:text-[88px] font-black leading-none select-none pointer-events-none transition-colors duration-300"
                >
                  {idx + 1}
                </span>
              </button>
            );
          }

          if (variant === 'landscape') {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item)}
                className="relative w-[250px] sm:w-[290px] lg:w-[320px] aspect-video shrink-0 rounded-[16px] overflow-hidden bg-white/5 border border-white/12 group text-left cursor-pointer"
              >
                <MediaImage
                  src={item.banner || item.poster}
                  alt={item.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />

                <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                  {item.mediaType === 'tv' && (
                    <span className="liquid-pill px-2 py-0.5 text-[9px] font-extrabold tracking-wider uppercase text-sky-200 border border-sky-300/35">
                      SERIES
                    </span>
                  )}
                  {isSaved && (
                    <span className="liquid-pill w-6 h-6 inline-flex items-center justify-center">
                      <Bookmark className="w-3 h-3 fill-white text-white" />
                    </span>
                  )}
                </div>

                {item.source === 'tmdb' && (
                  <span className="absolute top-2.5 right-2.5 bg-emerald-500/90 text-black px-1.5 py-0.5 text-[9px] font-extrabold rounded-md shadow-sm">
                    HD
                  </span>
                )}

                <div className="absolute inset-x-0 bottom-0 p-3 flex items-end justify-between gap-2.5">
                  <div className="min-w-0">
                    {hasLogo ? (
                      <img
                        src={item.logo}
                        alt={item.title}
                        onError={() => markLogoBroken(item.id)}
                        className="max-h-9 max-w-[175px] object-contain object-left drop-shadow"
                      />
                    ) : (
                      <p className="text-sm font-bold text-white truncate drop-shadow">
                        {item.title}
                      </p>
                    )}
                    <p className="text-[11px] text-white/70 truncate mt-0.5">
                      {[
                        ratingLabel,
                        item.mediaType === 'tv' ? 'Series' : item.kind === 'anime' ? 'Anime' : 'Movie',
                        item.genres[0] || null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  <span className="opacity-85 md:opacity-0 md:group-hover:opacity-100 transition duration-200 liquid-pill px-2.5 py-1 inline-flex items-center gap-1 text-[10px] font-bold text-white shrink-0">
                    <Play className="w-3 h-3 fill-white" />
                    Play
                  </span>
                </div>
              </button>
            );
          }

          // 'portrait' variant
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item)}
              className="relative w-[150px] sm:w-[172px] lg:w-[188px] aspect-[2/3] shrink-0 rounded-[16px] overflow-hidden bg-white/5 border border-white/12 group text-left cursor-pointer"
            >
              <MediaImage
                src={item.poster}
                alt={item.title}
                className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent opacity-90" />

              {ratingLabel && (
                <span className="absolute top-2 left-2 liquid-pill px-2 py-0.5 text-[10px] font-bold text-white">
                  {ratingLabel}
                </span>
              )}

              {item.source === 'tmdb' && (
                <span className="absolute top-2 right-2 bg-emerald-500/90 text-black px-1.5 py-0.5 text-[9px] font-extrabold rounded-md shadow-sm">
                  HD
                </span>
              )}

              {item.mediaType === 'tv' && (
                <span className="absolute bottom-11 left-2 liquid-pill px-2 py-0.5 text-[9px] font-extrabold tracking-wider uppercase text-sky-200 border border-sky-300/35">
                  SERIES
                </span>
              )}

              <div className="absolute inset-x-0 bottom-0 p-2.5">
                <p className="text-xs sm:text-sm font-semibold text-white truncate drop-shadow">
                  {item.title}
                </p>
                <p className="text-[10px] text-white/60 truncate">
                  {item.subtitle || item.genres.slice(0, 2).join(' • ')}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
