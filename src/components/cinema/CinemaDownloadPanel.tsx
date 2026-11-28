import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FileDown,
  HardDriveDownload,
  Loader2,
  Magnet,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { CinemaItem, TorrentRelease } from '../../types/media';
import { useAppStore } from '../../store/useAppStore';

const QUALITY_FILTERS = ['All', '2160p', '1080p', '720p'] as const;
type QualityFilter = (typeof QUALITY_FILTERS)[number];

interface CinemaDownloadPanelProps {
  cinema: CinemaItem;
  tmdbId?: number | null;
  season: number;
  episode: number;
}

interface TorrentsResponse {
  imdbId?: string;
  tmdbId?: number;
  title?: string;
  type?: 'movie' | 'tv';
  season?: number;
  episode?: number;
  hasApiKey?: boolean;
  notice?: string;
  releases?: TorrentRelease[];
  error?: string;
}

function matchesQualityFilter(quality: string | null | undefined, filter: QualityFilter): boolean {
  if (filter === 'All') return true;
  const q = (quality || '').toLowerCase();
  if (filter === '2160p') {
    return q.includes('2160') || q.includes('4k') || q.includes('uhd');
  }
  return q.includes(filter.toLowerCase());
}

function qualityBadgeTone(quality?: string | null): string {
  const q = (quality || '').toLowerCase();
  if (q.includes('2160') || q.includes('4k') || q.includes('uhd')) {
    return 'bg-amber-400/20 text-amber-200 border border-amber-300/35';
  }
  if (q.includes('1080')) {
    return 'bg-emerald-400/20 text-emerald-200 border border-emerald-300/35';
  }
  if (q.includes('720')) {
    return 'bg-sky-400/20 text-sky-200 border border-sky-300/35';
  }
  return 'bg-white/10 text-white/80 border border-white/15';
}

