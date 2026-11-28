import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { MangaItem } from '../../types/media';
import { MediaImage } from '../glass/MediaImage';

type MangaSourceFilter = 'all' | MangaItem['source'];

const SOURCE_LABELS: Record<MangaItem['source'], string> = {
  weebcentral: 'Weeb Central',
  mangapill: 'MangaPill',
  mangakatana: 'MangaKatana',
  webtoonclub: 'WebtoonClub',
  mangadex: 'MangaDex',
};

const SOURCE_FILTERS: ReadonlyArray<{ value: MangaSourceFilter; label: string }> = [
  { value: 'all', label: 'All Sources' },
  { value: 'weebcentral', label: 'Weeb Central' },
  { value: 'mangapill', label: 'MangaPill' },
  { value: 'mangakatana', label: 'MangaKatana' },
  { value: 'webtoonclub', label: 'WebtoonClub' },
  { value: 'mangadex', label: 'MangaDex' },
];

const DEFAULT_GENRES = [
  'All',
  'Action',
  'Adventure',
  'Fantasy',
  'Shounen',
  'Drama',
  'Seinen',
  'Romance',
  'Mystery',
  'Sci-Fi',
  'Supernatural',
  'Comedy',
] as const;

const HERO_ROTATION_MS = 7500;
const SEARCH_DEBOUNCE_MS = 320;

function formatChapterBadge(latestChapter?: string): string | null {
  const raw = (latestChapter || '').trim();
  if (!raw) return null;
  if (/^(ch\.?|chapter|vol\.?|volume|ep\.?)\b/i.test(raw)) {
    return raw;
  }
  return `Ch. ${raw}`;
}

function formatSourceLabel(source: MangaItem['source']): string {
  return SOURCE_LABELS[source] ?? source;
}

function formatCatalogHeading(
  submittedQuery: string,
  selectedGenre: string,
  selectedSource: MangaSourceFilter
): string {
  const sourceLabel = selectedSource !== 'all' ? formatSourceLabel(selectedSource) : null;
  const genreLabel = selectedGenre !== 'All' ? selectedGenre : null;
  const filterPrefix = [sourceLabel, genreLabel].filter(Boolean).join(' • ');

  if (submittedQuery) {
    return filterPrefix
      ? `${filterPrefix} Results for "${submittedQuery}"`
      : `Search Results for "${submittedQuery}"`;
  }

  return filterPrefix ? `${filterPrefix} Manga` : 'All Manga';
}

function dedupeManga(items: MangaItem[]): MangaItem[] {
  const seen = new Set<string>();
  const result: MangaItem[] = [];
  for (const item of items) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

interface MangaCardProps {
  item: MangaItem;
  onOpen: (item: MangaItem) => void;
  className?: string;
}

const MangaCard: React.FC<MangaCardProps> = ({ item, onOpen, className = '' }) => {
  const chapterBadge = formatChapterBadge(item.latestChapter);

  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className={`group text-left cursor-pointer space-y-2.5 focus-visible:outline-none ${className}`}
    >
      <div className="relative aspect-[2/3] w-full rounded-2xl overflow-hidden liquid-glass transition-transform duration-300 group-hover:scale-[1.02]">
        <MediaImage
          src={item.cover}
          alt={item.title}
          className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
        />

        {/* Subtle legibility scrims */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-black/25 pointer-events-none"
        />

        {/* Top source / status pills */}
        <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-1.5 pointer-events-none">
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-black/55 backdrop-blur-md border border-white/15 text-white/85">
            {formatSourceLabel(item.source)}
          </span>
          {item.status && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/15 backdrop-blur-md border border-white/15 text-white/90 truncate max-w-[90px]">
              {item.status}
            </span>
          )}
        </div>

        {/* Bottom latest chapter pill + hover Read badge */}
        <div className="absolute inset-x-2.5 bottom-2.5 flex items-end justify-between gap-2 pointer-events-none">
          {chapterBadge ? (
            <span className="liquid-pill px-2.5 py-1 text-[11px] font-bold text-white shadow-md truncate">
              {chapterBadge}
            </span>
          ) : (
            <span />
          )}

          <span className="opacity-0 group-hover:opacity-100 transition-opacity duration-200 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-black text-[10px] font-extrabold uppercase tracking-wide shadow-lg shrink-0">
            <BookOpen className="w-3 h-3" />
            Read
          </span>
        </div>
      </div>

      <div className="px-0.5 space-y-0.5">
        <h3 className="text-sm font-semibold text-white/95 group-hover:text-white line-clamp-2 leading-snug">
          {item.title}
        </h3>
        <p className="text-xs text-white/55 line-clamp-1">
          {item.genres?.length ? item.genres.slice(0, 2).join(' · ') : item.subtitle || 'Manga'}
        </p>
      </div>
    </button>
  );
};

