import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlignLeft, AlignRight, Sparkles } from 'lucide-react';
import { audioEngine } from '../../audio/audioEngine';
import type { LyricLine, LyricStyle } from '../../types/media';

export interface KineticLyricsViewProps {
  parsedLyrics: LyricLine[];
  plainLyrics?: string;
  currentTime: number;
  isPlaying: boolean;
  onSeek: (sec: number) => void;
  accentColor: string;
  secondaryColor?: string;
  lyricStyle: LyricStyle;
  onChangeLyricStyle: (s: LyricStyle) => void;
  trackId: string;
  align?: 'left' | 'right';
  onChangeAlign?: (align: 'left' | 'right') => void;
  theaterMode?: boolean;
}

interface WordToken {
  text: string;
  isSpace: boolean;
  start: number;
  end: number;
  emphasis: boolean;
  wordIndex: number;
}

interface TimedLyricLine {
  time: number;
  end: number;
  text: string;
  tokens: WordToken[];
  wordTokens: WordToken[];
}

const LYRIC_STYLE_OPTIONS: Array<{ id: LyricStyle; label: string }> = [
  { id: 'kinetic', label: 'Kinetic' },
  { id: 'neon', label: 'Neon' },
  { id: 'typewriter', label: 'Typewriter' },
  { id: 'classic', label: 'Classic' },
];

