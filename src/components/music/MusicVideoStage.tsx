import React, { useCallback, useEffect, useRef, useState } from 'react';
import { audioEngine } from '../../audio/audioEngine';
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

export const MusicVideoStage: React.FC<MusicVideoStageProps> = ({
  track,
  isPlaying,
  currentTime,
  visualMode,
  compact = false,
  blendRightEdge = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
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
    lastEmbedSyncRef.current = currentTimeRef.current;

    if (!isVideoMode) {
      setIsLoadingVideo(false);
      return;
    }

    if (visualMode === 'video' && directStreamUrl) {
      setResolvedVideo(null);
      setIsLoadingVideo(false);
      return;
    }

    setResolvedVideo(null);
    setIsLoadingVideo(true);

    const controller = new AbortController();
    const params = new URLSearchParams({
      title: track.title,
      artist: track.artist,
      id: track.id,
      variant: visualMode === 'lyrics' ? 'lyric' : 'official',
    });

    fetch(`/api/music/video?${params.toString()}`, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(`Video lookup failed (${r.status})`);
        }
        return (await r.json()) as MusicVideoApiResponse;
      })
      .then((data) => {
        if (seqRef.current !== reqSeq) return;
        setResolvedVideo(data?.video ?? null);
        setIsLoadingVideo(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || seqRef.current !== reqSeq) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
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
  const activeEmbedUrl = resolvedVideo?.embedUrl || '';
  const effectiveVideoMode: 'stream' | 'embed' =
    !activeStreamUrl && activeEmbedUrl ? 'embed' : videoFallbackMode;
  const embedUrlWithOrigin =
    activeEmbedUrl.startsWith('https://www.youtube.com/embed/') &&
    !activeEmbedUrl.includes('origin=') &&
    typeof window !== 'undefined' &&
    window.location?.origin
      ? `${activeEmbedUrl}${activeEmbedUrl.includes('?') ? '&' : '?'}origin=${encodeURIComponent(window.location.origin)}`
      : activeEmbedUrl;

  const syncEmbedPlayback = useCallback((playing: boolean) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        JSON.stringify({
          event: 'command',
          func: playing ? 'playVideo' : 'pauseVideo',
          args: [],
        }),
        'https://www.youtube.com'
      );
    } catch {
      // ignore cross-origin command failures before frame readiness
    }
  }, []);

  const syncEmbedSeek = useCallback((targetSec: number) => {
    if (!Number.isFinite(targetSec)) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        JSON.stringify({
          event: 'command',
          func: 'seekTo',
          args: [Math.max(0, Math.floor(targetSec)), true],
        }),
        'https://www.youtube.com'
      );
    } catch {
      // ignore cross-origin command failures before frame readiness
    }
  }, []);

  // Sync play/pause on YouTube iframe fallback via enablejsapi command postMessage
  useEffect(() => {
    if (!isVideoMode || effectiveVideoMode !== 'embed' || !activeEmbedUrl) return;
    syncEmbedPlayback(isPlaying);
  }, [isPlaying, isVideoMode, effectiveVideoMode, activeEmbedUrl, syncEmbedPlayback]);

  // Sync YouTube embed fallback on audio seeked events or large (> 1.8s) time jumps
  useEffect(() => {
    if (!isVideoMode || effectiveVideoMode !== 'embed' || !activeEmbedUrl) return;
    const el = audioEngine.getElement();

    const handleAudioSeeked = () => {
      const target = Math.max(0, Number.isFinite(el.currentTime) ? el.currentTime : currentTimeRef.current);
      syncEmbedSeek(target);
      lastEmbedSyncRef.current = target;
    };

    el.addEventListener('seeked', handleAudioSeeked);
    return () => {
      el.removeEventListener('seeked', handleAudioSeeked);
    };
  }, [isVideoMode, effectiveVideoMode, activeEmbedUrl, syncEmbedSeek]);

  useEffect(() => {
    if (!isVideoMode || effectiveVideoMode !== 'embed' || !activeEmbedUrl) return;
    const el = audioEngine.getElement();
    const target = Math.max(0, Number.isFinite(el.currentTime) ? el.currentTime : currentTime);
    if (Math.abs(target - lastEmbedSyncRef.current) > 1.8) {
      syncEmbedSeek(target);
    }
    lastEmbedSyncRef.current = target;
  }, [currentTime, isVideoMode, effectiveVideoMode, activeEmbedUrl, syncEmbedSeek]);

  // Sync play/pause state with audio playback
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

  // Smooth 120ms phase-lock loop against live audioEngine time (eliminates keyframe seek jitter & drift)
  useEffect(() => {
    isSeekingRef.current = false;
    const video = videoRef.current;
    if (!isVideoMode || effectiveVideoMode !== 'stream' || !activeStreamUrl || !video) {
      return;
    }

    const syncPhase = () => {
      if (video.readyState < 1) return;
      if (isSeekingRef.current || video.seeking) return;

      const el = audioEngine.getElement();
      const liveAudioTime = Number.isFinite(el.currentTime) ? el.currentTime : currentTimeRef.current;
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

    const el = audioEngine.getElement();
    const liveAudioTime = Number.isFinite(el.currentTime) ? el.currentTime : currentTimeRef.current;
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
    if (activeEmbedUrl) {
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
    (isLoadingVideo ||
      (!activeStreamUrl && !activeEmbedUrl) ||
      (effectiveVideoMode === 'stream' && activeStreamUrl && !videoFrameReady) ||
      (effectiveVideoMode === 'embed' && !activeEmbedUrl));

  const noVideoFound = isVideoMode && !isLoadingVideo && !activeStreamUrl && !activeEmbedUrl;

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

      {/* Clean Muted YouTube Embed Fallback */}
      {isVideoMode && effectiveVideoMode === 'embed' && embedUrlWithOrigin && (
        <iframe
          ref={iframeRef}
          key={`${visualMode}:${embedUrlWithOrigin}`}
          src={embedUrlWithOrigin}
          onLoad={() => {
            const el = audioEngine.getElement();
            const target = Math.max(
              0,
              Number.isFinite(el.currentTime) ? el.currentTime : currentTimeRef.current
            );
            if (target > 1.8) {
              syncEmbedSeek(target);
            }
            lastEmbedSyncRef.current = target;
            syncEmbedPlayback(isPlaying);
          }}
          sandbox="allow-scripts allow-same-origin allow-presentation"
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          className={`relative z-[1] w-full h-full border-0 pointer-events-none ${
            isLyricsVideoMode ? 'scale-100 bg-black' : 'scale-[1.08]'
          }`}
          title={`${track.title} ${isLyricsVideoMode ? 'Lyrics Video' : 'Official Video'}`}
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
