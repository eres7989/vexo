import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, Play } from 'lucide-react';
import type { CinemaItem } from '../../types/media';
import { MediaImage } from '../glass/MediaImage';
import { formatRatingBadge } from './WatchMediaRail';

export interface WatchHeroBillboardProps {
  items: CinemaItem[];
  favoriteIds: Set<string>;
  onPlay: (item: CinemaItem) => void;
  onToggleFavorite: (item: CinemaItem) => void;
}

export const WatchHeroBillboard: React.FC<WatchHeroBillboardProps> = ({
  items,
  favoriteIds,
  onPlay,
  onToggleFavorite,
}) => {
  const slides = useMemo(() => items.slice(0, 5), [items]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false
  );
  const [brokenLogos, setBrokenLogos] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const safeIndex = slides.length > 0 ? activeIndex % slides.length : 0;

  useEffect(() => {
    if (slides.length <= 1 || isHovered || isFocused || manualPaused || prefersReducedMotion) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 7500);
    return () => window.clearInterval(timer);
  }, [slides.length, isHovered, isFocused, manualPaused, prefersReducedMotion]);

  if (slides.length === 0) {
    return null;
  }

  const active = slides[safeIndex];
  const isSaved = favoriteIds.has(active.id);
  const showLogo = Boolean(active.logo && !brokenLogos[active.id]);
  const ratingLabel = formatRatingBadge(active.rating);

  const handleSelectSlide = (index: number) => {
    setActiveIndex(index);
    setManualPaused(true);
  };

  return (
    <section
      aria-label="Featured Watch Showcase"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocusCapture={() => setIsFocused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocused(false);
        }
      }}
      className="relative -mx-4 sm:-mx-6 lg:-mx-10 xl:-mx-12 2xl:-mx-16 -mt-[max(12px,env(safe-area-inset-top))] md:-mt-24 min-h-[460px] md:min-h-[580px] lg:min-h-[640px] xl:min-h-[700px] overflow-hidden flex items-end select-none"
    >
      {/* Crossfading Full-Bleed Backdrops */}
      {slides.map((slide, idx) => {
        const isCurrent = idx === safeIndex;
        return (
          <div
            key={slide.id}
            aria-hidden={!isCurrent}
            className={`absolute inset-0 transition-opacity duration-700 ease-out ${
              isCurrent ? 'opacity-100 z-0' : 'opacity-0 z-0 pointer-events-none'
            }`}
          >
            <MediaImage
              src={slide.banner || slide.poster}
              alt={slide.title}
              className={`w-full h-full object-cover object-center transition-transform duration-[7500ms] ease-out ${
                isCurrent && !prefersReducedMotion ? 'scale-[1.03]' : 'scale-100'
              }`}
            />
          </div>
        );
      })}

      {/* Multi-stop Dark Vignettes & Navbar Scrim */}
      <div
        aria-hidden="true"
        className="absolute inset-0 z-[1] pointer-events-none"
        style={{
          background:
            'linear-gradient(to right, rgba(9,9,12,0.92) 0%, rgba(9,9,12,0.52) 45%, rgba(9,9,12,0.18) 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-3/4 z-[1] pointer-events-none bg-gradient-to-t from-[#09090c] via-[#09090c]/55 to-transparent"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-28 md:h-36 z-[1] pointer-events-none bg-gradient-to-b from-[#09090c]/70 via-[#09090c]/25 to-transparent"
      />

      {/* Foreground Showcase Stack */}
      <div className="relative z-10 w-full px-4 sm:px-6 lg:px-10 xl:px-12 2xl:px-16 pb-10 md:pb-14 pt-[max(24px,env(safe-area-inset-top))] md:pt-36 flex flex-col md:flex-row md:items-end justify-between gap-6">
        {/* Bottom-Left Showcase Typography & CTA Stack */}
        <div className="max-w-2xl space-y-3.5">
          {showLogo ? (
            <img
              key={active.id}
              src={active.logo}
              alt={active.title}
              onError={() => setBrokenLogos((prev) => ({ ...prev, [active.id]: true }))}
              className="max-h-[96px] md:max-h-[120px] max-w-[min(340px,100%)] md:max-w-[440px] w-auto object-contain object-left drop-shadow-[0_10px_28px_rgba(0,0,0,0.75)]"
            />
          ) : (
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black uppercase tracking-tight leading-[0.95] text-white drop-shadow-2xl">
              {active.title}
            </h1>
          )}

          {/* Metadata Line */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-white/80 font-medium">
            <span className="text-white/95 font-semibold tracking-wide">
              {active.kind === 'anime'
                ? 'Anime Series'
                : active.mediaType === 'tv'
                ? 'Featured TV Series'
                : 'Featured Original Film'}
            </span>
            {active.year && (
              <>
                <span className="text-white/40">•</span>
                <span>{active.year}</span>
              </>
            )}
            {active.genres && active.genres.length > 0 && (
              <>
                <span className="text-white/40">•</span>
                <span>{active.genres.slice(0, 2).join(' · ')}</span>
              </>
            )}
            {ratingLabel && (
              <>
                <span className="text-white/40">•</span>
                <span className="text-emerald-400 font-bold inline-flex items-center gap-1">
                  {ratingLabel}
                </span>
              </>
            )}
          </div>

          {active.description && (
            <p className="text-xs sm:text-sm text-white/70 line-clamp-2 max-w-xl leading-relaxed">
              {active.description}
            </p>
          )}

          {/* Action Buttons */}
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => onPlay(active)}
              className="bg-white hover:bg-white/90 text-black font-bold px-6 py-2.5 rounded-full inline-flex items-center gap-2 text-sm shadow-[0_12px_32px_rgba(0,0,0,0.45)] transition active:scale-95 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-black" />
              Play now
            </button>

            <button
              type="button"
              onClick={() => onToggleFavorite(active)}
              aria-label={isSaved ? `Remove ${active.title} from saved` : `Save ${active.title}`}
              aria-pressed={isSaved}
              className="liquid-pill w-11 h-11 inline-flex items-center justify-center text-white cursor-pointer"
            >
              <Bookmark className={`w-4 h-4 transition ${isSaved ? 'fill-white text-white' : 'text-white/90'}`} />
            </button>
          </div>

          {/* Numeric Slide Selector Row */}
          {slides.length > 1 && (
            <div className="flex items-center gap-2 pt-2" role="group" aria-label="Featured slides">
              {slides.map((slide, idx) => {
                const isCurrent = idx === safeIndex;
                const labelNum = String(idx + 1).padStart(2, '0');
                return (
                  <button
                    key={slide.id}
                    type="button"
                    aria-pressed={isCurrent}
                    aria-label={`Slide ${labelNum}: ${slide.title}`}
                    onClick={() => handleSelectSlide(idx)}
                    className={`min-h-[34px] px-3 sm:min-h-0 sm:px-2.5 sm:py-1 rounded-full text-[11px] font-bold tracking-wider transition cursor-pointer ${
                      isCurrent
                        ? 'bg-white text-black shadow-md'
                        : 'liquid-pill text-white/70 hover:text-white'
                    }`}
                  >
                    {labelNum}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom-Right Mini Thumbnail Strip (Desktop) */}
        {slides.length > 1 && (
          <div className="hidden md:flex items-center gap-2.5 shrink-0 pb-0.5">
            {slides.map((slide, idx) => {
              const isCurrent = idx === safeIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => handleSelectSlide(idx)}
                  aria-label={`Select featured title ${slide.title}`}
                  className={`relative aspect-video w-[108px] lg:w-[126px] rounded-[10px] overflow-hidden cursor-pointer transition-all duration-300 ${
                    isCurrent
                      ? 'scale-105 border-2 border-white shadow-[0_10px_28px_rgba(0,0,0,0.75)] opacity-100'
                      : 'border border-white/25 opacity-60 hover:opacity-95 hover:border-white/50'
                  }`}
                >
                  <MediaImage
                    src={slide.banner || slide.poster}
                    alt={slide.title}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                  <span className="absolute bottom-1 left-1.5 right-1.5 text-[10px] font-semibold text-white/95 truncate text-left drop-shadow">
                    {slide.title}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
