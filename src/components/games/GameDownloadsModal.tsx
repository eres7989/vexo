import React, { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, HardDrive, Loader2, Search, X } from 'lucide-react';
import { ResilientImage } from '../common/ResilientImage';
import { fetchJsonWithRetry } from '../../lib/fetchWithRetry';

export interface DownloadableGameItem {
  slug: string;
  title: string;
  cover: string;
  coverVertical: string;
  description: string;
  genres: string[];
  downloadSize?: string;
}

interface GameDownloadLink {
  url: string;
  host: string;
  label: string;
  name?: string;
}

interface DownloadableGameDetail {
  slug: string;
  cover?: string;
  coverVertical?: string;
  description?: string;
  downloadSize?: string;
  installSize?: string;
  links: GameDownloadLink[];
}

interface GameDownloadsModalProps {
  open: boolean;
  onClose: () => void;
  items: DownloadableGameItem[];
  initialQuery?: string;
  initialGame?: DownloadableGameItem | null;
}

export const GameDownloadsModal: React.FC<GameDownloadsModalProps> = ({
  open,
  onClose,
  items,
  initialQuery = '',
  initialGame = null,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [remoteItems, setRemoteItems] = useState<DownloadableGameItem[] | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [selectedGame, setSelectedGame] = useState<DownloadableGameItem | null>(initialGame);
  const [detail, setDetail] = useState<DownloadableGameDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [visibleCount, setVisibleCount] = useState(60);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setSelectedGame(initialGame);
      setVisibleCount(60);
    }
  }, [open, initialQuery, initialGame]);

  useEffect(() => {
    setVisibleCount(60);
    const trimmed = query.trim();
    if (!open || !trimmed) {
      setRemoteItems(null);
      setSearchLoading(false);
      return;
    }

    const controller = new AbortController();
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      fetch(`/api/games/downloads?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (Array.isArray(data?.items)) {
            setRemoteItems(data.items);
          }
        })
        .catch(() => {})
        .finally(() => setSearchLoading(false));
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  useEffect(() => {
    if (!open || !selectedGame) {
      setDetail(null);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetail(null);
    void fetchJsonWithRetry<{ detail?: DownloadableGameDetail }>(
      `/api/games/download-detail?slug=${encodeURIComponent(selectedGame.slug)}`
    )
      .then((data) => {
        if (!active) return;
        setDetail(data?.detail || null);
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, selectedGame]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedGame) setSelectedGame(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, selectedGame, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    if (remoteItems !== null) return remoteItems;
    return items.filter(
      (g) =>
        g.title.toLowerCase().includes(q) ||
        g.description.toLowerCase().includes(q) ||
        g.genres.some((genre) => genre.toLowerCase().includes(q))
    );
  }, [items, query, remoteItems]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] bg-[#09090d]/95 flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="PC Game Downloads"
    >
      {/* Top Bar */}
      <div className="shrink-0 border-b border-white/10 bg-black/50 px-4 sm:px-8 py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center shrink-0">
            <Download className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-black uppercase tracking-wider text-white truncate">
              {selectedGame ? selectedGame.title : 'PC Game Downloads'}
            </h2>
            <p className="text-xs text-white/55 truncate">
              {selectedGame
                ? selectedGame.genres.join(' • ')
                : `${filtered.length} downloadable PC titles`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {selectedGame && (
            <button
              type="button"
              onClick={() => setSelectedGame(null)}
              className="liquid-pill px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              All Games
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close game downloads"
            className="liquid-pill w-9 h-9 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        {selectedGame ? (
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="relative rounded-3xl overflow-hidden border border-white/15 bg-white/[0.04]">
              <div className="relative h-52 sm:h-72 w-full">
                <img
                  src={detail?.cover || selectedGame.cover || '/covers/cover-fallback.svg'}
                  alt={selectedGame.title}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#09090d] via-[#09090d]/45 to-transparent" />
              </div>

              <div className="p-6 sm:p-8 -mt-16 relative z-10 flex flex-col sm:flex-row gap-6 items-start">
                <img
                  src={
                    detail?.coverVertical ||
                    selectedGame.coverVertical ||
                    detail?.cover ||
                    selectedGame.cover ||
                    '/covers/cover-fallback.svg'
                  }
                  alt={selectedGame.title}
                  className="w-28 sm:w-36 aspect-[2/3] object-cover rounded-2xl border border-white/20 shadow-2xl shrink-0"
                />
                <div className="space-y-3 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedGame.genres.map((g) => (
                      <span
                        key={g}
                        className="px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[11px] font-bold text-white/85"
                      >
                        {g}
                      </span>
                    ))}
                    {(detail?.downloadSize || selectedGame.downloadSize) && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-[11px] font-bold text-emerald-300">
                        <HardDrive className="w-3 h-3" />
                        {detail?.downloadSize || selectedGame.downloadSize}
                      </span>
                    )}
                    {detail?.installSize && (
                      <span className="text-[11px] text-white/55">
                        Install: {detail.installSize}
                      </span>
                    )}
                  </div>
                  <h3 className="text-2xl sm:text-3xl font-black text-white leading-tight">
                    {selectedGame.title}
                  </h3>
                  <p className="text-sm text-white/75 leading-relaxed">
                    {detail?.description || selectedGame.description}
                  </p>
                </div>
              </div>
            </div>

            <div className="liquid-glass rounded-3xl p-6 space-y-4">
              <h4 className="text-sm font-black uppercase tracking-widest text-white">
                Download Mirrors
              </h4>
              {detailLoading ? (
                <div className="flex items-center gap-2.5 text-sm text-white/70 py-4">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Resolving download links...
                </div>
              ) : detail && detail.links.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {detail.links.map((link) => (
                    <a
                      key={link.url}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-3 rounded-2xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] px-4 py-3.5 transition group"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{link.label}</p>
                        <p className="text-xs text-white/55 truncate">
                          {link.name || link.host}
                        </p>
                      </div>
                      <span className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center shrink-0 group-hover:scale-105 transition">
                        <ExternalLink className="w-4 h-4" />
                      </span>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-white/60">
                  No direct mirrors found for this title right now.
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="max-w-7xl mx-auto space-y-6">
            {/* Search */}
            <div className="relative max-w-xl flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-white/50 absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search downloadable PC games (e.g. gta, hollow knight, souls)..."
                  className="w-full rounded-full bg-white/10 border border-white/15 pl-11 pr-10 py-3 text-sm text-white placeholder:text-white/45 focus:outline-none focus:border-white/40"
                />
                {searchLoading && (
                  <Loader2 className="w-4 h-4 text-white/60 animate-spin absolute right-4 top-1/2 -translate-y-1/2" />
                )}
              </div>
            </div>

            {/* Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {filtered.slice(0, visibleCount).map((game) => (
                <button
                  key={game.slug}
                  type="button"
                  onClick={() => setSelectedGame(game)}
                  className="group text-left flex flex-col cursor-pointer"
                >
                  <div className="relative aspect-[2/3] w-full rounded-2xl overflow-hidden bg-gradient-to-br from-white/10 to-white/[0.03] border border-white/10 group-hover:border-white/35 transition">
                    {game.coverVertical || game.cover ? (
                      <ResilientImage
                        src={game.coverVertical || game.cover}
                        alt={game.title}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center">
                        <Download className="w-6 h-6 text-white/35 mb-2" />
                        <span className="text-xs font-bold text-white/80 line-clamp-3">
                          {game.title}
                        </span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-white text-black text-[9px] font-black uppercase tracking-wide">
                      PC
                    </span>
                    <div className="absolute bottom-2.5 right-2.5 w-8 h-8 rounded-full bg-white/90 text-black flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                      <Download className="w-4 h-4" />
                    </div>
                  </div>
                  <p className="mt-2 text-xs sm:text-sm font-semibold text-white truncate group-hover:text-emerald-300 transition">
                    {game.title}
                  </p>
                  <p className="text-[11px] text-white/50 truncate">
                    {game.genres[0] || 'PC Game'}
                  </p>
                </button>
              ))}
            </div>

            {visibleCount < filtered.length && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + 60)}
                  className="liquid-pill px-6 py-2.5 text-xs font-bold text-white hover:bg-white/20 cursor-pointer"
                >
                  Load More ({filtered.length - visibleCount} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
