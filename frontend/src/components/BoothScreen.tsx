import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Sparkles, Volume2, AlertCircle, Play } from 'lucide-react';
import { SCENARIOS, getScenarioPreset } from '../data/scenarios';
import { getSupportedMimeType } from '../lib/audioEngine';
import { ScenarioId } from '../types';

interface BoothScreenProps {
  selectedScenario: ScenarioId;
  onSelectScenario: (id: ScenarioId) => void;
  onRecordingComplete: (blob: Blob, durationSec: number, liveTranscript: string) => void;
  onLoadStudioDemo: (scenarioId: ScenarioId) => void;
  isProcessing: boolean;
  processingStage: string;
}

export const BoothScreen: React.FC<BoothScreenProps> = ({
  selectedScenario,
  onSelectScenario,
  onRecordingComplete,
  onLoadStudioDemo,
  isProcessing,
  processingStage,
}) => {
  const preset = getScenarioPreset(selectedScenario);

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveDb, setLiveDb] = useState<number>(-58);
  const [bars, setBars] = useState<number[]>(() => Array(42).fill(0.08));
  const [liveTranscript, setLiveTranscript] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [softWarning, setSoftWarning] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const elapsedRef = useRef<number>(0);
  const transcriptRef = useRef<string>('');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognitionRef = useRef<any>(null);

  const cleanupRecording = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    try {
      recognitionRef.current?.stop();
    } catch {}
    streamRef.current?.getTracks().forEach((t) => t.stop());
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close();
    }
    rafRef.current = null;
    timerRef.current = null;
    streamRef.current = null;
    audioCtxRef.current = null;
    analyserRef.current = null;
  };

  useEffect(() => {
    return () => cleanupRecording();
  }, []);

  const startRecording = async () => {
    setErrorMsg(null);
    setSoftWarning(null);
    setLiveTranscript('');
    transcriptRef.current = '';
    elapsedRef.current = 0;
    setElapsedSec(0);
    chunksRef.current = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: false, // Preserve natural acoustics for voice cloning
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(analyser);
      analyserRef.current = analyser;

      const mimeType = getSupportedMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const finalBlob = new Blob(chunksRef.current, {
          type: mimeType || 'audio/webm',
        });
        const finalDur = elapsedRef.current;
        const finalTranscript = transcriptRef.current;
        cleanupRecording();
        setIsRecording(false);
        setBars(Array(42).fill(0.08));

        if (finalDur < 4) {
          setSoftWarning('Recording was under 4 seconds — speak for at least 15–20 seconds for best voice cloning, or try a Studio Demo below.');
          return;
        }
        onRecordingComplete(finalBlob, finalDur, finalTranscript);
      };

      // Optional browser Web Speech API live transcription
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const rec = new SpeechRec();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = 'en-US';
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          rec.onresult = (event: any) => {
            let full = '';
            for (let i = 0; i < event.results.length; i++) {
              full += event.results[i][0].transcript + ' ';
            }
            transcriptRef.current = full.trim();
            setLiveTranscript(full.trim());
          };
          rec.start();
          recognitionRef.current = rec;
        } catch {
          // SpeechRecognition optional
        }
      }

      recorder.start(250);
      setIsRecording(true);

      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        elapsedRef.current = sec;
        setElapsedSec(sec);
        if (sec >= 60) {
          recorder.stop();
        }
      }, 200);

      const timeData = new Uint8Array(analyser.frequencyBinCount);
      const drawLoop = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const v = (timeData[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const db = Math.max(-65, Math.min(-3, Math.round(20 * Math.log10(Math.max(rms, 1e-4)))));
        setLiveDb(db);

        const nextHeight = Math.max(0.08, Math.min(1, rms * 4.2));
        setBars((prev) => [...prev.slice(1), nextHeight]);
        rafRef.current = requestAnimationFrame(drawLoop);
      };
      rafRef.current = requestAnimationFrame(drawLoop);
    } catch {
      setErrorMsg(
        'Microphone access was blocked or unavailable. Allow mic permission in your browser, or load a Real Studio Demo below.'
      );
      cleanupRecording();
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center px-4 pb-16 pt-4">
      {/* Positioning Hero */}
      <div className="mb-7 text-center">
        <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#13151B] px-3 py-1 text-xs font-medium text-slate-300">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          The Booth · Step 1 of 4
        </div>
        <h1 className="font-serif-teleprompter text-3xl font-medium tracking-tight text-white sm:text-4xl">
          Hear how you sound at your best.
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Record one real high-stakes take — then train your real voice to match Future You.
        </p>
      </div>

      {/* Scenario Pills */}
      <div className="mb-6 flex flex-wrap justify-center gap-2">
        {SCENARIOS.map((s) => {
          const active = s.id === selectedScenario;
          return (
            <button
              key={s.id}
              type="button"
              disabled={isRecording || isProcessing}
              onClick={() => onSelectScenario(s.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-all ${
                active
                  ? 'border border-amber-500/50 bg-amber-500/15 text-amber-300 shadow-[0_0_20px_rgba(245,158,11,0.12)]'
                  : 'border border-white/10 bg-[#13151B] text-slate-400 hover:border-white/20 hover:text-slate-200'
              }`}
            >
              {s.shortLabel}
            </button>
          );
        })}
      </div>

      {/* Sound Booth Card */}
      <div className="w-full rounded-3xl border border-white/10 bg-[#13151B] p-6 shadow-2xl sm:p-8">
        <div className="mb-5 flex items-center justify-between text-xs">
          <span className="font-medium text-slate-300">{preset.stakesTag}</span>
          <div className="flex items-center gap-2 font-mono-studio text-slate-400">
            <Volume2 className="h-3.5 w-3.5 text-slate-500" />
            <span>{isRecording ? `${liveDb} dBFS` : 'Quiet room ideal'}</span>
          </div>
        </div>

        {/* Scenario Prompt */}
        <p className="mb-6 rounded-2xl border border-white/[0.06] bg-[#0B0C0F]/70 px-4 py-3.5 text-center font-serif-teleprompter text-base leading-relaxed text-slate-200 sm:text-lg">
          “{preset.promptHint}”
        </p>

        {/* Live Responsive Waveform */}
        <div className="mb-6 flex h-20 items-center justify-center gap-1 rounded-2xl border border-white/[0.05] bg-[#0B0C0F] px-4">
          {bars.map((h, i) => (
            <div
              key={i}
              className={`w-1.5 rounded-full transition-all duration-75 ${
                isRecording ? 'bg-slate-200' : 'bg-slate-700/60'
              }`}
              style={{
                height: `${Math.round(h * 60)}px`,
                opacity: isRecording ? 0.45 + h * 0.55 : 0.35,
              }}
            />
          ))}
        </div>

        {/* Record Button & Timer */}
        <div className="flex flex-col items-center">
          {isProcessing ? (
            <div className="flex flex-col items-center py-4">
              <div className="mb-3 h-14 w-14 animate-spin rounded-full border-2 border-amber-500/20 border-t-amber-400" />
              <p className="text-sm font-medium text-amber-300">{processingStage}</p>
              <p className="mt-1 text-xs text-slate-500">Analyzing pacing, pause gaps, and phrasing…</p>
            </div>
          ) : (
            <>
              <div className="relative flex items-center justify-center">
                {isRecording && (
                  <span className="animate-pulse-ring absolute h-24 w-24 rounded-full border border-red-500/50 bg-red-500/10" />
                )}
                <button
                  type="button"
                  onClick={isRecording ? stopRecording : startRecording}
                  aria-label={isRecording ? 'Stop recording' : 'Start recording'}
                  className={`relative z-10 flex h-20 w-20 items-center justify-center rounded-full transition-all active:scale-95 ${
                    isRecording
                      ? 'bg-red-500 text-white shadow-[0_0_35px_rgba(239,68,68,0.45)] hover:bg-red-400'
                      : 'bg-white text-[#0B0C0F] shadow-[0_0_30px_rgba(255,255,255,0.18)] hover:bg-amber-400 hover:shadow-[0_0_35px_rgba(245,158,11,0.35)]'
                  }`}
                >
                  {isRecording ? <Square className="h-7 w-7 fill-current" /> : <Mic className="h-8 w-8" />}
                </button>
              </div>

              <div className="mt-4 flex items-center gap-3">
                <span
                  className={`font-mono-studio text-lg font-medium ${
                    isRecording ? 'text-white' : 'text-slate-400'
                  }`}
                >
                  {formatTime(elapsedSec)}
                </span>
                <span className="text-xs text-slate-500">/ 1:00</span>
                {isRecording && elapsedSec < 15 && (
                  <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] text-amber-300">
                    Aim for 15–30s
                  </span>
                )}
                {isRecording && elapsedSec >= 15 && (
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] text-emerald-300">
                    Ready for Instant Voice Clone ✓
                  </span>
                )}
              </div>

              <p className="mt-3 text-center text-xs text-slate-400">
                Find a quiet spot. Speak for 20–60 seconds at normal volume.
              </p>
            </>
          )}
        </div>

        {/* Live Transcript Preview */}
        {isRecording && liveTranscript && (
          <div className="mt-5 rounded-xl border border-white/[0.06] bg-[#0B0C0F]/80 p-3 text-xs leading-relaxed text-slate-300">
            <span className="mr-2 font-mono-studio text-[10px] uppercase tracking-wider text-slate-500">
              Live
            </span>
            {liveTranscript}
          </div>
        )}

        {/* Warnings / Errors */}
        {(errorMsg || softWarning) && (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{errorMsg || softWarning}</span>
          </div>
        )}
      </div>

      {/* Zero-Friction Studio Demo Bar */}
      <div className="mt-5 flex w-full flex-col items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#13151B]/70 px-5 py-4 sm:flex-row">
        <div className="text-center sm:text-left">
          <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-amber-300 sm:justify-start">
            <Sparkles className="h-3.5 w-3.5" />
            Instant 3-Second Audio Split Demo
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Want to hear <span className="text-slate-200">Current You vs. Future You</span> right now with real ElevenLabs v4 audio?
          </p>
        </div>
        <button
          type="button"
          disabled={isRecording || isProcessing}
          onClick={() => onLoadStudioDemo(selectedScenario)}
          className="inline-flex shrink-0 items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
          Hear {preset.shortLabel} Demo
        </button>
      </div>
    </div>
  );
};
