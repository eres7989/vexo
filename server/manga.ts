import type { Request, Response } from 'express';
import { load } from 'cheerio';
import {
  fetchWithSafeRedirectsDetailed,
  InvalidUrlError,
  SsrfBlockedError,
} from './netGuard.js';
import type { MangaChapter, MangaItem } from '../src/types/media.js';
import {
  BAETOON_ORIGIN,
  createMangaProviders,
  parseBaeToonChapterId,
  parseBaeToonId,
  parseMangaKatanaChapterId,
  parseMangaKatanaId,
  parseWebtoonClubChapterId,
  parseWebtoonClubId,
  parseWebtoonsChapterId,
  parseWebtoonsId,
  parseWeebCentralChapterId,
  parseWeebCentralId,
  stripProviderBranding,
  WEBTOONS_ORIGIN,
} from './mangaProviders.js';
import {
  ASURA_SITE_ORIGIN,
  createMangaJsonProviders,
  MANGADOT_ORIGIN,
  parseAsuraChapterId,
  parseAsuraId,
  parseMangaDotChapterId,
  parseMangaDotId,
  parseVortexChapterId,
  parseVortexId,
  VORTEX_SITE_ORIGIN,
} from './mangaJsonProviders.js';
import {
  createNovelProviders,
  NOVELBUDDY_ORIGIN,
  NOVELPHOENIX_ORIGIN,
  NOVELPING_ORIGIN,
  parseNovelBuddyChapterId,
  parseNovelBuddyId,
  parseNovelPhoenixChapterId,
  parseNovelPhoenixId,
  parseNovelPingChapterId,
  parseNovelPingId,
  parseWuxiaClickChapterId,
  parseWuxiaClickId,
  WUXIACLICK_ORIGIN,
} from './novelProviders.js';

const MANGAPILL_ORIGIN = 'https://mangapill.com';
const MANGADEX_API = 'https://api.mangadex.org';
const MANGADEX_ORIGIN = 'https://mangadex.org/';
const WEEBCENTRAL_ORIGIN = 'https://weebcentral.com/';
const MANGAKATANA_ORIGIN = 'https://mangakatana.com/';
const WEBTOONCLUB_ORIGIN = 'https://webtoonclub.com/';
const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';
const ANILIST_ORIGIN = 'https://anilist.co/';
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

const UPSTREAM_TIMEOUT_MS = 8000;
const ANILIST_ENRICH_TIMEOUT_MS = 7000;
const ANILIST_ENRICH_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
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
  'weebcentral.com',
  'mangakatana.com',
  'webtoonclub.com',
  's4.anilist.co',
  'cdn.asurascans.com',
  'asurascans.com',
  'storage.vortexscans.org',
  'vortexscans.org',
  'mangadot.net',
  'www.mangadot.net',
  'www.webtoons.com',
  'webtoons.com',
  'baetoon.com',
  'www.baetoon.com',
  'wuxia.click',
  'cdn.wuxiaworld.eu',
  'novelping.com',
  'images.novelping.com',
  'novelphoenix.com',
  'novelbuddy.me',
  'rs.novelbuddy.me',
]);

const ALLOWED_IMAGE_SUFFIXES = [
  '.mangadex.network',
  '.compsci88.com',
  '.planeptune.us',
  '.lowee.us',
  '.leanbox.us',
  '.lastation.us',
  '.mangakatana.com',
  '.anilist.co',
  '.asurascans.com',
  '.vortexscans.org',
  '.pstatic.net',
  '.red-and-blue.net',
  '.poke-black-and-white.net',
  '.wuxiaworld.eu',
  '.novelping.com',
  '.novelphoenix.com',
  '.novelbuddy.me',
];

