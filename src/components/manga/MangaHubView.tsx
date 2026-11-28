import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { MangaChapter, MangaItem } from '../../types/media';
import { MediaImage } from '../glass/MediaImage';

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

const BLOCKED_MATURE_GENRES = new Set([
  'ecchi',
  'hentai',
  'adult',
  'mature',
  'smut',
  'erotica',
  'harem',
  'yaoi',
  'yuri',
  'pornhwa',
  'nsfw',
  'r18',
  '18+',
]);

function getCleanSfwGenres(genres?: string[]): string[] {
  if (!Array.isArray(genres) || genres.length === 0) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of genres) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (BLOCKED_MATURE_GENRES.has(key) || seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

function formatChapterBadge(latestChapter?: string): string | null {
  const raw = (latestChapter || '').trim();
  if (!raw) return null;
  if (/^(ch\.?|chapter|vol\.?|volume|ep\.?)\b/i.test(raw)) {
    return raw;
  }
  return `Ch. ${raw}`;
}

function formatChapterLine(label?: string, num?: number): string {
  const raw = (label || '').trim();
  if (raw) {
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      return `Chapter ${raw}`;
    }
    if (/^(?:ch\.?|chapter)$/i.test(raw)) {
      return typeof num === 'number' && Number.isFinite(num) && num >= 0 ? `Chapter ${num}` : '';
    }
    const chMatch = raw.match(/^(?:chapter|ch\.?)\b[\s:.-]*(.+)$/i);
    if (chMatch && chMatch[1]) {
      return `Chapter ${chMatch[1].trim()}`;
    }
    return raw;
  }
  if (typeof num === 'number' && Number.isFinite(num) && num >= 0) {
    return `Chapter ${num}`;
  }
  return '';
}

const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

function formatRelativeUpdateTime(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'invalid date') return '';

  if (!ISO_TIMESTAMP_RE.test(trimmed)) {
    return trimmed;
  }

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) {
    return '';
  }

  const diffMs = Date.now() - parsedMs;
  if (diffMs < 60_000 && diffMs >= -60_000) {
    return 'Just now';
  }

  if (diffMs >= 60_000) {
    const diffMins = Math.floor(diffMs / 60_000);
    if (diffMins < 60) return `${diffMins}m ago`;

    const diffHours = Math.floor(diffMs / 3_600_000);
    if (diffHours < 24) return `${diffHours}h ago`;

    const diffDays = Math.floor(diffMs / 86_400_000);
    if (diffDays === 1) return '1 day ago';
    if (diffDays <= 7) return `${diffDays} days ago`;
  }

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(new Date(parsedMs));
}

