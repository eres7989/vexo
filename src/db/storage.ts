import Dexie, { type Table } from 'dexie';
import type {
  ActivityEntry,
  CinemaItem,
  DownloadEntry,
  GameItem,
  Track,
  UserPlaylist,
} from '../types/media';

export interface FavoriteEntry {
  id: string;
  kind: 'music' | 'movie' | 'anime' | 'game';
  item: Track | CinemaItem | GameItem;
  addedAt: number;
}

export interface OfflineBlobEntry {
  id: string;
  kind: 'music' | 'movie' | 'anime' | 'game';
  filename: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  savedAt: number;
}

class SquareDatabase extends Dexie {
  favorites!: Table<FavoriteEntry, string>;
  history!: Table<ActivityEntry, string>;
  playlists!: Table<UserPlaylist, string>;
  downloads!: Table<DownloadEntry, string>;
  offlineBlobs!: Table<OfflineBlobEntry, string>;

  constructor() {
    super('square_liquid_glass_db');
    this.version(1).stores({
      favorites: 'id, kind, addedAt',
      history: 'id, kind, updatedAt',
    });
    this.version(2).stores({
      favorites: 'id, kind, addedAt',
      history: 'id, kind, updatedAt',
      playlists: 'id, updatedAt',
    });
    this.version(3).stores({
      favorites: 'id, kind, addedAt',
      history: 'id, kind, updatedAt',
      playlists: 'id, updatedAt',
      downloads: 'id, kind, downloadedAt',
    });
    this.version(4).stores({
      favorites: 'id, kind, addedAt',
      history: 'id, kind, updatedAt',
      playlists: 'id, updatedAt',
      downloads: 'id, kind, downloadedAt',
      offlineBlobs: 'id, kind, savedAt',
    });
  }
}

export const db = new SquareDatabase();
