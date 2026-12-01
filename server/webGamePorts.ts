import https from 'node:https';
import { load } from 'cheerio';
import { fetchWithSafeRedirects } from './netGuard.js';
import type { GameCatalogItem } from './gamesProviders.js';
import gameportsFallback from './data/gameportsFallback.json';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 9000;

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 90) || 'game'
  );
}

function toAbsHttps(raw: unknown, base: string): string | null {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return null;
  try {
    const parsed = new URL(val, base);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.text();
}

// ============================================================================
// 1. wasm.rip (https://wasm.rip/games.json) — PC & Indie WASM Ports
// ============================================================================

interface WasmRipEntry {
  id?: number | string;
  name?: string;
  gameUrl?: string;
  imageUrl?: string;
  porter?: string;
  featured?: boolean;
}

export async function getWasmRipCatalog(): Promise<GameCatalogItem[]> {
  try {
    const res = await fetch('https://wasm.rip/games.json', {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return [];
    }
    const data = (await res.json()) as WasmRipEntry[];
    if (!Array.isArray(data)) return [];

    const items: GameCatalogItem[] = [];
    const seen = new Set<string>();
    for (const entry of data) {
      const title = String(entry.name || '').trim();
      const embedUrl = toAbsHttps(entry.gameUrl, 'https://wasm.rip/');
      const thumbnail = toAbsHttps(entry.imageUrl, 'https://wasm.rip/');
      if (!title || !embedUrl || !thumbnail) continue;
      const slug = slugify(title);
      const id = `wr-${entry.id ?? slug}`;
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({
        id,
        title,
        genre: entry.featured ? 'PC Port' : 'Indie',
        platform: 'WASM Port',
        thumbnail,
        description: entry.porter
          ? `${title} — browser WebAssembly port by ${entry.porter}.`
          : `${title} — playable WebAssembly PC port in your browser.`,
        playMode: 'embed',
        embedUrl,
        externalUrl: embedUrl,
        developer: entry.porter || 'wasm.rip',
      });
    }
    return items;
  } catch {
    return [];
  }
}

// ============================================================================
// 2. GamePorts (https://gameports.org/) — Classic PC & 3D Arcade Ports
// ============================================================================

export async function getGamePortsCatalog(): Promise<GameCatalogItem[]> {
  try {
    const html = await fetchHtml('https://gameports.org/');
    const $ = load(html);
    const items: GameCatalogItem[] = [];
    const seen = new Set<string>();

    $('.loop-card-item').each((_i, el) => {
      const card = $(el);
      const link = card.find('a[href]').first();
      const href = link.attr('href') || '';
      const embedUrl = toAbsHttps(href, 'https://gameports.org/');
      const img = card.find('img').first();
      const thumbnail = toAbsHttps(img.attr('src') || img.attr('data-src'), 'https://gameports.org/');
      if (!embedUrl || !thumbnail) return;

      const rawTitle =
        card.find('h2, h3, h4, .title, .name, .game-title').first().text().trim() ||
        img.attr('alt')?.trim() ||
        '';
      const fallbackText = card
        .text()
        .replace(/▶\s*PLAY NOW/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      const title = rawTitle || fallbackText;
      if (!title || title.length < 2) return;

      const slug = slugify(href.replace(/^\/+|\/+$/g, '') || title);
      const id = `gp-${slug}`;
      if (seen.has(id)) return;
      seen.add(id);

      const badgeText = card.find('[class*="badge"], [class*="tag"], [class*="genre"]').first().text().trim();
      const genre = /fps|shooter/i.test(badgeText + ' ' + title)
        ? 'Shooter'
        : /race|racing|nfs|drift/i.test(title)
        ? 'Racing'
        : 'PC Port';

      items.push({
        id,
        title,
        genre,
        platform: 'WebGL / PC Port',
        thumbnail,
        description: `Play ${title} directly in your browser.`,
        playMode: 'embed',
        embedUrl,
        externalUrl: embedUrl,
        developer: 'GamePorts',
      });
    });

    return items.length > 0 ? items : (gameportsFallback as GameCatalogItem[]);
  } catch {
    return gameportsFallback as GameCatalogItem[];
  }
}

// ============================================================================
// 3. CybersZone (https://cyberszone.org/en/) — Browser Classic PC Games
// ============================================================================

export async function getCybersZoneCatalog(): Promise<GameCatalogItem[]> {
  try {
    const html = await fetchHtml('https://cyberszone.org/en/');
    const $ = load(html);
    const items: GameCatalogItem[] = [];
    const seen = new Set<string>();

    $('a[href^="/en/"]').each((_i, el) => {
      const a = $(el);
      const href = (a.attr('href') || '').trim();
      if (!href || href === '/en/' || href.includes('movil') || href.includes('gamepad')) return;

      const embedUrl = toAbsHttps(href, 'https://cyberszone.org');
      if (!embedUrl) return;

      const style = a.find('[style*="background-image"]').attr('style') || a.attr('style') || '';
      const bgMatch = /url\(['"]?([^'")]+)['"]?\)/.exec(style);
      const imgSrc = bgMatch?.[1] || a.find('img').first().attr('src') || '';
      const thumbnail = toAbsHttps(imgSrc, 'https://cyberszone.org');
      if (!thumbnail) return;

      const title =
        a.find('.top-game-name, .game-name, h2, h3, h4').first().text().trim() ||
        a
          .text()
          .replace(/^#\d+\s*/, '')
          .replace(/browser\s*·\s*freePLAY/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
      if (!title || title.length < 2) return;

      const slug = slugify(href.replace(/^\/en\/|\/+$/g, '') || title);
      const id = `cz-${slug}`;
      if (seen.has(id)) return;
      seen.add(id);

      const genre = /gta|saint|vice/i.test(title)
        ? 'Action'
        : /nfs|race|drift|fifa|wwe/i.test(title)
        ? 'Sports & Racing'
        : /cs|counter|halo|shoot/i.test(title)
        ? 'Shooter'
        : 'PC Port';

      items.push({
        id,
        title,
        genre,
        platform: 'WebGL / PC Port',
        thumbnail,
        description: `Play ${title} free in your browser.`,
        playMode: 'embed',
        embedUrl,
        externalUrl: embedUrl,
        developer: 'CybersZone',
      });
    });

    return items;
  } catch {
    return [];
  }
}

// ============================================================================
// 4. Spawnd (https://www.spawnd.gg/en) — Modern Indie Browser Games
// ============================================================================

export async function getSpawndCatalog(): Promise<GameCatalogItem[]> {
  try {
    const html = await fetchHtml('https://www.spawnd.gg/en');
    const $ = load(html);
    const items: GameCatalogItem[] = [];
    const seen = new Set<string>();

    $('a[href^="/en/games/"]').each((_i, el) => {
      const a = $(el);
      const href = (a.attr('href') || '').trim();
      const embedUrl = toAbsHttps(href, 'https://www.spawnd.gg');
      const img = a.find('img').first();
      const thumbnail = toAbsHttps(img.attr('src') || img.attr('data-src'), 'https://www.spawnd.gg');
      const title =
        img.attr('alt')?.trim() ||
        a.find('h2, h3, h4, span, p').first().text().trim() ||
        a.text().replace(/\s+/g, ' ').trim();
      if (!embedUrl || !thumbnail || !title || title.length < 2) return;

      const slug = slugify(href.replace(/^\/en\/games\/|\/+$/g, '') || title);
      const id = `sp-${slug}`;
      if (seen.has(id)) return;
      seen.add(id);

      items.push({
        id,
        title,
        genre: 'Indie',
        platform: 'WebGL / Browser',
        thumbnail,
        description: `Play ${title} directly in your browser on Spawnd.`,
        playMode: 'embed',
        embedUrl,
        externalUrl: embedUrl,
        developer: 'Spawnd',
      });
    });

    return items;
  } catch {
    return [];
  }
}

// ============================================================================
// 5. itch.io Web Games (https://itch.io/games/platform-web)
// ============================================================================

const itchPageUrlById = new Map<string, string>();
const itchResolvedCache = new Map<string, { embedUrl: string; externalUrl?: string; expiresAt: number }>();
const ITCH_RESOLVE_TTL_MS = 30 * 60 * 1000;

function isItchHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'itch.io' || h.endsWith('.itch.io') || h.endsWith('.itch.zone');
}

export async function getItchWebCatalog(): Promise<GameCatalogItem[]> {
  try {
    const html = await fetchHtml('https://itch.io/games/platform-web');
    const $ = load(html);
    const items: GameCatalogItem[] = [];
    const seen = new Set<string>();

    $('.game_cell').each((_i, el) => {
      if (items.length >= 36) return false;
      const cell = $(el);
      const titleLink = cell.find('a.title').first();
      const href = toAbsHttps(titleLink.attr('href'), 'https://itch.io');
      const title = titleLink.text().trim();
      const img = cell.find('img').first();
      const thumbnail = toAbsHttps(img.attr('data-lazy_src') || img.attr('src'), 'https://itch.io');
      if (!href || !title || !thumbnail) return;

      const gameIdAttr = cell.attr('data-game_id')?.trim();
      const id = gameIdAttr ? `itch-${gameIdAttr}` : `itch-${slugify(title)}`;
      if (seen.has(id)) return;
      seen.add(id);

      const author = cell.find('.game_author a').first().text().trim() || 'itch.io';
      const genre = cell.find('.game_genre').first().text().trim() || 'Indie';

      itchPageUrlById.set(id.toLowerCase(), href);

      items.push({
        id,
        title,
        genre,
        platform: 'HTML5 / WebGL',
        thumbnail,
        description: `${title} by ${author} — playable web game.`,
        playMode: 'embed',
        embedUrl: href,
        externalUrl: href,
        developer: author,
      });
    });

    return items;
  } catch {
    return [];
  }
}

export async function resolveItchEmbed(
  id: string,
): Promise<{ embedUrl: string; externalUrl?: string } | null> {
  const key = id.trim().toLowerCase();
  const cached = itchResolvedCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { embedUrl: cached.embedUrl, externalUrl: cached.externalUrl };
  }

  let pageUrl = itchPageUrlById.get(key);
  if (!pageUrl) {
    await getItchWebCatalog();
    pageUrl = itchPageUrlById.get(key);
  }
  if (!pageUrl) return null;

  try {
    const res = await fetchWithSafeRedirects(
      pageUrl,
      { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
      3,
      (parsed) => {
        if (parsed.protocol !== 'https:' || !isItchHost(parsed.hostname)) {
          throw new Error(`Disallowed itch host: ${parsed.hostname}`);
        }
      },
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { embedUrl: pageUrl, externalUrl: pageUrl };
    }
    const html = await res.text();
    const match = /https:\/\/html-classic\.itch\.zone\/html\/[^"'\s\\&<]+/i.exec(html);
    const embedUrl = match ? match[0].replace(/&amp;/g, '&') : pageUrl;
    itchResolvedCache.set(key, {
      embedUrl,
      externalUrl: pageUrl,
      expiresAt: Date.now() + ITCH_RESOLVE_TTL_MS,
    });
    return { embedUrl, externalUrl: pageUrl };
  } catch {
    return { embedUrl: pageUrl, externalUrl: pageUrl };
  }
}

// ============================================================================
// 6. Playhop (https://playhop.com/) — HTML5 & 3D Browser Games (S3 CDN Embed)
// ============================================================================

const PLAYHOP_PAGES = [
  { url: 'https://playhop.com/', defaultGenre: 'Arcade' },
  { url: 'https://playhop.com/app/466242', defaultGenre: 'Action' },
];
const PLAYHOP_RESOLVE_TTL_MS = 30 * 60 * 1000;
const PLAYHOP_CATALOG_TTL_MS = 60 * 60 * 1000;
const playhopResolvedCache = new Map<
  string,
  { embedUrl: string; externalUrl: string; expiresAt: number }
>();
let playhopCatalogCache: { items: GameCatalogItem[]; expiresAt: number } | null = null;

function isPlayhopHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'playhop.com' || host.endsWith('.playhop.com');
}

function fetchPlayhopLargeHeaders(rawUrl: string, redirectsLeft = 3): Promise<string> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      reject(new Error('Invalid Playhop URL'));
      return;
    }
    if (parsed.protocol !== 'https:' || !isPlayhopHost(parsed.hostname)) {
      reject(new Error(`Disallowed Playhop host: ${parsed.hostname}`));
      return;
    }

    const req = https.request(
      parsed,
      {
        family: 4,
        maxHeaderSize: 65536,
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const loc = res.headers.location;
        if (status >= 300 && status < 400 && loc && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(loc, parsed).toString();
          fetchPlayhopLargeHeaders(nextUrl, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`Playhop HTTP ${status}`));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (body.length < 4 * 1024 * 1024) body += chunk;
        });
        res.on('end', () => resolve(body));
      },
    );
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('Playhop request timeout')));
    req.end();
  });
}

