import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignJustify,
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  List,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { MangaChapter, MangaItem } from '../../types/media';
import { AdaptiveBackdrop, finishClass } from '../glass/LiquidGlassUI';

type ReadingMode = 'vertical' | 'single';

const MIN_ZOOM = 50;
const MAX_ZOOM = 150;
const ZOOM_STEP = 15;
const BASE_READER_WIDTH_PX = 820;

interface MangaPageImageProps {
  src: string;
  pageNumber: number;
  eager?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

const MangaPageImage: React.FC<MangaPageImageProps> = ({
  src,
  pageNumber,
  eager = false,
  className = '',
  style,
}) => {
  const [prevSrc, setPrevSrc] = useState(src);
  const [step, setStep] = useState<'direct' | 'proxy' | 'failed'>('direct');
  const [retryCount, setRetryCount] = useState(0);

  if (src !== prevSrc) {
    setPrevSrc(src);
    setStep('direct');
  }

  const isLocal = !src || src.startsWith('/') || src.startsWith('blob:') || src.startsWith('data:');

  if (!src || step === 'failed') {
    return (
      <div className="w-full min-h-[260px] rounded-2xl liquid-glass flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-xs font-medium text-white/70">
          Page {pageNumber} could not be loaded
        </p>
        <button
          type="button"
          onClick={() => {
            setStep('direct');
            setRetryCount((c) => c + 1);
          }}
          className="liquid-pill px-3.5 py-1.5 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry Page
        </button>
      </div>
    );
  }

  const resolvedSrc =
    step === 'proxy' && !isLocal && src.startsWith('http')
      ? `/api/proxy-image?url=${encodeURIComponent(src)}`
      : src;

  return (
    <img
      key={`${resolvedSrc}-${retryCount}`}
      src={resolvedSrc}
      alt={`Manga page ${pageNumber}`}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      onError={() => {
        if (step === 'direct' && !isLocal && src.startsWith('http')) {
          setStep('proxy');
        } else {
          setStep('failed');
        }
      }}
      style={style}
      className={className}
    />
  );
};

function formatChapterOptionLabel(chap: MangaChapter): string {
  const label = (chap.chapterLabel || '').trim();
  const title = (chap.title || '').trim();
  const base = label || `Ch. ${chap.number}`;
  if (!title || title.toLowerCase() === base.toLowerCase()) {
    return base;
  }
  return `${base} — ${title}`;
}

export const MangaReaderModal: React.FC = () => {
  const {
    activeManga,
    activeMangaChapterId,
    closeManga,
    activePalette,
    glassFinish,
  } = useAppStore();

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const [mangaDetail, setMangaDetail] = useState<MangaItem | null>(null);
  const [chapters, setChapters] = useState<MangaChapter[]>([]);
  const [chaptersLoading, setChaptersLoading] = useState(false);
  const [chaptersError, setChaptersError] = useState<string | null>(null);
  const [detailRetryTick, setDetailRetryTick] = useState(0);

  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null);
  const [pages, setPages] = useState<string[]>([]);
  const [chapterTitle, setChapterTitle] = useState<string>('');
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [pagesRetryTick, setPagesRetryTick] = useState(0);

  const [readingMode, setReadingMode] = useState<ReadingMode>('vertical');
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [currentPage, setCurrentPage] = useState<number>(0);
  const [chapterDrawerOpen, setChapterDrawerOpen] = useState<boolean>(false);
  const [readerControlsOpen, setReaderControlsOpen] = useState<boolean>(false);

