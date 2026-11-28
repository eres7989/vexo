import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ExternalLink, Loader2, Maximize2, RotateCcw } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

// Built-in playable HTML5 Canvas arcade mini-games (60fps, keyboard + touch)
const BuiltinArcadeCanvas: React.FC<{ slug: 'neon-pulse' | 'orbit-breaker' | 'cyber-snake' }> = ({ slug }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [score, setScore] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const inputRef = useRef({ left: false, right: false, up: false, down: false });

  useEffect(() => {
    setScore(0);
    setGameOver(false);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 360;
    const H = 440;
    canvas.width = W;
    canvas.height = H;

    let raf = 0;
    let dead = false;
    let pts = 0;

    // Key handlers
    const onKey = (e: KeyboardEvent, down: boolean) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
      }
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') inputRef.current.left = down;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') inputRef.current.right = down;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') inputRef.current.up = down;
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') inputRef.current.down = down;
    };
    const kd = (e: KeyboardEvent) => onKey(e, true);
    const ku = (e: KeyboardEvent) => onKey(e, false);
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);

    // State per game
    let px = W / 2;
    let py = H - 56;
    const obstacles: { x: number; y: number; w: number; h: number; speed: number }[] = [];

    // Orbit breaker state
    let bx = W / 2, by = H - 80, vx = 3.1, vy = -3.4;
    const bricks: { x: number; y: number; alive: boolean }[] = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 6; c++) {
        bricks.push({ x: 18 + c * 55, y: 42 + r * 26, alive: true });
      }
    }

    // Snake state
    const grid = 18;
    let snake = [{ x: 10, y: 12 }, { x: 9, y: 12 }, { x: 8, y: 12 }];
    let dir = { x: 1, y: 0 };
    let food = { x: 14, y: 8 };
    let lastTick = 0;

    let frame = 0;
    const loop = (ts: number) => {
      frame++;
      ctx.fillStyle = '#0a0b12';
      ctx.fillRect(0, 0, W, H);

      // Subtle glass grid
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      for (let x = 0; x < W; x += 36) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      }

      if (slug === 'neon-pulse') {
        if (inputRef.current.left) px -= 5.2;
        if (inputRef.current.right) px += 5.2;
        px = Math.max(20, Math.min(W - 20, px));

        if (frame % 28 === 0) {
          const w = 54 + Math.random() * 68;
          obstacles.push({
            x: Math.random() * (W - w),
            y: -20,
            w,
            h: 16,
            speed: 3 + Math.min(4, pts / 40),
          });
        }

        for (let i = obstacles.length - 1; i >= 0; i--) {
          const o = obstacles[i];
          o.y += o.speed;
          ctx.fillStyle = 'rgba(244, 63, 94, 0.85)';
          ctx.beginPath();
          ctx.roundRect(o.x, o.y, o.w, o.h, 8);
          ctx.fill();

          if (px + 13 > o.x && px - 13 < o.x + o.w && py + 13 > o.y && py - 13 < o.y + o.h) {
            dead = true;
          }
          if (o.y > H + 20) {
            obstacles.splice(i, 1);
            pts += 5;
            setScore(pts);
          }
        }

        // Player orb
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.arc(px, py, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      } else if (slug === 'orbit-breaker') {
        if (inputRef.current.left) px -= 6;
        if (inputRef.current.right) px += 6;
        px = Math.max(42, Math.min(W - 42, px));

        bx += vx;
        by += vy;
        if (bx < 8 || bx > W - 8) vx *= -1;
        if (by < 8) vy *= -1;

        // Paddle collision
        if (by + 8 >= H - 36 && by - 8 <= H - 24 && bx >= px - 44 && bx <= px + 44 && vy > 0) {
          vy = -Math.abs(vy);
          vx = ((bx - px) / 44) * 4.5;
        }
        if (by > H + 12) dead = true;

        // Bricks
        for (const b of bricks) {
          if (!b.alive) continue;
          ctx.fillStyle = 'rgba(255,255,255,0.22)';
          ctx.strokeStyle = 'rgba(255,255,255,0.45)';
          ctx.beginPath();
          ctx.roundRect(b.x, b.y, 48, 18, 6);
          ctx.fill();
          ctx.stroke();

          if (bx > b.x && bx < b.x + 48 && by > b.y && by < b.y + 18) {
            b.alive = false;
            vy *= -1;
            pts += 10;
            setScore(pts);
          }
        }

        // Paddle
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.roundRect(px - 42, H - 34, 84, 12, 999);
        ctx.fill();

        // Ball
        ctx.fillStyle = '#34d399';
        ctx.beginPath();
        ctx.arc(bx, by, 8, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Cyber Snake
        if (inputRef.current.left && dir.x !== 1) dir = { x: -1, y: 0 };
        if (inputRef.current.right && dir.x !== -1) dir = { x: 1, y: 0 };
        if (inputRef.current.up && dir.y !== 1) dir = { x: 0, y: -1 };
        if (inputRef.current.down && dir.y !== -1) dir = { x: 0, y: 1 };

        if (ts - lastTick > 105) {
          lastTick = ts;
          const head = { x: (snake[0].x + dir.x + 20) % 20, y: (snake[0].y + dir.y + 24) % 24 };
          if (snake.some((s) => s.x === head.x && s.y === head.y)) {
            dead = true;
          } else {
            snake = [head, ...snake];
            if (head.x === food.x && head.y === food.y) {
              pts += 10;
              setScore(pts);
              food = { x: Math.floor(Math.random() * 20), y: Math.floor(Math.random() * 24) };
            } else {
              snake.pop();
            }
          }
        }

        ctx.fillStyle = '#f43f5e';
        ctx.beginPath();
        ctx.arc(food.x * grid + grid / 2, food.y * grid + grid / 2, 7, 0, Math.PI * 2);
        ctx.fill();

        snake.forEach((s, i) => {
          ctx.fillStyle = i === 0 ? '#ffffff' : 'rgba(56,189,248,0.78)';
          ctx.beginPath();
          ctx.roundRect(s.x * grid + 2, s.y * grid + 2, grid - 4, grid - 4, 5);
          ctx.fill();
        });
      }

      if (dead) {
        setGameOver(true);
        return;
      }
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
    };
  }, [slug, runKey]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-2">
        <span className="text-sm font-bold">Score: {score}</span>
        <button
          type="button"
          onClick={() => setRunKey((k) => k + 1)}
          className="liquid-pill px-3 py-1 text-xs font-semibold flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Restart
        </button>
      </div>

      <div className="relative rounded-[24px] overflow-hidden border border-white/20 bg-black flex justify-center">
        <canvas ref={canvasRef} className="w-full max-w-[360px] aspect-[9/11]" />
        {gameOver && (
          <div className="absolute inset-0 bg-black/75 backdrop-blur-md flex flex-col items-center justify-center gap-3">
            <p className="text-2xl font-extrabold">Game Over</p>
            <p className="text-sm text-white/75">Final Score: {score}</p>
            <button
              type="button"
              onClick={() => setRunKey((k) => k + 1)}
              className="bg-white text-black font-bold px-6 py-2 rounded-full cursor-pointer"
            >
              Play Again
            </button>
          </div>
        )}
      </div>

      {/* Touch Controls for mobile (< lg), Keyboard Hint Pill on desktop (lg+) */}
      <div className="grid grid-cols-3 gap-2 max-w-[260px] mx-auto pt-1 lg:hidden">
        <div />
        {slug === 'cyber-snake' ? (
          <button
            type="button"
            onPointerDown={() => (inputRef.current.up = true)}
            onPointerUp={() => (inputRef.current.up = false)}
            onPointerLeave={() => (inputRef.current.up = false)}
            onPointerCancel={() => (inputRef.current.up = false)}
            className="liquid-pill min-h-[44px] py-2.5 text-xs font-bold cursor-pointer touch-none select-none"
          >
            UP
          </button>
        ) : (
          <div />
        )}
        <div />
        <button
          type="button"
          onPointerDown={() => (inputRef.current.left = true)}
          onPointerUp={() => (inputRef.current.left = false)}
          onPointerLeave={() => (inputRef.current.left = false)}
          onPointerCancel={() => (inputRef.current.left = false)}
          className="liquid-pill min-h-[44px] py-3 text-xs font-bold cursor-pointer touch-none select-none"
        >
          LEFT
        </button>
        {slug === 'cyber-snake' ? (
          <button
            type="button"
            onPointerDown={() => (inputRef.current.down = true)}
            onPointerUp={() => (inputRef.current.down = false)}
            onPointerLeave={() => (inputRef.current.down = false)}
            onPointerCancel={() => (inputRef.current.down = false)}
            className="liquid-pill min-h-[44px] py-3 text-xs font-bold cursor-pointer touch-none select-none"
          >
            DOWN
          </button>
        ) : (
          <div />
        )}
        <button
          type="button"
          onPointerDown={() => (inputRef.current.right = true)}
          onPointerUp={() => (inputRef.current.right = false)}
          onPointerLeave={() => (inputRef.current.right = false)}
          onPointerCancel={() => (inputRef.current.right = false)}
          className="liquid-pill min-h-[44px] py-3 text-xs font-bold cursor-pointer touch-none select-none"
        >
          RIGHT
        </button>
      </div>

      <div className="hidden lg:flex items-center justify-center pt-1">
        <span className="liquid-pill px-4 py-1.5 text-xs font-medium text-white/75">
          Use Arrow Keys or WASD to move • Esc to exit
        </span>
      </div>
    </div>
  );
};