function mapPlayhopCategory(catIdsRaw: string, fallback: string): string {
  const ids = catIdsRaw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
  if (ids.includes(8) || ids.includes(1)) return 'Action';
  if (ids.includes(12)) return 'Puzzle';
  if (ids.includes(16) || ids.includes(17)) return 'Sports';
  if (ids.includes(5)) return 'Adventure';
  if (ids.includes(3)) return 'Arcade';
  return fallback;
}

function decodeJsonStringLiteral(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
}

export async function getPlayhopCatalog(): Promise<GameCatalogItem[]> {
  if (playhopCatalogCache && playhopCatalogCache.expiresAt > Date.now()) {
    return playhopCatalogCache.items;
  }

  const items: GameCatalogItem[] = [];
  const seen = new Set<string>();
  const entryRe =
    /"categoryIDs":\[([^\]]*)\],"title":"((?:\\.|[^"\\])+)","appSlug":"([^"]+)","appID":(\d+),[\s\S]{0,900}?"cover":\{"prefix-url":"(https:\/\/static\.playhop\.com\/images\/[^"]+)"/g;

  for (const page of PLAYHOP_PAGES) {
    try {
      const html = await fetchPlayhopLargeHeaders(page.url);
      let matchedOnPage = 0;
      let m: RegExpExecArray | null;
      entryRe.lastIndex = 0;
      while ((m = entryRe.exec(html)) !== null) {
        const catIds = m[1];
        const title = decodeJsonStringLiteral(m[2]).trim();
        const appId = m[4];
        const coverPrefix = m[5];
        if (!title || !appId || !coverPrefix) continue;

        const id = `ph-${appId}`;
        if (seen.has(id)) continue;
        seen.add(id);
        matchedOnPage++;

        const pageUrl = `https://playhop.com/app/${appId}`;
        const thumbnail = `${coverPrefix.replace(/\/+$/, '')}/pjpg464x261`;
        const genre = mapPlayhopCategory(catIds, page.defaultGenre);

        items.push({
          id,
          title,
          genre,
          platform: 'Playhop HTML5',
          thumbnail,
          description: `Play ${title} in your browser.`,
          playMode: 'embed',
          externalUrl: pageUrl,
          developer: 'Playhop',
        });
      }
      if (matchedOnPage === 0) {
        console.warn(`[playhop] 0 matches on ${page.url} (html len=${html.length})`);
      }
      if (items.length >= 20) break;
    } catch (err: any) {
      const msg =
        (Array.isArray(err?.errors) && err.errors.map((e: any) => e?.message || e?.code).join('; ')) ||
        err?.message ||
        err?.code ||
        String(err);
      console.warn(`[playhop] fetch failed for ${page.url}:`, msg);
    }
  }

  if (items.length > 0) {
    playhopCatalogCache = { items, expiresAt: Date.now() + PLAYHOP_CATALOG_TTL_MS };
  }
  return items;
}

