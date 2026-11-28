import { load } from 'cheerio';
import type { MangaChapter, MangaItem } from '../src/types/media.js';
import type { MangaDetailResult, MangaPagesResult } from './manga.js';

export const WEEBCENTRAL_ORIGIN = 'https://weebcentral.com';
export const MANGAKATANA_ORIGIN = 'https://mangakatana.com';
export const WEBTOONCLUB_ORIGIN = 'https://webtoonclub.com';

export interface MangaProviderDeps {
  fetchUpstreamHtml: (
    url: string,
    referer?: string
  ) => Promise<{ status: number; html: string; finalUrl: string }>;
  wrapMangaImageUrl: (rawUrl: string, refererOrigin: string) => string;
  cleanText: (text: string) => string;
  extractChapterNumber: (label: string, hrefPath: string) => number;
}

interface RawChapterEntry {
  id: string;
  title: string;
  parsedNumber: number;
  chapterLabel: string;
  domOrderDesc: number;
}

const WC_SERIES_ID_RE = /^[a-zA-Z0-9_-]{8,48}$/;
const WC_SLUG_RE = /^[a-zA-Z0-9._-]+$/;
const WC_CHAPTER_ID_RE = /^[a-zA-Z0-9_-]{8,48}$/;
const STRICT_SLUG_RE = /^[a-z0-9._-]+$/;

const NSFW_TOKEN_RE =
  /(?:^|[^a-z0-9+])(adult|mature|smut|erotica|erotic|hentai|pornhwa|nsfw|ecchi|harem|yaoi|yuri|lewd|steamy|18\+|18-plus|r18|r-18|pervert|milf|incest|ntr|uncensored|mom-swap|swap-pact|stepmom|step-mom|stepsis|step-sis)(?:$|[^a-z0-9+])/i;
const NSFW_EXACT_SUBSTR_RE =
  /(?:hentai|pornhwa|erotica|uncensored|nsfw|18\+|ecchi|smut|milf|mom[-_\s]?swap|swap[-_\s]?pact|stepmom)/i;
const PROVIDER_BRANDING_URL_RE =
  /(?:https?:\/\/)?(?:www\.|api\.|gg\.)?(?:asurascans|asuracomic|asuratoons|vortexscans|mangapill|weebcentral|mangakatana|webtoonclub|mangadex)\.[a-z0-9.-]+(?:\/\S*)?/gi;
const PROVIDER_BRANDING_NAME_RE =
  /\b(?:asura\s*scans?|asurascans|asura\s*comics?|asuracomics?|asuratoons|vortex\s*scans?|vortexscans|vortex\s*comics?|mangapill|weeb\s*central|mangakatana|webtoon\s*club|mangadex)\b/gi;
const PROVIDER_RESIDUAL_RE =
  /\b(?:asurascans|asuracomic|asuratoons|vortexscans|mangapill|weebcentral|weeb central|mangakatana|webtoonclub|webtoon club|mangadex)\b/i;

/** Strip upstream scanlation/aggregator names and URLs from user-facing text. */
export function stripProviderBranding(rawText: string | null | undefined): string {
  const val = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!val) return '';
  const cleaned = val
    .replace(PROVIDER_BRANDING_URL_RE, '')
    .replace(PROVIDER_BRANDING_NAME_RE, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
  return PROVIDER_RESIDUAL_RE.test(cleaned) ? '' : cleaned;
}

function isSafeSegment(value: string, pattern: RegExp = STRICT_SLUG_RE): boolean {
  return (
    Boolean(value) &&
    value.length <= 160 &&
    pattern.test(value) &&
    !value.includes('..') &&
    !value.startsWith('.') &&
    !value.endsWith('.')
  );
}

function resolveAbsUrl(raw: string | undefined, baseOrigin: string): string {
  const val = (raw || '').trim();
  if (!val || val.startsWith('data:')) return '';
  try {
    return new URL(val, baseOrigin).toString();
  } catch {
    return '';
  }
}

function pickSrcsetUrl(rawSrcset: string | undefined, baseOrigin: string): string {
  const val = (rawSrcset || '').trim();
  if (!val) return '';
  const entries = val
    .split(',')
    .map((part, idx) => {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) return null;
      const url = resolveAbsUrl(tokens[0], baseOrigin);
      if (!url) return null;
      const descriptor = tokens[1] || '';
      const widthMatch = /^(\d+)w$/i.exec(descriptor);
      const densityMatch = /^(\d+(?:\.\d+)?)x$/i.exec(descriptor);
      const score = widthMatch
        ? Number(widthMatch[1])
        : densityMatch
        ? Number(densityMatch[1]) * 1000
        : 0;
      return { url, score, idx };
    })
    .filter((entry): entry is { url: string; score: number; idx: number } => entry !== null);

  if (entries.length === 0) return '';
  entries.sort((a, b) => (b.score !== a.score ? b.score - a.score : b.idx - a.idx));
  return entries[0].url;
}

type CheerioSelection = ReturnType<ReturnType<typeof load>>;

/** Extract first valid image URL across lazy-load attributes and responsive srcset candidates. */
function pickElementImageUrl(
  imgEl: CheerioSelection,
  baseOrigin: string,
  sourceEl?: CheerioSelection
): string {
  const candidates = [
    imgEl.attr('lazy-src'),
    imgEl.attr('data-src'),
    imgEl.attr('data-lazy-src'),
    imgEl.attr('data-original'),
    imgEl.attr('src'),
  ];
  for (const candidate of candidates) {
    const abs = resolveAbsUrl(candidate, baseOrigin);
    if (abs) return abs;
  }
  return (
    pickSrcsetUrl(sourceEl?.attr('srcset') || imgEl.attr('srcset'), baseOrigin) ||
    pickSrcsetUrl(sourceEl?.attr('data-srcset') || imgEl.attr('data-srcset'), baseOrigin)
  );
}

function upgradeWeebCentralCoverUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  return rawUrl.replace(/\/cover\/small\//i, '/cover/normal/');
}

function upgradeWebtoonClubCoverUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  return rawUrl.replace(
    /(\/uploads\/covers\/[^/?#]+)_thumb\.(webp|jpe?g|png)(?=[?#]|$)/i,
    '$1.$2'
  );
}

function buildSortedChapters(rawChapters: RawChapterEntry[]): MangaChapter[] {
  const totalRaw = rawChapters.length;
  // Walk in ascending DOM order (oldest/first chapter -> newest) and assign a strict
  // total-order numeric key so unnumbered specials/prologues stay transitive in sort.
  const ascEntries = [...rawChapters].sort(
    (a, b) => totalRaw - a.domOrderDesc - (totalRaw - b.domOrderDesc)
  );
  let lastNum = 0;
  let unnumberedOffset = 0;
  const keyed = ascEntries.map((ch) => {
    let sortKey: number;
    if (Number.isFinite(ch.parsedNumber)) {
      sortKey = ch.parsedNumber;
      lastNum = ch.parsedNumber;
      unnumberedOffset = 0;
    } else {
      unnumberedOffset += 1;
      sortKey = lastNum + unnumberedOffset * 0.0001;
    }
    return { ch, sortKey };
  });

  keyed.sort((a, b) =>
    a.sortKey !== b.sortKey ? a.sortKey - b.sortKey : a.ch.domOrderDesc - b.ch.domOrderDesc
  );

  return keyed.map(({ ch }, idx) => ({
    id: ch.id,
    title: ch.title,
    number: Number.isFinite(ch.parsedNumber) ? ch.parsedNumber : idx + 1,
    chapterLabel: ch.chapterLabel,
  }));
}

function toWeebCentralTag(rawGenre: string): string {
  const lower = rawGenre.trim().toLowerCase();
  if (!lower) return '';
  if (lower === 'sci-fi' || lower === 'scifi') return 'Sci-Fi';
  return lower
    .split(/\s+/)
    .map((word, idx) => {
      if (idx > 0 && (word === 'of' || word === 'and' || word === 'the' || word === 'in')) {
        return word;
      }
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function isNsfwWebtoonClub(slug: string, title: string, genres: string[]): boolean {
  const fields = [slug, title, ...genres];
  return fields.some((field) => {
    const val = field.trim();
    if (!val) return false;
    return NSFW_TOKEN_RE.test(val) || NSFW_EXACT_SUBSTR_RE.test(val);
  });
}

function extractMangaKatanaPageUrls(html: string): string[] {
  const match = /\bvar\s+(?:thzq|ytaw)\s*=\s*\[([\s\S]*?)\]\s*;/.exec(html);
  if (!match) return [];
  const arrayBody = match[1];
  const urls: string[] = [];
  const seen = new Set<string>();
  const urlLiteralRe = /['"](https?:\/\/[^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = urlLiteralRe.exec(arrayBody)) !== null) {
    const candidate = m[1].trim();
    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      urls.push(candidate);
    }
  }
  return urls;
}

// ---------------- ID Parsers ----------------

export function parseWeebCentralId(rawId: string): { seriesId: string; slug: string } | null {
  const clean = rawId.trim();
  const match = /^wc-([a-zA-Z0-9_-]{8,48})--([a-zA-Z0-9._-]+)$/.exec(clean);
  if (!match) return null;
  const [, seriesId, slug] = match;
  if (!isSafeSegment(seriesId, WC_SERIES_ID_RE) || !isSafeSegment(slug, WC_SLUG_RE)) {
    return null;
  }
  return { seriesId, slug };
}

export function parseWeebCentralChapterId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('wcchap-')) return null;
  const chapterId = clean.slice('wcchap-'.length).trim();
  return isSafeSegment(chapterId, WC_CHAPTER_ID_RE) ? chapterId : null;
}

export function parseMangaKatanaId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('mk-')) return null;
  const slug = clean.slice('mk-'.length).trim();
  return isSafeSegment(slug, STRICT_SLUG_RE) ? slug : null;
}

export function parseMangaKatanaChapterId(
  rawId: string
): { slug: string; chapSeg: string } | null {
  const clean = rawId.trim();
  const match = /^mkchap-([a-z0-9._-]+)--([a-z0-9._-]+)$/.exec(clean);
  if (!match) return null;
  const [, slug, chapSeg] = match;
  if (!isSafeSegment(slug, STRICT_SLUG_RE) || !isSafeSegment(chapSeg, STRICT_SLUG_RE)) {
    return null;
  }
  return { slug, chapSeg };
}

export function parseWebtoonClubId(rawId: string): string | null {
  const clean = rawId.trim();
  if (!clean.startsWith('wtc-')) return null;
  const slug = clean.slice('wtc-'.length).trim();
  return isSafeSegment(slug, STRICT_SLUG_RE) ? slug : null;
}

export function parseWebtoonClubChapterId(
  rawId: string
): { slug: string; chapSeg: string } | null {
  const clean = rawId.trim();
  const match = /^wtcchap-([a-z0-9._-]+)--([a-z0-9._-]+)$/.exec(clean);
  if (!match) return null;
  const [, slug, chapSeg] = match;
  if (!isSafeSegment(slug, STRICT_SLUG_RE) || !isSafeSegment(chapSeg, STRICT_SLUG_RE)) {
    return null;
  }
  return { slug, chapSeg };
}

