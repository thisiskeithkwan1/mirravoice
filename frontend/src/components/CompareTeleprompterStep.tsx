import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, Sparkles, Mic, Square, RotateCcw, AlertCircle } from 'lucide-react';
import { DualBufferABPlayer, getSupportedMimeType } from '../lib/audioEngine';
import { AnnotatedToken, SessionRecord } from '../types';

interface CompareTeleprompterStepProps {
  session: SessionRecord;
  takeNumber: number;
  isSynthesizing: boolean;
  isScoringTake2: boolean;
  onUnlockFutureYou: () => void;
  onTake2Recorded: (blob: Blob, durationSec: number, liveTranscript: string) => void;
  onReset: () => void;
}

export const CompareTeleprompterStep: React.FC<CompareTeleprompterStepProps> = ({
  session,
  takeNumber,
  isSynthesizing,
  isScoringTake2,
  onUnlockFutureYou,
  onTake2Recorded,
  onReset,
}) => {
  const { diagnosis } = session;
  const hasFuture = Boolean(session.futureAudioUrl);

  const [activeTrack, setActiveTrack] = useState<'current' | 'future'>(hasFuture ? 'future' : 'current');
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [peaks, setPeaks] = useState<number[]>(() => Array(48).fill(0.25));
  const [ready, setReady] = useState(false);

  // Take 2 inline teleprompter recording state
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveBars, setLiveBars] = useState<number[]>(() => Array(28).fill(0.1));
  const [recError, setRecError] = useState<string | null>(null);

  const playerRef = useRef<DualBufferABPlayer | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const transcriptRef = useRef('');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const speechRef = useRef<any>(null);

  useEffect(() => {
    const p = new DualBufferABPlayer();
    playerRef.current = p;
    p.setCallbacks(
      (prog) => setProgress(prog),
      () => setIsPlaying(false)
    );
    let cancelled = false;
    setReady(false);
    p.load(session.originalAudioUrl, session.futureAudioUrl)
      .then(({ currentPeaks, futurePeaks }) => {
        if (cancelled) return;
        const initTrack = session.futureAudioUrl ? 'future' : 'current';
        setActiveTrack(initTrack);
        setPeaks(initTrack === 'future' ? futurePeaks : currentPeaks);
        p.setActiveTrack(initTrack);
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
      p.dispose();
    };
  }, [session.id, session.originalAudioUrl, session.futureAudioUrl]);

  const cleanupRec = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    try {
      speechRef.current?.stop();
    } catch {}
    streamRef.current?.getTracks().forEach((t) => t.stop());
    if (ctxRef.current && ctxRef.current.state !== 'closed') ctxRef.current.close();
    rafRef.current = null;
    timerRef.current = null;
    streamRef.current = null;
    ctxRef.current = null;
  };

  useEffect(() => () => cleanupRec(), []);

  const switchTrack = async (track: 'current' | 'future') => {
    if (track === 'future' && !hasFuture) return;
    setActiveTrack(track);
    playerRef.current?.setActiveTrack(track);
    if (!isPlaying && ready) {
      await playerRef.current?.play();
      setIsPlaying(true);
    }
  };

  const togglePlay = async () => {
    if (!playerRef.current || !ready) return;
    if (isPlaying) {
      playerRef.current.pause();
      setIsPlaying(false);
    } else {
      playerRef.current.setActiveTrack(activeTrack);
      await playerRef.current.play();
      setIsPlaying(true);
    }
  };

  const startTake2 = async () => {
    setRecError(null);
    if (isPlaying) {
      playerRef.current?.pause();
      setIsPlaying(false);
    }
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
        cleanupRec();
        setIsRecording(false);
        setLiveBars(Array(28).fill(0.1));
        if (dur < 4) {
          setRecError('Read the full teleprompter line (at least 4 seconds) so we can score it.');
          return;
        }
        onTake2Recorded(blob, dur, text);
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
          speechRef.current = sr;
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
      const loop = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        setLiveBars((prev) => [...prev.slice(1), Math.max(0.1, Math.min(1, rms * 4.8))]);
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch {
      setRecError('Microphone permission required to record your follow-up take.');
      cleanupRec();
    }
  };

  const stopTake2 = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const renderTeleprompter = (tokens: AnnotatedToken[]) => (
    <div className="font-serif-teleprompter text-2xl leading-[1.8] text-white sm:text-[26px]">
      {tokens.map((tok, i) => {
        if (tok.type === 'pause') {
          return (
            <span
              key={i}
              className="mx-1.5 inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 align-middle font-mono-studio text-[11px] font-medium text-amber-300"
            >
              [{tok.text}]
            </span>
          );
        }
        if (tok.type === 'power') {
          return (
            <span key={i} className="mx-0.5 border-b-2 border-amber-400 pb-0.5 font-medium text-amber-50">
              {tok.text}
            </span>
          );
        }
        return (
          <span key={i} className="mx-0.5">
            {tok.text}
          </span>
        );
      })}
    </div>
  );

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pb-16 pt-4">
      {/* Minimal A/B Player */}
      <div className="rounded-3xl border border-white/10 bg-[#13151B] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">Listen & Compare</span>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-300"
          >
            <RotateCcw className="h-3 w-3" /> Start Over
          </button>
        </div>

        {/* Simple Your Take <-> Future You Toggle */}
        <div className="mb-4 grid grid-cols-2 gap-1.5 rounded-2xl border border-white/[0.08] bg-[#0B0C0F] p-1">
          <button
            type="button"
            onClick={() => switchTrack('current')}
            className={`rounded-xl py-2.5 text-sm font-semibold transition ${
              activeTrack === 'current' ? 'bg-slate-200 text-[#0B0C0F]' : 'text-slate-400 hover:text-white'
            }`}
          >
            Your Take
          </button>
          <button
            type="button"
            disabled={!hasFuture}
            onClick={() => switchTrack('future')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold transition ${
              activeTrack === 'future' && hasFuture
                ? 'bg-amber-400 text-[#0B0C0F] shadow-[0_0_20px_rgba(245,158,11,0.3)]'
                : hasFuture
                  ? 'text-amber-300/80 hover:bg-amber-500/10'
                  : 'cursor-not-allowed text-slate-600'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Future You
          </button>
        </div>

        {/* Play + Compact Waveform */}
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            disabled={!ready}
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${
              activeTrack === 'future' && hasFuture
                ? 'bg-amber-400 text-[#0B0C0F] hover:bg-amber-300'
                : 'bg-white text-[#0B0C0F] hover:bg-slate-200'
            }`}
          >
            {isPlaying ? <Pause className="h-5 w-5 fill-current" /> : <Play className="ml-0.5 h-5 w-5 fill-current" />}
          </button>

          <div className="flex h-10 flex-1 items-center gap-[3px]">
            {peaks.map((p, idx) => {
              const passed = idx / peaks.length <= progress;
              const isFut = activeTrack === 'future' && hasFuture;
              return (
                <div
                  key={idx}
                  className="flex-1 rounded-full transition-colors"
                  style={{
                    height: `${Math.max(18, Math.round(p * 100))}%`,
                    backgroundColor: isFut
                      ? passed
                        ? '#F59E0B'
                        : 'rgba(245,158,11,0.28)'
                      : passed
                        ? '#E2E8F0'
                        : 'rgba(148,163,184,0.25)',
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Unlock button only if autoClone was unchecked */}
        {!hasFuture && (
          <button
            type="button"
            disabled={isSynthesizing}
            onClick={onUnlockFutureYou}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-amber-400 py-3 text-sm font-semibold text-[#0B0C0F] hover:bg-amber-300 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            {isSynthesizing ? 'Generating Future You…' : 'Hear Future You'}
          </button>
        )}

        {/* 2 Short Coaching Tips */}
        {diagnosis.coachingCallouts.length > 0 && (
          <div className="mt-4 space-y-1.5 border-t border-white/[0.07] pt-3.5 text-xs text-slate-300">
            {diagnosis.coachingCallouts.slice(0, 2).map((tip, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                <span>{tip}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Teleprompter + Inline Take 2 Recorder */}
      <div className="rounded-3xl border border-amber-500/25 bg-[#13151B] p-6 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-amber-300">
            Teleprompter · Your Turn (Take {takeNumber})
          </span>
          <span className="font-mono-studio text-[11px] text-slate-500">
            Pause at [badges]
          </span>
        </div>

        <div className="rounded-2xl border border-white/[0.06] bg-[#0B0C0F] p-5">
          {renderTeleprompter(diagnosis.annotatedFuture)}
        </div>

        {/* Inline Record Take 2 Area */}
        <div className="mt-5 flex flex-col items-center">
          {isScoringTake2 ? (
            <div className="flex items-center gap-3 py-3 text-sm font-medium text-amber-300">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-amber-500/20 border-t-amber-400" />
              Scoring Take {takeNumber} vs. Take 1…
            </div>
          ) : (
            <>
              {isRecording && (
                <div className="mb-4 flex h-10 items-center justify-center gap-1">
                  {liveBars.map((h, i) => (
                    <div
                      key={i}
                      className="w-1.5 rounded-full bg-emerald-400 transition-all duration-75"
                      style={{ height: `${Math.round(h * 36)}px` }}
                    />
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={isRecording ? stopTake2 : startTake2}
                className={`inline-flex w-full items-center justify-center gap-2.5 rounded-full py-3.5 text-sm font-semibold transition active:scale-95 ${
                  isRecording
                    ? 'bg-red-500 text-white shadow-[0_0_25px_rgba(239,68,68,0.4)]'
                    : 'bg-amber-400 text-[#0B0C0F] shadow-[0_0_24px_rgba(245,158,11,0.3)] hover:bg-amber-300'
                }`}
              >
                {isRecording ? (
                  <>
                    <Square className="h-4 w-4 fill-current" />
                    Finish Take {takeNumber} ({elapsedSec}s) & Compare Score
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" />
                    Read & Record Take {takeNumber}
                  </>
                )}
              </button>
            </>
          )}

          {recError && (
            <div className="mt-3 flex items-center gap-1.5 text-xs text-amber-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{recError}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
