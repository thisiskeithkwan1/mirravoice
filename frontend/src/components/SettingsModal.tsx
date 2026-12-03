import React, { useState } from 'react';
import { X, KeyRound, Server, Shield, Check } from 'lucide-react';
import { StudioSettings } from '../types';

interface SettingsModalProps {
  isOpen: boolean;
  settings: StudioSettings;
  onSave: (next: StudioSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  settings,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<StudioSettings>(settings);
  const [saved, setSaved] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    setSaved(true);
    setTimeout(() => {
      setSaved(false);
      onClose();
    }, 600);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div className="relative w-full max-w-md rounded-3xl border border-white/15 bg-[#13151B] p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="absolute right-4 top-4 rounded-full p-2 text-slate-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="text-lg font-semibold text-white">Studio Engine Settings</h2>
        <p className="mt-1 text-xs text-slate-400">
          Works out of the box with Studio Demo + Local Acoustic Analysis. Connect your FastAPI backend or paste API keys below for live Gemini + ElevenLabs Instant Voice Cloning.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <Server className="h-3.5 w-3.5 text-amber-400" />
              FastAPI Backend URL (Optional)
            </label>
            <input
              type="url"
              placeholder="http://localhost:8000"
              value={draft.backendUrl}
              onChange={(e) => setDraft({ ...draft, backendUrl: e.target.value })}
              className="w-full rounded-xl border border-white/10 bg-[#0B0C0F] px-3.5 py-2.5 text-xs text-white placeholder-slate-600 focus:border-amber-400/60 focus:outline-none"
            />
          </div>

          <div className="border-t border-white/[0.07] pt-3">
            <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Or Direct Browser BYOK Mode
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                  Gemini API Key
                </label>
                <input
                  type="password"
                  placeholder="AIza..."
                  value={draft.geminiApiKey}
                  onChange={(e) => setDraft({ ...draft, geminiApiKey: e.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#0B0C0F] px-3.5 py-2.5 text-xs text-white placeholder-slate-600 focus:border-amber-400/60 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                  ElevenLabs API Key (IVC + eleven_v4)
                </label>
                <input
                  type="password"
                  placeholder="sk_..."
                  value={draft.elevenLabsApiKey}
                  onChange={(e) => setDraft({ ...draft, elevenLabsApiKey: e.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#0B0C0F] px-3.5 py-2.5 text-xs text-white placeholder-slate-600 focus:border-amber-400/60 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-white/[0.06] bg-[#0B0C0F]/70 p-3 text-[11px] text-slate-400">
            <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>Keys are stored exclusively in your browser’s localStorage and sent only directly to Google / ElevenLabs.</span>
          </div>

          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-full bg-amber-400 py-3 text-xs font-semibold text-[#0B0C0F] hover:bg-amber-300"
          >
            {saved ? (
              <>
                <Check className="h-4 w-4" /> Saved
              </>
            ) : (
              'Save Studio Configuration'
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