export async function resolvePlayhopEmbed(
  id: string,
): Promise<{ embedUrl: string; externalUrl?: string } | null> {
  const m = /^ph-(\d+)$/i.exec(id.trim());
  if (!m) return null;
  const appId = m[1];
  const key = `ph-${appId}`;

  const cached = playhopResolvedCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { embedUrl: cached.embedUrl, externalUrl: cached.externalUrl };
  }

  const pageUrl = `https://playhop.com/app/${appId}`;
  try {
    const html = await fetchPlayhopLargeHeaders(pageUrl);
    const s3Re = new RegExp(
      `https:\\/\\/app-${appId}\\.games\\.s3\\.yandex\\.net\\/${appId}\\/[a-z0-9]+\\/index\\.html[^"'\\s<]*`,
      'i',
    );
    const match = s3Re.exec(html);
    if (!match) return null;

    const embedUrl = match[0].replace(/&amp;/g, '&').replace(/&quot;.*$/, '');
    playhopResolvedCache.set(key, {
      embedUrl,
      externalUrl: pageUrl,
      expiresAt: Date.now() + PLAYHOP_RESOLVE_TTL_MS,
    });
    return { embedUrl, externalUrl: pageUrl };
  } catch {
    return null;
  }
}

// ============================================================================
// 7. VIVERSE (https://www.viverse.com/genre/Game) — 3D / WebGL Browser Games
// ============================================================================

