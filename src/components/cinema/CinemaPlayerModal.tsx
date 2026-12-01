import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Captions,
  Download,
  Heart,
  Link2,
  Loader2,
  Maximize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Sparkles,
  Users,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useWatchPartyStore } from '../../store/useWatchPartyStore';
import type { CinemaSeasonInfo } from '../../types/media';
import { formatTime, srtToVtt } from '../../utils/lrcParser';
import { AdaptiveBackdrop } from '../glass/LiquidGlassUI';
import { CinemaDownloadPanel } from './CinemaDownloadPanel';
import { WatchPartyFloatingReactions, WatchPartyPanel } from './WatchPartyPanel';

interface AnimeServerOption {
  serverName: string;
  iframe: string;
}

interface AnimeSubtitleTrack {
  file: string;
  label: string;
  kind: string;
  default?: boolean;
}

interface ZanixEpisode {
  id: string;
  number: number;
  title: string;
  aniId?: string | null;
  malId?: string | null;
}

type MovieEmbedBuilder = (
  tmdbId: number,
  isEpisodic: boolean,
  season: number,
  episode: number,
  resumeSec: number
) => string;

type MovieEmbedProvider = {
  name: string;
  allowSandbox: boolean;
  build: MovieEmbedBuilder;
};

const MOVIE_EMBED_PROVIDERS: readonly MovieEmbedProvider[] = [
  // Sandbox-compatible providers first (popup-free)
  {
    name: 'Vidsrc PM',
    allowSandbox: true,
    build: (id, isEp, s, e, resume) => {
      const q = resume > 10 ? `?t=${resume}` : '';
      return isEp ? `https://vidsrc.pm/embed/tv/${id}/${s}/${e}${q}` : `https://vidsrc.pm/embed/movie/${id}${q}`;
    },
  },
  {
    name: 'VidZee',
    allowSandbox: true,
    build: (id, isEp, s, e) =>
      isEp ? `https://player.vidzee.wtf/embed/tv/${id}/${s}/${e}` : `https://player.vidzee.wtf/embed/movie/${id}`,
  },
  {
    name: 'PrimeSrc',
    allowSandbox: true,
    build: (id, isEp, s, e) =>
      isEp ? `https://primesrc.me/embed/tv?tmdb=${id}&season=${s}&episode=${e}` : `https://primesrc.me/embed/movie?tmdb=${id}`,
  },
  {
    name: 'VidFast',
    allowSandbox: true,
    build: (id, isEp, s, e) =>
      isEp
        ? `https://vidfast.pro/tv/${id}/${s}/${e}?autoPlay=true&title=true&poster=true&nextButton=true&autoNext=true`
        : `https://vidfast.pro/movie/${id}?autoPlay=true`,
  },
  {
    name: 'Screenscape',
    allowSandbox: true,
    build: (id, isEp, s, e) =>
      isEp
        ? `https://web.screenscape.fun/embed?tmdb=${id}&type=tv&s=${s}&e=${e}`
        : `https://web.screenscape.fun/embed?tmdb=${id}&type=movie`,
  },
  // Backup providers that require unsandboxed iframe to play
  {
    name: 'VidNest',
    allowSandbox: false,
    build: (id, isEp, s, e) =>
      isEp ? `https://vidnest.fun/tv/${id}/${s}/${e}` : `https://vidnest.fun/movie/${id}`,
  },
  {
    name: 'Mapple',
    allowSandbox: false,
    build: (id, isEp, s, e) =>
      isEp ? `https://mapple.uk/watch/tv/${id}-${s}-${e}` : `https://mapple.uk/watch/movie/${id}`,
  },
  {
    name: 'VidCore',
    allowSandbox: false,
    build: (id, isEp, s, e) =>
      isEp ? `https://vidcore.net/tv/${id}/${s}/${e}` : `https://vidcore.net/movie/${id}`,
  },
  {
    name: 'VidBolt',
    allowSandbox: false,
    build: (id, isEp, s, e) =>
      isEp ? `https://vidbolt.xyz/tv/${id}/${s}/${e}` : `https://vidbolt.xyz/movie/${id}`,
  },
  {
    name: 'VidQueen',
    allowSandbox: false,
    build: (id, isEp, s, e) =>
      isEp ? `https://player.vidqueen.st/embed/tv/${id}/${s}/${e}` : `https://player.vidqueen.st/embed/movie/${id}`,
  },
];

