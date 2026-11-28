import { load } from 'cheerio';
import type { MangaChapter, MangaItem } from '../src/types/media.js';
import type { MangaDetailResult, MangaPagesResult } from './manga.js';

export const ASURA_SITE_ORIGIN = 'https://asurascans.com';
export const ASURA_API_ORIGIN = 'https://api.asurascans.com';
export const VORTEX_SITE_ORIGIN = 'https://vortexscans.org';
export const VORTEX_API_ORIGIN = 'https://api.vortexscans.org';

const VORTEX_GENRES_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const STRICT_SLUG_RE = /^[a-z0-9._-]+$/;
const STRICT_DIGITS_RE = /^\d{1,12}$/;

const MATURE_TEXT_RE =
  /(?:^|[^a-z0-9+])(adult|mature|smut|erotica|erotic|explicit|hentai|pornhwa|nsfw|ecchi|harem|yaoi|yuri|lewd|steamy|18\+|18-plus|r18|r-18|pervert|milf|incest|ntr|uncensored)(?:$|[^a-z0-9+])/i;
const PROVIDER_BRANDING_URL_RE =
  /(?:https?:\/\/)?(?:www\.|api\.|gg\.)?(?:asurascans|asuracomic|asuratoons|vortexscans|mangapill|weebcentral|mangakatana|webtoonclub|mangadex)\.[a-z0-9.-]+(?:\/\S*)?/gi;
const PROVIDER_BRANDING_NAME_RE =
  /\b(?:asura\s*scans?|asurascans|asura\s*comics?|asuracomics?|asuratoons|vortex\s*scans?|vortexscans|vortex\s*comics?|mangapill|weeb\s*central|mangakatana|webtoon\s*club|mangadex)\b/gi;
const PROVIDER_RESIDUAL_RE =
  /\b(?:asurascans|asuracomic|asuratoons|vortexscans|mangapill|weebcentral|weeb central|mangakatana|webtoonclub|webtoon club|mangadex)\b/i;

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
  genres?: AsuraGenreEntity[];
  latest_chapters?: AsuraLatestChapterEntity[];
}

interface AsuraChapterEntity {
  id?: number;
  number?: number | string;
  slug?: string;
  title?: string;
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
    return cleanText(load(spaced).text())
      .replace(PROVIDER_BRANDING_URL_RE, '')
      .replace(PROVIDER_BRANDING_NAME_RE, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([.,!?;:])/g, '$1')
      .trim();
  }

  function sanitizeMangaDescription(rawHtml: string | undefined, title: string): string {
    const fallback = `Read ${title} chapters online in HD.`;
    const cleaned = htmlToCleanText(rawHtml);
    if (!cleaned || PROVIDER_RESIDUAL_RE.test(cleaned)) {
      return fallback;
    }
    return cleaned;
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

  async function searchAsura(query: string, genre = ''): Promise<MangaItem[]> {
    const q = cleanText(query);
    const g = cleanText(genre);
    if (g && (isMatureGenre(g) || MATURE_TEXT_RE.test(g))) return [];

    const params = new URLSearchParams({ page: '1' });
    if (q) params.set('search', q);
    if (g) {
      const genreSlug = normalizeAsuraGenreSlug(g);
      if (genreSlug) params.set('genre', genreSlug);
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
      const title = cleanText(item.title || '');
      if (!slug || !title || !isSafeSlug(slug)) continue;

      const genres = (item.genres || [])
        .map((entry) => cleanText(entry.name || ''))
        .filter(Boolean);
      if (hasMatureContent(genres, title, slug)) continue;

      const cover = wrapMangaImageUrl(item.cover || '', `${ASURA_SITE_ORIGIN}/`);
      if (!cover) continue;
      const banner = wrapMangaImageUrl(item.banner || '', `${ASURA_SITE_ORIGIN}/`) || cover;

      const description = sanitizeMangaDescription(item.description, title);

      const firstChap = Array.isArray(item.latest_chapters)
        ? item.latest_chapters.find((c) => c.is_premium !== true && c.is_locked !== true)
        : undefined;
      const chapNum = firstChap?.number;
      const latestChapLabel =
        chapNum !== undefined && chapNum !== null && String(chapNum).trim() !== ''
          ? `Ch. ${chapNum}`
          : '';

      items.push({
        id: `as-${slug}`,
        title,
        subtitle: latestChapLabel || 'Manhwa & Manga',
        cover,
        banner,
        genres,
        status: formatStatusLabel(item.status),
        description,
        latestChapter: latestChapLabel || undefined,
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
    const title = cleanText(series.title || '');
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
      seenChapSlugs.add(chapSlug);

      const parsedNum =
        entry.number !== undefined && entry.number !== null && String(entry.number).trim() !== ''
          ? Number(entry.number)
          : Number.NaN;
      const number = Number.isFinite(parsedNum) ? parsedNum : idx + 1;
      const customTitle = cleanText(entry.title || '');
      const chapterLabel = Number.isFinite(parsedNum)
        ? `Chapter ${parsedNum}`
        : customTitle || `Chapter ${idx + 1}`;
      const chapTitle =
        customTitle && customTitle.toLowerCase() !== chapterLabel.toLowerCase()
          ? `${chapterLabel}: ${customTitle}`
          : chapterLabel;

      sortable.push({
        ch: {
          id: `aschap-${seriesSlug}--${chapSlug}`,
          title: chapTitle,
          number,
          chapterLabel,
        },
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
    const chTitle = cleanText(payload.chapter.title || '');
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

  async function searchVortex(query: string, genre = ''): Promise<MangaItem[]> {
    const q = cleanText(query);
    const g = cleanText(genre);
    if (g && (isMatureGenre(g) || MATURE_TEXT_RE.test(g))) return [];

    const params = new URLSearchParams({
      page: '1',
      perPage: '24',
      orderBy: 'views',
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
      const title = cleanText(post.postTitle || '');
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
      const latestNums = freeChapters
        .map((c) => Number(c.number))
        .filter((n) => Number.isFinite(n));
      const latestNum = latestNums.length > 0 ? Math.max(...latestNums) : Number.NaN;
      const hasLatest = Number.isFinite(latestNum);

      items.push({
        id: `vx-${slug}`,
        title,
        subtitle: hasLatest ? `Latest Ch. ${latestNum}` : 'Manhwa & Manga',
        cover,
        banner,
        genres,
        status: formatStatusLabel(post.seriesStatus),
        description,
        latestChapter: hasLatest ? `Ch. ${latestNum}` : undefined,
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

    const title = cleanText(post.postTitle || '');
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
      seenChapIds.add(chapIdStr);

      const parsedNum =
        entry.number !== undefined && entry.number !== null && String(entry.number).trim() !== ''
          ? Number(entry.number)
          : Number.NaN;
      const number = Number.isFinite(parsedNum) ? parsedNum : idx + 1;
      const customTitle = cleanText(entry.title || '');
      const chapterLabel = Number.isFinite(parsedNum)
        ? `Chapter ${parsedNum}`
        : customTitle || `Chapter ${idx + 1}`;
      const chapTitle =
        customTitle && customTitle.toLowerCase() !== chapterLabel.toLowerCase()
          ? `${chapterLabel}: ${customTitle}`
          : chapterLabel;

      sortable.push({
        ch: {
          id: `vxchap-${chapIdStr}`,
          title: chapTitle,
          number,
          chapterLabel,
        },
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
    const chTitle = cleanText(chapter.title || '');
    const title =
      chNum !== undefined && chNum !== null && String(chNum).trim() !== ''
        ? chTitle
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
  };
}
