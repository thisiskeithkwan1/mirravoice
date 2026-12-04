import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Play, AlertCircle } from 'lucide-react';
import { getSupportedMimeType } from '../lib/audioEngine';

interface RecordStepProps {
  autoClone: boolean;
  onToggleAutoClone: (v: boolean) => void;
  onRecordingComplete: (blob: Blob, durationSec: number, liveTranscript: string) => void;
  onLoadDemo: () => void;
  isProcessing: boolean;
  processingStage: string;
}

export const RecordStep: React.FC<RecordStepProps> = ({
  autoClone,
  onToggleAutoClone,
  onRecordingComplete,
  onLoadDemo,
  isProcessing,
  processingStage,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [bars, setBars] = useState<number[]>(() => Array(32).fill(0.1));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const transcriptRef = useRef('');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recRef = useRef<any>(null);

  const cleanup = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    try {
      recRef.current?.stop();
    } catch {}
    streamRef.current?.getTracks().forEach((t) => t.stop());
    if (ctxRef.current && ctxRef.current.state !== 'closed') ctxRef.current.close();
    rafRef.current = null;
    timerRef.current = null;
    streamRef.current = null;
    ctxRef.current = null;
  };

  useEffect(() => () => cleanup(), []);

  const start = async () => {
    setErrorMsg(null);
    chunksRef.current = [];
    elapsedRef.current = 0;
    transcriptRef.current = '';
    setElapsedSec(0);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true },
      });
      streamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      ctxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      ctx.createMediaStreamSource(stream).connect(analyser);

      const mimeType = getSupportedMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' });
        const dur = elapsedRef.current;
        const text = transcriptRef.current;
        cleanup();
        setIsRecording(false);
        setBars(Array(32).fill(0.1));
        if (dur < 5) {
          setErrorMsg('Speak for at least 5 seconds (15–30s is ideal for voice cloning).');
          return;
        }
        onRecordingComplete(blob, dur, text);
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const sr = new SpeechRec();
          sr.continuous = true;
          sr.interimResults = true;
          sr.lang = 'en-US';
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          sr.onresult = (ev: any) => {
            let full = '';
            for (let i = 0; i < ev.results.length; i++) full += ev.results[i][0].transcript + ' ';
            transcriptRef.current = full.trim();
          };
          sr.start();
          recRef.current = sr;
        } catch {}
      }

      recorder.start(250);
      setIsRecording(true);
      const t0 = Date.now();
      timerRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - t0) / 1000);
        elapsedRef.current = sec;
        setElapsedSec(sec);
        if (sec >= 45) recorder.stop();
      }, 200);

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        setBars((prev) => [...prev.slice(1), Math.max(0.1, Math.min(1, rms * 4.5))]);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setErrorMsg('Microphone permission needed — or try the 10s Studio Demo below.');
      cleanup();
    }
  };

  const stop = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center px-4 pb-12 pt-8 text-center">
      <h1 className="font-serif-teleprompter text-4xl font-medium tracking-tight text-white">
        Pitch your product.
      </h1>
      <p className="mt-2 text-sm text-slate-400">
        Explain what you’re building in 15–30 seconds.
      </p>

      {/* Ultra-Clean Studio Booth */}
      <div className="mt-8 w-full rounded-3xl border border-white/10 bg-[#13151B] p-8 shadow-2xl">
        {/* Compact Waveform */}
        <div className="mb-8 flex h-16 items-center justify-center gap-1.5">
          {bars.map((h, i) => (
            <div
              key={i}
              className={`w-1.5 rounded-full transition-all duration-75 ${
                isRecording ? 'bg-amber-400' : 'bg-slate-700/60'
              }`}
              style={{ height: `${Math.round(h * 52)}px` }}
            />
          ))}
        </div>

        {isProcessing ? (
          <div className="flex flex-col items-center py-4">
            <div className="mb-3 h-14 w-14 animate-spin rounded-full border-2 border-amber-500/20 border-t-amber-400" />
            <p className="text-sm font-medium text-amber-300">{processingStage}</p>
          </div>
        ) : (
          <div className="flex flex-col items-center">
            <div className="relative flex items-center justify-center">
              {isRecording && (
                <span className="animate-pulse-ring absolute h-24 w-24 rounded-full border border-red-500/50 bg-red-500/10" />
              )}
              <button
                type="button"
                onClick={isRecording ? stop : start}
                aria-label={isRecording ? 'Stop recording' : 'Start recording'}
                className={`relative z-10 flex h-20 w-20 items-center justify-center rounded-full transition-all active:scale-95 ${
                  isRecording
                    ? 'bg-red-500 text-white shadow-[0_0_32px_rgba(239,68,68,0.45)]'
                    : 'bg-white text-[#0B0C0F] shadow-[0_0_28px_rgba(255,255,255,0.16)] hover:bg-amber-400'
                }`}
              >
                {isRecording ? <Square className="h-7 w-7 fill-current" /> : <Mic className="h-8 w-8" />}
              </button>
            </div>

            <div className="mt-4 font-mono-studio text-lg text-slate-300">
              {fmt(elapsedSec)}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {isRecording ? 'Tap square when done' : 'Quiet spot · Normal volume'}
            </p>
          </div>
        )}

        {errorMsg && (
          <div className="mt-5 flex items-center justify-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Subtle Consent + Demo Link */}
      <div className="mt-5 flex flex-col items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={autoClone}
            onChange={(e) => onToggleAutoClone(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-amber-400"
          />
          Auto-generate Future You voice preview
        </label>

        <button
          type="button"
          disabled={isRecording || isProcessing}
          onClick={onLoadDemo}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400/90 transition hover:text-amber-300 disabled:opacity-40"
        >
          <Play className="h-3 w-3 fill-current" />
          Try 10s Studio Demo instead
        </button>
      </div>
    </div>
  );
};
