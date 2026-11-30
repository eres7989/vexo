import { load } from 'cheerio';
import { assertSafePublicUrl, fetchWithSafeRedirects } from './netGuard.js';
import { getQuenqCatalog, type QuenqGameItem } from './quenq.js';
import {
  getCoolGamesFreeCatalog,
  getCybersZoneCatalog,
  getEasyGamesCatalog,
  getGamePortsCatalog,
  getItchWebCatalog,
  getPlayhopCatalog,
  getSpawndCatalog,
  getViverseCatalog,
  getWasmRipCatalog,
} from './webGamePorts.js';

export interface GameCatalogItem extends Omit<QuenqGameItem, 'playMode' | 'embedUrl'> {
  playMode: 'embed' | 'external';
  embedUrl?: string;
}

const CACHE_TTL_MS = 60 * 60 * 1000; // 60 minutes
const SLUG_RE = /^[a-z0-9-]{1,120}$/i;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FALLBACK_COVER = '/covers/cover-fallback.svg';

export function toSafeHttpsUrl(
  raw: unknown,
  allowHost?: (hostname: string) => boolean,
): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (allowHost && !allowHost(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function toSafeHttpUrl(
  raw: unknown,
  allowHost?: (hostname: string) => boolean,
): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (allowHost && !allowHost(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return slug || 'game';
}

function humanizeSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

async function fetchSafeHttpsText(
  url: string,
  allowHost: (hostname: string) => boolean,
  timeoutMs = 10000,
  accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
): Promise<string> {
  const res = await fetchWithSafeRedirects(
    url,
    {
      headers: {
        'User-Agent': UA,
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.8',
      },
      signal: AbortSignal.timeout(timeoutMs),
    },
    3,
    (parsed) => {
      if (parsed.protocol !== 'https:' || !allowHost(parsed.hostname.toLowerCase())) {
        throw new Error(`Disallowed redirect target: ${parsed.hostname}`);
      }
    },
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return await res.text();
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      try {
        const value = await worker(items[idx]);
        results[idx] = { status: 'fulfilled', value };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  }

  const count = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: count }, () => runWorker()));
  return results;
}

// ============================================================================
// Provider 1: PlayInTheBrowser (https://playinthebrowser.blogspot.com/)
// ============================================================================

const PITB_URL = 'https://playinthebrowser.blogspot.com/';
let pitbCache: { items: GameCatalogItem[]; expiresAt: number } | null = null;
let pitbInFlight: Promise<GameCatalogItem[]> | null = null;

function isPitbHost(hostname: string): boolean {
  return (
    hostname === 'playinthebrowser.blogspot.com' ||
    /^playinthebrowser\.blogspot\.[a-z.]{2,10}$/i.test(hostname)
  );
}

function skipWhitespaceAndComments(src: string, start: number): number {
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    break;
  }
  return i;
}

function readJsString(src: string, start: number): { value: string; nextIndex: number } | null {
  const quote = src[start];
  if (quote !== '"' && quote !== "'" && quote !== '`') return null;

  let out = '';
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i++;
      if (i >= src.length) break;
      const esc = src[i];
      if (esc === 'n') out += '\n';
      else if (esc === 'r') out += '\r';
      else if (esc === 't') out += '\t';
      else if (esc === 'b') out += '\b';
      else if (esc === 'f') out += '\f';
      else if (esc === 'u' && /^[0-9a-f]{4}/i.test(src.slice(i + 1, i + 5))) {
        out += String.fromCharCode(Number.parseInt(src.slice(i + 1, i + 5), 16));
        i += 4;
      } else if (esc === 'x' && /^[0-9a-f]{2}/i.test(src.slice(i + 1, i + 3))) {
        out += String.fromCharCode(Number.parseInt(src.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        out += esc;
      }
      i++;
      continue;
    }
    if (ch === quote) {
      return { value: out, nextIndex: i + 1 };
    }
    out += ch;
    i++;
  }
  return null;
}

function extractBalancedBlock(
  src: string,
  openIndex: number,
  openChar: string,
  closeChar: string,
): { content: string; nextIndex: number } | null {
  if (src[openIndex] !== openChar) return null;
  let depth = 0;
  let i = openIndex;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const str = readJsString(src, i);
      if (!str) return null;
      i = str.nextIndex;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return { content: src.slice(openIndex + 1, i), nextIndex: i + 1 };
      }
    }
    i++;
  }
  return null;
}

