import type { Album, Artist, Track } from '../types/media';

const GENERIC_ALBUM_NAMES = new Set([
  '',
  'single',
  'music',
  'youtube music',
  'audius stream',
  'local library',
  'untitled',
]);

/**
 * Deterministic ASCII slug + 32-bit FNV-1a hex suffix so non-ASCII names never collide.
 */
function slugWithHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  const ascii = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii ? `${ascii}-${hex}` : hex;
}

const SPAM_META_RE =
  /\b(?:karaoke|tribute|cover\s+version|covers\s+culture|instrumental|piano\s+version|acoustic\s+cover|lullaby|ringtone|8d\s+audio|sped\s+up|nightcore|slowed(?:\s*(?:\+|&|and)?\s*reverb)?|soundtrack\s+band|originally\s+performed\s+by|backing\s+track|piano\s+tribute|music\s+box|hit\s+crew|ameritz|prosound|karaoke\s+all\s+keys|atlantic\s+notes)\b/i;

function isSpamTrack(track: Track): boolean {
  const meta = `${track.title || ''} ${track.artist || ''} ${track.album || ''}`;
  return SPAM_META_RE.test(meta);
}

/**
 * Derive dynamic Album and Artist lists from the currently loaded live tracks.
 * Filters out seed placeholders and cover/karaoke spam so Home and Music tabs
 * always reflect genuine trending music instead of karaoke placeholders.
 */
export function deriveAlbumsAndArtists(tracks: Track[]): { albums: Album[]; artists: Artist[] } {
  const cleanLiveTracks = tracks.filter((t) => !t.id.startsWith('seed-') && !isSpamTrack(t));
  const liveTracks = cleanLiveTracks.length > 0 ? cleanLiveTracks : tracks.filter((t) => !t.id.startsWith('seed-'));
  const pool = liveTracks.length > 0 ? liveTracks : tracks;

  const albumMap = new Map<string, Album>();
  const artistMap = new Map<string, Artist>();

  for (const track of pool) {
    const primaryArtist = (track.artist || 'Unknown Artist').split(/,|&|\bfeat\.?\b/i)[0].trim() || 'Unknown Artist';
    const artistKey = primaryArtist.toLowerCase();

    if (
      primaryArtist !== 'Unknown Artist' &&
      primaryArtist.length <= 36 &&
      !artistMap.has(artistKey)
    ) {
      artistMap.set(artistKey, {
        id: track.artistId || `live-artist-${slugWithHash(artistKey)}`,
        name: primaryArtist,
        image: track.artistImage || track.cover,
        bio: `Top live releases and streams featuring ${primaryArtist}.`,
        followers: 'Trending Artist',
        topTracks: [track],
        albums: [],
      });
    } else if (artistMap.has(artistKey)) {
      const existing = artistMap.get(artistKey)!;
      if (track.artistImage && existing.image === existing.topTracks[0]?.cover) {
        existing.image = track.artistImage;
      }
      if (!existing.topTracks.some((t) => t.id === track.id)) {
        existing.topTracks.push(track);
      }
    }

    const rawAlbum = (track.album || '').trim();
    const albumTitle =
      rawAlbum && !GENERIC_ALBUM_NAMES.has(rawAlbum.toLowerCase()) ? rawAlbum : track.title;
    const albumKey = `${albumTitle.toLowerCase()}::${artistKey}`;

    if (albumTitle && !albumMap.has(albumKey)) {
      albumMap.set(albumKey, {
        id: track.albumId || `live-album-${slugWithHash(albumKey)}`,
        title: albumTitle,
        artist: primaryArtist,
        artistId: track.artistId,
        cover: track.cover,
        year: track.year || new Date().getFullYear(),
        genre: track.genre || 'Trending',
        tracks: [track],
        palette: track.palette,
      });
    } else if (albumMap.has(albumKey)) {
      const existing = albumMap.get(albumKey)!;
      if (!existing.tracks.some((t) => t.id === track.id)) {
        existing.tracks.push(track);
      }
    }
  }

  // Link albums into each artist profile
  const albums = Array.from(albumMap.values());
  for (const artist of artistMap.values()) {
    const lower = artist.name.toLowerCase();
    artist.albums = albums.filter((a) => a.artist.toLowerCase() === lower);
  }

  // Prefer entries with covers and multi-track or diverse artists
  const topAlbums = albums.filter((a) => Boolean(a.cover)).slice(0, 10);
  const topArtists = Array.from(artistMap.values())
    .filter((a) => Boolean(a.image))
    .slice(0, 10);

  return { albums: topAlbums, artists: topArtists };
}
