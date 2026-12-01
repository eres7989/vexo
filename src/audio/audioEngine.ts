import { loadYouTubeIframeAPI, type YTPlayerInstance } from '../lib/youtubeApi';

export interface AudioEngineHandlers {
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onLoadedMetadata?: (duration: number) => void;
  onEnded?: () => void;
  onError?: () => void;
  onPlaying?: () => void;
  onPause?: () => void;
}

interface YtPendingLoad {
  seq: number;
  videoId: string;
  altVideoId?: string;
  triedAlt: boolean;
  timerId: number;
  resolve: () => void;
  reject: (err: Error) => void;
}

class AudioEngine {
  private audio: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));
  private corsConnected = false;

  private handlers: AudioEngineHandlers = {};
  private activeBackend: 'html' | 'yt' = 'html';
  private activeSource = false;
  private currentUrl = '';
  private targetVolume = 0.9;
  private loadSeq = 0;

  private ytPlayer: YTPlayerInstance | null = null;
  private ytContainer: HTMLDivElement | null = null;
  private ytTimerId: number | null = null;
  private ytLastDur = 0;
  private ytMetadataSent = false;
  private ytVideoId = '';
  private ytPlaying = false;
  private ytLastLoadStartedAt = 0;
  private ytPendingLoad: YtPendingLoad | null = null;
  private ytResolveCache = new Map<
    string,
    { data: { mode: 'stream'; url: string } | { mode: 'yt_iframe'; videoId: string }; expiresAt: number }
  >();
  private ytResolveInFlight = new Map<
    string,
    Promise<{ mode: 'stream'; url: string } | { mode: 'yt_iframe'; videoId: string } | null>
  >();

  constructor() {
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.setAttribute('playsinline', '');
    (this.audio as unknown as { webkitPlaysInline?: boolean }).webkitPlaysInline = true;
    if (typeof document !== 'undefined') {
      this.audio.style.display = 'none';
      const attach = () => {
        if (!this.audio.isConnected && document.body) {
          document.body.appendChild(this.audio);
        }
      };
      if (document.body) attach();
      else document.addEventListener('DOMContentLoaded', attach, { once: true });
    }

    this.audio.ontimeupdate = () => {
      if (this.activeBackend !== 'html') return;
      this.handlers.onTimeUpdate?.(this.audio.currentTime || 0, this.audio.duration || 0);
    };
    this.audio.onloadedmetadata = () => {
      if (this.activeBackend !== 'html') return;
      this.handlers.onLoadedMetadata?.(this.audio.duration || 0);
    };
    this.audio.onended = () => {
      if (this.activeBackend !== 'html') return;
      this.handlers.onEnded?.();
    };
    this.audio.onerror = () => {
      if (this.activeBackend !== 'html') return;
      this.handlers.onError?.();
    };
    this.audio.onplaying = () => {
      if (this.activeBackend !== 'html') return;
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
      this.handlers.onPlaying?.();
    };
    this.audio.onpause = () => {
      if (this.activeBackend !== 'html') return;
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
      this.handlers.onPause?.();
    };
  }

  setHandlers(handlers: AudioEngineHandlers) {
    this.handlers = handlers;
  }

  getElement(): HTMLAudioElement {
    return this.audio;
  }

  hasActiveSource(): boolean {
    if (!this.activeSource) return false;
    if (this.activeBackend === 'yt') {
      return Boolean(this.ytVideoId && this.ytPlayer);
    }
    return Boolean(this.audio.src && !this.audio.error);
  }

  isPaused(): boolean {
    if (this.activeBackend === 'yt') {
      return !this.ytPlaying;
    }
    return this.audio.paused;
  }

  getCurrentTime(): number {
    if (this.activeBackend === 'yt' && this.ytPlayer) {
      try {
        const t = this.ytPlayer.getCurrentTime();
        return Number.isFinite(t) && t >= 0 ? t : 0;
      } catch {
        return 0;
      }
    }
    return Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
  }

  getDuration(): number {
    if (this.activeBackend === 'yt' && this.ytPlayer) {
      try {
        const d = this.ytPlayer.getDuration();
        return Number.isFinite(d) && d > 0 ? d : this.ytLastDur;
      } catch {
        return this.ytLastDur;
      }
    }
    return Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
  }

  private clearYtTimer() {
    if (this.ytTimerId !== null) {
      window.clearInterval(this.ytTimerId);
      this.ytTimerId = null;
    }
  }

  private settlePendingYtLoad(err?: Error) {
    const pending = this.ytPendingLoad;
    if (!pending) return;
    window.clearTimeout(pending.timerId);
    this.ytPendingLoad = null;
    if (err) pending.reject(err);
    else pending.resolve();
  }

  private stopYouTubeBackend() {
    this.clearYtTimer();
    this.ytPlaying = false;
    this.ytMetadataSent = false;
    this.ytLastDur = 0;
    this.ytVideoId = '';
    this.settlePendingYtLoad();
    if (this.ytPlayer) {
      try {
        this.ytPlayer.pauseVideo();
      } catch {
        // ignore if player not ready
      }
    }
  }

  private isMobileDevice(): boolean {
    if (typeof navigator === 'undefined') return false;
    return (
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
      (navigator.maxTouchPoints > 1 && typeof window !== 'undefined' && window.innerWidth <= 1024)
    );
  }

  private ensureAnalyser() {
    if (this.analyser || this.corsConnected || this.isMobileDevice()) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
      this.sourceNode = this.ctx.createMediaElementSource(this.audio);
      this.sourceNode.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.corsConnected = true;
    } catch {
      // Fallback safely if media element already bound or CORS blocks Web Audio
    }
  }

  private async loadHtmlAudio(url: string, allowCors: boolean, seq: number): Promise<void> {
    this.stopYouTubeBackend();
    this.activeBackend = 'html';
    this.activeSource = true;
    this.currentUrl = url;

    this.audio.pause();
    const useCors = allowCors && !this.isMobileDevice();
    if (useCors && !this.corsConnected) {
      this.audio.crossOrigin = 'anonymous';
    } else if (!useCors && !this.corsConnected) {
      this.audio.removeAttribute('crossorigin');
    }
    this.audio.src = url;
    this.audio.volume = this.targetVolume;
    this.audio.load();

    if (useCors) {
      this.ensureAnalyser();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }

    let timeoutId: number | undefined;
    try {
      await Promise.race([
        this.audio.play(),
        new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(() => {
            reject(new Error('Audio stream load timeout'));
          }, 14000);
        }),
      ]);
      if (seq !== this.loadSeq) return;
    } catch (err) {
      if (this.audio.src === url && this.audio.readyState < 2) {
        this.audio.pause();
        this.audio.removeAttribute('src');
        this.audio.load();
      }
      throw err;
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    }
  }

  private startYtTicker() {
    this.clearYtTimer();
    this.ytTimerId = window.setInterval(() => {
      if (this.activeBackend !== 'yt' || !this.ytPlayer) return;
      try {
        const cur = this.ytPlayer.getCurrentTime() || 0;
        const dur = this.ytPlayer.getDuration() || 0;
        if (dur > 0 && (!this.ytMetadataSent || Math.abs(dur - this.ytLastDur) >= 1)) {
          this.ytLastDur = dur;
          this.ytMetadataSent = true;
          this.handlers.onLoadedMetadata?.(dur);
        }
        if (this.ytPlaying || cur > 0) {
          this.handlers.onTimeUpdate?.(cur, dur || this.ytLastDur);
        }
      } catch {
        // player might still be booting
      }
    }, 250);
  }

  private handleYtReady(player: YTPlayerInstance, YT: Awaited<ReturnType<typeof loadYouTubeIframeAPI>>) {
    if (this.activeBackend !== 'yt') return;
    try {
      player.unMute();
      player.setVolume(Math.round(this.targetVolume * 100));
      player.playVideo();
      const capturedSeq = this.loadSeq;
      window.setTimeout(() => {
        if (this.activeBackend !== 'yt' || this.ytPendingLoad?.seq !== capturedSeq) return;
        try {
          const st = player.getPlayerState();
          if (st === YT.PlayerState.PLAYING || st === YT.PlayerState.BUFFERING) {
            this.settlePendingYtLoad();
          }
        } catch {
          // ignore
        }
      }, 2200);
    } catch {
      this.settlePendingYtLoad(new Error('Failed to start YouTube player'));
    }
  }

  private handleYtStateChange(state: number, YT: Awaited<ReturnType<typeof loadYouTubeIframeAPI>>) {
    if (this.activeBackend !== 'yt') return;

    if (state === YT.PlayerState.PLAYING) {
      this.ytPlaying = true;
      try {
        this.ytPlayer?.unMute();
        this.ytPlayer?.setVolume(Math.round(this.targetVolume * 100));
        const dur = this.ytPlayer?.getDuration() || 0;
        if (dur > 0 && !this.ytMetadataSent) {
          this.ytLastDur = dur;
          this.ytMetadataSent = true;
          this.handlers.onLoadedMetadata?.(dur);
        }
      } catch {
        // ignore
      }
      this.startYtTicker();
      this.settlePendingYtLoad();
      this.handlers.onPlaying?.();
    } else if (state === YT.PlayerState.PAUSED) {
      // Ignore transient pause state fired while swapping videos
      if (this.ytPendingLoad && Date.now() - this.ytLastLoadStartedAt < 2000) {
        return;
      }
      this.ytPlaying = false;
      this.handlers.onPause?.();
    } else if (state === YT.PlayerState.ENDED) {
      // Ignore stale ENDED events immediately following a track switch
      if (this.ytPendingLoad || Date.now() - this.ytLastLoadStartedAt < 2500) {
        return;
      }
      this.ytPlaying = false;
      this.handlers.onEnded?.();
    } else if (state === YT.PlayerState.CUED) {
      try {
        this.ytPlayer?.playVideo();
      } catch {
        // ignore
      }
    }
  }

  private handleYtError() {
    if (this.activeBackend !== 'yt') return;

    const pending = this.ytPendingLoad;
    if (
      pending &&
      pending.altVideoId &&
      !pending.triedAlt &&
      pending.altVideoId !== pending.videoId &&
      this.ytPlayer
    ) {
      pending.triedAlt = true;
      pending.videoId = pending.altVideoId;
      this.ytVideoId = pending.altVideoId;
      this.ytLastLoadStartedAt = Date.now();
      try {
        this.ytPlayer.unMute();
        this.ytPlayer.setVolume(Math.round(this.targetVolume * 100));
        this.ytPlayer.loadVideoById(pending.altVideoId, 0);
        return;
      } catch {
        // fall through to reject
      }
    }

    this.ytPlaying = false;
    if (pending) {
      this.settlePendingYtLoad(new Error('YouTube playback error'));
      return;
    }
    this.handlers.onError?.();
  }

  private async loadYouTubeAudio(videoId: string, seq: number, altVideoId?: string): Promise<void> {
    this.audio.pause();
    if (this.audio.src) {
      this.audio.removeAttribute('src');
      this.audio.load();
    }

    this.clearYtTimer();
    this.activeBackend = 'yt';
    this.activeSource = true;
    this.currentUrl = `/api/music/yt-stream?id=${encodeURIComponent(videoId)}`;
    this.ytVideoId = videoId;
    this.ytPlaying = false;
    this.ytMetadataSent = false;
    this.ytLastDur = 0;

    const YT = await loadYouTubeIframeAPI();
    if (seq !== this.loadSeq) return;

    if (!this.ytContainer && typeof document !== 'undefined') {
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText =
        'position:fixed;left:-9999px;top:0;width:240px;height:135px;opacity:0.001;pointer-events:none;overflow:hidden;z-index:-1;';
      const inner = document.createElement('div');
      inner.id = 'vexo-yt-audio-host';
      host.appendChild(inner);
      document.body.appendChild(host);
      this.ytContainer = inner;
    }

    this.settlePendingYtLoad();

    await new Promise<void>((resolve, reject) => {
      const timerId = window.setTimeout(() => {
        if (this.ytPendingLoad?.seq === seq) {
          this.settlePendingYtLoad(new Error('YouTube audio playback timeout'));
        }
      }, 12000);

      this.ytLastLoadStartedAt = Date.now();
      this.ytPendingLoad = {
        seq,
        videoId,
        altVideoId,
        triedAlt: false,
        timerId,
        resolve,
        reject,
      };

      if (this.ytPlayer) {
        try {
          this.ytPlayer.unMute();
          this.ytPlayer.setVolume(Math.round(this.targetVolume * 100));
          this.ytPlayer.loadVideoById(videoId, 0);
          return;
        } catch {
          try {
            this.ytPlayer.destroy();
          } catch {
            // ignore
          }
          this.ytPlayer = null;
        }
      }

      if (!this.ytContainer) {
        this.settlePendingYtLoad(new Error('Missing YouTube audio container'));
        return;
      }

      this.ytPlayer = new YT.Player(this.ytContainer, {
        width: 240,
        height: 135,
        videoId,
        playerVars: {
          autoplay: 1,
          controls: 0,
          rel: 0,
          playsinline: 1,
          enablejsapi: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: (evt) => this.handleYtReady(evt.target, YT),
          onStateChange: (evt) => this.handleYtStateChange(evt.data, YT),
          onError: () => this.handleYtError(),
        },
      });
    });
  }

  private async resolveYtTarget(
    videoId: string
  ): Promise<{ mode: 'stream'; url: string } | { mode: 'yt_iframe'; videoId: string } | null> {
    const cached = this.ytResolveCache.get(videoId);
    if (cached && cached.expiresAt > Date.now()) {
      this.ytResolveCache.delete(videoId);
      this.ytResolveCache.set(videoId, cached);
      return cached.data;
    }

    const pending = this.ytResolveInFlight.get(videoId);
    if (pending) return pending;

    const req = (async () => {
      try {
        const res = await fetch(`/api/music/yt-resolve?id=${encodeURIComponent(videoId)}`);
        if (!res.ok) return null;
        const data = (await res.json()) as
          | { mode: 'stream'; url: string }
          | { mode: 'yt_iframe'; videoId: string };
        if (this.ytResolveCache.size >= 150) {
          const oldest = this.ytResolveCache.keys().next().value;
          if (oldest !== undefined) this.ytResolveCache.delete(oldest);
        }
        this.ytResolveCache.set(videoId, { data, expiresAt: Date.now() + 25 * 60 * 1000 });
        return data;
      } catch {
        return null;
      } finally {
        this.ytResolveInFlight.delete(videoId);
      }
    })();

    this.ytResolveInFlight.set(videoId, req);
    return req;
  }

  prefetchAudio(url: string) {
    if (!url || typeof window === 'undefined') return;
    void loadYouTubeIframeAPI().catch(() => {});
    const ytMatch = /^\/api\/music\/yt-stream\?id=([^&]+)/i.exec(url);
    if (ytMatch?.[1]) {
      const videoId = decodeURIComponent(ytMatch[1]).replace(/^yt-/, '').trim();
      void this.resolveYtTarget(videoId);
    }
  }

  async loadAndPlay(url: string, allowCors: boolean, altYtVideoId?: string): Promise<void> {
    const seq = ++this.loadSeq;
    const ytMatch = /^\/api\/music\/yt-stream\?id=([^&]+)/i.exec(url);

    if (ytMatch?.[1]) {
      const videoId = decodeURIComponent(ytMatch[1]).replace(/^yt-/, '').trim();
      const data = await this.resolveYtTarget(videoId);
      if (seq !== this.loadSeq) return;
      if (data?.mode === 'stream' && data.url) {
        await this.loadHtmlAudio(data.url, data.url.startsWith('/') || allowCors, seq);
        return;
      }
      if (data?.mode === 'yt_iframe' && data.videoId) {
        await this.loadYouTubeAudio(data.videoId, seq, altYtVideoId);
        return;
      }
      await this.loadYouTubeAudio(videoId, seq, altYtVideoId);
      return;
    }

    await this.loadHtmlAudio(url, allowCors, seq);
  }

  async togglePlay(playing: boolean): Promise<void> {
    if (this.activeBackend === 'yt' && this.ytPlayer) {
      if (playing) {
        this.ytPlayer.unMute();
        this.ytPlayer.setVolume(Math.round(this.targetVolume * 100));
        this.ytPlayer.playVideo();
        this.ytPlaying = true;
      } else {
        this.ytPlayer.pauseVideo();
        this.ytPlaying = false;
      }
      return;
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    if (playing) {
      try {
        await this.audio.play();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        throw err;
      }
    } else {
      this.audio.pause();
    }
  }

  seek(time: number) {
    if (!Number.isFinite(time)) return;
    const target = Math.max(0, time);
    if (this.activeBackend === 'yt' && this.ytPlayer) {
      try {
        this.ytPlayer.seekTo(target, true);
        this.handlers.onTimeUpdate?.(target, this.getDuration());
      } catch {
        // ignore seek before ready
      }
      return;
    }
    this.audio.currentTime = target;
  }

  setVolume(vol: number) {
    const clamped = Math.min(1, Math.max(0, vol));
    this.targetVolume = clamped;
    this.audio.volume = clamped;
    if (this.ytPlayer) {
      try {
        this.ytPlayer.setVolume(Math.round(clamped * 100));
      } catch {
        // ignore if player not ready
      }
    }
  }

  getCurrentUrl(): string {
    return this.currentUrl;
  }

  getSpectrum(bars = 32, isPlaying = false, time = 0): number[] {
    if (this.activeBackend === 'html' && this.analyser && this.corsConnected) {
      this.analyser.getByteFrequencyData(this.freqData);
      let sum = 0;
      for (let i = 0; i < this.freqData.length; i++) sum += this.freqData[i];
      if (sum > 20) {
        const out: number[] = [];
        const step = Math.max(1, Math.floor(this.freqData.length / bars));
        for (let i = 0; i < bars; i++) {
          const val = this.freqData[Math.min(this.freqData.length - 1, i * step)] / 255;
          out.push(Math.max(0.08, val));
        }
        return out;
      }
    }

    // Smooth reactive waveform fallback for YT IFrame or remote streams without CORS headers
    const out: number[] = [];
    for (let i = 0; i < bars; i++) {
      if (!isPlaying) {
        out.push(0.12 + 0.04 * Math.sin(i * 0.7));
      } else {
        const wave1 = Math.sin(time * 5.2 + i * 0.45);
        const wave2 = Math.cos(time * 3.1 - i * 0.28);
        const centerBoost = 1 - Math.abs(i - bars / 2) / (bars * 0.75);
        const val = 0.25 + 0.55 * Math.abs(wave1 * 0.6 + wave2 * 0.4) * (0.65 + 0.45 * centerBoost);
        out.push(Math.min(1, Math.max(0.1, val)));
      }
    }
    return out;
  }
}

export const audioEngine = new AudioEngine();
