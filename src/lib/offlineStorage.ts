import { db } from '../db/storage';
import type { CinemaItem, GameItem, MangaItem, MediaKind, Track } from '../types/media';

const ANONDROP_KEY_STORAGE = 'vexo_anondrop_key';

export function getSavedAnonDropKey(): string {
  try {
    return (localStorage.getItem(ANONDROP_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setSavedAnonDropKey(key: string): void {
  try {
    const clean = key.trim();
    if (clean) localStorage.setItem(ANONDROP_KEY_STORAGE, clean);
    else localStorage.removeItem(ANONDROP_KEY_STORAGE);
  } catch {
    // ignore storage quota errors
  }
}

export interface OfflineSaveRequest {
  id: string;
  kind: MediaKind;
  title: string;
  subtitle: string;
  cover: string;
  filename: string;
  downloadUrl: string;
  source: string;
  item?: Track | CinemaItem | GameItem | MangaItem;
}

export async function saveMediaOffline(
  req: OfflineSaveRequest,
  alsoSaveToDevice = true,
  onProgress?: (pct: number, label: string) => void
): Promise<{ sizeBytes: number; blobUrl: string }> {
  onProgress?.(5, 'Connecting...');
  const res = await fetch(req.downloadUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch media for offline storage (${res.status})`);
  }

  let blob: Blob;
  const totalHeader = Number(res.headers.get('content-length') || 0);
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        const pct = totalHeader > 0
          ? Math.min(95, Math.max(8, Math.round((received / totalHeader) * 95)))
          : Math.min(92, Math.round(12 + (received / (received + 2_000_000)) * 80));
        onProgress?.(pct, `Saving locally (${(received / (1024 * 1024)).toFixed(1)} MB)...`);
      }
    }
    const mimeTypeHeader = res.headers.get('content-type') || 'application/octet-stream';
    blob = new Blob(chunks as BlobPart[], { type: mimeTypeHeader });
  } else {
    onProgress?.(50, 'Downloading media...');
    blob = await res.blob();
  }
  const mimeType = blob.type || 'application/octet-stream';
  onProgress?.(97, 'Writing to offline storage...');

  await db.offlineBlobs.put({
    id: req.id,
    kind: req.kind,
    filename: req.filename,
    mimeType,
    sizeBytes: blob.size,
    blob,
    savedAt: Date.now(),
  });
  onProgress?.(100, 'Saved offline');

  const blobUrl = URL.createObjectURL(blob);
  if (alsoSaveToDevice && typeof document !== 'undefined') {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = req.filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => a.remove(), 500);
  }

  return { sizeBytes: blob.size, blobUrl };
}

export async function getOfflineBlobUrl(id: string): Promise<string | null> {
  try {
    const entry = await db.offlineBlobs.get(id);
    if (!entry?.blob) return null;
    return URL.createObjectURL(entry.blob);
  } catch {
    return null;
  }
}

export async function removeOfflineBlob(id: string): Promise<void> {
  try {
    await db.offlineBlobs.delete(id);
  } catch {
    // ignore
  }
}

export async function uploadMediaToAnonDrop(
  req: OfflineSaveRequest,
  onProgress?: (pct: number, label: string) => void
): Promise<{ url: string; id: string; key: string }> {
  const existingKey = getSavedAnonDropKey();
  onProgress?.(5, 'Connecting to cloud...');
  const res = await fetch('/api/cloud/anondrop/upload?stream=1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceUrl: req.downloadUrl,
      filename: req.filename,
      ...(existingKey ? { key: existingKey } : {}),
    }),
  });

  if (!res.body) {
    const data = (await res.json().catch(() => null)) as
      | { url?: string; id?: string; key?: string; error?: string }
      | null;
    if (!res.ok || !data?.url || !data?.key) {
      throw new Error(data?.error || `Cloud upload failed (${res.status})`);
    }
    setSavedAnonDropKey(data.key);
    onProgress?.(100, 'Saved to Cloud');
    return { url: data.url, id: data.id || '', key: data.key };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalData: { url?: string; id?: string; key?: string; error?: string; done?: boolean } | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as {
          pct?: number;
          stage?: string;
          done?: boolean;
          url?: string;
          id?: string;
          key?: string;
          error?: string;
        };
        if (parsed.error) throw new Error(parsed.error);
        if (typeof parsed.pct === 'number') {
          onProgress?.(parsed.pct, parsed.stage || 'Uploading...');
        }
        if (parsed.done) finalData = parsed;
      } catch (e) {
        if (e instanceof Error && e.message !== 'Unexpected end of JSON input' && !e.message.includes('JSON')) {
          throw e;
        }
      }
    }
  }

  if (!res.ok || !finalData?.url || !finalData?.key) {
    throw new Error(finalData?.error || `Cloud upload failed (${res.status})`);
  }
  setSavedAnonDropKey(finalData.key);
  onProgress?.(100, 'Saved to Cloud');
  return { url: finalData.url, id: finalData.id || '', key: finalData.key };
}