export const CinemaDownloadPanel: React.FC<CinemaDownloadPanelProps> = ({
  cinema,
  tmdbId,
  season,
  episode,
}) => {
  const isTv = cinema.mediaType === 'tv';
  const mediaKind =
    cinema.kind === 'anime' ||
    Boolean(cinema.anilistId) ||
    cinema.source === 'anilist' ||
    (cinema.source as string) === 'hianime' ||
    cinema.source === 'zanix'
      ? 'anime'
      : 'movie';
  const { verifiedTorrentsOnly } = useAppStore();

  const [packOnly, setPackOnly] = useState(false);
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>('All');
  const [verifiedOnly, setVerifiedOnly] = useState<boolean>(() => verifiedTorrentsOnly);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [releases, setReleases] = useState<TorrentRelease[]>([]);
  const [serverHasKey, setServerHasKey] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset scope & transient errors when switching titles
  useEffect(() => {
    setPackOnly(false);
    setQualityFilter('All');
    setVerifiedOnly(useAppStore.getState().verifiedTorrentsOnly);
    setDownloadError(null);
  }, [cinema.id]);

  // Sync verifiedOnly when shared Settings preference changes
  useEffect(() => {
    setVerifiedOnly(verifiedTorrentsOnly);
  }, [verifiedTorrentsOnly]);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    };
  }, []);

  // Auto-fetch releases from TorrentClaw proxy
  useEffect(() => {
    if (!cinema || cinema.source === 'local') return;

    const controller = new AbortController();
    let cancelled = false;

    const params = new URLSearchParams();
    if (cinema.imdbId) params.set('imdbId', cinema.imdbId);
    const effectiveTmdb = tmdbId || cinema.tmdbId;
    if (effectiveTmdb) params.set('tmdbId', String(effectiveTmdb));
    params.set('title', cinema.title);
    params.set('type', isTv ? 'tv' : 'movie');
    params.set('kind', mediaKind);
    if (isTv) {
      params.set('season', String(season || 1));
      if (!packOnly) {
        params.set('episode', String(episode || 1));
      }
      params.set('packOnly', packOnly ? '1' : '0');
    }

    setLoading(true);
    setErrorMsg(null);
    setDownloadError(null);

    fetch(`/api/cinema/torrents?${params.toString()}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = (await res.json()) as TorrentsResponse;
        if (!res.ok) {
          throw new Error(data.error || 'Could not fetch releases');
        }
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setReleases(Array.isArray(data.releases) ? data.releases : []);
        setServerHasKey(Boolean(data.hasApiKey));
        setNotice(data.notice || null);
      })
      .catch((err: unknown) => {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        setReleases([]);
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load download releases.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [cinema.id, cinema.imdbId, cinema.tmdbId, cinema.title, cinema.source, isTv, tmdbId, season, episode, packOnly]);

  const hasVerifiedReleases = useMemo(() => releases.some((r) => Boolean(r.verified)), [releases]);

  const filteredReleases = useMemo(() => {
    return releases.filter((r) => {
      if (!matchesQualityFilter(r.quality, qualityFilter)) return false;
      if (verifiedOnly && !r.verified) return false;
      return true;
    });
  }, [releases, qualityFilter, verifiedOnly]);

  if (cinema.source === 'local') return null;

  const handleCopyMagnet = async (release: TorrentRelease) => {
    if (!release.magnetUrl) return;
    try {
      await navigator.clipboard.writeText(release.magnetUrl);
      setCopiedId(release.id);
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setDownloadError('Clipboard permission denied. Use the Magnet button to open directly.');
    }
  };

  const handleTorrentFileDownload = async (release: TorrentRelease) => {
    if (!release.infoHash) return;
    setDownloadingId(release.id);
    setDownloadError(null);

    try {
      const res = await fetch(`/api/cinema/torrent-file?hash=${encodeURIComponent(release.infoHash)}`);

      if (res.status === 401) {
        setDownloadError('Direct .torrent download unavailable here — use Magnet or Copy link.');
        return;
      }

      if (!res.ok) {
        let msg = `Download failed (${res.status})`;
        try {
          const payload = (await res.json()) as { error?: string };
          if (payload.error) msg = payload.error;
        } catch {
          // ignore
        }
        setDownloadError(msg);
        return;
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const safeName = `${(release.rawTitle || cinema.title).replace(/[^a-z0-9._-]+/gi, '_')}.torrent`;
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = safeName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      void useAppStore.getState().recordDownload({
        id: `dl-torrent-${release.infoHash || release.id}`,
        kind: mediaKind,
        title: cinema.title,
        subtitle: `${release.quality || 'HD'}${release.sizeLabel ? ` • ${release.sizeLabel}` : ''} (.torrent)`,
        cover: cinema.poster || '',
        filename: safeName,
        downloadUrl: `/api/cinema/torrent-file?hash=${encodeURIComponent(release.infoHash || '')}`,
        source: 'torrent',
        item: cinema,
      });
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch {
      setDownloadError('Could not download .torrent file right now. Try the Magnet link instead.');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <section
      id="cinema-downloads"
      className="liquid-glass-strong rounded-[24px] p-4 md:p-5 space-y-4 border border-white/15"
    >
      {/* Panel Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <HardDriveDownload className="w-4 h-4 text-emerald-400 shrink-0" />
            <h2 className="text-base md:text-lg font-extrabold tracking-tight">
              Downloads & Torrents
            </h2>
            <span className="liquid-pill px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300 border border-emerald-400/25">
              Magnet links ready
            </span>
            {serverHasKey && (
              <span className="liquid-pill px-2.5 py-0.5 text-[10px] font-semibold text-sky-200 border border-sky-400/25">
                .torrent enabled
              </span>
            )}
          </div>
          <p className="text-xs text-white/60">
            {isTv
              ? packOnly
                ? `Season ${season} full packs for ${cinema.title}`
                : `Season ${season} Episode ${episode} releases for ${cinema.title}`
              : `Verified magnet & torrent releases for ${cinema.title}`}
          </p>
        </div>
      </div>

      {/* Scope & Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {isTv && (
            <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-full border border-white/10 mr-1">
              <button
                type="button"
                onClick={() => setPackOnly(false)}
                className={`min-h-[38px] sm:min-h-0 px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer transition ${
                  !packOnly ? 'bg-white text-black shadow-sm' : 'text-white/75 hover:text-white'
                }`}
              >
                Episode S{season}E{episode}
              </button>
              <button
                type="button"
                onClick={() => setPackOnly(true)}
                className={`min-h-[38px] sm:min-h-0 px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer transition ${
                  packOnly ? 'bg-white text-black shadow-sm' : 'text-white/75 hover:text-white'
                }`}
              >
                Season {season} Packs
              </button>
            </div>
          )}

          {QUALITY_FILTERS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setQualityFilter(q)}
              className={`min-h-[38px] sm:min-h-0 px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition ${
                qualityFilter === q
                  ? 'bg-white text-black font-bold shadow-sm'
                  : 'liquid-pill text-white/80 hover:text-white'
              }`}
            >
              {q}
            </button>
          ))}
        </div>

        {hasVerifiedReleases && (
          <button
            type="button"
            onClick={() => setVerifiedOnly((v) => !v)}
            className={`min-h-[38px] sm:min-h-0 px-3 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition ${
              verifiedOnly
                ? 'bg-emerald-400 text-black font-bold shadow-sm'
                : 'liquid-pill text-emerald-200 hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Verified Only
          </button>
        )}
      </div>

      {/* Notices / Errors */}
      {notice && (
        <div className="text-xs text-white/75 bg-white/5 border border-white/10 rounded-xl px-3 py-2 flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {downloadError && (
        <div className="text-xs text-rose-200 bg-rose-500/15 border border-rose-400/30 rounded-xl px-3 py-2">
          {downloadError}
        </div>
      )}

      {/* Release List */}
      {loading ? (
        <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-white/65">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
          <span>Searching TorrentClaw releases...</span>
        </div>
      ) : errorMsg ? (
        <div className="liquid-glass rounded-[18px] p-4 text-xs text-rose-200 border border-rose-400/20">
          {errorMsg}
        </div>
      ) : filteredReleases.length === 0 ? (
        <div className="liquid-glass rounded-[18px] p-5 text-center text-xs text-white/60">
          {releases.length === 0
            ? isTv && !packOnly
              ? `No single-episode torrents found for S${season}E${episode}. Try switching to Season ${season} Packs!`
              : 'No torrent releases matched this title yet.'
            : 'No releases match the active quality / verified filter.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredReleases.map((release) => {
            const seedCount = release.seeders ?? 0;
            const isSeasonPack =
              Boolean(release.packEpisodes) || (isTv && release.season != null && release.episode == null);
            const hasMagnet = Boolean(release.magnetUrl && release.magnetUrl.startsWith('magnet:?'));
            const isCopied = copiedId === release.id;
            const isDownloading = downloadingId === release.id;

            return (
              <div
                key={release.id}
                className="liquid-glass rounded-[18px] p-3 md:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-white/10 hover:bg-white/[0.12] transition"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  {/* Top Badges Row */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {release.quality && (
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wide ${qualityBadgeTone(
                          release.quality
                        )}`}
                      >
                        {release.quality}
                      </span>
                    )}

                    {release.verified && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/35">
                        <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                        TrueSpec
                      </span>
                    )}

                    {release.qualityScore != null && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-white/85">
                        {release.qualityScore}/100
                      </span>
                    )}

                    {release.seeders != null && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/10 text-white/85">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            seedCount >= 10
                              ? 'bg-emerald-400'
                              : seedCount > 0
                              ? 'bg-amber-400'
                              : 'bg-white/40'
                          }`}
                        />
                        {seedCount} seed{seedCount === 1 ? '' : 's'}
                      </span>
                    )}

                    {release.sizeLabel && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/10 text-white/80">
                        {release.sizeLabel}
                      </span>
                    )}

                    {release.codec && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/5 text-white/70 border border-white/10">
                        {release.codec}
                      </span>
                    )}

                    {release.hdrType && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-500/20 text-purple-200 border border-purple-400/25">
                        {release.hdrType}
                      </span>
                    )}

                    {release.audioSummary && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/5 text-white/70 border border-white/10">
                        {release.audioSummary}
                      </span>
                    )}

                    {isSeasonPack && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/20 text-sky-200 border border-sky-400/30">
                        Season Pack{release.packEpisodes ? ` • ${release.packEpisodes}` : ''}
                      </span>
                    )}
                  </div>

                  {/* Release Title */}
                  <p
                    title={release.rawTitle}
                    className="text-xs font-medium text-white/90 truncate"
                  >
                    {release.rawTitle}
                  </p>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {hasMagnet && release.magnetUrl && (
                    <a
                      href={release.magnetUrl}
                      onClick={() => {
                        void useAppStore.getState().recordDownload({
                          id: `dl-magnet-${release.infoHash || release.id}`,
                          kind: mediaKind,
                          title: cinema.title,
                          subtitle: `${release.quality || 'HD'}${release.sizeLabel ? ` • ${release.sizeLabel}` : ''} (Magnet)`,
                          cover: cinema.poster || '',
                          filename: `${cinema.title} (${release.quality || 'HD'}).magnet`,
                          downloadUrl: release.magnetUrl || '',
                          source: 'torrent',
                          item: cinema,
                        });
                      }}
                      className="bg-white text-black hover:bg-white/90 text-[11px] font-bold min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-full inline-flex items-center gap-1.5 transition active:scale-95"
                    >
                      <Magnet className="w-3.5 h-3.5" />
                      Magnet
                    </a>
                  )}

                  {release.magnetUrl && (
                    <button
                      type="button"
                      onClick={() => void handleCopyMagnet(release)}
                      className="liquid-pill text-[11px] font-semibold min-h-[38px] sm:min-h-0 px-3 py-1.5 text-white/90 hover:text-white inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-300" />
                          <span className="text-emerald-200">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  )}

                  {release.infoHash && serverHasKey && (
                    <button
                      type="button"
                      disabled={isDownloading}
                      onClick={() => void handleTorrentFileDownload(release)}
                      className="liquid-pill text-[11px] font-semibold min-h-[38px] sm:min-h-0 px-3 py-1.5 text-white/90 hover:text-white inline-flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                    >
                      {isDownloading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileDown className="w-3.5 h-3.5 text-sky-300" />
                      )}
                      <span>.torrent</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