const VIVERSE_GAME_GENRE_URL = 'https://www.viverse.com/genre/Game';
const VIVERSE_CATALOG_TTL_MS = 60 * 60 * 1000;
let viverseCatalogCache: { items: GameCatalogItem[]; expiresAt: number } | null = null;

export async function getViverseCatalog(): Promise<GameCatalogItem[]> {
  if (viverseCatalogCache && viverseCatalogCache.expiresAt > Date.now()) {
    return viverseCatalogCache.items;
  }

  try {
    const res = await fetch(VIVERSE_GAME_GENRE_URL, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      console.warn(`[viverse] HTTP ${res.status}`);
      return [];
    }
    const html = await res.text();
    const normalized = html.replace(/\\"/g, '"');
    const re =
      /"id":"([0-9a-f-]{36})","title":"((?:[^"\\]|\\.)+)","description":"[^"]*","description_plaintext":"((?:[^"\\]|\\.)*)","hub_sid":"([a-zA-Z0-9_-]+)"[\s\S]{0,600}?"image":"(https:\/\/world-assets\.viverse\.com\/assets\/[0-9a-f-]+)"[\s\S]{0,400}?"hubs_url":"(https:\/\/create\.viverse\.com\/[a-zA-Z0-9_-]+)"/g;

    const items: GameCatalogItem[] = [];
    const seen = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(normalized)) !== null) {
      const uuid = m[1];
      const title = decodeJsonStringLiteral(m[2]).trim();
      const desc = decodeJsonStringLiteral(m[3]).trim();
      const hubSid = m[4];
      const imageBase = m[5];
      const embedUrl = toAbsHttps(m[6], 'https://create.viverse.com/');
      if (!title || !hubSid || !embedUrl) continue;

      const id = `vv-${hubSid}`;
      if (seen.has(id)) continue;
      seen.add(id);

      const genre = /vr|horror|escape/i.test(`${title} ${desc}`)
        ? 'Adventure'
        : /race|car|drive|drift/i.test(`${title} ${desc}`)
        ? 'Racing'
        : /shoot|fps|battle|war/i.test(`${title} ${desc}`)
        ? 'Action'
        : '3D / Indie';

      items.push({
        id,
        title,
        genre,
        platform: 'VIVERSE WebGL',
        thumbnail: `${imageBase}?imwidth=640`,
        description: desc || `Play ${title} in 3D WebGL directly in your browser.`,
        playMode: 'embed',
        embedUrl,
        externalUrl: `https://www.viverse.com/world/${uuid}`,
        developer: 'VIVERSE',
      });
    }

    if (items.length > 0) {
      viverseCatalogCache = { items, expiresAt: Date.now() + VIVERSE_CATALOG_TTL_MS };
    } else {
      console.warn(`[viverse] 0 matches in html (len=${html.length})`);
    }
    return items;
  } catch (err) {
    console.warn('[viverse] fetch failed:', err instanceof Error ? err.message : err);
    return [];
  }
}

