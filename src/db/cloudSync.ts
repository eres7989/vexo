import { supabase } from '../lib/supabase';
import { db, type FavoriteEntry } from './storage';
import type {
  ActivityEntry,
  AppTab,
  AudioQuality,
  CinemaItem,
  DownloadEntry,
  GameItem,
  GlassFinish,
  LyricStyle,
  MangaItem,
  SeekBarStyle,
  Track,
  UserPlaylist,
  VisualizerStyle,
} from '../types/media';

export interface CloudPreferences {
  profileName: string;
  glassFinish: GlassFinish;
  seekBarStyle: SeekBarStyle;
  visualizerStyle: VisualizerStyle;
  lyricStyle: LyricStyle;
  edgeGlowEnabled: boolean;
  startupTab: AppTab;
  normalizeVolume: boolean;
  audioQuality: AudioQuality;
  verifiedTorrentsOnly: boolean;
  updatedAt?: number;
}

export interface LocalCloudSnapshot {
  playlists: UserPlaylist[];
  favorites: FavoriteEntry[];
  history: ActivityEntry[];
  downloads: DownloadEntry[];
  preferences: CloudPreferences;
}

const HISTORY_THROTTLE_MS = 10_000;
const lastHistorySyncById = new Map<string, number>();

function isTemporaryLocalUrl(url: string | undefined): boolean {
  return Boolean(url && (url.startsWith('blob:') || url.startsWith('/api/local/')));
}

function stripTransientTrackFields(track: Track): Track {
  return {
    ...track,
    cover: isTemporaryLocalUrl(track.cover) ? '/covers/cover-fallback.svg' : track.cover,
    audioUrl: track.audioUrl.startsWith('blob:') ? '' : track.audioUrl,
    ...(track.videoUrl && track.videoUrl.startsWith('blob:') ? { videoUrl: undefined } : {}),
  };
}

function stripTransientItem<T extends Track | CinemaItem | GameItem | MangaItem>(item: T): T {
  const clone = { ...item } as Record<string, unknown>;
  for (const field of ['audioUrl', 'videoUrl', 'streamUrl', 'romUrl', 'cover', 'poster']) {
    const val = clone[field];
    if (typeof val === 'string' && val.startsWith('blob:')) {
      clone[field] = field === 'cover' || field === 'poster' ? '/covers/cover-fallback.svg' : '';
    }
  }
  return clone as T;
}

async function getSignedInUserId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

export async function syncPlaylistUpsert(playlist: UserPlaylist): Promise<void> {
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_playlists').upsert(
      {
        user_id: userId,
        id: playlist.id,
        name: playlist.name,
        description: playlist.description || '',
        tracks: playlist.tracks.map(stripTransientTrackFields),
        created_at: Math.round(playlist.createdAt),
        updated_at: Math.round(playlist.updatedAt),
      },
      { onConflict: 'user_id,id' }
    );
  } catch {
    // non-fatal background cloud sync
  }
}

export async function syncPlaylistDelete(playlistId: string): Promise<void> {
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_playlists').delete().eq('user_id', userId).eq('id', playlistId);
  } catch {
    // non-fatal
  }
}

export async function syncFavoriteUpsert(entry: FavoriteEntry): Promise<void> {
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_favorites').upsert(
      {
        user_id: userId,
        id: entry.id,
        kind: entry.kind,
        item: stripTransientItem(entry.item),
        added_at: Math.round(entry.addedAt),
      },
      { onConflict: 'user_id,id' }
    );
  } catch {
    // non-fatal
  }
}

export async function syncFavoriteDelete(itemId: string): Promise<void> {
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_favorites').delete().eq('user_id', userId).eq('id', itemId);
  } catch {
    // non-fatal
  }
}

export async function syncHistoryUpsert(entry: ActivityEntry): Promise<void> {
  if (isTemporaryLocalUrl(entry.item && 'audioUrl' in entry.item ? entry.item.audioUrl : undefined)) {
    return;
  }
  const now = Date.now();
  const prevAt = lastHistorySyncById.get(entry.id) ?? 0;
  if (entry.progressSeconds > 0 && now - prevAt < HISTORY_THROTTLE_MS) {
    return;
  }

  const userId = await getSignedInUserId();
  if (!userId) return;

  lastHistorySyncById.set(entry.id, now);
  if (lastHistorySyncById.size > 400) {
    const oldest = lastHistorySyncById.keys().next().value;
    if (oldest !== undefined) lastHistorySyncById.delete(oldest);
  }

  try {
    await supabase.from('user_history').upsert(
      {
        user_id: userId,
        id: entry.id,
        kind: entry.kind,
        title: entry.title,
        subtitle: entry.subtitle || '',
        cover: isTemporaryLocalUrl(entry.cover) ? '/covers/cover-fallback.svg' : entry.cover || '',
        progress_seconds: Number.isFinite(entry.progressSeconds) ? entry.progressSeconds : 0,
        duration_seconds: Number.isFinite(entry.durationSeconds) ? entry.durationSeconds : 0,
        play_count: Math.max(1, Math.floor(entry.playCount || 1)),
        episode_number: entry.episodeNumber ?? null,
        season_number: entry.seasonNumber ?? null,
        item: entry.item ? stripTransientItem(entry.item) : null,
        updated_at: Math.round(entry.updatedAt),
      },
      { onConflict: 'user_id,id' }
    );
  } catch {
    // non-fatal
  }
}

