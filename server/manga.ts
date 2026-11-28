import type { Request, Response } from 'express';
import { load } from 'cheerio';
import {
  fetchWithSafeRedirectsDetailed,
  InvalidUrlError,
  SsrfBlockedError,
} from './netGuard.js';
import type { MangaChapter, MangaItem } from '../src/types/media.js';

const MANGAPILL_ORIGIN = 'https://mangapill.com';
const MANGADEX_API = 'https://api.mangadex.org';
const MANGADEX_ORIGIN = 'https://mangadex.org/';
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

const UPSTREAM_TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes
const PAGES_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes (< MangaDex 15m at-home token window)
const MAX_CACHE_ENTRIES = 200;
const MAX_MANGA_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB

const ALLOWED_IMAGE_EXACT_HOSTS = new Set([
  'mangapill.com',
  'cdn.readdetectiveconan.com',
  'readdetectiveconan.com',
  'mangadex.org',
  'uploads.mangadex.org',
]);

const ALLOWED_UPSTREAM_HOSTS = new Set([
  'mangapill.com',
  'www.mangapill.com',
  'api.mangadex.org',
]);

class DisallowedMangaHostError extends SsrfBlockedError {}

class BoundedLruCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number
  ) {}

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    this.store.delete(key);
    const now = Date.now();
    for (const [k, v] of this.store) {
      if (v.expiresAt <= now) {
        this.store.delete(k);
      }
    }
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: now + this.ttlMs });
  }
}

export interface MangaDetailResult {
  manga: MangaItem;
  chapters: MangaChapter[];
}

export interface MangaPagesResult {
  pages: string[];
  title?: string;
}

const catalogCache = new BoundedLruCache<MangaItem[]>(MAX_CACHE_ENTRIES, CACHE_TTL_MS);
const detailCache = new BoundedLruCache<MangaDetailResult>(MAX_CACHE_ENTRIES, CACHE_TTL_MS);
const pagesCache = new BoundedLruCache<MangaPagesResult>(MAX_CACHE_ENTRIES, PAGES_CACHE_TTL_MS);

export function isAllowedMangaImageHostname(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (ALLOWED_IMAGE_EXACT_HOSTS.has(host)) return true;
  if (host.endsWith('.mangadex.network') && host.length > '.mangadex.network'.length) {
    return true;
  }
  return false;
}

function assertAllowedImageUrl(url: URL): void {
  if (!isAllowedMangaImageHostname(url.hostname)) {
    throw new DisallowedMangaHostError(`Disallowed manga image host: ${url.hostname}`);
  }
}

function assertAllowedUpstreamUrl(url: URL): void {
  const host = url.hostname.trim().toLowerCase();
  if (!ALLOWED_UPSTREAM_HOSTS.has(host)) {
    throw new DisallowedMangaHostError(`Disallowed manga upstream host: ${host}`);
  }
}

export function wrapMangaImageUrl(rawUrl: string, refererOrigin: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!isAllowedMangaImageHostname(parsed.hostname)) return '';
    return `/api/manga/image?url=${encodeURIComponent(parsed.toString())}&ref=${encodeURIComponent(refererOrigin)}`;
  } catch {
    return '';
  }
}

function resolveSafeReferer(rawRef: string, targetHost: string): string {
  const candidate = rawRef.trim();
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        isAllowedMangaImageHostname(parsed.hostname)
      ) {
        return `${parsed.origin}/`;
      }
    } catch {
      // fall through to safe default
    }
  }
  const lowerHost = targetHost.toLowerCase();
  if (lowerHost.includes('mangadex')) {
    return MANGADEX_ORIGIN;
  }
  return `${MANGAPILL_ORIGIN}/`;
}

async function fetchUpstreamHtml(url: string, referer = `${MANGAPILL_ORIGIN}/`): Promise<{ status: number; html: string }> {
  const { response } = await fetchWithSafeRedirectsDetailed(
    url,
    {
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: referer,
      },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    },
    3,
    assertAllowedUpstreamUrl
  );

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { status: response.status, html: '' };
  }

  const html = await response.text();
  return { status: response.status, html };
}

