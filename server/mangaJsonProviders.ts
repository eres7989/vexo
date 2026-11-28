import { load } from 'cheerio';
import type { MangaChapter, MangaItem } from '../src/types/media.js';
import type { MangaDetailResult, MangaPagesResult } from './manga.js';
import { stripProviderBranding } from './mangaProviders.js';

export const ASURA_SITE_ORIGIN = 'https://asurascans.com';
export const ASURA_API_ORIGIN = 'https://api.asurascans.com';
export const VORTEX_SITE_ORIGIN = 'https://vortexscans.org';
export const VORTEX_API_ORIGIN = 'https://api.vortexscans.org';
export const MANGADOT_ORIGIN = 'https://mangadot.net';

const VORTEX_GENRES_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const STRICT_SLUG_RE = /^[a-z0-9._-]+$/;
const STRICT_DIGITS_RE = /^\d{1,12}$/;

const MATURE_TEXT_RE =
  /(?:^|[^a-z0-9+])(adult|mature|smut|erotica|erotic|explicit|hentai|pornhwa|nsfw|ecchi|harem|yaoi|yuri|lewd|steamy|18\+|18-plus|r18|r-18|pervert|milf|incest|ntr|uncensored)(?:$|[^a-z0-9+])/i;

export interface MangaJsonProviderDeps {
  fetchUpstreamJson: <T>(
    url: string,
    referer?: string
  ) => Promise<{ status: number; data: T | null }>;
  wrapMangaImageUrl: (rawUrl: string, refererOrigin: string) => string;
  cleanText: (text: string) => string;
  isMatureGenre: (genre: string) => boolean;
}

interface AsuraGenreEntity {
  id?: number;
  name?: string;
  slug?: string;
}

interface AsuraLatestChapterEntity {
  id?: number;
  number?: number | string;
  slug?: string;
  title?: string;
  published_at?: string;
  created_at?: string;
  is_premium?: boolean;
  is_locked?: boolean;
}

interface AsuraSeriesEntity {
  id?: number;
  slug?: string;
  title?: string;
  description?: string;
  cover?: string;
  banner?: string;
  status?: string;
  type?: string;
  rating?: number;
  last_chapter_at?: string;
  updated_at?: string;
  genres?: AsuraGenreEntity[];
  latest_chapters?: AsuraLatestChapterEntity[];
}

interface AsuraChapterEntity {
  id?: number;
  number?: number | string;
  slug?: string;
  title?: string;
  published_at?: string;
  created_at?: string;
  is_premium?: boolean;
  is_locked?: boolean;
}

interface AsuraPageEntity {
  url?: string;
}

interface VortexGenreEntity {
  id?: number;
  name?: string;
}

interface VortexChapterSummary {
  id?: number;
  number?: number | string;
  title?: string;
  slug?: string;
  createdAt?: string;
  price?: number | string | null;
  isLocked?: boolean;
  isPermanentlyLocked?: boolean;
  isLockedByCoins?: boolean;
  isAccessible?: boolean;
}

interface VortexPostEntity {
  id?: number;
  slug?: string;
  postTitle?: string;
  postContent?: string;
  isNovel?: boolean;
  featuredImage?: string;
  banner?: string;
  bannerHero?: string;
  seriesType?: string;
  seriesStatus?: string;
  contentRating?: string;
  averageRating?: number;
  genres?: VortexGenreEntity[];
  chapters?: VortexChapterSummary[];
}

interface VortexImageEntity {
  url?: string;
  order?: number | string;
}

/** Validate a URL slug segment against strict traversal and character rules. */
export function isSafeSlug(slug: string): boolean {
  return (
    Boolean(slug) &&
    slug.length <= 160 &&
    STRICT_SLUG_RE.test(slug) &&
    !slug.includes('..') &&
    !slug.startsWith('.') &&
    !slug.endsWith('.')
  );
}

/** Parse and validate an Asura series ID of the form `as-<slug>`. */
export function parseAsuraId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('as-')) return null;
  const slug = clean.slice('as-'.length);
  return isSafeSlug(slug) ? slug : null;
}

/** Parse and validate an Asura chapter ID of the form `aschap-<seriesSlug>--<chapSlug>`. */
export function parseAsuraChapterId(
  rawId: string
): { seriesSlug: string; chapSlug: string } | null {
  const clean = rawId.trim();
  if (!clean.startsWith('aschap-')) return null;
  const rest = clean.slice('aschap-'.length);
  const sepIdx = rest.lastIndexOf('--');
  if (sepIdx <= 0) return null;
  const seriesSlug = rest.slice(0, sepIdx);
  const chapSlug = rest.slice(sepIdx + 2);
  if (!isSafeSlug(seriesSlug) || !isSafeSlug(chapSlug)) return null;
  return { seriesSlug, chapSlug };
}

/** Parse and validate a Vortex series ID of the form `vx-<slug>`. */
export function parseVortexId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('vx-')) return null;
  const slug = clean.slice('vx-'.length);
  return isSafeSlug(slug) ? slug : null;
}

/** Parse and validate a Vortex numeric chapter ID of the form `vxchap-<numericId>`. */
export function parseVortexChapterId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('vxchap-')) return null;
  const chapterId = clean.slice('vxchap-'.length);
  return STRICT_DIGITS_RE.test(chapterId) ? chapterId : null;
}