function parseJsStringArray(src: string, start: number): { values: string[]; nextIndex: number } | null {
  const block = extractBalancedBlock(src, start, '[', ']');
  if (!block) return null;
  const values: string[] = [];
  let i = 0;
  const inner = block.content;
  while (i < inner.length) {
    i = skipWhitespaceAndComments(inner, i);
    if (i >= inner.length) break;
    if (inner[i] === ',') {
      i++;
      continue;
    }
    const str = readJsString(inner, i);
    if (str) {
      values.push(str.value);
      i = str.nextIndex;
      continue;
    }
    while (i < inner.length && inner[i] !== ',') i++;
  }
  return { values, nextIndex: block.nextIndex };
}

function parseJsObjectEntry(objBody: string): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  let i = 0;

  while (i < objBody.length) {
    i = skipWhitespaceAndComments(objBody, i);
    if (i >= objBody.length) break;
    if (objBody[i] === ',') {
      i++;
      continue;
    }

    let key = '';
    if (objBody[i] === '"' || objBody[i] === "'") {
      const parsedKey = readJsString(objBody, i);
      if (!parsedKey) break;
      key = parsedKey.value;
      i = parsedKey.nextIndex;
    } else {
      const idMatch = /^[a-zA-Z_$][a-zA-Z0-9_$]*/.exec(objBody.slice(i));
      if (!idMatch) {
        i++;
        continue;
      }
      key = idMatch[0];
      i += key.length;
    }

    i = skipWhitespaceAndComments(objBody, i);
    if (objBody[i] !== ':') continue;
    i = skipWhitespaceAndComments(objBody, i + 1);
    if (i >= objBody.length) break;

    const ch = objBody[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const str = readJsString(objBody, i);
      if (!str) break;
      record[key] = str.value;
      i = str.nextIndex;
    } else if (ch === '[') {
      const arr = parseJsStringArray(objBody, i);
      if (!arr) break;
      record[key] = arr.values;
      i = arr.nextIndex;
    } else if (ch === '{') {
      const nested = extractBalancedBlock(objBody, i, '{', '}');
      if (!nested) break;
      i = nested.nextIndex;
    } else {
      const tokenMatch = /^[^,\r\n}]+/.exec(objBody.slice(i));
      const rawToken = (tokenMatch?.[0] || '').trim();
      i += tokenMatch ? tokenMatch[0].length : 1;
      if (rawToken === 'true') record[key] = true;
      else if (rawToken === 'false') record[key] = false;
      else if (rawToken === 'null') record[key] = null;
      else if (/^-?\d+(?:\.\d+)?$/.test(rawToken)) record[key] = Number(rawToken);
      else record[key] = rawToken;
    }
  }

  return record;
}