async function fetchUpstreamJson<T>(url: string): Promise<{ status: number; data: T | null }> {
  const { response } = await fetchWithSafeRedirectsDetailed(
    url,
    {
      headers: {
        'User-Agent': 'SQUARE-Media-Hub/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    },
    3,
    assertAllowedUpstreamUrl
  );

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { status: response.status, data: null };
  }

  const data = (await response.json()) as T;
  return { status: response.status, data };
}

function parseMangaPillHref(href: string | undefined): { numId: string; slug: string; id: string } | null {
  if (!href) return null;
  const match = /^\/manga\/(\d{1,12})\/([a-z0-9._-]+)(?:\/)?$/i.exec(href.trim().split('?')[0]);
  if (!match) return null;
  const [, numId, slug] = match;
  return {
    numId,
    slug,
    id: `mp-${numId}--${slug}`,
  };
}

function parseMangaPillId(rawId: string): { numId: string; slug: string } | null {
  const clean = rawId.trim();
  const doubleDash = /^mp-(\d{1,12})--([a-z0-9._-]+)$/i.exec(clean);
  if (doubleDash) {
    return { numId: doubleDash[1], slug: doubleDash[2] };
  }
  const slashForm = /^mp-(\d{1,12})\/([a-z0-9._-]+)$/i.exec(clean);
  if (slashForm) {
    return { numId: slashForm[1], slug: slashForm[2] };
  }
  return null;
}

function parseMangaPillChapterId(rawChapterId: string): string | null {
  const clean = rawChapterId.trim();
  if (!clean.startsWith('mpchap-')) return null;
  const pathPart = clean.slice('mpchap-'.length).replace(/^\/+/, '');
  if (!/^chapters\/[a-z0-9_-]+\/[a-z0-9._-]+$/i.test(pathPart)) {
    return null;
  }
  return pathPart;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseMangaDexMangaId(rawId: string): string | null {
  if (!rawId.startsWith('md-')) return null;
  const uuid = rawId.slice(3).trim();
  return UUID_RE.test(uuid) ? uuid : null;
}

function parseMangaDexChapterId(rawId: string): string | null {
  if (!rawId.startsWith('mdchap-')) return null;
  const uuid = rawId.slice(7).trim();
  return UUID_RE.test(uuid) ? uuid : null;
}

function resolveAbsUrl(raw: string | undefined, baseOrigin = MANGAPILL_ORIGIN): string {
  const val = (raw || '').trim();
  if (!val || val.startsWith('data:')) return '';
  try {
    return new URL(val, baseOrigin).toString();
  } catch {
    return '';
  }
}

function fallbackCoverForMangaPill(numId: string): string {
  return `https://cdn.readdetectiveconan.com/file/mangapill/i/${numId}.jpeg`;
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function parseMangaPillCardsFromHome(html: string): MangaItem[] {
  const $ = load(html);
  const items: MangaItem[] = [];
  const seen = new Set<string>();

  $('a[href^="/manga/"]').each((_i, el) => {
    const link = $(el);
    const parsed = parseMangaPillHref(link.attr('href'));
    if (!parsed || seen.has(parsed.id)) return;

    // Walk up up to 3 parent containers to locate card image & chapter badge
    let card = link.parent();
    for (let depth = 0; depth < 3; depth++) {
      if (card.find('img').length > 0) break;
      const next = card.parent();
      if (!next.length || next.prop('tagName') === 'BODY') break;
      card = next;
    }

    const imgEl = link.find('img').first().length ? link.find('img').first() : card.find('img').first();
    const rawImg = resolveAbsUrl(imgEl.attr('data-src') || imgEl.attr('src')) || fallbackCoverForMangaPill(parsed.numId);
    const cover = wrapMangaImageUrl(rawImg, `${MANGAPILL_ORIGIN}/`);

    const titleText =
      cleanText(link.find('div.font-black, div.font-bold').first().text()) ||
      cleanText(card.find('div.font-black, div.font-bold').first().text()) ||
      cleanText(link.text());

    if (!titleText) return;

    const latestChapRaw = cleanText(
      card.find('a[href^="/chapters/"] div.font-black, a[href^="/chapters/"]').first().text()
    );
    const latestChapter = latestChapRaw
      ? latestChapRaw.startsWith('#')
        ? `Ch. ${latestChapRaw.slice(1)}`
        : latestChapRaw
      : undefined;

    seen.add(parsed.id);
    items.push({
      id: parsed.id,
      title: titleText,
      subtitle: latestChapter ? `Latest ${latestChapter}` : 'MangaPill',
      cover,
      banner: cover,
      genres: [],
      description: `Read ${titleText} chapters on MangaPill.`,
      latestChapter,
      source: 'mangapill',
    });
  });

  return items;
}

function parseMangaPillSearchResults(html: string): MangaItem[] {
  const $ = load(html);
  const items: MangaItem[] = [];
  const seen = new Set<string>();

  $('div.grid > div').each((_i, el) => {
    const card = $(el);
    const mangaLinks = card.find('a[href^="/manga/"]');
    if (mangaLinks.length === 0) return;

    const href = mangaLinks.first().attr('href');
    const parsed = parseMangaPillHref(href);
    if (!parsed || seen.has(parsed.id)) return;

    const imgEl = card.find('img').first();
    const rawImg = resolveAbsUrl(imgEl.attr('data-src') || imgEl.attr('src')) || fallbackCoverForMangaPill(parsed.numId);
    const cover = wrapMangaImageUrl(rawImg, `${MANGAPILL_ORIGIN}/`);

    const titleText =
      cleanText(card.find('div.font-black').first().text()) ||
      cleanText(mangaLinks.last().text()) ||
      cleanText(mangaLinks.first().text());

    if (!titleText) return;

    const metaTokens = card
      .find('div.text-xs > div, div.text-xs span')
      .map((_idx, node) => cleanText($(node).text()))
      .get()
      .filter(Boolean);
    const subtitle = metaTokens.length > 0 ? metaTokens.slice(0, 3).join(' • ') : 'MangaPill';

    seen.add(parsed.id);
    items.push({
      id: parsed.id,
      title: titleText,
      subtitle,
      cover,
      banner: cover,
      genres: [],
      description: `Read ${titleText} chapters on MangaPill.`,
      source: 'mangapill',
    });
  });

  return items;
}

function extractChapterNumber(label: string, hrefPath: string): number {
  const labelMatch = /(?:chapter|ch\.?)\s*(\d+(?:\.\d+)?)/i.exec(label);
  if (labelMatch) {
    const n = Number(labelMatch[1]);
    if (Number.isFinite(n)) return n;
  }
  const slugMatch = /(?:chapter|ch)-(\d+(?:\.\d+)?)/i.exec(hrefPath);
  if (slugMatch) {
    const n = Number(slugMatch[1]);
    if (Number.isFinite(n)) return n;
  }
  const anyNum = /(\d+(?:\.\d+)?)/.exec(label);
  if (anyNum) {
    const n = Number(anyNum[1]);
    if (Number.isFinite(n)) return n;
  }
  return Number.NaN;
}

function parseMangaPillDetail(html: string, numId: string, slug: string): MangaDetailResult | null {
  const $ = load(html);
  const title = cleanText($('h1').first().text());
  if (!title) return null;

  const primaryImg =
    $('img[data-src*="/file/mangapill/i/"], img[src*="/file/mangapill/i/"]').first().length
      ? $('img[data-src*="/file/mangapill/i/"], img[src*="/file/mangapill/i/"]').first()
      : $('div.container img, main img, img').first();
  const rawCover =
    resolveAbsUrl(primaryImg.attr('data-src') || primaryImg.attr('src')) ||
    fallbackCoverForMangaPill(numId);
  const cover = wrapMangaImageUrl(rawCover, `${MANGAPILL_ORIGIN}/`);

  const description =
    cleanText($('p.text-sm').first().text()) || `Read ${title} online.`;

  const genreSet = new Set<string>();
  $('a[href*="/search?genre="]').each((_i, el) => {
    const g = cleanText($(el).text());
    if (g) genreSet.add(g);
  });

  let status: string | undefined;
  let typeLabel = '';
  let yearLabel = '';
  $('div.grid > div').each((_i, el) => {
    const blockText = cleanText($(el).text());
    if (!blockText) return;
    if (/^Status\s+/i.test(blockText)) {
      const val = blockText.replace(/^Status\s+/i, '').trim();
      if (val) status = val.charAt(0).toUpperCase() + val.slice(1);
    } else if (/^Type\s+/i.test(blockText)) {
      typeLabel = blockText.replace(/^Type\s+/i, '').trim();
    } else if (/^Year\s+/i.test(blockText)) {
      yearLabel = blockText.replace(/^Year\s+/i, '').trim();
    }
  });

  const rawChapters: Array<{
    id: string;
    title: string;
    parsedNumber: number;
    chapterLabel: string;
    domOrderDesc: number;
  }> = [];
  const seenChapters = new Set<string>();

  $('a[href^="/chapters/"]').each((idx, el) => {
    const href = ($(el).attr('href') || '').trim().split('?')[0];
    const pathWithoutLeadingSlash = href.replace(/^\/+/, '');
    if (!/^chapters\/[a-z0-9_-]+\/[a-z0-9._-]+$/i.test(pathWithoutLeadingSlash)) return;

    const id = `mpchap-${pathWithoutLeadingSlash}`;
    if (seenChapters.has(id)) return;
    seenChapters.add(id);

    const rawLabel = cleanText($(el).text()) || `Chapter ${idx + 1}`;
    const parsedNumber = extractChapterNumber(rawLabel, pathWithoutLeadingSlash);
    const chapterLabel = Number.isFinite(parsedNumber)
      ? `Chapter ${parsedNumber}`
      : rawLabel;

    rawChapters.push({
      id,
      title: rawLabel,
      parsedNumber,
      chapterLabel,
      domOrderDesc: idx,
    });
  });

  const totalRaw = rawChapters.length;
  // MangaPill lists newest-first in the DOM; reverse order gives ascending 1..N tie-breaking
  rawChapters.sort((a, b) => {
    const aHasNum = Number.isFinite(a.parsedNumber);
    const bHasNum = Number.isFinite(b.parsedNumber);
    if (aHasNum && bHasNum && a.parsedNumber !== b.parsedNumber) {
      return a.parsedNumber - b.parsedNumber;
    }
    const aAsc = totalRaw - a.domOrderDesc;
    const bAsc = totalRaw - b.domOrderDesc;
    return aAsc - bAsc;
  });

  const chapters: MangaChapter[] = rawChapters.map((ch, idx) => ({
    id: ch.id,
    title: ch.title,
    number: Number.isFinite(ch.parsedNumber) ? ch.parsedNumber : idx + 1,
    chapterLabel: ch.chapterLabel,
  }));

  const latestChapter =
    chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined;
  const subtitleParts = [
    typeLabel ? typeLabel.toUpperCase() : '',
    yearLabel,
    chapters.length > 0 ? `${chapters.length} Chapters` : '',
  ].filter(Boolean);

  const manga: MangaItem = {
    id: `mp-${numId}--${slug}`,
    title,
    subtitle: subtitleParts.join(' • ') || 'MangaPill',
    cover,
    banner: cover,
    genres: Array.from(genreSet),
    status,
    description,
    latestChapter,
    source: 'mangapill',
    chapters,
  };

  return { manga, chapters };
}

function parseMangaPillPages(html: string): MangaPagesResult {
  const $ = load(html);
  const title = cleanText($('h1').first().text()) || undefined;
  const pages: string[] = [];
  const seen = new Set<string>();

  let imgNodes = $('picture img, img.js-page');
  if (imgNodes.length === 0) {
    imgNodes = $('img[data-src]');
  }

  imgNodes.each((_i, el) => {
    const rawSrc = resolveAbsUrl($(el).attr('data-src') || $(el).attr('src'));
    if (!rawSrc) return;
    // Skip non-page UI icons/logos if fallback selector ran
    if (/\/(?:logo|favicon|avatar|icon)\b/i.test(rawSrc)) return;
    const proxied = wrapMangaImageUrl(rawSrc, `${MANGAPILL_ORIGIN}/`);
    if (!proxied || seen.has(proxied)) return;
    seen.add(proxied);
    pages.push(proxied);
  });

  return { pages, title };
}

// ---------------- MangaDex Fallback ----------------

interface MangaDexRelationship {
  id: string;
  type: string;
  attributes?: {
    fileName?: string;
  };
}

interface MangaDexMangaEntity {
  id: string;
  attributes?: {
    title?: Record<string, string>;
    altTitles?: Array<Record<string, string>>;
    description?: Record<string, string>;
    status?: string;
    year?: number | null;
    tags?: Array<{ attributes?: { name?: Record<string, string> } }>;
  };
  relationships?: MangaDexRelationship[];
}

interface MangaDexChapterEntity {
  id: string;
  attributes?: {
    title?: string | null;
    chapter?: string | null;
    pages?: number;
    externalUrl?: string | null;
    translatedLanguage?: string;
  };
}

function pickLocalizedText(
  map: Record<string, string> | undefined,
  altMaps?: Array<Record<string, string>>
): string {
  if (map) {
    if (map.en) return map.en;
    if (map['ja-ro']) return map['ja-ro'];
    if (map['ko-ro']) return map['ko-ro'];
    const first = Object.values(map).find((v) => typeof v === 'string' && v.trim().length > 0);
    if (first) return first;
  }
  if (Array.isArray(altMaps)) {
    for (const alt of altMaps) {
      if (alt?.en) return alt.en;
    }
  }
  return '';
}

function buildMangaDexCover(entity: MangaDexMangaEntity): string {
  const coverRel = entity.relationships?.find((r) => r.type === 'cover_art');
  const fileName = coverRel?.attributes?.fileName;
  if (!fileName) return '';
  const rawCover = `https://uploads.mangadex.org/covers/${entity.id}/${fileName}.512.jpg`;
  return wrapMangaImageUrl(rawCover, MANGADEX_ORIGIN);
}

function mapMangaDexItem(
  entity: MangaDexMangaEntity,
  chapters?: MangaChapter[]
): MangaItem | null {
  const title = cleanText(
    pickLocalizedText(entity.attributes?.title, entity.attributes?.altTitles)
  );
  if (!title) return null;

  const cover = buildMangaDexCover(entity);
  const rawDesc = pickLocalizedText(entity.attributes?.description);
  const description = cleanText(rawDesc) || `Read ${title} on MangaDex.`;
  const genres = (entity.attributes?.tags || [])
    .map((t) => cleanText(t.attributes?.name?.en || ''))
    .filter(Boolean)
    .slice(0, 8);
  const rawStatus = entity.attributes?.status;
  const status = rawStatus
    ? rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1)
    : undefined;
  const latestChapter =
    chapters && chapters.length > 0
      ? chapters[chapters.length - 1].chapterLabel
      : undefined;

  const subtitleParts = [
    entity.attributes?.year ? String(entity.attributes.year) : '',
    chapters && chapters.length > 0 ? `${chapters.length} Chapters` : 'MangaDex',
  ].filter(Boolean);

  return {
    id: `md-${entity.id}`,
    title,
    subtitle: subtitleParts.join(' • '),
    cover,
    banner: cover,
    genres,
    status,
    description,
    latestChapter,
    source: 'mangadex',
    ...(chapters ? { chapters } : {}),
  };
}

async function fetchMangaDexReadableFeed(mangaUuid: string, limit = 100): Promise<MangaDexChapterEntity[]> {
  const url =
    `${MANGADEX_API}/manga/${mangaUuid}/feed` +
    `?translatedLanguage[]=en&limit=${limit}&order[chapter]=asc` +
    `&contentRating[]=safe&contentRating[]=suggestive`;
  const res = await fetchUpstreamJson<{ data?: MangaDexChapterEntity[] }>(url);
  if (!res.data || !Array.isArray(res.data.data)) return [];
  return res.data.data.filter(
    (c) => !c.attributes?.externalUrl && Number(c.attributes?.pages || 0) > 0
  );
}

async function searchMangaDexCatalog(query: string): Promise<MangaItem[]> {
  const params = new URLSearchParams({
    limit: '18',
    'includes[]': 'cover_art',
    'availableTranslatedLanguage[]': 'en',
  });
  params.append('contentRating[]', 'safe');
  params.append('contentRating[]', 'suggestive');
  if (query) {
    params.set('title', query);
  } else {
    params.set('order[followedCount]', 'desc');
  }

  const res = await fetchUpstreamJson<{ data?: MangaDexMangaEntity[] }>(
    `${MANGADEX_API}/manga?${params.toString()}`
  );
  const candidates = Array.isArray(res.data?.data) ? res.data.data : [];
  if (candidates.length === 0) return [];

  const items: MangaItem[] = [];
  const batchSize = 4;
  for (let i = 0; i < candidates.length && items.length < 16; i += batchSize) {
    const batch = candidates.slice(i, i + batchSize);
    const checked = await Promise.all(
      batch.map(async (entity) => {
        try {
          const feed = await fetchMangaDexReadableFeed(entity.id, 20);
          if (feed.length === 0) return null;
          const mapped = mapMangaDexItem(entity);
          if (!mapped) return null;
          const lastChap = feed[feed.length - 1]?.attributes?.chapter;
          if (lastChap) mapped.latestChapter = `Chapter ${lastChap}`;
          return mapped;
        } catch {
          return null;
        }
      })
    );
    for (const item of checked) {
      if (item) items.push(item);
    }
  }

  return items;
}

async function getMangaDexDetail(mangaUuid: string): Promise<MangaDetailResult | null> {
  const metaRes = await fetchUpstreamJson<{ data?: MangaDexMangaEntity }>(
    `${MANGADEX_API}/manga/${mangaUuid}?includes[]=cover_art`
  );
  if (metaRes.status === 404) return null;
  if (metaRes.status >= 400 || !metaRes.data?.data) {
    throw new Error(`MangaDex detail upstream error (${metaRes.status})`);
  }

  const feed = await fetchMangaDexReadableFeed(mangaUuid, 500);
  const byChapterNum = new Map<string, { ch: MangaChapter; pages: number; order: number }>();

  feed.forEach((entry, idx) => {
    const rawNumStr = (entry.attributes?.chapter || '').trim();
    const parsedNum = rawNumStr ? Number(rawNumStr) : Number.NaN;
    const number = Number.isFinite(parsedNum) ? parsedNum : idx + 1;
    const dedupeKey = rawNumStr || `idx-${idx}`;
    const pages = Number(entry.attributes?.pages || 0);
    const existing = byChapterNum.get(dedupeKey);
    if (existing && existing.pages >= pages) return;

    const chapterLabel = rawNumStr ? `Chapter ${rawNumStr}` : `Chapter ${idx + 1}`;
    const customTitle = cleanText(entry.attributes?.title || '');
    const title = customTitle ? `${chapterLabel}: ${customTitle}` : chapterLabel;

    byChapterNum.set(dedupeKey, {
      ch: {
        id: `mdchap-${entry.id}`,
        title,
        number,
        chapterLabel,
      },
      pages,
      order: idx,
    });
  });

  const chapters = Array.from(byChapterNum.values())
    .sort((a, b) => (a.ch.number !== b.ch.number ? a.ch.number - b.ch.number : a.order - b.order))
    .map((x) => x.ch);

  const manga = mapMangaDexItem(metaRes.data.data, chapters);
  if (!manga) return null;

  return { manga, chapters };
}

async function getMangaDexPages(chapterUuid: string): Promise<MangaPagesResult | null> {
  const atHomeRes = await fetchUpstreamJson<{
    baseUrl?: string;
    chapter?: { hash?: string; data?: string[]; dataSaver?: string[] };
  }>(`${MANGADEX_API}/at-home/server/${chapterUuid}`);

  if (atHomeRes.status === 404) return null;
  const baseUrl = atHomeRes.data?.baseUrl?.replace(/\/+$/, '');
  const hash = atHomeRes.data?.chapter?.hash;
  const files =
    Array.isArray(atHomeRes.data?.chapter?.data) && atHomeRes.data.chapter.data.length > 0
      ? atHomeRes.data.chapter.data
      : Array.isArray(atHomeRes.data?.chapter?.dataSaver)
      ? atHomeRes.data.chapter.dataSaver
      : [];
  const mode =
    Array.isArray(atHomeRes.data?.chapter?.data) && atHomeRes.data.chapter.data.length > 0
      ? 'data'
      : 'data-saver';

  if (!baseUrl || !hash || files.length === 0) return { pages: [] };

  let title: string | undefined;
  try {
    const chapMeta = await fetchUpstreamJson<{ data?: MangaDexChapterEntity }>(
      `${MANGADEX_API}/chapter/${chapterUuid}`
    );
    const chNum = chapMeta.data?.data?.attributes?.chapter;
    const chTitle = cleanText(chapMeta.data?.data?.attributes?.title || '');
    if (chNum && chTitle) title = `Chapter ${chNum}: ${chTitle}`;
    else if (chNum) title = `Chapter ${chNum}`;
    else if (chTitle) title = chTitle;
  } catch {
    // optional title
  }

  const pages = files
    .map((file) => wrapMangaImageUrl(`${baseUrl}/${mode}/${hash}/${file}`, MANGADEX_ORIGIN))
    .filter(Boolean);

  return { pages, title };
}

// ---------------- Public Service Functions ----------------

export async function getMangaCatalog(rawQuery = '', rawGenre = ''): Promise<MangaItem[]> {
  const q = cleanText(rawQuery);
  const gClean = cleanText(rawGenre);
  const genre = gClean && gClean.toLowerCase() !== 'all' ? gClean : '';
  const cacheKey =
    q || genre ? `search:${q.toLowerCase()}|genre:${genre.toLowerCase()}` : 'trending';
  const cached = catalogCache.get(cacheKey);
  if (cached) return cached;

  let items: MangaItem[] = [];

  if (q || genre) {
    try {
      const searchParams = new URLSearchParams();
      if (q) searchParams.set('q', q);
      if (genre) searchParams.set('genre', genre);
      const res = await fetchUpstreamHtml(
        `${MANGAPILL_ORIGIN}/search?${searchParams.toString()}`
      );
      if (res.html) {
        items = parseMangaPillSearchResults(res.html);
        if (genre) {
          items = items.map((item) =>
            item.genres.some((existing) => existing.toLowerCase() === genre.toLowerCase())
              ? item
              : { ...item, genres: [...item.genres, genre] }
          );
        }
      }
    } catch {
      items = [];
    }
  } else {
    try {
      const homeRes = await fetchUpstreamHtml(`${MANGAPILL_ORIGIN}/`);
      if (homeRes.html) {
        items = parseMangaPillCardsFromHome(homeRes.html);
      }
    } catch {
      items = [];
    }

    if (items.length === 0) {
      try {
        const chaptersRes = await fetchUpstreamHtml(`${MANGAPILL_ORIGIN}/chapters`);
        if (chaptersRes.html) {
          items = parseMangaPillCardsFromHome(chaptersRes.html);
        }
      } catch {
        items = [];
      }
    }

    if (items.length === 0) {
      try {
        const popRes = await fetchUpstreamHtml(`${MANGAPILL_ORIGIN}/search?q=one`);
        if (popRes.html) {
          items = parseMangaPillSearchResults(popRes.html);
        }
      } catch {
        items = [];
      }
    }
  }

  // MangaDex fallback when MangaPill fails or returns empty
  if (items.length === 0) {
    try {
      items = await searchMangaDexCatalog(q);
    } catch {
      items = [];
    }
  }

  if (items.length > 0) {
    catalogCache.set(cacheKey, items);
  }
  return items;
}

export async function getMangaDetail(rawId: string): Promise<MangaDetailResult | null> {
  const id = rawId.trim();
  if (!id) return null;

  const cached = detailCache.get(id);
  if (cached) return cached;

  let result: MangaDetailResult | null = null;

  const mp = parseMangaPillId(id);
  if (mp) {
    const res = await fetchUpstreamHtml(`${MANGAPILL_ORIGIN}/manga/${mp.numId}/${mp.slug}`);
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`MangaPill detail upstream error (${res.status})`);
    }
    result = parseMangaPillDetail(res.html, mp.numId, mp.slug);
  } else {
    const mdUuid = parseMangaDexMangaId(id);
    if (!mdUuid) return null;
    result = await getMangaDexDetail(mdUuid);
  }

  if (result) {
    detailCache.set(id, result);
  }
  return result;
}