const ALLOWED_EMULATOR_CORES = ['nes', 'snes', 'gba', 'n64', 'psx'] as const;
type AllowedEmulatorCore = (typeof ALLOWED_EMULATOR_CORES)[number];

/** Accepts only valid `https:` URLs for embedded game stages. */
const toSafeHttpsUrl = (raw?: string): string => {
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
};

/** Accepts only valid `https:` or `http:` URLs for external source links. */
const toSafeHttpUrl = (raw?: string): string => {
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
};

export const GamePlayerModal: React.FC = () => {
  const { activeGame, closeGame } = useAppStore();
  const embedIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [embedState, setEmbedState] = useState<{
    gameId: string;
    url: string;
    externalUrl?: string;
    blockedByHost?: boolean;
  }>({
    gameId: '',
    url: '',
  });
  const [resolvingEmbed, setResolvingEmbed] = useState(false);

  useEffect(() => {
    if (!activeGame) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeGame();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeGame, closeGame]);

  useEffect(() => {
    if (!activeGame || activeGame.playMode !== 'embed') {
      setEmbedState({ gameId: '', url: '' });
      setResolvingEmbed(false);
      return;
    }

    const initialUrl = toSafeHttpsUrl(activeGame.embedUrl);
    let cancelled = false;
    setResolvingEmbed(true);

    fetch(`/api/games/resolve?id=${encodeURIComponent(activeGame.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { embedUrl?: string; url?: string; externalUrl?: string; blockedByHost?: boolean } | null) => {
        if (cancelled) return;
        if (data?.blockedByHost) {
          setEmbedState({
            gameId: activeGame.id,
            url: '',
            externalUrl: toSafeHttpUrl(data.externalUrl || initialUrl),
            blockedByHost: true,
          });
          return;
        }
        const candidate = data?.embedUrl || data?.url;
        const nextUrl = typeof candidate === 'string' ? toSafeHttpsUrl(candidate) : initialUrl;
        setEmbedState({
          gameId: activeGame.id,
          url: nextUrl,
          externalUrl: toSafeHttpUrl(data?.externalUrl || initialUrl),
        });
      })
      .catch(() => {
        if (cancelled) return;
        if (initialUrl) {
          setEmbedState({ gameId: activeGame.id, url: initialUrl });
        }
      })
      .finally(() => {
        if (!cancelled) setResolvingEmbed(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeGame]);

  if (!activeGame) return null;

  const isEmbed = activeGame.playMode === 'embed';
  const initialEmbedUrl = isEmbed ? toSafeHttpsUrl(activeGame.embedUrl) : '';
  const isCurrentResolved = embedState.gameId === activeGame.id;
  const activeEmbedUrl = isCurrentResolved
    ? embedState.url
    : resolvingEmbed
    ? ''
    : initialEmbedUrl;
  const isResolvingEmbed = resolvingEmbed || (isEmbed && !isCurrentResolved);
  const safeExternalUrl =
    (isCurrentResolved ? embedState.externalUrl : '') ||
    toSafeHttpUrl(activeGame.externalUrl) ||
    initialEmbedUrl;

  const safeCore: AllowedEmulatorCore =
    activeGame.core && (ALLOWED_EMULATOR_CORES as readonly string[]).includes(activeGame.core)
      ? activeGame.core
      : 'gba';

  const safeCoreJson = JSON.stringify(safeCore);
  const safeRomUrlJson = activeGame.romUrl
    ? JSON.stringify(activeGame.romUrl).replace(/</g, '\\u003c')
    : '';

  const emulatorSrcDoc =
    activeGame.playMode === 'emulator' && activeGame.romUrl
      ? `<!doctype html><html><body style="margin:0;background:#000;height:100dvh;overflow:hidden;"><div id="game" style="width:100%;height:100%;"></div><script>EJS_player='#game';EJS_core=${safeCoreJson};EJS_gameUrl=${safeRomUrlJson};EJS_pathtodata='https://cdn.emulatorjs.org/stable/data/';</script><script src="https://cdn.emulatorjs.org/stable/data/loader.js"></script></body></html>`
      : '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeGame.title}
      className="fixed inset-0 z-50 bg-[#09090d]/95 backdrop-blur-2xl overflow-y-auto p-4 md:p-6 pt-[max(16px,env(safe-area-inset-top))] pb-[max(6rem,calc(4rem+env(safe-area-inset-bottom)))]"
    >
      <div className="w-full max-w-none px-0 md:px-6 lg:px-12 xl:px-16 mx-auto space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={closeGame}
            aria-label="Close game"
            className="w-11 h-11 rounded-full liquid-pill flex items-center justify-center cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="text-base md:text-lg font-bold truncate px-2 flex-1 text-center">{activeGame.title}</h2>
          <div className="flex items-center gap-2 shrink-0">
            {isEmbed && activeEmbedUrl && (
              <button
                type="button"
                onClick={() => {
                  embedIframeRef.current?.requestFullscreen?.()?.catch(() => {});
                }}
                aria-label="Fullscreen"
                className="liquid-pill min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-white/20 transition"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Fullscreen</span>
              </button>
            )}
            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={isEmbed ? `Open ${activeGame.title} in new tab` : `Open source for ${activeGame.title}`}
                className="liquid-pill min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 hover:bg-white/20 transition"
              >
                <span>{isEmbed ? 'Open Tab' : 'Open Source'}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <span className="liquid-pill px-3 py-1 text-[11px] font-bold uppercase hidden sm:inline-flex">
              {activeGame.platform}
            </span>
          </div>
        </div>

        <div className="liquid-glass-strong rounded-[28px] p-4 md:p-6">
          {activeGame.playMode === 'builtin' && activeGame.builtinSlug ? (
            <BuiltinArcadeCanvas slug={activeGame.builtinSlug} />
          ) : activeGame.playMode === 'emulator' && emulatorSrcDoc ? (
            <iframe
              title={activeGame.title}
              srcDoc={emulatorSrcDoc}
              sandbox="allow-scripts allow-pointer-lock allow-orientation-lock"
              referrerPolicy="no-referrer"
              className="w-full min-h-[52dvh] sm:min-h-0 sm:aspect-[4/3] max-h-[78dvh] rounded-[18px] border-0 bg-black"
              allowFullScreen
            />
          ) : isEmbed ? (
            isResolvingEmbed ? (
              <div className="liquid-glass glass-sheen relative w-full min-h-[52dvh] sm:min-h-0 sm:aspect-[4/3] md:aspect-[16/10] max-h-[78dvh] rounded-[20px] flex flex-col items-center justify-center gap-3.5 px-6 text-center">
                <div className="w-12 h-12 rounded-full liquid-pill flex items-center justify-center shadow-lg">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-300" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm md:text-base font-bold text-white">Resolving game stage...</p>
                  <p className="text-xs text-white/60">
                    Preparing secure Liquid Glass embed for {activeGame.title}
                  </p>
                </div>
              </div>
            ) : activeEmbedUrl ? (
              <div className="space-y-3">
                <div className="relative rounded-[20px] overflow-hidden border border-white/15 bg-black shadow-2xl">
                  <iframe
                    key={activeGame.id}
                    ref={embedIframeRef}
                    src={activeEmbedUrl}
                    title={activeGame.title}
                    sandbox="allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-presentation allow-orientation-lock"
                    referrerPolicy="no-referrer"
                    allow="autoplay; fullscreen; gamepad; accelerometer; encrypted-media"
                    allowFullScreen
                    className="w-full min-h-[52dvh] sm:min-h-0 sm:aspect-[4/3] md:aspect-[16/10] max-h-[78dvh] rounded-[18px] border-0 bg-black"
                  />
                </div>
                {activeGame.description && (
                  <p className="text-xs text-white/65 px-1">{activeGame.description}</p>
                )}
              </div>
            ) : (
              <div className="liquid-glass glass-sheen rounded-[20px] px-6 py-8 text-center space-y-4">
                <img
                  src={activeGame.thumbnail || '/covers/cover-fallback.svg'}
                  alt={activeGame.title}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallbackApplied) {
                      img.dataset.fallbackApplied = '1';
                      img.src = '/covers/cover-fallback.svg';
                    }
                  }}
                  className="w-full max-w-[380px] aspect-[16/9] mx-auto rounded-[18px] object-cover border border-white/15 shadow-xl"
                />
                <div className="space-y-1.5 max-w-lg mx-auto">
                  <p className="text-sm font-semibold text-white">
                    Embedded stage is unavailable for {activeGame.title}.
                  </p>
                  {activeGame.description && (
                    <p className="text-xs text-white/65 line-clamp-3">{activeGame.description}</p>
                  )}
                </div>
                {safeExternalUrl && (
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 bg-white text-black font-bold text-sm px-6 py-2.5 rounded-full hover:bg-white/90 transition shadow-lg"
                  >
                    Launch in New Tab <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </div>
            )
          ) : (
            <div className="text-center space-y-4 py-6">
              <img
                src={activeGame.thumbnail || '/covers/cover-fallback.svg'}
                alt={activeGame.title}
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.dataset.fallbackApplied) {
                    img.dataset.fallbackApplied = '1';
                    img.src = '/covers/cover-fallback.svg';
                  }
                }}
                className="w-full max-w-[420px] mx-auto rounded-[20px] object-cover"
              />
              <p className="text-sm text-white/80 max-w-lg mx-auto">{activeGame.description}</p>
              {safeExternalUrl && (
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 bg-white text-black font-bold text-sm px-6 py-2.5 rounded-full"
                >
                  Launch Free Game <ExternalLink className="w-4 h-4" />
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
