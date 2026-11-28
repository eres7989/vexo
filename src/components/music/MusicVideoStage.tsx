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
  pausedByParent?: boolean;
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

export function getCachedOfficialVideoId(trackId: string): string | undefined {
  const cached = getCachedMusicVideo(trackId, 'official');
  return cached?.videoId || undefined;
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

/** Pre-resolve official & lyric music video metadata for upcoming queue/playlist tracks. */
export function prefetchTrackVideos(track: Pick<Track, 'id' | 'title' | 'artist' | 'videoUrl'>) {
  if (!track?.id || !track.title) return;
  if (!track.videoUrl) {
    void fetchOrReuseMusicVideo(track, 'official');
  }
  void fetchOrReuseMusicVideo(track, 'lyric');
}

interface VideoSlotProps {
  videoData: ResolvedVideoData | null;
  directStreamUrl?: string;
  active: boolean;
  shouldPlay: boolean;
  isLyricsSlot: boolean;
  coverSrc: string;
  trackTitle: string;
  onFrameReady: (ready: boolean) => void;
}

const StageVideoLayer: React.FC<VideoSlotProps> = ({
  videoData,
  directStreamUrl = '',
  active,
  shouldPlay,
  isLyricsSlot,
  coverSrc,
  trackTitle,
  onFrameReady,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const shouldPlayRef = useRef(shouldPlay);
  shouldPlayRef.current = shouldPlay;
  const activeRef = useRef(active);
  activeRef.current = active;
  const isSeekingRef = useRef(false);
  const lastSyncRef = useRef(0);

  const [fallbackToEmbed, setFallbackToEmbed] = useState(false);
  const [slotReady, setSlotReady] = useState(false);

  const streamUrl = isLyricsSlot
    ? videoData?.streamUrl || ''
    : directStreamUrl || videoData?.streamUrl || '';
  const videoId = videoData?.videoId || '';
  const mode: 'stream' | 'embed' | 'none' =
    streamUrl && !fallbackToEmbed ? 'stream' : videoId ? 'embed' : 'none';

  useEffect(() => {
    setFallbackToEmbed(false);
    setSlotReady(false);
    onFrameReady(false);
  }, [streamUrl, videoId, onFrameReady]);

  useEffect(() => {
    if (active) {
      onFrameReady(slotReady);
    }
  }, [active, slotReady, onFrameReady]);

  // Keep YouTube IFrame layer alive once mounted for this videoId (no destroy/reload across Video/Cover/Lyrics switches)
  useEffect(() => {
    if (mode !== 'embed' || !videoId) return;

    let cancelled = false;
    ytReadyRef.current = false;
    setSlotReady(false);

    const hostEl = ytHostRef.current;
    if (!hostEl) return;

    const mountNode = document.createElement('div');
    mountNode.style.cssText = 'width:100%;height:100%;';
    hostEl.innerHTML = '';
    hostEl.appendChild(mountNode);

    void loadYouTubeIframeAPI()
      .then((YT) => {
        if (cancelled) return;
        const startSec = Math.max(0, Math.floor(audioEngine.getCurrentTime()));
        const player = new YT.Player(mountNode, {
          width: '100%',
          height: '100%',
          videoId,
          playerVars: {
            autoplay: activeRef.current && shouldPlayRef.current ? 1 : 0,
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
                const liveTarget = Math.max(0, audioEngine.getCurrentTime());
                if (liveTarget > 1.5) {
                  evt.target.seekTo(liveTarget, true);
                }
                lastSyncRef.current = liveTarget;
                if (activeRef.current && shouldPlayRef.current) {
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
                setSlotReady(true);
                if (activeRef.current) onFrameReady(true);
              }
            },
            onError: () => {
              if (cancelled) return;
              ytReadyRef.current = false;
              setSlotReady(false);
              if (activeRef.current) onFrameReady(false);
            },
          },
        });
        ytPlayerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) {
          setSlotReady(false);
          if (activeRef.current) onFrameReady(false);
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
  }, [mode, videoId, onFrameReady]);

  // Play/pause + instant resync when becoming active or toggling play/pause
  useEffect(() => {
    if (mode === 'embed') {
      const player = ytPlayerRef.current;
      if (!ytReadyRef.current || !player) return;
      try {
        player.mute();
        if (active && shouldPlay) {
          const target = Math.max(0, audioEngine.getCurrentTime());
          const cur = player.getCurrentTime();
          if (Number.isFinite(cur) && Math.abs(target - cur) > 1.5) {
            player.seekTo(target, true);
          }
          lastSyncRef.current = target;
          player.playVideo();
        } else {
          player.pauseVideo();
        }
      } catch {
        // ignore busy player
      }
    } else if (mode === 'stream') {
      const v = videoRef.current;
      if (!v) return;
      if (active && shouldPlay) {
        const target = Math.max(0, audioEngine.getCurrentTime());
        if (v.readyState >= 1 && Math.abs(target - v.currentTime) > 1.5) {
          try {
            v.currentTime = target;
          } catch {
            // ignore
          }
        }
        v.play().catch(() => {});
      } else {
        v.playbackRate = 1.0;
        v.pause();
      }
    }
  }, [active, shouldPlay, mode]);

  // 200ms drift/seek sync only while this layer is actively visible & playing
  useEffect(() => {
    if (!active) return;

    const timer = window.setInterval(() => {
      const liveTime = audioEngine.getCurrentTime();
      if (mode === 'embed') {
        const player = ytPlayerRef.current;
        if (!ytReadyRef.current || !player) return;
        try {
          const cur = player.getCurrentTime();
          if (Number.isFinite(cur) && Math.abs(liveTime - cur) > 1.8) {
            player.seekTo(liveTime, true);
            lastSyncRef.current = liveTime;
          }
        } catch {
          // ignore
        }
      } else if (mode === 'stream') {
        const v = videoRef.current;
        if (!v || v.readyState < 1 || isSeekingRef.current || v.seeking) return;
        const targetSec =
          Number.isFinite(v.duration) && v.duration > 0
            ? Math.min(Math.max(0, liveTime), Math.max(0, v.duration - 0.15))
            : Math.max(0, liveTime);
        const drift = targetSec - v.currentTime;
        if (Math.abs(drift) > 1.8) {
          try {
            isSeekingRef.current = true;
            v.playbackRate = 1.0;
            v.currentTime = targetSec;
            if (!v.seeking) isSeekingRef.current = false;
          } catch {
            isSeekingRef.current = false;
          }
        } else if (shouldPlay && !v.paused && Math.abs(drift) > 0.05) {
          v.playbackRate = Math.max(0.75, Math.min(1.25, 1 + drift * 0.45));
        } else if (v.playbackRate !== 1) {
          v.playbackRate = 1.0;
        }
      }
    }, 200);

    return () => {
      window.clearInterval(timer);
      isSeekingRef.current = false;
      if (videoRef.current && videoRef.current.playbackRate !== 1) {
        videoRef.current.playbackRate = 1.0;
      }
    };
  }, [active, shouldPlay, mode]);

  if (mode === 'none') return null;

  return (
    <div
      aria-hidden={!active}
      className={`absolute inset-0 transition-opacity duration-300 ${
        active ? 'opacity-100 z-[2]' : 'opacity-0 pointer-events-none z-0'
      }`}
    >
      {mode === 'stream' && (
        <video
          key={streamUrl}
          ref={videoRef}
          src={streamUrl}
          poster={coverSrc}
          muted
          playsInline
          preload="auto"
          loop={false}
          onLoadedMetadata={() => {
            const v = videoRef.current;
            if (!v) return;
            setSlotReady(true);
            if (activeRef.current) onFrameReady(true);
            const live = audioEngine.getCurrentTime();
            if (Math.abs(v.currentTime - live) > 0.65) {
              try {
                v.currentTime = live;
              } catch {
                // ignore
              }
            }
            if (activeRef.current && shouldPlayRef.current) {
              v.play().catch(() => {});
            }
          }}
          onCanPlay={() => {
            setSlotReady(true);
            if (activeRef.current) onFrameReady(true);
          }}
          onSeeking={() => {
            isSeekingRef.current = true;
          }}
          onSeeked={() => {
            isSeekingRef.current = false;
          }}
          onError={() => {
            isSeekingRef.current = false;
            if (videoId) {
              setFallbackToEmbed(true);
            } else {
              setSlotReady(false);
              if (activeRef.current) onFrameReady(false);
            }
          }}
          className={`w-full h-full ${isLyricsSlot ? 'object-contain' : 'object-cover'} ${
            slotReady ? 'opacity-100' : 'opacity-0'
          } transition-opacity duration-500`}
        />
      )}

      {mode === 'embed' && (
        <div
          ref={ytHostRef}
          title={`${trackTitle} ${isLyricsSlot ? 'Lyrics Video' : 'Official Video'}`}
          className={`w-full h-full pointer-events-none transition-opacity duration-500 ${
            isLyricsSlot ? 'bg-black' : ''
          } ${slotReady ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </div>
  );
};

export const MusicVideoStage: React.FC<MusicVideoStageProps> = ({
  track,
  isPlaying,
  visualMode,
  compact = false,
  blendRightEdge = false,
  pausedByParent = false,
}) => {
  const seqRef = useRef(0);

  const [officialVideo, setOfficialVideo] = useState<ResolvedVideoData | null>(() =>
    getCachedMusicVideo(track.id, 'official') ?? null
  );
  const [lyricVideo, setLyricVideo] = useState<ResolvedVideoData | null>(() =>
    getCachedMusicVideo(track.id, 'lyric') ?? null
  );
  const [isLoadingVideos, setIsLoadingVideos] = useState(false);
  const [activeLayerReady, setActiveLayerReady] = useState(false);

  const coverSrc = track.cover || FALLBACK_COVER;
  const directStreamUrl = track.videoUrl?.trim() || '';
  const shouldPlay = isPlaying && !pausedByParent;
  const isVideoMode = visualMode === 'video' || visualMode === 'lyrics';
  const isLyricsVideoMode = visualMode === 'lyrics';

  // Load Cover + Official Video + Lyrics Video together per track so switching between them is 0ms instant
  useEffect(() => {
    const reqSeq = ++seqRef.current;
    setActiveLayerReady(false);

    if (track.cover && typeof window !== 'undefined') {
      const img = new Image();
      img.src = track.cover;
    }

    const cachedOfficial = getCachedMusicVideo(track.id, 'official');
    const cachedLyric = getCachedMusicVideo(track.id, 'lyric');

    if (directStreamUrl) {
      setOfficialVideo(null);
    } else if (cachedOfficial !== undefined) {
      setOfficialVideo(cachedOfficial);
    } else {
      setOfficialVideo(null);
    }

    if (cachedLyric !== undefined) {
      setLyricVideo(cachedLyric);
    } else {
      setLyricVideo(null);
    }

    const needOfficial = !directStreamUrl && cachedOfficial === undefined;
    const needLyric = cachedLyric === undefined;

    if (!needOfficial && !needLyric) {
      setIsLoadingVideos(false);
      return;
    }

    setIsLoadingVideos(true);
    const controller = new AbortController();

    Promise.all([
      needOfficial
        ? fetchOrReuseMusicVideo(track, 'official', controller.signal)
        : Promise.resolve(cachedOfficial ?? null),
      needLyric
        ? fetchOrReuseMusicVideo(track, 'lyric', controller.signal)
        : Promise.resolve(cachedLyric ?? null),
    ])
      .then(([off, lyr]) => {
        if (seqRef.current !== reqSeq || controller.signal.aborted) return;
        if (!directStreamUrl) setOfficialVideo(off);
        setLyricVideo(lyr);
        setIsLoadingVideos(false);
      })
      .catch(() => {
        if (seqRef.current !== reqSeq || controller.signal.aborted) return;
        setIsLoadingVideos(false);
      });

    return () => {
      controller.abort();
    };
  }, [track.id, track.title, track.artist, track.cover, directStreamUrl]);

  const handleCoverError = (e: React.SyntheticEvent<HTMLImageElement>) => {
    if (!e.currentTarget.src.endsWith(FALLBACK_COVER)) {
      e.currentTarget.src = FALLBACK_COVER;
    }
  };

  const hasOfficial = Boolean(directStreamUrl || officialVideo?.streamUrl || officialVideo?.videoId);
  const hasLyric = Boolean(lyricVideo?.streamUrl || lyricVideo?.videoId);
  const sameVideoId =
    !directStreamUrl &&
    Boolean(officialVideo?.videoId) &&
    officialVideo?.videoId === lyricVideo?.videoId;

  const noVideoFound =
    isVideoMode &&
    !isLoadingVideos &&
    ((visualMode === 'video' && !hasOfficial) || (visualMode === 'lyrics' && !hasLyric));

  const showKenBurnsBackdrop = isVideoMode && (!activeLayerReady || noVideoFound);

  return (
    <div className="relative w-full h-full overflow-hidden select-none bg-[#0a0a0f]">
      {/* Blurred ambient cover backdrop behind video/loading */}
      {isVideoMode && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 overflow-hidden transition-opacity duration-500 ${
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

      {/* Pre-mounted Official Video Layer (stays warm even when toggling Cover or Lyrics) */}
      <StageVideoLayer
        videoData={officialVideo}
        directStreamUrl={directStreamUrl}
        active={!pausedByParent && (visualMode === 'video' || (sameVideoId && visualMode === 'lyrics'))}
        shouldPlay={shouldPlay}
        isLyricsSlot={Boolean(sameVideoId && visualMode === 'lyrics')}
        coverSrc={coverSrc}
        trackTitle={track.title}
        onFrameReady={setActiveLayerReady}
      />

      {/* Pre-mounted Lyrics Video Layer (when distinct from Official Video) */}
      {!sameVideoId && (
        <StageVideoLayer
          videoData={lyricVideo}
          active={!pausedByParent && visualMode === 'lyrics'}
          shouldPlay={shouldPlay}
          isLyricsSlot
          coverSrc={coverSrc}
          trackTitle={track.title}
          onFrameReady={setActiveLayerReady}
        />
      )}

      {/* Always-mounted Cover Art Layer for instant 0ms Video/Cover/Lyrics switching */}
      <img
        src={coverSrc}
        alt={track.title}
        onError={handleCoverError}
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
          visualMode === 'art' ? 'opacity-100 z-[3]' : 'opacity-0 pointer-events-none z-0'
        }`}
      />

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
        className={`pointer-events-none absolute inset-0 z-[4] bg-gradient-to-t ${
          isLyricsVideoMode
            ? 'from-black/30 via-transparent to-black/15'
            : 'from-black/75 via-transparent to-black/35'
        }`}
      />
      {!blendRightEdge && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[4]"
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
