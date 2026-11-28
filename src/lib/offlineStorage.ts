import { db } from '../db/storage';
import type { CinemaItem, GameItem, MediaKind, Track } from '../types/media';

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
  item?: Track | CinemaItem | GameItem;
}

export async function saveMediaOffline(
  req: OfflineSaveRequest,
  alsoSaveToDevice = true
): Promise<{ sizeBytes: number; blobUrl: string }> {
  const res = await fetch(req.downloadUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch media for offline storage (${res.status})`);
  }
  const blob = await res.blob();
  const mimeType = blob.type || 'application/octet-stream';

  await db.offlineBlobs.put({
    id: req.id,
    kind: req.kind,
    filename: req.filename,
    mimeType,
    sizeBytes: blob.size,
    blob,
    savedAt: Date.now(),
  });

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
  req: OfflineSaveRequest
): Promise<{ url: string; id: string; key: string }> {
  const existingKey = getSavedAnonDropKey();
  const res = await fetch('/api/cloud/anondrop/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceUrl: req.downloadUrl,
      filename: req.filename,
      ...(existingKey ? { key: existingKey } : {}),
    }),
  });
  const data = (await res.json().catch(() => null)) as
    | { url?: string; id?: string; key?: string; error?: string }
    | null;
  if (!res.ok || !data?.url || !data?.key) {
    throw new Error(data?.error || `Cloud upload failed (${res.status})`);
  }
  setSavedAnonDropKey(data.key);
  return { url: data.url, id: data.id || '', key: data.key };
}
