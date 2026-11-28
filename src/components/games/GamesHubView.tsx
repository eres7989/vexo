import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  Play,
  Upload,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { GameItem } from '../../types/media';

// ─── Helpers ────────────────────────────────────────────────────────────────

// Hero rotates every 8 seconds
const HERO_INTERVAL_MS = 8000;

// ─── Hero Billboard ──────────────────────────────────────────────────────────

const GamesHeroBillboard: React.FC<{
  items: GameItem[];
  onPlay: (game: GameItem) => void;
}> = ({ items, onPlay }) => {
  const slides = useMemo(() => items.slice(0, 8), [items]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [prefersReduced] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const stripRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (slides.length <= 1 || hovered || prefersReduced) return;
    const id = window.setInterval(
      () => setActiveIdx((p) => (p + 1) % slides.length),
      HERO_INTERVAL_MS
    );
    return () => window.clearInterval(id);
  }, [slides.length, hovered, prefersReduced]);

  if (slides.length === 0) return null;
  const safeIdx = activeIdx % slides.length;
  const active = slides[safeIdx];

  const goTo = (idx: number) => {
    setActiveIdx(idx);
    // Scroll strip to keep selected thumb visible
    const strip = stripRef.current;
    const thumb = strip?.children[idx] as HTMLElement | undefined;
    thumb?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  };

  return (
    <section
      aria-label="Featured Games Showcase"
      className="relative -mx-4 sm:-mx-6 lg:-mx-10 xl:-mx-12 2xl:-mx-16 -mt-[max(12px,env(safe-area-inset-top))] md:-mt-24 flex flex-col overflow-hidden select-none"
      style={{ minHeight: 'min(72dvh, 680px)' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Crossfading backdrops */}
      {slides.map((slide, idx) => (
        <div
          key={slide.id}
          aria-hidden={idx !== safeIdx}
          className={`absolute inset-0 transition-opacity duration-700 ease-out ${
            idx === safeIdx ? 'opacity-100 z-0' : 'opacity-0 z-0 pointer-events-none'
          }`}
        >
          <img
            src={slide.thumbnail || '/covers/cover-fallback.svg'}
            alt={slide.title}
            className={`w-full h-full object-cover object-center transition-transform duration-[8000ms] ease-out ${
              idx === safeIdx && !prefersReduced ? 'scale-[1.04]' : 'scale-100'
            }`}
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.dataset.fallbackApplied) {
                img.dataset.fallbackApplied = '1';
                img.src = '/covers/cover-fallback.svg';
              }
            }}
          />
        </div>
      ))}

      {/* Vignettes */}
      <div
        aria-hidden="true"
        className="absolute inset-0 z-[1] pointer-events-none"
        style={{
          background:
            'linear-gradient(to right, rgba(9,9,13,0.96) 0%, rgba(9,9,13,0.60) 42%, rgba(9,9,13,0.12) 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-2/3 z-[1] pointer-events-none bg-gradient-to-t from-[#09090d] via-[#09090d]/55 to-transparent"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-32 z-[1] pointer-events-none bg-gradient-to-b from-[#09090d]/75 via-[#09090d]/20 to-transparent"
      />

      {/* Foreground */}
      <div className="relative z-10 flex-1 flex flex-col md:flex-row justify-between gap-6 w-full px-4 sm:px-6 lg:px-10 xl:px-12 2xl:px-16 pb-6 md:pb-8 pt-[max(24px,env(safe-area-inset-top))] md:pt-36">
        {/* Left CTA stack (stays at original comfortable mid-left position) */}
        <div className="max-w-xl space-y-3 md:self-start md:mt-2">
          {/* Genre badge */}
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 backdrop-blur-sm">
            <Gamepad2 className="w-3.5 h-3.5 text-emerald-400" />
            <span className="text-[11px] font-bold uppercase tracking-widest text-white/90">
              {active.genre || 'Featured'}
            </span>
          </div>

          {/* Title */}
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black uppercase tracking-tight leading-[0.9] text-white drop-shadow-2xl break-words">
            {active.title}
          </h1>

          {/* Description */}
          {active.description && (
            <p className="text-xs sm:text-sm text-white/70 line-clamp-2 max-w-lg leading-relaxed">
              {active.description}
            </p>
          )}

          {/* Platform badge + CTA */}
          <div className="flex items-center gap-3 pt-1 flex-wrap">
            <button
              type="button"
              onClick={() => onPlay(active)}
              className="bg-white hover:bg-white/90 text-black font-black px-7 py-2.5 rounded-full inline-flex items-center gap-2 text-sm shadow-[0_12px_32px_rgba(0,0,0,0.5)] transition active:scale-95 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-black" />
              Play Now
            </button>
            <span className="liquid-pill px-3.5 py-2 text-xs font-bold text-white/85">
              {active.platform || 'Free to Play'}
            </span>
          </div>

          {/* Dot indicators */}
          {slides.length > 1 && (
            <div className="flex items-center -ml-2 pt-1" role="group" aria-label="Game slides">
              {slides.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => goTo(idx)}
                  aria-pressed={idx === safeIdx}
                  aria-label={`Slide ${idx + 1}`}
                  className="p-2 cursor-pointer inline-flex items-center justify-center group"
                >
                  <span
                    className={`block h-1 rounded-full transition-all duration-300 ${
                      idx === safeIdx
                        ? 'w-7 bg-white'
                        : 'w-3.5 bg-white/35 group-hover:bg-white/55'
                    }`}
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right thumbnail strip with prev/next arrows (pinned near bottom right) */}
        {slides.length > 1 && (
          <div className="hidden md:flex items-center gap-2 shrink-0 md:self-end">
            <button
              type="button"
              onClick={() => goTo((safeIdx - 1 + slides.length) % slides.length)}
              aria-label="Previous featured game"
              className="w-8 h-8 rounded-full liquid-pill flex items-center justify-center cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div
              ref={stripRef}
              className="flex items-center gap-2 overflow-x-auto no-scrollbar max-w-[420px] lg:max-w-[520px] px-1 py-2"
            >
              {slides.map((slide, idx) => (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => goTo(idx)}
                  aria-label={`Select ${slide.title}`}
                  className={`relative aspect-[2/3] w-[72px] lg:w-[82px] rounded-[10px] overflow-hidden cursor-pointer shrink-0 transition-all duration-300 ${
                    idx === safeIdx
                      ? 'scale-110 border-2 border-white shadow-[0_8px_24px_rgba(0,0,0,0.75)] opacity-100'
                      : 'border border-white/25 opacity-55 hover:opacity-85 hover:border-white/50'
                  }`}
                >
                  <img
                    src={slide.thumbnail || '/covers/cover-fallback.svg'}
                    alt={slide.title}
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fallbackApplied) {
                        img.dataset.fallbackApplied = '1';
                        img.src = '/covers/cover-fallback.svg';
                      }
                    }}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent" />
                  <span className="absolute inset-x-1 bottom-1 text-[9px] font-semibold text-white truncate text-left drop-shadow leading-tight">
                    {slide.title}
                  </span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => goTo((safeIdx + 1) % slides.length)}
              aria-label="Next featured game"
              className="w-8 h-8 rounded-full liquid-pill flex items-center justify-center cursor-pointer shrink-0"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
};

// ─── Game Card (Portrait) ─────────────────────────────────────────────────────

const GameCard: React.FC<{ game: GameItem; onPlay: (g: GameItem) => void; badge?: string }> = ({
  game,
  onPlay,
  badge,
}) => (
  <button
    type="button"
    onClick={() => onPlay(game)}
    className="group relative w-full min-w-0 flex flex-col cursor-pointer text-left"
    aria-label={`Play ${game.title}`}
  >
    {/* Poster */}
    <div className="relative aspect-[2/3] w-full rounded-[14px] overflow-hidden bg-white/5 border border-white/10 group-hover:border-white/30 transition">
      <img
        src={game.thumbnail || '/covers/cover-fallback.svg'}
        alt={game.title}
        loading="lazy"
        className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
        onError={(e) => {
          const img = e.currentTarget;
          if (!img.dataset.fallbackApplied) {
            img.dataset.fallbackApplied = '1';
            img.src = '/covers/cover-fallback.svg';
          }
        }}
      />

      {/* Gradient overlay */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-60 md:opacity-0 md:group-hover:opacity-100 transition duration-300" />

      {/* Free / badge */}
      {badge && (
        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-emerald-500 text-black text-[9px] font-extrabold uppercase tracking-wide shadow">
          {badge}
        </span>
      )}

      {/* Play button on hover / touch */}
      <div className="absolute inset-0 flex items-center justify-center opacity-85 md:opacity-0 md:group-hover:opacity-100 transition duration-200">
        <div className="w-11 h-11 rounded-full bg-white/90 backdrop-blur-sm flex items-center justify-center shadow-xl">
          <Play className="w-5 h-5 fill-black text-black ml-0.5" />
        </div>
      </div>
    </div>

    {/* Title + genre below */}
    <div className="mt-2 px-0.5 w-full min-w-0">
      <p className="text-xs sm:text-sm font-semibold text-white leading-tight truncate group-hover:text-emerald-300 transition">
        {game.title}
      </p>
      {game.genre && (
        <p className="text-[11px] text-white/50 mt-0.5 truncate">{game.genre}</p>
      )}
    </div>
  </button>
);

// ─── Horizontal Genre Rail ───────────────────────────────────────────────────

const GameRail: React.FC<{
  title: string;
  games: GameItem[];
  onPlay: (g: GameItem) => void;
  badge?: string;
}> = ({ title, games, onPlay, badge }) => {
  const railRef = useRef<HTMLDivElement | null>(null);
  if (games.length === 0) return null;

  const scroll = (dir: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.round(el.clientWidth * 0.75), behavior: 'smooth' });
  };

  return (
    <section className="space-y-3" aria-label={title}>
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-base md:text-lg font-black uppercase tracking-widest text-white">
          {title}
        </h2>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => scroll(-1)}
            aria-label={`Scroll ${title} left`}
            className="liquid-pill w-8 h-8 hidden sm:inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => scroll(1)}
            aria-label={`Scroll ${title} right`}
            className="liquid-pill w-8 h-8 hidden sm:inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="flex gap-3 md:gap-4 overflow-x-auto no-scrollbar scroll-smooth pb-2"
      >
        {games.map((game) => (
          <div key={game.id} className="w-[136px] sm:w-[152px] lg:w-[155px] xl:w-[165px] shrink-0 overflow-hidden">
            <GameCard game={game} onPlay={onPlay} badge={badge} />
          </div>
        ))}
      </div>
    </section>
  );
};