/** Unwrap WordPress Photon proxy URLs (i0.wp.com/storage.vortexscans.org/...) back to direct origin URLs. */
function unwrapVortexImageUrl(rawUrl: string | undefined): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (/^i\d+\.wp\.com$/i.test(parsed.hostname)) {
      const strippedPath = parsed.pathname
        .replace(/^\/+/, '')
        .replace(/^(?:ssl:|https?:\/\/)+/i, '');
      if (!strippedPath) return '';
      return new URL(`https://${strippedPath}`).toString();
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function normalizeRating(raw: unknown): number | undefined {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
      ? Number(raw)
      : Number.NaN;
  if (!Number.isFinite(num) || num <= 0 || num > 10) return undefined;
  const rounded = Math.round(num * 10) / 10;
  return rounded > 0 && rounded <= 10 ? rounded : undefined;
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

export function parseMangaDotId(rawId: string): string | null {
  const m = rawId.trim().match(/^mdot-(\d{1,12})$/i);
  return m ? m[1] : null;
}

export function parseMangaDotChapterId(rawChapterId: string): string | null {
  const m = rawChapterId.trim().match(/^mdotchap-(\d{1,12})$/i);
  return m ? m[1] : null;
}

function formatStatusLabel(rawStatus: string | undefined): string | undefined {
  const clean = (rawStatus || '').trim().toLowerCase();
  if (!clean) return undefined;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function normalizeAsuraGenreSlug(rawGenre: string): string {
  return rawGenre
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeVortexGenreKeys(rawGenre: string): { spaceKey: string; compactKey: string } {
  const lower = rawGenre.trim().toLowerCase();
  return {
    spaceKey: lower.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim(),
    compactKey: lower.replace(/[^a-z0-9]/g, ''),
  };
}

/** Factory for AsuraScans and VortexScans JSON API manga providers. */
export function createMangaJsonProviders(deps: MangaJsonProviderDeps) {
  const { fetchUpstreamJson, wrapMangaImageUrl, cleanText, isMatureGenre } = deps;

  let vortexGenreCache: { map: Map<string, number[]>; expiresAt: number } | null = null;
  let vortexGenreInflight: Promise<Map<string, number[]>> | null = null;

  function htmlToCleanText(rawHtml: string | undefined): string {
    const val = (rawHtml || '').trim();
    if (!val) return '';
    // Insert spaces at block boundaries before extracting text so adjacent <p> blocks don't run together.
    const spaced = val.replace(/<\/(p|div|li|h[1-6])>/gi, '</$1> ').replace(/<br\s*\/?>/gi, ' ');
    return stripProviderBranding(load(spaced).text());
  }

  function sanitizeMangaDescription(rawHtml: string | undefined, title: string): string {
    const cleaned = htmlToCleanText(rawHtml);
    return cleaned || `Read ${title} chapters online in HD.`;
  }

  function buildChapterEntry(
    id: string,
    rawNumber: number | string | undefined,
    rawTitle: string | undefined,
    fallbackIndex: number,
    publishedAt?: string
  ): MangaChapter {
    const parsedNum =
      rawNumber !== undefined && rawNumber !== null && String(rawNumber).trim() !== ''
        ? Number(rawNumber)
        : Number.NaN;
    const number = Number.isFinite(parsedNum) ? parsedNum : fallbackIndex + 1;
    const customTitle = stripProviderBranding(rawTitle);
    const chapterLabel = Number.isFinite(parsedNum)
      ? `Chapter ${parsedNum}`
      : customTitle || `Chapter ${fallbackIndex + 1}`;
    const title =
      customTitle && customTitle.toLowerCase() !== chapterLabel.toLowerCase()
        ? `${chapterLabel}: ${customTitle}`
        : chapterLabel;

    return {
      id,
      title,
      number,
      chapterLabel,
      ...(publishedAt ? { publishedAt } : {}),
    };
  }

  function hasMatureContent(
    genres: string[],
    ...textFields: Array<string | undefined>
  ): boolean {
    if (genres.some((g) => isMatureGenre(g) || MATURE_TEXT_RE.test(g))) {
      return true;
    }
    return textFields.some((field) => {
      const val = (field || '').trim();
      return Boolean(val) && MATURE_TEXT_RE.test(val);
    });
  }

  async function getVortexGenreMap(): Promise<Map<string, number[]>> {
    const now = Date.now();
    if (vortexGenreCache && vortexGenreCache.expiresAt > now) {
      return vortexGenreCache.map;
    }
    if (vortexGenreInflight) {
      return vortexGenreInflight;
    }

    vortexGenreInflight = (async () => {
      try {
        const res = await fetchUpstreamJson<VortexGenreEntity[]>(
          `${VORTEX_API_ORIGIN}/api/genres`,
          `${VORTEX_SITE_ORIGIN}/`
        );
        if (res.status >= 400 || !Array.isArray(res.data)) {
          return vortexGenreCache?.map ?? new Map<string, number[]>();
        }

        const map = new Map<string, number[]>();
        const addKey = (key: string, id: number) => {
          if (!key) return;
          const existing = map.get(key) || [];
          if (!existing.includes(id)) {
            existing.push(id);
            map.set(key, existing);
          }
        };

        for (const entry of res.data) {
          const id = Number(entry?.id);
          const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
          if (!Number.isInteger(id) || id <= 0 || !name) continue;
          const { spaceKey, compactKey } = normalizeVortexGenreKeys(name);
          addKey(spaceKey, id);
          addKey(compactKey, id);
        }

        if (map.size > 0) {
          vortexGenreCache = { map, expiresAt: Date.now() + VORTEX_GENRES_TTL_MS };
        }
        return map;
      } catch {
        return vortexGenreCache?.map ?? new Map<string, number[]>();
      } finally {
        vortexGenreInflight = null;
      }
    })();

    return vortexGenreInflight;
  }

  function resolveVortexGenreIds(map: Map<string, number[]>, rawGenre: string): number[] {
    const { spaceKey, compactKey } = normalizeVortexGenreKeys(rawGenre);
    const ids = new Set<number>();
    for (const id of map.get(spaceKey) || []) ids.add(id);
    for (const id of map.get(compactKey) || []) ids.add(id);
    return Array.from(ids);
  }

  // ---------------- AsuraScans ----------------

  async function searchAsura(query: string, genre = '', sort = ''): Promise<MangaItem[]> {
    const q = cleanText(query);
    const g = cleanText(genre);
    if (g && (isMatureGenre(g) || MATURE_TEXT_RE.test(g))) return [];

    const params = new URLSearchParams({ page: '1' });
    if (q) params.set('search', q);
    if (g) {
      const genreSlug = normalizeAsuraGenreSlug(g);
      if (genreSlug) params.set('genre', genreSlug);
    }
    if (sort === 'latest' && !q && !g) {
      params.set('order', 'latest');
    }

    const res = await fetchUpstreamJson<{ data?: AsuraSeriesEntity[] }>(
      `${ASURA_API_ORIGIN}/api/series?${params.toString()}`,
      `${ASURA_SITE_ORIGIN}/`
    );
    if (res.status >= 500) {
      throw new Error(`Asura catalog upstream error (${res.status})`);
    }
    const list = Array.isArray(res.data?.data) ? res.data.data : [];
    const items: MangaItem[] = [];

    for (const item of list) {
      const slug = (item.slug || '').trim();
      const title = stripProviderBranding(item.title);
      if (!slug || !title || !isSafeSlug(slug)) continue;

      const genres = (item.genres || [])
        .map((entry) => cleanText(entry.name || ''))
        .filter(Boolean);
      if (hasMatureContent(genres, title, slug)) continue;

      const cover = wrapMangaImageUrl(item.cover || '', `${ASURA_SITE_ORIGIN}/`);
      if (!cover) continue;
      const banner = wrapMangaImageUrl(item.banner || '', `${ASURA_SITE_ORIGIN}/`) || cover;

      const description = sanitizeMangaDescription(item.description, title);

      const seenChapSlugs = new Set<string>();
      const recentSortable: Array<{ ch: MangaChapter; orderIdx: number }> = [];
      const rawLatest = Array.isArray(item.latest_chapters) ? item.latest_chapters : [];
      rawLatest.forEach((chap, idx) => {
        if (chap.is_premium === true || chap.is_locked === true) return;
        const chapSlug = (chap.slug || '').trim();
        if (!isSafeSlug(chapSlug) || seenChapSlugs.has(chapSlug)) return;
        const rawChapTitle = cleanText(chap.title || '');
        if (rawChapTitle && hasMatureContent([], rawChapTitle)) return;
        seenChapSlugs.add(chapSlug);

        const publishedAt = normalizeIsoTimestamp(chap.published_at || chap.created_at);
        recentSortable.push({
          ch: buildChapterEntry(
            `aschap-${slug}--${chapSlug}`,
            chap.number,
            rawChapTitle,
            idx,
            publishedAt
          ),
          orderIdx: idx,
        });
      });

      recentSortable.sort((a, b) =>
        b.ch.number !== a.ch.number ? b.ch.number - a.ch.number : a.orderIdx - b.orderIdx
      );
      const recentChapters = recentSortable.slice(0, 3).map((entry) => entry.ch);
      const latestChapter = recentChapters[0]?.chapterLabel;
      const rating = normalizeRating(item.rating);
      const updatedAt =
        normalizeIsoTimestamp(item.last_chapter_at || item.updated_at) ||
        recentChapters[0]?.publishedAt;

      items.push({
        id: `as-${slug}`,
        title,
        subtitle: latestChapter ? `Latest ${latestChapter}` : 'Manhwa & Manga',
        cover,
        banner,
        genres,
        status: formatStatusLabel(item.status),
        description,
        latestChapter,
        ...(recentChapters.length > 0 ? { recentChapters } : {}),
        ...(rating !== undefined ? { rating } : {}),
        ...(updatedAt ? { updatedAt } : {}),
        source: 'asurascans',
      });
    }

    return items;
  }

  async function getAsuraDetail(slug: string): Promise<MangaDetailResult | null> {
    if (!isSafeSlug(slug)) return null;

    const encodedSlug = encodeURIComponent(slug);
    const [seriesRes, chaptersRes] = await Promise.all([
      fetchUpstreamJson<{ series?: AsuraSeriesEntity }>(
        `${ASURA_API_ORIGIN}/api/series/${encodedSlug}`,
        `${ASURA_SITE_ORIGIN}/`
      ),
      fetchUpstreamJson<{ data?: AsuraChapterEntity[] }>(
        `${ASURA_API_ORIGIN}/api/series/${encodedSlug}/chapters`,
        `${ASURA_SITE_ORIGIN}/`
      ),
    ]);

    if (seriesRes.status >= 500) {
      throw new Error(`Asura detail upstream error (${seriesRes.status})`);
    }
    if (chaptersRes.status >= 400 && chaptersRes.status !== 404) {
      throw new Error(`Asura chapters upstream error (${chaptersRes.status})`);
    }
    if (seriesRes.status === 404 || !seriesRes.data?.series) {
      return null;
    }

    const series = seriesRes.data.series;
    const title = stripProviderBranding(series.title);
    const seriesSlug = isSafeSlug((series.slug || '').trim()) ? (series.slug || '').trim() : slug;
    if (!title) return null;

    const genres = (series.genres || [])
      .map((entry) => cleanText(entry.name || ''))
      .filter(Boolean);
    if (hasMatureContent(genres, title, seriesSlug)) {
      return null;
    }

    const rawChapters = Array.isArray(chaptersRes.data?.data) ? chaptersRes.data.data : [];
    const seenChapSlugs = new Set<string>();
    const sortable: Array<{ ch: MangaChapter; orderIdx: number }> = [];

    rawChapters.forEach((entry, idx) => {
      if (entry.is_premium === true || entry.is_locked === true) return;
      const chapSlug = (entry.slug || '').trim();
      if (!isSafeSlug(chapSlug) || seenChapSlugs.has(chapSlug)) return;
      const rawChapTitle = cleanText(entry.title || '');
      if (rawChapTitle && hasMatureContent([], rawChapTitle)) return;
      seenChapSlugs.add(chapSlug);

      const publishedAt = normalizeIsoTimestamp(entry.published_at || entry.created_at);
      sortable.push({
        ch: buildChapterEntry(
          `aschap-${seriesSlug}--${chapSlug}`,
          entry.number,
          rawChapTitle,
          idx,
          publishedAt
        ),
        orderIdx: idx,
      });
    });

    sortable.sort((a, b) =>
      a.ch.number !== b.ch.number ? a.ch.number - b.ch.number : a.orderIdx - b.orderIdx
    );
    const chapters = sortable.map((entry) => entry.ch);

    const cover = wrapMangaImageUrl(series.cover || '', `${ASURA_SITE_ORIGIN}/`);
    const banner = wrapMangaImageUrl(series.banner || '', `${ASURA_SITE_ORIGIN}/`) || cover;
    const description = sanitizeMangaDescription(series.description, title);
    const latestChapter =
      chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined;
    const rating = normalizeRating(series.rating);
    const updatedAt =
      normalizeIsoTimestamp(series.last_chapter_at || series.updated_at) ||
      chapters[chapters.length - 1]?.publishedAt;

    const manga: MangaItem = {
      id: `as-${seriesSlug}`,
      title,
      subtitle: chapters.length > 0 ? `${chapters.length} Chapters` : 'Manhwa & Manga',
      cover,
      banner,
      genres,
      status: formatStatusLabel(series.status),
      description,
      latestChapter,
      ...(rating !== undefined ? { rating } : {}),
      ...(updatedAt ? { updatedAt } : {}),
      source: 'asurascans',
      chapters,
    };

    return { manga, chapters };
  }

  async function getAsuraPages(
    seriesSlug: string,
    chapSlug: string
  ): Promise<MangaPagesResult | null> {
    if (!isSafeSlug(seriesSlug) || !isSafeSlug(chapSlug)) return null;
    if (hasMatureContent([], seriesSlug)) return null;

    const res = await fetchUpstreamJson<{
      data?: {
        is_locked?: boolean;
        is_premium?: boolean;
        chapter?: {
          number?: number | string;
          title?: string;
          is_locked?: boolean;
          is_premium?: boolean;
          pages?: AsuraPageEntity[];
        };
      };
    }>(
      `${ASURA_API_ORIGIN}/api/series/${encodeURIComponent(seriesSlug)}/chapters/${encodeURIComponent(chapSlug)}`,
      `${ASURA_SITE_ORIGIN}/`
    );

    if (res.status === 404) return null;
    if (res.status >= 500) {
      throw new Error(`Asura pages upstream error (${res.status})`);
    }
    const payload = res.data?.data;
    if (!payload?.chapter) return null;
    if (
      payload.is_locked === true ||
      payload.is_premium === true ||
      payload.chapter.is_locked === true ||
      payload.chapter.is_premium === true
    ) {
      return { pages: [] };
    }

    const chNum = payload.chapter.number;
    const chTitle = stripProviderBranding(payload.chapter.title);
    if (hasMatureContent([], seriesSlug, chTitle)) return null;

    const rawPages = Array.isArray(payload.chapter.pages) ? payload.chapter.pages : [];
    const pages = rawPages
      .map((p) => wrapMangaImageUrl(p.url || '', `${ASURA_SITE_ORIGIN}/`))
      .filter(Boolean);
    const title =
      chNum !== undefined && chNum !== null && String(chNum).trim() !== ''
        ? chTitle
          ? `Chapter ${chNum}: ${chTitle}`
          : `Chapter ${chNum}`
        : chTitle || undefined;

    return { pages, title };
  }

  // ---------------- VortexScans ----------------

  function isVortexChapterFree(ch: VortexChapterSummary): boolean {
    if (ch.isAccessible === false) return false;
    if (ch.isLocked || ch.isPermanentlyLocked || ch.isLockedByCoins) return false;
    if (ch.price !== undefined && ch.price !== null && Number(ch.price) > 0) return false;
    return true;
  }

  async function searchVortex(query: string, genre = '', sort = ''): Promise<MangaItem[]> {
    const q = cleanText(query);
    const g = cleanText(genre);
    if (g && (isMatureGenre(g) || MATURE_TEXT_RE.test(g))) return [];

    const params = new URLSearchParams({
      page: '1',
      perPage: '24',
      orderBy: sort === 'latest' ? 'updatedAt' : 'views',
    });
    if (q) params.set('searchTerm', q);

    let genreUnmatchedWithQuery = false;
    if (g) {
      const genreMap = await getVortexGenreMap();
      const matchedIds = resolveVortexGenreIds(genreMap, g);
      if (matchedIds.length === 0) {
        if (!q) return [];
        genreUnmatchedWithQuery = true;
      } else {
        params.set('genreIds', matchedIds.join(','));
      }
    }

    const res = await fetchUpstreamJson<{ posts?: VortexPostEntity[] }>(
      `${VORTEX_API_ORIGIN}/api/query?${params.toString()}`,
      `${VORTEX_SITE_ORIGIN}/`
    );
    if (res.status >= 500) {
      throw new Error(`Vortex catalog upstream error (${res.status})`);
    }
    const posts = Array.isArray(res.data?.posts) ? res.data.posts : [];
    const items: MangaItem[] = [];

    for (const post of posts) {
      if (post.isNovel === true || post.seriesType?.toUpperCase() === 'NOVEL') continue;
      const slug = (post.slug || '').trim();
      const title = stripProviderBranding(post.postTitle);
      if (!slug || !title || !isSafeSlug(slug)) continue;

      const genres = (post.genres || [])
        .map((entry) => cleanText((entry.name || '').replace(/_/g, ' ')))
        .filter(Boolean);
      if (hasMatureContent(genres, title, slug, post.contentRating)) continue;

      if (genreUnmatchedWithQuery) {
        const targetNorm = normalizeVortexGenreKeys(g);
        const matchesGenre = genres.some((existing) => {
          const existingNorm = normalizeVortexGenreKeys(existing);
          return (
            existingNorm.spaceKey === targetNorm.spaceKey ||
            existingNorm.compactKey === targetNorm.compactKey
          );
        });
        if (!matchesGenre) continue;
      }

      const rawCover = unwrapVortexImageUrl(post.featuredImage);
      const cover = wrapMangaImageUrl(rawCover, `${VORTEX_SITE_ORIGIN}/`);
      if (!cover) continue;
      const rawBanner = unwrapVortexImageUrl(post.banner || post.bannerHero);
      const banner = wrapMangaImageUrl(rawBanner, `${VORTEX_SITE_ORIGIN}/`) || cover;

      const description = sanitizeMangaDescription(post.postContent, title);

      const freeChapters = (post.chapters || []).filter(isVortexChapterFree);
      const seenChapIds = new Set<string>();
      const recentSortable: Array<{ ch: MangaChapter; orderIdx: number }> = [];
      freeChapters.forEach((entry, idx) => {
        const chapIdStr = entry.id !== undefined && entry.id !== null ? String(entry.id).trim() : '';
        if (!STRICT_DIGITS_RE.test(chapIdStr) || seenChapIds.has(chapIdStr)) return;
        const rawChapTitle = cleanText(entry.title || '');
        if (rawChapTitle && hasMatureContent([], rawChapTitle)) return;
        seenChapIds.add(chapIdStr);

        const publishedAt = normalizeIsoTimestamp(entry.createdAt);
        recentSortable.push({
          ch: buildChapterEntry(
            `vxchap-${chapIdStr}`,
            entry.number,
            rawChapTitle,
            idx,
            publishedAt
          ),
          orderIdx: idx,
        });
      });

      recentSortable.sort((a, b) =>
        b.ch.number !== a.ch.number ? b.ch.number - a.ch.number : a.orderIdx - b.orderIdx
      );
      const recentChapters = recentSortable.slice(0, 3).map((entry) => entry.ch);

      const latestNums = freeChapters
        .map((c) => Number(c.number))
        .filter((n) => Number.isFinite(n));
      const latestNum = latestNums.length > 0 ? Math.max(...latestNums) : Number.NaN;
      const hasLatest = Number.isFinite(latestNum);
      const latestChapter =
        recentChapters[0]?.chapterLabel || (hasLatest ? `Ch. ${latestNum}` : undefined);
      const rating = normalizeRating(post.averageRating);
      const updatedAt = recentChapters[0]?.publishedAt;

      items.push({
        id: `vx-${slug}`,
        title,
        subtitle: latestChapter ? `Latest ${latestChapter}` : 'Manhwa & Manga',
        cover,
        banner,
        genres,
        status: formatStatusLabel(post.seriesStatus),
        description,
        latestChapter,
        ...(recentChapters.length > 0 ? { recentChapters } : {}),
        ...(rating !== undefined ? { rating } : {}),
        ...(updatedAt ? { updatedAt } : {}),
        source: 'vortexscans',
      });
    }

    return items;
  }

  async function getVortexDetail(slug: string): Promise<MangaDetailResult | null> {
    if (!isSafeSlug(slug)) return null;

    const postRes = await fetchUpstreamJson<{ post?: VortexPostEntity }>(
      `${VORTEX_API_ORIGIN}/api/post?postSlug=${encodeURIComponent(slug)}`,
      `${VORTEX_SITE_ORIGIN}/`
    );
    if (postRes.status === 404) return null;
    if (postRes.status >= 500) {
      throw new Error(`Vortex detail upstream error (${postRes.status})`);
    }
    const post = postRes.data?.post;
    if (!post || !post.id) return null;
    if (post.isNovel === true || post.seriesType?.toUpperCase() === 'NOVEL') return null;

    const title = stripProviderBranding(post.postTitle);
    const postSlug = isSafeSlug((post.slug || '').trim()) ? (post.slug || '').trim() : slug;
    if (!title) return null;

    const genres = (post.genres || [])
      .map((entry) => cleanText((entry.name || '').replace(/_/g, ' ')))
      .filter(Boolean);
    if (hasMatureContent(genres, title, postSlug, post.contentRating)) {
      return null;
    }

    const chapsRes = await fetchUpstreamJson<{
      post?: { chapters?: VortexChapterSummary[] };
      chapters?: VortexChapterSummary[];
    }>(
      `${VORTEX_API_ORIGIN}/api/chapters?postId=${encodeURIComponent(String(post.id))}&skip=0&take=500`,
      `${VORTEX_SITE_ORIGIN}/`
    );
    if (chapsRes.status >= 400 && chapsRes.status !== 404) {
      throw new Error(`Vortex chapters upstream error (${chapsRes.status})`);
    }

    const rawChapters = Array.isArray(chapsRes.data?.post?.chapters)
      ? chapsRes.data.post.chapters
      : Array.isArray(chapsRes.data?.chapters)
      ? chapsRes.data.chapters
      : [];

    const seenChapIds = new Set<string>();
    const sortable: Array<{ ch: MangaChapter; orderIdx: number }> = [];

    rawChapters.forEach((entry, idx) => {
      if (!isVortexChapterFree(entry)) return;
      const chapIdStr = entry.id !== undefined && entry.id !== null ? String(entry.id).trim() : '';
      if (!STRICT_DIGITS_RE.test(chapIdStr) || seenChapIds.has(chapIdStr)) return;
      const rawChapTitle = cleanText(entry.title || '');
      if (rawChapTitle && hasMatureContent([], rawChapTitle)) return;
      seenChapIds.add(chapIdStr);

      const publishedAt = normalizeIsoTimestamp(entry.createdAt);
      sortable.push({
        ch: buildChapterEntry(
          `vxchap-${chapIdStr}`,
          entry.number,
          rawChapTitle,
          idx,
          publishedAt
        ),
        orderIdx: idx,
      });
    });

    sortable.sort((a, b) =>
      a.ch.number !== b.ch.number ? a.ch.number - b.ch.number : a.orderIdx - b.orderIdx
    );
    const chapters = sortable.map((entry) => entry.ch);

    const cover = wrapMangaImageUrl(
      unwrapVortexImageUrl(post.featuredImage),
      `${VORTEX_SITE_ORIGIN}/`
    );
    const banner =
      wrapMangaImageUrl(
        unwrapVortexImageUrl(post.banner || post.bannerHero),
        `${VORTEX_SITE_ORIGIN}/`
      ) || cover;
    const description = sanitizeMangaDescription(post.postContent, title);
    const latestChapter =
      chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined;
    const rating = normalizeRating(post.averageRating);
    const updatedAt = chapters[chapters.length - 1]?.publishedAt;

    const manga: MangaItem = {
      id: `vx-${postSlug}`,
      title,
      subtitle: chapters.length > 0 ? `${chapters.length} Chapters` : 'Manhwa & Manga',
      cover,
      banner,
      genres,
      status: formatStatusLabel(post.seriesStatus),
      description,
      latestChapter,
      ...(rating !== undefined ? { rating } : {}),
      ...(updatedAt ? { updatedAt } : {}),
      source: 'vortexscans',
      chapters,
    };

    return { manga, chapters };
  }

  async function getVortexPages(chapterId: string): Promise<MangaPagesResult | null> {
    if (!STRICT_DIGITS_RE.test(chapterId)) return null;

    const res = await fetchUpstreamJson<{
      chapter?: VortexChapterSummary & { images?: VortexImageEntity[] };
    }>(
      `${VORTEX_API_ORIGIN}/api/chapter?chapterId=${encodeURIComponent(chapterId)}`,
      `${VORTEX_SITE_ORIGIN}/`
    );

    if (res.status === 404) return null;
    if (res.status >= 500) {
      throw new Error(`Vortex pages upstream error (${res.status})`);
    }
    const chapter = res.data?.chapter;
    if (!chapter) return null;
    if (!isVortexChapterFree(chapter)) return { pages: [] };

    const rawImages = Array.isArray(chapter.images) ? chapter.images : [];
    const sortedImages = rawImages
      .map((img, idx) => ({
        url: unwrapVortexImageUrl(img?.url),
        order: Number.isFinite(Number(img?.order)) ? Number(img.order) : idx,
        idx,
      }))
      .filter((entry) => Boolean(entry.url))
      .sort((a, b) => (a.order !== b.order ? a.order - b.order : a.idx - b.idx));

    const pages = sortedImages
      .map((entry) => wrapMangaImageUrl(entry.url, `${VORTEX_SITE_ORIGIN}/`))
      .filter(Boolean);

    const chNum = chapter.number;
    const chTitle = stripProviderBranding(chapter.title);
    const title =
      chNum !== undefined && chNum !== null && String(chNum).trim() !== ''
        ? chTitle
          ? `Chapter ${chNum}: ${chTitle}`
          : `Chapter ${chNum}`
        : chTitle || undefined;

    return { pages, title };
  }

  // ---------------- MangaDot (.data React Router turbo-stream) ----------------
  function decodeTurboStream(arr: unknown): Record<string, any> | null {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const memo = new Map<number, unknown>();
    const resolve = (val: unknown, depth = 0): unknown => {
      if (depth > 40) return undefined;
      if (typeof val !== 'number') return val;
      if (val < 0 || val >= arr.length) return undefined;
      if (memo.has(val)) return memo.get(val);
      const item = arr[val];
      if (!item || typeof item !== 'object') return item;
      if (Array.isArray(item)) {
        const out: unknown[] = [];
        memo.set(val, out);
        for (const el of item) {
          out.push(typeof el === 'number' ? resolve(el, depth + 1) : el);
        }
        return out;
      }
      const out: Record<string, unknown> = {};
      memo.set(val, out);
      for (const [rawKey, rawVal] of Object.entries(item as Record<string, unknown>)) {
        const resolvedKey = rawKey.startsWith('_')
          ? String(arr[Number(rawKey.slice(1))] ?? '')
          : rawKey;
        if (
          !resolvedKey ||
          resolvedKey === '__proto__' ||
          resolvedKey === 'constructor' ||
          resolvedKey === 'prototype'
        ) {
          continue;
        }
        out[resolvedKey] = typeof rawVal === 'number' ? resolve(rawVal, depth + 1) : rawVal;
      }
      return out;
    };
    const root = resolve(0);
    return root && typeof root === 'object' && !Array.isArray(root)
      ? (root as Record<string, any>)
      : null;
  }

  function toMangaDotAbsUrl(rawPath: unknown): string {
    const p = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!p) return '';
    if (p.startsWith('http://') || p.startsWith('https://')) return p;
    if (p.startsWith('/')) return `${MANGADOT_ORIGIN}${p}`;
    return `${MANGADOT_ORIGIN}/${p}`;
  }

  async function searchMangaDot(
    query: string,
    genre?: string,
    sort?: string
  ): Promise<MangaItem[]> {
    const params = new URLSearchParams({
      search: query.trim() || genre?.trim() || 'a',
      sortBy: sort === 'latest' ? 'latest' : 'popular',
      sortOrder: 'desc',
      hideAdult: 'true',
    });
    if (genre?.trim()) params.set('genres', genre.trim());

    const res = await fetchUpstreamJson<unknown[]>(
      `${MANGADOT_ORIGIN}/search.data?${params.toString()}`,
      `${MANGADOT_ORIGIN}/`
    );
    if (res.status >= 400 || !Array.isArray(res.data)) return [];
    const decoded = decodeTurboStream(res.data);
    const list = decoded?.['pages/SearchPage']?.data?.payload?.manga_list;
    if (!Array.isArray(list)) return [];

    const items: MangaItem[] = [];
    const seen = new Set<string>();
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const idNum = Number(raw.id);
      if (!Number.isFinite(idNum) || idNum <= 0) continue;
      if (
        raw.is_adult === true ||
        raw.content_rating === 'erotica' ||
        raw.content_rating === 'pornographic'
      ) {
        continue;
      }
      const title = stripProviderBranding(cleanText(String(raw.title || '')));
      if (!title) continue;
      const genres = Array.isArray(raw.genres)
        ? raw.genres.map((g: unknown) => cleanText(String(g || ''))).filter(Boolean).slice(0, 6)
        : [];
      if (hasMatureContent(genres, title)) continue;

      const id = `mdot-${Math.floor(idNum)}`;
      if (seen.has(id)) continue;
      seen.add(id);

      const cover = wrapMangaImageUrl(toMangaDotAbsUrl(raw.photo), `${MANGADOT_ORIGIN}/`);
      const latestNum = Number(raw.latest_chapter_number ?? raw.chapter_count ?? 0);
      const latestChapter =
        Number.isFinite(latestNum) && latestNum > 0 ? `Chapter ${latestNum}` : undefined;
      const rating = normalizeRating(raw.avg_rating ?? raw.rating);
      const updatedAt = normalizeIsoTimestamp(raw.last_chapter_date);
      const chapCount = Number(raw.chapter_count || 0);

      items.push({
        id,
        title,
        subtitle: chapCount > 0 ? `${chapCount} Chapters` : latestChapter || 'Manga',
        cover,
        banner: cover,
        genres,
        status: formatStatusLabel(raw.status),
        description: sanitizeMangaDescription(raw.description, title),
        ...(latestChapter ? { latestChapter } : {}),
        ...(rating !== undefined ? { rating } : {}),
        ...(updatedAt ? { updatedAt } : {}),
        source: 'mangadot',
      });
    }
    return items;
  }

  async function getMangaDotDetail(mangaId: string): Promise<MangaDetailResult | null> {
    if (!STRICT_DIGITS_RE.test(mangaId)) return null;
    const res = await fetchUpstreamJson<unknown[]>(
      `${MANGADOT_ORIGIN}/manga/${encodeURIComponent(mangaId)}.data`,
      `${MANGADOT_ORIGIN}/`
    );
    if (res.status === 404) return null;
    if (res.status >= 500) {
      throw new Error(`MangaDot detail upstream error (${res.status})`);
    }
    if (!Array.isArray(res.data)) return null;

    const decoded = decodeTurboStream(res.data);
    const pageData = decoded?.['pages/MangaDetailPage']?.data;
    const mangaRaw = pageData?.mangaData?.manga;
    if (!mangaRaw || typeof mangaRaw !== 'object') return null;

    if (
      mangaRaw.is_adult === true ||
      mangaRaw.content_rating === 'erotica' ||
      mangaRaw.content_rating === 'pornographic'
    ) {
      return null;
    }

    const title = stripProviderBranding(cleanText(String(mangaRaw.title || '')));
    if (!title) return null;
    const genres = Array.isArray(mangaRaw.genres)
      ? mangaRaw.genres.map((g: unknown) => cleanText(String(g || ''))).filter(Boolean).slice(0, 6)
      : [];
    if (hasMatureContent(genres, title)) return null;

    const rawRows: any[] = Array.isArray(pageData?.chapterHead?.rows)
      ? pageData.chapterHead.rows
      : [];
    const byNum = new Map<number, { ch: MangaChapter; isEn: boolean }>();
    for (const row of rawRows) {
      const chapIdNum = Number(row?.id);
      if (!Number.isFinite(chapIdNum) || chapIdNum <= 0) continue;
      const chapNum = Number(row?.chapter_number ?? 0);
      const isEn = !row?.language || String(row.language).toLowerCase() === 'en';
      const existing = byNum.get(chapNum);
      if (existing && (existing.isEn || !isEn)) continue;

      const labelNum = Number.isFinite(chapNum) ? chapNum : 0;
      const chTitle = stripProviderBranding(cleanText(String(row?.chapter_title || '')));
      const chapterLabel = `Chapter ${labelNum}`;
      byNum.set(chapNum, {
        isEn,
        ch: {
          id: `mdotchap-${Math.floor(chapIdNum)}`,
          title: chTitle || chapterLabel,
          number: labelNum,
          chapterLabel,
          publishedAt: normalizeIsoTimestamp(row?.date_added || row?.created_at),
        },
      });
    }

    const chapters = Array.from(byNum.values())
      .map((e) => e.ch)
      .sort((a, b) => a.number - b.number);

    const cover = wrapMangaImageUrl(toMangaDotAbsUrl(mangaRaw.photo), `${MANGADOT_ORIGIN}/`);
    const banner =
      wrapMangaImageUrl(toMangaDotAbsUrl(mangaRaw.banner_image), `${MANGADOT_ORIGIN}/`) || cover;
    const rating = normalizeRating(mangaRaw.avg_rating ?? mangaRaw.rating);
    const updatedAt = normalizeIsoTimestamp(mangaRaw.last_chapter_date);
    const latestNum = Number(mangaRaw.latest_chapter_number ?? mangaRaw.chapter_count ?? 0);
    const latestChapter =
      chapters.length > 0
        ? chapters[chapters.length - 1].chapterLabel
        : Number.isFinite(latestNum) && latestNum > 0
        ? `Chapter ${latestNum}`
        : undefined;

    const manga: MangaItem = {
      id: `mdot-${mangaId}`,
      title,
      subtitle:
        chapters.length > 0
          ? `${chapters.length} Chapters`
          : mangaRaw.chapter_count
          ? `${mangaRaw.chapter_count} Chapters`
          : 'Manga',
      cover,
      banner,
      genres,
      status: formatStatusLabel(mangaRaw.status),
      description: sanitizeMangaDescription(mangaRaw.description, title),
      ...(latestChapter ? { latestChapter } : {}),
      ...(rating !== undefined ? { rating } : {}),
      ...(updatedAt ? { updatedAt } : {}),
      source: 'mangadot',
      chapters,
    };

    return { manga, chapters };
  }

  async function getMangaDotPages(chapterId: string): Promise<MangaPagesResult | null> {
    if (!STRICT_DIGITS_RE.test(chapterId)) return null;
    const res = await fetchUpstreamJson<unknown[]>(
      `${MANGADOT_ORIGIN}/chapter/${encodeURIComponent(chapterId)}.data`,
      `${MANGADOT_ORIGIN}/`
    );
    if (res.status === 404) return null;
    if (res.status >= 500) {
      throw new Error(`MangaDot pages upstream error (${res.status})`);
    }
    if (!Array.isArray(res.data)) return null;

    const decoded = decodeTurboStream(res.data);
    const chapBundle = decoded?.['pages/ChapterReaderPage']?.data?.chapter;
    const rawImages = Array.isArray(chapBundle?.images) ? chapBundle.images : [];
    const pages = rawImages
      .map((img: any) => wrapMangaImageUrl(toMangaDotAbsUrl(img?.url), `${MANGADOT_ORIGIN}/`))
      .filter(Boolean);

    const chNum = chapBundle?.chapter?.chapter_number;
    const chTitle = stripProviderBranding(cleanText(String(chapBundle?.chapter?.chapter_title || '')));
    const title =
      chNum !== undefined && chNum !== null && String(chNum).trim() !== ''
        ? chTitle && chTitle.toLowerCase() !== `chapter ${chNum}`.toLowerCase()
          ? `Chapter ${chNum}: ${chTitle}`
          : `Chapter ${chNum}`
        : chTitle || undefined;

    return { pages, title };
  }

  return {
    searchAsura,
    getAsuraDetail,
    getAsuraPages,
    searchVortex,
    getVortexDetail,
    getVortexPages,
    searchMangaDot,
    getMangaDotDetail,
    getMangaDotPages,
  };
}
