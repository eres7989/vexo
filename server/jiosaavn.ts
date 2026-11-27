import type { Request, Response } from 'express';

const ALLOWED_AUDIO_EXT_RE = /\.(m4a|mp3|flac|wav|ogg|webm)$/i;
const MAX_DOWNLOAD_FILENAME_LENGTH = 120;

export function sanitizeAudioDownloadFilename(rawFilename: string, mime?: string): string {
  const baseName = String(rawFilename || '').split(/[/\\]/).pop() || '';
  const stripped = baseName
    .replace(/[\x00-\x1f\x7f"<>:|?*]+/g, ' ')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  const normalizedMime = String(mime || '').split(';')[0].trim().toLowerCase();
  const defaultExt = normalizedMime === 'audio/webm' ? '.webm' : '.m4a';

  const extMatch = ALLOWED_AUDIO_EXT_RE.exec(stripped);
  const ext = extMatch ? extMatch[0].toLowerCase() : defaultExt;
  let stem = extMatch ? stripped.slice(0, -ext.length) : stripped;

  stem = stem.replace(/^[.\s]+|[.\s]+$/g, '');
  if (!stem) {
    stem = 'track';
  }

  const maxStemLen = MAX_DOWNLOAD_FILENAME_LENGTH - ext.length;
  if (stem.length > maxStemLen) {
    stem = stem.slice(0, maxStemLen).replace(/[.\s]+$/g, '') || 'track';
  }

  return `${stem}${ext}`;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function setBounded<K, V>(cache: Map<K, V>, key: K, value: V, maxSize: number): void {
  cache.delete(key); // remove to re-insert at end (LRU)
  while (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

const authUrlCache = new Map<string, { url: string; expiresAt: number }>();
const searchCache = new Map<string, { results: ReturnType<typeof mapResults>; expiresAt: number }>();
const SEARCH_CACHE_TTL = 12 * 60 * 1000; // 12 min

function mapResults(results: any[]) {
  return results.filter((x) => x.encrypted_media_url).map((x) => ({
    id: `saavn-${x.id}`,
    title: decodeEntities(x.song || x.title || 'Untitled'),
    artist: decodeEntities(x.primary_artists || x.singers || 'Unknown Artist'),
    album: decodeEntities(x.album || 'Single'),
    cover: String(x.image || '').replace('150x150', '500x500'),
    audioUrl: `/api/music/saavn-stream?enc=${encodeURIComponent(x.encrypted_media_url)}`,
    duration: Number(x.duration || 200),
    year: x.year ? Number(x.year) : undefined,
    source: 'saavn' as const,
    genre: '320kbps Full Track',
  }));
}

function decodeEntities(str: string): string {
  return String(str || '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export async function searchJioSaavn(query: string, englishOnly = false) {
  const q = query.trim() || 'english pop hits';
  const cacheKey = `${q}::${englishOnly ? 'en' : 'all'}`;

  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    // LRU refresh on hit
    searchCache.delete(cacheKey);
    searchCache.set(cacheKey, cached);
    return cached.results;
  }

  const r = await fetch(
    `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&cc=${
      englishOnly ? 'us' : 'in'
    }&includeMetaTags=1&n=20&q=${encodeURIComponent(q)}`,
    { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(4500) }
  );
  const json = (await r.json()) as { results?: any[] };
  const raw = json.results || [];
  const filtered = englishOnly
    ? raw.filter((x) => String(x.language || '').toLowerCase() === 'english')
    : raw;
  const results = mapResults(filtered.length > 0 ? filtered : raw);
  setBounded(searchCache, cacheKey, { results, expiresAt: Date.now() + SEARCH_CACHE_TTL }, 250);
  return results;
}

async function resolveSaavnCdnUrl(enc: string): Promise<string | null> {
  const cached = authUrlCache.get(enc);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  const r = await fetch(
    `https://www.jiosaavn.com/api.php?__call=song.generateAuthToken&url=${encodeURIComponent(
      enc
    )}&bitrate=320&api_version=4&_format=json&ctx=web6dot0&_marker=0`,
    { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(4500) }
  );
  const json = (await r.json()) as { auth_url?: string };
  if (!json.auth_url) return null;

  // Use direct aac.saavncdn.com (serves full 320kbps audio/mp4 with Range support)
  const cleanUrl = json.auth_url
    .replace('https://web.saavncdn.com', 'https://aac.saavncdn.com')
    .replace(/\?$/, '');

  setBounded(authUrlCache, enc, { url: cleanUrl, expiresAt: Date.now() + 20 * 60 * 1000 }, 500);
  return cleanUrl;
}

export async function findBestSaavnFallbackEnc(
  rawTitle: string,
  rawArtist: string
): Promise<string | null> {
  const stripNoise = (s: string) =>
    String(s || '')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/\s*-\s*topic$/i, '')
      .replace(
        /\s*[-–—]\s*(?:official(?:\s+(?:music|lyric|audio|video))?.*|hq\s*audio.*|full\s*song.*|audio.*|video.*)$/i,
        ' '
      )
      .replace(/\s+/g, ' ')
      .trim();

  const cleanTitle = stripNoise(rawTitle);
  const cleanArtist = stripNoise(rawArtist);
  if (!cleanTitle) return null;

  const queries = [
    cleanArtist && !cleanTitle.toLowerCase().includes(cleanArtist.toLowerCase())
      ? `${cleanTitle} ${cleanArtist}`
      : cleanTitle,
    cleanTitle,
  ];

  const seenQueries = new Set<string>();
  let candidates: ReturnType<typeof mapResults> = [];
  for (const q of queries) {
    const key = q.toLowerCase();
    if (!q || seenQueries.has(key)) continue;
    seenQueries.add(key);
    try {
      const hits = await searchJioSaavn(q, false);
      if (hits.length > 0) {
        candidates = hits;
        break;
      }
    } catch {
      // try next query
    }
  }

  if (candidates.length === 0) return null;

  const reqTitleLow = cleanTitle.toLowerCase();
  const reqArtistLow = cleanArtist.toLowerCase();
  const penalties = ['live from', 'live at', 'karaoke', 'remix', 'cover', 'slowed', 'reverb', 'sped up', 'instrumental', '8d'];

  let bestEnc: string | null = null;
  let bestScore = -1e9;

  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    const tLow = String(item.title || '').toLowerCase();
    const aLow = String(item.artist || '').toLowerCase();
    const albLow = String(item.album || '').toLowerCase();
    const meta = `${tLow} ${albLow}`;

    let score = Math.max(0, 15 - i);
    if (tLow === reqTitleLow) score += 50;
    else if (tLow.includes(reqTitleLow) || reqTitleLow.includes(tLow)) score += 25;

    if (reqArtistLow && (aLow.includes(reqArtistLow) || reqArtistLow.includes(aLow))) {
      score += 30;
    }

    for (const p of penalties) {
      if (meta.includes(p) && !reqTitleLow.includes(p)) {
        score -= 45;
      }
    }

    if (Number(item.duration || 0) > 600) score -= 80;

    try {
      const qIdx = item.audioUrl.indexOf('?');
      if (qIdx >= 0) {
        const enc = new URLSearchParams(item.audioUrl.slice(qIdx + 1)).get('enc');
        if (enc && score > bestScore) {
          bestScore = score;
          bestEnc = enc;
        }
      }
    } catch {
      // ignore malformed URL
    }
  }

  return bestEnc;
}

export async function proxySaavnStream(req: Request, res: Response, enc: string): Promise<void> {
  if (!enc) {
    res.status(400).json({ error: 'Missing encrypted media token' });
    return;
  }
  try {
    const cdnUrl = await resolveSaavnCdnUrl(enc);
    if (!cdnUrl) {
      res.status(404).json({ error: 'Could not resolve audio stream' });
      return;
    }

    const headers: Record<string, string> = {
      'User-Agent': UA,
      Referer: 'https://www.jiosaavn.com/',
    };
    if (req.headers.range) headers.Range = req.headers.range;

    const ac = new AbortController();
    const connectTimer = setTimeout(() => ac.abort(), 12000);
    let upstream: globalThis.Response;
    try {
      upstream = await fetch(cdnUrl, { headers, signal: ac.signal });
      clearTimeout(connectTimer);
    } catch (err) {
      clearTimeout(connectTimer);
      throw err;
    }
    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => {});
      authUrlCache.delete(enc);
      res.status(upstream.status).end();
      return;
    }

    res.status(upstream.status);
    const contentType = upstream.headers.get('content-type') || 'audio/mp4';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Accept-Encoding');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');

    if (req.query.download === '1') {
      const safeFilename = sanitizeAudioDownloadFilename(String(req.query.filename || ''), contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('Cache-Control', 'no-store');
    }

    const contentLen = upstream.headers.get('content-length');
    if (contentLen) res.setHeader('Content-Length', contentLen);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (!upstream.body || req.method === 'HEAD') {
      await upstream.body?.cancel().catch(() => {});
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
      void reader.cancel().catch(() => {});
    });

    try {
      while (!clientClosed && !res.destroyed) {
        const { done, value } = await reader.read();
        if (done) break;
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
      if (!res.destroyed) {
        res.destroy();
      }
    }
  } catch {
    authUrlCache.delete(enc);
    if (!res.headersSent) {
      res.status(502).end();
    } else if (!res.destroyed) {
      res.destroy();
    }
  }
}
