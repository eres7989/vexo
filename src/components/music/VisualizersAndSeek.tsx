import React, { useEffect, useRef } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import type { SeekBarStyle, VisualizerStyle } from '../../types/media';

export const AudioVisualizerCanvas: React.FC<{
  styleMode: VisualizerStyle;
  isPlaying: boolean;
  accentColor?: string;
}> = ({ styleMode, isPlaying, accentColor = '#ffffff' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    const render = (ts: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const t = ts / 1000;
      const bars = styleMode === 'halo' ? 40 : 32;
      const spectrum = audioEngine.getSpectrum(bars, isPlaying, t);

      if (styleMode === 'bars') {
        const gap = 4;
        const barW = Math.max(3, (w - gap * (bars - 1)) / bars);
        for (let i = 0; i < bars; i++) {
          const val = spectrum[i];
          const bh = Math.max(6, val * (h * 0.86));
          const x = i * (barW + gap);
          const y = h - bh;
          ctx.fillStyle = `rgba(255, 255, 255, ${0.28 + val * 0.68})`;
          ctx.beginPath();
          ctx.roundRect(x, y, barW, bh, 999);
          ctx.fill();
        }
      } else if (styleMode === 'halo') {
        const cx = w / 2;
        const cy = h / 2;
        const baseR = Math.min(w, h) * 0.27;
        for (let i = 0; i < bars; i++) {
          const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
          const val = spectrum[i];
          const r1 = baseR;
          const r2 = baseR + val * (Math.min(w, h) * 0.18);
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(255,255,255,0.85)' : accentColor;
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
          ctx.lineTo(cx + Math.cos(angle) * r2, cy + Math.sin(angle) * r2);
          ctx.stroke();
        }
      } else {
        // Fluid wave
        for (let layer = 0; layer < 2; layer++) {
          ctx.beginPath();
          ctx.moveTo(0, h / 2);
          for (let i = 0; i < bars; i++) {
            const x = (i / (bars - 1)) * w;
            const amp = spectrum[i] * (h * 0.36);
            const y = h / 2 + Math.sin(i * 0.55 + t * (3.2 + layer) + layer * 1.4) * amp;
            ctx.lineTo(x, y);
          }
          ctx.strokeStyle = layer === 0 ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.38)';
          ctx.lineWidth = layer === 0 ? 3 : 2;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [styleMode, isPlaying, accentColor]);

  return <canvas ref={canvasRef} className="w-full h-full" />;
};

// 3 Seek Bar Styles from Music Pro screenshot
export const GlassSeekBar: React.FC<{
  styleMode: SeekBarStyle;
  currentTime: number;
  duration: number;
  onSeek: (sec: number) => void;
}> = ({ styleMode, currentTime, duration, onSeek }) => {
  const safeDuration = Math.max(1, duration || 1);
  const pct = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100));
  const draggingRef = useRef(false);

  const seekFromClientX = (el: HTMLDivElement, clientX: number) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    seekFromClientX(e.currentTarget, e.clientX);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported
    }
    seekFromClientX(e.currentTarget, e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekFromClientX(e.currentTarget, e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  if (styleMode === 'waveform') {
    const waveBars = 42;
    return (
      <div
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="slider"
        aria-label="Seek audio waveform"
        aria-valuenow={Math.round(currentTime)}
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        className="w-full h-11 min-h-[44px] flex items-center justify-between gap-[3px] cursor-pointer py-2 touch-none select-none"
      >
        {Array.from({ length: waveBars }, (_, i) => {
          const barPct = (i / (waveBars - 1)) * 100;
          const active = barPct <= pct;
          const h = 25 + Math.abs(Math.sin(i * 0.72) * 55 + Math.cos(i * 0.35) * 20);
          return (
            <span
              key={i}
              className={`flex-1 rounded-full transition-colors duration-150 ${
                active ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]' : 'bg-white/28'
              }`}
              style={{ height: `${Math.min(100, Math.max(22, h))}%` }}
            />
          );
        })}
      </div>
    );
  }

  if (styleMode === 'glow') {
    return (
      <div
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="slider"
        aria-label="Seek glow bar"
        aria-valuenow={Math.round(currentTime)}
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        className="w-full min-h-[44px] flex items-center py-3 cursor-pointer group touch-none select-none"
      >
        <div className="relative w-full h-1.5 rounded-full bg-white/22 overflow-visible">
          <div
            className="h-full rounded-full bg-white shadow-[0_0_16px_rgba(255,255,255,0.9)] transition-[width] duration-100"
            style={{ width: `${pct}%` }}
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-[0_0_14px_#fff] scale-90 group-hover:scale-110 transition-transform"
            style={{ left: `${pct}%` }}
          />
        </div>
      </div>
    );
  }

  // Default: Liquid Glass thick pill scrubber (SQUARE & Music Pro style)
  return (
    <div
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      role="slider"
      aria-label="Seek liquid bar"
      aria-valuenow={Math.round(currentTime)}
      aria-valuemin={0}
      aria-valuemax={Math.round(safeDuration)}
      className="w-full min-h-[44px] flex items-center py-2 cursor-pointer group touch-none select-none"
    >
      <div className="relative w-full h-2.5 rounded-full bg-white/20 backdrop-blur-md border border-white/20 overflow-hidden shadow-inner">
        <div
          className="h-full rounded-full bg-gradient-to-r from-white/80 to-white shadow-[0_0_12px_rgba(255,255,255,0.55)] transition-[width] duration-100"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
};