export async function syncHistoryDelete(id: string): Promise<void> {
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_history').delete().eq('user_id', userId).eq('id', id);
  } catch {
    // non-fatal
  }
}

export async function syncHistoryClear(): Promise<void> {
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_history').delete().eq('user_id', userId);
  } catch {
    // non-fatal
  }
}

export async function syncDownloadUpsert(entry: DownloadEntry): Promise<void> {
  if (entry.downloadUrl.startsWith('blob:')) return;
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_downloads').upsert(
      {
        user_id: userId,
        id: entry.id,
        kind: entry.kind,
        title: entry.title,
        subtitle: entry.subtitle || '',
        cover: isTemporaryLocalUrl(entry.cover) ? '/covers/cover-fallback.svg' : entry.cover || '',
        filename: entry.filename,
        download_url: entry.downloadUrl,
        source: entry.source || 'local',
        item: entry.item ? stripTransientItem(entry.item) : null,
        downloaded_at: Math.round(entry.downloadedAt),
      },
      { onConflict: 'user_id,id' }
    );
  } catch {
    // non-fatal
  }
}

export async function syncDownloadDelete(id: string): Promise<void> {
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_downloads').delete().eq('user_id', userId).eq('id', id);
  } catch {
    // non-fatal
  }
}

export async function syncDownloadsClear(): Promise<void> {
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_downloads').delete().eq('user_id', userId);
  } catch {
    // non-fatal
  }
}

export async function syncPreferencesUpsert(prefs: CloudPreferences): Promise<void> {
  const userId = await getSignedInUserId();
  if (!userId) return;
  try {
    await supabase.from('user_preferences').upsert(
      {
        user_id: userId,
        profile_name: prefs.profileName,
        glass_finish: prefs.glassFinish,
        seek_bar_style: prefs.seekBarStyle,
        visualizer_style: prefs.visualizerStyle,
        lyric_style: prefs.lyricStyle,
        edge_glow_enabled: prefs.edgeGlowEnabled,
        startup_tab: prefs.startupTab,
        normalize_volume: prefs.normalizeVolume,
        audio_quality: prefs.audioQuality,
        verified_torrents_only: prefs.verifiedTorrentsOnly,
        updated_at: Math.round(prefs.updatedAt ?? Date.now()),
      },
      { onConflict: 'user_id' }
    );
  } catch {
    // non-fatal
  }
}

function mergeByTimestamp<T extends { id: string }>(
  remote: T[],
  local: T[],
  tsField: keyof T
): { merged: T[]; toPush: T[] } {
  const map = new Map<string, T>();
  const remoteMap = new Map<string, number>();

  for (const item of remote) {
    map.set(item.id, item);
    remoteMap.set(item.id, Number(item[tsField]) || 0);
  }

  const toPush: T[] = [];
  for (const item of local) {
    const prev = map.get(item.id);
    const localTs = Number(item[tsField]) || 0;
    const prevTs = prev ? Number(prev[tsField]) || 0 : -1;
    if (!prev || localTs > prevTs) {
      map.set(item.id, item);
      toPush.push(item);
    }
  }

  const merged = Array.from(map.values()).sort(
    (a, b) => (Number(b[tsField]) || 0) - (Number(a[tsField]) || 0)
  );
  return { merged, toPush };
}

