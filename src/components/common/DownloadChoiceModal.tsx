import React, { useState } from 'react';
import { Check, Cloud, HardDrive, Loader2, X } from 'lucide-react';
import type { CinemaItem, GameItem, MediaKind, Track } from '../../types/media';
import { saveMediaOffline, uploadMediaToAnonDrop } from '../../lib/offlineStorage';
import { useAppStore } from '../../store/useAppStore';

export interface DownloadChoiceTarget {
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

interface DownloadChoiceModalProps {
  target: DownloadChoiceTarget | null;
  onClose: () => void;
}

export const DownloadChoiceModal: React.FC<DownloadChoiceModalProps> = ({ target, onClose }) => {
  const [busyMode, setBusyMode] = useState<'local' | 'cloud' | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [cloudUrl, setCloudUrl] = useState<string | null>(null);

  if (!target) return null;

  const handleLocalOffline = async () => {
    setBusyMode('local');
    setStatusMsg(null);
    try {
      const { sizeBytes } = await saveMediaOffline(target, true);
      await useAppStore.getState().recordDownload({
        id: target.id,
        kind: target.kind,
        title: target.title,
        subtitle: `${target.subtitle} • Offline (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB)`,
        cover: target.cover,
        filename: target.filename,
        downloadUrl: target.downloadUrl,
        source: 'offline',
        item: target.item,
      });
      setStatusMsg({
        ok: true,
        text: 'Saved to device & in-app offline storage (Library → Downloads). Works with zero internet!',
      });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save offline.',
      });
    } finally {
      setBusyMode(null);
    }
  };

  const handleCloudAnonDrop = async () => {
    setBusyMode('cloud');
    setStatusMsg(null);
    try {
      const uploaded = await uploadMediaToAnonDrop(target);
      setCloudUrl(uploaded.url);
      await useAppStore.getState().recordDownload({
        id: `${target.id}-cloud`,
        kind: target.kind,
        title: target.title,
        subtitle: `${target.subtitle} • Cloud (AnonDrop)`,
        cover: target.cover,
        filename: target.filename,
        downloadUrl: uploaded.url,
        source: 'anondrop-cloud',
        item: target.item,
      });
      setStatusMsg({
        ok: true,
        text: 'Uploaded to AnonDrop cloud & saved to Library → Downloads.',
      });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Cloud upload failed.',
      });
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[150] bg-[#09090d]/90 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Choose Download Destination"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyMode) onClose();
      }}
    >
      <div className="liquid-glass-strong rounded-3xl w-full max-w-md p-6 space-y-5 border border-white/20 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-black uppercase tracking-wider text-white">
              Download Options
            </h3>
            <p className="text-xs text-white/60 truncate mt-0.5">{target.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyMode)}
            aria-label="Close download options"
            className="liquid-pill w-8 h-8 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <button
            type="button"
            disabled={Boolean(busyMode)}
            onClick={() => void handleLocalOffline()}
            className="w-full text-left rounded-2xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] p-4 flex items-center gap-3.5 transition cursor-pointer disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-full bg-emerald-400/20 text-emerald-300 flex items-center justify-center shrink-0">
              {busyMode === 'local' ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <HardDrive className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-white">Save Locally (Offline)</p>
              <p className="text-xs text-white/60">
                Saves to device & in-app offline storage. Plays with zero internet.
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={Boolean(busyMode)}
            onClick={() => void handleCloudAnonDrop()}
            className="w-full text-left rounded-2xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] p-4 flex items-center gap-3.5 transition cursor-pointer disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-full bg-sky-400/20 text-sky-300 flex items-center justify-center shrink-0">
              {busyMode === 'cloud' ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Cloud className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-white">Save to Cloud (AnonDrop)</p>
              <p className="text-xs text-white/60">
                Uploads to your AnonDrop key & saves link in Library → Downloads.
              </p>
            </div>
          </button>
        </div>

        {statusMsg && (
          <div
            className={`rounded-2xl px-3.5 py-2.5 text-xs flex items-start gap-2 ${
              statusMsg.ok
                ? 'bg-emerald-500/15 border border-emerald-400/30 text-emerald-200'
                : 'bg-rose-500/15 border border-rose-400/30 text-rose-200'
            }`}
          >
            {statusMsg.ok && <Check className="w-4 h-4 shrink-0 mt-0.5" />}
            <div className="space-y-1 min-w-0">
              <p>{statusMsg.text}</p>
              {cloudUrl && (
                <a
                  href={cloudUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold text-white break-all block"
                >
                  {cloudUrl}
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
