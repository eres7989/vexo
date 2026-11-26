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

class SquareDatabase extends Dexie {
  favorites!: Table<FavoriteEntry, string>;
  history!: Table<ActivityEntry, string>;
  playlists!: Table<UserPlaylist, string>;
  downloads!: Table<DownloadEntry, string>;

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
  }
}

export const db = new SquareDatabase();
