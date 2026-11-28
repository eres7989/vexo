import { load } from 'cheerio';
import type { MangaChapter, MangaItem } from '../src/types/media.js';
import type { MangaDetailResult, MangaPagesResult } from './manga.js';
import { stripProviderBranding } from './mangaProviders.js';

export const WUXIACLICK_ORIGIN = 'https://wuxia.click';
export const NOVELPING_ORIGIN = 'https://novelping.com';
export const NOVELPHOENIX_ORIGIN = 'https://novelphoenix.com';
export const NOVELBUDDY_ORIGIN = 'https://novelbuddy.me';

const STRICT_SLUG_RE = /^[a-z0-9._-]+$/;

const NOVEL_NSFW_RE =
  /(?:^|[^a-z0-9+])(adult|mature|smut|erotica|erotic|hentai|pornhwa|nsfw|ecchi|harem|yaoi|yuri|lewd|18\+|r18|incest|ntr)(?:$|[^a-z0-9+])/i;

export interface NovelProviderDeps {
  fetchUpstreamHtml: (
    url: string,
    referer?: string
  ) => Promise<{ status: number; html: string; finalUrl: string }>;
  wrapMangaImageUrl: (rawUrl: string, refererOrigin: string) => string;
  cleanText: (text: string) => string;
  extractChapterNumber: (label: string, hrefPath: string) => number;
}

function isSafeSlug(slug: string): boolean {
  return (
    Boolean(slug) &&
    slug.length <= 180 &&
    STRICT_SLUG_RE.test(slug) &&
    !slug.includes('..') &&
    !slug.startsWith('.') &&
    !slug.endsWith('.')
  );
}

function isNsfwNovelText(text: string | null | undefined): boolean {
  return Boolean(text && NOVEL_NSFW_RE.test(text));
}

function resolveAbsUrl(raw: string | undefined, baseOrigin: string): string {
  const val = (raw || '').trim();
  if (!val || val.startsWith('data:') || val.startsWith('javascript:')) return '';
  try {
    const parsed = new URL(val, baseOrigin);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

export function parseWuxiaClickId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('wx-')) return null;
  const slug = clean.slice('wx-'.length).toLowerCase();
  return isSafeSlug(slug) ? slug : null;
}

export function parseWuxiaClickChapterId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('wxchap-')) return null;
  const slug = clean.slice('wxchap-'.length).toLowerCase();
  return isSafeSlug(slug) ? slug : null;
}

export function parseNovelPingId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('np-')) return null;
  const slug = clean.slice('np-'.length).toLowerCase();
  return isSafeSlug(slug) ? slug : null;
}

export function parseNovelPingChapterId(
  rawId: string
): { bookSlug: string; chapSlug: string } | null {
  const m = /^npchap-([a-z0-9._-]+)--([a-z0-9._-]+)$/i.exec(rawId.trim());
  if (!m) return null;
  const bookSlug = m[1].toLowerCase();
  const chapSlug = m[2].toLowerCase();
  return isSafeSlug(bookSlug) && isSafeSlug(chapSlug) ? { bookSlug, chapSlug } : null;
}

export function parseNovelPhoenixId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('npx-')) return null;
  const slug = clean.slice('npx-'.length).toLowerCase();
  return isSafeSlug(slug) ? slug : null;
}

export function parseNovelPhoenixChapterId(
  rawId: string
): { bookSlug: string; chapSlug: string } | null {
  const m = /^npxchap-([a-z0-9._-]+)--([a-z0-9._-]+)$/i.exec(rawId.trim());
  if (!m) return null;
  const bookSlug = m[1].toLowerCase();
  const chapSlug = m[2].toLowerCase();
  return isSafeSlug(bookSlug) && isSafeSlug(chapSlug) ? { bookSlug, chapSlug } : null;
}

export function parseNovelBuddyId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('nb-')) return null;
  const slug = clean.slice('nb-'.length).toLowerCase();
  return isSafeSlug(slug) ? slug : null;
}

export function parseNovelBuddyChapterId(
  rawId: string
): { bookSlug: string; chapSlug: string } | null {
  const m = /^nbchap-([a-z0-9._-]+)--([a-z0-9._-]+)$/i.exec(rawId.trim());
  if (!m) return null;
  const bookSlug = m[1].toLowerCase();
  const chapSlug = m[2].toLowerCase();
  return isSafeSlug(bookSlug) && isSafeSlug(chapSlug) ? { bookSlug, chapSlug } : null;
}

