import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { audioEngine } from '../../audio/audioEngine';
import type { GlassFinish, Palette } from '../../types/media';

type RgbTuple = [number, number, number];

interface ResolvedEdgeColors {
  primary: RgbTuple;
  secondary: RgbTuple;
  accent: RgbTuple;
}

function clampByte(n: number): number {
  return Math.min(255, Math.max(0, Math.round(n)));
}

function parseCssColor(color: string, fallback: RgbTuple): RgbTuple {
  if (!color) return fallback;
  const trimmed = color.trim();

  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return [r, g, b];
      }
    } else if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return [r, g, b];
      }
    }
  }

  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgbMatch) {
    return [
      clampByte(parseFloat(rgbMatch[1])),
      clampByte(parseFloat(rgbMatch[2])),
      clampByte(parseFloat(rgbMatch[3])),
    ];
  }

  return fallback;
}

function mixRgb(a: RgbTuple, b: RgbTuple, weightB: number): RgbTuple {
  const wA = 1 - weightB;
  return [
    clampByte(a[0] * wA + b[0] * weightB),
    clampByte(a[1] * wA + b[1] * weightB),
    clampByte(a[2] * wA + b[2] * weightB),
  ];
}

function toRgba(rgb: RgbTuple, alpha: number): string {
  const clamped = Math.min(1, Math.max(0, alpha));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamped.toFixed(3)})`;
}

function resolveEdgeColors(palette: Palette, finish: GlassFinish): ResolvedEdgeColors {
  const basePrimary = parseCssColor(palette.primary, [124, 29, 36]);
  const baseSecondary = parseCssColor(palette.secondary, [23, 35, 71]);
  const baseAccent = parseCssColor(palette.accent, [248, 113, 113]);

  if (finish === 'sand') {
    const sandGold: RgbTuple = [232, 198, 138];
    const sandAmber: RgbTuple = [178, 132, 76];
    const sandCream: RgbTuple = [250, 228, 186];
    return {
      primary: mixRgb(basePrimary, sandAmber, 0.72),
      secondary: mixRgb(baseSecondary, sandGold, 0.68),
      accent: mixRgb(baseAccent, sandCream, 0.76),
    };
  }

  if (finish === 'clear') {
    const iceTint: RgbTuple = [236, 244, 255];
    return {
      primary: mixRgb(basePrimary, iceTint, 0.14),
      secondary: mixRgb(baseSecondary, iceTint, 0.18),
      accent: mixRgb(baseAccent, iceTint, 0.25),
    };
  }

  return {
    primary: basePrimary,
    secondary: baseSecondary,
    accent: baseAccent,
  };
}

/**
 * Lumn-inspired audio-reactive ambient screen-edge lighting overlay.
 * Updates DOM style properties directly inside requestAnimationFrame to remain 60fps without React re-renders.
 */
export const AmbientEdgeGlow: React.FC = () => {
  const edgeGlowEnabled = useAppStore((s) => s.edgeGlowEnabled);
  const isPlaying = useAppStore((s) => s.isPlaying);
  const activePalette = useAppStore((s) => s.activePalette);
  const glassFinish = useAppStore((s) => s.glassFinish);
  const playerOpen = useAppStore((s) => s.playerOpen);

  const borderLayerRef = useRef<HTMLDivElement | null>(null);
  const topCornerBloomRef = useRef<HTMLDivElement | null>(null);
  const bottomCornerBloomRef = useRef<HTMLDivElement | null>(null);

  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const edgeColors = useMemo(
    () => resolveEdgeColors(activePalette, glassFinish),
    [activePalette, glassFinish]
  );

  useEffect(() => {
    if (!edgeGlowEnabled) return;

    const applyVisualFrame = (bassEnergy: number, midEnergy: number, playing: boolean) => {
      const borderEl = borderLayerRef.current;
      const topEl = topCornerBloomRef.current;
      const bottomEl = bottomCornerBloomRef.current;
      if (!borderEl) return;

      const stageBoost = playerOpen ? 1.24 : 1.0;
      const activeFactor = playing ? 1.0 : 0.45;
      const glowPx = Math.round((20 + bassEnergy * 48 * activeFactor) * stageBoost);
      const outerGlowPx = Math.round((46 + midEnergy * 84 * activeFactor) * stageBoost);

      const hairlineAlpha = Math.min(
        0.58,
        (playing ? 0.22 + bassEnergy * 0.28 : 0.14 + bassEnergy * 0.12) * stageBoost
      );
      const accentAlpha = Math.min(
        0.52,
        (playing ? 0.16 + bassEnergy * 0.28 : 0.10 + bassEnergy * 0.08) * stageBoost
      );
      const primaryAlpha = Math.min(
        0.48,
        (playing ? 0.18 + midEnergy * 0.24 : 0.11 + midEnergy * 0.08) * stageBoost
      );
      const secondaryAlpha = Math.min(
        0.42,
        (playing ? 0.14 + midEnergy * 0.22 : 0.09 + midEnergy * 0.07) * stageBoost
      );

      borderEl.style.borderColor = toRgba(edgeColors.accent, hairlineAlpha * 0.72);
      borderEl.style.boxShadow = [
        `inset 0 0 0 1px ${toRgba(edgeColors.accent, hairlineAlpha * 0.5)}`,
        `inset 0 0 ${glowPx}px ${toRgba(edgeColors.accent, accentAlpha)}`,
        `inset 0 0 ${outerGlowPx}px ${toRgba(edgeColors.primary, primaryAlpha)}`,
        `inset 0 ${Math.round(glowPx * 0.28)}px ${Math.round(outerGlowPx * 1.15)}px ${toRgba(
          edgeColors.secondary,
          secondaryAlpha
        )}`,
      ].join(', ');

      if (topEl) {
        const topOpacity = Math.min(
          0.95,
          (playing ? 0.34 + bassEnergy * 0.5 : 0.2 + bassEnergy * 0.14) * stageBoost
        );
        topEl.style.opacity = topOpacity.toFixed(3);
      }

      if (bottomEl) {
        const bottomOpacity = Math.min(
          0.95,
          (playing ? 0.3 + midEnergy * 0.52 : 0.18 + midEnergy * 0.14) * stageBoost
        );
        bottomEl.style.opacity = bottomOpacity.toFixed(3);
      }
    };

    if (reducedMotion) {
      applyVisualFrame(0.32, 0.28, false);
      return;
    }

    let rafId = 0;
    let smoothBass = 0.2;
    let smoothMid = 0.18;

    const tick = (nowMs: number) => {
      const t = nowMs * 0.001;
      const spectrum = audioEngine.getSpectrum(24, isPlaying, t);

      let bassSum = 0;
      for (let i = 0; i < 6; i++) bassSum += spectrum[i] ?? 0;
      const rawBass = bassSum / 6;

      let midSum = 0;
      for (let i = 6; i < 16; i++) midSum += spectrum[i] ?? 0;
      const rawMid = midSum / 10;

      if (isPlaying) {
        smoothBass = smoothBass * 0.78 + rawBass * 0.22;
        smoothMid = smoothMid * 0.8 + rawMid * 0.2;
      } else {
        // Settle smoothly to a gentle breathing edge when paused
        const breathe = 0.22 + 0.12 * (0.5 + 0.5 * Math.sin(t * 1.35));
        smoothBass = smoothBass * 0.9 + breathe * 0.1;
        smoothMid = smoothMid * 0.9 + breathe * 0.1;
      }

      applyVisualFrame(smoothBass, smoothMid, isPlaying);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [edgeGlowEnabled, isPlaying, edgeColors, playerOpen, reducedMotion]);

  if (!edgeGlowEnabled) return null;

  return (
    <div
      className="fixed inset-0 pointer-events-none z-[60] overflow-hidden"
      aria-hidden="true"
    >
      {/* Top-left & top-right edge corner bloom */}
      <div
        ref={topCornerBloomRef}
        className="absolute inset-0"
        style={{
          opacity: 0.28,
          background: [
            `radial-gradient(52% 28% at 0% 0%, ${toRgba(edgeColors.accent, 0.26)} 0%, transparent 70%)`,
            `radial-gradient(52% 28% at 100% 0%, ${toRgba(edgeColors.primary, 0.24)} 0%, transparent 70%)`,
          ].join(', '),
        }}
      />

      {/* Bottom-left & bottom-right edge corner bloom */}
      <div
        ref={bottomCornerBloomRef}
        className="absolute inset-0"
        style={{
          opacity: 0.26,
          background: [
            `radial-gradient(54% 30% at 100% 100%, ${toRgba(edgeColors.accent, 0.24)} 0%, transparent 72%)`,
            `radial-gradient(54% 30% at 0% 100%, ${toRgba(edgeColors.secondary, 0.28)} 0%, transparent 72%)`,
          ].join(', '),
        }}
      />

      {/* Rounded viewport edge hairline + dynamic inset perimeter aura */}
      <div
        ref={borderLayerRef}
        className="absolute inset-0 rounded-[18px] sm:rounded-[26px] border"
        style={{
          borderColor: toRgba(edgeColors.accent, 0.22),
          boxShadow: `inset 0 0 28px ${toRgba(edgeColors.primary, 0.22)}`,
        }}
      />
    </div>
  );
};