function parsePitbGamesHtml(html: string): GameCatalogItem[] {
  const declMatch = /\bconst\s+GAMES\s*=\s*\[/.exec(html);
  if (!declMatch) return [];

  const bracketIdx = declMatch.index + declMatch[0].length - 1;
  const arrayBlock = extractBalancedBlock(html, bracketIdx, '[', ']');
  if (!arrayBlock) return [];

  const body = arrayBlock.content;
  const items: GameCatalogItem[] = [];
  const seenIds = new Set<string>();

  let i = 0;
  while (i < body.length) {
    i = skipWhitespaceAndComments(body, i);
    if (i >= body.length) break;
    if (body[i] !== '{') {
      i++;
      continue;
    }

    const objBlock = extractBalancedBlock(body, i, '{', '}');
    if (!objBlock) break;
    i = objBlock.nextIndex;

    const entry = parseJsObjectEntry(objBlock.content);
    const title = typeof entry.title === 'string' ? entry.title.trim() : '';
    if (!title) continue;

    const baseSlug = slugify(title);
    let slug = baseSlug;
    let suffix = 2;
    while (seenIds.has(slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }
    seenIds.add(slug);

    const cats = Array.isArray(entry.cat)
      ? entry.cat.map((c) => String(c).trim()).filter(Boolean)
      : [];
    const desc = typeof entry.desc === 'string' ? entry.desc.trim() : '';
    const isBrowser = entry.browser === true;
    const rawPlay = typeof entry.play === 'string' ? entry.play : '';
    const rawOfficial = typeof entry.official === 'string' ? entry.official : '';

    const safeHttpsPlay = toSafeHttpsUrl(rawPlay);
    const externalUrl = toSafeHttpUrl(rawPlay || rawOfficial) || toSafeHttpUrl(rawOfficial) || '';
    const thumbnail = toSafeHttpsUrl(entry.img) || FALLBACK_COVER;
    // Skip clickbait stock-photo entries (Unsplash food/landscape images) that don't have real game artwork
    if (!thumbnail || thumbnail === FALLBACK_COVER || thumbnail.includes('images.unsplash.com')) {
      continue;
    }
    const playMode: 'embed' | 'external' = isBrowser && safeHttpsPlay ? 'embed' : 'external';

    items.push({
      id: `pitb-${slug}`,
      title,
      genre: cats[0] || 'Browser Port',
      platform: 'PlayInTheBrowser',
      thumbnail,
      description: desc || `Play ${title} directly in the browser.`,
      playMode,
      embedUrl: playMode === 'embed' && safeHttpsPlay ? safeHttpsPlay : undefined,
      externalUrl,
      developer: 'PlayInTheBrowser',
    });
  }

  return items;
}

export async function getPlayInTheBrowserCatalog(): Promise<GameCatalogItem[]> {
  const now = Date.now();
  if (pitbCache && pitbCache.expiresAt > now) {
    return pitbCache.items;
  }
  if (pitbInFlight) {
    return await pitbInFlight;
  }

  pitbInFlight = fetchSafeHttpsText(PITB_URL, isPitbHost, 10000)
    .then((html) => {
      const items = parsePitbGamesHtml(html);
      if (items.length > 0) {
        pitbCache = { items, expiresAt: Date.now() + CACHE_TTL_MS };
      }
      return items;
    })
    .catch(() => pitbCache?.items ?? [])
    .finally(() => {
      pitbInFlight = null;
    });

  return await pitbInFlight;
}

// ============================================================================
// Provider 2: FoundPlay (https://foundplay.io/browse?page=1..12)
// ============================================================================

const FOUNDPLAY_BASE = 'https://foundplay.io';
const FOUNDPLAY_MAX_PAGES = 12;

let foundPlayCache: { items: GameCatalogItem[]; expiresAt: number } | null = null;
let foundPlayInFlight: Promise<GameCatalogItem[]> | null = null;
function setBoundedGP<K, V>(cache: Map<K, V>, key: K, value: V, maxSize: number): void {
  cache.delete(key);
  while (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

const foundPlayResolveCache = new Map<string, { embedUrl: string; expiresAt: number }>();
const foundPlayResolveInFlight = new Map<string, Promise<{ embedUrl: string } | null>>();

function isFoundPlayHost(hostname: string): boolean {
  return hostname === 'foundplay.io' || hostname === 'www.foundplay.io';
}

function extractFoundPlayMediaUrl(rawCandidates: string[]): string {
  for (const candidate of rawCandidates) {
    const trimmed = candidate.trim();
    if (!trimmed) continue;

    // Direct /media/<id> or https://foundplay.io/media/<id>
    const directMatch = trimmed.match(/^(?:https:\/\/(?:www\.)?foundplay\.io)?(\/media\/[A-Za-z0-9_-]+)/i);
    if (directMatch?.[1]) {
      const safe = toSafeHttpsUrl(`${FOUNDPLAY_BASE}${directMatch[1]}`, isFoundPlayHost);
      if (safe) return safe;
    }

    // Next.js image proxy: /_next/image?url=%2Fmedia%2F<id>&w=...
    try {
      const parsed = new URL(trimmed, FOUNDPLAY_BASE);
      const inner = parsed.searchParams.get('url') || '';
      const innerMatch = inner.match(/^(\/media\/[A-Za-z0-9_-]+)/i);
      if (innerMatch?.[1]) {
        const safe = toSafeHttpsUrl(`${FOUNDPLAY_BASE}${innerMatch[1]}`, isFoundPlayHost);
        if (safe) return safe;
      }
    } catch {
      // try next candidate
    }
  }
  return FALLBACK_COVER;
}

function parseFoundPlayPage(html: string): GameCatalogItem[] {
  const $ = load(html);
  const items: GameCatalogItem[] = [];

  $('article').each((_, el) => {
    const $article = $(el);
    const playAnchor = $article.find('a[data-play-slug]').first();
    const rawSlug = (playAnchor.attr('data-play-slug') || '').trim().toLowerCase();
    if (!rawSlug || !SLUG_RE.test(rawSlug)) return;
    if (rawSlug === 'taipei-gta' || rawSlug === 'neon-intercept') return;

    const title = (
      playAnchor.attr('data-play-title') ||
      $article.find('h3 a').first().text() ||
      humanizeSlug(rawSlug)
    ).trim();

    const description =
      $article.find('p').first().text().trim() || `Play ${title} on FoundPlay.`;

    const $img = $article.find('img').first();
    const src = $img.attr('src') || '';
    const srcset = ($img.attr('srcset') || $img.attr('srcSet') || '')
      .split(',')
      .map((part) => part.trim().split(/\s+/)[0] || '')
      .filter(Boolean);

    const thumbnail = extractFoundPlayMediaUrl([src, ...srcset]);

    items.push({
      id: `fp-${rawSlug}`,
      title,
      genre: 'Indie Browser',
      platform: 'FoundPlay',
      thumbnail,
      description,
      playMode: 'embed',
      embedUrl: '',
      externalUrl: `${FOUNDPLAY_BASE}/games/${encodeURIComponent(rawSlug)}`,
      developer: 'FoundPlay',
    });
  });

  return items;
}

async function buildFoundPlayCatalog(): Promise<GameCatalogItem[]> {
  const pages = Array.from({ length: FOUNDPLAY_MAX_PAGES }, (_, idx) => idx + 1);
  const settled = await mapWithConcurrency(pages, 4, async (page) => {
    const html = await fetchSafeHttpsText(
      `${FOUNDPLAY_BASE}/browse?page=${page}`,
      isFoundPlayHost,
      6500,
    );
    return parseFoundPlayPage(html);
  });

  const seen = new Set<string>();
  const items: GameCatalogItem[] = [];

  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  }

  return items;
}

export async function getFoundPlayCatalog(): Promise<GameCatalogItem[]> {
  const now = Date.now();
  if (foundPlayCache && foundPlayCache.expiresAt > now) {
    return foundPlayCache.items;
  }
  if (foundPlayInFlight) {
    return await foundPlayInFlight;
  }

  foundPlayInFlight = buildFoundPlayCatalog()
    .then((items) => {
      if (items.length > 0) {
        foundPlayCache = { items, expiresAt: Date.now() + CACHE_TTL_MS };
      }
      return items;
    })
    .catch(() => foundPlayCache?.items ?? [])
    .finally(() => {
      foundPlayInFlight = null;
    });

  return await foundPlayInFlight;
}

export async function resolveFoundPlayEmbed(idOrSlug: string): Promise<{ embedUrl: string } | null> {
  const raw = String(idOrSlug || '').trim();
  if (!raw) return null;

  const slug = raw.replace(/^fp-/i, '').toLowerCase();
  if (!SLUG_RE.test(slug)) return null;

  const now = Date.now();
  const cached = foundPlayResolveCache.get(slug);
  if (cached && cached.expiresAt > now) {
    return { embedUrl: cached.embedUrl };
  }

  const existingFlight = foundPlayResolveInFlight.get(slug);
  if (existingFlight) {
    return await existingFlight;
  }

  const promise = (async (): Promise<{ embedUrl: string } | null> => {
    try {
      const goUrl = `${FOUNDPLAY_BASE}/go/${encodeURIComponent(slug)}`;
      const safeGoUrl = await assertSafePublicUrl(goUrl);
      if (safeGoUrl.protocol !== 'https:' || !isFoundPlayHost(safeGoUrl.hostname.toLowerCase())) {
        return null;
      }

      const res = await fetch(safeGoUrl.toString(), {
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });
      await res.body?.cancel().catch(() => {});

      const location = res.headers.get('location');
      if (!location) return null;

      let resolvedUrl = new URL(location, safeGoUrl).toString();
      const cgGameMatch = /^https:\/\/(?:www\.)?crazygames\.com\/game\/([a-z0-9-]+)/i.exec(resolvedUrl);
      if (cgGameMatch?.[1]) {
        resolvedUrl = `https://www.crazygames.com/embed/${encodeURIComponent(cgGameMatch[1])}`;
      }
      await assertSafePublicUrl(resolvedUrl);
      const safeEmbedUrl = toSafeHttpsUrl(resolvedUrl);
      if (!safeEmbedUrl) return null;

      setBoundedGP(foundPlayResolveCache, slug, {
        embedUrl: safeEmbedUrl,
        expiresAt: Date.now() + CACHE_TTL_MS,
      }, 300);
      return { embedUrl: safeEmbedUrl };
    } catch {
      return null;
    } finally {
      foundPlayResolveInFlight.delete(slug);
    }
  })();

  foundPlayResolveInFlight.set(slug, promise);
  return await promise;
}

// ============================================================================
// Provider 3: CrazyGames (https://www.crazygames.com/)
// ============================================================================

const CRAZYGAMES_BASE = 'https://www.crazygames.com';
const CRAZYGAMES_IMGS = 'https://imgs.crazygames.com/';
const CRAZYGAMES_PAGES: Array<{ path: string; fallbackGenre: string }> = [
  { path: '/', fallbackGenre: 'Arcade' },
  { path: '/c/action', fallbackGenre: 'Action' },
  { path: '/c/racing', fallbackGenre: 'Racing' },
  { path: '/c/shooting', fallbackGenre: 'Shooting' },
  { path: '/c/sports', fallbackGenre: 'Sports' },
  { path: '/c/puzzle', fallbackGenre: 'Puzzle' },
  { path: '/c/adventure', fallbackGenre: 'Adventure' },
  { path: '/c/simulation', fallbackGenre: 'Simulation' },
  { path: '/c/arcade', fallbackGenre: 'Arcade' },
];

interface CrazyGamesSplit {
  featured: GameCatalogItem[];
  remaining: GameCatalogItem[];
}

let crazyGamesCache: { data: CrazyGamesSplit; expiresAt: number } | null = null;
let crazyGamesInFlight: Promise<CrazyGamesSplit> | null = null;

function isCrazyGamesHost(hostname: string): boolean {
  return hostname === 'www.crazygames.com' || hostname === 'crazygames.com';
}

function isCrazyGamesImgHost(hostname: string): boolean {
  return hostname === 'imgs.crazygames.com';
}

function toCrazyGamesCoverUrl(rawCover: unknown): string {
  const raw = typeof rawCover === 'string' ? rawCover.trim() : '';
  if (!raw) return FALLBACK_COVER;
  try {
    const resolved = raw.startsWith('http')
      ? raw
      : new URL(raw.replace(/^\/+/, ''), CRAZYGAMES_IMGS).toString();
    return toSafeHttpsUrl(resolved, isCrazyGamesImgHost) || FALLBACK_COVER;
  } catch {
    return FALLBACK_COVER;
  }
}

function decodeBasicXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function collectArrayCandidates(container: unknown): any[] {
  if (Array.isArray(container)) return container;
  if (container && typeof container === 'object' && Array.isArray((container as any).items)) {
    return (container as any).items;
  }
  return [];
}

function parseCrazyGamesNextData(html: string, fallbackGenre: string): GameCatalogItem[] {
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!match?.[1]) return [];

  let parsed: any;
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    return [];
  }

  const pageProps = parsed?.props?.pageProps;
  if (!pageProps || typeof pageProps !== 'object') return [];

  const rawGames = [
    ...collectArrayCandidates(pageProps.featuredGames),
    ...collectArrayCandidates(pageProps.topGames),
    ...collectArrayCandidates(pageProps.linkBoostedGames),
    ...collectArrayCandidates(pageProps.newGames),
  ];

  const items: GameCatalogItem[] = [];
  const seen = new Set<string>();

  for (const g of rawGames) {
    if (!g || typeof g !== 'object') continue;
    const rawSlug = String(g.slug || '').trim().toLowerCase();
    if (!rawSlug || !SLUG_RE.test(rawSlug) || seen.has(rawSlug)) continue;
    seen.add(rawSlug);

    const title = String(g.name || '').trim() || humanizeSlug(rawSlug);
    const genre = String(g.categoryName || '').trim() || fallbackGenre;
    const coverCandidate =
      g.covers?.['16x9'] || g.cover || g.covers?.['1x1'] || g.covers?.['2x3'] || '';
    const thumbnail = toCrazyGamesCoverUrl(coverCandidate);
    const encodedSlug = encodeURIComponent(rawSlug);

    items.push({
      id: `cg-${rawSlug}`,
      title,
      genre,
      platform: 'CrazyGames',
      thumbnail,
      description: `Play ${title} (${genre}) instantly in your browser.`,
      playMode: 'embed',
      embedUrl: `${CRAZYGAMES_BASE}/embed/${encodedSlug}`,
      externalUrl: `${CRAZYGAMES_BASE}/game/${encodedSlug}`,
      developer: 'CrazyGames',
    });
  }

  return items;
}

function parseCrazyGamesSitemap(xml: string, curatedIds: Set<string>): GameCatalogItem[] {
  const items: GameCatalogItem[] = [];
  const seen = new Set<string>();
  const locRe = /<loc>https:\/\/www\.crazygames\.com\/game\/([a-z0-9-]+)<\/loc>/i;
  const imgRe = /<image:loc>(https:\/\/imgs\.crazygames\.com\/[^<]+)<\/image:loc>/i;

  let pos = 0;
  while (pos < xml.length) {
    const start = xml.indexOf('<url>', pos);
    if (start === -1) break;
    const end = xml.indexOf('</url>', start + 5);
    if (end === -1) break;

    const block = xml.slice(start + 5, end);
    pos = end + 6;

    const locMatch = locRe.exec(block);
    if (!locMatch?.[1]) continue;

    const slug = locMatch[1].toLowerCase();
    if (!SLUG_RE.test(slug)) continue;

    const id = `cg-${slug}`;
    if (curatedIds.has(id) || seen.has(id)) continue;
    seen.add(id);

    const imgMatch = imgRe.exec(block);
    const rawImg = imgMatch?.[1] ? decodeBasicXmlEntities(imgMatch[1]) : '';
    const thumbnail = toSafeHttpsUrl(rawImg, isCrazyGamesImgHost) || FALLBACK_COVER;
    const title = humanizeSlug(slug);
    const encodedSlug = encodeURIComponent(slug);

    items.push({
      id,
      title,
      genre: 'Browser Arcade',
      platform: 'CrazyGames',
      thumbnail,
      description: `Play ${title} directly in your browser on CrazyGames.`,
      playMode: 'embed',
      embedUrl: `${CRAZYGAMES_BASE}/embed/${encodedSlug}`,
      externalUrl: `${CRAZYGAMES_BASE}/game/${encodedSlug}`,
      developer: 'CrazyGames',
    });
  }

  return items;
}

async function buildCrazyGamesSplit(): Promise<CrazyGamesSplit> {
  const [pageResults, sitemapResult] = await Promise.all([
    mapWithConcurrency(CRAZYGAMES_PAGES, 4, async (page) => {
      const html = await fetchSafeHttpsText(
        `${CRAZYGAMES_BASE}${page.path}`,
        isCrazyGamesHost,
        10000,
      );
      return parseCrazyGamesNextData(html, page.fallbackGenre);
    }),
    fetchSafeHttpsText(
      `${CRAZYGAMES_BASE}/sitemap`,
      isCrazyGamesHost,
      20000,
      'application/xml,text/xml,text/html,*/*;q=0.8',
    )
      .then((xml) => xml)
      .catch(() => ''),
  ]);

  const featured: GameCatalogItem[] = [];
  const curatedIds = new Set<string>();

  for (const res of pageResults) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value) {
      if (curatedIds.has(item.id)) continue;
      curatedIds.add(item.id);
      featured.push(item);
    }
  }

  const remaining = sitemapResult ? parseCrazyGamesSitemap(sitemapResult, curatedIds) : [];
  return { featured, remaining };
}