// ============================================================================
// 8. EasyGames (https://easy-games.io/) — HTML5 & Browser Ports (.embed)
// ============================================================================

const EASYGAMES_URL = 'https://easy-games.io/';
const EASYGAMES_CATALOG_TTL_MS = 60 * 60 * 1000;
let easyGamesCatalogCache: { items: GameCatalogItem[]; expiresAt: number } | null = null;

export async function getEasyGamesCatalog(): Promise<GameCatalogItem[]> {
  if (easyGamesCatalogCache && easyGamesCatalogCache.expiresAt > Date.now()) {
    return easyGamesCatalogCache.items;
  }

  try {
    const html = await fetchHtml(EASYGAMES_URL);
    const $ = load(html);
    const items: GameCatalogItem[] = [];
    const seen = new Set<string>();

    $('a[href]').each((_i, el) => {
      if (items.length >= 120) return;
      const href = ($(el).attr('href') || '').trim();
      if (
        !href.startsWith('/') ||
        href.length < 3 ||
        /^\/(recent|new|hot|trending|games|about|contact|privacy|terms|search|category|tag)\b/i.test(href)
      ) {
        return;
      }

      const img = $(el).find('img').first();
      const rawSrc = img.attr('src') || img.attr('data-src') || '';
      if (!rawSrc || /\.svg$|Logo|favicon/i.test(rawSrc)) return;

      const thumbnail = toAbsHttps(rawSrc, EASYGAMES_URL);
      if (!thumbnail) return;

      const rawTitle = (img.attr('alt') || $(el).text()).replace(/\s+/g, ' ').trim();
      const title = rawTitle.replace(/^Play\s+/i, '').replace(/\s+game$/i, '').trim();
      if (!title || title.length < 2) return;

      const slug = slugify(href.replace(/^\/+|\/+$/g, ''));
      const id = `eg-${slug}`;
      if (seen.has(id)) return;
      seen.add(id);

      const cleanPath = href.replace(/\/+$/, '');
      const externalUrl = toAbsHttps(cleanPath, EASYGAMES_URL);
      const embedUrl = toAbsHttps(`${cleanPath}.embed`, EASYGAMES_URL);
      if (!embedUrl || !externalUrl) return;

      const genre = /race|racing|drift|drive|car|moto|traffic/i.test(title)
        ? 'Racing'
        : /shoot|gun|gta|igi|fortnite|combat|war|sniper|zombie/i.test(title)
        ? 'Action'
        : /puzzle|block|chess|sudoku|2048|word|solitaire/i.test(title)
        ? 'Puzzle'
        : /soccer|football|basket|golf|tennis|pool|sport/i.test(title)
        ? 'Sports'
        : /adventure|escape|craft|parkour|horror/i.test(title)
        ? 'Adventure'
        : 'Arcade';

      items.push({
        id,
        title,
        genre,
        platform: 'EasyGames HTML5',
        thumbnail,
        description: `Play ${title} directly in your browser.`,
        playMode: 'embed',
        embedUrl,
        externalUrl,
        developer: 'EasyGames',
      });
    });

    if (items.length > 0) {
      easyGamesCatalogCache = { items, expiresAt: Date.now() + EASYGAMES_CATALOG_TTL_MS };
    }
    return items;
  } catch (err) {
    console.warn('[easygames] fetch failed:', err instanceof Error ? err.message : err);
    return [];
  }
}