function getDistinctChapterSubtitle(
  chapterLine: string,
  rawTitle?: string,
  rawLabel?: string
): string | null {
  const title = (rawTitle || '').trim();
  if (!title) return null;

  const lowerTitle = title.toLowerCase();
  if (
    lowerTitle === chapterLine.toLowerCase() ||
    (rawLabel && lowerTitle === rawLabel.trim().toLowerCase()) ||
    /^\d+(?:\.\d+)?$/.test(title)
  ) {
    return null;
  }

  const stripped = title
    .replace(/^(?:ch\.?|chapter)\s*\d+(?:\.\d+)?\s*(?:[:\-–—]\s*)?/i, '')
    .trim();
  if (!stripped) return null;

  return stripped.length > 48 ? `${stripped.slice(0, 45).trimEnd()}...` : stripped;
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

interface MangaPosterCardProps {
  item: MangaItem;
  onOpen: (item: MangaItem) => void;
  variant?: 'portrait' | 'featured';
  className?: string;
}

const MangaPosterCard: React.FC<MangaPosterCardProps> = ({
  item,
  onOpen,
  variant = 'portrait',
  className = '',
}) => {
  const chapterBadge = formatChapterBadge(item.latestChapter);
  const sfwGenres = getCleanSfwGenres(item.genres);
  const chapterLine =
    formatChapterLine(
      item.latestChapter || item.recentChapters?.[0]?.chapterLabel,
      item.recentChapters?.[0]?.number
    ) ||
    sfwGenres[0] ||
    'Manga Series';
  const hasRating = typeof item.rating === 'number' && Number.isFinite(item.rating) && item.rating > 0;

  if (variant === 'featured') {
    return (
      <button
        type="button"
        onClick={() => onOpen(item)}
        className={`relative w-[290px] sm:w-[350px] lg:w-[390px] h-[235px] sm:h-[268px] lg:h-[285px] shrink-0 rounded-[18px] overflow-hidden bg-white/5 border border-white/15 group text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${className}`}
      >
        <MediaImage
          src={item.banner || item.cover}
          alt={item.title}
          className="w-full h-full object-cover object-center group-hover:scale-105 transition duration-500"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/92 via-black/40 to-black/15" />

        <div className="absolute top-3 left-3 flex items-center gap-1.5">
          <span className="bg-amber-400/95 text-black px-2.5 py-0.5 rounded-full text-[10px] font-extrabold tracking-wider uppercase shadow-sm">
            FEATURED
          </span>
          {item.status && (
            <span className="bg-emerald-500/90 text-black px-1.5 py-0.5 rounded-md text-[9px] font-extrabold shadow-sm">
              {item.status}
            </span>
          )}
        </div>

        <div className="absolute inset-x-0 bottom-0 p-4 flex items-end justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <p className="text-base sm:text-lg font-bold text-white truncate drop-shadow">
              {item.title}
            </p>
            <div className="flex items-center gap-2 text-xs text-white/75 truncate">
              {chapterBadge && <span className="text-amber-300 font-bold">{chapterBadge}</span>}
              {chapterBadge && sfwGenres[0] && <span>•</span>}
              {sfwGenres[0] && <span className="truncate text-white/65">{sfwGenres[0]}</span>}
            </div>
          </div>

          <span className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center shadow-lg shrink-0 group-hover:scale-105 transition">
            <BookOpen className="w-4 h-4" />
          </span>
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className={`w-full group text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-[16px] ${className}`}
    >
      <div className="relative aspect-[2/3] w-full rounded-[16px] overflow-hidden bg-white/5 border border-white/12">
        <MediaImage
          src={item.cover}
          alt={item.title}
          className="w-full h-full object-cover object-center group-hover:scale-105 transition duration-500"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent" />

        {item.status && (
          <span className="absolute top-2 right-2 bg-black/45 backdrop-blur-md border border-white/15 text-white/95 px-1.5 py-0.5 text-[9px] font-bold rounded-md">
            {item.status}
          </span>
        )}
      </div>

      <div className="pt-2 px-0.5 space-y-0.5">
        <p className="text-xs sm:text-[13px] font-semibold text-white truncate">{item.title}</p>
        <p className="text-[11px] font-medium text-white/65 truncate">{chapterLine}</p>
        {hasRating && (
          <p className="text-[10px] text-amber-400 font-semibold flex items-center gap-1 tabular-nums">
            <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400 shrink-0" aria-hidden="true" />
            <span>{item.rating!.toFixed(1)}</span>
          </p>
        )}
      </div>
    </button>
  );
};

interface MangaRailProps {
  title: string;
  items: MangaItem[];
  variant?: 'mixed' | 'top10' | 'portrait';
  onSelect: (item: MangaItem) => void;
}

const MangaRail: React.FC<MangaRailProps> = ({
  title,
  items,
  variant = 'portrait',
  onSelect,
}) => {
  const railRef = useRef<HTMLDivElement | null>(null);
  const visibleItems = variant === 'top10' ? items.slice(0, 10) : items;

  if (visibleItems.length === 0) return null;

  const scrollRail = (direction: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    const offset = Math.max(320, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: direction * offset, behavior: 'smooth' });
  };

  return (
    <section className="space-y-3" aria-label={title}>
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg md:text-xl font-bold tracking-tight text-white">{title}</h2>

        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => scrollRail(-1)}
            aria-label={`Scroll ${title} left`}
            className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => scrollRail(1)}
            aria-label={`Scroll ${title} right`}
            className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="flex items-start gap-3.5 md:gap-4 overflow-x-auto no-scrollbar scroll-smooth pb-2"
      >
        {visibleItems.map((item, idx) => {
          if (variant === 'mixed' && idx === 0) {
            return (
              <MangaPosterCard
                key={`${title}-${item.id}`}
                item={item}
                onOpen={onSelect}
                variant="featured"
              />
            );
          }

          if (variant === 'top10') {
            const topSfwGenres = getCleanSfwGenres(item.genres);
            const topChapter = formatChapterLine(
              item.latestChapter || item.recentChapters?.[0]?.chapterLabel,
              item.recentChapters?.[0]?.number
            );
            return (
              <button
                key={`${title}-${item.id}`}
                type="button"
                onClick={() => onSelect(item)}
                className="relative w-[170px] sm:w-[190px] lg:w-[205px] shrink-0 group cursor-pointer text-left pl-6 sm:pl-7 pb-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-[16px]"
              >
                <div className="relative aspect-[2/3] w-full rounded-[16px] overflow-hidden bg-white/5 border border-white/12">
                  <MediaImage
                    src={item.cover}
                    alt={item.title}
                    className="w-full h-full object-cover object-center group-hover:scale-105 transition duration-500"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/40 to-transparent" />

                  <div className="absolute inset-x-0 bottom-0 p-2.5 pl-12 sm:pl-14">
                    <p className="text-xs sm:text-[13px] font-bold text-white truncate drop-shadow">
                      {item.title}
                    </p>
                    <p className="text-[11px] font-medium text-white/80 truncate mt-0.5">
                      {topChapter || topSfwGenres[0] || 'Top Manga'}
                    </p>
                    {topChapter && topSfwGenres[0] && (
                      <p className="text-[10px] text-white/55 truncate">{topSfwGenres[0]}</p>
                    )}
                  </div>
                </div>

                <span
                  aria-hidden="true"
                  className="top10-stroke-num absolute left-0 bottom-0 z-20 text-[68px] md:text-[82px] font-black leading-none select-none pointer-events-none"
                >
                  {idx + 1}
                </span>
              </button>
            );
          }

          if (variant === 'mixed') {
            return (
              <MangaPosterCard
                key={`${title}-${item.id}`}
                item={item}
                onOpen={onSelect}
                className="w-[155px] sm:w-[178px] lg:w-[192px] shrink-0"
              />
            );
          }

          return (
            <MangaPosterCard
              key={`${title}-${item.id}`}
              item={item}
              onOpen={onSelect}
              className="w-[140px] sm:w-[158px] lg:w-[172px] shrink-0"
            />
          );
        })}
      </div>
    </section>
  );
};