const MangaGridSkeleton: React.FC<{ count?: number }> = ({ count = 12 }) => (
  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="space-y-2.5 animate-pulse">
        <div className="aspect-[2/3] w-full rounded-2xl liquid-glass bg-white/5" />
        <div className="h-3.5 w-4/5 rounded-full bg-white/10" />
        <div className="h-2.5 w-1/2 rounded-full bg-white/5" />
      </div>
    ))}
  </div>
);

export const MangaHubView: React.FC = () => {
  const { manga, openManga } = useAppStore();
  const storeManga = useMemo(() => (Array.isArray(manga) ? dedupeManga(manga) : []), [manga]);

  // Fallback direct catalog fetch when store array is initially empty
  const [fetchedCatalog, setFetchedCatalog] = useState<MangaItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogRetryTick, setCatalogRetryTick] = useState(0);

  // Search, genre & source filter state
  const [searchInput, setSearchInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MangaItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedGenre, setSelectedGenre] = useState<string>('All');
  const [selectedSource, setSelectedSource] = useState<MangaSourceFilter>('all');

  // Hero billboard state
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroHovered, setHeroHovered] = useState(false);
  const [heroFocused, setHeroFocused] = useState(false);
  const [heroPaused, setHeroPaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  const railRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Fetch initial catalog directly if store array is empty
  useEffect(() => {
    if (storeManga.length > 0) {
      setCatalogLoading(false);
      setCatalogError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setCatalogLoading(true);
    setCatalogError(null);

    fetch('/api/manga/catalog', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Catalog request failed (${res.status})`);
        return (await res.json()) as { items?: MangaItem[] };
      })
      .then((data) => {
        if (!active) return;
        const items = Array.isArray(data?.items) ? dedupeManga(data.items) : [];
        setFetchedCatalog(items);
      })
      .catch((err: unknown) => {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setCatalogError(err instanceof Error ? err.message : 'Unable to load manga catalog');
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [storeManga.length, catalogRetryTick]);

  // Debounce search input -> submittedQuery
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setSubmittedQuery('');
      setSearchError(null);
      return;
    }

    const timer = window.setTimeout(() => {
      setSubmittedQuery(trimmed);
    }, SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Execute search / genre / source query against /api/manga/catalog?q=...&genre=...&source=...
  useEffect(() => {
    const activeGenre = selectedGenre !== 'All' ? selectedGenre : '';
    const activeSource = selectedSource !== 'all' ? selectedSource : '';
    if (!submittedQuery && !activeGenre && !activeSource) {
      setSearchResults(null);
      setSearchError(null);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setSearching(true);
    setSearchError(null);

    const params = new URLSearchParams();
    if (submittedQuery) params.set('q', submittedQuery);
    if (activeGenre) params.set('genre', activeGenre);
    if (activeSource) params.set('source', activeSource);

    fetch(`/api/manga/catalog?${params.toString()}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Search failed (${res.status})`);
        return (await res.json()) as { items?: MangaItem[] };
      })
      .then((data) => {
        if (!active) return;
        setSearchResults(Array.isArray(data?.items) ? dedupeManga(data.items) : []);
      })
      .catch((err: unknown) => {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setSearchError(err instanceof Error ? err.message : 'Search failed');
        setSearchResults([]);
      })
      .finally(() => {
        if (active) setSearching(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [submittedQuery, selectedGenre, selectedSource]);

  const handleSearchSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = searchInput.trim();
      if (!trimmed) {
        setSubmittedQuery('');
        setSearchError(null);
        return;
      }
      setSubmittedQuery(trimmed);
    },
    [searchInput]
  );

  const handleClearSearch = useCallback(() => {
    setSearchInput('');
    setSubmittedQuery('');
    setSearchError(null);
  }, []);

  const baseCatalog = useMemo(
    () => (storeManga.length > 0 ? storeManga : fetchedCatalog),
    [storeManga, fetchedCatalog]
  );

  const isSearchMode =
    Boolean(submittedQuery) || selectedGenre !== 'All' || selectedSource !== 'all';

  // Merge curated genre list with any extra genres from catalog
  const genreOptions = useMemo(() => {
    const known = new Set<string>(DEFAULT_GENRES);
    const extras: string[] = [];
    for (const item of baseCatalog) {
      for (const g of item.genres || []) {
        const clean = g.trim();
        if (clean && !known.has(clean)) {
          known.add(clean);
          extras.push(clean);
        }
      }
    }
    return [...DEFAULT_GENRES, ...extras.slice(0, 6)];
  }, [baseCatalog]);

  const activeSourceList = useMemo(
    () => (isSearchMode ? searchResults ?? [] : baseCatalog),
    [isSearchMode, searchResults, baseCatalog]
  );

  const filteredItems = activeSourceList;

  const heroSlides = useMemo(() => {
    const withBanner = baseCatalog.filter((item) => Boolean(item.banner || item.cover));
    return (withBanner.length > 0 ? withBanner : baseCatalog).slice(0, 5);
  }, [baseCatalog]);

  const safeHeroIndex = heroSlides.length > 0 ? heroIndex % heroSlides.length : 0;
  const activeHero = heroSlides[safeHeroIndex] ?? null;

  useEffect(() => {
    if (
      heroSlides.length <= 1 ||
      heroHovered ||
      heroFocused ||
      heroPaused ||
      prefersReducedMotion ||
      isSearchMode
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % heroSlides.length);
    }, HERO_ROTATION_MS);
    return () => window.clearInterval(timer);
  }, [heroSlides.length, heroHovered, heroFocused, heroPaused, prefersReducedMotion, isSearchMode]);

  const trendingItems = useMemo(() => baseCatalog.slice(0, 12), [baseCatalog]);

  const scrollRail = (direction: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    const offset = Math.max(300, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: direction * offset, behavior: 'smooth' });
  };

  const showInitialSkeleton = catalogLoading && baseCatalog.length === 0;

  return (
    <div className="space-y-6 pb-10">
      {/* Top Search, Source & Genre Filter Toolbar */}
      <section aria-label="Manga Search, Source, and Genre Filters" className="space-y-3 pt-1">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <form onSubmit={handleSearchSubmit} className="flex-1">
            <div className="liquid-glass rounded-full px-4 py-2.5 flex items-center gap-3">
              <Search className="w-4 h-4 text-white/60 shrink-0" aria-hidden="true" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search manga titles..."
                aria-label="Search manga titles"
                className="flex-1 bg-transparent text-sm text-white placeholder:text-white/45 min-w-0 focus:outline-none"
              />
              {searching && (
                <Loader2 className="w-4 h-4 text-white/70 animate-spin shrink-0" aria-label="Searching" />
              )}
              {searchInput && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  aria-label="Clear manga search"
                  className="w-6 h-6 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </form>
        </div>

        {/* Source Filter Pills */}
        <div
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          role="tablist"
          aria-label="Filter manga by source"
        >
          {SOURCE_FILTERS.map((sourceOption) => {
            const isSelected = selectedSource === sourceOption.value;
            return (
              <button
                key={sourceOption.value}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedSource(sourceOption.value)}
                className={`px-3 py-1 rounded-full text-[11px] whitespace-nowrap cursor-pointer transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                  isSelected
                    ? 'liquid-active-pill text-white font-semibold'
                    : 'liquid-pill text-white/70 hover:text-white font-medium'
                }`}
              >
                {sourceOption.label}
              </button>
            );
          })}
        </div>

        {/* Genre Filter Pills */}
        <div
          className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
          role="tablist"
          aria-label="Filter manga by genre"
        >
          {genreOptions.map((genre) => {
            const isSelected = selectedGenre === genre;
            return (
              <button
                key={genre}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedGenre(genre)}
                className={`px-3.5 py-1.5 rounded-full text-xs whitespace-nowrap cursor-pointer transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                  isSelected
                    ? 'liquid-active-pill text-white font-semibold'
                    : 'liquid-pill text-white/75 hover:text-white font-medium'
                }`}
              >
                {genre}
              </button>
            );
          })}
        </div>
      </section>

      {/* Hero Showcase (visible when browsing catalog) */}
      {!isSearchMode && showInitialSkeleton && (
        <div className="rounded-3xl liquid-glass min-h-[340px] sm:min-h-[420px] animate-pulse flex items-end p-6 sm:p-8">
          <div className="space-y-3 w-full max-w-xl">
            <div className="h-5 w-32 rounded-full bg-white/15" />
            <div className="h-10 w-3/4 rounded-2xl bg-white/15" />
            <div className="h-4 w-full rounded-full bg-white/10" />
            <div className="h-10 w-44 rounded-full bg-white/20 mt-4" />
          </div>
        </div>
      )}

      {!isSearchMode && activeHero && (
        <section
          aria-label="Featured Manga Showcase"
          onMouseEnter={() => setHeroHovered(true)}
          onMouseLeave={() => setHeroHovered(false)}
          onFocusCapture={() => setHeroFocused(true)}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setHeroFocused(false);
            }
          }}
          className="relative rounded-3xl overflow-hidden liquid-glass min-h-[360px] sm:min-h-[430px] lg:min-h-[480px] flex items-end select-none"
        >
          {/* Rotating Cover / Banner Backdrop */}
          {heroSlides.map((slide, idx) => {
            const isCurrent = idx === safeHeroIndex;
            return (
              <div
                key={slide.id}
                aria-hidden={!isCurrent}
                className={`absolute inset-0 transition-opacity duration-700 ease-out ${
                  isCurrent ? 'opacity-100 z-0' : 'opacity-0 z-0 pointer-events-none'
                }`}
              >
                <MediaImage
                  src={slide.banner || slide.cover}
                  alt={slide.title}
                  className={`w-full h-full object-cover object-center transition-transform duration-[7500ms] ease-out ${
                    isCurrent && !prefersReducedMotion ? 'scale-[1.04]' : 'scale-100'
                  }`}
                />
              </div>
            );
          })}

          {/* Multi-stop Liquid Glass Scrims */}
          <div
            aria-hidden="true"
            className="absolute inset-0 z-[1] pointer-events-none"
            style={{
              background:
                'linear-gradient(to right, rgba(9,9,13,0.94) 0%, rgba(9,9,13,0.68) 46%, rgba(9,9,13,0.22) 100%)',
            }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-3/4 z-[1] pointer-events-none bg-gradient-to-t from-[#09090d] via-[#09090d]/55 to-transparent"
          />

          {/* Foreground Content */}
          <div className="relative z-10 w-full p-5 sm:p-8 lg:p-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="flex items-end gap-5 max-w-3xl">
              {/* Crisp portrait cover thumb on md+ */}
              <div className="hidden md:block w-32 lg:w-36 aspect-[2/3] rounded-2xl overflow-hidden liquid-glass shrink-0 shadow-2xl">
                <MediaImage
                  src={activeHero.cover}
                  alt={activeHero.title}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="space-y-3 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full liquid-pill text-[11px] font-bold uppercase tracking-wider text-white">
                    <Sparkles className="w-3 h-3 text-amber-300" />
                    Featured Manga
                  </span>
                  {activeHero.status && (
                    <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-[11px] font-semibold">
                      {activeHero.status}
                    </span>
                  )}
                  {formatChapterBadge(activeHero.latestChapter) && (
                    <span className="px-2.5 py-1 rounded-full liquid-pill text-[11px] font-semibold text-white/90">
                      {formatChapterBadge(activeHero.latestChapter)}
                    </span>
                  )}
                </div>

                <h1 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight leading-[0.98] text-white drop-shadow-xl line-clamp-2">
                  {activeHero.title}
                </h1>

                {activeHero.genres?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeHero.genres.slice(0, 4).map((genre) => (
                      <span
                        key={genre}
                        className="px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[11px] font-medium text-white/85"
                      >
                        {genre}
                      </span>
                    ))}
                  </div>
                )}

                {activeHero.description && (
                  <p className="text-sm text-white/75 line-clamp-2 max-w-2xl leading-relaxed">
                    {activeHero.description}
                  </p>
                )}

                <div className="pt-1 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => openManga(activeHero)}
                    className="inline-flex items-center gap-2 rounded-full bg-white text-black hover:bg-white/90 font-bold text-sm px-6 py-2.5 shadow-xl cursor-pointer transition active:scale-95"
                  >
                    <BookOpen className="w-4 h-4" />
                    Read Chapter 1
                  </button>
                </div>
              </div>
            </div>

            {/* Slide Controls */}
            {heroSlides.length > 1 && (
              <div className="flex items-center gap-2 self-start md:self-end shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setHeroPaused(true);
                    setHeroIndex((prev) => (prev - 1 + heroSlides.length) % heroSlides.length);
                  }}
                  aria-label="Previous featured manga"
                  className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <div className="flex items-center gap-1.5 px-1">
                  {heroSlides.map((slide, idx) => {
                    const active = idx === safeHeroIndex;
                    return (
                      <button
                        key={slide.id}
                        type="button"
                        aria-label={`Show featured manga ${idx + 1}: ${slide.title}`}
                        onClick={() => {
                          setHeroPaused(true);
                          setHeroIndex(idx);
                        }}
                        className={`h-1.5 rounded-full transition-all cursor-pointer ${
                          active ? 'w-6 bg-white' : 'w-2 bg-white/35 hover:bg-white/60'
                        }`}
                      />
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setHeroPaused(true);
                    setHeroIndex((prev) => (prev + 1) % heroSlides.length);
                  }}
                  aria-label="Next featured manga"
                  className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Trending Manga Horizontal Rail (default browse view) */}
      {!isSearchMode && selectedGenre === 'All' && trendingItems.length > 0 && (
        <section className="space-y-3" aria-label="Trending Manga">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg md:text-xl font-bold tracking-tight text-white">
              Trending Manga
            </h2>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => scrollRail(-1)}
                aria-label="Scroll Trending Manga left"
                className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollRail(1)}
                aria-label="Scroll Trending Manga right"
                className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            ref={railRef}
            className="flex gap-3.5 md:gap-4 overflow-x-auto no-scrollbar scroll-smooth pb-2"
          >
            {trendingItems.map((item) => (
              <MangaCard
                key={`trending-${item.id}`}
                item={item}
                onOpen={(selected) => openManga(selected)}
                className="w-[152px] sm:w-[172px] md:w-[186px] shrink-0"
              />
            ))}
          </div>
        </section>
      )}

      {/* Main Catalog / Search Results / Genre Grid */}
      <section className="space-y-4" aria-label="Manga Catalog">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg md:text-xl font-bold tracking-tight text-white">
            {formatCatalogHeading(submittedQuery, selectedGenre, selectedSource)}
          </h2>
          {!showInitialSkeleton && !searching && (
            <span className="liquid-pill px-3 py-1 text-xs font-medium text-white/75">
              {filteredItems.length} {filteredItems.length === 1 ? 'title' : 'titles'}
            </span>
          )}
        </div>

        {showInitialSkeleton || (isSearchMode && searching && filteredItems.length === 0) ? (
          <MangaGridSkeleton count={12} />
        ) : catalogError && baseCatalog.length === 0 ? (
          <div className="liquid-glass rounded-3xl p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-white/90">{catalogError}</p>
            <button
              type="button"
              onClick={() => setCatalogRetryTick((t) => t + 1)}
              className="liquid-pill px-4 py-2 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Catalog
            </button>
          </div>
        ) : searchError && isSearchMode ? (
          <div className="liquid-glass rounded-3xl p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-white/90">{searchError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {submittedQuery && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Clear Search
                </button>
              )}
              {selectedGenre !== 'All' && (
                <button
                  type="button"
                  onClick={() => setSelectedGenre('All')}
                  className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Show All Genres
                </button>
              )}
              {selectedSource !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedSource('all')}
                  className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  All Sources
                </button>
              )}
            </div>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="liquid-glass rounded-3xl p-10 text-center space-y-3">
            <BookOpen className="w-8 h-8 mx-auto text-white/40" />
            <p className="text-sm font-semibold text-white/85">
              No manga matched your current filter.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {submittedQuery && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Clear Search
                </button>
              )}
              {selectedGenre !== 'All' && (
                <button
                  type="button"
                  onClick={() => setSelectedGenre('All')}
                  className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Show All Genres
                </button>
              )}
              {selectedSource !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedSource('all')}
                  className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  All Sources
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {filteredItems.map((item) => (
              <MangaCard
                key={item.id}
                item={item}
                onOpen={(selected) => openManga(selected)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
