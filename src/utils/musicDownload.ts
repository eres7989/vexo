import type { Track } from '../types/media';
import { useAppStore } from '../store/useAppStore';

function sanitizeDownloadFilename(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\0"<>:/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || 'SQUARE Track';
}

function inferAudioExt(track: Track): string {
  const src = track.audioUrl || '';
  if (/\.mp3(\?|$)/i.test(src)) return 'mp3';
  if (/\.flac(\?|$)/i.test(src)) return 'flac';
  if (/\.wav(\?|$)/i.test(src)) return 'wav';
  if (/\.ogg(\?|$)/i.test(src)) return 'ogg';
  if (/\.webm(\?|$)/i.test(src)) return 'webm';
  return 'm4a';
}

/**
 * Builds the direct attachment URL and safe filename for downloading any track.
 */
export function getTrackDownloadTarget(track: Track): { url: string; filename: string } | null {
  const rawUrl = (track.audioUrl || '').trim();
  if (!rawUrl || track.source === 'synth') return null;

  const baseName = sanitizeDownloadFilename(
    track.artist ? `${track.artist} - ${track.title}` : track.title
  );
  const ext = inferAudioExt(track);
  const filename = `${baseName}.${ext}`;

  if (rawUrl.startsWith('blob:')) {
    return { url: rawUrl, filename };
  }

  if (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) {
    const sep = rawUrl.includes('?') ? '&' : '?';
    return {
      url: `${rawUrl}${sep}download=1&filename=${encodeURIComponent(filename)}`,
      filename,
    };
  }

  return {
    url: `/api/music/download?url=${encodeURIComponent(rawUrl)}&filename=${encodeURIComponent(filename)}`,
    filename,
  };
}

/**
 * Opens the 2-option (Local Offline / Cloud AnonDrop) download modal for any track.
 */
export function triggerTrackDownload(track: Track): boolean {
  const target = getTrackDownloadTarget(track);
  if (!target || typeof document === 'undefined') return false;

  useAppStore.getState().openDownloadChoice({
    id: track.id,
    kind: 'music',
    title: track.title,
    subtitle: track.artist || 'Music',
    cover: track.cover || '',
    filename: target.filename,
    downloadUrl: target.url,
    source: track.source,
    item: track,
  });
  return true;
}