// ============================================================================
// 9. CoolGamesFree (https://coolgamesfree.org/) — HTML5 & IO Games (.embed)
// ============================================================================

const COOLGAMESFREE_URL = 'https://coolgamesfree.org/';
const COOLGAMESFREE_CATALOG_TTL_MS = 60 * 60 * 1000;
let coolGamesFreeCache: { items: GameCatalogItem[]; expiresAt: number } | null = null;

export async function getCoolGamesFreeCatalog(): Promise<GameCatalogItem[]> {
  if (coolGamesFreeCache && coolGamesFreeCache.expiresAt > Date.now()) {
    return coolGamesFreeCache.items;
  }

  try {
    const res = await fetch(COOLGAMESFREE_URL, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      console.warn(`[coolgamesfree] HTTP ${res.status}`);
      return [];
    }
    const html = await res.text();
    const $ = load(html);
    const items: GameCatalogItem[] = [];
    const seen = new Set<string>();

    $('a[href]').each((_i, el) => {
      if (items.length >= 120) return;
      const href = ($(el).attr('href') || '').trim();
      if (
        !href.startsWith('/') ||
        href.length < 3 ||
        /^\/(recent|new|hot|trending|games|about|contact|privacy|terms|search|category|tag)\b/i.test(href)
      ) {
        return;
      }

      const img = $(el).find('img').first();
      const dataSrc = img.attr('data-src') || img.attr('data-original') || '';
      const rawSrc = dataSrc || img.attr('src') || '';
      if (!rawSrc || /pixel\.png|\.svg$|logo|favicon/i.test(rawSrc)) return;

      const thumbnail = toAbsHttps(rawSrc, COOLGAMESFREE_URL);
      if (!thumbnail) return;

      const rawTitle = (
        img.attr('title') ||
        img.attr('alt') ||
        $(el).text()
      )
        .replace(/\s+/g, ' ')
        .trim();
      const title = rawTitle.replace(/\s+image$/i, '').trim();
      if (!title || title.length < 2) return;

      const slug = slugify(href.replace(/^\/+|\/+$/g, ''));
      const id = `cgf-${slug}`;
      if (seen.has(id)) return;
      seen.add(id);

      const cleanPath = href.replace(/\/+$/, '');
      const externalUrl = toAbsHttps(cleanPath, COOLGAMESFREE_URL);
      const embedUrl = toAbsHttps(`${cleanPath}.embed`, COOLGAMESFREE_URL);
      if (!embedUrl || !externalUrl) return;

      const genre = /race|racing|drift|drive|car|moto|traffic/i.test(title)
        ? 'Racing'
        : /shoot|gun|gta|combat|war|sniper|zombie|\.io/i.test(title)
        ? 'Action'
        : /puzzle|block|chess|sudoku|2048|word|solitaire/i.test(title)
        ? 'Puzzle'
        : /soccer|football|basket|golf|tennis|pool|sport/i.test(title)
        ? 'Sports'
        : /adventure|escape|craft|parkour|horror/i.test(title)
        ? 'Adventure'
        : 'Arcade';

      items.push({
        id,
        title,
        genre,
        platform: 'CoolGamesFree HTML5',
        thumbnail,
        description: `Play ${title} directly in your browser.`,
        playMode: 'embed',
        embedUrl,
        externalUrl,
        developer: 'CoolGamesFree',
      });
    });

    if (items.length > 0) {
      coolGamesFreeCache = { items, expiresAt: Date.now() + COOLGAMESFREE_CATALOG_TTL_MS };
    } else {
      console.warn(`[coolgamesfree] 0 matches in html (len=${html.length})`);
    }
    return items;
  } catch (err) {
    console.warn('[coolgamesfree] fetch failed:', err instanceof Error ? err.message : err);
    return [];
  }
}
