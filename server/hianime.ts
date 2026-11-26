import { load } from 'cheerio';

const BASE_URL = 'https://zanix.tr';
const UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:122.0) Gecko/20100101 Firefox/122.0';
const TOKEN_RE = /window\.AJAX_TOKEN\s*=\s*"([^"]+)"/;

let cachedHosts: { cdn: string; zcdn: string; expiresAt: number } | null = null;

function animeNumId(id: string): string {
  const clean = id.replace(/^zanix-/, '');
  return clean.split('-').at(-1) || clean;
}

async function fetchHtml(endpoint: string): Promise<string> {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function siteAjax<T>(ajaxPath: string, refererPath = '/home'): Promise<T> {
  const pageRes = await fetch(`${BASE_URL}${refererPath}`, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Referer: `${BASE_URL}/home`,
    },
    signal: AbortSignal.timeout(9000),
  });
  if (!pageRes.ok) throw new Error(`Session bootstrap HTTP ${pageRes.status}`);

  const html = await pageRes.text();
  const token = html.match(TOKEN_RE)?.[1];
  if (!token) throw new Error('No AJAX_TOKEN found on zanix.tr');

  const rawCookies =
    typeof (pageRes.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie === 'function'
      ? (pageRes.headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
      : [];
  const cookie = rawCookies.map((c) => c.split(';')[0].trim()).join('; ');

  const res = await fetch(`${BASE_URL}${ajaxPath}`, {
    headers: {
      'User-Agent': UA,
      Accept: 'application/json',
      Referer: `${BASE_URL}${refererPath}`,
      'X-Requested-With': 'XMLHttpRequest',
      'X-Page-Token': token,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`AJAX HTTP ${res.status}`);
  return (await res.json()) as T;
}

// Patched host scraper: uses live CDN & ZCDN without crashing on removed flixera host
export async function getPlayerHosts(): Promise<{ cdn: string; zcdn: string }> {
  if (cachedHosts && cachedHosts.expiresAt > Date.now()) {
    return { cdn: cachedHosts.cdn, zcdn: cachedHosts.zcdn };
  }
  try {
    const html = await fetchHtml('/watch/12?ep=1');
    const cdn = html.match(/const\s+CDN\s*=\s*"([^"]+)"/)?.[1] || 'https://novuscloud.buzz';
    const zcdn = html.match(/const\s+ZCDN\s*=\s*"([^"]+)"/)?.[1] || 'https://zanixcloud.blog';
    cachedHosts = { cdn, zcdn, expiresAt: Date.now() + 30 * 60 * 1000 };
    return { cdn, zcdn };
  } catch {
    return { cdn: 'https://novuscloud.buzz', zcdn: 'https://zanixcloud.blog' };
  }
}

export async function searchHiAnime(keyword?: string) {
  const q = String(keyword || '').trim();
  const endpoint = q
    ? `/search?keyword=${encodeURIComponent(q.toLowerCase()).replace(/%20/g, '+')}`
    : '/top-airing';
  const html = await fetchHtml(endpoint);
  const $ = load(html);

  const items: any[] = [];
  $('.block_area-content.block_area-list.film_list .film_list-wrap .flw-item').each((_i, el) => {
    const poster =
      $(el).find('.film-poster .film-poster-img').attr('data-src') ||
      $(el).find('.film-poster .film-poster-img').attr('src') ||
      '';
    const subCount = Number($(el).find('.film-poster .tick .tick-sub').text()) || 0;
    const dubCount = Number($(el).find('.film-poster .tick .tick-dub').text()) || 0;
    const epsCount =
      Number($(el).find('.film-poster .tick .tick-eps').text()) || subCount || dubCount || 12;

    const titleEl = $(el).find('.film-detail .film-name .dynamic-name');
    const title = titleEl.attr('title') || titleEl.attr('data-title') || titleEl.text().trim() || 'Anime';
    const href = titleEl.attr('href') || '';
    const slug = (href.split('?')[0].split('/').at(-1) || '').trim();
    const type = $(el).find('.fd-infor .fdi-item').first().text().trim() || 'TV';
    const duration = $(el).find('.fd-infor .fdi-duration').text().trim() || '24m';

    if (!slug) return;
    items.push({
      id: `zanix-${slug}`,
      kind: 'anime',
      title,
      subtitle: `${type} • ${subCount ? `SUB ${subCount}` : ''}${dubCount ? ` • DUB ${dubCount}` : ''}`,
      poster,
      banner: poster,
      rating: subCount ? `SUB ${subCount}` : 'STREAM',
      genres: [type, duration, 'Full Episodes'].filter(Boolean),
      description: `Stream full episodes (${subCount || epsCount} Sub${dubCount ? `, ${dubCount} Dub` : ''}) via Zanix / NovusCloud.`,
      source: 'zanix',
      episodes: Array.from({ length: Math.min(epsCount, 24) }, (_, idx) => ({
        id: `zanix-${slug}-ep-${idx + 1}`,
        number: idx + 1,
        title: `Episode ${idx + 1}`,
      })),
    });
  });

  return items;
}

function encodePathSegments(value: string): string {
  return value
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export async function getHiAnimeEpisodes(slugOrId: string) {
  const cleanSlug = slugOrId.replace(/^zanix-/, '');
  const data = await siteAjax<{ success: boolean; episodes?: any[] }>(
    `/ajax/episodes?animeId=${encodeURIComponent(animeNumId(cleanSlug))}`,
    `/watch/${encodeURIComponent(cleanSlug)}?ep=1`
  );
  if (!data.success || !Array.isArray(data.episodes)) return [];

  return data.episodes.map((ep, idx) => ({
    id: String(ep.id ?? idx + 1),
    number: typeof ep.number === 'number' ? ep.number : idx + 1,
    title: ep.titles?.en || ep.title || `Episode ${idx + 1}`,
    sub: Boolean(ep.sub),
    dub: Boolean(ep.dub),
    aniId: ep.ani || null,
    malId: ep.mal || null,
  }));
}

export async function getHiAnimeServers(
  episodeId: string,
  type: 'sub' | 'dub' = 'sub',
  aniId?: string | null,
  malId?: string | null,
  episodeNumber = 1
) {
  const sub = type === 'sub' ? 1 : 0;
  const dub = type === 'dub' ? 1 : 0;
  const [payload, hosts] = await Promise.all([
    siteAjax<{ sub?: any[]; dub?: any[] }>(
      `/ajax/server?episodeId=${encodeURIComponent(episodeId)}&sub=${sub}&dub=${dub}`
    ),
    getPlayerHosts(),
  ]);

  const rawList = (type === 'dub' ? payload.dub : payload.sub) || payload.sub || [];
  const { cdn, zcdn } = hosts;

  const safeEpisodeId = encodeURIComponent(episodeId);
  const safeType = encodeURIComponent(type);
  const safeAniPath = aniId ? encodePathSegments(String(aniId)) : '';
  const safeMalPath = malId ? encodePathSegments(String(malId)) : '';

  const servers = rawList.map((entry) => {
    const name = String(entry.serverName || 's-3');
    let iframe = '';
    if (name === 's-3') {
      iframe = safeAniPath
        ? `${cdn}/embed/hd-2/ani/${safeAniPath}/${safeType}?k=1&autoPlay=1&skipIntro=1&skipOutro=1`
        : safeMalPath
        ? `${cdn}/embed/hd-2/mal/${safeMalPath}/${safeType}?k=1&autoPlay=1&skipIntro=1&skipOutro=1`
        : `${cdn}/embed/hd-2/${safeEpisodeId}/${safeType}?k=1&autoPlay=1`;
    } else if (name === 's-4') {
      const aniBits = String(aniId || '')
        .split('/')
        .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
      const malBits = String(malId || '')
        .split('/')
        .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
      const parsedEp = Number.parseInt(aniBits[1] || malBits[1] || String(episodeNumber), 10);
      const epNum = Number.isFinite(parsedEp) && parsedEp >= 1 ? parsedEp : 1;
      const safeEpNum = encodeURIComponent(String(epNum));
      const safeAniFirst = aniBits[0] ? encodeURIComponent(aniBits[0]) : '';
      const safeMalFirst = malBits[0] ? encodeURIComponent(malBits[0]) : '';
      iframe = safeAniFirst
        ? `${cdn}/embed/ani/${safeAniFirst}/${safeEpNum}/hsub?k=1&autoPlay=1`
        : safeMalFirst
        ? `${cdn}/embed/mal/${safeMalFirst}/${safeEpNum}/hsub?k=1&autoPlay=1`
        : `${cdn}/embed/hd-1/${safeEpisodeId}/hsub?k=1&autoPlay=1`;
    } else if (name === 's-2') {
      iframe = `${zcdn}/e/${safeEpisodeId}/${safeType}?autoplay=1`;
    } else {
      // Fallback s-1 to working novuscloud embed since flixera is retired
      iframe = safeAniPath
        ? `${cdn}/embed/hd-2/ani/${safeAniPath}/${safeType}?k=1&autoPlay=1`
        : `${cdn}/embed/hd-2/${safeEpisodeId}/${safeType}?k=1&autoPlay=1`;
    }

    return {
      serverName: name,
      serverId: entry.serverId || null,
      iframe,
      reliable: name === 's-3' || name === 's-4',
    };
  });

  // Prioritize working NovusCloud servers (s-3, s-4) first
  servers.sort((a, b) => Number(b.reliable) - Number(a.reliable));
  return servers;
}