  const scrollToTop = useCallback(() => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  // Load manga detail & chapter list when activeManga changes
  useEffect(() => {
    if (!activeManga) {
      setMangaDetail(null);
      setChapters([]);
      setSelectedChapterId(null);
      setPages([]);
      setChapterTitle('');
      setChaptersError(null);
      setPagesError(null);
      setChapterDrawerOpen(false);
      setReaderControlsOpen(false);
      return;
    }

    setMangaDetail(activeManga);
    setChapters([]);
    setSelectedChapterId(null);
    setPages([]);
    setChapterTitle('');
    setCurrentPage(0);
    setChaptersError(null);
    setPagesError(null);
    setChapterDrawerOpen(false);
    setReaderControlsOpen(false);

    const existingChapters = Array.isArray(activeManga.chapters) ? activeManga.chapters : [];
    if (existingChapters.length > 0) {
      setMangaDetail(activeManga);
      setChapters(existingChapters);
      setChaptersLoading(false);

      const initialChap =
        (activeMangaChapterId && existingChapters.find((c) => c.id === activeMangaChapterId)?.id) ||
        activeMangaChapterId ||
        existingChapters[0]?.id ||
        null;
      setSelectedChapterId(initialChap);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setChaptersLoading(true);
    setMangaDetail(activeManga);

    fetch(`/api/manga/detail?id=${encodeURIComponent(activeManga.id)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load chapters (${res.status})`);
        return (await res.json()) as { manga?: MangaItem; chapters?: MangaChapter[] };
      })
      .then((data) => {
        if (!active) return;
        const resolvedChapters = Array.isArray(data?.chapters)
          ? data.chapters
          : Array.isArray(data?.manga?.chapters)
          ? data.manga.chapters
          : [];
        setMangaDetail(data?.manga ?? activeManga);
        setChapters(resolvedChapters);

        const initialChap =
          (activeMangaChapterId &&
            resolvedChapters.find((c) => c.id === activeMangaChapterId)?.id) ||
          activeMangaChapterId ||
          resolvedChapters[0]?.id ||
          null;
        setSelectedChapterId(initialChap);
      })
      .catch((err: unknown) => {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setChaptersError(err instanceof Error ? err.message : 'Unable to load manga chapters');
        if (activeMangaChapterId) {
          setSelectedChapterId(activeMangaChapterId);
        }
      })
      .finally(() => {
        if (active) setChaptersLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [activeManga, activeMangaChapterId, detailRetryTick]);

  // Fetch pages whenever selectedChapterId belongs to activeManga
  useEffect(() => {
    if (!activeManga || !selectedChapterId || mangaDetail?.id !== activeManga.id) {
      setPages([]);
      setPagesLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setPagesLoading(true);
    setPagesError(null);
    setCurrentPage(0);
    scrollToTop();

    fetch(`/api/manga/pages?chapterId=${encodeURIComponent(selectedChapterId)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load chapter pages (${res.status})`);
        return (await res.json()) as { pages?: string[]; title?: string };
      })
      .then((data) => {
        if (!active) return;
        const nextPages = Array.isArray(data?.pages) ? data.pages.filter(Boolean) : [];
        setPages(nextPages);
        setChapterTitle(data?.title || '');
        setCurrentPage(0);
        scrollToTop();
      })
      .catch((err: unknown) => {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setPages([]);
        setPagesError(err instanceof Error ? err.message : 'Unable to load chapter pages');
      })
      .finally(() => {
        if (active) setPagesLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [activeManga, mangaDetail?.id, selectedChapterId, pagesRetryTick, scrollToTop]);

  // Preload next 3 page images in Single Page mode
  useEffect(() => {
    if (!activeManga || readingMode !== 'single' || pages.length === 0) return;

    for (let offset = 1; offset <= 3; offset += 1) {
      const nextUrl = pages[currentPage + offset];
      if (!nextUrl) break;
      const preloader = new Image();
      preloader.src = nextUrl;
    }
  }, [activeManga, readingMode, pages, currentPage]);

  const currentChapterIndex = useMemo(
    () => chapters.findIndex((c) => c.id === selectedChapterId),
    [chapters, selectedChapterId]
  );

  const activeChapter = useMemo(
    () => (currentChapterIndex >= 0 ? chapters[currentChapterIndex] : null),
    [chapters, currentChapterIndex]
  );

  const prevChapter = useMemo(
    () => (currentChapterIndex > 0 ? chapters[currentChapterIndex - 1] : null),
    [chapters, currentChapterIndex]
  );

  const nextChapter = useMemo(
    () =>
      currentChapterIndex >= 0 && currentChapterIndex < chapters.length - 1
        ? chapters[currentChapterIndex + 1]
        : null,
    [chapters, currentChapterIndex]
  );

  const selectChapter = useCallback(
    (chapId: string) => {
      if (!chapId) return;
      setSelectedChapterId(chapId);
      setCurrentPage(0);
      setChapterDrawerOpen(false);
      scrollToTop();
    },
    [scrollToTop]
  );

  const goToPage = useCallback(
    (pageIdx: number) => {
      if (pages.length === 0) return;
      const clamped = Math.max(0, Math.min(pages.length - 1, pageIdx));
      setCurrentPage(clamped);
      scrollToTop();
    },
    [pages.length, scrollToTop]
  );

  const adjustZoom = useCallback((delta: number) => {
    setZoomPercent((prev) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev + delta)));
  }, []);

  // Keyboard shortcuts: Escape closes modal; ArrowLeft/ArrowRight step pages or chapters
  useEffect(() => {
    if (!activeManga) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (chapterDrawerOpen) {
          setChapterDrawerOpen(false);
        } else {
          closeManga();
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toUpperCase();
      if (
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (readingMode === 'single') {
          if (currentPage > 0) {
            goToPage(currentPage - 1);
          } else if (prevChapter) {
            selectChapter(prevChapter.id);
          }
        } else if (prevChapter) {
          selectChapter(prevChapter.id);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (readingMode === 'single') {
          if (currentPage < pages.length - 1) {
            goToPage(currentPage + 1);
          } else if (nextChapter) {
            selectChapter(nextChapter.id);
          }
        } else if (nextChapter) {
          selectChapter(nextChapter.id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeManga,
    chapterDrawerOpen,
    closeManga,
    readingMode,
    currentPage,
    pages.length,
    prevChapter,
    nextChapter,
    goToPage,
    selectChapter,
  ]);

  if (!activeManga) {
    return null;
  }

  const displayManga = mangaDetail ?? activeManga;
  const maxContentWidth = Math.round(BASE_READER_WIDTH_PX * (zoomPercent / 100));
  const activeChapterDisplay =
    activeChapter?.chapterLabel || chapterTitle || (selectedChapterId ? 'Reading' : 'Chapters');

  return (
    <div
      ref={scrollContainerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${displayManga.title} Manga Reader`}
      className={`fixed inset-0 z-50 overflow-y-auto no-scrollbar ${finishClass(glassFinish)}`}
    >
      <AdaptiveBackdrop
        palette={activePalette}
        finish={glassFinish}
        coverUrl={displayManga.cover}
      />

      {/* Sticky Translucent Top Glass Bar */}
      <header className="sticky top-0 z-30 liquid-glass-strong border-x-0 border-t-0 border-b border-white/15">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-6 py-1.5 sm:py-2.5 pt-[max(8px,env(safe-area-inset-top))] sm:pt-[max(10px,env(safe-area-inset-top))] flex flex-nowrap sm:flex-wrap items-center justify-between gap-1.5 sm:gap-2.5">
          {/* Left: Back + Title + Chapter Select */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={closeManga}
              aria-label="Back to manga catalog"
              className="liquid-pill min-h-[40px] min-w-[40px] sm:min-h-0 sm:min-w-0 sm:h-9 px-2.5 sm:px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Back</span>
            </button>

            <div className="min-w-0 flex-1 max-w-md">
              <div className="flex items-center gap-2 min-w-0">
                <h1 className="text-xs sm:text-base font-bold text-white truncate leading-tight">
                  {displayManga.title}
                </h1>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 mt-0.5">
                {chapters.length > 0 ? (
                  <select
                    aria-label="Select chapter"
                    value={selectedChapterId ?? ''}
                    onChange={(e) => selectChapter(e.target.value)}
                    className="bg-white/10 hover:bg-white/15 border border-white/20 rounded-full px-2 sm:px-2.5 py-0.5 text-[11px] font-medium text-white min-w-0 max-w-full sm:max-w-[280px] truncate cursor-pointer"
                  >
                    {chapters.map((chap) => (
                      <option
                        key={chap.id}
                        value={chap.id}
                        className="bg-[#12131a] text-white"
                      >
                        {formatChapterOptionLabel(chap)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[11px] text-white/65 truncate">
                    {chaptersLoading ? 'Loading chapters...' : activeChapterDisplay}
                  </span>
                )}

                {chapters.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setChapterDrawerOpen((v) => !v)}
                    aria-label="Toggle chapter list"
                    aria-expanded={chapterDrawerOpen}
                    className={`liquid-pill h-6 px-2 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 ${
                      chapterDrawerOpen ? 'bg-white/25 text-white' : 'text-white/80'
                    }`}
                  >
                    <List className="w-3 h-3" />
                    <span className="hidden md:inline">Chapters ({chapters.length})</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right: Prev/Next Chapter + Desktop Mode/Zoom + Mobile Drawer Toggle/Close */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {/* Reading Mode Toggle (Desktop sm+) */}
            <div
              role="group"
              aria-label="Reading mode"
              className="hidden sm:inline-flex liquid-pill p-0.5 items-center gap-0.5"
            >
              <button
                type="button"
                onClick={() => setReadingMode('vertical')}
                aria-pressed={readingMode === 'vertical'}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
                  readingMode === 'vertical'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                <AlignJustify className="w-3 h-3" />
                <span>Vertical</span>
              </button>
              <button
                type="button"
                onClick={() => setReadingMode('single')}
                aria-pressed={readingMode === 'single'}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
                  readingMode === 'single'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                <BookOpen className="w-3 h-3" />
                <span>Single Page</span>
              </button>
            </div>

            {/* Zoom Controls (Desktop sm+) */}
            <div
              role="group"
              aria-label="Page width zoom"
              className="hidden sm:inline-flex liquid-pill h-8 px-1.5 items-center gap-1"
            >
              <button
                type="button"
                onClick={() => adjustZoom(-ZOOM_STEP)}
                disabled={zoomPercent <= MIN_ZOOM}
                aria-label="Zoom out page width"
                className="w-6 h-6 rounded-full inline-flex items-center justify-center text-white/85 hover:bg-white/15 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoomPercent(100)}
                title="Reset zoom to 100%"
                className="px-1.5 text-[11px] font-semibold tabular-nums text-white/90 cursor-pointer"
              >
                {zoomPercent}%
              </button>
              <button
                type="button"
                onClick={() => adjustZoom(ZOOM_STEP)}
                disabled={zoomPercent >= MAX_ZOOM}
                aria-label="Zoom in page width"
                className="w-6 h-6 rounded-full inline-flex items-center justify-center text-white/85 hover:bg-white/15 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Prev / Next Chapter */}
            <div className="inline-flex items-center gap-1 sm:gap-1.5">
              <button
                type="button"
                onClick={() => prevChapter && selectChapter(prevChapter.id)}
                disabled={!prevChapter}
                aria-label="Previous chapter"
                className="liquid-pill min-h-[40px] min-w-[40px] sm:min-h-0 sm:min-w-0 sm:h-8 sm:px-2.5 text-[11px] font-semibold inline-flex items-center justify-center gap-1 text-white/90 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span className="hidden lg:inline">Prev Ch</span>
              </button>
              <button
                type="button"
                onClick={() => nextChapter && selectChapter(nextChapter.id)}
                disabled={!nextChapter}
                aria-label="Next chapter"
                className="liquid-pill min-h-[40px] min-w-[40px] sm:min-h-0 sm:min-w-0 sm:h-8 sm:px-2.5 text-[11px] font-semibold inline-flex items-center justify-center gap-1 text-white/90 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <span className="hidden lg:inline">Next Ch</span>
                <ChevronRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>

            {/* Mobile Controls Drawer Toggle & Close */}
            <button
              type="button"
              onClick={() => setReaderControlsOpen((v) => !v)}
              aria-label="Toggle reading mode and zoom controls"
              aria-expanded={readerControlsOpen}
              className={`sm:hidden liquid-pill w-10 h-10 inline-flex items-center justify-center cursor-pointer shrink-0 ${
                readerControlsOpen ? 'bg-white/25 text-white' : 'text-white/85'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={closeManga}
              aria-label="Close manga reader"
              className="sm:hidden liquid-pill w-10 h-10 inline-flex items-center justify-center text-white/85 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Collapsible Mobile Secondary Controls Strip (Mode & Zoom) */}
        {readerControlsOpen && (
          <div className="sm:hidden border-t border-white/10 bg-black/45 px-3 py-2 flex items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Mobile reading mode"
              className="liquid-pill p-0.5 inline-flex items-center gap-0.5"
            >
              <button
                type="button"
                onClick={() => setReadingMode('vertical')}
                aria-pressed={readingMode === 'vertical'}
                className={`min-h-[36px] px-3 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
                  readingMode === 'vertical'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                <AlignJustify className="w-3.5 h-3.5" />
                <span>Vertical</span>
              </button>
              <button
                type="button"
                onClick={() => setReadingMode('single')}
                aria-pressed={readingMode === 'single'}
                className={`min-h-[36px] px-3 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
                  readingMode === 'single'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Single</span>
              </button>
            </div>

            <div
              role="group"
              aria-label="Mobile page width zoom"
              className="liquid-pill h-9 px-1.5 inline-flex items-center gap-1"
            >
              <button
                type="button"
                onClick={() => adjustZoom(-ZOOM_STEP)}
                disabled={zoomPercent <= MIN_ZOOM}
                aria-label="Zoom out page width"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-white/85 hover:bg-white/15 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoomPercent(100)}
                title="Reset zoom to 100%"
                className="px-1.5 text-[11px] font-semibold tabular-nums text-white/90 cursor-pointer"
              >
                {zoomPercent}%
              </button>
              <button
                type="button"
                onClick={() => adjustZoom(ZOOM_STEP)}
                disabled={zoomPercent >= MAX_ZOOM}
                aria-label="Zoom in page width"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-white/85 hover:bg-white/15 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Collapsible Chapter List Drawer */}
        {chapterDrawerOpen && chapters.length > 0 && (
          <div className="border-t border-white/10 bg-black/55 backdrop-blur-xl">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-white/75">
                  All Chapters ({chapters.length})
                </span>
                <button
                  type="button"
                  onClick={() => setChapterDrawerOpen(false)}
                  aria-label="Close chapter list"
                  className="liquid-pill w-7 h-7 inline-flex items-center justify-center text-white/80 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 max-h-56 overflow-y-auto no-scrollbar pr-1">
                {chapters.map((chap) => {
                  const isCurrent = chap.id === selectedChapterId;
                  return (
                    <button
                      key={chap.id}
                      type="button"
                      onClick={() => selectChapter(chap.id)}
                      className={`px-3 py-2 rounded-xl text-left text-xs font-medium truncate cursor-pointer transition ${
                        isCurrent
                          ? 'liquid-active-pill text-white font-semibold'
                          : 'liquid-pill text-white/80 hover:text-white'
                      }`}
                    >
                      {formatChapterOptionLabel(chap)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Reader Viewport */}
      <main className="relative z-10 px-2 sm:px-6 py-4 sm:py-5 pb-[max(5rem,calc(4rem+env(safe-area-inset-bottom)))] sm:pb-20">
        {chaptersLoading ? (
          <div className="max-w-md mx-auto mt-16 liquid-glass rounded-3xl p-8 text-center space-y-3">
            <Loader2 className="w-8 h-8 animate-spin mx-auto text-white/85" />
            <p className="text-sm font-semibold text-white/90">Loading chapters...</p>
          </div>
        ) : chaptersError && chapters.length === 0 && !selectedChapterId ? (
          <div className="max-w-md mx-auto mt-16 liquid-glass rounded-3xl p-8 text-center space-y-4">
            <p className="text-sm font-semibold text-white/90">{chaptersError}</p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setDetailRetryTick((t) => t + 1)}
                className="liquid-pill px-4 py-2 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
              <button
                type="button"
                onClick={closeManga}
                className="liquid-pill px-4 py-2 text-xs font-semibold text-white/80 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        ) : pagesLoading ? (
          <div className="max-w-md mx-auto mt-16 liquid-glass rounded-3xl p-8 text-center space-y-3">
            <Loader2 className="w-8 h-8 animate-spin mx-auto text-white/85" />
            <p className="text-sm font-semibold text-white/90">
              Loading {activeChapterDisplay} pages...
            </p>
          </div>
        ) : pagesError ? (
          <div className="max-w-md mx-auto mt-16 liquid-glass rounded-3xl p-8 text-center space-y-4">
            <p className="text-sm font-semibold text-white/90">{pagesError}</p>
            <button
              type="button"
              onClick={() => setPagesRetryTick((t) => t + 1)}
              className="liquid-pill px-4 py-2 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Chapter
            </button>
          </div>
        ) : chapters.length === 0 && !selectedChapterId ? (
          <div className="max-w-md mx-auto mt-16 liquid-glass rounded-3xl p-8 text-center space-y-4">
            <p className="text-sm font-semibold text-white/85">
              No chapters are available for this manga yet.
            </p>
            <button
              type="button"
              onClick={closeManga}
              className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Back to Hub
            </button>
          </div>
        ) : pages.length === 0 ? (
          <div className="max-w-md mx-auto mt-16 liquid-glass rounded-3xl p-8 text-center space-y-4">
            <p className="text-sm font-semibold text-white/85">
              No pages are available for this chapter yet.
            </p>
            <div className="flex items-center justify-center gap-2">
              {prevChapter && (
                <button
                  type="button"
                  onClick={() => selectChapter(prevChapter.id)}
                  className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Prev Chapter
                </button>
              )}
              {nextChapter && (
                <button
                  type="button"
                  onClick={() => selectChapter(nextChapter.id)}
                  className="liquid-pill px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Next Chapter
                </button>
              )}
            </div>
          </div>
        ) : readingMode === 'vertical' ? (
          /* Vertical Scroll (Webtoon) Mode */
          <div
            className="w-full mx-auto space-y-8"
            style={{ maxWidth: `${maxContentWidth}px` }}
          >
            <div className="flex flex-col items-center rounded-2xl overflow-hidden bg-black/50 shadow-2xl">
              {pages.map((pageUrl, idx) => (
                <MangaPageImage
                  key={`${selectedChapterId}-${idx}`}
                  src={pageUrl}
                  pageNumber={idx + 1}
                  eager={idx < 3}
                  className="w-full h-auto block select-none"
                />
              ))}
            </div>

            {/* End-of-Chapter Floating Liquid Glass Navigation Bar */}
            <div className="liquid-glass-strong rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-center sm:text-left">
                <p className="text-xs font-bold uppercase tracking-wider text-white/55">
                  End of {activeChapterDisplay}
                </p>
                <p className="text-sm font-semibold text-white mt-0.5">
                  {nextChapter
                    ? `Up Next: ${formatChapterOptionLabel(nextChapter)}`
                    : 'You reached the latest available chapter'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => prevChapter && selectChapter(prevChapter.id)}
                  disabled={!prevChapter}
                  className="liquid-pill px-4 py-2 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Prev Chapter
                </button>

                {nextChapter ? (
                  <button
                    type="button"
                    onClick={() => selectChapter(nextChapter.id)}
                    className="rounded-full bg-white text-black hover:bg-white/90 px-5 py-2 text-xs font-bold inline-flex items-center gap-1.5 shadow-lg cursor-pointer transition active:scale-95"
                  >
                    Next Chapter
                    <ChevronRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={closeManga}
                    className="rounded-full bg-white text-black hover:bg-white/90 px-5 py-2 text-xs font-bold cursor-pointer transition active:scale-95"
                  >
                    Back to Hub
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* Single Page Flip Mode */
          <div
            className="w-full mx-auto space-y-4"
            style={{ maxWidth: `${maxContentWidth}px` }}
          >
            <div
              className={`relative rounded-2xl liquid-glass bg-black/60 shadow-2xl ${
                zoomPercent > 100 ? 'overflow-x-auto' : 'overflow-hidden'
              }`}
            >
              <MangaPageImage
                key={`${selectedChapterId}-single-${currentPage}`}
                src={pages[currentPage]}
                pageNumber={currentPage + 1}
                eager
                style={
                  zoomPercent <= 100
                    ? { maxHeight: `${Math.round(82 * (zoomPercent / 100))}dvh` }
                    : { minWidth: `${zoomPercent}%` }
                }
                className={
                  zoomPercent <= 100
                    ? 'w-auto max-w-full h-auto object-contain mx-auto block select-none'
                    : 'w-full h-auto mx-auto block select-none md:min-w-0!'
                }
              />

              {/* Left/Right Tap Zones for Page Stepping */}
              <button
                type="button"
                aria-label="Previous page"
                onClick={() => {
                  if (currentPage > 0) goToPage(currentPage - 1);
                  else if (prevChapter) selectChapter(prevChapter.id);
                }}
                className="absolute inset-y-0 left-0 w-1/3 cursor-pointer opacity-70 md:opacity-0 md:hover:opacity-100 active:opacity-100 transition-opacity flex items-center justify-start pl-2 sm:pl-3 bg-gradient-to-r from-black/20 md:from-black/35 to-transparent"
              >
                <span className="liquid-pill w-10 h-10 md:w-9 md:h-9 inline-flex items-center justify-center text-white">
                  <ChevronLeft className="w-5 h-5" />
                </span>
              </button>

              <button
                type="button"
                aria-label="Next page"
                onClick={() => {
                  if (currentPage < pages.length - 1) goToPage(currentPage + 1);
                  else if (nextChapter) selectChapter(nextChapter.id);
                }}
                className="absolute inset-y-0 right-0 w-2/3 cursor-pointer opacity-70 md:opacity-0 md:hover:opacity-100 active:opacity-100 transition-opacity flex items-center justify-end pr-2 sm:pr-3 bg-gradient-to-l from-black/20 md:from-black/35 to-transparent"
              >
                <span className="liquid-pill w-10 h-10 md:w-9 md:h-9 inline-flex items-center justify-center text-white">
                  <ChevronRight className="w-5 h-5" />
                </span>
              </button>
            </div>

            {/* Bottom Single-Page Navigation Pill */}
            <div className="sticky bottom-[max(16px,env(safe-area-inset-bottom))] z-20 mx-auto w-fit liquid-chrome rounded-full px-3 py-1.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => goToPage(currentPage - 1)}
                disabled={currentPage <= 0}
                aria-label="Previous page"
                className="liquid-pill w-10 h-10 inline-flex items-center justify-center text-white disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <span className="px-2 text-xs font-semibold tabular-nums text-white/90">
                Page {currentPage + 1} / {pages.length}
              </span>

              <button
                type="button"
                onClick={() => goToPage(currentPage + 1)}
                disabled={currentPage >= pages.length - 1}
                aria-label="Next page"
                className="liquid-pill w-10 h-10 inline-flex items-center justify-center text-white disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {currentPage >= pages.length - 1 && nextChapter && (
                <button
                  type="button"
                  onClick={() => selectChapter(nextChapter.id)}
                  className="ml-1 rounded-full bg-white text-black hover:bg-white/90 px-3 py-1.5 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  Next Ch
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