const ALLOWED_UPSTREAM_HOSTS = new Set([
  'mangapill.com',
  'www.mangapill.com',
  'api.mangadex.org',
  'weebcentral.com',
  'www.weebcentral.com',
  'mangakatana.com',
  'www.mangakatana.com',
  'webtoonclub.com',
  'www.webtoonclub.com',
  'graphql.anilist.co',
  'api.asurascans.com',
  'asurascans.com',
  'www.asurascans.com',
  'api.vortexscans.org',
  'vortexscans.org',
  'www.vortexscans.org',
  'mangadot.net',
  'www.mangadot.net',
  'www.webtoons.com',
  'webtoons.com',
  'baetoon.com',
  'www.baetoon.com',
  'wuxia.click',
  'novelping.com',
  'novelphoenix.com',
  'novelbuddy.me',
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
  paragraphs?: string[];
  title?: string;
}

const catalogCache = new BoundedLruCache<MangaItem[]>(MAX_CACHE_ENTRIES, CACHE_TTL_MS);
const detailCache = new BoundedLruCache<MangaDetailResult>(MAX_CACHE_ENTRIES, CACHE_TTL_MS);
const pagesCache = new BoundedLruCache<MangaPagesResult>(MAX_CACHE_ENTRIES, PAGES_CACHE_TTL_MS);

export function isAllowedMangaImageHostname(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (ALLOWED_IMAGE_EXACT_HOSTS.has(host)) return true;
  return ALLOWED_IMAGE_SUFFIXES.some(
    (suffix) => host.endsWith(suffix) && host.length > suffix.length
  );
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
  if (
    lowerHost.includes('weebcentral') ||
    lowerHost.includes('compsci88') ||
    lowerHost.includes('planeptune') ||
    lowerHost.includes('lowee') ||
    lowerHost.includes('leanbox') ||
    lowerHost.includes('lastation')
  ) {
    return WEEBCENTRAL_ORIGIN;
  }
  if (lowerHost.includes('mangakatana')) {
    return MANGAKATANA_ORIGIN;
  }
  if (lowerHost.includes('webtoonclub')) {
    return WEBTOONCLUB_ORIGIN;
  }
  if (lowerHost.includes('asurascans')) {
    return `${ASURA_SITE_ORIGIN}/`;
  }
  if (lowerHost.includes('vortexscans')) {
    return `${VORTEX_SITE_ORIGIN}/`;
  }
  if (lowerHost.includes('mangadot')) {
    return `${MANGADOT_ORIGIN}/`;
  }
  if (lowerHost.includes('webtoons') || lowerHost.includes('pstatic')) {
    return `${WEBTOONS_ORIGIN}/`;
  }
  if (
    lowerHost.includes('baetoon') ||
    lowerHost.includes('red-and-blue.net') ||
    lowerHost.includes('poke-black-and-white.net')
  ) {
    return `${BAETOON_ORIGIN}/`;
  }
  if (lowerHost.includes('wuxia')) {
    return `${WUXIACLICK_ORIGIN}/`;
  }
  if (lowerHost.includes('novelping')) {
    return `${NOVELPING_ORIGIN}/`;
  }
  if (lowerHost.includes('novelphoenix')) {
    return `${NOVELPHOENIX_ORIGIN}/`;
  }
  if (lowerHost.includes('novelbuddy')) {
    return `${NOVELBUDDY_ORIGIN}/`;
  }
  if (lowerHost.includes('anilist')) {
    return ANILIST_ORIGIN;
  }
  return `${MANGAPILL_ORIGIN}/`;
}

async function fetchUpstreamHtml(
  url: string,
  referer = `${MANGAPILL_ORIGIN}/`
): Promise<{ status: number; html: string; finalUrl: string }> {
  const { response, finalUrl } = await fetchWithSafeRedirectsDetailed(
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
    return { status: response.status, html: '', finalUrl: finalUrl.toString() };
  }

  const html = await response.text();
  return { status: response.status, html, finalUrl: finalUrl.toString() };
}

async function fetchUpstreamJson<T>(
  url: string,
  referer?: string
): Promise<{ status: number; data: T | null }> {
  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_UA,
    Accept: 'application/json',
  };
  if (referer) {
    headers.Referer = referer;
  }

  const { response } = await fetchWithSafeRedirectsDetailed(
    url,
    {
      headers,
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

function isSafePillSlug(slug: string): boolean {
  return Boolean(slug) && !slug.includes('..') && !slug.startsWith('.') && !slug.endsWith('.');
}

function parseMangaPillHref(href: string | undefined): { numId: string; slug: string; id: string } | null {
  if (!href) return null;
  const match = /^\/manga\/(\d{1,12})\/([a-z0-9._-]+)(?:\/)?$/i.exec(href.trim().split('?')[0]);
  if (!match) return null;
  const [, numId, slug] = match;
  if (!isSafePillSlug(slug)) return null;
  return {
    numId,
    slug,
    id: `mp-${numId}--${slug}`,
  };
}

function parseMangaPillId(rawId: string): { numId: string; slug: string } | null {
  const clean = rawId.trim();
  const doubleDash = /^mp-(\d{1,12})--([a-z0-9._-]+)$/i.exec(clean);
  if (doubleDash && isSafePillSlug(doubleDash[2])) {
    return { numId: doubleDash[1], slug: doubleDash[2] };
  }
  const slashForm = /^mp-(\d{1,12})\/([a-z0-9._-]+)$/i.exec(clean);
  if (slashForm && isSafePillSlug(slashForm[2])) {
    return { numId: slashForm[1], slug: slashForm[2] };
  }
  return null;
}

function parseMangaPillChapterId(rawChapterId: string): string | null {
  const clean = rawChapterId.trim();
  if (!clean.startsWith('mpchap-')) return null;
  const pathPart = clean.slice('mpchap-'.length).replace(/^\/+/, '');
  const match = /^chapters\/([a-z0-9_-]+)\/([a-z0-9._-]+)$/i.exec(pathPart);
  if (!match || !isSafePillSlug(match[2])) {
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

function normalizeIsoTimestamp(raw: string | undefined): string | undefined {
  const trimmed = (raw || '').trim();
  if (!trimmed) return undefined;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return undefined;
  const date = new Date(ms);
  if (date.getUTCFullYear() < 2000) return undefined;
  return date.toISOString();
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
      stripProviderBranding(link.find('div.font-black, div.font-bold').first().text()) ||
      stripProviderBranding(card.find('div.font-black, div.font-bold').first().text()) ||
      stripProviderBranding(link.text());

    if (!titleText) return;

    const recentChapters: MangaChapter[] = [];
    const seenChaps = new Set<string>();
    const timeNodes = card.find('time[datetime]');
    card.find('a[href^="/chapters/"]').each((idx, chapEl) => {
      if (recentChapters.length >= 3) return false;
      const href = ($(chapEl).attr('href') || '').trim().split('?')[0];
      const pathWithoutLeadingSlash = href.replace(/^\/+/, '');
      const match = /^chapters\/([a-z0-9_-]+)\/([a-z0-9._-]+)$/i.exec(pathWithoutLeadingSlash);
      if (!match || !isSafePillSlug(match[2])) return;

      const chapId = `mpchap-${pathWithoutLeadingSlash}`;
      if (seenChaps.has(chapId)) return;
      seenChaps.add(chapId);

      const rawChapText = stripProviderBranding(
        $(chapEl).find('div.font-black').first().text() || $(chapEl).text()
      );
      const normalizedText = rawChapText.startsWith('#')
        ? `Chapter ${rawChapText.slice(1).trim()}`
        : rawChapText;
      const parsedNum = extractChapterNumber(normalizedText, pathWithoutLeadingSlash);
      const number = Number.isFinite(parsedNum) ? parsedNum : recentChapters.length + 1;
      const chapterLabel = Number.isFinite(parsedNum)
        ? `Chapter ${parsedNum}`
        : normalizedText || `Chapter ${recentChapters.length + 1}`;
      const chapTitle = normalizedText || chapterLabel;
      const publishedAt = normalizeIsoTimestamp(timeNodes.eq(idx).attr('datetime'));

      recentChapters.push({
        id: chapId,
        title: chapTitle,
        number,
        chapterLabel,
        ...(publishedAt ? { publishedAt } : {}),
      });
    });

    const latestChapRaw = stripProviderBranding(
      card.find('a[href^="/chapters/"] div.font-black, a[href^="/chapters/"]').first().text()
    );
    const fallbackLatestChapter = latestChapRaw
      ? latestChapRaw.startsWith('#')
        ? `Ch. ${latestChapRaw.slice(1).trim()}`
        : latestChapRaw
      : undefined;
    const latestChapter = recentChapters[0]?.chapterLabel || fallbackLatestChapter;
    const updatedAt = recentChapters[0]?.publishedAt;

    seen.add(parsed.id);
    items.push({
      id: parsed.id,
      title: titleText,
      subtitle: latestChapter ? `Latest ${latestChapter}` : 'Manga Series',
      cover,
      banner: cover,
      genres: [],
      description: `Read ${titleText} chapters online in HD.`,
      latestChapter,
      ...(recentChapters.length > 0 ? { recentChapters } : {}),
      ...(updatedAt ? { updatedAt } : {}),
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
      stripProviderBranding(card.find('div.font-black').first().text()) ||
      stripProviderBranding(mangaLinks.last().text()) ||
      stripProviderBranding(mangaLinks.first().text());

    if (!titleText) return;

    const metaTokens = card
      .find('div.text-xs > div, div.text-xs span')
      .map((_idx, node) => stripProviderBranding($(node).text()))
      .get()
      .filter(Boolean);
    const subtitle = metaTokens.length > 0 ? metaTokens.slice(0, 3).join(' • ') : 'Manga Series';

    seen.add(parsed.id);
    items.push({
      id: parsed.id,
      title: titleText,
      subtitle,
      cover,
      banner: cover,
      genres: [],
      description: `Read ${titleText} chapters online in HD.`,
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
  const title = stripProviderBranding($('h1').first().text());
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
    stripProviderBranding($('p.text-sm').first().text()) || `Read ${title} online.`;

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
    const pillMatch = /^chapters\/([a-z0-9_-]+)\/([a-z0-9._-]+)$/i.exec(pathWithoutLeadingSlash);
    if (!pillMatch || !isSafePillSlug(pillMatch[2])) return;

    const id = `mpchap-${pathWithoutLeadingSlash}`;
    if (seenChapters.has(id)) return;
    seenChapters.add(id);

    const rawLabel = stripProviderBranding($(el).text()) || `Chapter ${idx + 1}`;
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
    subtitle: subtitleParts.join(' • ') || 'Manga Series',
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
  const rawCover = `https://uploads.mangadex.org/covers/${entity.id}/${fileName}`;
  return wrapMangaImageUrl(rawCover, MANGADEX_ORIGIN);
}

function mapMangaDexItem(
  entity: MangaDexMangaEntity,
  chapters?: MangaChapter[]
): MangaItem | null {
  const title = stripProviderBranding(
    pickLocalizedText(entity.attributes?.title, entity.attributes?.altTitles)
  );
  if (!title) return null;

  const cover = buildMangaDexCover(entity);
  const rawDesc = pickLocalizedText(entity.attributes?.description);
  const description = stripProviderBranding(rawDesc) || `Read ${title} chapters online in HD.`;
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
    chapters && chapters.length > 0 ? `${chapters.length} Chapters` : 'Manga Series',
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

async function searchMangaDexCatalog(
  query: string,
  genre = '',
  sort = ''
): Promise<MangaItem[]> {
  const genreNeedle = genre.trim().toLowerCase();
  const params = new URLSearchParams({
    limit: genreNeedle ? '32' : '18',
    'includes[]': 'cover_art',
    'availableTranslatedLanguage[]': 'en',
  });
  params.append('contentRating[]', 'safe');
  params.append('contentRating[]', 'suggestive');
  if (query) {
    params.set('title', query);
  } else if (sort === 'latest') {
    params.set('order[latestUploadedChapter]', 'desc');
  } else {
    params.set('order[followedCount]', 'desc');
  }

  const res = await fetchUpstreamJson<{ data?: MangaDexMangaEntity[] }>(
    `${MANGADEX_API}/manga?${params.toString()}`
  );
  const candidates = Array.isArray(res.data?.data) ? res.data.data : [];
  if (candidates.length === 0) return [];

  const filteredCandidates = genreNeedle
    ? candidates.filter((entity) => {
        const mappedPreview = mapMangaDexItem(entity);
        return Boolean(
          mappedPreview?.genres.some((g) => g.toLowerCase().includes(genreNeedle))
        );
      })
    : candidates;

  const items: MangaItem[] = [];
  const batchSize = 4;
  for (let i = 0; i < filteredCandidates.length && items.length < 16; i += batchSize) {
    const batch = filteredCandidates.slice(i, i + batchSize);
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
    const customTitle = stripProviderBranding(entry.attributes?.title);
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

const MATURE_MANGA_GENRES = new Set([
  'ecchi',
  'hentai',
  'adult',
  'smut',
  'mature',
  'erotica',
  'harem',
  'yaoi',
  'yuri',
  'pornhwa',
  'nsfw',
]);

function isMatureGenre(genre: string): boolean {
  const lower = cleanText(genre).toLowerCase();
  if (!lower) return false;
  if (MATURE_MANGA_GENRES.has(lower)) return true;
  return /(?:^|[^a-z0-9+])(adult|mature|smut|erotica|hentai|pornhwa|nsfw|ecchi|harem|yaoi|yuri|18\+|r18|r-18)(?:$|[^a-z0-9+])/i.test(
    lower
  );
}

const providers = createMangaProviders({
  fetchUpstreamHtml,
  wrapMangaImageUrl,
  cleanText,
  extractChapterNumber,
});

const jsonProviders = createMangaJsonProviders({
  fetchUpstreamJson,
  wrapMangaImageUrl,
  cleanText,
  isMatureGenre,
});

const novelProviders = createNovelProviders({
  fetchUpstreamHtml,
  wrapMangaImageUrl,
  cleanText,
  extractChapterNumber,
});

type MangaSourceFilter = 'all' | MangaItem['source'];

const VALID_MANGA_SOURCES = new Set<MangaSourceFilter>([
  'all',
  'weebcentral',
  'mangapill',
  'mangakatana',
  'webtoonclub',
  'asurascans',
  'vortexscans',
  'mangadot',
  'webtoons',
  'baetoon',
  'wuxiaclick',
  'novelping',
  'novelphoenix',
  'novelbuddy',
  'mangadex',
]);

function normalizeMangaSource(rawSource: string): MangaSourceFilter {
  const clean = rawSource.trim().toLowerCase() as MangaSourceFilter;
  return VALID_MANGA_SOURCES.has(clean) ? clean : 'all';
}

function normalizeTitleKey(title: string): string {
  const alnum = title.toLowerCase().replace(/[^a-z0-9]/g, '');
  return alnum || title.toLowerCase().trim();
}

function sanitizeItemGenres(genres: string[]): string[] {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of genres) {
    const trimmed = cleanText(raw);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (isMatureGenre(trimmed)) continue;
    const normalized = lower === 'sci-fi' || lower === 'scifi' ? 'Sci-Fi' : trimmed;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(normalized);
  }
  return clean;
}

interface AniListMangaMeta {
  coverExtraLarge?: string;
  bannerImage?: string;
  genres: string[];
}

interface AniListMediaNode {
  title?: { romaji?: string | null; english?: string | null } | null;
  synonyms?: Array<string | null> | null;
  genres?: Array<string | null> | null;
  coverImage?: { extraLarge?: string | null; large?: string | null } | null;
  bannerImage?: string | null;
}

const ANILIST_MANGA_ENRICH_QUERY = `
  query {
    trending: Page(page: 1, perPage: 50) {
      media(type: MANGA, sort: TRENDING_DESC, isAdult: false) {
        title { romaji english }
        synonyms
        genres
        coverImage { extraLarge large }
        bannerImage
      }
    }
    popular: Page(page: 1, perPage: 50) {
      media(type: MANGA, sort: POPULARITY_DESC, isAdult: false) {
        title { romaji english }
        synonyms
        genres
        coverImage { extraLarge large }
        bannerImage
      }
    }
  }
`;

let aniListEnrichCache: { map: Map<string, AniListMangaMeta>; expiresAt: number } | null = null;
let aniListEnrichInflight: Promise<Map<string, AniListMangaMeta>> | null = null;
const aniListByTitleCache = new BoundedLruCache<AniListMangaMeta | null>(
  MAX_CACHE_ENTRIES,
  ANILIST_ENRICH_TTL_MS
);

function sanitizeAniListMediaUrl(raw: string | null | undefined): string | undefined {
  const val = (raw || '').trim();
  if (!val) return undefined;
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:') return undefined;
    if (!isAllowedMangaImageHostname(parsed.hostname)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

async function getAniListMangaHdMap(): Promise<Map<string, AniListMangaMeta>> {
  const now = Date.now();
  if (aniListEnrichCache && aniListEnrichCache.expiresAt > now) {
    return aniListEnrichCache.map;
  }
  if (aniListEnrichInflight) {
    return aniListEnrichInflight;
  }

  aniListEnrichInflight = (async () => {
    try {
      const { response } = await fetchWithSafeRedirectsDetailed(
        ANILIST_GRAPHQL_URL,
        {
          method: 'POST',
          headers: {
            'User-Agent': 'SQUARE-Media-Hub/1.0',
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ query: ANILIST_MANGA_ENRICH_QUERY }),
          signal: AbortSignal.timeout(ANILIST_ENRICH_TIMEOUT_MS),
        },
        3,
        assertAllowedUpstreamUrl
      );

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return aniListEnrichCache?.map ?? new Map<string, AniListMangaMeta>();
      }

      const json = (await response.json()) as {
        data?: {
          trending?: { media?: AniListMediaNode[] };
          popular?: { media?: AniListMediaNode[] };
        };
      };

      const nodes = [
        ...(Array.isArray(json.data?.trending?.media) ? json.data.trending.media : []),
        ...(Array.isArray(json.data?.popular?.media) ? json.data.popular.media : []),
      ];

      const map = new Map<string, AniListMangaMeta>();
      for (const node of nodes) {
        if (!node) continue;
        const coverExtraLarge = sanitizeAniListMediaUrl(
          node.coverImage?.extraLarge || node.coverImage?.large
        );
        const bannerImage = sanitizeAniListMediaUrl(node.bannerImage);
        if (!coverExtraLarge && !bannerImage) continue;

        const cleanGenres = (node.genres || [])
          .map((g) => (typeof g === 'string' ? cleanText(g) : ''))
          .filter((g) => g.length > 0 && !MATURE_MANGA_GENRES.has(g.toLowerCase()));

        const meta: AniListMangaMeta = {
          coverExtraLarge,
          bannerImage,
          genres: cleanGenres,
        };

        const titleCandidates = [
          node.title?.english,
          node.title?.romaji,
          ...(Array.isArray(node.synonyms) ? node.synonyms : []),
        ];
        for (const rawTitle of titleCandidates) {
          if (typeof rawTitle !== 'string') continue;
          const clean = cleanText(rawTitle);
          if (!clean) continue;
          const key = normalizeTitleKey(clean);
          if (key.length < 3) continue;
          const existing = map.get(key);
          if (!existing) {
            map.set(key, meta);
          } else if (!existing.bannerImage && meta.bannerImage) {
            map.set(key, {
              coverExtraLarge: existing.coverExtraLarge || meta.coverExtraLarge,
              bannerImage: meta.bannerImage,
              genres: existing.genres.length > 0 ? existing.genres : meta.genres,
            });
          }
        }
      }

      if (map.size > 0) {
        aniListEnrichCache = { map, expiresAt: Date.now() + ANILIST_ENRICH_TTL_MS };
      }
      return map;
    } catch {
      return aniListEnrichCache?.map ?? new Map<string, AniListMangaMeta>();
    } finally {
      aniListEnrichInflight = null;
    }
  })();

  return aniListEnrichInflight;
}

async function fetchAniListBatchByTitles(titles: string[]): Promise<Map<string, AniListMangaMeta>> {
  const result = new Map<string, AniListMangaMeta>();
  const toQuery: string[] = [];

  for (const rawTitle of titles) {
    const clean = cleanText(rawTitle);
    const key = normalizeTitleKey(clean);
    if (!clean || key.length < 2) continue;
    const cached = aniListByTitleCache.get(key);
    if (cached !== undefined) {
      if (cached) result.set(key, cached);
      continue;
    }
    if (!toQuery.some((t) => normalizeTitleKey(t) === key)) {
      toQuery.push(clean);
    }
  }

  if (toQuery.length === 0) return result;

  const batch = toQuery.slice(0, 10);
  const varDefs = batch.map((_, idx) => `$q${idx}: String`).join(', ');
  const fields = batch
    .map(
      (_, idx) =>
        `m${idx}: Media(search: $q${idx}, type: MANGA, sort: SEARCH_MATCH, isAdult: false) { title { romaji english } synonyms genres coverImage { extraLarge large } bannerImage }`
    )
    .join('\n');
  const variables: Record<string, string> = {};
  batch.forEach((t, idx) => {
    variables[`q${idx}`] = t;
  });

  try {
    const { response } = await fetchWithSafeRedirectsDetailed(
      ANILIST_GRAPHQL_URL,
      {
        method: 'POST',
        headers: {
          'User-Agent': 'SQUARE-Media-Hub/1.0',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query: `query (${varDefs}) {\n${fields}\n}`, variables }),
        signal: AbortSignal.timeout(ANILIST_ENRICH_TIMEOUT_MS),
      },
      3,
      assertAllowedUpstreamUrl
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return result;
    }
    const json = (await response.json()) as { data?: Record<string, AniListMediaNode | null> };
    batch.forEach((queriedTitle, idx) => {
      const qKey = normalizeTitleKey(queriedTitle);
      const node = json.data?.[`m${idx}`];
      if (!node) {
        aniListByTitleCache.set(qKey, null);
        return;
      }
      const coverExtraLarge = sanitizeAniListMediaUrl(
        node.coverImage?.extraLarge || node.coverImage?.large
      );
      const bannerImage = sanitizeAniListMediaUrl(node.bannerImage);
      const cleanGenres = (node.genres || [])
        .map((g) => (typeof g === 'string' ? cleanText(g) : ''))
        .filter((g) => g.length > 0 && !MATURE_MANGA_GENRES.has(g.toLowerCase()));
      const matchedTitles = [
        node.title?.english,
        node.title?.romaji,
        ...(Array.isArray(node.synonyms) ? node.synonyms : []),
      ]
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => normalizeTitleKey(s));

      // Verify exact/close title match so unrelated AniList hits don't attach wrong banners
      const isCloseMatch = matchedTitles.some(
        (mk) => mk === qKey || (mk.length >= 5 && qKey.length >= 5 && (mk.includes(qKey) || qKey.includes(mk)))
      );
      if (!isCloseMatch || (!coverExtraLarge && !bannerImage)) {
        aniListByTitleCache.set(qKey, null);
        return;
      }
      const meta: AniListMangaMeta = {
        coverExtraLarge,
        bannerImage,
        genres: cleanGenres,
      };
      aniListByTitleCache.set(qKey, meta);
      result.set(qKey, meta);
    });
  } catch {
    // fail-open cleanly
  }

  return result;
}

export async function enrichTopMangaWithAniListHD(items: MangaItem[]): Promise<MangaItem[]> {
  if (!Array.isArray(items) || items.length === 0) return items;

  try {
    const hdMap = await getAniListMangaHdMap();
    const enrichLimit = Math.min(items.length, 24);

    // Fetch exact AniList banners for any top 10 hero candidates missing from Trending/Popular 50
    const heroCandidatesMissingBanner: string[] = [];
    for (let i = 0; i < Math.min(items.length, 10); i++) {
      const k = normalizeTitleKey(items[i].title);
      if (!k) continue;
      if (!hdMap.get(k)?.bannerImage) {
        heroCandidatesMissingBanner.push(items[i].title);
      }
    }
    const titleMatches =
      heroCandidatesMissingBanner.length > 0
        ? await fetchAniListBatchByTitles(heroCandidatesMissingBanner)
        : new Map<string, AniListMangaMeta>();

    return items.map((item, idx) => {
      if (idx >= enrichLimit) return item;
      const key = normalizeTitleKey(item.title);
      if (!key) return item;
      const meta = titleMatches.get(key)?.bannerImage ? titleMatches.get(key) : hdMap.get(key) || titleMatches.get(key);
      if (!meta) return item;

      const shouldUpgradeCover =
        Boolean(meta.coverExtraLarge) &&
        (!item.cover ||
          scoreCoverQuality(item.cover) < 2 ||
          item.source === 'mangapill' ||
          item.source === 'mangakatana');

      const nextCover = shouldUpgradeCover && meta.coverExtraLarge ? meta.coverExtraLarge : item.cover;
      const nextBanner = meta.bannerImage
        ? meta.bannerImage
        : shouldUpgradeCover && (!item.banner || item.banner === item.cover)
        ? nextCover
        : item.banner;

      const nextGenres = sanitizeItemGenres(
        item.genres.length === 0 && meta.genres.length > 0
          ? meta.genres.slice(0, 5)
          : item.genres
      );

      if (
        nextCover === item.cover &&
        nextBanner === item.banner &&
        nextGenres === item.genres
      ) {
        return item;
      }

      return {
        ...item,
        cover: nextCover,
        banner: nextBanner,
        genres: nextGenres,
      };
    });
  } catch {
    return items;
  }
}

function scoreCoverQuality(cover: string): number {
  if (!cover) return 0;
  let decoded = cover;
  try {
    decoded = decodeURIComponent(cover);
  } catch {
    // keep raw
  }
  if (/\/cover\/fallback\/|\/cover\/small\/|_thumb\./i.test(decoded)) {
    return 1;
  }
  return 2;
}

function mergeProviderCatalogs(lists: MangaItem[][]): MangaItem[] {
  const activeLists = lists.filter((list) => list.length > 0);
  if (activeLists.length === 0) return [];

  const merged: MangaItem[] = [];
  const indexByKey = new Map<string, number>();
  const cursors = new Array<number>(activeLists.length).fill(0);

  let remaining = true;
  while (remaining) {
    remaining = false;
    for (let i = 0; i < activeLists.length; i++) {
      const list = activeLists[i];
      const idx = cursors[i];
      if (idx >= list.length) continue;
      remaining = true;
      cursors[i] = idx + 1;

      const item = list[idx];
      const key = normalizeTitleKey(item.title) || item.id;
      const existingIdx = indexByKey.get(key);
      if (existingIdx === undefined) {
        indexByKey.set(key, merged.length);
        merged.push(item);
        continue;
      }

      const existing = merged[existingIdx];
      const sameSource = existing.source === item.source;
      const upgradeCover = scoreCoverQuality(item.cover) > scoreCoverQuality(existing.cover);
      const nextGenres = existing.genres.length > 0 ? existing.genres : item.genres;
      const nextLatestChapter = existing.latestChapter || item.latestChapter;
      const nextStatus = existing.status || item.status;
      // Never graft recentChapters across differing sources because chapter IDs are source-scoped.
      const nextRecentChapters =
        existing.recentChapters && existing.recentChapters.length > 0
          ? existing.recentChapters
          : sameSource
          ? item.recentChapters
          : undefined;
      const nextRating = existing.rating ?? item.rating;
      const nextUpdatedAt = existing.updatedAt || (sameSource ? item.updatedAt : undefined);

      if (
        upgradeCover ||
        nextGenres !== existing.genres ||
        nextLatestChapter !== existing.latestChapter ||
        nextStatus !== existing.status ||
        nextRecentChapters !== existing.recentChapters ||
        nextRating !== existing.rating ||
        nextUpdatedAt !== existing.updatedAt
      ) {
        merged[existingIdx] = {
          ...existing,
          ...(upgradeCover
            ? {
                cover: item.cover,
                banner: item.banner || item.cover,
              }
            : {}),
          genres: nextGenres,
          latestChapter: nextLatestChapter,
          status: nextStatus,
          ...(nextRecentChapters && nextRecentChapters.length > 0
            ? { recentChapters: nextRecentChapters }
            : {}),
          ...(nextRating !== undefined ? { rating: nextRating } : {}),
          ...(nextUpdatedAt ? { updatedAt: nextUpdatedAt } : {}),
        };
      }
    }
  }

  return merged;
}

async function searchMangaPillCatalog(
  q: string,
  genre: string,
  sort = ''
): Promise<MangaItem[]> {
  let items: MangaItem[] = [];

  if (q || genre) {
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
    return items;
  }

  const primaryPaths =
    sort === 'latest'
      ? [`${MANGAPILL_ORIGIN}/chapters`, `${MANGAPILL_ORIGIN}/`]
      : [`${MANGAPILL_ORIGIN}/`, `${MANGAPILL_ORIGIN}/chapters`];

  for (const pageUrl of primaryPaths) {
    const res = await fetchUpstreamHtml(pageUrl);
    if (res.html) {
      items = parseMangaPillCardsFromHome(res.html);
      if (items.length > 0) break;
    }
  }

  if (items.length === 0) {
    const popRes = await fetchUpstreamHtml(`${MANGAPILL_ORIGIN}/search?q=one`);
    if (popRes.html) {
      items = parseMangaPillSearchResults(popRes.html);
    }
  }

  return items;
}

export async function getMangaCatalog(
  rawQuery = '',
  rawGenre = '',
  rawSource = 'all',
  rawSort = ''
): Promise<MangaItem[]> {
  const q = cleanText(rawQuery);
  const gClean = cleanText(rawGenre);
  const genre = gClean && gClean.toLowerCase() !== 'all' ? gClean : '';
  const source = normalizeMangaSource(rawSource);
  const sort = rawSort.trim().toLowerCase() === 'latest' ? 'latest' : '';

  const cacheKey =
    q || genre
      ? `src:${source}|search:${q.toLowerCase()}|genre:${genre.toLowerCase()}|sort:${sort || 'default'}`
      : `src:${source}|trending|sort:${sort || 'default'}`;
  const cached = catalogCache.get(cacheKey);
  if (cached) return cached;

  let items: MangaItem[] = [];

  if (source === 'weebcentral') {
    try {
      items = await providers.searchWeebCentral(q, genre);
    } catch {
      items = [];
    }
  } else if (source === 'mangapill') {
    try {
      items = await searchMangaPillCatalog(q, genre, sort);
    } catch {
      items = [];
    }
  } else if (source === 'mangakatana') {
    try {
      items = await providers.searchMangaKatana(q, genre, sort);
    } catch {
      items = [];
    }
  } else if (source === 'webtoonclub') {
    try {
      items = await providers.searchWebtoonClub(q, genre);
    } catch {
      items = [];
    }
  } else if (source === 'asurascans') {
    try {
      items = await jsonProviders.searchAsura(q, genre, sort);
    } catch {
      items = [];
    }
  } else if (source === 'vortexscans') {
    try {
      items = await jsonProviders.searchVortex(q, genre, sort);
    } catch {
      items = [];
    }
  } else if (source === 'mangadot') {
    try {
      items = await jsonProviders.searchMangaDot(q, genre, sort);
    } catch {
      items = [];
    }
  } else if (source === 'webtoons') {
    try {
      items = await providers.searchWebtoons(q, genre);
    } catch {
      items = [];
    }
  } else if (source === 'baetoon') {
    try {
      items = await providers.searchBaeToon(q, genre);
    } catch {
      items = [];
    }
  } else if (source === 'wuxiaclick') {
    try {
      items = await novelProviders.searchWuxiaClick(q);
    } catch {
      items = [];
    }
  } else if (source === 'novelping') {
    try {
      items = await novelProviders.searchNovelPing(q, sort);
    } catch {
      items = [];
    }
  } else if (source === 'novelphoenix') {
    try {
      items = await novelProviders.searchNovelPhoenix(q, sort);
    } catch {
      items = [];
    }
  } else if (source === 'novelbuddy') {
    try {
      items = await novelProviders.searchNovelBuddy(q, sort);
    } catch {
      items = [];
    }
  } else if (source === 'mangadex') {
    try {
      items = await searchMangaDexCatalog(q, genre, sort);
    } catch {
      items = [];
    }
  } else {
    const settled = await Promise.allSettled(
      sort === 'latest'
        ? [
            jsonProviders.searchAsura(q, genre, sort),
            jsonProviders.searchVortex(q, genre, sort),
            jsonProviders.searchMangaDot(q, genre, sort),
            providers.searchMangaKatana(q, genre, sort),
            searchMangaPillCatalog(q, genre, sort),
          ]
        : [
            providers.searchWeebCentral(q, genre),
            searchMangaPillCatalog(q, genre, sort),
            providers.searchMangaKatana(q, genre, sort),
            providers.searchWebtoonClub(q, genre),
            providers.searchWebtoons(q, genre),
            jsonProviders.searchAsura(q, genre, sort),
            jsonProviders.searchVortex(q, genre, sort),
            jsonProviders.searchMangaDot(q, genre, sort),
            novelProviders.searchWuxiaClick(q),
            novelProviders.searchNovelPing(q, sort),
            novelProviders.searchNovelPhoenix(q, sort),
          ]
    );

    const lists = settled.map((entry) => (entry.status === 'fulfilled' ? entry.value : []));
    items = mergeProviderCatalogs(lists);

    // MangaDex fallback when combined open-provider results are sparse (< 6)
    if (items.length < 6) {
      try {
        const mdItems = await searchMangaDexCatalog(q, genre, sort);
        if (mdItems.length > 0) {
          items = mergeProviderCatalogs([items, mdItems]);
        }
      } catch {
        // preserve whatever primary providers returned
      }
    }
  }

  if (items.length > 0) {
    items = await enrichTopMangaWithAniListHD(items);
    items = items.map((item) => ({
      ...item,
      genres: sanitizeItemGenres(item.genres),
    }));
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

  const wc = parseWeebCentralId(id);
  if (wc) {
    result = await providers.getWeebCentralDetail(wc.seriesId, wc.slug);
  } else {
    const mkSlug = parseMangaKatanaId(id);
    if (mkSlug) {
      result = await providers.getMangaKatanaDetail(mkSlug);
    } else {
      const wtcSlug = parseWebtoonClubId(id);
      if (wtcSlug) {
        result = await providers.getWebtoonClubDetail(wtcSlug);
      } else {
        const asuraSlug = parseAsuraId(id);
        if (asuraSlug) {
          result = await jsonProviders.getAsuraDetail(asuraSlug);
        } else {
          const vortexSlug = parseVortexId(id);
          if (vortexSlug) {
            result = await jsonProviders.getVortexDetail(vortexSlug);
          } else {
            const mdotId = parseMangaDotId(id);
            if (mdotId) {
              result = await jsonProviders.getMangaDotDetail(mdotId);
            } else {
              const wt = parseWebtoonsId(id);
              if (wt) {
                result = await providers.getWebtoonsDetail(wt.genre, wt.slug, wt.titleNo);
              } else {
                const btSlug = parseBaeToonId(id);
                if (btSlug) {
                  result = await providers.getBaeToonDetail(btSlug);
                } else {
                  const wxSlug = parseWuxiaClickId(id);
                  if (wxSlug) {
                    result = await novelProviders.getWuxiaClickDetail(wxSlug);
                  } else {
                    const npSlug = parseNovelPingId(id);
                    if (npSlug) {
                      result = await novelProviders.getNovelPingDetail(npSlug);
                    } else {
                      const npxSlug = parseNovelPhoenixId(id);
                      if (npxSlug) {
                        result = await novelProviders.getNovelPhoenixDetail(npxSlug);
                      } else {
                        const nbSlug = parseNovelBuddyId(id);
                        if (nbSlug) {
                          result = await novelProviders.getNovelBuddyDetail(nbSlug);
                        } else {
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
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  if (result) {
    result = {
      ...result,
      manga: {
        ...result.manga,
        genres: sanitizeItemGenres(result.manga.genres),
      },
    };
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

  const wcChapId = parseWeebCentralChapterId(chapterId);
  if (wcChapId) {
    result = await providers.getWeebCentralPages(wcChapId);
  } else {
    const mkChap = parseMangaKatanaChapterId(chapterId);
    if (mkChap) {
      result = await providers.getMangaKatanaPages(mkChap.slug, mkChap.chapSeg);
    } else {
      const wtcChap = parseWebtoonClubChapterId(chapterId);
      if (wtcChap) {
        result = await providers.getWebtoonClubPages(wtcChap.slug, wtcChap.chapSeg);
      } else {
        const asChap = parseAsuraChapterId(chapterId);
        if (asChap) {
          result = await jsonProviders.getAsuraPages(asChap.seriesSlug, asChap.chapSlug);
        } else {
          const vxChapId = parseVortexChapterId(chapterId);
          if (vxChapId) {
            result = await jsonProviders.getVortexPages(vxChapId);
          } else {
            const mdotChapId = parseMangaDotChapterId(chapterId);
            if (mdotChapId) {
              result = await jsonProviders.getMangaDotPages(mdotChapId);
            } else {
              const wtChap = parseWebtoonsChapterId(chapterId);
              if (wtChap) {
                result = await providers.getWebtoonsPages(
                  wtChap.genre,
                  wtChap.slug,
                  wtChap.titleNo,
                  wtChap.episodeNo
                );
              } else {
                const btChap = parseBaeToonChapterId(chapterId);
                if (btChap) {
                  result = await providers.getBaeToonPages(btChap);
                } else {
                  const wxChap = parseWuxiaClickChapterId(chapterId);
                  if (wxChap) {
                    result = await novelProviders.getWuxiaClickPages(wxChap);
                  } else {
                    const npChap = parseNovelPingChapterId(chapterId);
                    if (npChap) {
                      result = await novelProviders.getNovelPingPages(npChap.bookSlug, npChap.chapSlug);
                    } else {
                      const npxChap = parseNovelPhoenixChapterId(chapterId);
                      if (npxChap) {
                        result = await novelProviders.getNovelPhoenixPages(npxChap.bookSlug, npxChap.chapSlug);
                      } else {
                        const nbChap = parseNovelBuddyChapterId(chapterId);
                        if (nbChap) {
                          result = await novelProviders.getNovelBuddyPages(nbChap.bookSlug, nbChap.chapSlug);
                        } else {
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
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  if (result && result.pages.length > 0) {
    pagesCache.set(chapterId, result);
  }
  return result;
}

function sniffImageMime(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 4 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.length >= 6) {
    const gifHdr = buf.subarray(0, 6).toString('ascii');
    if (gifHdr === 'GIF87a' || gifHdr === 'GIF89a') {
      return 'image/gif';
    }
  }
  if (
    buf.length >= 12 &&
    buf.subarray(4, 8).toString('ascii') === 'ftyp' &&
    (buf.subarray(8, 12).toString('ascii') === 'avif' ||
      buf.subarray(8, 12).toString('ascii') === 'avis')
  ) {
    return 'image/avif';
  }
  return null;
}

export async function fetchMangaPageBuffer(
  pageUrl: string,
): Promise<{ data: Buffer; ext: string } | null> {
  let rawUrl = pageUrl.trim();
  let rawRef = '';

  if (rawUrl.startsWith('/api/manga/image?')) {
    try {
      const localParsed = new URL(rawUrl, 'http://localhost');
      rawUrl = localParsed.searchParams.get('url') || '';
      rawRef = localParsed.searchParams.get('ref') || '';
    } catch {
      return null;
    }
  }

  if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
    return null;
  }

  let parsedInitial: URL;
  try {
    parsedInitial = new URL(rawUrl);
  } catch {
    return null;
  }

  if (!isAllowedMangaImageHostname(parsedInitial.hostname)) {
    return null;
  }

  const referer = resolveSafeReferer(rawRef, parsedInitial.hostname);

  try {
    const { response: upstream } = await fetchWithSafeRedirectsDetailed(
      parsedInitial.toString(),
      {
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          'Accept-Encoding': 'identity',
          Referer: referer,
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      },
      3,
      (redirectTarget) => {
        if (!isAllowedMangaImageHostname(redirectTarget.hostname)) {
          throw new Error('Redirect to disallowed image host');
        }
      },
    );

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      return null;
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length === 0 || buf.length > 15 * 1024 * 1024) return null;

    const ct = (upstream.headers.get('content-type') || '').toLowerCase();
    let ext = 'jpg';
    if (ct.includes('png') || /\.png(?:\?|$)/i.test(rawUrl)) ext = 'png';
    else if (ct.includes('webp') || /\.webp(?:\?|$)/i.test(rawUrl)) ext = 'webp';
    else if (ct.includes('gif') || /\.gif(?:\?|$)/i.test(rawUrl)) ext = 'gif';

    return { data: buf, ext };
  } catch {
    return null;
  }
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
          'Accept-Encoding': 'identity',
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

    const hasContentEncoding = Boolean((upstream.headers.get('content-encoding') || '').trim());
    const declaredLength = Number(upstream.headers.get('content-length') || 0);
    if (!hasContentEncoding && Number.isFinite(declaredLength) && declaredLength > MAX_MANGA_IMAGE_BYTES) {
      await upstream.body?.cancel().catch(() => {});
      res.status(413).json({ error: 'Image exceeds 25 MB limit' });
      return;
    }

    const rawContentType = (upstream.headers.get('content-type') || '').trim();
    let mimeType = rawContentType.split(';')[0].trim().toLowerCase();
    const needsSniff = !mimeType || mimeType === 'application/octet-stream';

    if (!needsSniff && (!mimeType.startsWith('image/') || mimeType === 'image/svg+xml')) {
      await upstream.body?.cancel().catch(() => {});
      res.status(415).json({ error: 'Upstream response is not a supported image' });
      return;
    }

    if (!upstream.body) {
      if (needsSniff) {
        res.status(415).json({ error: 'Upstream response is not a supported image' });
        return;
      }
      res.status(200);
      res.setHeader('Content-Type', mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Cache-Control', 'public, max-age=86400');
      if (!hasContentEncoding && Number.isFinite(declaredLength) && declaredLength > 0) {
        res.setHeader('Content-Length', String(declaredLength));
      }
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    let clientClosed = false;
    let totalBytes = 0;

    res.on('close', () => {
      if (!res.writableFinished) {
        clientClosed = true;
        void reader.cancel().catch(() => {});
      }
    });

    let initialBuffer: Buffer | null = null;
    if (needsSniff) {
      const peekChunks: Buffer[] = [];
      let peekBytes = 0;
      while (!clientClosed && peekBytes < 12) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        peekChunks.push(chunk);
        peekBytes += chunk.byteLength;
        if (peekBytes > MAX_MANGA_IMAGE_BYTES) {
          void reader.cancel().catch(() => {});
          res.status(413).json({ error: 'Image exceeds 25 MB limit' });
          return;
        }
      }

      if (clientClosed) {
        void reader.cancel().catch(() => {});
        return;
      }

      initialBuffer = peekChunks.length === 1 ? peekChunks[0] : Buffer.concat(peekChunks);
      const sniffed = sniffImageMime(initialBuffer);
      if (!sniffed) {
        void reader.cancel().catch(() => {});
        res.status(415).json({ error: 'Upstream response is not a supported image' });
        return;
      }
      mimeType = sniffed;
    }

    if (clientClosed || res.destroyed) {
      void reader.cancel().catch(() => {});
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (!hasContentEncoding && Number.isFinite(declaredLength) && declaredLength > 0) {
      res.setHeader('Content-Length', String(declaredLength));
    }

    const writeChunk = async (buf: Buffer): Promise<boolean> => {
      totalBytes += buf.byteLength;
      if (totalBytes > MAX_MANGA_IMAGE_BYTES) {
        void reader.cancel().catch(() => {});
        if (!res.destroyed) res.destroy();
        return false;
      }
      if (!res.write(buf)) {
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
      return true;
    };

    try {
      if (initialBuffer && initialBuffer.byteLength > 0) {
        const ok = await writeChunk(initialBuffer);
        if (!ok) return;
      }
      while (!clientClosed && !res.destroyed) {
        const { done, value } = await reader.read();
        if (done) break;
        const ok = await writeChunk(Buffer.from(value));
        if (!ok) return;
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
