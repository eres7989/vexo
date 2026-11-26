import { load } from 'cheerio';
import { fetchWithSafeRedirects } from './netGuard.js';

export interface QuenqGameItem {
  id: string;
  title: string;
  genre: string;
  platform: string;
  thumbnail: string;
  description: string;
  playMode: 'embed';
  embedUrl: string;
  externalUrl: string;
  developer?: string;
}

const QUENQ_BASE = 'https://quenq.com';
const QUENQ_STATIC_BASE = 'https://static.quenq.com';
const CACHE_TTL_MS = 60 * 60 * 1000; // 60 minutes
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SKIP_APP_SLUGS = new Set(['fake-updates', 'emulator', 'swf-player']);
const SLUG_RE = /^[a-z0-9-]{1,100}$/i;

function isQuenqHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'quenq.com' || host.endsWith('.quenq.com');
}

function toSafeHttpsUrl(raw: string, allowHost?: (hostname: string) => boolean): string | null {
  const trimmed = raw.trim();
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

const DIRECT_APP_EMBEDS: Record<string, string> = {
  'gta-3': 'https://iii.quenq.com',
  'gangstar-vegas': 'https://iii.quenq.com',
  'vice-city': 'https://vc.quenq.com',
  'rope-hero': 'https://vc.quenq.com',
  minecraft: `${QUENQ_STATIC_BASE}/apps/minecraft/app-js.html`,
};

const LAZY_RESOLVE_APP_SLUGS = new Set(['reborn-xp', 'minivmac']);

let catalogCache: { items: QuenqGameItem[]; expiresAt: number } | null = null;
let catalogInFlight: Promise<QuenqGameItem[]> | null = null;
function setBoundedQ<K, V>(cache: Map<K, V>, key: K, value: V, maxSize: number): void {
  cache.delete(key);
  while (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

const resolveCache = new Map<string, { embedUrl: string; expiresAt: number }>();

async function fetchQuenqHtml(url: string, timeoutMs = 12000): Promise<string> {
  const res = await fetchWithSafeRedirects(
    url,
    {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.8',
      },
      signal: AbortSignal.timeout(timeoutMs),
    },
    3,
    (parsed) => {
      if (parsed.protocol !== 'https:' || !isQuenqHost(parsed.hostname)) {
        throw new Error(`Disallowed Quenq redirect target: ${parsed.hostname}`);
      }
    },
  );
  if (!res.ok) {
    throw new Error(`Quenq HTTP ${res.status} for ${url}`);
  }
  return await res.text();
}

function extractBackgroundUrl(styleAttr: string | undefined): string {
  if (!styleAttr) return '';
  const match = styleAttr.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
  if (!match?.[1]) return '';
  try {
    const resolved = new URL(match[1].trim(), QUENQ_BASE).toString();
    return toSafeHttpsUrl(resolved) ?? '';
  } catch {
    return '';
  }
}

function formatGenreTokens(rawGenre: string): string {
  const tokens = rawGenre
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((token) =>
      token
        .split(/[\s_-]+/)
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' '),
    );
  const unique = Array.from(new Set(tokens));
  return unique.length > 0 ? unique.join(', ') : 'Arcade';
}

function parseAppsCatalog(html: string): QuenqGameItem[] {
  const $ = load(html);
  const items: QuenqGameItem[] = [];
  const seen = new Set<string>();

  $('#apps-grid a.apps-card').each((_, el) => {
    const href = $(el).attr('href')?.trim() || '';
    const slugMatch = href.match(/^\/apps\/([a-z0-9-]+)\/?$/i);
    if (!slugMatch?.[1]) return;

    const slug = slugMatch[1].toLowerCase();
    if (!SLUG_RE.test(slug) || SKIP_APP_SLUGS.has(slug) || seen.has(slug)) return;
    seen.add(slug);

    const title =
      $(el).find('.apps-title').first().text().trim() ||
      $(el).find('h2, h3').first().text().trim() ||
      slug;

    const description =
      $(el).find('.apps-desc').first().text().trim() ||
      $(el).find('p').first().text().trim() ||
      `Play ${title} directly in Liquid Glass Arcade.`;

    const thumbnail = extractBackgroundUrl($(el).attr('style'));

    const embedUrl =
      DIRECT_APP_EMBEDS[slug] ??
      (LAZY_RESOLVE_APP_SLUGS.has(slug) ? '' : `${QUENQ_STATIC_BASE}/apps/${slug}/app.html`);

    items.push({
      id: `quenq-app-${slug}`,
      title,
      genre: 'Classic Port',
      platform: 'Web Port',
      thumbnail,
      description,
      playMode: 'embed',
      embedUrl,
      externalUrl: `${QUENQ_BASE}/apps/${encodeURIComponent(slug)}/`,
      developer: 'Quenq Classic Ports',
    });
  });

  return items;
}

function parseArcadeCatalog(html: string): QuenqGameItem[] {
  const $ = load(html);
  const items: QuenqGameItem[] = [];
  const seen = new Set<string>();

  $('a.game-card').each((_, el) => {
    const href = $(el).attr('href')?.trim() || '';
    const hrefSlug = href.match(/^\/arcade\/([a-z0-9-]+)\/?$/i)?.[1] || '';
    const rawSlug = ($(el).attr('data-game-id') || hrefSlug).trim().toLowerCase();
    if (!rawSlug || !SLUG_RE.test(rawSlug) || seen.has(rawSlug)) return;
    seen.add(rawSlug);

    const title =
      $(el).find('h2').first().text().trim() ||
      $(el).attr('data-game-name')?.trim() ||
      rawSlug;

    const genre = formatGenreTokens($(el).attr('data-game-genre') || 'arcade');
    const bg = ($(el).attr('data-bg') || '').trim();
    let thumbnail = '';
    if (bg) {
      try {
        const resolved = new URL(bg.replace(/^\/+/, ''), QUENQ_STATIC_BASE).toString();
        thumbnail = toSafeHttpsUrl(resolved, (host) => host === 'static.quenq.com') ?? '';
      } catch {
        thumbnail = '';
      }
    }
    const encodedSlug = encodeURIComponent(rawSlug);

    items.push({
      id: `quenq-arcade-${rawSlug}`,
      title,
      genre,
      platform: 'Quenq Arcade',
      thumbnail,
      description: `Play ${title} (${genre}) directly in Liquid Glass Arcade.`,
      playMode: 'embed',
      embedUrl: `${QUENQ_STATIC_BASE}/games/${encodedSlug}/`,
      externalUrl: `${QUENQ_BASE}/arcade/${encodedSlug}/`,
      developer: 'Quenq Arcade',
    });
  });

  return items;
}

async function buildQuenqCatalog(): Promise<QuenqGameItem[]> {
  const [appsResult, arcadeResult] = await Promise.allSettled([
    fetchQuenqHtml(`${QUENQ_BASE}/apps/`),
    fetchQuenqHtml(`${QUENQ_BASE}/arcade/`),
  ]);

  const appItems = appsResult.status === 'fulfilled' ? parseAppsCatalog(appsResult.value) : [];
  const arcadeItems = arcadeResult.status === 'fulfilled' ? parseArcadeCatalog(arcadeResult.value) : [];

  // Pre-resolve lazy classic port embeds (e.g. reborn-xp, minivmac) in parallel if needed
  await Promise.allSettled(
    appItems
      .filter((item) => !item.embedUrl)
      .map(async (item) => {
        const resolved = await resolveQuenqEmbed(item.id);
        if (resolved?.embedUrl) {
          item.embedUrl = resolved.embedUrl;
        }
      }),
  );

  return [...appItems, ...arcadeItems];
}

export async function getQuenqCatalog(): Promise<QuenqGameItem[]> {
  const now = Date.now();
  if (catalogCache && catalogCache.expiresAt > now) {
    return catalogCache.items;
  }

  if (catalogInFlight) {
    return await catalogInFlight;
  }

  catalogInFlight = buildQuenqCatalog()
    .then((items) => {
      if (items.length > 0) {
        catalogCache = {
          items,
          expiresAt: Date.now() + CACHE_TTL_MS,
        };
      }
      return items;
    })
    .finally(() => {
      catalogInFlight = null;
    });

  return await catalogInFlight;
}

function extractEmbedFromDetailHtml(html: string, pageUrl: string): string | null {
  const $ = load(html);

  const iframeCandidates = $('iframe')
    .map((_, el) => $(el).attr('src') || $(el).attr('data-src') || '')
    .get()
    .map((src) => src.trim())
    .filter(Boolean);

  for (const candidate of iframeCandidates) {
    try {
      const resolvedUrl = new URL(candidate, pageUrl);
      if (resolvedUrl.pathname.toLowerCase().includes('/thumbnails/')) {
        continue;
      }
      const safeUrl = toSafeHttpsUrl(resolvedUrl.toString(), isQuenqHost);
      if (safeUrl) {
        return safeUrl;
      }
    } catch {
      // ignore invalid candidate
    }
  }

  const staticMatches =
    html.match(/https:\/\/(?:static|iii|vc|xp)\.quenq\.com\/[^"'\s<>)]+/gi) || [];

  const nonImageMatches = staticMatches.filter(
    (u) => !/\.(?:jpg|jpeg|png|webp|gif|svg|ico|css|js)(?:$|\?)/i.test(u) && !u.toLowerCase().includes('/thumbnails/'),
  );

  const preferred =
    nonImageMatches.find((u) => /app-js\.html/i.test(u)) ||
    nonImageMatches.find((u) => /\/(?:apps|games)\//i.test(u)) ||
    nonImageMatches[0];

  if (!preferred) return null;
  return toSafeHttpsUrl(preferred, isQuenqHost);
}

export async function resolveQuenqEmbed(idOrSlug: string): Promise<{ embedUrl: string } | null> {
  const raw = String(idOrSlug || '').trim();
  if (!raw) return null;

  let kind: 'apps' | 'arcade' | 'any' = 'any';
  let slug = raw;

  if (/^quenq-app-/i.test(raw)) {
    kind = 'apps';
    slug = raw.slice('quenq-app-'.length);
  } else if (/^quenq-arcade-/i.test(raw)) {
    kind = 'arcade';
    slug = raw.slice('quenq-arcade-'.length);
  }

  slug = slug.toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return null;
  }

  const cacheKey = `${kind}:${slug}`;
  const cached = resolveCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { embedUrl: cached.embedUrl };
  }

  if (kind !== 'arcade' && DIRECT_APP_EMBEDS[slug]) {
    const embedUrl = DIRECT_APP_EMBEDS[slug];
    setBoundedQ(resolveCache, cacheKey, { embedUrl, expiresAt: Date.now() + CACHE_TTL_MS }, 300);
    return { embedUrl };
  }

  const candidatePages =
    kind === 'apps'
      ? [`${QUENQ_BASE}/apps/${encodeURIComponent(slug)}/`]
      : kind === 'arcade'
        ? [`${QUENQ_BASE}/arcade/${encodeURIComponent(slug)}/`]
        : [
            `${QUENQ_BASE}/apps/${encodeURIComponent(slug)}/`,
            `${QUENQ_BASE}/arcade/${encodeURIComponent(slug)}/`,
          ];

  for (const pageUrl of candidatePages) {
    try {
      const html = await fetchQuenqHtml(pageUrl, 8000);
      const embedUrl = extractEmbedFromDetailHtml(html, pageUrl);
      if (embedUrl) {
        setBoundedQ(resolveCache, cacheKey, { embedUrl, expiresAt: Date.now() + CACHE_TTL_MS }, 300);
        return { embedUrl };
      }
    } catch {
      // try next candidate page
    }
  }

  if (kind === 'arcade') {
    const fallbackUrl = `${QUENQ_STATIC_BASE}/games/${encodeURIComponent(slug)}/`;
    return { embedUrl: fallbackUrl };
  }

  return null;
}
