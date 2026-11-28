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

export interface DownloadableGameDetail {
  slug: string;
  downloadSize?: string;
  installSize?: string;
  links: GameDownloadLink[];
}

let catalogCache: { items: DownloadableGameItem[]; expiresAt: number } | null = null;
let catalogInflight: Promise<DownloadableGameItem[]> | null = null;
const detailCache = new Map<string, { detail: DownloadableGameDetail; expiresAt: number }>();

function stripUpstreamBranding(text: string): string {
  return text
    .replace(/\b(?:kryoto|kryo\.to|kryo)\b/gi, '')
    .replace(/\s+-\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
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

async function buildCatalog(): Promise<DownloadableGameItem[]> {
  const res = await fetch(`${KRYO_ORIGIN}/catalog`, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return [];
  }

  const html = await res.text();
  const marker = '\\"initialCards\\":[';
  const idx = html.indexOf(marker);
  if (idx === -1) return [];

  const bracketIdx = idx + marker.length - 1;
  // Extract the escaped slice up to the closing script/flight boundary
  const sliceEnd = html.indexOf('</script>', bracketIdx);
  const rawSlice = html.slice(bracketIdx, sliceEnd > bracketIdx ? sliceEnd : bracketIdx + 300000);
  const unescaped = unescapeNextFlightChunk(rawSlice);
  const jsonArrayStr = extractBalancedJsonArray(unescaped, 0);
  if (!jsonArrayStr) return [];

  let parsed: any[] = [];
  try {
    parsed = JSON.parse(jsonArrayStr);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const items: DownloadableGameItem[] = [];
  const seen = new Set<string>();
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
      description: stripUpstreamBranding(String(card?.short || card?.description || '')) || `${title} — PC Game Download.`,
      genres: genres.length > 0 ? genres : ['PC Game'],
      ...(card?.downloadSize ? { downloadSize: String(card.downloadSize).trim() } : {}),
    });
  }

  return items;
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

  const q = String(query || '').trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (item) =>
      item.title.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.genres.some((g) => g.toLowerCase().includes(q))
  );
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
      ...(dlSizeMatch?.[1] ? { downloadSize: dlSizeMatch[1] } : {}),
      ...(instSizeMatch?.[1] ? { installSize: instSizeMatch[1] } : {}),
      links,
    };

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