async function getCrazyGamesSplit(): Promise<CrazyGamesSplit> {
  const now = Date.now();
  if (crazyGamesCache && crazyGamesCache.expiresAt > now) {
    return crazyGamesCache.data;
  }
  if (crazyGamesInFlight) {
    return await crazyGamesInFlight;
  }

  crazyGamesInFlight = buildCrazyGamesSplit()
    .then((data) => {
      if (data.featured.length > 0 || data.remaining.length > 0) {
        crazyGamesCache = { data, expiresAt: Date.now() + CACHE_TTL_MS };
      }
      return data;
    })
    .catch(() => crazyGamesCache?.data ?? { featured: [], remaining: [] })
    .finally(() => {
      crazyGamesInFlight = null;
    });

  return await crazyGamesInFlight;
}

export async function getCrazyGamesCatalog(): Promise<GameCatalogItem[]> {
  const split = await getCrazyGamesSplit();
  return [...split.featured, ...split.remaining];
}

// ============================================================================
// Provider 4: GameMonetize (https://gamemonetize.com/feed.php - Embed-Ready HTML5)
// ============================================================================

const GAMEMONETIZE_BASE = 'https://gamemonetize.com';
let gmCache: { items: GameCatalogItem[]; expiresAt: number } | null = null;
let gmInFlight: Promise<GameCatalogItem[]> | null = null;

function isGameMonetizeEmbedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'html5.gamemonetize.co' || h === 'html5.gamemonetize.com';
}

function isGameMonetizeImgHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'img.gamemonetize.com' || h.endsWith('.gamemonetize.com');
}

async function buildGameMonetizeCatalog(): Promise<GameCatalogItem[]> {
  const pages = [1, 2];
  const settled = await Promise.allSettled(
    pages.map(async (page) => {
      const feedUrl = `${GAMEMONETIZE_BASE}/feed.php?format=0&num=60&page=${page}`;
      const jsonText = await fetchSafeHttpsText(
        feedUrl,
        (h) => h === 'gamemonetize.com' || h === 'www.gamemonetize.com',
        7500,
        'application/json,text/plain,*/*;q=0.8',
      );
      const list = JSON.parse(jsonText);
      return Array.isArray(list) ? list : [];
    }),
  );

  const items: GameCatalogItem[] = [];
  const seen = new Set<string>();

  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const g of res.value) {
      if (!g || typeof g !== 'object') continue;
      const rawId = String((g as any).id ?? '').trim();
      const title = String((g as any).title ?? '').trim();
      const embedUrl = toSafeHttpsUrl((g as any).url, isGameMonetizeEmbedHost);
      if (!rawId || !title || !embedUrl || seen.has(rawId)) continue;
      seen.add(rawId);

      const category = String((g as any).category ?? 'Arcade').trim() || 'Arcade';
      const desc = String((g as any).description ?? '').trim();
      const thumb = toSafeHttpsUrl((g as any).thumb, isGameMonetizeImgHost) || FALLBACK_COVER;

      items.push({
        id: `gm-${rawId}`,
        title,
        genre: category,
        platform: 'WebGL / HTML5',
        thumbnail: thumb,
        description: desc || `Play ${title} directly in your browser.`,
        playMode: 'embed',
        embedUrl,
        externalUrl: embedUrl,
        developer: 'GameMonetize',
      });
    }
  }

  return items;
}