export async function getMangaPages(rawChapterId: string): Promise<MangaPagesResult | null> {
  const chapterId = rawChapterId.trim();
  if (!chapterId) return null;

  const cached = pagesCache.get(chapterId);
  if (cached) return cached;

  let result: MangaPagesResult | null = null;

  const mpPath = parseMangaPillChapterId(chapterId);
  if (mpPath) {
    const res = await fetchUpstreamHtml(`${MANGAPILL_ORIGIN}/${mpPath}`);
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`MangaPill chapter upstream error (${res.status})`);
    }
    result = parseMangaPillPages(res.html);
  } else {
    const mdUuid = parseMangaDexChapterId(chapterId);
    if (!mdUuid) return null;
    result = await getMangaDexPages(mdUuid);
  }

  if (result && result.pages.length > 0) {
    pagesCache.set(chapterId, result);
  }
  return result;
}

export async function handleMangaImageProxy(req: Request, res: Response): Promise<void> {
  const rawUrl = String(req.query.url || '').trim();
  const rawRef = String(req.query.ref || '').trim();

  if (!rawUrl || (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://'))) {
    res.status(400).json({ error: 'Invalid image URL' });
    return;
  }

  let parsedInitial: URL;
  try {
    parsedInitial = new URL(rawUrl);
  } catch {
    res.status(400).json({ error: 'Invalid image URL' });
    return;
  }

  if (!isAllowedMangaImageHostname(parsedInitial.hostname)) {
    res.status(403).json({ error: 'Image host not allowlisted' });
    return;
  }

  const referer = resolveSafeReferer(rawRef, parsedInitial.hostname);

  try {
    const { response: upstream } = await fetchWithSafeRedirectsDetailed(
      parsedInitial.toString(),
      {
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          Referer: referer,
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      },
      3,
      assertAllowedImageUrl
    );

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      const status = upstream.status === 404 ? 404 : upstream.status >= 500 ? 502 : upstream.status;
      res.status(status).json({ error: `Upstream image error (${upstream.status})` });
      return;
    }

    const rawContentType = (upstream.headers.get('content-type') || '').trim();
    const mimeType = rawContentType.split(';')[0].trim().toLowerCase();
    if (!mimeType.startsWith('image/') || mimeType === 'image/svg+xml') {
      await upstream.body?.cancel().catch(() => {});
      res.status(415).json({ error: 'Upstream response is not a supported image' });
      return;
    }

    const declaredLength = Number(upstream.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_MANGA_IMAGE_BYTES) {
      await upstream.body?.cancel().catch(() => {});
      res.status(413).json({ error: 'Image exceeds 25 MB limit' });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (Number.isFinite(declaredLength) && declaredLength > 0) {
      res.setHeader('Content-Length', String(declaredLength));
    }

    if (!upstream.body) {
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    let clientClosed = false;
    let totalBytes = 0;

    req.on('close', () => {
      clientClosed = true;
      void reader.cancel().catch(() => {});
    });

    try {
      while (!clientClosed && !res.destroyed) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_MANGA_IMAGE_BYTES) {
          void reader.cancel().catch(() => {});
          if (!res.destroyed) res.destroy();
          return;
        }
        if (!res.write(Buffer.from(value))) {
          await new Promise<void>((resolve) => {
            const onDone = () => {
              res.off('drain', onDone);
              res.off('close', onDone);
              resolve();
            };
            res.once('drain', onDone);
            res.once('close', onDone);
          });
        }
      }
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    } catch {
      void reader.cancel().catch(() => {});
      if (!res.destroyed) res.destroy();
    }
  } catch (err) {
    if (res.headersSent) {
      if (!res.destroyed) res.destroy();
      return;
    }
    if (err instanceof InvalidUrlError || err instanceof TypeError) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid URL' });
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(403).json({ error: 'Blocked image host' });
      return;
    }
    res.status(502).json({ error: 'Failed to fetch upstream image' });
  }
}
