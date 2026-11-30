const KRYO_ORIGIN = 'https://kryo.to';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 10000;
const CATALOG_TTL_MS = 60 * 60 * 1000;
const DETAIL_TTL_MS = 30 * 60 * 1000;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,120}$/i;

export interface DownloadableGameItem {
  slug: string;
  title: string;
  cover: string;
  coverVertical: string;
  description: string;
  genres: string[];
  downloadSize?: string;
}

export interface GameDownloadLink {
  url: string;
  host: string;
  label: string;
  name?: string;
}

export interface GameCompatibilityPlatform {
  platform: string;
  status: string;
  reportsCount: number;
  osVersion?: string;
  instructions?: string;
}

export interface RelatedGameCard {
  slug: string;
  title: string;
  cover: string;
  coverVertical: string;
  description: string;
  genres: string[];
}

export interface DownloadableGameDetail {
  slug: string;
  cover?: string;
  coverVertical?: string;
  description?: string;
  aboutParagraphs?: string[];
  developer?: string;
  releaseYear?: number;
  genres?: string[];
  rating?: number;
  version?: string;
  sourceGroup?: string;
  dlc?: string;
  addedAt?: string;
  platformBadges?: string[];
  importantNote?: string;
  features?: string[];
  screenshots?: string[];
  systemRequirements?: {
    minimum: string[];
    recommended: string[];
  };
  compatibility?: {
    headline?: string;
    platforms: GameCompatibilityPlatform[];
  };
  seriesGames?: RelatedGameCard[];
  similarGames?: RelatedGameCard[];
  downloadSize?: string;
  installSize?: string;
  links: GameDownloadLink[];
}

function humanizeSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

let catalogCache: { items: DownloadableGameItem[]; expiresAt: number } | null = null;
let catalogInflight: Promise<DownloadableGameItem[]> | null = null;
const searchCache = new Map<string, { items: DownloadableGameItem[]; expiresAt: number }>();
const SEARCH_TTL_MS = 10 * 60 * 1000;
const detailCache = new Map<string, { detail: DownloadableGameDetail; expiresAt: number }>();

function stripUpstreamBranding(text: string): string {
  return text
    .replace(/\{\/?[a-z]+\}/gi, '')
    .replace(/\b(?:kryoto|kryo\.to|kryo)\b/gi, '')
    .replace(/\s+-\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x2F;/g, '/')
    .replace(/&nbsp;/g, ' ');
}

function extractLiList(htmlBlock: string): string[] {
  const items: string[] = [];
  const re = /<li[^>]*>([\s\S]*?)<\/li>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(htmlBlock)) !== null) {
    const clean = stripUpstreamBranding(
      decodeBasicEntities(m[1].replace(/<[^>]+>/g, ' '))
    );
    if (clean) items.push(clean);
  }
  return items;
}