export const CinemaPlayerModal: React.FC = () => {
  const {
    activeCinema,
    activeEpisodeNumber,
    activeSeasonNumber,
    openCinema,
    closeCinema,
    activePalette,
    glassFinish,
    favoriteIds,
    toggleFavorite,
  } = useAppStore();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [customStreamUrl, setCustomStreamUrl] = useState<string>('');
  const [subtitleBlobUrl, setSubtitleBlobUrl] = useState<string>('');
  const [resolving, setResolving] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [showTrailer, setShowTrailer] = useState(false);
  const [showDownloads, setShowDownloads] = useState(false);
  useEffect(() => {
    setShowDownloads(false);
  }, [activeCinema?.id]);
  const [errorMsg, setErrorMsg] = useState('');

  // Clean HD streaming state & automated server failover
  const [resolvedTmdbId, setResolvedTmdbId] = useState<number | null>(null);
  const [movieServerIndex, setMovieServerIndex] = useState<number>(0);

  // TV Series seasons metadata state
  const [fetchedSeasons, setFetchedSeasons] = useState<CinemaSeasonInfo[]>([]);
  const [fetchedImdbId, setFetchedImdbId] = useState<string | undefined>(undefined);
  const [seasonsLoading, setSeasonsLoading] = useState(false);

  // Anime streaming state & automated server failover
  const [audioTrackType, setAudioTrackType] = useState<'sub' | 'dub'>('sub');
  const [zanixEpisodes, setZanixEpisodes] = useState<ZanixEpisode[]>([]);
  const [episodesLoadedForId, setEpisodesLoadedForId] = useState<string>('');
  const [animeServers, setAnimeServers] = useState<AnimeServerOption[]>([]);
  const [animeServerIndex, setAnimeServerIndex] = useState<number>(0);
  const [animeResolvedKey, setAnimeResolvedKey] = useState<string>('');
  const [animeSubtitles, setAnimeSubtitles] = useState<AnimeSubtitleTrack[]>([]);

  // Background health monitor & auto-failover states
  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [failoverToast, setFailoverToast] = useState<string | null>(null);
  const [latchedResumeSec, setLatchedResumeSec] = useState<number>(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const lastKnownPositionRef = useRef<number>(0);
  const hasStartedPlayingRef = useRef<boolean>(false);
  const iframeLoadedRef = useRef<boolean>(false);
  const bufferingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoFailoverCountRef = useRef<number>(0);
  const createdVideoBlobUrlRef = useRef<string | null>(null);
  const suppressRemoteSyncRef = useRef<boolean>(false);

  const {
    roomCode: partyRoomCode,
    isHost: partyIsHost,
    openControl: partyOpenControl,
    members: partyMembers,
    drawerOpen: partyDrawerOpen,
    latestSync: partyLatestSync,
    createParty,
    setDrawerOpen: setPartyDrawerOpen,
    sendSync: sendPartySync,
    sendMediaChange: sendPartyMediaChange,
  } = useWatchPartyStore();

  const toggleStageFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    const target = stageRef.current || videoRef.current;
    void target?.requestFullscreen?.().catch(() => {});
  }, []);

  // Close modal on Escape key (unless exiting fullscreen)
  useEffect(() => {
    if (!activeCinema) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) closeCinema();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCinema, closeCinema]);

  // Reset subtitle when switching titles
  useEffect(() => {
    setSubtitleBlobUrl('');
  }, [activeCinema?.id]);

  // Apply incoming Watch Party playback sync to direct <video>
  useEffect(() => {
    if (!partyRoomCode || !partyLatestSync) return;
    const v = videoRef.current;
    if (!v) return;

    suppressRemoteSyncRef.current = true;
    const elapsedSec = partyLatestSync.isPlaying
      ? Math.max(0, (Date.now() - partyLatestSync.updatedAt) / 1000)
      : 0;
    const targetTime = partyLatestSync.currentTime + elapsedSec;
    if (Math.abs(v.currentTime - targetTime) > 2.0 && Number.isFinite(targetTime)) {
      try {
        v.currentTime = targetTime;
      } catch {
        // ignore seek before metadata
      }
    }
    if (partyLatestSync.isPlaying && v.paused) {
      void v.play().catch(() => {});
    } else if (!partyLatestSync.isPlaying && !v.paused) {
      v.pause();
    }
    const timer = window.setTimeout(() => {
      suppressRemoteSyncRef.current = false;
    }, 350);
    return () => window.clearTimeout(timer);
  }, [partyRoomCode, partyLatestSync?.nonce]);

  // Periodic Watch Party heartbeat from Host (or anyone if openControl)
  useEffect(() => {
    if (!partyRoomCode || (!partyIsHost && !partyOpenControl)) return;
    const id = window.setInterval(() => {
      const v = videoRef.current;
      if (!v) return;
      sendPartySync('heartbeat', v.currentTime || 0, !v.paused);
    }, 3000);
    return () => window.clearInterval(id);
  }, [partyRoomCode, partyIsHost, partyOpenControl, sendPartySync]);

  // Sync episode/movie changes to Watch Party when Host (or openControl) switches
  useEffect(() => {
    if (!activeCinema || !partyRoomCode || (!partyIsHost && !partyOpenControl)) return;
    sendPartyMediaChange(activeCinema, activeSeasonNumber, activeEpisodeNumber);
  }, [activeCinema?.id, activeSeasonNumber, activeEpisodeNumber, partyRoomCode, partyIsHost, partyOpenControl, sendPartyMediaChange]);

  // Revoke previous subtitle blob URL when replaced or unmounted
  useEffect(() => {
    return () => {
      if (subtitleBlobUrl && subtitleBlobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(subtitleBlobUrl);
      }
    };
  }, [subtitleBlobUrl]);

  // Revoke locally created video blob URL when replaced or modal closed
  useEffect(() => {
    if (!activeCinema && createdVideoBlobUrlRef.current) {
      URL.revokeObjectURL(createdVideoBlobUrlRef.current);
      createdVideoBlobUrlRef.current = null;
      return;
    }
    if (createdVideoBlobUrlRef.current && createdVideoBlobUrlRef.current !== resolvedUrl) {
      URL.revokeObjectURL(createdVideoBlobUrlRef.current);
      createdVideoBlobUrlRef.current = null;
    }
  }, [activeCinema, resolvedUrl]);

  // Reset latched resume timestamp & failover counter when switching title, season, or episode
  useEffect(() => {
    setLatchedResumeSec(0);
    autoFailoverCountRef.current = 0;
  }, [activeCinema?.id, activeSeasonNumber, activeEpisodeNumber]);

  // Revoke any remaining locally created video blob URL & clear timers on unmount
  useEffect(() => {
    return () => {
      if (createdVideoBlobUrlRef.current) {
        URL.revokeObjectURL(createdVideoBlobUrlRef.current);
        createdVideoBlobUrlRef.current = null;
      }
      if (bufferingTimerRef.current) clearTimeout(bufferingTimerRef.current);
      if (loadTimeoutRef.current) clearTimeout(loadTimeoutRef.current);
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setFailoverToast(msg);
    toastTimeoutRef.current = setTimeout(() => {
      setFailoverToast(null);
    }, 4000);
  }, []);

  const triggerNextMovieServer = useCallback((reason?: string) => {
    setLatchedResumeSec(Math.floor(lastKnownPositionRef.current));
    setMovieServerIndex((prev) => {
      const next = (prev + 1) % MOVIE_EMBED_PROVIDERS.length;
      showToast(
        reason === 'manual'
          ? '⚡ Switched to alternative HD stream'
          : '⚡ Optimizing stream: Switched to backup HD server'
      );
      return next;
    });
    hasStartedPlayingRef.current = false;
    setIsBuffering(false);
  }, [showToast]);

  const triggerNextAnimeServer = useCallback((reason?: string) => {
    setLatchedResumeSec(Math.floor(lastKnownPositionRef.current));
    setAnimeServerIndex((prev) => {
      const total = animeServers.length || 1;
      const next = (prev + 1) % total;
      showToast(
        reason === 'manual'
          ? '⚡ Switched to alternative anime stream'
          : '⚡ Optimizing stream: Switched to backup anime server'
      );
      return next;
    });
    hasStartedPlayingRef.current = false;
    setIsBuffering(false);
  }, [animeServers.length, showToast]);

  // Auto-resolve TMDB ID for HD streams if not already attached
  useEffect(() => {
    setResolvedTmdbId(null);
    if (!activeCinema) return;
    if (activeCinema.tmdbId) {
      setResolvedTmdbId(activeCinema.tmdbId);
      return;
    }
    if (activeCinema.source === 'local' || activeCinema.source === 'archive' || activeCinema.source === 'demo') {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const isTv =
      activeCinema.kind === 'anime' ||
      activeCinema.mediaType === 'tv' ||
      Boolean(activeCinema.episodes && activeCinema.episodes.length > 0);

    fetch(`/api/cinema/resolve-tmdb?title=${encodeURIComponent(activeCinema.title)}&type=${isTv ? 'tv' : 'movie'}`, {
      signal: controller.signal,
    })
      .then((r) => r.json())
      .then((data: { tmdbId?: number }) => {
        if (!cancelled && data.tmdbId) {
          setResolvedTmdbId(data.tmdbId);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeCinema?.id]);

  // Load full TV series seasons & episode counts if not already attached
  useEffect(() => {
    setFetchedSeasons([]);
    setFetchedImdbId(undefined);
    setSeasonsLoading(false);

    if (!activeCinema || activeCinema.mediaType !== 'tv') return;
    if (activeCinema.seasons && activeCinema.seasons.length > 0) return;

    let cancelled = false;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (activeCinema.imdbId) params.set('imdbId', activeCinema.imdbId);
    if (activeCinema.tmdbId) params.set('tmdbId', String(activeCinema.tmdbId));
    params.set('title', activeCinema.title);

    setSeasonsLoading(true);
    fetch(`/api/cinema/seasons?${params.toString()}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((data: { imdbId?: string; tmdbId?: number; seasons?: CinemaSeasonInfo[] }) => {
        if (cancelled) return;
        if (Array.isArray(data.seasons)) {
          setFetchedSeasons(data.seasons);
        }
        if (data.imdbId) {
          setFetchedImdbId(data.imdbId);
        }
        if (data.tmdbId && !activeCinema.tmdbId) {
          setResolvedTmdbId((prev) => prev ?? data.tmdbId ?? null);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setSeasonsLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeCinema?.id]);

  // Load real zanix / toonplay episodes when opening a zanix or toonplay anime
  useEffect(() => {
    setZanixEpisodes([]);
    setEpisodesLoadedForId('');
    if (!activeCinema || (activeCinema.source !== 'zanix' && activeCinema.source !== 'toonplay')) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const cinemaId = activeCinema.id;
    const isToonPlay = activeCinema.source === 'toonplay';
    const seasonParam = isToonPlay ? `&source=toonplay&season=${activeSeasonNumber || 1}` : '';

    fetch(`/api/anime/episodes?id=${encodeURIComponent(cinemaId)}${seasonParam}`, {
      signal: controller.signal,
    })
      .then((r) => r.json())
      .then((data: { episodes?: ZanixEpisode[]; seasons?: CinemaSeasonInfo[] }) => {
        if (!cancelled) {
          setZanixEpisodes(Array.isArray(data.episodes) ? data.episodes : []);
          if (isToonPlay && Array.isArray(data.seasons) && data.seasons.length > 0) {
            setFetchedSeasons(data.seasons);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setZanixEpisodes([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setEpisodesLoadedForId(cinemaId);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeCinema?.id, activeCinema?.source, activeSeasonNumber]);

  // Resolve Movie stream OR Anime Episode Embed
  useEffect(() => {
    if (!activeCinema) {
      setResolving(false);
      setResolvedUrl('');
      setAnimeResolvedKey('');
      return;
    }
    setErrorMsg('');
    setShowTrailer(false);
    setPlaying(false);
    setCurTime(0);
    setAnimeServers([]);
    setAnimeServerIndex(0);
    setAnimeSubtitles([]);
    setMovieServerIndex(0);
    lastKnownPositionRef.current = 0;
    hasStartedPlayingRef.current = false;
    setIsBuffering(false);
    setFailoverToast(null);

    const isDirectVideo =
      Boolean(activeCinema.streamUrl) &&
      !activeCinema.streamUrl?.includes('/embed/') &&
      (activeCinema.streamUrl?.includes('.m3u8') ||
        activeCinema.streamUrl?.includes('.mp4') ||
        activeCinema.streamUrl?.includes('.webm') ||
        activeCinema.streamUrl?.startsWith('blob:') ||
        activeCinema.source === 'local');

    if (isDirectVideo && activeCinema.streamUrl) {
      setResolving(false);
      setResolvedUrl(activeCinema.streamUrl);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    if (activeCinema.source === 'archive') {
      setResolving(true);
      fetch(`/api/movies/resolve?id=${encodeURIComponent(activeCinema.id)}`, {
        signal: controller.signal,
      })
        .then((r) => r.json())
        .then((data: { streamUrl?: string; error?: string }) => {
          if (cancelled) return;
          if (data.streamUrl) setResolvedUrl(data.streamUrl);
          else setErrorMsg(data.error || 'No direct stream found for this archive title.');
        })
        .catch(() => {
          if (!cancelled) {
            setErrorMsg('Could not resolve Internet Archive video stream.');
          }
        })
        .finally(() => {
          if (!cancelled) {
            setResolving(false);
          }
        });
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    setResolvedUrl('');

    // Auto-resolve anime episode iframe via patched zanix/novuscloud
    if (activeCinema.kind === 'anime') {
      const resolveKey = `${activeCinema.id}:${activeEpisodeNumber}:${audioTrackType}`;
      setResolving(true);
      const isHostedSeries = activeCinema.source === 'zanix' || activeCinema.source === 'toonplay';
      if (isHostedSeries && episodesLoadedForId !== activeCinema.id) {
        return;
      }
      const matchedEp = zanixEpisodes.find((e) => e.number === activeEpisodeNumber) || zanixEpisodes[0];

      const embedUrl =
        isHostedSeries && matchedEp
          ? `/api/anime/servers?episodeId=${encodeURIComponent(matchedEp.id)}&source=${activeCinema.source}&type=${audioTrackType}&ep=${activeEpisodeNumber}${
              matchedEp.aniId ? `&aniId=${encodeURIComponent(matchedEp.aniId)}` : ''
            }${matchedEp.malId ? `&malId=${encodeURIComponent(matchedEp.malId)}` : ''}`
          : `/api/anime/resolve-embed?title=${encodeURIComponent(activeCinema.title)}&ep=${activeEpisodeNumber}&type=${audioTrackType}${
              activeCinema.anilistId ? `&anilistId=${activeCinema.anilistId}` : ''
            }`;

      fetch(embedUrl, { signal: controller.signal })
        .then((r) => r.json())
        .then(async (data: { servers?: AnimeServerOption[] }) => {
          if (cancelled) return;
          const list = data.servers || [];
          setAnimeServers(list);
          setAnimeServerIndex(0);

          if (activeCinema.source === 'toonplay') {
            return;
          }

          // Try resolving direct HLS + VTT subtitles through same-IP backend proxy first (zero iframe/sandbox issues)
          for (let i = 0; i < list.length; i++) {
            const srv = list[i];
            if (!srv?.iframe || cancelled) continue;
            try {
              const directRes = await fetch(
                `/api/anime/direct-sources?url=${encodeURIComponent(srv.iframe)}`,
                { signal: controller.signal }
              );
              if (!directRes.ok) continue;
              const directData = (await directRes.json()) as {
                streamUrl?: string;
                tracks?: AnimeSubtitleTrack[];
              };
              if (cancelled) return;
              if (directData?.streamUrl) {
                setAnimeServerIndex(i);
                setAnimeSubtitles(Array.isArray(directData.tracks) ? directData.tracks : []);
                setResolvedUrl(directData.streamUrl);
                return;
              }
            } catch {
              // try next server
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) {
            setResolving(false);
            setAnimeResolvedKey(resolveKey);
          }
        });

      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    setResolving(false);
  }, [activeCinema, activeEpisodeNumber, activeSeasonNumber, audioTrackType, zanixEpisodes, episodesLoadedForId]);

  // Window postMessage listener: captures real-time playback health & triggers auto-failover
  useEffect(() => {
    if (resolvedUrl || showTrailer) {
      if (bufferingTimerRef.current) {
        clearTimeout(bufferingTimerRef.current);
        bufferingTimerRef.current = null;
      }
      return;
    }

    const handleMessage = (evt: MessageEvent) => {
      if (!iframeRef.current || evt.source !== iframeRef.current.contentWindow) return;

      let data = evt.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          // not json
        }
      }
      if (!data || typeof data !== 'object') return;

      // Extract playback position
      const time =
        typeof data.currentTime === 'number'
          ? data.currentTime
          : typeof data.data?.currentTime === 'number'
          ? data.data.currentTime
          : typeof data.time === 'number'
          ? data.time
          : null;

      if (time !== null && time > 0) {
        lastKnownPositionRef.current = time;
        hasStartedPlayingRef.current = true;
        setIsBuffering(false);
        if (bufferingTimerRef.current) {
          clearTimeout(bufferingTimerRef.current);
          bufferingTimerRef.current = null;
        }
        if (loadTimeoutRef.current) {
          clearTimeout(loadTimeoutRef.current);
          loadTimeoutRef.current = null;
        }
      }

      const eventName = data.event || data.type;
      if (eventName === 'playing') {
        hasStartedPlayingRef.current = true;
        setIsBuffering(false);
        if (bufferingTimerRef.current) {
          clearTimeout(bufferingTimerRef.current);
          bufferingTimerRef.current = null;
        }
        if (loadTimeoutRef.current) {
          clearTimeout(loadTimeoutRef.current);
          loadTimeoutRef.current = null;
        }
      } else if (eventName === 'buffering' || eventName === 'waiting' || eventName === 'stalled') {
        setIsBuffering(true);
        if (!bufferingTimerRef.current) {
          bufferingTimerRef.current = setTimeout(() => {
            // Buffer stalled for > 7s without recovery -> seamlessly switch server
            if (activeCinema?.kind === 'anime') {
              triggerNextAnimeServer('buffering');
            } else {
              triggerNextMovieServer('buffering');
            }
          }, 7000);
        }
      } else if (eventName === 'error') {
        if (activeCinema?.kind === 'anime') {
          triggerNextAnimeServer('error');
        } else {
          triggerNextMovieServer('error');
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [activeCinema?.kind, resolvedUrl, showTrailer, triggerNextAnimeServer, triggerNextMovieServer]);

  // 3-second stream watchdog + backend embed health checker: auto-switch if provider fails or stalls
  useEffect(() => {
    if (loadTimeoutRef.current) clearTimeout(loadTimeoutRef.current);
    hasStartedPlayingRef.current = false;
    iframeLoadedRef.current = false;
    setIsBuffering(false);

    if (resolvedUrl || showTrailer || !activeCinema) return;

    const isAnime = activeCinema.kind === 'anime';
    const maxAttempts = isAnime ? Math.max(0, animeServers.length - 1) : MOVIE_EMBED_PROVIDERS.length - 1;
    const canAutoRetry = () => autoFailoverCountRef.current < maxAttempts;

    const triggerAutoRetry = (reason: string) => {
      if (!canAutoRetry()) return;
      autoFailoverCountRef.current += 1;
      if (isAnime && animeServers.length > 1) {
        triggerNextAnimeServer(reason);
      } else if (!isAnime && (activeCinema.tmdbId || resolvedTmdbId)) {
        triggerNextMovieServer(reason);
      }
    };

    loadTimeoutRef.current = setTimeout(() => {
      if (!hasStartedPlayingRef.current && !iframeLoadedRef.current) {
        triggerAutoRetry('load_timeout');
      }
    }, 3000);

    // Also run a fast server-side embed check for external HTTPS embed URLs
    const activeUrl = isAnime
      ? (animeServers[animeServerIndex % (animeServers.length || 1)]?.iframe ?? '')
      : streamEmbedUrl || '';
    const controller = new AbortController();
    let healthRetryTimer: ReturnType<typeof setTimeout> | null = null;
    const startedAt = Date.now();

    if (activeUrl.startsWith('https://')) {
      fetch(`/api/cinema/check-embed?url=${encodeURIComponent(activeUrl)}`, {
        signal: controller.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { ok?: boolean } | null) => {
          if (controller.signal.aborted || !data || data.ok !== false) return;
          if (hasStartedPlayingRef.current) return;
          const remainingMs = Math.max(0, 3000 - (Date.now() - startedAt));
          healthRetryTimer = setTimeout(() => {
            if (!hasStartedPlayingRef.current) {
              triggerAutoRetry('health_check');
            }
          }, remainingMs);
        })
        .catch(() => {});
    }

    return () => {
      controller.abort();
      if (healthRetryTimer) clearTimeout(healthRetryTimer);
      if (loadTimeoutRef.current) {
        clearTimeout(loadTimeoutRef.current);
        loadTimeoutRef.current = null;
      }
    };
  }, [
    movieServerIndex,
    animeServerIndex,
    resolvedUrl,
    showTrailer,
    activeCinema?.id,
    activeCinema?.kind,
    activeCinema?.tmdbId,
    resolvedTmdbId,
    animeServers.length,
    triggerNextAnimeServer,
    triggerNextMovieServer,
  ]);

  // Attach HLS.js or native video (including proxied anime HLS manifests without .m3u8 extension)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !resolvedUrl) return;

    const isHlsSource =
      resolvedUrl.includes('.m3u8') || resolvedUrl.includes('/api/anime/hls-proxy');

    let hls: Hls | null = null;
    if (isHlsSource && Hls.isSupported()) {
      hls = new Hls();
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data?.fatal) {
          hls?.destroy();
          hls = null;
          // Fall back to iframe clean-player if direct anime HLS stream fails fatally
          if (activeCinema?.kind === 'anime') {
            setResolvedUrl('');
          } else {
            setErrorMsg('Video stream failed to load. Try an alternate server or trailer.');
          }
        }
      });
      hls.loadSource(resolvedUrl);
      hls.attachMedia(video);
      video.play().catch(() => {});
    } else {
      video.src = resolvedUrl;
      if (latchedResumeSec > 5) {
        video.addEventListener(
          'loadedmetadata',
          () => {
            try {
              video.currentTime = latchedResumeSec;
            } catch {
              // ignore
            }
          },
          { once: true }
        );
      }
      video.play().catch(() => {});
    }

    return () => {
      if (hls) hls.destroy();
    };
  }, [resolvedUrl, activeCinema?.kind, latchedResumeSec]);

  if (!activeCinema) return null;

  const isFav = favoriteIds.has(activeCinema.id);
  const isTvSeries = activeCinema.mediaType === 'tv';
  const seasonsList: CinemaSeasonInfo[] =
    activeCinema.seasons && activeCinema.seasons.length > 0 ? activeCinema.seasons : fetchedSeasons;
  const activeSeasonInfo = seasonsList.find((s) => s.season === activeSeasonNumber) || seasonsList[0];
  const effectiveSeason = activeSeasonInfo?.season ?? activeSeasonNumber;

  const tvEpisodeList = isTvSeries
    ? activeSeasonInfo && activeSeasonInfo.episodeCount > 0
      ? Array.from({ length: activeSeasonInfo.episodeCount }, (_, i) => ({
          id: `${activeCinema.id}-s${effectiveSeason}e${i + 1}`,
          number: i + 1,
          title: `Episode ${i + 1}`,
        }))
      : activeCinema.episodes && activeCinema.episodes.length > 0
      ? activeCinema.episodes
      : [{ id: `${activeCinema.id}-s${effectiveSeason}e1`, number: 1, title: 'Episode 1' }]
    : [];

  const episodeList =
    zanixEpisodes.length > 0
      ? zanixEpisodes
      : isTvSeries
      ? tvEpisodeList
      : activeCinema.episodes || [];

  const canDownloadTorrents = activeCinema.source !== 'local';
  const scrollToDownloads = () => {
    setShowDownloads((prev) => {
      const next = !prev;
      if (next) {
        window.setTimeout(() => {
          document.getElementById('cinema-downloads')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      }
      return next;
    });
  };
  const cinemaForDownloads =
    fetchedImdbId && !activeCinema.imdbId ? { ...activeCinema, imdbId: fetchedImdbId } : activeCinema;

  const toggleVideoPlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  const skip = (delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + delta));
  };

  const handleSubtitleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const vttText = file.name.toLowerCase().endsWith('.srt') ? srtToVtt(text) : text;
    const blob = new Blob([vttText], { type: 'text/vtt' });
    setSubtitleBlobUrl(URL.createObjectURL(blob));
  };

  const currentTmdbId = activeCinema.tmdbId || resolvedTmdbId;
  const isEpisodeBased =
    activeCinema.kind === 'anime' ||
    isTvSeries ||
    Boolean(activeCinema.episodes && activeCinema.episodes.length > 0);

  // Candidate movie URLs with autoplay and timestamp resume
  const activeMovieProvider =
    MOVIE_EMBED_PROVIDERS[movieServerIndex % MOVIE_EMBED_PROVIDERS.length] || MOVIE_EMBED_PROVIDERS[0];
  const getCleanStreamUrl = () => {
    if (!currentTmdbId) {
      const raw = (activeCinema.streamUrl || '').trim();
      if (
        raw.includes('/embed/') &&
        (/^https?:\/\//i.test(raw) || (raw.startsWith('/') && !raw.startsWith('//')))
      ) {
        return raw;
      }
      return null;
    }
    const epNum = activeEpisodeNumber || 1;
    const sNum = isTvSeries ? effectiveSeason : activeSeasonNumber || activeCinema.season || 1;
    return activeMovieProvider.build(currentTmdbId, isEpisodeBased, sNum, epNum, latchedResumeSec);
  };

  const streamEmbedUrl = getCleanStreamUrl();
  const useMovieSandbox = currentTmdbId ? activeMovieProvider.allowSandbox : true;

  // Active anime server with clean proxy (cross-origin loopback isolation or opaque sandbox) and timestamp resume
  const activeAnimeServer = animeServers[animeServerIndex % (animeServers.length || 1)];
  const rawAnimeIframe = activeAnimeServer?.iframe || (animeServers[0]?.iframe ?? '');
  const isDirectThirdPartyAnimeEmbed = activeCinema.source === 'toonplay';
  const cleanPlayerPath = rawAnimeIframe
    ? `/api/anime/clean-player?url=${encodeURIComponent(rawAnimeIframe)}${latchedResumeSec > 10 ? `&t=${latchedResumeSec}` : ''}`
    : '';
  const isLoopbackSwap =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const animeCleanIframeUrl = isDirectThirdPartyAnimeEmbed
    ? rawAnimeIframe
    : cleanPlayerPath
      ? isLoopbackSwap
        ? `${window.location.protocol}//${window.location.hostname === 'localhost' ? '127.0.0.1' : 'localhost'}${
            window.location.port ? `:${window.location.port}` : ''
          }${cleanPlayerPath}`
        : cleanPlayerPath
      : '';

  const currentAnimeKey =
    activeCinema.kind === 'anime' ? `${activeCinema.id}:${activeEpisodeNumber}:${audioTrackType}` : '';
  const isAnimeResolving =
    activeCinema.kind === 'anime' &&
    (resolving ||
      animeResolvedKey !== currentAnimeKey ||
      ((activeCinema.source === 'zanix' || activeCinema.source === 'toonplay') &&
        episodesLoadedForId !== activeCinema.id));
  const allowStreamEmbedFallback =
    Boolean(streamEmbedUrl) &&
    (activeCinema.kind !== 'anime' || (!isAnimeResolving && !animeCleanIframeUrl && animeServers.length === 0));
  const usingAnimeMovieFallback = activeCinema.kind === 'anime' && allowStreamEmbedFallback;

  const hasEpisodes = isTvSeries || episodeList.length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeCinema.title}
      className="fixed inset-0 z-50 overflow-y-auto no-scrollbar"
    >
      <AdaptiveBackdrop palette={activePalette} finish={glassFinish} coverUrl={activeCinema.poster} />

      <div className="relative z-10 w-full max-w-none mx-auto px-4 md:px-10 lg:px-14 xl:px-20 pt-[max(16px,env(safe-area-inset-top))] pb-[max(6rem,calc(4rem+env(safe-area-inset-bottom)))] space-y-5">
        {/* Header Bar */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={closeCinema}
            aria-label="Close player"
            className="w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <span className="liquid-pill px-3 py-1 text-[11px] font-bold uppercase tracking-wider">
            {activeCinema.kind === 'anime'
              ? `Episode ${activeEpisodeNumber}`
              : isTvSeries
              ? `S${effectiveSeason} • E${activeEpisodeNumber}`
              : activeCinema.rating || 'Cinema'}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (partyRoomCode) {
                  setPartyDrawerOpen(!partyDrawerOpen);
                } else {
                  createParty(
                    activeCinema,
                    effectiveSeason,
                    activeEpisodeNumber,
                    videoRef.current?.currentTime || 0,
                    playing
                  );
                }
              }}
              aria-label="Watch Party"
              className={`liquid-pill px-3 h-10 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                partyRoomCode
                  ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/35'
                  : 'text-white/90 hover:bg-white/20'
              }`}
            >
              <Users className="w-4 h-4" />
              <span className="hidden sm:inline">
                {partyRoomCode ? `Party ${partyRoomCode} (${partyMembers.length})` : 'Watch Party'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void toggleFavorite(activeCinema, activeCinema.kind)}
              aria-label="Favorite title"
              className={`w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer ${
                isFav ? 'text-rose-400' : ''
              }`}
            >
              <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
            </button>
          </div>
        </div>

        {/* Theater Layout: 12-col split on lg+ when episodic or Watch Party drawer open */}
        <div className={hasEpisodes || (partyRoomCode && partyDrawerOpen) ? 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start' : 'space-y-5'}>
          {/* Primary Video Stage + Controls + Synopsis */}
          <div className={hasEpisodes || (partyRoomCode && partyDrawerOpen) ? 'lg:col-span-8 xl:col-span-9 space-y-5 min-w-0' : 'space-y-5'}>
            {/* Liquid Glass Video Stage */}
            <div className="liquid-glass-strong rounded-[28px] overflow-hidden shadow-2xl relative">
              {/* Dynamic Failover Notification Toast */}
              {failoverToast && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full liquid-glass-strong text-xs font-semibold text-emerald-300 border border-emerald-400/30 flex items-center gap-1.5 shadow-lg animate-in fade-in slide-in-from-top-2 duration-300">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  {failoverToast}
                </div>
              )}

              {/* Smart Buffering Indicator */}
              {isBuffering && (
                <div className="absolute inset-0 z-20 pointer-events-none flex items-center justify-center bg-black/35 backdrop-blur-[1px]">
                  <div className="liquid-pill px-4 py-2 flex items-center gap-2 text-xs font-semibold text-white/90 shadow-xl">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                    Optimizing stream connection...
                  </div>
                </div>
              )}

              <div
                ref={stageRef}
                className="relative w-full aspect-video max-h-[78dvh] fullscreen:max-h-none fullscreen:h-full fullscreen:w-full bg-black flex items-center justify-center"
              >
                <WatchPartyFloatingReactions />
                {showTrailer && activeCinema.trailerYoutubeId ? (
                  <iframe
                    title={`${activeCinema.title} Trailer`}
                    src={`https://www.youtube.com/embed/${encodeURIComponent(activeCinema.trailerYoutubeId)}?autoplay=1`}
                    allow="autoplay *; encrypted-media *; fullscreen *; picture-in-picture *"
                    allowFullScreen
                    className="w-full h-full border-0"
                  />
                ) : resolvedUrl ? (
                  <video
                    ref={videoRef}
                    playsInline
                    crossOrigin="anonymous"
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      setCurTime(t);
                      lastKnownPositionRef.current = t;
                    }}
                    onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
                    onPlay={(e) => {
                      setPlaying(true);
                      if (!suppressRemoteSyncRef.current && partyRoomCode && (partyIsHost || partyOpenControl)) {
                        sendPartySync('play', e.currentTarget.currentTime || 0, true);
                      }
                    }}
                    onPause={(e) => {
                      setPlaying(false);
                      if (!suppressRemoteSyncRef.current && partyRoomCode && (partyIsHost || partyOpenControl)) {
                        sendPartySync('pause', e.currentTarget.currentTime || 0, false);
                      }
                    }}
                    onSeeked={(e) => {
                      if (!suppressRemoteSyncRef.current && partyRoomCode && (partyIsHost || partyOpenControl)) {
                        sendPartySync('seek', e.currentTarget.currentTime || 0, !e.currentTarget.paused);
                      }
                    }}
                    onClick={toggleVideoPlay}
                    className="w-full h-full object-contain cursor-pointer"
                  >
                    {subtitleBlobUrl ? (
                      <track kind="subtitles" src={subtitleBlobUrl} srcLang="en" label="Custom" default />
                    ) : (
                      animeSubtitles.map((sub, idx) => (
                        <track
                          key={`${sub.file}-${idx}`}
                          kind={sub.kind === 'subtitles' ? 'subtitles' : 'captions'}
                          src={sub.file}
                          srcLang="en"
                          label={sub.label || 'English'}
                          default={Boolean(sub.default || idx === 0)}
                        />
                      ))
                    )}
                  </video>
                ) : activeCinema.kind === 'anime' && animeCleanIframeUrl ? (
                  <iframe
                    ref={iframeRef}
                    key={`${animeCleanIframeUrl}-${animeServerIndex}-${latchedResumeSec}`}
                    title={`${activeCinema.title} Ep ${activeEpisodeNumber}`}
                    src={animeCleanIframeUrl}
                    onLoad={() => {
                      iframeLoadedRef.current = true;
                      if (loadTimeoutRef.current) {
                        clearTimeout(loadTimeoutRef.current);
                        loadTimeoutRef.current = null;
                      }
                      hasStartedPlayingRef.current = true;
                      setIsBuffering(false);
                    }}
                    {...(!isDirectThirdPartyAnimeEmbed
                      ? {
                          sandbox: isLoopbackSwap
                            ? 'allow-scripts allow-same-origin allow-forms allow-presentation'
                            : 'allow-scripts allow-forms allow-presentation',
                        }
                      : {})}
                    referrerPolicy="no-referrer"
                    allow="autoplay *; encrypted-media *; fullscreen *; picture-in-picture *"
                    allowFullScreen
                    className="w-full h-full border-0 bg-black"
                  />
                ) : allowStreamEmbedFallback && streamEmbedUrl ? (
                  <iframe
                    ref={iframeRef}
                    key={`${currentTmdbId}-${isTvSeries ? effectiveSeason : activeSeasonNumber}-${activeEpisodeNumber}-${movieServerIndex}-${latchedResumeSec}`}
                    title={`${activeCinema.title} ${isTvSeries ? `S${effectiveSeason} E${activeEpisodeNumber}` : isEpisodeBased ? `Ep ${activeEpisodeNumber}` : ''}`}
                    src={streamEmbedUrl}
                    onLoad={() => {
                      iframeLoadedRef.current = true;
                      if (loadTimeoutRef.current) {
                        clearTimeout(loadTimeoutRef.current);
                        loadTimeoutRef.current = null;
                      }
                    }}
                    {...(useMovieSandbox
                      ? { sandbox: 'allow-scripts allow-same-origin allow-forms allow-presentation' }
                      : {})}
                    referrerPolicy="no-referrer"
                    allow="autoplay *; encrypted-media *; fullscreen *; picture-in-picture *"
                    allowFullScreen
                    className="w-full h-full border-0 bg-black"
                  />
                ) : (
                  <div className="relative w-full h-full flex flex-col items-center justify-center p-6 text-center">
                    <img
                      src={activeCinema.banner || activeCinema.poster}
                      alt={activeCinema.title}
                      className="absolute inset-0 w-full h-full object-cover opacity-35 blur-sm"
                    />
                    <div className="relative z-10 space-y-3">
                      {resolving || isAnimeResolving ? (
                        <Loader2 className="w-8 h-8 animate-spin mx-auto" />
                      ) : (
                        <>
                          <p className="text-sm font-semibold text-white/90">
                            {errorMsg ||
                              (activeCinema.trailerYoutubeId
                                ? 'Watch official trailer or attach a local/HLS video stream'
                                : 'Load a local MP4/MKV or paste an .mp4 / .m3u8 stream URL')}
                          </p>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            {activeCinema.trailerYoutubeId && (
                              <button
                                type="button"
                                onClick={() => setShowTrailer(true)}
                                className="bg-white text-black text-xs font-bold px-4 py-2 rounded-full cursor-pointer"
                              >
                                Play Trailer
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setShowCustomInput(true)}
                              className="liquid-pill text-xs font-semibold px-4 py-2 cursor-pointer"
                            >
                              Attach Stream URL
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Ad-Free Auto-Stream Bar for Movies & Series (Manual server buttons hidden, auto-selected) */}
              {streamEmbedUrl && !showTrailer && !resolvedUrl && activeCinema.kind !== 'anime' && (
                <div className="p-3 bg-black/45 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-500/20">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      Auto Stream • Best HD
                    </span>
                    {movieServerIndex > 0 && (
                      <span className="text-[10px] text-white/60 liquid-pill px-2 py-0.5">
                        Backup #{movieServerIndex + 1}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canDownloadTorrents && (
                      <button
                        type="button"
                        onClick={scrollToDownloads}
                        className="liquid-pill px-3 py-1 rounded-full text-[11px] font-semibold text-emerald-200 hover:text-white flex items-center gap-1.5 cursor-pointer transition active:scale-95"
                      >
                        <Download className="w-3 h-3 text-emerald-400" />
                        Download
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => triggerNextMovieServer('manual')}
                      title="Optimize connection or switch to next high-speed server"
                      className="liquid-pill px-3 py-1 rounded-full text-[11px] font-semibold text-white/80 hover:text-white flex items-center gap-1.5 cursor-pointer transition active:scale-95"
                    >
                      <RotateCw className="w-3 h-3 text-emerald-400" />
                      Optimize
                    </button>

                    {activeCinema.trailerYoutubeId && (
                      <button
                        type="button"
                        onClick={() => setShowTrailer((v) => !v)}
                        className="px-3 py-1 rounded-full text-[11px] font-semibold liquid-pill text-white/80 hover:text-white cursor-pointer shrink-0"
                      >
                        Trailer
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Anime Sub / Dub & Auto-Stream Bar (Manual server buttons hidden, auto-selected) */}
              {activeCinema.kind === 'anime' && !resolvedUrl && (
                <div className="p-3 bg-black/40 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-full border border-white/10">
                      {(['sub', 'dub'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            setShowTrailer(false);
                            setAudioTrackType(t);
                          }}
                          className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase cursor-pointer transition ${
                            audioTrackType === t ? 'bg-white text-black shadow-sm' : 'text-white/70 hover:text-white'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>

                    <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-500/20">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      Auto Stream
                    </span>
                    {(usingAnimeMovieFallback ? movieServerIndex : animeServerIndex) > 0 && (
                      <span className="text-[10px] text-white/60 liquid-pill px-2 py-0.5">
                        Backup #{(usingAnimeMovieFallback ? movieServerIndex : animeServerIndex) + 1}
                      </span>
                    )}
                    {activeCinema.source === 'toonplay' && animeServers.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {animeServers.map((srv, idx) => (
                          <button
                            key={`${srv.serverName}-${idx}`}
                            type="button"
                            onClick={() => setAnimeServerIndex(idx)}
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold cursor-pointer transition ${
                              animeServerIndex === idx
                                ? 'bg-white text-black'
                                : 'bg-white/10 text-white/75 hover:bg-white/20 hover:text-white'
                            }`}
                          >
                            {srv.serverName}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        usingAnimeMovieFallback
                          ? triggerNextMovieServer('manual')
                          : triggerNextAnimeServer('manual')
                      }
                      title="Optimize connection or switch to next anime server"
                      className="liquid-pill px-3 py-1 rounded-full text-[11px] font-semibold text-white/80 hover:text-white flex items-center gap-1.5 cursor-pointer transition active:scale-95"
                    >
                      <RotateCw className="w-3 h-3 text-emerald-400" />
                      Optimize
                    </button>

                    {activeCinema.trailerYoutubeId && (
                      <button
                        type="button"
                        onClick={() => setShowTrailer((v) => !v)}
                        className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer shrink-0 ${
                          showTrailer ? 'bg-white text-black' : 'liquid-pill text-white/80'
                        }`}
                      >
                        Trailer
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Custom Liquid Glass Video Controls (for direct MP4 / HLS streams) */}
              {resolvedUrl && !showTrailer && (
                <div className="p-3.5 space-y-2.5 bg-black/35">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-white/65 w-10">{formatTime(curTime)}</span>
                    <div className="flex-1 py-2 flex items-center">
                      <input
                        type="range"
                        min={0}
                        max={dur || 100}
                        value={curTime}
                        aria-label="Seek video"
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          if (videoRef.current) videoRef.current.currentTime = val;
                          setCurTime(val);
                        }}
                        className="w-full accent-white h-1.5 cursor-pointer"
                      />
                    </div>
                    <span className="text-[11px] text-white/65 w-10 text-right">{formatTime(dur)}</span>
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => skip(-10)}
                        aria-label="Rewind 10 seconds"
                        className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={toggleVideoPlay}
                        aria-label={playing ? 'Pause video' : 'Play video'}
                        className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-full bg-white text-black flex items-center justify-center cursor-pointer"
                      >
                        {playing ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => skip(10)}
                        aria-label="Forward 10 seconds"
                        className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
                      >
                        <RotateCw className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const next = speed === 1 ? 1.25 : speed === 1.25 ? 1.5 : speed === 1.5 ? 2 : 1;
                          setSpeed(next);
                          if (videoRef.current) videoRef.current.playbackRate = next;
                        }}
                        className="liquid-pill min-w-[40px] min-h-[40px] px-2.5 py-1 text-[11px] font-bold cursor-pointer inline-flex items-center justify-center"
                      >
                        {speed}x
                      </button>

                      <label className="liquid-pill min-w-[40px] min-h-[40px] px-2.5 py-1 text-[11px] font-semibold flex items-center gap-1 cursor-pointer">
                        <Captions className="w-3.5 h-3.5" />
                        Sub
                        <input
                          type="file"
                          accept=".srt,.vtt"
                          onChange={handleSubtitleUpload}
                          className="hidden"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() => videoRef.current?.requestFullscreen?.()}
                        aria-label="Toggle fullscreen"
                        className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-full liquid-pill flex items-center justify-center cursor-pointer"
                      >
                        <Maximize className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Custom Stream / Local File Input */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setShowCustomInput((v) => !v)}
                className="liquid-pill px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                Custom Stream / Local MP4
              </button>
              <label className="liquid-pill px-3.5 py-1.5 text-xs font-semibold cursor-pointer">
                Open Local Video
                <input
                  type="file"
                  accept="video/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      if (createdVideoBlobUrlRef.current) {
                        URL.revokeObjectURL(createdVideoBlobUrlRef.current);
                      }
                      const nextBlobUrl = URL.createObjectURL(f);
                      createdVideoBlobUrlRef.current = nextBlobUrl;
                      setShowTrailer(false);
                      setAnimeServers([]);
                      setResolvedUrl(nextBlobUrl);
                    }
                  }}
                  className="hidden"
                />
              </label>
              {!resolvedUrl && (animeCleanIframeUrl || (allowStreamEmbedFallback && streamEmbedUrl) || (showTrailer && activeCinema.trailerYoutubeId)) && (
                <button
                  type="button"
                  onClick={toggleStageFullscreen}
                  className="liquid-pill px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Maximize className="w-3.5 h-3.5" />
                  Fullscreen
                </button>
              )}
              {canDownloadTorrents && (!(streamEmbedUrl && !showTrailer && !resolvedUrl) || activeCinema.kind === 'anime') && (
                <button
                  type="button"
                  onClick={scrollToDownloads}
                  className="liquid-pill px-3.5 py-1.5 text-xs font-semibold text-emerald-200 hover:text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                  Download
                </button>
              )}
            </div>

            {showCustomInput && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (customStreamUrl.trim()) {
                    setShowTrailer(false);
                    setAnimeServers([]);
                    setResolvedUrl(customStreamUrl.trim());
                  }
                }}
                className="liquid-glass rounded-full p-1.5 pl-4 flex items-center gap-2"
              >
                <input
                  type="url"
                  value={customStreamUrl}
                  onChange={(e) => setCustomStreamUrl(e.target.value)}
                  placeholder="Paste .mp4 or .m3u8 stream URL..."
                  className="bg-transparent outline-none text-xs w-full"
                />
                <button type="submit" className="bg-white text-black text-xs font-bold px-4 py-1.5 rounded-full cursor-pointer">
                  Load
                </button>
              </form>
            )}

            {/* Title & Synopsis + TorrentClaw Downloads */}
            <div
              className={
                !hasEpisodes && canDownloadTorrents && showDownloads
                  ? 'grid grid-cols-1 xl:grid-cols-12 gap-6 items-start'
                  : 'space-y-5'
              }
            >
              {/* Title & Synopsis */}
              <div
                className={`liquid-glass rounded-[24px] p-4 md:p-5 space-y-2 ${
                  !hasEpisodes && canDownloadTorrents && showDownloads ? 'xl:col-span-5' : ''
                }`}
              >
                <h1 className="text-2xl font-extrabold">{activeCinema.title}</h1>
                <div className="flex flex-wrap gap-1.5">
                  {activeCinema.genres.map((g) => (
                    <span key={g} className="text-[11px] px-2.5 py-0.5 rounded-full bg-white/10 text-white/80">
                      {g}
                    </span>
                  ))}
                </div>
                <p className="text-xs md:text-sm text-white/75 leading-relaxed pt-1">{activeCinema.description}</p>
              </div>

              {/* TorrentClaw Magnet & .torrent Download Panel */}
              {canDownloadTorrents && showDownloads && (
                <div className={!hasEpisodes ? 'xl:col-span-7 min-w-0' : ''}>
                  <CinemaDownloadPanel
                    cinema={cinemaForDownloads}
                    tmdbId={currentTmdbId}
                    season={isTvSeries ? effectiveSeason : activeSeasonNumber}
                    episode={activeEpisodeNumber}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Watch Party Drawer + Episodic Sidebar Rail */}
          {(hasEpisodes || (partyRoomCode && partyDrawerOpen)) && (
            <div className="lg:col-span-4 xl:col-span-3 space-y-4 lg:sticky lg:top-6">
              <WatchPartyPanel hasDirectVideo={Boolean(resolvedUrl)} />
              {hasEpisodes && (
                <aside className="liquid-glass-strong rounded-[28px] p-4 space-y-3 lg:max-h-[calc(100dvh-160px)] lg:overflow-y-auto no-scrollbar">
              <div className="flex items-center justify-between sticky top-0 z-10 pb-1">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <span>Episodes ({episodeList.length})</span>
                  {seasonsLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-white/60" />}
                </h2>
                <span className="text-[11px] text-white/55">
                  {isTvSeries ? `S${effectiveSeason} • EP ${activeEpisodeNumber}` : `EP ${activeEpisodeNumber}`}
                </span>
              </div>

              {isTvSeries && seasonsList.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {seasonsList.map((s) => {
                    const activeSeason = s.season === effectiveSeason;
                    return (
                      <button
                        key={s.season}
                        type="button"
                        onClick={() => openCinema(activeCinema, 1, s.season)}
                        className={`px-3 py-1 rounded-full text-[11px] font-bold shrink-0 cursor-pointer transition ${
                          activeSeason
                            ? 'bg-white text-black shadow-sm'
                            : 'liquid-pill text-white/80 hover:text-white'
                        }`}
                      >
                        Season {s.season}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-2.5">
                {episodeList.map((ep) => {
                  const active = ep.number === activeEpisodeNumber;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => openCinema(activeCinema, ep.number, isTvSeries ? effectiveSeason : undefined)}
                      className={`rounded-[18px] p-3 text-left transition cursor-pointer ${
                        active ? 'bg-white text-black font-bold shadow-md' : 'liquid-glass hover:bg-white/15'
                      }`}
                    >
                      <p className="text-xs font-bold">
                        {isTvSeries ? `S${effectiveSeason} • EP ${ep.number}` : `EP ${ep.number}`}
                      </p>
                      <p className={`text-[11px] truncate ${active ? 'text-black/70' : 'text-white/60'}`}>
                        {ep.title}
                      </p>
                    </button>
                  );
                })}
              </div>
            </aside>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
