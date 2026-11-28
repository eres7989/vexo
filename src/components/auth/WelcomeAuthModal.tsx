import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2, Lock, User, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

const DISMISS_KEY = 'vexo_auth_prompt_dismissed';

function toAuthEmail(rawUsername: string): string {
  const clean = rawUsername.trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  const safeUser = clean.replace(/[^a-z0-9._-]/g, '');
  return safeUser ? `${safeUser}@vexo.app` : '';
}

export const WelcomeAuthModal: React.FC = () => {
  const { cloudUser, signInWithCloud, signUpWithCloud, setProfileName } = useAppStore();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'signup' | 'signin'>('signup');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (cloudUser) {
      setOpen(false);
      return;
    }
    try {
      const dismissed = localStorage.getItem(DISMISS_KEY) === '1';
      if (!dismissed) {
        const timer = window.setTimeout(() => setOpen(true), 450);
        return () => window.clearTimeout(timer);
      }
    } catch {
      setOpen(true);
    }
  }, [cloudUser]);

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore
    }
    setOpen(false);
  };

  if (!open || cloudUser) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawUser = username.trim();
    const email = toAuthEmail(rawUser);
    if (!email || password.length < 6) {
      setNotice({ ok: false, text: 'Enter a username and a password (6+ characters).' });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      if (mode === 'signin') {
        const res = await signInWithCloud(email, password);
        if (res.ok) {
          if (!rawUser.includes('@')) setProfileName(rawUser);
          dismiss();
        } else {
          setNotice({ ok: false, text: res.error || 'Invalid username or password.' });
        }
      } else {
        const res = await signUpWithCloud(email, password);
        if (res.ok) {
          if (!rawUser.includes('@')) setProfileName(rawUser);
          if (res.needsEmailConfirm) {
            setNotice({
              ok: true,
              text: 'Account created! Note: disable "Confirm email" in Supabase Auth settings for instant username-only sign-in.',
            });
          } else {
            dismiss();
          }
        } else {
          setNotice({ ok: false, text: res.error || 'Could not create account.' });
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[140] bg-[#09090d]/85 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Account Sign Up"
    >
      <div className="liquid-glass-strong rounded-3xl w-full max-w-sm p-6 space-y-5 border border-white/20 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-black uppercase tracking-wider text-white">
              {mode === 'signup' ? 'Create Account' : 'Welcome Back'}
            </h2>
            <p className="text-xs text-white/60 mt-0.5">
              Save your watch history, playlists, favorites &amp; downloads across devices.
            </p>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Continue as guest"
            className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/75 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-full bg-white/10">
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setNotice(null);
            }}
            className={`py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
              mode === 'signup' ? 'bg-white text-black' : 'text-white/75 hover:text-white'
            }`}
          >
            Sign Up
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setNotice(null);
            }}
            className={`py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
              mode === 'signin' ? 'bg-white text-black' : 'text-white/75 hover:text-white'
            }`}
          >
            Sign In
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="relative">
            <User className="w-4 h-4 text-white/45 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username"
              autoComplete="username"
              required
              className="w-full rounded-full bg-white/10 border border-white/15 pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-white/45 focus:outline-none focus:border-white/40"
            />
          </div>

          <div className="relative">
            <Lock className="w-4 h-4 text-white/45 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password (6+ chars)"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              minLength={6}
              required
              className="w-full rounded-full bg-white/10 border border-white/15 pl-10 pr-10 py-2.5 text-sm text-white placeholder:text-white/45 focus:outline-none focus:border-white/40"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-white/55 hover:text-white cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          {notice && (
            <p
              className={`text-xs rounded-2xl px-3 py-2 ${
                notice.ok
                  ? 'bg-emerald-500/15 border border-emerald-400/30 text-emerald-200'
                  : 'bg-rose-500/15 border border-rose-400/30 text-rose-200'
              }`}
            >
              {notice.text}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full bg-white hover:bg-white/90 text-black font-black py-2.5 rounded-full text-xs uppercase tracking-wider inline-flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === 'signup' ? 'Create Account & Sync' : 'Sign In & Sync'}
          </button>
        </form>

        <button
          type="button"
          onClick={dismiss}
          className="w-full text-center text-xs text-white/55 hover:text-white/85 transition cursor-pointer"
        >
          Continue as Guest
        </button>
      </div>
    </div>
  );
};
