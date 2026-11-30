import { create } from 'zustand';
import type { CinemaItem } from '../types/media';
import { useAppStore } from './useAppStore';

export interface PartyMember {
  id: string;
  name: string;
  isHost: boolean;
}

export interface PartyChatMessage {
  id: string;
  senderName: string;
  isHost?: boolean;
  text: string;
  sentAt: number;
  system?: boolean;
}

export interface FloatingReaction {
  id: string;
  emoji: string;
  senderName: string;
  leftPct: number;
}

export interface PartyPlaybackSync {
  isPlaying: boolean;
  currentTime: number;
  updatedAt: number;
  nonce: number;
}

interface RoomSnapshot {
  code: string;
  hostId: string;
  openControl: boolean;
  media: {
    item: CinemaItem;
    seasonNumber: number;
    episodeNumber: number;
  };
  playback: {
    isPlaying: boolean;
    currentTime: number;
    updatedAt: number;
  };
  members: PartyMember[];
}

interface WatchPartyState {
  roomCode: string | null;
  myId: string | null;
  isHost: boolean;
  openControl: boolean;
  members: PartyMember[];
  messages: PartyChatMessage[];
  reactions: FloatingReaction[];
  latestSync: PartyPlaybackSync | null;
  connecting: boolean;
  error: string | null;
  drawerOpen: boolean;
  joinModalOpen: boolean;

  setDrawerOpen: (open: boolean) => void;
  setJoinModalOpen: (open: boolean) => void;
  clearError: () => void;
  createParty: (
    item: CinemaItem,
    seasonNumber: number,
    episodeNumber: number,
    currentTime?: number,
    isPlaying?: boolean,
    displayName?: string
  ) => void;
  joinParty: (code: string, displayName?: string) => void;
  leaveParty: () => void;
  sendSync: (
    action: 'play' | 'pause' | 'seek' | 'heartbeat',
    currentTime: number,
    isPlaying: boolean
  ) => void;
  sendMediaChange: (item: CinemaItem, seasonNumber: number, episodeNumber: number) => void;
  sendChat: (text: string) => void;
  sendReaction: (emoji: string) => void;
  toggleOpenControl: () => void;
}

let activeSocket: WebSocket | null = null;
let syncNonce = 0;

function getDefaultDisplayName(explicit?: string): string {
  const clean = explicit?.trim();
  if (clean) return clean.slice(0, 24);
  const auth = useAppStore.getState().cloudUser;
  if (auth?.email) {
    return auth.email.split('@')[0].slice(0, 24) || 'Watcher';
  }
  return `Guest-${Math.floor(100 + Math.random() * 900)}`;
}

function getWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/party`;
}

function closeSocketOnly(): void {
  if (activeSocket) {
    try {
      activeSocket.onclose = null;
      activeSocket.close();
    } catch {
      // ignore
    }
    activeSocket = null;
  }
}

export const useWatchPartyStore = create<WatchPartyState>((set, get) => {
  const connectAndSend = (initialPayload: Record<string, unknown>) => {
    closeSocketOnly();
    set({ connecting: true, error: null });

    const ws = new WebSocket(getWsUrl());
    activeSocket = ws;

    ws.onopen = () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(initialPayload));
      }
    };

    ws.onmessage = (event) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(String(event.data || '{}')) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(data.type || '');

      if (type === 'error') {
        set({
          connecting: false,
          error: String(data.message || 'Watch Party error'),
        });
        return;
      }

      if (type === 'joined') {
        const room = data.room as RoomSnapshot;
        const memberId = String(data.memberId || '');
        const isHost = room.hostId === memberId;

        set({
          connecting: false,
          error: null,
          roomCode: room.code,
          myId: memberId,
          isHost,
          openControl: room.openControl,
          members: room.members,
          drawerOpen: true,
          joinModalOpen: false,
          messages: [
            {
              id: `sys-${Date.now()}`,
              senderName: 'System',
              text: isHost
                ? `Party ${room.code} created! Share the invite link with friends.`
                : `Joined party ${room.code}.`,
              sentAt: Date.now(),
              system: true,
            },
          ],
          latestSync: {
            isPlaying: room.playback.isPlaying,
            currentTime: room.playback.currentTime,
            updatedAt: room.playback.updatedAt,
            nonce: ++syncNonce,
          },
        });

        // If joining a friend's party, open the room's movie/episode in CinemaPlayerModal
        if (!isHost && room.media?.item) {
          const cur = useAppStore.getState();
          const sameMedia =
            cur.activeCinema?.id === room.media.item.id &&
            cur.activeSeasonNumber === room.media.seasonNumber &&
            cur.activeEpisodeNumber === room.media.episodeNumber;
          if (!sameMedia) {
            cur.openCinema(room.media.item, room.media.episodeNumber, room.media.seasonNumber);
          }
        }
        return;
      }

      if (type === 'room_state') {
        const room = data.room as RoomSnapshot;
        const myId = get().myId;
        const sysMsg = typeof data.systemMessage === 'string' ? data.systemMessage : '';
        set((state) => ({
          isHost: Boolean(myId && room.hostId === myId),
          openControl: room.openControl,
          members: room.members,
          messages: sysMsg
            ? [
                ...state.messages.slice(-79),
                {
                  id: `sys-${Date.now()}-${Math.random()}`,
                  senderName: 'System',
                  text: sysMsg,
                  sentAt: Date.now(),
                  system: true,
                },
              ]
            : state.messages,
        }));
        return;
      }

      if (type === 'sync') {
        const playback = data.playback as RoomSnapshot['playback'];
        const media = data.media as RoomSnapshot['media'] | undefined;
        if (media?.item) {
          useAppStore
            .getState()
            .openCinema(media.item, media.episodeNumber, media.seasonNumber);
        }
        if (playback) {
          set({
            latestSync: {
              isPlaying: Boolean(playback.isPlaying),
              currentTime: Number(playback.currentTime) || 0,
              updatedAt: Number(playback.updatedAt) || Date.now(),
              nonce: ++syncNonce,
            },
          });
        }
        return;
      }

      if (type === 'chat') {
        const msg: PartyChatMessage = {
          id: String(data.id || Date.now()),
          senderName: String(data.senderName || 'Watcher'),
          isHost: Boolean(data.isHost),
          text: String(data.text || ''),
          sentAt: Number(data.sentAt) || Date.now(),
        };
        set((state) => ({
          messages: [...state.messages.slice(-79), msg],
        }));
        return;
      }

      if (type === 'react') {
        const id = String(data.id || Date.now());
        const reaction: FloatingReaction = {
          id,
          emoji: String(data.emoji || '🔥'),
          senderName: String(data.senderName || 'Watcher'),
          leftPct: 12 + Math.floor(Math.random() * 76),
        };
        set((state) => ({
          reactions: [...state.reactions.slice(-14), reaction],
        }));
        window.setTimeout(() => {
          set((state) => ({
            reactions: state.reactions.filter((r) => r.id !== id),
          }));
        }, 2600);
      }
    };

    ws.onerror = () => {
      set({
        connecting: false,
        error: 'Could not connect to Watch Party server.',
      });
    };

    ws.onclose = () => {
      if (activeSocket === ws) {
        activeSocket = null;
        set({
          connecting: false,
          roomCode: null,
          myId: null,
          isHost: false,
          members: [],
        });
      }
    };
  };

  return {
    roomCode: null,
    myId: null,
    isHost: false,
    openControl: false,
    members: [],
    messages: [],
    reactions: [],
    latestSync: null,
    connecting: false,
    error: null,
    drawerOpen: false,
    joinModalOpen: false,

    setDrawerOpen: (open) => set({ drawerOpen: open }),
    setJoinModalOpen: (open) => set({ joinModalOpen: open, error: null }),
    clearError: () => set({ error: null }),

    createParty: (item, seasonNumber, episodeNumber, currentTime = 0, isPlaying = false, displayName) => {
      connectAndSend({
        type: 'create',
        item,
        seasonNumber,
        episodeNumber,
        currentTime,
        isPlaying,
        name: getDefaultDisplayName(displayName),
      });
    },

    joinParty: (code, displayName) => {
      const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!clean) {
        set({ error: 'Enter a valid 6-character room code.' });
        return;
      }
      connectAndSend({
        type: 'join',
        code: clean,
        name: getDefaultDisplayName(displayName),
      });
    },

    leaveParty: () => {
      if (activeSocket?.readyState === WebSocket.OPEN) {
        activeSocket.send(JSON.stringify({ type: 'leave' }));
      }
      closeSocketOnly();
      set({
        roomCode: null,
        myId: null,
        isHost: false,
        openControl: false,
        members: [],
        messages: [],
        reactions: [],
        latestSync: null,
        drawerOpen: false,
        error: null,
      });
    },

    sendSync: (action, currentTime, isPlaying) => {
      if (activeSocket?.readyState !== WebSocket.OPEN || !get().roomCode) return;
      activeSocket.send(
        JSON.stringify({
          type: 'sync',
          action,
          currentTime,
          isPlaying,
        })
      );
    },

    sendMediaChange: (item, seasonNumber, episodeNumber) => {
      if (activeSocket?.readyState !== WebSocket.OPEN || !get().roomCode) return;
      activeSocket.send(
        JSON.stringify({
          type: 'sync',
          action: 'media',
          item,
          seasonNumber,
          episodeNumber,
          currentTime: 0,
          isPlaying: true,
        })
      );
    },

    sendChat: (text) => {
      const clean = text.trim();
      if (!clean || activeSocket?.readyState !== WebSocket.OPEN) return;
      activeSocket.send(JSON.stringify({ type: 'chat', text: clean }));
    },

    sendReaction: (emoji) => {
      if (activeSocket?.readyState !== WebSocket.OPEN) return;
      activeSocket.send(JSON.stringify({ type: 'react', emoji }));
    },

    toggleOpenControl: () => {
      if (activeSocket?.readyState !== WebSocket.OPEN || !get().isHost) return;
      activeSocket.send(
        JSON.stringify({
          type: 'toggle_control',
          openControl: !get().openControl,
        })
      );
    },
  };
});
