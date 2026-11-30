import crypto from 'node:crypto';
import type http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { CinemaItem } from '../src/types/media.js';

interface PartyMember {
  id: string;
  name: string;
  isHost: boolean;
  ws: WebSocket;
  lastChatAt: number;
  lastReactAt: number;
}

interface PartyMediaState {
  item: CinemaItem;
  seasonNumber: number;
  episodeNumber: number;
}

interface PartyPlaybackState {
  isPlaying: boolean;
  currentTime: number;
  updatedAt: number;
}

interface PartyRoom {
  code: string;
  hostId: string;
  openControl: boolean;
  media: PartyMediaState;
  playback: PartyPlaybackState;
  members: Map<string, PartyMember>;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
}

const MAX_ROOMS = 200;
const MAX_MEMBERS_PER_ROOM = 30;
const EMPTY_ROOM_TTL_MS = 60_000;
const ALLOWED_REACTIONS = new Set(['🔥', '😂', '😱', '❤️', '👏', '😭', '🎉']);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const rooms = new Map<string, PartyRoom>();
const socketRoomMap = new Map<WebSocket, { code: string; memberId: string }>();

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 16; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function sanitizeName(raw: unknown): string {
  const clean = String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 24);
  return clean || 'Guest';
}

function sanitizeChat(raw: unknown): string {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 300);
}

function sanitizeMediaItem(raw: unknown): CinemaItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id || '').trim().slice(0, 120);
  const title = String(obj.title || '').trim().slice(0, 200);
  if (!id || !title) return null;
  return {
    ...(obj as unknown as CinemaItem),
    id,
    title,
  };
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function serializeRoom(room: PartyRoom) {
  return {
    code: room.code,
    hostId: room.hostId,
    openControl: room.openControl,
    media: room.media,
    playback: room.playback,
    members: Array.from(room.members.values()).map((m) => ({
      id: m.id,
      name: m.name,
      isHost: m.isHost,
    })),
  };
}

function broadcastRoom(room: PartyRoom, payload: unknown, exceptMemberId?: string): void {
  const raw = JSON.stringify(payload);
  for (const member of room.members.values()) {
    if (exceptMemberId && member.id === exceptMemberId) continue;
    if (member.ws.readyState === WebSocket.OPEN) {
      member.ws.send(raw);
    }
  }
}

function removeMemberFromCurrentRoom(ws: WebSocket): void {
  const ref = socketRoomMap.get(ws);
  if (!ref) return;
  socketRoomMap.delete(ws);

  const room = rooms.get(ref.code);
  if (!room) return;
  const leaving = room.members.get(ref.memberId);
  room.members.delete(ref.memberId);

  if (room.members.size === 0) {
    if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
    room.cleanupTimer = setTimeout(() => {
      const latest = rooms.get(room.code);
      if (latest && latest.members.size === 0) {
        rooms.delete(room.code);
      }
    }, EMPTY_ROOM_TTL_MS);
    return;
  }

  if (room.hostId === ref.memberId) {
    const nextHost = room.members.values().next().value as PartyMember | undefined;
    if (nextHost) {
      nextHost.isHost = true;
      room.hostId = nextHost.id;
    }
  }

  broadcastRoom(room, {
    type: 'room_state',
    room: serializeRoom(room),
    systemMessage: leaving ? `${leaving.name} left the party` : undefined,
  });
}

