class AudioEngine {
  private audio: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));
  private corsConnected = false;

  constructor() {
    this.audio = new Audio();
    this.audio.preload = 'auto';
  }

  getElement(): HTMLAudioElement {
    return this.audio;
  }

  private ensureAnalyser() {
    if (this.analyser || this.corsConnected) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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

  async loadAndPlay(url: string, allowCors: boolean): Promise<void> {
    this.audio.pause();
    if (allowCors && !this.corsConnected) {
      this.audio.crossOrigin = 'anonymous';
    } else if (!allowCors && !this.corsConnected) {
      this.audio.removeAttribute('crossorigin');
    }
    this.audio.src = url;
    this.audio.load();

    if (allowCors) {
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

  async togglePlay(playing: boolean): Promise<void> {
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
    if (Number.isFinite(time)) {
      this.audio.currentTime = Math.max(0, time);
    }
  }

  setVolume(vol: number) {
    this.audio.volume = Math.min(1, Math.max(0, vol));
  }

  getSpectrum(bars = 32, isPlaying = false, time = 0): number[] {
    if (this.analyser && this.corsConnected) {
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

    // Smooth reactive waveform fallback when remote stream lacks CORS headers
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
