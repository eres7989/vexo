import React, { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import { loadYouTubeIframeAPI, type YTPlayerInstance } from '../../lib/youtubeApi';
import type { Track } from '../../types/media';

export type StageVisualMode = 'video' | 'art' | 'lyrics';

export interface MusicVideoStageProps {
  track: Track;
  isPlaying: boolean;
  currentTime: number;
  visualMode: StageVisualMode;
  compact?: boolean;
  blendRightEdge?: boolean;
}

interface ResolvedVideoData {
  videoId: string;
  title?: string;
  channel?: string;
  thumbnail?: string;
  streamUrl: string;
  embedUrl: string;
}

interface MusicVideoApiResponse {
  video: ResolvedVideoData | null;
}

const FALLBACK_COVER = '/covers/cover-fallback.svg';

const VIDEO_CLIENT_CACHE_TTL_MS = 30 * 60 * 1000;
const videoClientCache = new Map<string, { video: ResolvedVideoData | null; expiresAt: number }>();
const videoClientInFlight = new Map<string, Promise<ResolvedVideoData | null>>();

function getCachedMusicVideo(
  trackId: string,
  variant: 'official' | 'lyric'
): ResolvedVideoData | null | undefined {
  const key = `${variant}:${trackId}`;
  const entry = videoClientCache.get(key);
  if (entry && entry.expiresAt > Date.now()) {
    videoClientCache.delete(key);
    videoClientCache.set(key, entry);
    return entry.video;
  }
  return undefined;
}

async function fetchOrReuseMusicVideo(
  track: Pick<Track, 'id' | 'title' | 'artist'>,
  variant: 'official' | 'lyric',
  signal?: AbortSignal
): Promise<ResolvedVideoData | null> {
  const key = `${variant}:${track.id}`;
  const cached = getCachedMusicVideo(track.id, variant);
  if (cached !== undefined) return cached;

  const existingReq = videoClientInFlight.get(key);
  if (existingReq) return existingReq;

  const params = new URLSearchParams({
    title: track.title,
    artist: track.artist,
    id: track.id,
    variant,
  });

  const promise = fetch(`/api/music/video?${params.toString()}`, { signal })
    .then(async (r) => {
      if (!r.ok) return null;
      const data = (await r.json()) as MusicVideoApiResponse;
      return data?.video ?? null;
    })
    .then((video) => {
      if (videoClientCache.size >= 150) {
        const oldest = videoClientCache.keys().next().value;
        if (oldest !== undefined) videoClientCache.delete(oldest);
      }
      videoClientCache.set(key, { video, expiresAt: Date.now() + VIDEO_CLIENT_CACHE_TTL_MS });
      return video;
    })
    .catch(() => null)
    .finally(() => {
      videoClientInFlight.delete(key);
    });

  if (!signal) {
    videoClientInFlight.set(key, promise);
  }
  return promise;
}

/** Pre-resolve official & lyric music video metadata for upcoming queue tracks so Next transitions feel instant. */
export function prefetchTrackVideos(track: Pick<Track, 'id' | 'title' | 'artist' | 'videoUrl'>) {
  if (!track?.id || !track.title) return;
  if (!track.videoUrl) {
    void fetchOrReuseMusicVideo(track, 'official');
  }
  void fetchOrReuseMusicVideo(track, 'lyric');
}

export const MusicVideoStage: React.FC<MusicVideoStageProps> = ({
  track,
  isPlaying,
  currentTime,
  visualMode,
  compact = false,
  blendRightEdge = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const seqRef = useRef(0);
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const isSeekingRef = useRef(false);
  const lastEmbedSyncRef = useRef(0);

  const [resolvedVideo, setResolvedVideo] = useState<ResolvedVideoData | null>(null);
  const [isLoadingVideo, setIsLoadingVideo] = useState(false);
  const [videoFallbackMode, setVideoFallbackMode] = useState<'stream' | 'embed'>('stream');
  const [videoFrameReady, setVideoFrameReady] = useState(false);

  const coverSrc = track.cover || FALLBACK_COVER;
  const directStreamUrl = track.videoUrl?.trim() || '';
  const isVideoMode = visualMode === 'video' || visualMode === 'lyrics';
  const isLyricsVideoMode = visualMode === 'lyrics';

  // Resolve official or lyrics video when in video/lyrics mode (bypass via track.videoUrl only for official video)
  useEffect(() => {
    const reqSeq = ++seqRef.current;
    setVideoFallbackMode('stream');
    setVideoFrameReady(false);
    isSeekingRef.current = false;
    lastEmbedSyncRef.current = audioEngine.getCurrentTime() || currentTimeRef.current;

    if (!isVideoMode) {
      setIsLoadingVideo(false);
      return;
    }

    if (visualMode === 'video' && directStreamUrl) {
      setResolvedVideo(null);
      setIsLoadingVideo(false);
      return;
    }

    const variant: 'official' | 'lyric' = visualMode === 'lyrics' ? 'lyric' : 'official';
    const cached = getCachedMusicVideo(track.id, variant);
    if (cached !== undefined) {
      setResolvedVideo(cached);
      setIsLoadingVideo(false);
      return;
    }

    setResolvedVideo(null);
    setIsLoadingVideo(true);

    const controller = new AbortController();
    fetchOrReuseMusicVideo(track, variant, controller.signal)
      .then((video) => {
        if (seqRef.current !== reqSeq) return;
        setResolvedVideo(video);
        setIsLoadingVideo(false);
      })
      .catch(() => {
        if (controller.signal.aborted || seqRef.current !== reqSeq) return;
        setResolvedVideo(null);
        setIsLoadingVideo(false);
      });

    return () => {
      controller.abort();
    };
  }, [track.id, track.title, track.artist, directStreamUrl, visualMode, isVideoMode]);

  const activeStreamUrl =
    visualMode === 'lyrics'
      ? resolvedVideo?.streamUrl || ''
      : directStreamUrl || resolvedVideo?.streamUrl || '';
  const activeVideoId = resolvedVideo?.videoId || '';
  const activeEmbedUrl = resolvedVideo?.embedUrl || '';
  const effectiveVideoMode: 'stream' | 'embed' =
    !activeStreamUrl && (activeVideoId || activeEmbedUrl) ? 'embed' : videoFallbackMode;

  // Mount real YouTube IFrame API player when in embed mode (deterministic ready, mute, play/pause, seek sync)
  useEffect(() => {
    if (!isVideoMode || effectiveVideoMode !== 'embed' || !activeVideoId) {
      return;
    }

    let cancelled = false;
    ytReadyRef.current = false;
    setVideoFrameReady(false);

    const hostEl = ytHostRef.current;
    if (!hostEl) return;

    const mountNode = document.createElement('div');
    mountNode.style.cssText = 'width:100%;height:100%;';
    hostEl.innerHTML = '';
    hostEl.appendChild(mountNode);

    void loadYouTubeIframeAPI()
      .then((YT) => {
        if (cancelled) return;
        const startSec = Math.max(
          0,
          Math.floor(audioEngine.getCurrentTime() || currentTimeRef.current || 0)
        );
        const player = new YT.Player(mountNode, {
          width: '100%',
          height: '100%',
          videoId: activeVideoId,
          playerVars: {
            autoplay: isPlayingRef.current ? 1 : 0,
            mute: 1,
            controls: 0,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            iv_load_policy: 3,
            disablekb: 1,
            fs: 0,
            enablejsapi: 1,
            start: startSec,
            origin: window.location.origin,
          },
          events: {
            onReady: (evt) => {
              if (cancelled) {
                try {
                  evt.target.destroy();
                } catch {
                  // ignore
                }
                return;
              }
              ytReadyRef.current = true;
              try {
                evt.target.mute();
                const liveTarget = Math.max(
                  0,
                  audioEngine.getCurrentTime() || currentTimeRef.current || 0
                );
                if (liveTarget > 1.5) {
                  evt.target.seekTo(liveTarget, true);
                }
                lastEmbedSyncRef.current = liveTarget;
                if (isPlayingRef.current) {
                  evt.target.playVideo();
                } else {
                  evt.target.pauseVideo();
                }
              } catch {
                // ignore
              }
            },
            onStateChange: (evt) => {
              if (cancelled) return;
              if (evt.data === YT.PlayerState.PLAYING) {
                setVideoFrameReady(true);
              }
            },
            onError: () => {
              if (cancelled) return;
              ytReadyRef.current = false;
              setVideoFrameReady(false);
              setResolvedVideo(null);
            },
          },
        });
        ytPlayerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) {
          setVideoFrameReady(false);
          setResolvedVideo(null);
        }
      });

    return () => {
      cancelled = true;
      ytReadyRef.current = false;
      const p = ytPlayerRef.current;
      ytPlayerRef.current = null;
      if (p) {
        try {
          p.destroy();
        } catch {
          // ignore
        }
      }
      hostEl.innerHTML = '';
    };
  }, [isVideoMode, effectiveVideoMode, activeVideoId, visualMode]);

  // Sync play/pause on mounted YouTube Player
  useEffect(() => {
    const player = ytPlayerRef.current;
    if (!isVideoMode || effectiveVideoMode !== 'embed' || !ytReadyRef.current || !player) {
      return;
    }
    try {
      player.mute();
      if (isPlaying) {
        player.playVideo();
      } else {
        player.pauseVideo();
      }
    } catch {
      // ignore if player busy
    }
  }, [isPlaying, isVideoMode, effectiveVideoMode]);

  // Keep YouTube embed synced tightly with audio seek / drift (> 1.8s)
  useEffect(() => {
    const player = ytPlayerRef.current;
    if (!isVideoMode || effectiveVideoMode !== 'embed' || !ytReadyRef.current || !player) {
      return;
    }
    const target = Math.max(0, audioEngine.getCurrentTime() || currentTime);
    try {
      const vidTime = player.getCurrentTime();
      if (Number.isFinite(vidTime) && Math.abs(target - vidTime) > 1.8) {
        player.seekTo(target, true);
      } else if (Math.abs(target - lastEmbedSyncRef.current) > 1.8) {
        player.seekTo(target, true);
      }
    } catch {
      if (Math.abs(target - lastEmbedSyncRef.current) > 1.8) {
        try {
          player.seekTo(target, true);
        } catch {
          // ignore
        }
      }
    }
    lastEmbedSyncRef.current = target;
  }, [currentTime, isVideoMode, effectiveVideoMode]);

  // Sync play/pause state with direct HTML5 video stream
  useEffect(() => {
    const video = videoRef.current;
    if (!isVideoMode || effectiveVideoMode !== 'stream' || !activeStreamUrl || !video) {
      return;
    }

    if (isPlaying) {
      video.play().catch(() => {});
    } else {
      video.playbackRate = 1.0;
      video.pause();
    }
  }, [isPlaying, visualMode, effectiveVideoMode, activeStreamUrl]);

  // Smooth 120ms phase-lock loop against live audioEngine time (works for both HTMLAudio & YT Audio)
  useEffect(() => {
    isSeekingRef.current = false;
    const video = videoRef.current;
    if (!isVideoMode || effectiveVideoMode !== 'stream' || !activeStreamUrl || !video) {
      return;
    }

    const syncPhase = () => {
      if (video.readyState < 1) return;
      if (isSeekingRef.current || video.seeking) return;

      const liveAudioTime = audioEngine.getCurrentTime() || currentTimeRef.current;
      const targetSec =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(Math.max(0, liveAudioTime), Math.max(0, video.duration - 0.15))
          : Math.max(0, liveAudioTime);

      const drift = targetSec - video.currentTime;

      if (Math.abs(drift) > 1.8) {
        try {
          isSeekingRef.current = true;
          video.playbackRate = 1.0;
          video.currentTime = targetSec;
          if (!video.seeking) {
            isSeekingRef.current = false;
          }
        } catch {
          isSeekingRef.current = false;
        }
        return;
      }

      if (isPlaying && !video.paused && Math.abs(drift) > 0.05) {
        video.playbackRate = Math.max(0.75, Math.min(1.25, 1 + drift * 0.45));
      } else if (video.playbackRate !== 1) {
        video.playbackRate = 1.0;
      }
    };

    const timer = window.setInterval(syncPhase, 120);

    return () => {
      window.clearInterval(timer);
      isSeekingRef.current = false;
      if (video.playbackRate !== 1) {
        video.playbackRate = 1.0;
      }
    };
  }, [isPlaying, visualMode, videoFallbackMode, activeStreamUrl]);

  const handleVideoLoaded = () => {
    const video = videoRef.current;
    if (!video) return;
    setVideoFrameReady(true);
    isSeekingRef.current = false;
    video.playbackRate = 1.0;

    const liveAudioTime = audioEngine.getCurrentTime() || currentTimeRef.current;
    const targetSec =
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(Math.max(0, liveAudioTime), Math.max(0, video.duration - 0.15))
        : Math.max(0, liveAudioTime);

    if (Math.abs(video.currentTime - targetSec) > 0.65) {
      try {
        isSeekingRef.current = true;
        video.currentTime = targetSec;
        if (!video.seeking) {
          isSeekingRef.current = false;
        }
      } catch {
        isSeekingRef.current = false;
      }
    }

    if (isPlaying) {
      video.play().catch(() => {});
    }
  };

  const handleVideoError = () => {
    isSeekingRef.current = false;
    if (activeVideoId || activeEmbedUrl) {
      setVideoFallbackMode('embed');
    } else {
      setVideoFrameReady(false);
      setResolvedVideo(null);
    }
  };

  const handleCoverError = (e: React.SyntheticEvent<HTMLImageElement>) => {
    if (!e.currentTarget.src.endsWith(FALLBACK_COVER)) {
      e.currentTarget.src = FALLBACK_COVER;
    }
  };

  const showKenBurnsBackdrop =
    isVideoMode &&
    (isLoadingVideo || (!activeStreamUrl && !activeVideoId && !activeEmbedUrl) || !videoFrameReady);

  const noVideoFound = isVideoMode && !isLoadingVideo && !activeStreamUrl && !activeVideoId && !activeEmbedUrl;

  return (
    <div className="relative w-full h-full overflow-hidden select-none bg-[#0a0a0f]">
      {/* Blurred ambient cover backdrop behind video/loading (softens letterbox/pillarbox edges instead of harsh black) */}
      {isVideoMode && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 overflow-hidden transition-opacity duration-700 ${
            showKenBurnsBackdrop
              ? 'opacity-100'
              : isLyricsVideoMode
              ? 'opacity-45'
              : 'opacity-0'
          }`}
        >
          <img
            src={coverSrc}
            alt=""
            onError={handleCoverError}
            className={`w-full h-full object-cover scale-110 transition-all duration-700 ${
              showKenBurnsBackdrop
                ? 'blur-xl brightness-75 animate-mesh'
                : 'blur-3xl brightness-45 saturate-150'
            }`}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/25 to-black/40" />
        </div>
      )}

      {/* Official / Lyrics Music Video Stream */}
      {isVideoMode && effectiveVideoMode === 'stream' && activeStreamUrl && (
        <video
          key={`${visualMode}:${activeStreamUrl}`}
          ref={videoRef}
          src={activeStreamUrl}
          poster={coverSrc}
          muted
          playsInline
          loop={false}
          onLoadedMetadata={handleVideoLoaded}
          onCanPlay={() => setVideoFrameReady(true)}
          onSeeking={() => {
            isSeekingRef.current = true;
          }}
          onSeeked={() => {
            isSeekingRef.current = false;
          }}
          onError={handleVideoError}
          className={`relative z-[1] w-full h-full transition-opacity duration-700 ${
            isLyricsVideoMode ? 'object-contain' : 'object-cover'
          } ${videoFrameReady ? 'opacity-100' : 'opacity-0'}`}
        />
      )}

      {/* Clean Muted YouTube IFrame API Stage */}
      {isVideoMode && effectiveVideoMode === 'embed' && activeVideoId && (
        <div
          ref={ytHostRef}
          className={`relative z-[1] w-full h-full pointer-events-none transition-opacity duration-700 ${
            isLyricsVideoMode ? 'bg-black' : ''
          } ${videoFrameReady ? 'opacity-100' : 'opacity-0'}`}
        />
      )}

      {/* Crisp Cover Art Mode */}
      {visualMode === 'art' && (
        <img
          src={coverSrc}
          alt={track.title}
          onError={handleCoverError}
          className="w-full h-full object-cover transition duration-500"
        />
      )}

      {/* Subtle Fallback Hint when no video was found */}
      {noVideoFound && (
        <div
          className={`pointer-events-none absolute inset-0 z-[4] flex items-center justify-center ${
            compact ? 'p-3' : 'p-6'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-[11px] font-medium text-white/85 shadow-lg">
            {isLyricsVideoMode ? 'Cover fallback • No lyrics video found' : 'No music video found'}
          </span>
        </div>
      )}

      {/* Soft Edge Blending Overlays */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-[2] bg-gradient-to-t ${
          isLyricsVideoMode
            ? 'from-black/30 via-transparent to-black/15'
            : 'from-black/75 via-transparent to-black/35'
        }`}
      />
      {!blendRightEdge && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[2]"
          style={{
            boxShadow: isLyricsVideoMode
              ? 'inset 0 0 32px rgba(0, 0, 0, 0.2)'
              : 'inset 0 0 60px rgba(0, 0, 0, 0.45)',
          }}
        />
      )}
    </div>
  );
};