export async function mergeAndSyncCloud(
  userId: string,
  local: LocalCloudSnapshot
): Promise<{
  playlists: UserPlaylist[];
  favorites: FavoriteEntry[];
  history: ActivityEntry[];
  downloads: DownloadEntry[];
  preferences: CloudPreferences;
}> {
  const [plRes, favRes, histRes, dlRes, prefRes] = await Promise.all([
    supabase
      .from('user_playlists')
      .select('id, name, description, tracks, created_at, updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(200),
    supabase
      .from('user_favorites')
      .select('id, kind, item, added_at')
      .eq('user_id', userId)
      .order('added_at', { ascending: false })
      .limit(500),
    supabase
      .from('user_history')
      .select(
        'id, kind, title, subtitle, cover, progress_seconds, duration_seconds, play_count, episode_number, season_number, item, updated_at'
      )
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(300),
    supabase
      .from('user_downloads')
      .select('id, kind, title, subtitle, cover, filename, download_url, source, item, downloaded_at')
      .eq('user_id', userId)
      .order('downloaded_at', { ascending: false })
      .limit(200),
    supabase
      .from('user_preferences')
      .select(
        'profile_name, glass_finish, seek_bar_style, visualizer_style, lyric_style, edge_glow_enabled, startup_tab, normalize_volume, audio_quality, verified_torrents_only, updated_at'
      )
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (plRes.error) throw new Error(plRes.error.message);
  if (favRes.error) throw new Error(favRes.error.message);
  if (histRes.error) throw new Error(histRes.error.message);
  if (dlRes.error) throw new Error(dlRes.error.message);
  if (prefRes.error) throw new Error(prefRes.error.message);

  const remotePlaylists: UserPlaylist[] = (plRes.data || []).map((row) => ({
    id: row.id,
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    tracks: Array.isArray(row.tracks) ? (row.tracks as Track[]) : [],
    createdAt: Number(row.created_at) || Date.now(),
    updatedAt: Number(row.updated_at) || Date.now(),
  }));

  const remoteFavorites: FavoriteEntry[] = (favRes.data || []).map((row) => ({
    id: row.id,
    kind: row.kind,
    item: row.item as Track | CinemaItem | GameItem,
    addedAt: Number(row.added_at) || Date.now(),
  }));

  const remoteHistory: ActivityEntry[] = (histRes.data || []).map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    subtitle: row.subtitle || '',
    cover: row.cover || '',
    progressSeconds: Number(row.progress_seconds) || 0,
    durationSeconds: Number(row.duration_seconds) || 0,
    playCount: Math.max(1, Number(row.play_count) || 1),
    ...(row.episode_number != null ? { episodeNumber: Number(row.episode_number) } : {}),
    ...(row.season_number != null ? { seasonNumber: Number(row.season_number) } : {}),
    ...(row.item ? { item: row.item as Track | CinemaItem | GameItem } : {}),
    updatedAt: Number(row.updated_at) || Date.now(),
  }));

  const remoteDownloads: DownloadEntry[] = (dlRes.data || []).map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    subtitle: row.subtitle || '',
    cover: row.cover || '',
    filename: row.filename,
    downloadUrl: row.download_url,
    source: row.source || 'local',
    ...(row.item ? { item: row.item as Track | CinemaItem | GameItem } : {}),
    downloadedAt: Number(row.downloaded_at) || Date.now(),
  }));

  const plMerge = mergeByTimestamp(remotePlaylists, local.playlists, 'updatedAt');
  const favMerge = mergeByTimestamp(remoteFavorites, local.favorites, 'addedAt');
  const histMerge = mergeByTimestamp(remoteHistory, local.history, 'updatedAt');
  const dlMerge = mergeByTimestamp(remoteDownloads, local.downloads, 'downloadedAt');

  // Persist merged remote items to local IndexedDB (Dexie)
  await Promise.all([
    plMerge.merged.length > 0 ? db.playlists.bulkPut(plMerge.merged).catch(() => {}) : Promise.resolve(),
    favMerge.merged.length > 0 ? db.favorites.bulkPut(favMerge.merged).catch(() => {}) : Promise.resolve(),
    histMerge.merged.length > 0 ? db.history.bulkPut(histMerge.merged).catch(() => {}) : Promise.resolve(),
    dlMerge.merged.length > 0 ? db.downloads.bulkPut(dlMerge.merged).catch(() => {}) : Promise.resolve(),
  ]);

  // Push local-only or newer local rows to Supabase
  const pushOps: Promise<unknown>[] = [];
  if (plMerge.toPush.length > 0) {
    pushOps.push(
      supabase.from('user_playlists').upsert(
        plMerge.toPush.map((p) => ({
          user_id: userId,
          id: p.id,
          name: p.name,
          description: p.description || '',
          tracks: p.tracks.map(stripTransientTrackFields),
          created_at: Math.round(p.createdAt),
          updated_at: Math.round(p.updatedAt),
        })),
        { onConflict: 'user_id,id' }
      ) as unknown as Promise<unknown>
    );
  }
  if (favMerge.toPush.length > 0) {
    pushOps.push(
      supabase.from('user_favorites').upsert(
        favMerge.toPush.map((f) => ({
          user_id: userId,
          id: f.id,
          kind: f.kind,
          item: stripTransientItem(f.item),
          added_at: Math.round(f.addedAt),
        })),
        { onConflict: 'user_id,id' }
      ) as unknown as Promise<unknown>
    );
  }
  const syncableHistPush = histMerge.toPush.filter(
    (h) => !isTemporaryLocalUrl(h.item && 'audioUrl' in h.item ? h.item.audioUrl : undefined)
  );
  if (syncableHistPush.length > 0) {
    pushOps.push(
      supabase.from('user_history').upsert(
        syncableHistPush.map((h) => ({
          user_id: userId,
          id: h.id,
          kind: h.kind,
          title: h.title,
          subtitle: h.subtitle || '',
          cover: isTemporaryLocalUrl(h.cover) ? '/covers/cover-fallback.svg' : h.cover || '',
          progress_seconds: Number.isFinite(h.progressSeconds) ? h.progressSeconds : 0,
          duration_seconds: Number.isFinite(h.durationSeconds) ? h.durationSeconds : 0,
          play_count: Math.max(1, Math.floor(h.playCount || 1)),
          episode_number: h.episodeNumber ?? null,
          season_number: h.seasonNumber ?? null,
          item: h.item ? stripTransientItem(h.item) : null,
          updated_at: Math.round(h.updatedAt),
        })),
        { onConflict: 'user_id,id' }
      ) as unknown as Promise<unknown>
    );
  }
  const syncableDlPush = dlMerge.toPush.filter((d) => !d.downloadUrl.startsWith('blob:'));
  if (syncableDlPush.length > 0) {
    pushOps.push(
      supabase.from('user_downloads').upsert(
        syncableDlPush.map((d) => ({
          user_id: userId,
          id: d.id,
          kind: d.kind,
          title: d.title,
          subtitle: d.subtitle || '',
          cover: isTemporaryLocalUrl(d.cover) ? '/covers/cover-fallback.svg' : d.cover || '',
          filename: d.filename,
          download_url: d.downloadUrl,
          source: d.source || 'local',
          item: d.item ? stripTransientItem(d.item) : null,
          downloaded_at: Math.round(d.downloadedAt),
        })),
        { onConflict: 'user_id,id' }
      ) as unknown as Promise<unknown>
    );
  }

  let resolvedPreferences = local.preferences;
  const remotePref = prefRes.data;
  const localPrefTs = local.preferences.updatedAt ?? 0;
  const remotePrefTs = remotePref ? Number(remotePref.updated_at) || 0 : -1;

  if (remotePref && remotePrefTs > localPrefTs) {
    resolvedPreferences = {
      profileName: remotePref.profile_name || 'SQUARE Studio',
      glassFinish: remotePref.glass_finish,
      seekBarStyle: remotePref.seek_bar_style,
      visualizerStyle: remotePref.visualizer_style,
      lyricStyle: remotePref.lyric_style,
      edgeGlowEnabled: Boolean(remotePref.edge_glow_enabled),
      startupTab: remotePref.startup_tab,
      normalizeVolume: Boolean(remotePref.normalize_volume),
      audioQuality: remotePref.audio_quality,
      verifiedTorrentsOnly: Boolean(remotePref.verified_torrents_only),
      updatedAt: remotePrefTs,
    };
  } else {
    pushOps.push(
      supabase.from('user_preferences').upsert(
        {
          user_id: userId,
          profile_name: local.preferences.profileName,
          glass_finish: local.preferences.glassFinish,
          seek_bar_style: local.preferences.seekBarStyle,
          visualizer_style: local.preferences.visualizerStyle,
          lyric_style: local.preferences.lyricStyle,
          edge_glow_enabled: local.preferences.edgeGlowEnabled,
          startup_tab: local.preferences.startupTab,
          normalize_volume: local.preferences.normalizeVolume,
          audio_quality: local.preferences.audioQuality,
          verified_torrents_only: local.preferences.verifiedTorrentsOnly,
          updated_at: Math.round(localPrefTs || Date.now()),
        },
        { onConflict: 'user_id' }
      ) as unknown as Promise<unknown>
    );
  }

  await Promise.allSettled(pushOps);

  return {
    playlists: plMerge.merged,
    favorites: favMerge.merged,
    history: histMerge.merged,
    downloads: dlMerge.merged,
    preferences: resolvedPreferences,
  };
}