export async function getGameMonetizeCatalog(): Promise<GameCatalogItem[]> {
  const now = Date.now();
  if (gmCache && gmCache.expiresAt > now) {
    return gmCache.items;
  }
  if (gmInFlight) {
    return await gmInFlight;
  }

  gmInFlight = buildGameMonetizeCatalog()
    .then((items) => {
      if (items.length > 0) {
        gmCache = { items, expiresAt: Date.now() + CACHE_TTL_MS };
      }
      return items;
    })
    .catch(() => gmCache?.items ?? [])
    .finally(() => {
      gmInFlight = null;
    });

  return await gmInFlight;
}

async function filterFrameableGames(candidates: GameCatalogItem[], limit = 24): Promise<GameCatalogItem[]> {
  const slice = candidates.slice(0, limit);
  const checked = await mapWithConcurrency(slice, 6, async (item) => {
    if (!item.embedUrl) return null;
    try {
      const res = await fetchWithSafeRedirects(
        item.embedUrl,
        {
          method: 'HEAD',
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(3000),
        },
        2,
      );
      await res.body?.cancel().catch(() => {});
      if (res.status !== 200) return null;
      const xfo = (res.headers.get('x-frame-options') || '').toUpperCase();
      const csp = res.headers.get('content-security-policy') || '';
      const faMatch = /frame-ancestors\s+([^;]+)/i.exec(csp);
      if (xfo && (xfo.includes('DENY') || xfo.includes('SAMEORIGIN') || xfo.includes('ALLOW-FROM'))) {
        return null;
      }
      if (faMatch && !/(?:^|\s)(?:\*|https:)(?:\s|$)/i.test(faMatch[1].trim())) {
        return null;
      }
      return item;
    } catch {
      return null;
    }
  });

  const playable: GameCatalogItem[] = [];
  for (const r of checked) {
    if (r.status === 'fulfilled' && r.value) playable.push(r.value);
  }
  return playable;
}