function colorWithAlpha(color: string, alpha: number): string {
  const trimmed = color.trim();
  const clamped = Math.min(1, Math.max(0, alpha));
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    const full =
      hex.length === 3
        ? hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2]
        : hex.slice(0, 6);
    if (full.length === 6) {
      const r = parseInt(full.slice(0, 2), 16);
      const g = parseInt(full.slice(2, 4), 16);
      const b = parseInt(full.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return `rgba(${r}, ${g}, ${b}, ${clamped})`;
      }
    }
  }
  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${clamped})`;
  }
  return color;
}

function buildTimedLines(parsedLyrics: LyricLine[]): TimedLyricLine[] {
  return parsedLyrics.map((line, i) => {
    const nextLine = parsedLyrics[i + 1];
    const start = line.time;
    const end = nextLine
      ? Math.min(line.time + 8, Math.max(line.time + 0.9, nextLine.time))
      : line.time + 3.5;

    const rawParts = line.text.split(/(\s+)/).filter((part) => part.length > 0);
    const wordParts = rawParts.filter((part) => !/^\s+$/.test(part));

    const weights = wordParts.map((w) => Math.max(2, w.length));
    const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
    const span = Math.max(0.4, end - start);

    // Pick up to 3 expressive emphasis words per line for Verci editorial serif contrast
    let emphasisCount = 0;
    let longestIdx = -1;
    let longestLen = 0;
    wordParts.forEach((w, idx) => {
      const cleanLen = w.replace(/[^a-zA-Z0-9]/g, '').length;
      if (cleanLen > longestLen) {
        longestLen = cleanLen;
        longestIdx = idx;
      }
    });

    let weightCursor = 0;
    let wordIdx = 0;
    const wordTokens: WordToken[] = [];
    const tokens: WordToken[] = rawParts.map((part) => {
      const isSpace = /^\s+$/.test(part);
      if (isSpace) {
        return {
          text: part,
          isSpace: true,
          start,
          end,
          emphasis: false,
          wordIndex: -1,
        };
      }

      const currentWordIdx = wordIdx;
      const wWeight = weights[currentWordIdx] ?? 2;
      const wStart = start + (span * weightCursor) / totalWeight;
      weightCursor += wWeight;
      const wEnd = start + (span * weightCursor) / totalWeight;
      wordIdx++;

      const cleanLen = part.replace(/[^a-zA-Z0-9]/g, '').length;
      const hasPunctuation = /[!?]$/.test(part);
      const isLongOrHighlighted = cleanLen >= 6 || hasPunctuation || currentWordIdx === longestIdx;
      const emphasis = isLongOrHighlighted && emphasisCount < 3 && (wordParts.length >= 2 || cleanLen >= 5);
      if (emphasis) emphasisCount++;

      const wordToken: WordToken = {
        text: part,
        isSpace: false,
        start: wStart,
        end: wEnd,
        emphasis,
        wordIndex: currentWordIdx,
      };
      wordTokens.push(wordToken);
      return wordToken;
    });

    return {
      time: start,
      end,
      text: line.text,
      tokens,
      wordTokens,
    };
  });
}

function applyActiveLineWordStyles(
  line: TimedLyricLine,
  wordEls: HTMLElement[],
  caretEls: HTMLElement[],
  t: number,
  lyricStyle: LyricStyle,
  accentColor: string,
  secondaryColor: string | undefined,
  reducedMotion: boolean
): void {
  const accentSoft = colorWithAlpha(accentColor, 0.4);
  const secondaryGlow = secondaryColor || accentColor;

  let activeWordIdx = -1;
  for (let i = 0; i < line.wordTokens.length; i++) {
    const token = line.wordTokens[i];
    if (t >= token.start) {
      activeWordIdx = token.wordIndex;
    }

    const el = wordEls[i];
    if (!el) continue;

    const duration = Math.max(0.08, token.end - token.start);
    const progress = Math.min(1, Math.max(0, (t - token.start) / duration));
    const isSung = t >= token.start && t < token.end;
    const isWordPast = t >= token.end;

    if (lyricStyle === 'kinetic') {
      if (reducedMotion) {
        el.style.transform = '';
      } else {
        const lift = isSung ? -2 - Math.sin(progress * Math.PI) * 1.5 : 0;
        const scale = isSung ? 1.08 : isWordPast ? 1.0 : 0.985;
        el.style.transform = `translate3d(0, ${lift.toFixed(2)}px, 0) scale(${scale})`;
      }
      el.style.color = isSung
        ? token.emphasis
          ? accentColor
          : '#fff9ec'
        : isWordPast
        ? 'rgba(255, 255, 255, 0.95)'
        : 'rgba(255, 255, 255, 0.35)';
      el.style.textShadow = isSung
        ? `0 2px 14px ${accentColor}, 0 4px 18px rgba(0, 0, 0, 0.55)`
        : isWordPast
        ? '0 2px 10px rgba(255, 255, 255, 0.16)'
        : 'none';
    } else if (lyricStyle === 'neon') {
      const glowScale = !reducedMotion && isSung ? 1.06 : 1;
      const pulseGlow = isSung
        ? reducedMotion
          ? 18
          : 18 + Math.sin(progress * Math.PI) * 12
        : 0;
      el.style.transform = glowScale === 1 ? '' : `scale(${glowScale})`;
      el.style.color = isSung
        ? '#ffffff'
        : isWordPast
        ? 'rgba(255, 255, 255, 0.92)'
        : 'rgba(255, 255, 255, 0.30)';
      el.style.textShadow = isSung
        ? `0 0 8px rgba(255,255,255,0.95), 0 0 ${Math.round(pulseGlow)}px ${accentColor}, 0 0 ${Math.round(
            pulseGlow * 1.75
          )}px ${secondaryGlow}`
        : isWordPast
        ? `0 0 10px ${accentSoft}`
        : 'none';
    } else if (lyricStyle === 'typewriter') {
      const revealed = isSung || isWordPast;
      el.style.transform = '';
      el.style.color = revealed ? '#ffffff' : 'rgba(255, 255, 255, 0.22)';
      el.style.textShadow = isSung ? `0 0 12px ${accentColor}` : 'none';
    } else {
      // classic
      el.style.transform = '';
      el.style.color = isSung
        ? '#ffffff'
        : isWordPast
        ? 'rgba(255, 255, 255, 0.95)'
        : 'rgba(255, 255, 255, 0.45)';
      el.style.textShadow = isSung
        ? `0 2px 16px rgba(255,255,255,0.45), 0 0 14px ${accentSoft}`
        : isWordPast
        ? '0 2px 12px rgba(255,255,255,0.2)'
        : 'none';
    }
  }

  if (lyricStyle === 'typewriter') {
    for (let i = 0; i < caretEls.length; i++) {
      const caretEl = caretEls[i];
      const caretIdx = Number(caretEl.dataset.caretIdx);
      caretEl.style.display = caretIdx === activeWordIdx ? 'inline-block' : 'none';
    }
  }
}

interface LyricLineRowProps {
  line: TimedLyricLine;
  lineIndex: number;
  isActive: boolean;
  isPast: boolean;
  distanceBucket: number;
  lyricStyle: LyricStyle;
  accentColor: string;
  align: 'left' | 'right';
  theaterMode: boolean;
  onSeek: (sec: number) => void;
  registerLineRef: (index: number, el: HTMLButtonElement | null) => void;
}

const LyricLineRow = memo<LyricLineRowProps>(
  ({
    line,
    lineIndex,
    isActive,
    isPast,
    distanceBucket,
    lyricStyle,
    accentColor,
    align,
    theaterMode,
    onSeek,
    registerLineRef,
  }) => {
    const handleRef = useCallback(
      (el: HTMLButtonElement | null) => {
        registerLineRef(lineIndex, el);
      },
      [registerLineRef, lineIndex]
    );

    const alignClass = align === 'right' ? 'text-right origin-right' : 'text-left origin-left';

    const inactiveStyleClass = (() => {
      if (theaterMode) {
        if (lyricStyle === 'typewriter') {
          return isPast
            ? 'font-mono tracking-tight text-[19px] xl:text-[22px] font-medium text-white/60 hover:text-white/90 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]'
            : 'font-mono tracking-tight text-[18px] xl:text-[20px] font-medium text-white/30 hover:text-white/65 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]';
        }
        if (lyricStyle === 'classic') {
          return distanceBucket === 1
            ? 'text-[20px] xl:text-[23px] font-bold text-white/65 blur-[0.35px] hover:blur-0 hover:text-white/95 drop-shadow-[0_2px_12px_rgba(0,0,0,0.5)]'
            : 'text-[18px] xl:text-[20px] font-semibold text-white/34 blur-[0.95px] hover:blur-0 hover:text-white/70 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]';
        }
        return distanceBucket === 1
          ? 'text-[20px] xl:text-[23px] font-bold text-white/65 hover:text-white/95 drop-shadow-[0_2px_12px_rgba(0,0,0,0.5)]'
          : 'text-[18px] xl:text-[20px] font-semibold text-white/34 hover:text-white/70 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]';
      }

      if (lyricStyle === 'typewriter') {
        return isPast
          ? 'font-mono tracking-tight text-[17px] sm:text-[18px] font-medium text-white/50 hover:text-white/80'
          : 'font-mono tracking-tight text-[17px] sm:text-[18px] font-medium text-white/22 hover:text-white/55';
      }
      if (lyricStyle === 'neon') {
        return distanceBucket === 1
          ? 'text-[20px] sm:text-[21px] font-bold text-white/55 hover:text-white/85'
          : 'text-[18px] sm:text-[19px] font-semibold text-white/28 hover:text-white/60';
      }
      if (lyricStyle === 'kinetic') {
        return distanceBucket === 1
          ? 'text-[21px] sm:text-[22px] font-bold text-white/55 hover:text-white/85'
          : 'text-[18px] sm:text-[19px] font-semibold text-white/28 hover:text-white/60';
      }
      // classic
      return distanceBucket === 1
        ? 'text-[21px] font-bold text-white/55 blur-[0.4px] hover:blur-0 hover:text-white/85'
        : 'text-[19px] font-semibold text-white/28 blur-[1.1px] hover:blur-0 hover:text-white/60';
    })();

    const activeLineSizeClass = theaterMode
      ? lyricStyle === 'typewriter'
        ? 'font-mono tracking-tight text-[26px] sm:text-[30px] xl:text-[34px] font-semibold leading-snug drop-shadow-[0_4px_18px_rgba(0,0,0,0.55)]'
        : 'text-[28px] sm:text-[32px] xl:text-[36px] font-extrabold leading-[1.2] tracking-tight drop-shadow-[0_4px_18px_rgba(0,0,0,0.55)]'
      : lyricStyle === 'typewriter'
      ? 'font-mono tracking-tight text-[22px] sm:text-[25px] font-semibold leading-snug'
      : lyricStyle === 'kinetic'
      ? 'text-[26px] sm:text-[30px] font-extrabold leading-[1.22] tracking-tight'
      : lyricStyle === 'neon'
      ? 'text-[25px] sm:text-[29px] font-extrabold leading-[1.24]'
      : 'text-[26px] sm:text-[28px] font-extrabold leading-[1.24]';

    if (!isActive) {
      return (
        <button
          ref={handleRef}
          type="button"
          onClick={() => onSeek(line.time)}
          className={`block w-full ${alignClass} transition-all duration-300 cursor-pointer ${inactiveStyleClass}`}
        >
          {line.text}
        </button>
      );
    }

    return (
      <button
        ref={handleRef}
        type="button"
        onClick={() => onSeek(line.time)}
        aria-current="true"
        className={`block w-full ${alignClass} transition-all duration-300 cursor-pointer py-1 ${activeLineSizeClass}`}
      >
        {lyricStyle === 'typewriter' && (
          <span
            aria-hidden="true"
            data-caret-idx="-1"
            className="w-[2.5px] h-[1.05em] align-middle mr-1 rounded-full lyric-caret-blink"
            style={{
              display: 'none',
              backgroundColor: accentColor,
              boxShadow: `0 0 10px ${accentColor}, 0 0 18px ${accentColor}`,
            }}
          />
        )}

        {line.tokens.map((token, idx) => {
          if (token.isSpace) {
            return <span key={`sp-${idx}`}>{token.text}</span>;
          }

          return (
            <React.Fragment key={`w-${idx}`}>
              <span
                data-word-idx={token.wordIndex}
                className={`inline-block will-change-transform ${
                  lyricStyle === 'kinetic' && token.emphasis
                    ? 'font-serif italic font-bold tracking-normal'
                    : ''
                } ${
                  lyricStyle === 'typewriter'
                    ? 'transition-colors duration-100 text-white/22'
                    : lyricStyle === 'neon'
                    ? 'transition-[transform,color,text-shadow] duration-150 ease-out text-white/30'
                    : lyricStyle === 'kinetic'
                    ? 'transition-[transform,color,text-shadow] duration-200 ease-out text-white/35'
                    : 'transition-all duration-200 text-white/45'
                }`}
              >
                {token.text}
              </span>
              {lyricStyle === 'typewriter' && (
                <span
                  aria-hidden="true"
                  data-caret-idx={token.wordIndex}
                  className="w-[2.5px] h-[1.02em] align-middle ml-0.5 rounded-full lyric-caret-blink"
                  style={{
                    display: 'none',
                    backgroundColor: accentColor,
                    boxShadow: `0 0 10px ${accentColor}, 0 0 18px ${accentColor}`,
                  }}
                />
              )}
            </React.Fragment>
          );
        })}
      </button>
    );
  }
);

LyricLineRow.displayName = 'LyricLineRow';

export const KineticLyricsView: React.FC<KineticLyricsViewProps> = ({
  parsedLyrics,
  plainLyrics,
  currentTime,
  isPlaying,
  onSeek,
  accentColor,
  secondaryColor,
  lyricStyle,
  onChangeLyricStyle,
  trackId,
  align = 'left',
  onChangeAlign,
  theaterMode = false,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeWordElsRef = useRef<HTMLElement[]>([]);
  const activeCaretElsRef = useRef<HTMLElement[]>([]);
  const currentTimeRef = useRef<number>(currentTime);
  currentTimeRef.current = currentTime;

  const [syncOffsetSec, setSyncOffsetSec] = useState<number>(0);
  const syncOffsetRef = useRef<number>(syncOffsetSec);
  syncOffsetRef.current = syncOffsetSec;

  const [liveTime, setLiveTime] = useState<number>(() => {
    const el = audioEngine.getElement();
    return el.src && !el.paused && Number.isFinite(el.currentTime) ? el.currentTime : currentTime;
  });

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

  // Reset per-track sync nudge and track clock cleanly when track changes (avoid reading old audio el.currentTime before src swap)
  useEffect(() => {
    setSyncOffsetSec(0);
    setLiveTime(currentTimeRef.current);
  }, [trackId]);

  // High-frequency 60ms poll from audio element while playing for <60ms line transitions
  useEffect(() => {
    const readAudioTime = () => {
      const el = audioEngine.getElement();
      if (el.src && !el.paused && Number.isFinite(el.currentTime)) {
        return el.currentTime;
      }
      return currentTimeRef.current;
    };

    if (!isPlaying) {
      setLiveTime(currentTimeRef.current);
      return;
    }

    const intervalId = window.setInterval(() => {
      const next = readAudioTime();
      setLiveTime((prev) => (Math.abs(prev - next) > 0.005 ? next : prev));
    }, 60);

    return () => window.clearInterval(intervalId);
  }, [isPlaying, trackId]);

  // Fall back to currentTime prop immediately when paused, unloaded, or scrubbed
  useEffect(() => {
    const el = audioEngine.getElement();
    if (!isPlaying || !el.src || el.paused) {
      setLiveTime(currentTime);
    }
  }, [currentTime, isPlaying]);

  const effectiveTime = Math.max(0, liveTime + syncOffsetSec);

  const nudgeSync = useCallback((delta: number) => {
    setSyncOffsetSec((prev) => Math.round((prev + delta) * 10) / 10);
  }, []);

  const resetSync = useCallback(() => {
    setSyncOffsetSec(0);
  }, []);

  const handleSeekLine = useCallback(
    (lineTime: number) => {
      const targetAudioTime = Math.max(0, lineTime - syncOffsetRef.current);
      setLiveTime(targetAudioTime);
      onSeek(targetAudioTime);
    },
    [onSeek]
  );

  const registerLineRef = useCallback((index: number, el: HTMLButtonElement | null) => {
    lineRefs.current[index] = el;
  }, []);

  const timedLines = useMemo(() => buildTimedLines(parsedLyrics), [parsedLyrics]);

  const activeLyricIdx = useMemo(() => {
    if (timedLines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < timedLines.length; i++) {
      if (timedLines[i].time <= effectiveTime + 0.15) {
        idx = i;
      }
    }
    return idx;
  }, [timedLines, effectiveTime]);

  // Cache active line's word and caret DOM elements whenever the active row or style changes
  useEffect(() => {
    if (activeLyricIdx < 0) {
      activeWordElsRef.current = [];
      activeCaretElsRef.current = [];
      return;
    }
    const activeRowEl = lineRefs.current[activeLyricIdx];
    if (!activeRowEl) {
      activeWordElsRef.current = [];
      activeCaretElsRef.current = [];
      return;
    }
    activeWordElsRef.current = Array.from(
      activeRowEl.querySelectorAll<HTMLElement>('[data-word-idx]')
    );
    activeCaretElsRef.current = Array.from(
      activeRowEl.querySelectorAll<HTMLElement>('[data-caret-idx]')
    );
  }, [activeLyricIdx, lyricStyle, trackId, timedLines]);

  // Sync static word styles immediately on pause, seek, style switch, nudge, or reduced motion
  useEffect(() => {
    if (activeLyricIdx < 0) return;
    const line = timedLines[activeLyricIdx];
    if (!line) return;
    applyActiveLineWordStyles(
      line,
      activeWordElsRef.current,
      activeCaretElsRef.current,
      effectiveTime,
      lyricStyle,
      accentColor,
      secondaryColor,
      reducedMotion
    );
  }, [activeLyricIdx, timedLines, effectiveTime, lyricStyle, accentColor, secondaryColor, reducedMotion]);

  // 60fps direct DOM word highlighting via requestAnimationFrame (zero React re-renders per frame)
  useEffect(() => {
    if (!isPlaying || reducedMotion || timedLines.length === 0 || activeLyricIdx < 0) return;
    const line = timedLines[activeLyricIdx];
    if (!line) return;

    let rafId = 0;

    const tick = () => {
      const el = audioEngine.getElement();
      const rawT =
        el.src && !el.paused && Number.isFinite(el.currentTime)
          ? el.currentTime
          : currentTimeRef.current;
      const t = Math.max(0, rawT + syncOffsetRef.current);

      applyActiveLineWordStyles(
        line,
        activeWordElsRef.current,
        activeCaretElsRef.current,
        t,
        lyricStyle,
        accentColor,
        secondaryColor,
        false
      );

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, reducedMotion, timedLines, activeLyricIdx, lyricStyle, accentColor, secondaryColor, trackId]);

  // Auto-scroll active line cleanly to center on line or track change
  useEffect(() => {
    const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';

    if (activeLyricIdx < 0) {
      scrollContainerRef.current?.scrollTo({ top: 0, behavior });
      return;
    }

    const activeEl = lineRefs.current[activeLyricIdx];
    if (activeEl) {
      activeEl.scrollIntoView({ behavior, block: 'center' });
    }
  }, [activeLyricIdx, trackId, reducedMotion]);

  const normalizedOffset = Math.abs(syncOffsetSec) < 0.05 ? 0 : syncOffsetSec;
  const formattedOffset = `${normalizedOffset >= 0 ? '+' : '-'}${Math.abs(normalizedOffset).toFixed(1)}s`;

  return (
    <div className="h-full min-h-0 flex flex-col">
      {/* Compact Liquid Glass Verci Style Preset Bar (top right inside lyrics stage) */}
      <div className="flex items-center justify-end gap-2 flex-wrap pb-2 shrink-0">
        {onChangeAlign && (
          <div
            role="group"
            aria-label="Lyric alignment"
            className="inline-flex items-center gap-1 sm:gap-0.5 liquid-glass rounded-full p-1"
          >
            <button
              type="button"
              aria-label="Align lyrics left"
              aria-pressed={align === 'left'}
              onClick={() => onChangeAlign('left')}
              className={`min-h-[36px] sm:min-h-0 px-3 sm:px-0 sm:w-7 sm:h-6 rounded-full flex items-center justify-center transition cursor-pointer ${
                align === 'left'
                  ? 'bg-white text-black shadow-sm'
                  : 'text-white/70 hover:text-white hover:bg-white/10'
              }`}
            >
              <AlignLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Align lyrics right"
              aria-pressed={align === 'right'}
              onClick={() => onChangeAlign('right')}
              className={`min-h-[36px] sm:min-h-0 px-3 sm:px-0 sm:w-7 sm:h-6 rounded-full flex items-center justify-center transition cursor-pointer ${
                align === 'right'
                  ? 'bg-white text-black shadow-sm'
                  : 'text-white/70 hover:text-white hover:bg-white/10'
              }`}
            >
              <AlignRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div
          role="group"
          aria-label="Lyrics sync nudge"
          className="inline-flex items-center gap-0.5 liquid-glass rounded-full p-1 max-w-full"
        >
          <button
            type="button"
            aria-label="Delay lyrics by 0.5 seconds"
            title="Delay lyrics (-0.5s)"
            onClick={() => nudgeSync(-0.5)}
            className="min-h-[36px] sm:min-h-0 px-3 sm:px-2 py-1 rounded-full text-[11px] font-semibold tabular-nums text-white/75 hover:text-white hover:bg-white/10 transition cursor-pointer whitespace-nowrap"
          >
            -0.5s
          </button>
          <span className="h-3 w-px bg-white/15" aria-hidden="true" />
          <button
            type="button"
            aria-label={`Reset lyrics sync offset (currently ${formattedOffset})`}
            title="Click to reset sync offset"
            onClick={resetSync}
            disabled={normalizedOffset === 0}
            className={`min-h-[36px] sm:min-h-0 px-3 sm:px-2 py-1 rounded-full text-[11px] font-semibold tabular-nums transition whitespace-nowrap ${
              normalizedOffset !== 0
                ? 'bg-white/15 text-white hover:bg-white/25 cursor-pointer'
                : 'text-white/70 cursor-default'
            }`}
          >
            Sync {formattedOffset}
          </button>
          <span className="h-3 w-px bg-white/15" aria-hidden="true" />
          <button
            type="button"
            aria-label="Advance lyrics by 0.5 seconds"
            title="Advance lyrics (+0.5s)"
            onClick={() => nudgeSync(0.5)}
            className="min-h-[36px] sm:min-h-0 px-3 sm:px-2 py-1 rounded-full text-[11px] font-semibold tabular-nums text-white/75 hover:text-white hover:bg-white/10 transition cursor-pointer whitespace-nowrap"
          >
            +0.5s
          </button>
        </div>

        <div
          role="group"
          aria-label="Lyric animation style"
          className="inline-flex items-center gap-1 liquid-glass rounded-full p-1 max-w-full overflow-x-auto no-scrollbar"
        >
          <span className="hidden sm:inline-flex items-center gap-1 pl-2 pr-1 text-[10px] font-semibold uppercase tracking-wider text-white/55">
            <Sparkles className="w-3 h-3" />
          </span>
          {LYRIC_STYLE_OPTIONS.map((option) => {
            const active = lyricStyle === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeLyricStyle(option.id)}
                className={`min-h-[36px] sm:min-h-0 px-3 sm:px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer shrink-0 ${
                  active
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/75 hover:text-white hover:bg-white/10'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Lyrics Body */}
      <div
        ref={scrollContainerRef}
        className={`flex-1 min-h-0 flex flex-col justify-start overflow-y-auto no-scrollbar px-1 py-4 ${
          theaterMode ? 'space-y-5' : 'space-y-4'
        }`}
      >
        {timedLines.length > 0 ? (
          <>
            {activeLyricIdx === -1 && (
              <div className={`flex ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
                <div
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full liquid-glass border border-white/15 text-[11px] font-medium tracking-wide text-white/75"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full animate-pulse"
                    style={{ backgroundColor: accentColor }}
                  />
                  <span>Intro • Waiting for vocals...</span>
                </div>
              </div>
            )}
            {timedLines.map((line, i) => {
              const isActive = i === activeLyricIdx;
              const isPast = activeLyricIdx > -1 && i < activeLyricIdx;
              const distanceBucket = activeLyricIdx > -1 ? Math.min(2, Math.abs(i - activeLyricIdx)) : 2;
              return (
                <LyricLineRow
                  key={`${trackId}-${line.time}-${i}`}
                  line={line}
                  lineIndex={i}
                  isActive={isActive}
                  isPast={isPast}
                  distanceBucket={distanceBucket}
                  lyricStyle={lyricStyle}
                  accentColor={accentColor}
                  align={align}
                  theaterMode={theaterMode}
                  onSeek={handleSeekLine}
                  registerLineRef={registerLineRef}
                />
              );
            })}
          </>
        ) : plainLyrics ? (
          <div
            className={`space-y-3 font-semibold text-white/90 whitespace-pre-line leading-relaxed ${
              theaterMode ? 'text-xl xl:text-2xl' : 'text-lg'
            } ${align === 'right' ? 'text-right' : 'text-left'}`}
          >
            {plainLyrics}
          </div>
        ) : (
          <div className="text-center space-y-3 my-auto">
            <p className="text-xl font-bold text-white/85">Live Lyrics Ready</p>
            <p className="text-sm text-white/60 max-w-md mx-auto">
              Synced lyrics load automatically from LRCLIB when available, or switch to Video / Lyrics / Queue.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
