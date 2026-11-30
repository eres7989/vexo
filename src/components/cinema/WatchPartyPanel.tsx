import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Loader2,
  LogOut,
  Send,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { useWatchPartyStore } from '../../store/useWatchPartyStore';

const REACTION_EMOJIS = ['🔥', '😂', '😱', '❤️', '👏'];

export const WatchPartyFloatingReactions: React.FC = () => {
  const reactions = useWatchPartyStore((s) => s.reactions);
  if (reactions.length === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      {reactions.map((r) => (
        <div
          key={r.id}
          style={{ left: `${r.leftPct}%` }}
          className="absolute bottom-6 -translate-x-1/2 flex flex-col items-center animate-bounce"
        >
          <span className="text-3xl drop-shadow-[0_4px_10px_rgba(0,0,0,0.8)]">{r.emoji}</span>
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-black/70 text-white/85 whitespace-nowrap">
            {r.senderName}
          </span>
        </div>
      ))}
    </div>
  );
};

export const WatchPartyPanel: React.FC<{ hasDirectVideo: boolean }> = ({ hasDirectVideo }) => {
  const {
    roomCode,
    isHost,
    openControl,
    members,
    messages,
    drawerOpen,
    setDrawerOpen,
    leaveParty,
    sendChat,
    sendReaction,
    toggleOpenControl,
  } = useWatchPartyStore();

  const [chatInput, setChatInput] = useState('');
  const [copied, setCopied] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  if (!roomCode || !drawerOpen) return null;

  const inviteUrl = `${window.location.origin}/?party=${roomCode}#/cinema`;

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    sendChat(chatInput);
    setChatInput('');
  };

  return (
    <div className="liquid-glass-strong rounded-[24px] border border-white/20 p-4 flex flex-col gap-3 max-h-[520px] min-h-[360px]">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-full bg-emerald-400/20 text-emerald-300 flex items-center justify-center shrink-0">
            <Users className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-black uppercase tracking-wider text-white">
                Party {roomCode}
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-400/20 text-emerald-300">
                {members.length} live
              </span>
            </div>
            <p className="text-[11px] text-white/55 truncate">
              {hasDirectVideo
                ? 'Auto playback sync active'
                : 'Chat & episode sync active'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyInvite()}
            title="Copy invite link"
            className="liquid-pill px-2.5 py-1.5 text-[11px] font-semibold text-white flex items-center gap-1 cursor-pointer hover:bg-white/20"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Invite'}</span>
          </button>
          <button
            type="button"
            onClick={leaveParty}
            title="Leave Watch Party"
            aria-label="Leave Watch Party"
            className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-rose-300 hover:bg-rose-500/20 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Minimize Watch Party"
            className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Control mode + Members */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {members.map((m) => (
            <span
              key={m.id}
              className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-white/85"
            >
              {m.isHost && <Crown className="w-3 h-3 text-amber-300" />}
              <span className="truncate max-w-[90px]">{m.name}</span>
            </span>
          ))}
        </div>

        {isHost && (
          <button
            type="button"
            onClick={toggleOpenControl}
            className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-white/85 flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Shield className="w-3 h-3 text-sky-300" />
            <span>{openControl ? 'Control: Everyone' : 'Control: Host Only'}</span>
          </button>
        )}
      </div>

      {/* Chat Messages */}
      <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-[160px]">
        {messages.map((m) =>
          m.system ? (
            <p key={m.id} className="text-[11px] text-center text-white/50 py-0.5">
              {m.text}
            </p>
          ) : (
            <div key={m.id} className="text-xs leading-relaxed break-words">
              <span className="font-bold text-emerald-300 mr-1.5">
                {m.isHost ? '👑 ' : ''}
                {m.senderName}:
              </span>
              <span className="text-white/90">{m.text}</span>
            </div>
          )
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Quick Reactions */}
      <div className="flex items-center justify-between gap-1 pt-1">
        {REACTION_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => sendReaction(emoji)}
            className="flex-1 py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.16] text-base transition cursor-pointer"
          >
            {emoji}
          </button>
        ))}
      </div>

      {/* Chat Input */}
      <form onSubmit={handleSend} className="flex items-center gap-2">
        <input
          type="text"
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder="Say something..."
          maxLength={300}
          className="flex-1 min-w-0 rounded-full bg-white/10 border border-white/15 px-3.5 py-2 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-emerald-400/50"
        />
        <button
          type="submit"
          aria-label="Send message"
          className="w-9 h-9 rounded-full bg-emerald-400 text-black flex items-center justify-center hover:bg-emerald-300 transition cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};

export const JoinWatchPartyModal: React.FC = () => {
  const { joinModalOpen, setJoinModalOpen, joinParty, connecting, error } = useWatchPartyStore();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');

  if (!joinModalOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    joinParty(code, name);
  };

  return (
    <div
      className="fixed inset-0 z-[150] bg-[#09090d]/90 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Join Watch Party"
      onClick={(e) => {
        if (e.target === e.currentTarget && !connecting) setJoinModalOpen(false);
      }}
    >
      <div className="liquid-glass-strong rounded-3xl w-full max-w-sm p-6 space-y-4 border border-white/20 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-300" />
            <h3 className="text-base font-black uppercase tracking-wider text-white">
              Join Watch Party
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setJoinModalOpen(false)}
            aria-label="Close Join Watch Party"
            className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/75 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-white/60 mb-1">
              Room Code
            </label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. A7K9M2"
              maxLength={8}
              required
              className="w-full rounded-2xl bg-white/10 border border-white/15 px-3.5 py-2.5 text-sm font-bold tracking-widest text-white uppercase placeholder:text-white/35 focus:outline-none focus:border-emerald-400/60"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-white/60 mb-1">
              Your Name (optional)
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Guest"
              maxLength={24}
              className="w-full rounded-2xl bg-white/10 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-emerald-400/60"
            />
          </div>

          {error && (
            <p className="text-xs text-rose-300 bg-rose-500/15 border border-rose-400/30 rounded-xl px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={connecting}
            className="w-full py-2.5 rounded-2xl bg-emerald-400 hover:bg-emerald-300 text-black font-bold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
          >
            {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
            <span>{connecting ? 'Joining...' : 'Join Party'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