// ─── Main Hub View ───────────────────────────────────────────────────────────

export const GamesHubView: React.FC = () => {
  const { games, localRoms, openGame, addLocalFiles } = useAppStore();

  const allGames = useMemo(() => [...localRoms, ...games], [localRoms, games]);

  // Category rails
  const rails = useMemo(() => {
    const pick = (keywords: string[]) =>
      allGames
        .filter((g) => {
          const genre = (g.genre || '').toLowerCase();
          return keywords.some((k) => genre.includes(k));
        })
        .slice(0, 20);

    const gmGames = allGames.filter(
      (g) => g.playMode === 'embed' && g.id.startsWith('gm-')
    );
    const crazyGames = allGames.filter(
      (g) => g.playMode === 'embed' && g.id.startsWith('cg-')
    );
    const foundPlayGames = allGames.filter(
      (g) => g.playMode === 'embed' && g.id.startsWith('fp-')
    );
    const otherEmbedGames = allGames.filter(
      (g) =>
        g.playMode === 'embed' &&
        !g.id.startsWith('gm-') &&
        !g.id.startsWith('cg-') &&
        !g.id.startsWith('fp-')
    );
    const featured = [...gmGames.slice(0, 10), ...crazyGames.slice(0, 4), ...foundPlayGames, ...otherEmbedGames].slice(0, 16);

    const newest = allGames.slice(0, 20);

    return [
      { id: 'launchpad', title: 'Launchpad', games: featured.length >= 4 ? featured : newest },
      { id: 'action', title: 'Action Zone', games: pick(['action', 'shooter', 'fighting']) },
      { id: 'racing', title: 'Pedal the Metal', games: pick(['racing', 'driving', 'car']) },
      {
        id: 'adventure',
        title: 'Adventure Quest',
        games: pick(['adventure', 'rpg', 'open-world']),
      },
      { id: 'sports', title: 'Sports Arena', games: pick(['sports', 'soccer', 'football', 'baseball', 'basketball', 'tennis']) },
      { id: 'puzzle', title: 'Puzzle Master', games: pick(['puzzle', 'casual', 'logic']) },
      {
        id: 'horror',
        title: 'Dark Abyss Route',
        games: pick(['horror', 'survival', 'psychological']),
      },
      {
        id: 'platform',
        title: 'Platformer Paradise',
        games: pick(['platform', 'indie', 'classic']),
      },
      { id: 'retro', title: 'Retro Vault', games: allGames.filter((g) => g.playMode === 'emulator').slice(0, 16) },
      { id: 'all', title: 'All Games', games: allGames.slice(0, 30) },
    ].filter((r) => r.games.length >= 2);
  }, [allGames]);

  // Hero uses games with best thumbnails
  const heroGames = useMemo(
    () =>
      allGames
        .filter((g) => g.thumbnail && !g.thumbnail.includes('fallback'))
        .slice(0, 8),
    [allGames]
  );

  return (
    <div className="space-y-10 pb-10">
      {/* Hero Billboard */}
      {heroGames.length > 0 && (
        <GamesHeroBillboard items={heroGames} onPlay={openGame} />
      )}

      {/* ROM Upload row */}
      <div className="pt-1">
        <label className="liquid-glass rounded-[20px] px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-white/15 transition">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-full bg-emerald-400/20 text-emerald-300 flex items-center justify-center shrink-0">
              <Upload className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold truncate">Load Retro ROM</p>
              <p className="text-[11px] text-white/55 truncate">.gba .nes .sfc .n64 — plays via EmulatorJS</p>
            </div>
          </div>
          <span className="liquid-pill px-3 py-1 text-xs font-semibold shrink-0">Pick ROM</span>
          <input
            type="file"
            accept=".nes,.sfc,.smc,.gba,.gb,.gbc,.n64,.z64,.zip"
            multiple
            onChange={(e) => {
              if (e.target.files) addLocalFiles(e.target.files);
              e.currentTarget.value = '';
            }}
            className="hidden"
          />
        </label>
      </div>

      {/* Category Rails */}
      <div className="space-y-10">
        {rails.map((rail) => (
          <GameRail
            key={rail.id}
            title={rail.title}
            games={rail.games}
            onPlay={openGame}
            badge={rail.id === 'launchpad' ? 'FREE' : undefined}
          />
        ))}
      </div>
    </div>
  );
};