// ============================================================================
// Combined Multi-Source Aggregator (In-Site Embeddable Games Only)
// ============================================================================

let combinedCache: { items: GameCatalogItem[]; expiresAt: number } | null = null;
let combinedInFlight: Promise<GameCatalogItem[]> | null = null;

async function buildCombinedGamesCatalog(): Promise<GameCatalogItem[]> {
  const [gmRes, fpRes, cgRes, wrRes, gpRes, czRes, spRes, itchRes, phRes, vvRes, egRes, cgfRes] = await Promise.allSettled([
    getGameMonetizeCatalog(),
    getFoundPlayCatalog(),
    getCrazyGamesSplit(),
    getWasmRipCatalog(),
    getGamePortsCatalog(),
    getCybersZoneCatalog(),
    getSpawndCatalog(),
    getItchWebCatalog(),
    getPlayhopCatalog(),
    getViverseCatalog(),
    getEasyGamesCatalog(),
    getCoolGamesFreeCatalog(),
  ]);

  const gmItems = gmRes.status === 'fulfilled' ? gmRes.value : [];
  const fpItems = fpRes.status === 'fulfilled' ? fpRes.value : [];
  const wrItems = wrRes.status === 'fulfilled' ? wrRes.value : [];
  const gpItems = gpRes.status === 'fulfilled' ? gpRes.value : [];
  const czItems = czRes.status === 'fulfilled' ? czRes.value : [];
  const spItems = spRes.status === 'fulfilled' ? spRes.value : [];
  const itchItems = itchRes.status === 'fulfilled' ? itchRes.value : [];
  const phItems = phRes.status === 'fulfilled' ? phRes.value : [];
  const vvItems = vvRes.status === 'fulfilled' ? vvRes.value : [];
  const egItems = egRes.status === 'fulfilled' ? egRes.value : [];
  const cgfItems = cgfRes.status === 'fulfilled' ? cgfRes.value : [];
  const cgSplit =
    cgRes.status === 'fulfilled' ? cgRes.value : { featured: [], remaining: [] };

  const verifiedCgFeatured = await filterFrameableGames(cgSplit.featured, 24);

  const combined = [
    ...wrItems,
    ...gpItems,
    ...czItems,
    ...spItems,
    ...phItems,
    ...vvItems,
    ...egItems,
    ...cgfItems,
    ...itchItems,
    ...gmItems,
    ...verifiedCgFeatured,
    ...fpItems,
  ];

  const deduped: GameCatalogItem[] = [];
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const seenEmbeds = new Set<string>();

  for (const item of combined) {
    const idKey = item.id.toLowerCase();
    const titleKey = item.title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
    const embedKey = (item.embedUrl || '').trim().toLowerCase();

    if (seenIds.has(idKey)) continue;
    if (titleKey && seenTitles.has(titleKey)) continue;
    if (embedKey && seenEmbeds.has(embedKey)) continue;

    seenIds.add(idKey);
    if (titleKey) seenTitles.add(titleKey);
    if (embedKey) seenEmbeds.add(embedKey);
    deduped.push(item);
  }

  return deduped;
}

export async function getCombinedGamesCatalog(): Promise<GameCatalogItem[]> {
  const now = Date.now();
  if (combinedCache && combinedCache.expiresAt > now) {
    return combinedCache.items;
  }
  if (combinedInFlight) {
    return await combinedInFlight;
  }

  combinedInFlight = buildCombinedGamesCatalog()
    .then((items) => {
      if (items.length > 0) {
        combinedCache = { items, expiresAt: Date.now() + CACHE_TTL_MS };
      }
      return items;
    })
    .finally(() => {
      combinedInFlight = null;
    });

  return await combinedInFlight;
}