function extractRelatedCards(sectionText: string, currentSlug: string): RelatedGameCard[] {
  const cards: RelatedGameCard[] = [];
  const seen = new Set<string>([currentSlug]);
  const hrefRe = /"href":"\/game\/([a-z0-9-]+)"/gi;
  let m: RegExpExecArray | null;
  while ((m = hrefRe.exec(sectionText)) !== null) {
    const slug = m[1];
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const chunk = sectionText.slice(m.index, m.index + 3200);
    const titleMatch = /"title":"([^"]+)"/.exec(chunk) || /"h3"[^}]*"children":"([^"]+)"/.exec(chunk);
    const srcMatch = /"src":"(https:\/\/[^"]+)"/.exec(chunk);
    const descMatch = /line-clamp-2[^}]*"children":"([^"]+)"/.exec(chunk);
    const genres: string[] = [];
    const genreRe = /"span","([^"]+)",\{"className":"border border-border[^"]*","children":"([^"]+)"\}/g;
    let gm: RegExpExecArray | null;
    while ((gm = genreRe.exec(chunk)) !== null && genres.length < 4) {
      const g = stripUpstreamBranding(gm[2]);
      if (g && !genres.includes(g)) genres.push(g);
    }
    const cover = toSafeHttps(srcMatch?.[1]) || '';
    const steamMatch = /steam\/apps\/(\d+)/i.exec(cover);
    const coverVertical = steamMatch
      ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamMatch[1]}/library_600x900.jpg`
      : cover;
    const title = stripUpstreamBranding(titleMatch?.[1] || humanizeSlug(slug));
    const description = stripUpstreamBranding(descMatch?.[1] || '');
    if (title) {
      cards.push({ slug, title, cover, coverVertical, description, genres });
    }
    if (cards.length >= 6) break;
  }
  return cards;
}

function toSafeHttps(raw: unknown, base?: string): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return '';
  try {
    const parsed = base ? new URL(val, base) : new URL(val);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function extractBalancedJsonArray(src: string, bracketStart: number): string | null {
  if (src[bracketStart] !== '[') return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = bracketStart; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return src.slice(bracketStart, i + 1);
      }
    }
  }
  return null;
}

function unescapeNextFlightChunk(raw: string): string {
  return raw
    .replace(/\\"/g, '"')
    .replace(/\\n/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\\/g, '\\');
}

async function fetchSitemapSlugs(): Promise<string[]> {
  try {
    const res = await fetch(`${KRYO_ORIGIN}/sitemap.xml`, {
      headers: { 'User-Agent': UA, Accept: 'application/xml,text/xml,*/*' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return [];
    }
    const xml = await res.text();
    const slugs: string[] = [];
    const re = /<loc>https:\/\/kryo\.to\/game\/([a-z0-9-]+)<\/loc>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) !== null) {
      if (SLUG_RE.test(m[1])) slugs.push(m[1]);
    }
    return slugs;
  } catch {
    return [];
  }
}

async function buildCatalog(): Promise<DownloadableGameItem[]> {
  const [catalogRes, sitemapSlugs] = await Promise.all([
    fetch(`${KRYO_ORIGIN}/catalog`, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }).catch(() => null),
    fetchSitemapSlugs(),
  ]);

  const items: DownloadableGameItem[] = [];
  const seen = new Set<string>();

  if (catalogRes && catalogRes.ok) {
    const html = await catalogRes.text();
    const marker = '\\"initialCards\\":[';
    const idx = html.indexOf(marker);
    if (idx !== -1) {
      const bracketIdx = idx + marker.length - 1;
      const sliceEnd = html.indexOf('</script>', bracketIdx);
      const rawSlice = html.slice(bracketIdx, sliceEnd > bracketIdx ? sliceEnd : bracketIdx + 300000);
      const unescaped = unescapeNextFlightChunk(rawSlice);
      const jsonArrayStr = extractBalancedJsonArray(unescaped, 0);
      if (jsonArrayStr) {
        try {
          const parsed = JSON.parse(jsonArrayStr) as any[];
          if (Array.isArray(parsed)) {
            for (const card of parsed) {
              const slug = String(card?.slug || '').trim();
              const title = stripUpstreamBranding(String(card?.title || ''));
              const cover = toSafeHttps(card?.cover);
              const coverVertical = toSafeHttps(card?.cover_vertical) || cover;
              if (!slug || !SLUG_RE.test(slug) || !title || !cover) continue;
              if (seen.has(slug)) continue;
              seen.add(slug);

              const genres = Array.isArray(card?.genres)
                ? card.genres.map((g: unknown) => String(g || '').trim()).filter(Boolean).slice(0, 3)
                : [];

              items.push({
                slug,
                title,
                cover,
                coverVertical,
                description:
                  stripUpstreamBranding(String(card?.short || card?.description || '')) ||
                  `${title} — PC Game Download.`,
                genres: genres.length > 0 ? genres : ['PC Game'],
                ...(card?.downloadSize ? { downloadSize: String(card.downloadSize).trim() } : {}),
              });
            }
          }
        } catch {
          // ignore malformed initialCards
        }
      }
    }
  } else if (catalogRes) {
    await catalogRes.body?.cancel().catch(() => {});
  }

  for (const slug of sitemapSlugs) {
    if (seen.has(slug)) continue;
    seen.add(slug);
    const title = humanizeSlug(slug);
    items.push({
      slug,
      title,
      cover: '',
      coverVertical: '',
      description: `${title} — PC Game Download.`,
      genres: ['PC Game'],
    });
  }

  return items;
}

async function fetchKryoSearch(query: string): Promise<DownloadableGameItem[]> {
  const key = query.toLowerCase();
  const cached = searchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  try {
    const res = await fetch(
      `${KRYO_ORIGIN}/api/games/search?q=${encodeURIComponent(query)}`,
      {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return [];
    }
    const json = (await res.json()) as { results?: any[] };
    const results = Array.isArray(json?.results) ? json.results : [];
    const items: DownloadableGameItem[] = [];
    const seen = new Set<string>();

    for (const r of results) {
      const slug = String(r?.slug || '').trim();
      const title = stripUpstreamBranding(String(r?.title || ''));
      const cover = toSafeHttps(r?.cover_horizontal || r?.cover);
      const coverVertical = toSafeHttps(r?.cover_vertical) || cover;
      if (!slug || !SLUG_RE.test(slug) || !title || seen.has(slug)) continue;
      seen.add(slug);

      const genres = Array.isArray(r?.genres)
        ? r.genres.map((g: unknown) => String(g || '').trim()).filter(Boolean).slice(0, 3)
        : [];
      const dev = r?.developer ? String(r.developer).trim() : '';

      items.push({
        slug,
        title,
        cover,
        coverVertical,
        description:
          stripUpstreamBranding(String(r?.short || r?.description || '')) ||
          (dev ? `${title} by ${dev} — PC Game Download.` : `${title} — PC Game Download.`),
        genres: genres.length > 0 ? genres : ['PC Game'],
        ...(r?.download_size ? { downloadSize: String(r.download_size).trim() } : {}),
      });
    }

    if (items.length > 0) {
      if (searchCache.size >= 100) {
        const oldest = searchCache.keys().next().value;
        if (oldest !== undefined) searchCache.delete(oldest);
      }
      searchCache.set(key, { items, expiresAt: Date.now() + SEARCH_TTL_MS });
    }
    return items;
  } catch {
    return [];
  }
}

export async function getDownloadableGamesCatalog(query?: string): Promise<DownloadableGameItem[]> {
  const now = Date.now();
  let items: DownloadableGameItem[];

  if (catalogCache && catalogCache.expiresAt > now) {
    items = catalogCache.items;
  } else if (catalogInflight) {
    items = await catalogInflight;
  } else {
    catalogInflight = buildCatalog()
      .then((list) => {
        if (list.length > 0) {
          catalogCache = { items: list, expiresAt: Date.now() + CATALOG_TTL_MS };
        }
        return list;
      })
      .catch(() => catalogCache?.items ?? [])
      .finally(() => {
        catalogInflight = null;
      });
    items = await catalogInflight;
  }

  const q = String(query || '').trim();
  if (!q) return items;

  const qLower = q.toLowerCase();
  const [remoteHits] = await Promise.all([fetchKryoSearch(q)]);
  const localHits = items.filter(
    (item) =>
      item.title.toLowerCase().includes(qLower) ||
      item.description.toLowerCase().includes(qLower) ||
      item.genres.some((g) => g.toLowerCase().includes(qLower))
  );

  // Merge remote search hits (with full covers & alias matching like "gta") first, then local matches
  const merged: DownloadableGameItem[] = [];
  const seen = new Set<string>();
  for (const hit of [...remoteHits, ...localHits]) {
    if (seen.has(hit.slug)) continue;
    seen.add(hit.slug);
    merged.push(hit);
  }
  return merged;
}

export async function getDownloadableGameDetail(rawSlug: string): Promise<DownloadableGameDetail | null> {
  const slug = rawSlug.trim();
  if (!SLUG_RE.test(slug)) return null;

  const cached = detailCache.get(slug);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.detail;
  }

  try {
    const res = await fetch(`${KRYO_ORIGIN}/game/${encodeURIComponent(slug)}`, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    const html = await res.text();
    const unescaped = unescapeNextFlightChunk(html);

    const dlSizeMatch = /"downloadSize"\s*:\s*"([^"]+)"/.exec(unescaped);
    const instSizeMatch = /"installSize"\s*:\s*"([^"]+)"/.exec(unescaped);
    const steamAppMatch = /steam\/apps\/(\d+)/i.exec(unescaped);
    const headerImgMatch = /https:\/\/shared\.akamai\.steamstatic\.com\/store_item_assets\/steam\/apps\/\d+\/[^"'\s\\&]*header\.jpg[^"'\s\\&]*/i.exec(
      unescaped
    );
    const ogDescMatch = /name="description"\s+content="([^"]+)"/i.exec(html);
    const cover =
      toSafeHttps(headerImgMatch?.[0]) ||
      (steamAppMatch ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamAppMatch[1]}/header.jpg` : '');
    const coverVertical = steamAppMatch
      ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamAppMatch[1]}/library_600x900.jpg`
      : cover;
    const description = ogDescMatch?.[1] ? stripUpstreamBranding(ogDescMatch[1]) : '';

    // Parse LD+JSON for genres, release year, developer, and full multi-paragraph description
    let ldGenres: string[] = [];
    let ldYear: number | undefined;
    let ldDeveloper = '';
    let ldDescription = '';
    const ldMatch = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i.exec(html);
    if (ldMatch?.[1]) {
      try {
        const ld = JSON.parse(ldMatch[1]) as {
          genre?: string[];
          datePublished?: string;
          author?: { name?: string };
          description?: string;
        };
        if (Array.isArray(ld.genre)) {
          ldGenres = ld.genre.map((g) => stripUpstreamBranding(String(g))).filter(Boolean);
        }
        if (ld.datePublished) {
          const y = parseInt(String(ld.datePublished), 10);
          if (y >= 1970 && y <= 2100) ldYear = y;
        }
        if (ld.author?.name) ldDeveloper = stripUpstreamBranding(String(ld.author.name));
        if (ld.description) ldDescription = stripUpstreamBranding(String(ld.description));
      } catch {
        // ignore malformed ld+json
      }
    }

    const devMatch = /"developer"\s*:\s*"([^"]+)"/.exec(unescaped);
    const developer = devMatch?.[1] ? stripUpstreamBranding(devMatch[1]) : ldDeveloper;

    const yearMatch = /"year"\s*:\s*(\d{4})/.exec(unescaped);
    const releaseYear = yearMatch?.[1] ? parseInt(yearMatch[1], 10) : ldYear;

    const ratingMatch = /"rating"\s*:\s*(\d{1,3})/.exec(unescaped);
    const rating = ratingMatch?.[1] ? Math.min(100, Math.max(0, parseInt(ratingMatch[1], 10))) : undefined;

    const versionMatch =
      /"slug"\s*:\s*"[^"]+"\s*,\s*"title"\s*:\s*"[^"]+"\s*,\s*"version"\s*:\s*"([^"]+)"/.exec(unescaped) ||
      /"version"\s*:\s*"([^"]+)"\s*,\s*"primaryId"/.exec(unescaped);
    const version = versionMatch?.[1] ? stripUpstreamBranding(versionMatch[1]) : undefined;

    const sourceMatch = /"source"\s*:\s*"([^"]+)"/.exec(unescaped);
    const sourceGroup = sourceMatch?.[1] ? stripUpstreamBranding(sourceMatch[1]) : undefined;

    const dlcMatch = /"children":"DLC"[\s\S]{0,200}?"children":"([^"]+)"/.exec(unescaped);
    const dlc = dlcMatch?.[1] ? stripUpstreamBranding(dlcMatch[1]) : undefined;

    const createdMatch = /"created_at"\s*:\s*"(\d{4}-\d{2}-\d{2}T[^"]+)"/.exec(unescaped);
    let addedAt: string | undefined;
    if (createdMatch?.[1]) {
      const d = new Date(createdMatch[1]);
      if (!Number.isNaN(d.getTime())) {
        addedAt = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      }
    }

    // Platform badges (Linux, Steam Deck, Controller)
    const platformBadges: string[] = [];
    const badgeDefs: Array<[RegExp, string]> = [
      [/\["\$","li","deck",\{[^}]*"title":"([^":]+)/i, 'Deck Playable'],
      [/\["\$","li","linux",\{[^}]*"title":"([^":]+)/i, 'Runs on Linux'],
      [/\["\$","li","controller",\{[^}]*"title":"([^":]+)/i, 'Controller Support'],
    ];
    for (const [re, fallbackLabel] of badgeDefs) {
      const bm = re.exec(unescaped);
      if (bm) {
        const label = stripUpstreamBranding(bm[1] || fallbackLabel) || fallbackLabel;
        if (!platformBadges.includes(label)) platformBadges.push(label);
      }
    }

    // Important note / pinned admin notice
    let importantNote: string | undefined;
    const noteMatch =
      /\["\$","\$L\d+",null,\{"text":"((?:[^"\\]|\\.)+)","className":"\$undefined","links":true/i.exec(
        unescaped
      );
    if (noteMatch?.[1]) {
      const cleanedNote = stripUpstreamBranding(noteMatch[1].replace(/\\"/g, '"'));
      if (cleanedNote) importantNote = cleanedNote;
    }

    // Full multi-paragraph About text
    const fullDescRaw = ldDescription || description;
    const aboutParagraphs = fullDescRaw
      .split(/\n{2,}|\r\n\r\n/)
      .map((p) => stripUpstreamBranding(p))
      .filter(Boolean);

    // Features list
    const features: string[] = [];
    const featuresIdx = unescaped.indexOf('"children":"features"');
    if (featuresIdx !== -1) {
      const featSlice = unescaped.slice(featuresIdx, featuresIdx + 3500);
      const featEnd = featSlice.indexOf('</ul>');
      const bounded = featEnd !== -1 ? featSlice.slice(0, featEnd) : featSlice;
      const featRe = /\["\$","li","([^"]+)"/g;
      let fm: RegExpExecArray | null;
      while ((fm = featRe.exec(bounded)) !== null && features.length < 20) {
        const cleanFeat = stripUpstreamBranding(fm[1]);
        if (cleanFeat && !features.includes(cleanFeat)) features.push(cleanFeat);
      }
    }

    // Screenshots
    const screenshots: string[] = [];
    const ssMarker = '"screenshots":[';
    const ssIdx = unescaped.indexOf(ssMarker);
    if (ssIdx !== -1) {
      const arrStr = extractBalancedJsonArray(unescaped, ssIdx + ssMarker.length - 1);
      if (arrStr) {
        try {
          const rawShots = JSON.parse(arrStr) as unknown[];
          const seenShots = new Set<string>();
          for (const item of rawShots) {
            const safeUrl = toSafeHttps(item);
            if (!safeUrl || seenShots.has(safeUrl)) continue;
            seenShots.add(safeUrl);
            screenshots.push(safeUrl);
            if (screenshots.length >= 16) break;
          }
        } catch {
          // ignore malformed screenshots
        }
      }
    }

    // System Requirements (Minimum & Recommended)
    const minMatch = /Minimum<\/p><ul[^>]*>([\s\S]*?)<\/ul>/i.exec(unescaped);
    const recMatch = /Recommended<\/p><ul[^>]*>([\s\S]*?)<\/ul>/i.exec(unescaped);
    const minimumReq = minMatch?.[1] ? extractLiList(minMatch[1]) : [];
    const recommendedReq = recMatch?.[1] ? extractLiList(recMatch[1]) : [];

    // Compatibility matrix
    let compatibility: DownloadableGameDetail['compatibility'];
    const headlineMatch = /"verification":"[^"]+","headline":"([^"]+)"/.exec(unescaped);
    const reportsMarker = '"reports":[';
    const reportsIdx = unescaped.indexOf(reportsMarker);
    const platformsList: GameCompatibilityPlatform[] = [];
    if (reportsIdx !== -1 || headlineMatch) {
      let rawReports: Array<{
        platform?: string;
        outcome?: string;
        env?: { osVersion?: string };
        instructions?: string | null;
      }> = [];
      if (reportsIdx !== -1) {
        const repArr = extractBalancedJsonArray(unescaped, reportsIdx + reportsMarker.length - 1);
        if (repArr) {
          try {
            rawReports = JSON.parse(repArr);
          } catch {
            try {
              const sanitizedRepArr = repArr
                .replace(/\r/g, '\\r')
                .replace(/\n/g, '\\n')
                .replace(/\t/g, '\\t');
              rawReports = JSON.parse(sanitizedRepArr);
            } catch {
              // Fallback regex extraction when tester notes/instructions contain unescaped quotes
              const repRe = /"platform":"(windows|linux|deck|macos)","outcome":"([^"]+)"[\s\S]{0,600}?"env":(\{[^}]*\})[\s\S]{0,300}?"instructions":(null|"[\s\S]*?"),"issues"/gi;
              let rm: RegExpExecArray | null;
              while ((rm = repRe.exec(repArr)) !== null) {
                let osVersion: string | undefined;
                const osMatch = /"osVersion":"([^"]+)"/.exec(rm[3]);
                if (osMatch?.[1]) osVersion = osMatch[1];
                const rawInstr = rm[4] === 'null' ? null : rm[4].slice(1, -1);
                rawReports.push({
                  platform: rm[1],
                  outcome: rm[2],
                  ...(osVersion ? { env: { osVersion } } : {}),
                  ...(rawInstr ? { instructions: rawInstr } : {}),
                });
              }
            }
          }
        }
      }
      const platformKeys: Array<[string, string]> = [
        ['windows', 'Windows'],
        ['linux', 'Linux'],
        ['deck', 'Steam Deck'],
        ['macos', 'macOS'],
      ];
      for (const [key, label] of platformKeys) {
        const matching = rawReports.filter((r) => String(r?.platform || '').toLowerCase() === key);
        if (matching.length === 0) {
          platformsList.push({ platform: label, status: 'Not tested', reportsCount: 0 });
        } else {
          const first = matching[0];
          const outcome = String(first?.outcome || '').toLowerCase();
          const status =
            outcome === 'works'
              ? 'Working'
              : outcome === 'setup'
                ? 'Working, setup needed'
                : outcome === 'broken'
                  ? 'Not working'
                  : 'Tested';
          const osVersion = first?.env?.osVersion ? stripUpstreamBranding(first.env.osVersion) : undefined;
          const instructions = first?.instructions
            ? stripUpstreamBranding(first.instructions.replace(/\\"/g, '"'))
            : undefined;
          platformsList.push({
            platform: label,
            status,
            reportsCount: matching.length,
            ...(osVersion ? { osVersion } : {}),
            ...(instructions ? { instructions } : {}),
          });
        }
      }
      compatibility = {
        ...(headlineMatch?.[1] ? { headline: stripUpstreamBranding(headlineMatch[1]) } : {}),
        platforms: platformsList,
      };
    }

    // Related Games: In this series & More like this
    let seriesGames: RelatedGameCard[] = [];
    let similarGames: RelatedGameCard[] = [];
    const seriesIdx = unescaped.indexOf('In this series');
    const moreIdx = unescaped.indexOf('More like this');
    if (seriesIdx !== -1) {
      const seriesEnd = moreIdx !== -1 && moreIdx > seriesIdx ? moreIdx : seriesIdx + 12000;
      seriesGames = extractRelatedCards(unescaped.slice(seriesIdx, seriesEnd), slug);
    }
    if (moreIdx !== -1) {
      const moreChunk = unescaped.slice(moreIdx, moreIdx + 24000);
      similarGames = extractRelatedCards(moreChunk, slug);
    }

    const linksMarker = '"links":[';
    const linksIdx = unescaped.indexOf(linksMarker);
    const links: GameDownloadLink[] = [];
    const seenUrls = new Set<string>();

    if (linksIdx !== -1) {
      const arrStr = extractBalancedJsonArray(unescaped, linksIdx + linksMarker.length - 1);
      if (arrStr) {
        try {
          const rawLinks = JSON.parse(arrStr) as Array<{
            url?: string;
            host?: string;
            name?: string;
            label?: string;
          }>;
          for (const entry of rawLinks) {
            const url = toSafeHttps(entry?.url, KRYO_ORIGIN);
            if (!url || seenUrls.has(url)) continue;
            seenUrls.add(url);
            const rawHost = stripUpstreamBranding(String(entry?.host || ''));
            const host = rawHost || 'Direct Mirror';
            const rawLabel = stripUpstreamBranding(String(entry?.label || ''));
            const label = rawLabel || `${host} Download`;
            const name = entry?.name ? stripUpstreamBranding(String(entry.name)) : undefined;
            links.push({ url, host, label, ...(name ? { name } : {}) });
          }
        } catch {
          // ignore malformed links block
        }
      }
    }

    const detail: DownloadableGameDetail = {
      slug,
      ...(cover ? { cover } : {}),
      ...(coverVertical ? { coverVertical } : {}),
      ...(description ? { description } : {}),
      ...(aboutParagraphs.length > 0 ? { aboutParagraphs } : {}),
      ...(developer ? { developer } : {}),
      ...(releaseYear ? { releaseYear } : {}),
      ...(ldGenres.length > 0 ? { genres: ldGenres } : {}),
      ...(rating !== undefined ? { rating } : {}),
      ...(version ? { version } : {}),
      ...(sourceGroup ? { sourceGroup } : {}),
      ...(dlc ? { dlc } : {}),
      ...(addedAt ? { addedAt } : {}),
      ...(platformBadges.length > 0 ? { platformBadges } : {}),
      ...(importantNote ? { importantNote } : {}),
      ...(features.length > 0 ? { features } : {}),
      ...(screenshots.length > 0 ? { screenshots } : {}),
      ...(minimumReq.length > 0 || recommendedReq.length > 0
        ? { systemRequirements: { minimum: minimumReq, recommended: recommendedReq } }
        : {}),
      ...(compatibility ? { compatibility } : {}),
      ...(seriesGames.length > 0 ? { seriesGames } : {}),
      ...(similarGames.length > 0 ? { similarGames } : {}),
      ...(dlSizeMatch?.[1] ? { downloadSize: dlSizeMatch[1] } : {}),
      ...(instSizeMatch?.[1] ? { installSize: instSizeMatch[1] } : {}),
      links,
    };

    if (catalogCache && (cover || description)) {
      const existing = catalogCache.items.find((i) => i.slug === slug);
      if (existing) {
        if (!existing.cover && cover) existing.cover = cover;
        if (!existing.coverVertical && coverVertical) existing.coverVertical = coverVertical;
        if (description && existing.description.endsWith('— PC Game Download.')) {
          existing.description = description;
        }
      }
    }

    if (links.length > 0) {
      if (detailCache.size >= 150) {
        const oldest = detailCache.keys().next().value;
        if (oldest !== undefined) detailCache.delete(oldest);
      }
      detailCache.set(slug, { detail, expiresAt: Date.now() + DETAIL_TTL_MS });
    }

    return detail;
  } catch {
    return null;
  }
}