interface LatestUpdatesSectionProps {
  items: MangaItem[];
  onOpen: (item: MangaItem, chapterId?: string) => void;
}

const LatestUpdatesSection: React.FC<LatestUpdatesSectionProps> = ({ items, onOpen }) => {
  const visibleItems = items.slice(0, 12);
  if (visibleItems.length === 0) return null;

  return (
    <section className="space-y-3.5" aria-label="Latest Updates">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg md:text-xl font-bold tracking-tight text-white">Latest Updates</h2>
        <span className="liquid-pill px-3 py-1 text-xs font-medium text-white/75">
          Fresh Chapters
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {visibleItems.map((item) => {
          const chapters: MangaChapter[] =
            Array.isArray(item.recentChapters) && item.recentChapters.length > 0
              ? item.recentChapters.slice(0, 3)
              : item.latestChapter && item.latestChapter.trim()
              ? [
                  {
                    id: '',
                    title: '',
                    number: Number.NaN,
                    chapterLabel: item.latestChapter,
                    publishedAt: item.updatedAt,
                  },
                ]
              : [];

          return (
            <article
              key={`latest-${item.id}`}
              className="liquid-glass rounded-2xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.06] transition-colors p-3 sm:p-3.5 flex gap-3.5 items-start"
            >
              <button
                type="button"
                onClick={() => onOpen(item)}
                aria-label={`Open ${item.title}`}
                className="w-[78px] sm:w-[90px] aspect-[2/3] rounded-xl overflow-hidden bg-white/5 border border-white/10 shrink-0 group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <MediaImage
                  src={item.cover}
                  alt={item.title}
                  className="w-full h-full object-cover object-center group-hover:scale-105 transition duration-500"
                />
              </button>

              <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => onOpen(item)}
                    className="text-sm sm:text-[15px] font-bold text-white truncate text-left hover:text-white/85 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded"
                  >
                    {item.title}
                  </button>
                  {item.status && (
                    <span className="bg-white/10 border border-white/12 text-white/80 px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0">
                      {item.status}
                    </span>
                  )}
                </div>

                {chapters.length > 0 ? (
                  <div className="space-y-1.5">
                    {chapters.map((ch, idx) => {
                      const chapterLabel =
                        formatChapterLine(ch.chapterLabel, ch.number) || 'Latest Chapter';
                      const subtitle = getDistinctChapterSubtitle(
                        chapterLabel,
                        ch.title,
                        ch.chapterLabel
                      );
                      const timeText = formatRelativeUpdateTime(ch.publishedAt);

                      return (
                        <button
                          key={`${item.id}-${ch.id || idx}`}
                          type="button"
                          onClick={() => onOpen(item, ch.id || undefined)}
                          className="w-full min-h-[40px] sm:min-h-0 flex items-center justify-between gap-2.5 px-3 sm:px-2.5 py-2 sm:py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.06] hover:border-white/15 transition text-left cursor-pointer group/ch focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                        >
                          <div className="min-w-0 flex items-baseline gap-1.5">
                            <span
                              className={`text-xs font-medium text-white/90 group-hover/ch:text-white truncate ${
                                subtitle ? 'shrink-0 max-w-[55%]' : ''
                              }`}
                            >
                              {chapterLabel}
                            </span>
                            {subtitle && (
                              <span className="text-[11px] text-white/45 truncate">
                                · {subtitle}
                              </span>
                            )}
                          </div>

                          {timeText && (
                            <span className="text-[11px] text-white/45 shrink-0 tabular-nums">
                              {timeText}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-white/50">Chapters available to read</p>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};

const MangaGridSkeleton: React.FC<{ count?: number }> = ({ count = 16 }) => (
  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8 gap-x-3 gap-y-4">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="aspect-[2/3] w-full rounded-[16px] bg-white/5 animate-pulse" />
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
  const [latestCatalog, setLatestCatalog] = useState<MangaItem[]>([]);

  // Search & genre filter state
  const [searchInput, setSearchInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MangaItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedGenre, setSelectedGenre] = useState<string>('All');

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

  // Fetch latest updated titles independently so Latest Updates shows recent chapters
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    fetch('/api/manga/catalog?sort=latest', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Latest updates request failed (${res.status})`);
        return (await res.json()) as { items?: MangaItem[] };
      })
      .then((data) => {
        if (!active) return;
        const items = Array.isArray(data?.items) ? dedupeManga(data.items) : [];
        if (items.length > 0) {
          setLatestCatalog(items);
        }
      })
      .catch((err: unknown) => {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        // Silently fall back to catalog items with recentChapters / latestChapter
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [catalogRetryTick]);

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

  // Execute search / genre query against /api/manga/catalog?q=...&genre=...
  useEffect(() => {
    const activeGenre = selectedGenre !== 'All' ? selectedGenre : '';
    if (!submittedQuery && !activeGenre) {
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
  }, [submittedQuery, selectedGenre]);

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

  const isSearchMode = Boolean(submittedQuery) || selectedGenre !== 'All';

  const genreOptions = useMemo(() => {
    const knownLower = new Set<string>(DEFAULT_GENRES.map((g) => g.toLowerCase()));
    const extras: string[] = [];
    for (const item of baseCatalog) {
      for (const clean of getCleanSfwGenres(item.genres)) {
        const key = clean.toLowerCase();
        if (!knownLower.has(key)) {
          knownLower.add(key);
          extras.push(clean);
        }
      }
    }
    return [...DEFAULT_GENRES, ...extras.slice(0, 6)];
  }, [baseCatalog]);

  const filteredItems = useMemo(
    () => (isSearchMode ? searchResults ?? [] : baseCatalog),
    [isSearchMode, searchResults, baseCatalog]
  );

  const heroSlides = useMemo(() => {
    const dedicated = baseCatalog.filter(
      (item) => Boolean(item.banner && item.banner !== item.cover)
    );
    const rest = baseCatalog.filter(
      (item) => !(item.banner && item.banner !== item.cover) && Boolean(item.cover)
    );
    const combined = [...dedicated, ...rest];
    return (combined.length > 0 ? combined : baseCatalog).slice(0, 5);
  }, [baseCatalog]);

  const safeHeroIndex = heroSlides.length > 0 ? heroIndex % heroSlides.length : 0;
  const activeHero = heroSlides[safeHeroIndex] ?? null;
  const hasDedicatedBanner = Boolean(
    activeHero?.banner && activeHero.banner !== activeHero.cover
  );
  const activeHeroGenres = useMemo(
    () => getCleanSfwGenres(activeHero?.genres),
    [activeHero?.genres]
  );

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

  // Curated rails matching Movies section structure without exposing provider names
  const popularRail = useMemo(() => baseCatalog.slice(0, 18), [baseCatalog]);
  const top10Rail = useMemo(() => baseCatalog.slice(0, 10), [baseCatalog]);
  const latestUpdatesItems = useMemo(() => {
    const fallbackItems = baseCatalog.filter(
      (item) =>
        (Array.isArray(item.recentChapters) && item.recentChapters.length > 0) ||
        Boolean(item.latestChapter && item.latestChapter.trim())
    );
    const source = latestCatalog.length > 0 ? latestCatalog : fallbackItems;
    return source.slice(0, 12);
  }, [latestCatalog, baseCatalog]);
  const actionRail = useMemo(() => {
    const matched = baseCatalog.filter((m) =>
      (m.genres || []).some((g) => /action|adventure|shounen|fantasy/i.test(g))
    );
    return (matched.length >= 6 ? matched : baseCatalog.slice(10, 28)).slice(0, 18);
  }, [baseCatalog]);
  const manhwaRail = useMemo(() => {
    const matched = baseCatalog.filter(
      (m) =>
        m.source === 'webtoonclub' ||
        /manhwa|webtoon/i.test(m.subtitle || '') ||
        (m.genres || []).some((g) => /manhwa|webtoon/i.test(g))
    );
    return matched.slice(0, 18);
  }, [baseCatalog]);

  const showInitialSkeleton = catalogLoading && baseCatalog.length === 0;
  const catalogHeading = submittedQuery
    ? selectedGenre !== 'All'
      ? `${selectedGenre} Results for "${submittedQuery}"`
      : `Search Results for "${submittedQuery}"`
    : selectedGenre === 'All'
    ? 'All Manga'
    : `${selectedGenre} Manga`;

  return (
    <div className="space-y-6 pb-10">
      {/* Full-Bleed Hero Showcase matching Movies section (when not actively filtering/searching) */}
      {!isSearchMode && showInitialSkeleton && (
        <div className="relative -mx-4 sm:-mx-6 lg:-mx-10 xl:-mx-12 2xl:-mx-16 -mt-[max(12px,env(safe-area-inset-top))] md:-mt-24 min-h-[460px] md:min-h-[580px] lg:min-h-[640px] bg-white/5 animate-pulse flex items-end">
          <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 2xl:px-16 pb-12 space-y-3 max-w-xl">
            <div className="h-12 w-3/4 rounded-2xl bg-white/10" />
            <div className="h-4 w-full rounded-full bg-white/10" />
            <div className="h-10 w-36 rounded-full bg-white/15 mt-2" />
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
          className="relative -mx-4 sm:-mx-6 lg:-mx-10 xl:-mx-12 2xl:-mx-16 -mt-[max(12px,env(safe-area-inset-top))] md:-mt-24 min-h-[460px] md:min-h-[580px] lg:min-h-[640px] xl:min-h-[680px] overflow-hidden flex items-end select-none"
        >
          {/* Full-bleed crossfading backdrop */}
          {heroSlides.map((slide, idx) => {
            const isCurrent = idx === safeHeroIndex;
            const slideHasDedicatedBanner = Boolean(slide.banner && slide.banner !== slide.cover);
            return (
              <div
                key={slide.id}
                aria-hidden={!isCurrent}
                className={`absolute inset-0 bg-[#09090c] transition-opacity duration-700 ease-out ${
                  isCurrent ? 'opacity-100 z-0' : 'opacity-0 z-0 pointer-events-none'
                }`}
              >
                <MediaImage
                  src={slideHasDedicatedBanner ? slide.banner : slide.cover}
                  alt={slide.title}
                  className={
                    slideHasDedicatedBanner
                      ? `w-full h-full object-cover object-center transition-transform duration-[7500ms] ease-out ${
                          isCurrent && !prefersReducedMotion ? 'scale-[1.03]' : 'scale-100'
                        }`
                      : 'w-full h-full object-cover object-[50%_22%] blur-[3px] scale-105 opacity-75'
                  }
                />
              </div>
            );
          })}

          {/* Multi-stop Vignettes matching WatchHeroBillboard */}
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

          {/* Bottom-Left Typography & CTA Stack + Crisp Portrait Key-Art Card when no widescreen banner */}
          <div className="relative z-10 w-full px-4 sm:px-6 lg:px-10 xl:px-12 2xl:px-16 pb-10 md:pb-14 pt-[max(24px,env(safe-area-inset-top))] md:pt-36 flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3.5">
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black uppercase tracking-tight leading-[0.95] text-white drop-shadow-2xl line-clamp-2">
                {activeHero.title}
              </h1>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-white/80 font-medium">
                <span className="text-white/95 font-semibold tracking-wide">Featured Manga</span>
                {activeHero.status && (
                  <>
                    <span className="text-white/40">•</span>
                    <span className="text-emerald-400 font-semibold">{activeHero.status}</span>
                  </>
                )}
                {activeHeroGenres.length > 0 && (
                  <>
                    <span className="text-white/40">•</span>
                    <span>{activeHeroGenres.slice(0, 3).join(' · ')}</span>
                  </>
                )}
                {formatChapterBadge(activeHero.latestChapter) && (
                  <>
                    <span className="text-white/40">•</span>
                    <span className="text-amber-300 font-bold">
                      {formatChapterBadge(activeHero.latestChapter)}
                    </span>
                  </>
                )}
              </div>

              {activeHero.description && (
                <p className="text-xs sm:text-sm text-white/70 line-clamp-2 max-w-xl leading-relaxed">
                  {activeHero.description}
                </p>
              )}

              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => openManga(activeHero)}
                  className="bg-white hover:bg-white/90 text-black font-bold px-6 py-2.5 rounded-full inline-flex items-center gap-2 text-sm shadow-[0_12px_32px_rgba(0,0,0,0.45)] transition active:scale-95 cursor-pointer"
                >
                  <BookOpen className="w-4 h-4" />
                  Read now
                </button>
              </div>
            </div>

            <div className="flex flex-col items-start md:items-end gap-4 shrink-0 self-start md:self-end">
              {!hasDedicatedBanner && activeHero.cover && (
                <div className="hidden md:block w-44 lg:w-52 aspect-[2/3] rounded-2xl overflow-hidden shadow-2xl border border-white/15 bg-white/5">
                  <MediaImage
                    src={activeHero.cover}
                    alt={`${activeHero.title} cover art`}
                    className="w-full h-full object-cover object-center"
                  />
                </div>
              )}

              {heroSlides.length > 1 && (
                <div className="flex items-center gap-1.5 pb-1">
                  {heroSlides.map((slide, idx) => {
                    const isCurrent = idx === safeHeroIndex;
                    return (
                      <button
                        key={slide.id}
                        type="button"
                        onClick={() => {
                          setHeroIndex(idx);
                          setHeroPaused(true);
                        }}
                        aria-label={`Show featured manga ${idx + 1}: ${slide.title}`}
                        className="p-1.5 sm:p-0 inline-flex items-center justify-center cursor-pointer"
                      >
                        <span
                          className={`block h-1.5 rounded-full transition-all duration-300 ${
                            isCurrent ? 'w-7 bg-white' : 'w-2.5 bg-white/35 hover:bg-white/65'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Search & Genre Toolbar */}
      <section aria-label="Manga Search and Genre Filters" className="space-y-3 pt-1">
        <form onSubmit={handleSearchSubmit} className="max-w-xl">
          <div className="liquid-glass rounded-full px-4 py-2 flex items-center gap-3">
            <Search className="w-4 h-4 text-white/60 shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search manga & manhwa..."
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
                className="w-6 h-6 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer shrink-0 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </form>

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
                className={`min-h-[38px] sm:min-h-0 px-3.5 py-2 sm:py-1.5 rounded-full text-xs whitespace-nowrap cursor-pointer transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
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

      {/* Default Browse View: Horizontal Rails + Compact Grid (matches Movies) */}
      {!isSearchMode && !showInitialSkeleton && baseCatalog.length > 0 && (
        <div className="space-y-8 pt-1">
          <MangaRail
            title="Popular Manga"
            items={popularRail}
            variant="mixed"
            onSelect={(selected) => openManga(selected)}
          />
          <MangaRail
            title="Top 10"
            items={top10Rail}
            variant="top10"
            onSelect={(selected) => openManga(selected)}
          />
          <LatestUpdatesSection items={latestUpdatesItems} onOpen={openManga} />
          <MangaRail
            title="Action & Adventure"
            items={actionRail}
            variant="portrait"
            onSelect={(selected) => openManga(selected)}
          />
          {manhwaRail.length > 0 && (
            <MangaRail
              title="Manhwa & Webtoons"
              items={manhwaRail}
              variant="portrait"
              onSelect={(selected) => openManga(selected)}
            />
          )}
        </div>
      )}

      {/* Catalog / Filtered Results Compact Grid */}
      <section className="space-y-4 pt-2" aria-label="Manga Catalog">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg md:text-xl font-bold tracking-tight text-white">
            {catalogHeading}
          </h2>
          {!showInitialSkeleton && !searching && (
            <span className="liquid-pill px-3 py-1 text-xs font-medium text-white/75">
              {filteredItems.length} {filteredItems.length === 1 ? 'title' : 'titles'}
            </span>
          )}
        </div>

        {showInitialSkeleton ||
        (isSearchMode && (searching || searchResults === null) && filteredItems.length === 0) ? (
          <MangaGridSkeleton count={16} />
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
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8 gap-x-3 gap-y-4 items-start">
            {filteredItems.map((item) => (
              <MangaPosterCard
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