export function attachWatchPartyServer(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws/party', maxPayload: 64 * 1024 });

  wss.on('connection', (ws) => {
    ws.on('message', (rawBuf) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawBuf.toString('utf8')) as Record<string, unknown>;
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid message format' });
        return;
      }

      const type = String(msg.type || '');

      if (type === 'create') {
        removeMemberFromCurrentRoom(ws);
        if (rooms.size >= MAX_ROOMS) {
          sendJson(ws, { type: 'error', message: 'Too many active watch parties. Try again shortly.' });
          return;
        }
        const item = sanitizeMediaItem(msg.item);
        if (!item) {
          sendJson(ws, { type: 'error', message: 'Invalid media item for Watch Party' });
          return;
        }

        const code = generateRoomCode();
        const memberId = crypto.randomUUID();
        const name = sanitizeName(msg.name);
        const seasonNumber = Math.max(1, Number(msg.seasonNumber) || 1);
        const episodeNumber = Math.max(1, Number(msg.episodeNumber) || 1);
        const currentTime = Math.max(0, Number(msg.currentTime) || 0);
        const isPlaying = Boolean(msg.isPlaying);

        const room: PartyRoom = {
          code,
          hostId: memberId,
          openControl: false,
          media: { item, seasonNumber, episodeNumber },
          playback: { isPlaying, currentTime, updatedAt: Date.now() },
          members: new Map([
            [memberId, { id: memberId, name, isHost: true, ws, lastChatAt: 0, lastReactAt: 0 }],
          ]),
          cleanupTimer: null,
        };
        rooms.set(code, room);
        socketRoomMap.set(ws, { code, memberId });

        sendJson(ws, {
          type: 'joined',
          memberId,
          room: serializeRoom(room),
        });
        return;
      }

      if (type === 'join') {
        removeMemberFromCurrentRoom(ws);
        const code = String(msg.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'error', message: `Watch Party "${code || '?'}" not found or expired.` });
          return;
        }
        if (room.members.size >= MAX_MEMBERS_PER_ROOM) {
          sendJson(ws, { type: 'error', message: 'This Watch Party is full.' });
          return;
        }
        if (room.cleanupTimer) {
          clearTimeout(room.cleanupTimer);
          room.cleanupTimer = null;
        }

        const memberId = crypto.randomUUID();
        const name = sanitizeName(msg.name);
        const isHost = room.members.size === 0;
        if (isHost) room.hostId = memberId;

        room.members.set(memberId, {
          id: memberId,
          name,
          isHost,
          ws,
          lastChatAt: 0,
          lastReactAt: 0,
        });
        socketRoomMap.set(ws, { code, memberId });

        sendJson(ws, {
          type: 'joined',
          memberId,
          room: serializeRoom(room),
        });
        broadcastRoom(
          room,
          {
            type: 'room_state',
            room: serializeRoom(room),
            systemMessage: `${name} joined the party`,
          },
          memberId,
        );
        return;
      }

      const ref = socketRoomMap.get(ws);
      if (!ref) {
        sendJson(ws, { type: 'error', message: 'Not connected to a Watch Party room.' });
        return;
      }
      const room = rooms.get(ref.code);
      const member = room?.members.get(ref.memberId);
      if (!room || !member) return;

      if (type === 'leave') {
        removeMemberFromCurrentRoom(ws);
        return;
      }

      if (type === 'toggle_control') {
        if (!member.isHost) return;
        room.openControl = Boolean(msg.openControl);
        broadcastRoom(room, {
          type: 'room_state',
          room: serializeRoom(room),
          systemMessage: room.openControl
            ? `${member.name} enabled playback control for everyone`
            : `${member.name} switched to host-only playback control`,
        });
        return;
      }

      if (type === 'sync') {
        if (!member.isHost && !room.openControl) return;
        const action = String(msg.action || 'heartbeat');
        const currentTime = Math.max(0, Number(msg.currentTime) || 0);
        const isPlaying = Boolean(msg.isPlaying);

        room.playback = {
          isPlaying,
          currentTime,
          updatedAt: Date.now(),
        };

        if (action === 'media') {
          const item = sanitizeMediaItem(msg.item);
          if (item) {
            room.media = {
              item,
              seasonNumber: Math.max(1, Number(msg.seasonNumber) || 1),
              episodeNumber: Math.max(1, Number(msg.episodeNumber) || 1),
            };
          }
        }

        broadcastRoom(
          room,
          {
            type: 'sync',
            action,
            senderId: member.id,
            senderName: member.name,
            playback: room.playback,
            media: action === 'media' ? room.media : undefined,
          },
          member.id,
        );
        return;
      }

      if (type === 'chat') {
        const now = Date.now();
        if (now - member.lastChatAt < 400) return;
        const text = sanitizeChat(msg.text);
        if (!text) return;
        member.lastChatAt = now;
        broadcastRoom(room, {
          type: 'chat',
          id: crypto.randomUUID(),
          senderId: member.id,
          senderName: member.name,
          isHost: member.isHost,
          text,
          sentAt: now,
        });
        return;
      }

      if (type === 'react') {
        const now = Date.now();
        if (now - member.lastReactAt < 250) return;
        const emoji = String(msg.emoji || '');
        if (!ALLOWED_REACTIONS.has(emoji)) return;
        member.lastReactAt = now;
        broadcastRoom(room, {
          type: 'react',
          id: crypto.randomUUID(),
          senderName: member.name,
          emoji,
        });
      }
    });

    ws.on('close', () => {
      removeMemberFromCurrentRoom(ws);
    });
  });

  return wss;
}
