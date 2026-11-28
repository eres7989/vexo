import React from 'react';
import type { GlassFinish, Palette } from '../../types/media';

export function finishClass(finish: GlassFinish): string {
  switch (finish) {
    case 'clear':
      return 'finish-clear';
    case 'obsidian':
      return 'finish-obsidian';
    case 'sand':
      return 'finish-sand';
    default:
      return 'finish-adaptive';
  }
}

export const AdaptiveBackdrop: React.FC<{
  palette: Palette;
  finish: GlassFinish;
  coverUrl?: string;
}> = ({ palette, finish, coverUrl }) => {
  const isSand = finish === 'sand';
  const isObsidian = finish === 'obsidian';

  return (
    <div
      className="fixed inset-0 -z-10 overflow-hidden pointer-events-none select-none"
      style={{ transform: 'translateZ(0)', contain: 'strict' }}
    >
      {/* Base canvas */}
      <div
        className="absolute inset-0 transition-colors duration-700"
        style={{
          backgroundColor: isSand ? '#1b1610' : isObsidian ? '#09090c' : '#0b0b0f',
        }}
      />

      {/* Blurred artwork layer when adaptive */}
      {coverUrl && finish === 'adaptive' && (
        <img
          src={coverUrl}
          alt=""
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover opacity-30 blur-2xl scale-110 transition-opacity duration-700"
        />
      )}

      {/* Dynamic mesh aura blobs (radial-gradient already feathers softly without 150px GPU blur) */}
      <div
        className="absolute -top-24 -left-24 lg:-top-32 lg:-left-32 w-[72vw] h-[72vw] max-w-[680px] max-h-[680px] lg:max-w-none lg:max-h-none lg:w-[58vw] lg:h-[58vw] rounded-full opacity-55 animate-mesh"
        style={{
          background: isSand
            ? 'radial-gradient(circle, rgba(212, 184, 142, 0.42) 0%, transparent 68%)'
            : isObsidian
            ? 'radial-gradient(circle, rgba(42,42,52,0.45) 0%, transparent 68%)'
            : `radial-gradient(circle, ${palette.primary} 0%, transparent 68%)`,
        }}
      />
      <div
        className="absolute -bottom-28 -right-20 lg:-bottom-36 lg:-right-28 w-[75vw] h-[75vw] max-w-[700px] max-h-[700px] lg:max-w-none lg:max-h-none lg:w-[58vw] lg:h-[58vw] rounded-full opacity-50 animate-mesh"
        style={{
          animationDelay: '-5s',
          background: isSand
            ? 'radial-gradient(circle, rgba(148, 118, 82, 0.38) 0%, transparent 70%)'
            : isObsidian
            ? 'radial-gradient(circle, rgba(26,26,34,0.55) 0%, transparent 70%)'
            : `radial-gradient(circle, ${palette.secondary} 0%, transparent 70%)`,
        }}
      />

      {/* Subtle film vignette */}
      <div
        className="absolute inset-0"
        style={{
          background: isSand
            ? 'linear-gradient(180deg, rgba(22,18,13,0.32) 0%, rgba(16,13,9,0.78) 100%)'
            : 'linear-gradient(180deg, rgba(8,8,12,0.28) 0%, rgba(8,8,12,0.72) 100%)',
        }}
      />
    </div>
  );
};

export const GlassPillButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; variant?: 'glass' | 'solid' }
> = ({ children, className = '', active = false, variant = 'glass', ...rest }) => {
  const base =
    variant === 'solid'
      ? 'bg-white text-black font-semibold shadow-lg hover:bg-white/90'
      : active
      ? 'liquid-pill bg-white/25 text-white'
      : 'liquid-pill text-white/90 hover:bg-white/15';

  return (
    <button
      {...rest}
      className={`inline-flex items-center justify-center gap-2 rounded-full transition-all duration-200 cursor-pointer select-none ${base} ${className}`}
    >
      {children}
    </button>
  );
};

export const LiveMiniWaveform: React.FC<{ isPlaying: boolean }> = ({ isPlaying }) => {
  const heights = [0.45, 0.9, 0.65, 1, 0.55, 0.8];
  return (
    <div className="flex items-center gap-[2.5px] h-4 px-1" aria-hidden="true">
      {heights.map((h, i) => (
        <span
          key={i}
          className="w-[2.5px] rounded-full bg-white/85 transition-all"
          style={{
            height: isPlaying ? `${Math.round(h * 14)}px` : '4px',
            animation: isPlaying ? `pulse 0.85s ease-in-out ${i * 0.11}s infinite alternate` : 'none',
          }}
        />
      ))}
    </div>
  );
};