// ---------------- Provider Factory ----------------

export function createMangaProviders(deps: MangaProviderDeps) {
  const { fetchUpstreamHtml, wrapMangaImageUrl, cleanText, extractChapterNumber } = deps;

  function sanitizeDescription(rawText: string | undefined, title: string): string {
    const cleaned = stripProviderBranding(rawText);
    return cleaned || `Read ${title} chapters online in HD.`;
  }

  function parseWeebCentralSeriesHref(
    rawHref: string | undefined
  ): { seriesId: string; slug: string; id: string } | null {
    if (!rawHref) return null;
    const abs = resolveAbsUrl(rawHref, WEEBCENTRAL_ORIGIN);
    if (!abs) return null;
    try {
      const parsed = new URL(abs);
      if (parsed.origin !== WEEBCENTRAL_ORIGIN) return null;
      if (parsed.pathname.includes('/series/random')) return null;
      const match = /^\/series\/([a-zA-Z0-9_-]{8,48})\/([a-zA-Z0-9._-]+)(?:\/)?$/.exec(
        parsed.pathname
      );
      if (!match) return null;
      const [, seriesId, slug] = match;
      if (!isSafeSegment(seriesId, WC_SERIES_ID_RE) || !isSafeSegment(slug, WC_SLUG_RE)) {
        return null;
      }
      return { seriesId, slug, id: `wc-${seriesId}--${slug}` };
    } catch {
      return null;
    }
  }

  function weebCentralFallbackCover(seriesId: string): string {
    return `https://temp.compsci88.com/cover/fallback/${seriesId}.jpg`;
  }

  function parseWeebCentralHome(html: string): MangaItem[] {
    const $ = load(html);
    const items: MangaItem[] = [];
    const seen = new Set<string>();

    $('a[href*="/series/"]').each((_i, el) => {
      const link = $(el);
      const parsed = parseWeebCentralSeriesHref(link.attr('href'));
      if (!parsed || seen.has(parsed.id)) return;

      let card = link.parent();
      for (let depth = 0; depth < 3; depth++) {
        if (card.find('a[href*="/chapters/"]').length > 0 && card.find('img, source').length > 0) {
          break;
        }
        const next = card.parent();
        if (!next.length || next.prop('tagName') === 'BODY') break;
        card = next;
      }

      const imgEl = link.find('img').first().length
        ? link.find('img').first()
        : card.find('img').first();
      const sourceEl = link.find('source[srcset]').first().length
        ? link.find('source[srcset]').first()
        : card.find('source[srcset]').first();

      const rawImg = upgradeWeebCentralCoverUrl(
        pickSrcsetUrl(sourceEl.attr('srcset'), WEEBCENTRAL_ORIGIN) ||
          resolveAbsUrl(imgEl.attr('src') || imgEl.attr('data-src'), WEEBCENTRAL_ORIGIN) ||
          weebCentralFallbackCover(parsed.seriesId)
      );
      const cover = wrapMangaImageUrl(rawImg, `${WEEBCENTRAL_ORIGIN}/`);

      const altTitle = stripProviderBranding((imgEl.attr('alt') || '').replace(/\s+cover$/i, ''));
      const titleText =
        stripProviderBranding(card.find('div.font-semibold, div.truncate.font-semibold').first().text()) ||
        stripProviderBranding(link.text()) ||
        altTitle;
      if (!titleText) return;

      const latestChapter =
        stripProviderBranding(card.find('a[href*="/chapters/"] span').first().text()) || undefined;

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
        source: 'weebcentral',
      });
    });

    return items;
  }

  function parseWeebCentralSearch(html: string, requestedGenre?: string): MangaItem[] {
    const $ = load(html);
    const items: MangaItem[] = [];
    const seen = new Set<string>();

    $('article').each((_i, el) => {
      const art = $(el);
      const seriesLink = art.find('a[href*="/series/"]').first();
      if (!seriesLink.length) return;

      const parsed = parseWeebCentralSeriesHref(seriesLink.attr('href'));
      if (!parsed || seen.has(parsed.id)) return;

      const imgEl = art.find('img').first();
      const sourceEl = art.find('source[srcset]').first();
      const rawImg = upgradeWeebCentralCoverUrl(
        pickSrcsetUrl(sourceEl.attr('srcset'), WEEBCENTRAL_ORIGIN) ||
          resolveAbsUrl(imgEl.attr('src') || imgEl.attr('data-src'), WEEBCENTRAL_ORIGIN) ||
          weebCentralFallbackCover(parsed.seriesId)
      );
      const cover = wrapMangaImageUrl(rawImg, `${WEEBCENTRAL_ORIGIN}/`);

      const sections = art.children('section');
      const metaSection = sections.length > 1 ? sections.eq(1) : art;
      const altTitle = stripProviderBranding((imgEl.attr('alt') || '').replace(/\s+cover$/i, ''));
      const titleText =
        stripProviderBranding(metaSection.find('a[href*="/series/"]').first().text()) ||
        stripProviderBranding(art.find('div.text-ellipsis, div.truncate').first().text()) ||
        altTitle;
      if (!titleText) return;

      const metaText = cleanText(metaSection.text());
      const typeMatch = /\bType:\s*([A-Za-z-]+)/i.exec(metaText);
      const yearMatch = /\bYear:\s*(\d{4})/i.exec(metaText);
      const statusMatch = /\bStatus:\s*([A-Za-z-]+)/i.exec(metaText);
      const tagsMatch = /\bTag\(s\):\s*(.+)$/i.exec(metaText);

      const genres = tagsMatch
        ? tagsMatch[1]
            .split(',')
            .map((g) => cleanText(g))
            .filter(Boolean)
        : [];
      if (
        requestedGenre &&
        !genres.some((g) => g.toLowerCase() === requestedGenre.toLowerCase())
      ) {
        genres.push(requestedGenre);
      }

      const subtitle =
        [typeMatch?.[1]?.toUpperCase(), yearMatch?.[1], statusMatch?.[1]].filter(Boolean).join(' • ') ||
        'Manga Series';

      seen.add(parsed.id);
      items.push({
        id: parsed.id,
        title: titleText,
        subtitle,
        cover,
        banner: cover,
        genres,
        status: statusMatch?.[1],
        description: `Read ${titleText} chapters online in HD.`,
        source: 'weebcentral',
      });
    });

    return items;
  }

  async function searchWeebCentral(query: string, genre: string): Promise<MangaItem[]> {
    if (!query && !genre) {
      const res = await fetchUpstreamHtml(`${WEEBCENTRAL_ORIGIN}/`, `${WEEBCENTRAL_ORIGIN}/`);
      if (!res.html) return [];
      return parseWeebCentralHome(res.html);
    }

    const params = new URLSearchParams({ limit: '32' });
    if (query) params.set('text', query);
    if (genre) params.set('included_tag', toWeebCentralTag(genre));

    const res = await fetchUpstreamHtml(
      `${WEEBCENTRAL_ORIGIN}/search/data?${params.toString()}`,
      `${WEEBCENTRAL_ORIGIN}/`
    );
    if (!res.html) return [];
    return parseWeebCentralSearch(res.html, genre || undefined);
  }

  async function getWeebCentralDetail(
    seriesId: string,
    slug: string
  ): Promise<MangaDetailResult | null> {
    const [detailRes, chaptersRes] = await Promise.all([
      fetchUpstreamHtml(`${WEEBCENTRAL_ORIGIN}/series/${seriesId}/${slug}`, `${WEEBCENTRAL_ORIGIN}/`),
      fetchUpstreamHtml(
        `${WEEBCENTRAL_ORIGIN}/series/${seriesId}/full-chapter-list`,
        `${WEEBCENTRAL_ORIGIN}/series/${seriesId}/${slug}`
      ),
    ]);

    if (detailRes.status === 404) return null;
    if (detailRes.status >= 500 || !detailRes.html) {
      throw new Error(`WeebCentral detail upstream error (${detailRes.status})`);
    }

    const $ = load(detailRes.html);
    const title = stripProviderBranding($('h1').first().text());
    if (!title) return null;

    const coverImg = $('img[src*="cover"], img[src*="compsci88"]').first();
    const coverSource = $('source[srcset*="cover"], source[srcset*="compsci88"]').first();
    const rawCover = upgradeWeebCentralCoverUrl(
      pickSrcsetUrl(coverSource.attr('srcset'), WEEBCENTRAL_ORIGIN) ||
        resolveAbsUrl(coverImg.attr('src'), WEEBCENTRAL_ORIGIN) ||
        weebCentralFallbackCover(seriesId)
    );
    const cover = wrapMangaImageUrl(rawCover, `${WEEBCENTRAL_ORIGIN}/`);

    let description = '';
    $('li').each((_i, el) => {
      if (description) return;
      const liText = cleanText($(el).text());
      if (/^Description\b/i.test(liText)) {
        description = cleanText(liText.replace(/^Description\s*:?\s*/i, ''));
      }
    });
    if (!description) {
      $('section p, main p').each((_i, el) => {
        if (description) return;
        const pText = cleanText($(el).text());
        if (
          pText.length > 30 &&
          !/only verified users can comment/i.test(pText) &&
          !/you need to be logged in/i.test(pText)
        ) {
          description = pText;
        }
      });
    }
    description = sanitizeDescription(description, title);

    const genreSet = new Set<string>();
    $('a[href*="included_tag="]').each((_i, el) => {
      const g = cleanText($(el).text());
      if (g) genreSet.add(g);
    });

    let status: string | undefined;
    let typeLabel = '';
    $('li').each((_i, el) => {
      const t = cleanText($(el).text());
      if (/^Status:\s*/i.test(t)) {
        status = cleanText(t.replace(/^Status:\s*/i, ''));
      } else if (/^Type:\s*/i.test(t)) {
        typeLabel = cleanText(t.replace(/^Type:\s*/i, ''));
      }
    });

    const rawChapters: RawChapterEntry[] = [];
    const seenChapters = new Set<string>();
    if (chaptersRes.html) {
      const $c = load(chaptersRes.html);
      $c('a[href*="/chapters/"]').each((idx, el) => {
        const href = ($c(el).attr('href') || '').trim();
        const abs = resolveAbsUrl(href, WEEBCENTRAL_ORIGIN);
        if (!abs) return;
        let chapterId = '';
        try {
          const parsedUrl = new URL(abs);
          const m = /^\/chapters\/([a-zA-Z0-9_-]{8,48})/.exec(parsedUrl.pathname);
          if (m) chapterId = m[1];
        } catch {
          return;
        }
        if (!isSafeSegment(chapterId, WC_CHAPTER_ID_RE)) return;

        const id = `wcchap-${chapterId}`;
        if (seenChapters.has(id)) return;
        seenChapters.add(id);

        const labelSpan = $c(el).find('span.grow > span').first();
        const rawLabel =
          stripProviderBranding(labelSpan.text()) ||
          stripProviderBranding($c(el).find('span').not('.text-datetime').first().text()) ||
          `Chapter ${idx + 1}`;
        const parsedNumber = extractChapterNumber(rawLabel, chapterId);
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
    }

    const chapters = buildSortedChapters(rawChapters);
    const latestChapter =
      chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined;
    const subtitle =
      [typeLabel ? typeLabel.toUpperCase() : '', chapters.length > 0 ? `${chapters.length} Chapters` : '']
        .filter(Boolean)
        .join(' • ') || 'Manga Series';

    const manga: MangaItem = {
      id: `wc-${seriesId}--${slug}`,
      title,
      subtitle,
      cover,
      banner: cover,
      genres: Array.from(genreSet),
      status,
      description,
      latestChapter,
      source: 'weebcentral',
      chapters,
    };

    return { manga, chapters };
  }

  async function getWeebCentralPages(chapterId: string): Promise<MangaPagesResult | null> {
    const res = await fetchUpstreamHtml(
      `${WEEBCENTRAL_ORIGIN}/chapters/${chapterId}/images?is_prev=False&current_page=1&reading_style=long_strip`,
      `${WEEBCENTRAL_ORIGIN}/chapters/${chapterId}`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`WeebCentral pages upstream error (${res.status})`);
    }

    const $ = load(res.html);
    const pages: string[] = [];
    const seen = new Set<string>();

    $('img').each((_i, el) => {
      const rawSrc = resolveAbsUrl($(el).attr('src') || $(el).attr('data-src'), WEEBCENTRAL_ORIGIN);
      if (!rawSrc || /\/static\/images\//i.test(rawSrc)) return;
      const proxied = wrapMangaImageUrl(rawSrc, `${WEEBCENTRAL_ORIGIN}/`);
      if (!proxied || seen.has(proxied)) return;
      seen.add(proxied);
      pages.push(proxied);
    });

    return { pages };
  }

  // ---------------- MangaKatana ----------------

  function parseMangaKatanaSlugFromHref(rawHref: string | undefined): string | null {
    if (!rawHref) return null;
    const abs = resolveAbsUrl(rawHref, MANGAKATANA_ORIGIN);
    if (!abs) return null;
    try {
      const parsed = new URL(abs);
      if (parsed.origin !== MANGAKATANA_ORIGIN) return null;
      const match = /^\/manga\/([a-z0-9._-]+)(?:\/)?$/i.exec(parsed.pathname);
      if (!match) return null;
      const slug = match[1].toLowerCase();
      return isSafeSegment(slug, STRICT_SLUG_RE) ? slug : null;
    } catch {
      return null;
    }
  }

  function parseMangaKatanaCards(
    html: string,
    requestedGenre?: string,
    sort = ''
  ): MangaItem[] {
    const $ = load(html);
    const items: MangaItem[] = [];
    const seen = new Set<string>();

    const cardNodes =
      sort === 'latest'
        ? [...$('#book_list .item').toArray(), ...$('#hot_book .item').toArray()]
        : $('#hot_book .item, #book_list .item').toArray();

    for (const el of cardNodes) {
      const card = $(el);
      const link = card.find('.title a, h3 a, a[href*="/manga/"]').first();
      const slug = parseMangaKatanaSlugFromHref(link.attr('href'));
      if (!slug) continue;
      const id = `mk-${slug}`;
      if (seen.has(id)) continue;

      const imgEl = card.find('img').first();
      const sourceEl = card.find('source[srcset]').first();
      const rawImg = pickElementImageUrl(imgEl, MANGAKATANA_ORIGIN, sourceEl);
      const cover = wrapMangaImageUrl(rawImg, `${MANGAKATANA_ORIGIN}/`);
      if (!cover) continue;

      const titleText =
        stripProviderBranding(card.find('.title a, h3 a').first().text()) ||
        stripProviderBranding(link.text());
      if (!titleText) continue;

      const recentChapters: MangaChapter[] = [];
      const seenChapters = new Set<string>();
      const updateTimes = card.find('.chapters .update_time');
      const fallbackDate = cleanText(card.find('.date').first().text()) || undefined;

      card.find('.chapters .chapter a[href*="/manga/"]').each((idx, chapEl) => {
        if (recentChapters.length >= 3) return false;
        const abs = resolveAbsUrl($(chapEl).attr('href'), MANGAKATANA_ORIGIN);
        if (!abs) return;
        let chapSlug = '';
        let chapSeg = '';
        try {
          const parsed = new URL(abs);
          if (parsed.origin !== MANGAKATANA_ORIGIN) return;
          const match = /^\/manga\/([a-z0-9._-]+)\/([a-z0-9._-]+)(?:\/)?$/i.exec(parsed.pathname);
          if (!match) return;
          chapSlug = match[1].toLowerCase();
          chapSeg = match[2].toLowerCase();
        } catch {
          return;
        }
        if (
          chapSlug !== slug ||
          !isSafeSegment(chapSlug, STRICT_SLUG_RE) ||
          !isSafeSegment(chapSeg, STRICT_SLUG_RE)
        ) {
          return;
        }

        const chapId = `mkchap-${slug}--${chapSeg}`;
        if (seenChapters.has(chapId)) return;
        seenChapters.add(chapId);

        const rawLabel = stripProviderBranding($(chapEl).text());
        const parsedNumber = extractChapterNumber(rawLabel, chapSeg);
        const number = Number.isFinite(parsedNumber)
          ? parsedNumber
          : recentChapters.length + 1;
        const chapterLabel = Number.isFinite(parsedNumber)
          ? `Chapter ${parsedNumber}`
          : rawLabel || `Chapter ${recentChapters.length + 1}`;
        const chapTitle = rawLabel || chapterLabel;
        const publishedAt =
          cleanText(updateTimes.eq(idx).text()) || (idx === 0 ? fallbackDate || '' : '');

        recentChapters.push({
          id: chapId,
          title: chapTitle,
          number,
          chapterLabel,
          ...(publishedAt ? { publishedAt } : {}),
        });
      });

      const latestChapter =
        recentChapters[0]?.chapterLabel ||
        stripProviderBranding(card.find('.chapter a, .chapters a').first().text()) ||
        undefined;
      const updatedAt = recentChapters[0]?.publishedAt || fallbackDate;

      const genres = card
        .find('.genres a')
        .map((_idx, gEl) => cleanText($(gEl).text()))
        .get()
        .filter(Boolean);
      if (
        requestedGenre &&
        !genres.some((g) => g.toLowerCase() === requestedGenre.toLowerCase())
      ) {
        genres.push(requestedGenre);
      }

      const status = cleanText(card.find('.status').first().text()) || undefined;

      seen.add(id);
      items.push({
        id,
        title: titleText,
        subtitle: latestChapter ? `Latest ${latestChapter}` : 'Manga Series',
        cover,
        banner: cover,
        genres,
        status,
        description: `Read ${titleText} chapters online in HD.`,
        latestChapter,
        ...(recentChapters.length > 0 ? { recentChapters } : {}),
        ...(updatedAt ? { updatedAt } : {}),
        source: 'mangakatana',
      });
    }

    return items;
  }

  function parseMangaKatanaDetailHtml(html: string, slug: string): MangaDetailResult | null {
    const $ = load(html);
    const title =
      stripProviderBranding($('.info h1').first().text()) ||
      stripProviderBranding($('h1').first().text());
    if (!title) return null;

    const imgEl = $('.cover img, .media img').first();
    const sourceEl = $('.cover source[srcset], .media source[srcset]').first();
    const rawCover = pickElementImageUrl(imgEl, MANGAKATANA_ORIGIN, sourceEl);
    const cover = wrapMangaImageUrl(rawCover, `${MANGAKATANA_ORIGIN}/`);

    const description = sanitizeDescription($('.summary p').first().text(), title);

    const genreSet = new Set<string>();
    $('.info .genres a').each((_i, el) => {
      const g = cleanText($(el).text());
      if (g) genreSet.add(g);
    });

    const status = cleanText($('.info .status').first().text()) || undefined;

    const rawChapters: RawChapterEntry[] = [];
    const seenChapters = new Set<string>();

    $('.chapters .chapter a[href*="/manga/"]').each((idx, el) => {
      const abs = resolveAbsUrl($(el).attr('href'), MANGAKATANA_ORIGIN);
      if (!abs) return;
      let chapSeg = '';
      try {
        const parsed = new URL(abs);
        if (parsed.origin !== MANGAKATANA_ORIGIN) return;
        const match = /^\/manga\/([a-z0-9._-]+)\/([a-z0-9._-]+)(?:\/)?$/i.exec(parsed.pathname);
        if (!match) return;
        chapSeg = match[2].toLowerCase();
      } catch {
        return;
      }
      if (!isSafeSegment(chapSeg, STRICT_SLUG_RE)) return;

      const id = `mkchap-${slug}--${chapSeg}`;
      if (seenChapters.has(id)) return;
      seenChapters.add(id);

      const rawLabel = stripProviderBranding($(el).text()) || `Chapter ${idx + 1}`;
      const parsedNumber = extractChapterNumber(rawLabel, chapSeg);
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

    const chapters = buildSortedChapters(rawChapters);
    const latestChapter =
      chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined;

    const manga: MangaItem = {
      id: `mk-${slug}`,
      title,
      subtitle: chapters.length > 0 ? `${chapters.length} Chapters` : 'Manga Series',
      cover,
      banner: cover,
      genres: Array.from(genreSet),
      status,
      description,
      latestChapter,
      source: 'mangakatana',
      chapters,
    };

    return { manga, chapters };
  }

  function toMangaKatanaCatalogItem(detail: MangaDetailResult): MangaItem {
    const { chapters, ...rest } = detail.manga;
    const recentChapters =
      Array.isArray(chapters) && chapters.length > 0 ? [...chapters].slice(-3).reverse() : [];
    return {
      ...rest,
      ...(recentChapters.length > 0 ? { recentChapters } : {}),
    };
  }

  async function searchMangaKatana(
    query: string,
    genre = '',
    sort = ''
  ): Promise<MangaItem[]> {
    let url = `${MANGAKATANA_ORIGIN}/`;
    if (query) {
      url = `${MANGAKATANA_ORIGIN}/?search=${encodeURIComponent(query)}&search_by=book_name`;
    } else if (genre) {
      const genreSlug = genre.trim().toLowerCase().replace(/\s+/g, '-');
      url = `${MANGAKATANA_ORIGIN}/genre/${encodeURIComponent(genreSlug)}`;
    }

    const res = await fetchUpstreamHtml(url, `${MANGAKATANA_ORIGIN}/`);
    if (!res.html) return [];

    // Handle direct redirect to /manga/<slug> when search matches a single title
    const redirectSlug = parseMangaKatanaSlugFromHref(res.finalUrl);
    if (redirectSlug) {
      const detail = parseMangaKatanaDetailHtml(res.html, redirectSlug);
      if (detail) return [toMangaKatanaCatalogItem(detail)];
    }

    const items = parseMangaKatanaCards(res.html, genre || undefined, sort);
    if (items.length > 0) return items;

    // Fallback check if HTML rendered a detail page via canonical/og:url
    const $ = load(res.html);
    const metaUrl =
      $('meta[property="og:url"]').attr('content') || $('link[rel="canonical"]').attr('href');
    const metaSlug = parseMangaKatanaSlugFromHref(metaUrl);
    if (metaSlug && $('.info h1').length > 0) {
      const detail = parseMangaKatanaDetailHtml(res.html, metaSlug);
      if (detail) return [toMangaKatanaCatalogItem(detail)];
    }

    return [];
  }

  async function getMangaKatanaDetail(slug: string): Promise<MangaDetailResult | null> {
    const res = await fetchUpstreamHtml(
      `${MANGAKATANA_ORIGIN}/manga/${slug}`,
      `${MANGAKATANA_ORIGIN}/`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`MangaKatana detail upstream error (${res.status})`);
    }
    return parseMangaKatanaDetailHtml(res.html, slug);
  }

  async function getMangaKatanaPages(
    slug: string,
    chapSeg: string
  ): Promise<MangaPagesResult | null> {
    const res = await fetchUpstreamHtml(
      `${MANGAKATANA_ORIGIN}/manga/${slug}/${chapSeg}`,
      `${MANGAKATANA_ORIGIN}/manga/${slug}`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`MangaKatana pages upstream error (${res.status})`);
    }

    const $ = load(res.html);
    const title = cleanText($('h1').first().text()) || undefined;
    const rawUrls = extractMangaKatanaPageUrls(res.html);
    const pages = rawUrls
      .map((u) => wrapMangaImageUrl(u, `${MANGAKATANA_ORIGIN}/`))
      .filter(Boolean);

    return { pages, title };
  }

  // ---------------- WebtoonClub ----------------

  function parseWebtoonClubSlug(rawHref: string | undefined): string | null {
    if (!rawHref) return null;
    const abs = resolveAbsUrl(rawHref, WEBTOONCLUB_ORIGIN);
    if (!abs) return null;
    try {
      const parsed = new URL(abs);
      if (parsed.origin !== WEBTOONCLUB_ORIGIN) return null;
      const match = /^\/webtoon\/([a-z0-9._-]+)(?:\/)?$/i.exec(parsed.pathname);
      if (!match) return null;
      const slug = match[1].toLowerCase();
      return isSafeSegment(slug, STRICT_SLUG_RE) ? slug : null;
    } catch {
      return null;
    }
  }

  function parseWebtoonClubList(html: string, requestedGenre?: string): MangaItem[] {
    const $ = load(html);
    const items: MangaItem[] = [];
    const seen = new Set<string>();

    $('a[href*="/webtoon/"]').each((_i, el) => {
      const link = $(el);
      const slug = parseWebtoonClubSlug(link.attr('href'));
      if (!slug) return;
      const id = `wtc-${slug}`;
      if (seen.has(id)) return;

      const card = link.closest('.group').length ? link.closest('.group') : link.parent();
      const imgEl = link.find('img').first().length
        ? link.find('img').first()
        : card.find('img').first();

      const rawImg = upgradeWebtoonClubCoverUrl(
        pickSrcsetUrl(imgEl.attr('srcset'), WEBTOONCLUB_ORIGIN) ||
          resolveAbsUrl(imgEl.attr('src') || imgEl.attr('data-src'), WEBTOONCLUB_ORIGIN)
      );
      const cover = wrapMangaImageUrl(rawImg, `${WEBTOONCLUB_ORIGIN}/`);

      const titleText =
        stripProviderBranding(imgEl.attr('alt') || '') ||
        stripProviderBranding(card.find('h2, h3, .font-semibold, .font-medium').first().text()) ||
        stripProviderBranding(link.text());
      if (!titleText) return;

      const cardGenres = card
        .find('a[href*="/genre/"], a[href*="genre="]')
        .map((_idx, gEl) => cleanText($(gEl).text()))
        .get()
        .filter((g) => g && g.toLowerCase() !== 'genres');

      const badgeText = card
        .find('[class*="badge"], .tag, span')
        .map((_idx, bEl) => cleanText($(bEl).text()))
        .get()
        .filter((t) => t.length <= 24);
      const rawCardText = cleanText(card.text());

      if (isNsfwWebtoonClub(slug, titleText, [...cardGenres, ...badgeText, rawCardText])) return;

      if (
        requestedGenre &&
        !cardGenres.some((g) => g.toLowerCase() === requestedGenre.toLowerCase())
      ) {
        cardGenres.push(requestedGenre);
      }

      const chapMatch = /\bCh\.?\s*(\d+(?:\.\d+)?)/i.exec(rawCardText);
      const latestChapter = chapMatch ? `Ch. ${chapMatch[1]}` : undefined;

      seen.add(id);
      items.push({
        id,
        title: titleText,
        subtitle: latestChapter ? `Latest ${latestChapter}` : 'Manhwa & Webtoon',
        cover,
        banner: cover,
        genres: cardGenres,
        description: `Read ${titleText} chapters online in HD.`,
        latestChapter,
        source: 'webtoonclub',
      });
    });

    return items;
  }

  async function searchWebtoonClub(query: string, genre: string): Promise<MangaItem[]> {
    if (isNsfwWebtoonClub(query, query, genre ? [genre] : [])) {
      return [];
    }
    const params = new URLSearchParams({ sort: 'views' });
    if (query) {
      params.set('search', query);
    } else if (genre) {
      params.set('genre', genre.trim().toLowerCase());
    } else {
      params.set('genre', 'action');
    }

    const res = await fetchUpstreamHtml(
      `${WEBTOONCLUB_ORIGIN}/webtoons?${params.toString()}`,
      `${WEBTOONCLUB_ORIGIN}/`
    );
    if (!res.html) return [];
    return parseWebtoonClubList(res.html, genre || undefined);
  }

  async function getWebtoonClubDetail(slug: string): Promise<MangaDetailResult | null> {
    const res = await fetchUpstreamHtml(
      `${WEBTOONCLUB_ORIGIN}/webtoon/${slug}`,
      `${WEBTOONCLUB_ORIGIN}/webtoons?sort=views`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`WebtoonClub detail upstream error (${res.status})`);
    }

    const $ = load(res.html);
    const title = stripProviderBranding($('h1').first().text());
    if (!title) return null;

    const genreSet = new Set<string>();
    $('a[href*="/genre/"], a[href*="genre="]').each((_i, el) => {
      const g = cleanText($(el).text());
      if (g && g.toLowerCase() !== 'genres') {
        genreSet.add(g);
      }
    });
    const genres = Array.from(genreSet);

    if (isNsfwWebtoonClub(slug, title, genres)) {
      return null;
    }

    const coverImg = $('img[src*="/uploads/covers/"]').first().length
      ? $('img[src*="/uploads/covers/"]').first()
      : $('img[data-cover]').first();
    const rawCover = upgradeWebtoonClubCoverUrl(
      pickSrcsetUrl(coverImg.attr('srcset'), WEBTOONCLUB_ORIGIN) ||
        resolveAbsUrl(
          coverImg.attr('src') || coverImg.attr('data-src') || coverImg.attr('data-cover'),
          WEBTOONCLUB_ORIGIN
        )
    );
    const cover = wrapMangaImageUrl(rawCover, `${WEBTOONCLUB_ORIGIN}/`);

    const description = sanitizeDescription(
      $('p.whitespace-pre-line').first().text() || $('p.leading-relaxed').first().text(),
      title
    );

    const rawChapters: RawChapterEntry[] = [];
    const seenSegs = new Set<string>();

    $(`a[href*="/webtoon/${slug}/chapter/"]`).each((idx, el) => {
      const link = $(el);
      const rawText = cleanText(link.text());
      if (/^(?:start reading|latest\s*·\s*ch\.)/i.test(rawText)) return;

      const abs = resolveAbsUrl(link.attr('href'), WEBTOONCLUB_ORIGIN);
      if (!abs) return;
      let chapSeg = '';
      try {
        const parsed = new URL(abs);
        const prefix = `/webtoon/${slug}/chapter/`;
        const pathLower = parsed.pathname.toLowerCase().replace(/\/+$/, '');
        if (!pathLower.startsWith(prefix)) return;
        chapSeg = pathLower.slice(prefix.length);
      } catch {
        return;
      }
      if (!isSafeSegment(chapSeg, STRICT_SLUG_RE) || seenSegs.has(chapSeg)) return;
      seenSegs.add(chapSeg);

      const firstSpan = stripProviderBranding(link.find('span').first().text());
      const cleanedLabel =
        firstSpan ||
        stripProviderBranding(rawText.replace(/\d+p$/i, '')) ||
        `Chapter ${chapSeg}`;
      const parsedNumber = extractChapterNumber(cleanedLabel, `chapter-${chapSeg}`);
      const chapterLabel = Number.isFinite(parsedNumber)
        ? `Chapter ${parsedNumber}`
        : cleanedLabel;

      rawChapters.push({
        id: `wtcchap-${slug}--${chapSeg}`,
        title: cleanedLabel,
        parsedNumber,
        chapterLabel,
        domOrderDesc: idx,
      });
    });

    const chapters = buildSortedChapters(rawChapters);
    const latestChapter =
      chapters.length > 0 ? chapters[chapters.length - 1].chapterLabel : undefined;

    const manga: MangaItem = {
      id: `wtc-${slug}`,
      title,
      subtitle: chapters.length > 0 ? `${chapters.length} Chapters` : 'Manhwa & Webtoon',
      cover,
      banner: cover,
      genres,
      description,
      latestChapter,
      source: 'webtoonclub',
      chapters,
    };

    return { manga, chapters };
  }

  async function getWebtoonClubPages(
    slug: string,
    chapSeg: string
  ): Promise<MangaPagesResult | null> {
    const res = await fetchUpstreamHtml(
      `${WEBTOONCLUB_ORIGIN}/webtoon/${slug}/chapter/${chapSeg}`,
      `${WEBTOONCLUB_ORIGIN}/webtoon/${slug}`
    );
    if (res.status === 404) return null;
    if (res.status >= 500 || !res.html) {
      throw new Error(`WebtoonClub pages upstream error (${res.status})`);
    }

    const $ = load(res.html);
    const title = cleanText($('h1').first().text()) || undefined;
    const pages: string[] = [];
    const seen = new Set<string>();

    $('img[src*="/uploads/chapters/"]').each((_i, el) => {
      const rawSrc = resolveAbsUrl($(el).attr('src') || $(el).attr('data-src'), WEBTOONCLUB_ORIGIN);
      if (!rawSrc) return;
      const proxied = wrapMangaImageUrl(rawSrc, `${WEBTOONCLUB_ORIGIN}/`);
      if (!proxied || seen.has(proxied)) return;
      seen.add(proxied);
      pages.push(proxied);
    });

    return { pages, title };
  }

  return {
    searchWeebCentral,
    getWeebCentralDetail,
    getWeebCentralPages,
    searchMangaKatana,
    getMangaKatanaDetail,
    getMangaKatanaPages,
    searchWebtoonClub,
    getWebtoonClubDetail,
    getWebtoonClubPages,
  };
}