function extractNovelParagraphs(html: string, cleanText: (t: string) => string): string[] {
  const $ = load(html);
  const selectors = [
    '#chr-content p',
    '#chapter-content p',
    '.chapter-content p',
    '.chapter__content p',
    '#content p',
    'article p',
    'main p',
  ];
  for (const sel of selectors) {
    const paras = $(sel)
      .map((_i, el) => cleanText($(el).text()))
      .get()
      .filter(
        (t) =>
          t.length >= 12 &&
          !/^(?:prev|next)\s+chapter|advertisement|sponsored|read\s+latest\s+chapters/i.test(t)
      );
    if (paras.length >= 3) {
      return paras;
    }
  }
  return [];
}

/** Factory for SFW Light Novel / Web Novel providers. */
export function createNovelProviders(deps: NovelProviderDeps) {
  const { fetchUpstreamHtml, wrapMangaImageUrl, cleanText, extractChapterNumber } = deps;

  function makeNovelItem(
    id: string,
    title: string,
    cover: string,
    source: MangaItem['source'],
    subtitle = 'Light Novel',
    genres: string[] = ['Fantasy', 'Light Novel']
  ): MangaItem {
    return {
      id,
      kind: 'novel',
      title,
      subtitle,
      cover,
      banner: cover,
      genres,
      status: 'Ongoing',
      description: `${title} — Light & Web Novel`,
      source,
    };
  }

  // ---------------- WuxiaClick ----------------
  async function searchWuxiaClick(query: string): Promise<MangaItem[]> {
    const url = query.trim()
      ? `${WUXIACLICK_ORIGIN}/search?query=${encodeURIComponent(query.trim())}`
      : `${WUXIACLICK_ORIGIN}/`;
    const res = await fetchUpstreamHtml(url, `${WUXIACLICK_ORIGIN}/`);
    if (res.status >= 400 || !res.html) return [];

    const $ = load(res.html);
    const items: MangaItem[] = [];
    const seen = new Set<string>();

    $('a[href^="/novel/"]').each((_i, el) => {
      if (items.length >= 24) return false;
      const link = $(el);
      const href = (link.attr('href') || '').trim();
      const m = /^\/novel\/([a-z0-9._-]+)\/?$/i.exec(href);
      if (!m) return;
      const slug = m[1].toLowerCase();
      if (!isSafeSlug(slug) || seen.has(slug) || isNsfwNovelText(slug)) return;

      const container = link.closest('li, article, .group');
      const imgEl = container.find('img').first().length
        ? container.find('img').first()
        : link.find('img').first();
      const rawTitle = cleanText(
        link.find('h2, h3, h4, .title').first().text() || link.text() || imgEl.attr('alt') || ''
      ).replace(/\s+cover$/i, '').trim();
      const title = stripProviderBranding(rawTitle) || slug.replace(/-/g, ' ');
      if (!title || isNsfwNovelText(title)) return;

      const rawImg = resolveAbsUrl(imgEl.attr('src') || imgEl.attr('data-src'), WUXIACLICK_ORIGIN)
        .replace(/-240(\.(?:webp|jpg|jpeg|png))(?:\?.*)?$/i, '-480$1');
      if (!rawImg) return;
      const cover = wrapMangaImageUrl(rawImg, `${WUXIACLICK_ORIGIN}/`);

      seen.add(slug);
      items.push(
        makeNovelItem(`wx-${slug}`, title, cover, 'wuxiaclick', 'Web Novel', ['Action', 'Fantasy', 'Light Novel'])
      );
    });
    return items;
  }

  async function getWuxiaClickDetail(slug: string): Promise<MangaDetailResult | null> {
    if (!isSafeSlug(slug) || isNsfwNovelText(slug)) return null;
    const res = await fetchUpstreamHtml(
      `${WUXIACLICK_ORIGIN}/novel/${encodeURIComponent(slug)}`,
      `${WUXIACLICK_ORIGIN}/`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`WuxiaClick detail upstream error (${res.status})`);
    }

    const $ = load(res.html);
    const title =
      stripProviderBranding(cleanText($('h1').first().text())) || slug.replace(/-/g, ' ');
    if (!title || isNsfwNovelText(title)) return null;

    const rawCover =
      resolveAbsUrl($('img[src*="covers"], img').first().attr('src'), WUXIACLICK_ORIGIN) ||
      resolveAbsUrl($('meta[property="og:image"]').attr('content'), WUXIACLICK_ORIGIN);
    const cover = rawCover
      ? wrapMangaImageUrl(rawCover, `${WUXIACLICK_ORIGIN}/`)
      : '/covers/cover-fallback.svg';

    const byNum = new Map<number, MangaChapter>();
    $('a[href*="/chapter/"]').each((idx, el) => {
      const href = ($(el).attr('href') || '').trim();
      const m = /\/chapter\/([a-z0-9._-]+)\/?$/i.exec(href);
      if (!m) return;
      const chapSlug = m[1].toLowerCase();
      if (!isSafeSlug(chapSlug)) return;
      const label = cleanText($(el).text());
      const num = extractChapterNumber(label, chapSlug) || idx + 1;
      if (byNum.has(num)) return;
      const chapterLabel = `Chapter ${num}`;
      byNum.set(num, {
        id: `wxchap-${chapSlug}`,
        title: label || chapterLabel,
        number: num,
        chapterLabel,
      });
    });

    const chapters = Array.from(byNum.values()).sort((a, b) => a.number - b.number);
    const manga: MangaItem = {
      ...makeNovelItem(`wx-${slug}`, title, cover, 'wuxiaclick', `${chapters.length} Chapters`),
      latestChapter: chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined,
      chapters,
    };
    return { manga, chapters };
  }

  async function getWuxiaClickPages(chapSlug: string): Promise<MangaPagesResult | null> {
    if (!isSafeSlug(chapSlug)) return null;
    const res = await fetchUpstreamHtml(
      `${WUXIACLICK_ORIGIN}/chapter/${encodeURIComponent(chapSlug)}`,
      `${WUXIACLICK_ORIGIN}/`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`WuxiaClick chapter upstream error (${res.status})`);
    }
    const $ = load(res.html);
    const title = cleanText($('h1, h2').first().text()) || undefined;
    const paragraphs = extractNovelParagraphs(res.html, cleanText);
    return { pages: [], paragraphs, title };
  }

  // ---------------- NovelPing ----------------
  async function searchNovelPing(query: string, sort?: string): Promise<MangaItem[]> {
    const url = query.trim()
      ? `${NOVELPING_ORIGIN}/search?keyword=${encodeURIComponent(query.trim())}`
      : `${NOVELPING_ORIGIN}/sort/${sort === 'latest' ? 'updates' : 'popular'}`;
    const res = await fetchUpstreamHtml(url, `${NOVELPING_ORIGIN}/`);
    if (res.status >= 400 || !res.html) return [];

    const $ = load(res.html);
    const items: MangaItem[] = [];
    const seen = new Set<string>();

    $('a[href*="/book/"]').each((_i, el) => {
      if (items.length >= 24) return false;
      const link = $(el);
      const abs = resolveAbsUrl(link.attr('href'), NOVELPING_ORIGIN);
      if (!abs || abs.includes('/chapter')) return;
      let slug = '';
      try {
        const m = /^\/book\/([a-z0-9._-]+)\/?$/i.exec(new URL(abs).pathname);
        if (!m) return;
        slug = m[1].toLowerCase();
      } catch {
        return;
      }
      if (!isSafeSlug(slug) || seen.has(slug) || isNsfwNovelText(slug)) return;

      const card = link.closest('.row, .book-item, .list-item, .novel-item, li');
      const imgEl = card.find('img').first().length ? card.find('img').first() : link.find('img').first();
      const rawTitle = cleanText(
        link.attr('title') || link.find('h2, h3, .title').first().text() || link.text() || imgEl.attr('alt') || ''
      ).replace(/\s+cover$/i, '').trim();
      const title = stripProviderBranding(rawTitle) || slug.replace(/-/g, ' ');
      if (!title || title.length < 2 || isNsfwNovelText(title)) return;

      const rawImg = resolveAbsUrl(
        imgEl.attr('data-src') || imgEl.attr('src'),
        NOVELPING_ORIGIN
      );
      if (!rawImg) return;
      const cover = wrapMangaImageUrl(rawImg, `${NOVELPING_ORIGIN}/`);

      seen.add(slug);
      items.push(makeNovelItem(`np-${slug}`, title, cover, 'novelping', 'Light Novel'));
    });

    return items;
  }

  async function getNovelPingDetail(slug: string): Promise<MangaDetailResult | null> {
    if (!isSafeSlug(slug) || isNsfwNovelText(slug)) return null;
    const res = await fetchUpstreamHtml(
      `${NOVELPING_ORIGIN}/book/${encodeURIComponent(slug)}`,
      `${NOVELPING_ORIGIN}/`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`NovelPing detail upstream error (${res.status})`);
    }

    const $ = load(res.html);
    const title =
      stripProviderBranding(cleanText($('h1, h3.title').first().text())) || slug.replace(/-/g, ' ');
    if (!title || isNsfwNovelText(title)) return null;

    const rawCover =
      resolveAbsUrl($('meta[property="og:image"]').attr('content'), NOVELPING_ORIGIN) ||
      resolveAbsUrl($('.book img, .novel-cover img').first().attr('src'), NOVELPING_ORIGIN);
    const cover = rawCover
      ? wrapMangaImageUrl(rawCover, `${NOVELPING_ORIGIN}/`)
      : '/covers/cover-fallback.svg';

    const byNum = new Map<number, MangaChapter>();
    $(`a[href*="/book/${slug}/"]`).each((idx, el) => {
      const abs = resolveAbsUrl($(el).attr('href'), NOVELPING_ORIGIN);
      if (!abs) return;
      let chapSlug = '';
      try {
        const parts = new URL(abs).pathname.split('/').filter(Boolean);
        chapSlug = (parts[2] || '').toLowerCase();
      } catch {
        return;
      }
      if (!isSafeSlug(chapSlug) || !chapSlug.includes('chapter')) return;
      const label = cleanText($(el).text());
      const num = extractChapterNumber(label, chapSlug) || idx + 1;
      if (byNum.has(num)) return;
      const chapterLabel = `Chapter ${num}`;
      byNum.set(num, {
        id: `npchap-${slug}--${chapSlug}`,
        title: label || chapterLabel,
        number: num,
        chapterLabel,
      });
    });

    const chapters = Array.from(byNum.values()).sort((a, b) => a.number - b.number);
    const manga: MangaItem = {
      ...makeNovelItem(`np-${slug}`, title, cover, 'novelping', `${chapters.length} Chapters`),
      latestChapter: chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined,
      chapters,
    };
    return { manga, chapters };
  }

  async function getNovelPingPages(
    bookSlug: string,
    chapSlug: string
  ): Promise<MangaPagesResult | null> {
    if (!isSafeSlug(bookSlug) || !isSafeSlug(chapSlug)) return null;
    const res = await fetchUpstreamHtml(
      `${NOVELPING_ORIGIN}/book/${encodeURIComponent(bookSlug)}/${encodeURIComponent(chapSlug)}`,
      `${NOVELPING_ORIGIN}/book/${encodeURIComponent(bookSlug)}`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`NovelPing chapter upstream error (${res.status})`);
    }
    const $ = load(res.html);
    const title = cleanText($('h1, h2, .chr-text').first().text()) || undefined;
    const paragraphs = extractNovelParagraphs(res.html, cleanText);
    return { pages: [], paragraphs, title };
  }

  // ---------------- NovelPhoenix ----------------
  async function searchNovelPhoenix(query: string, sort?: string): Promise<MangaItem[]> {
    const url = query.trim()
      ? `${NOVELPHOENIX_ORIGIN}/search?keyword=${encodeURIComponent(query.trim())}`
      : `${NOVELPHOENIX_ORIGIN}/${sort === 'latest' ? 'latest-release-novels' : 'ranking'}`;
    const res = await fetchUpstreamHtml(url, `${NOVELPHOENIX_ORIGIN}/`);
    if (res.status >= 400 || !res.html) return [];

    const $ = load(res.html);
    const items: MangaItem[] = [];
    const seen = new Set<string>();

    $('a[href^="/novel/"]').each((_i, el) => {
      if (items.length >= 24) return false;
      const link = $(el);
      const href = (link.attr('href') || '').trim();
      const m = /^\/novel\/([a-z0-9._-]+)\/?$/i.exec(href);
      if (!m) return;
      const slug = m[1].toLowerCase();
      if (!isSafeSlug(slug) || seen.has(slug) || isNsfwNovelText(slug)) return;

      const card = link.closest('.novel-item, li, div');
      const imgEl = card.find('img').first().length ? card.find('img').first() : link.find('img').first();
      const rawTitle = cleanText(
        link.attr('title') || link.find('h2, h3, h4, .novel-title').first().text() || link.text() || imgEl.attr('alt') || ''
      );
      const title = stripProviderBranding(rawTitle) || slug.replace(/-/g, ' ');
      if (!title || title.length < 2 || isNsfwNovelText(title)) return;

      const rawImg = resolveAbsUrl(
        imgEl.attr('data-src') || imgEl.attr('src'),
        NOVELPHOENIX_ORIGIN
      );
      const cover = rawImg
        ? wrapMangaImageUrl(rawImg, `${NOVELPHOENIX_ORIGIN}/`)
        : '/covers/cover-fallback.svg';

      seen.add(slug);
      items.push(makeNovelItem(`npx-${slug}`, title, cover, 'novelphoenix', 'Light Novel'));
    });

    return items;
  }

  async function getNovelPhoenixDetail(slug: string): Promise<MangaDetailResult | null> {
    if (!isSafeSlug(slug) || isNsfwNovelText(slug)) return null;
    const res = await fetchUpstreamHtml(
      `${NOVELPHOENIX_ORIGIN}/novel/${encodeURIComponent(slug)}`,
      `${NOVELPHOENIX_ORIGIN}/`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`NovelPhoenix detail upstream error (${res.status})`);
    }

    const $ = load(res.html);
    const title =
      stripProviderBranding(cleanText($('h1').first().text())) || slug.replace(/-/g, ' ');
    if (!title || isNsfwNovelText(title)) return null;

    const rawCover =
      resolveAbsUrl($('meta[property="og:image"]').attr('content'), NOVELPHOENIX_ORIGIN) ||
      resolveAbsUrl($('.cover img, img').first().attr('src'), NOVELPHOENIX_ORIGIN);
    const cover = rawCover
      ? wrapMangaImageUrl(rawCover, `${NOVELPHOENIX_ORIGIN}/`)
      : '/covers/cover-fallback.svg';

    const byNum = new Map<number, MangaChapter>();
    $(`a[href*="/novel/${slug}/chapter"]`).each((idx, el) => {
      const href = ($(el).attr('href') || '').trim();
      const parts = href.split('/').filter(Boolean);
      const chapSlug = (parts[2] || '').toLowerCase();
      if (!isSafeSlug(chapSlug)) return;
      const label = cleanText($(el).text());
      const num = extractChapterNumber(label, chapSlug) || idx + 1;
      if (byNum.has(num)) return;
      const chapterLabel = `Chapter ${num}`;
      byNum.set(num, {
        id: `npxchap-${slug}--${chapSlug}`,
        title: label || chapterLabel,
        number: num,
        chapterLabel,
      });
    });

    const chapters = Array.from(byNum.values()).sort((a, b) => a.number - b.number);
    const manga: MangaItem = {
      ...makeNovelItem(`npx-${slug}`, title, cover, 'novelphoenix', `${chapters.length} Chapters`),
      latestChapter: chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined,
      chapters,
    };
    return { manga, chapters };
  }

  async function getNovelPhoenixPages(
    bookSlug: string,
    chapSlug: string
  ): Promise<MangaPagesResult | null> {
    if (!isSafeSlug(bookSlug) || !isSafeSlug(chapSlug)) return null;
    const res = await fetchUpstreamHtml(
      `${NOVELPHOENIX_ORIGIN}/novel/${encodeURIComponent(bookSlug)}/${encodeURIComponent(chapSlug)}`,
      `${NOVELPHOENIX_ORIGIN}/novel/${encodeURIComponent(bookSlug)}`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`NovelPhoenix chapter upstream error (${res.status})`);
    }
    const $ = load(res.html);
    const title = cleanText($('h1, .chapter-title').first().text()) || undefined;
    const paragraphs = extractNovelParagraphs(res.html, cleanText);
    return { pages: [], paragraphs, title };
  }

  // ---------------- NovelBuddy ----------------
  async function searchNovelBuddy(query: string, sort?: string): Promise<MangaItem[]> {
    const url = query.trim()
      ? `${NOVELBUDDY_ORIGIN}/search?q=${encodeURIComponent(query.trim())}`
      : `${NOVELBUDDY_ORIGIN}/${sort === 'latest' ? 'latest' : 'home'}`;
    const res = await fetchUpstreamHtml(url, `${NOVELBUDDY_ORIGIN}/home`);
    if (res.status >= 400 || !res.html) return [];

    const $ = load(res.html);
    const items: MangaItem[] = [];
    const seen = new Set<string>();

    $('.book-item, .book-detailed-item').each((_i, el) => {
      if (items.length >= 24) return false;
      const card = $(el);
      const link = card.find('a[href]').first();
      const href = (link.attr('href') || '').trim();
      const m = /^\/([a-z0-9._-]+)\/?$/i.exec(href);
      if (!m) return;
      const slug = m[1].toLowerCase();
      if (
        !isSafeSlug(slug) ||
        seen.has(slug) ||
        isNsfwNovelText(slug) ||
        /^(?:home|latest|lists|ranking|search|mtl-novels|trending|genres|authors)$/.test(slug)
      ) {
        return;
      }

      const imgEl = card.find('img').first();
      const title =
        stripProviderBranding(
          cleanText(card.find('.title h3, .title a, h3').first().text() || link.attr('title') || imgEl.attr('alt') || '')
        ) || slug.replace(/-/g, ' ');
      if (!title || title.length < 2 || isNsfwNovelText(title)) return;

      const rawImg = resolveAbsUrl(
        imgEl.attr('data-src') || imgEl.attr('src'),
        NOVELBUDDY_ORIGIN
      );
      const cover = rawImg
        ? wrapMangaImageUrl(rawImg, `${NOVELBUDDY_ORIGIN}/`)
        : '/covers/cover-fallback.svg';

      seen.add(slug);
      items.push(makeNovelItem(`nb-${slug}`, title, cover, 'novelbuddy', 'Web Novel'));
    });

    return items;
  }

  async function getNovelBuddyDetail(slug: string): Promise<MangaDetailResult | null> {
    if (!isSafeSlug(slug) || isNsfwNovelText(slug)) return null;
    const res = await fetchUpstreamHtml(
      `${NOVELBUDDY_ORIGIN}/${encodeURIComponent(slug)}`,
      `${NOVELBUDDY_ORIGIN}/home`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`NovelBuddy detail upstream error (${res.status})`);
    }

    const $ = load(res.html);
    const title =
      stripProviderBranding(cleanText($('h1').first().text())) || slug.replace(/-/g, ' ');
    if (!title || isNsfwNovelText(title)) return null;

    const rawCover =
      resolveAbsUrl($('meta[property="og:image"]').attr('content'), NOVELBUDDY_ORIGIN) ||
      resolveAbsUrl($('.img-cover img, img').first().attr('data-src'), NOVELBUDDY_ORIGIN);
    const cover = rawCover
      ? wrapMangaImageUrl(rawCover, `${NOVELBUDDY_ORIGIN}/`)
      : '/covers/cover-fallback.svg';

    const byNum = new Map<number, MangaChapter>();
    $(`a[href*="/${slug}/chapter"]`).each((idx, el) => {
      const href = ($(el).attr('href') || '').trim();
      const parts = href.split('/').filter(Boolean);
      const chapSlug = (parts[1] || '').toLowerCase();
      if (!isSafeSlug(chapSlug)) return;
      const label = cleanText($(el).text());
      const num = extractChapterNumber(label, chapSlug) || idx + 1;
      if (byNum.has(num)) return;
      const chapterLabel = `Chapter ${num}`;
      byNum.set(num, {
        id: `nbchap-${slug}--${chapSlug}`,
        title: label || chapterLabel,
        number: num,
        chapterLabel,
      });
    });

    const chapters = Array.from(byNum.values()).sort((a, b) => a.number - b.number);
    const manga: MangaItem = {
      ...makeNovelItem(`nb-${slug}`, title, cover, 'novelbuddy', `${chapters.length} Chapters`),
      latestChapter: chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined,
      chapters,
    };
    return { manga, chapters };
  }

  async function getNovelBuddyPages(
    bookSlug: string,
    chapSlug: string
  ): Promise<MangaPagesResult | null> {
    if (!isSafeSlug(bookSlug) || !isSafeSlug(chapSlug)) return null;
    const res = await fetchUpstreamHtml(
      `${NOVELBUDDY_ORIGIN}/${encodeURIComponent(bookSlug)}/${encodeURIComponent(chapSlug)}`,
      `${NOVELBUDDY_ORIGIN}/${encodeURIComponent(bookSlug)}`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`NovelBuddy chapter upstream error (${res.status})`);
    }
    const $ = load(res.html);
    const title = cleanText($('h1, .chapter-heading').first().text()) || undefined;
    const paragraphs = extractNovelParagraphs(res.html, cleanText);
    return { pages: [], paragraphs, title };
  }

  return {
    searchWuxiaClick,
    getWuxiaClickDetail,
    getWuxiaClickPages,
    searchNovelPing,
    getNovelPingDetail,
    getNovelPingPages,
    searchNovelPhoenix,
    getNovelPhoenixDetail,
    getNovelPhoenixPages,
    searchNovelBuddy,
    getNovelBuddyDetail,
    getNovelBuddyPages,
  };
}
