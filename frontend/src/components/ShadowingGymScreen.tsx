import React, { useEffect, useRef, useState } from 'react';
import { Play, Square, Mic, Volume2, CheckCircle2, RotateCcw, Award } from 'lucide-react';
import { decodeAudioUrl, playStudioChime } from '../lib/audioEngine';
import { SessionRecord } from '../types';

interface ShadowingGymScreenProps {
  session: SessionRecord | null;
  onCompleteWorkout: (minutesEarned: number) => void;
  onGoToBooth: () => void;
  onGoToProof: () => void;
}

type GymPhase = 'idle' | 'listening' | 'chime' | 'echoing' | 'scored' | 'complete';

export const ShadowingGymScreen: React.FC<ShadowingGymScreenProps> = ({
  session,
  onCompleteWorkout,
  onGoToBooth,
  onGoToProof,
}) => {
  const [chunkIdx, setChunkIdx] = useState(0);
  const [phase, setPhase] = useState<GymPhase>('idle');
  const [handsFree, setHandsFree] = useState(true);
  const [matchScores, setMatchScores] = useState<{
    pacing: number;
    pauses: number;
    energy: number;
    overall: number;
  } | null>(null);
  const [liveBars, setLiveBars] = useState<number[]>(() => Array(28).fill(0.12));
  const [completedChunks, setCompletedChunks] = useState<number[]>([]);

  const ctxRef = useRef<AudioContext | null>(null);
  const bufRef = useRef<AudioBuffer | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  const chunks = session?.diagnosis.chunks ?? [];
  const activeChunk = chunks[chunkIdx];

  const stopAll = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    try {
      srcRef.current?.stop();
    } catch {}
    streamRef.current?.getTracks().forEach((t) => t.stop());
    srcRef.current = null;
    streamRef.current = null;
    rafRef.current = null;
    timerRef.current = null;
  };

  useEffect(() => {
    return () => {
      stopAll();
      if (ctxRef.current && ctxRef.current.state !== 'closed') {
        ctxRef.current.close();
      }
    };
  }, []);

  if (!session || chunks.length === 0) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center px-4 py-16 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-[#13151B]">
          <Mic className="h-6 w-6 text-amber-400" />
        </div>
        <h2 className="font-serif-teleprompter text-2xl text-white">No rehearsal script loaded yet</h2>
        <p className="mt-2 text-sm text-slate-400">
          Record a take in The Booth (or load a Studio Demo) first to unlock your chunk-by-chunk Shadowing Gym.
        </p>
        <button
          type="button"
          onClick={onGoToBooth}
          className="mt-6 rounded-full bg-amber-400 px-6 py-3 text-sm font-semibold text-[#0B0C0F] hover:bg-amber-300"
        >
          Go to The Booth
        </button>
      </div>
    );
  }

  const runChunkCycle = async (targetIdx: number) => {
    stopAll();
    const chunk = chunks[targetIdx];
    if (!chunk) return;

    setChunkIdx(targetIdx);
    setMatchScores(null);
    setPhase('listening');

    const audioUrl = session.futureAudioUrl || session.originalAudioUrl;
    if (!ctxRef.current || ctxRef.current.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (ctx.state === 'suspended') await ctx.resume();

    try {
      if (!bufRef.current) {
        bufRef.current = await decodeAudioUrl(ctx, audioUrl);
      }
      const totalDur = bufRef.current.duration;
      const startSec = chunk.startRatio * totalDur;
      const sliceDur = Math.max(2.0, (chunk.endRatio - chunk.startRatio) * totalDur);

      const src = ctx.createBufferSource();
      src.buffer = bufRef.current;
      src.connect(ctx.destination);
      src.start(0, startSec, sliceDur);
      srcRef.current = src;

      // After Future You finishes speaking -> soft 1s chime -> mic opens for echo
      timerRef.current = window.setTimeout(() => {
        setPhase('chime');
        playStudioChime();

        timerRef.current = window.setTimeout(() => {
          startEchoCapture(targetIdx, sliceDur);
        }, 850);
      }, sliceDur * 1000);
    } catch {
      // Fallback timing if audio fails to decode
      timerRef.current = window.setTimeout(() => {
        setPhase('chime');
        playStudioChime();
        timerRef.current = window.setTimeout(() => startEchoCapture(targetIdx, 3.8), 850);
      }, 2800);
    }
  };

  const startEchoCapture = async (targetIdx: number, expectedDur: number) => {
    setPhase('echoing');
    const echoWindowMs = Math.max(3200, Math.min(6500, Math.round(expectedDur * 1150)));
    let energySamples: number[] = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      if (!ctxRef.current || ctxRef.current.state === 'closed') {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctxRef.current = new AudioCtx();
      }
      const source = ctxRef.current.createMediaStreamSource(stream);
      const analyser = ctxRef.current.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const sampleLoop = () => {
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        energySamples.push(rms);
        setLiveBars((prev) => [...prev.slice(1), Math.max(0.1, Math.min(1, rms * 5))]);
        rafRef.current = requestAnimationFrame(sampleLoop);
      };
      rafRef.current = requestAnimationFrame(sampleLoop);
    } catch {
      // Allow hands-free rehearsal even without mic permission
      const fakeLoop = () => {
        setLiveBars((prev) => [...prev.slice(1), 0.2 + Math.random() * 0.55]);
        rafRef.current = requestAnimationFrame(fakeLoop);
      };
      rafRef.current = requestAnimationFrame(fakeLoop);
    }

    timerRef.current = window.setTimeout(() => {
      stopAll();
      setLiveBars(Array(28).fill(0.12));

      // Score echo based on vocal activity & consistency
      const activeFrames = energySamples.filter((s) => s > 0.025).length;
      const activityRatio = energySamples.length > 0 ? activeFrames / energySamples.length : 0.68;
      const pacing = Math.min(96, Math.max(72, Math.round(78 + activityRatio * 18)));
      const pauses = Math.min(95, Math.max(70, Math.round(76 + (1 - Math.abs(activityRatio - 0.65)) * 18)));
      const energy = Math.min(97, Math.max(74, Math.round(77 + Math.min(activityRatio, 0.8) * 22)));
      const overall = Math.round((pacing + pauses + energy) / 3);

      setMatchScores({ pacing, pauses, energy, overall });
      setPhase('scored');
      setCompletedChunks((prev) => (prev.includes(targetIdx) ? prev : [...prev, targetIdx]));

      if (handsFree) {
        timerRef.current = window.setTimeout(() => {
          if (targetIdx + 1 < chunks.length) {
            runChunkCycle(targetIdx + 1);
          } else {
            setPhase('complete');
            onCompleteWorkout(10);
          }
        }, 2400);
      }
    }, echoWindowMs);
  };

  const handleStop = () => {
    stopAll();
    setPhase('idle');
    setLiveBars(Array(28).fill(0.12));
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pb-20 pt-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#13151B] px-3 py-1 text-xs font-medium text-slate-300">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            The Shadowing Gym · Daily 10-Min Workout
          </div>
          <h2 className="mt-2 font-serif-teleprompter text-2xl font-medium text-white sm:text-3xl">
            Listen. Chime. Echo.
          </h2>
        </div>

        <label className="flex cursor-pointer items-center gap-2 rounded-full border border-white/10 bg-[#13151B] px-3.5 py-1.5 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={handsFree}
            onChange={(e) => setHandsFree(e.target.checked)}
            className="accent-amber-400"
          />
          Hands-free auto-advance
        </label>
      </div>

      {/* Chunk Progress Pills */}
      <div className="grid grid-cols-3 gap-2">
        {chunks.map((c, idx) => {
          const isCurrent = idx === chunkIdx;
          const isDone = completedChunks.includes(idx);
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => runChunkCycle(idx)}
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                isCurrent
                  ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                  : isDone
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-white/10 bg-[#13151B] text-slate-400 hover:border-white/20'
              }`}
            >
              <span className="font-semibold">Chunk {idx + 1}</span>
              {isDone && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
            </button>
          );
        })}
      </div>

      {/* Main Call-and-Response Booth */}
      {phase === 'complete' ? (
        <div className="flex flex-col items-center rounded-3xl border border-amber-500/35 bg-gradient-to-b from-amber-500/15 to-[#13151B] p-8 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-amber-400/20 text-amber-300">
            <Award className="h-8 w-8" />
          </div>
          <h3 className="font-serif-teleprompter text-3xl text-white">Workout Logged (+10 min)</h3>
          <p className="mt-2 max-w-md text-sm text-slate-300">
            You completed all {chunks.length} shadowing chunks. Consistency beats marathon sessions — your real voice is locking in the cadence.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setCompletedChunks([]);
                runChunkCycle(0);
              }}
              className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#0B0C0F] px-5 py-2.5 text-xs font-semibold text-white hover:bg-white/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Run Another Round
            </button>
            <button
              type="button"
              onClick={onGoToProof}
              className="inline-flex items-center gap-2 rounded-full bg-amber-400 px-6 py-2.5 text-xs font-semibold text-[#0B0C0F] hover:bg-amber-300"
            >
              Check Day 1 vs. Today Proof
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-3xl border border-white/10 bg-[#13151B] p-6 shadow-2xl sm:p-8">
          {/* Phase Indicator */}
          <div className="mb-5 flex items-center justify-between">
            <span className="font-mono-studio text-xs uppercase tracking-wider text-slate-400">
              Chunk {chunkIdx + 1} of {chunks.length}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                phase === 'listening'
                  ? 'bg-amber-500/15 text-amber-300'
                  : phase === 'chime'
                    ? 'bg-sky-500/15 text-sky-300'
                    : phase === 'echoing'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : phase === 'scored'
                        ? 'bg-white/10 text-white'
                        : 'bg-white/[0.06] text-slate-400'
              }`}
            >
              {phase === 'listening' && (
                <>
                  <Volume2 className="h-3.5 w-3.5" /> Future You Speaking…
                </>
              )}
              {phase === 'chime' && 'Chime · Get ready to echo…'}
              {phase === 'echoing' && (
                <>
                  <Mic className="h-3.5 w-3.5" /> Your Turn — Echo Now
                </>
              )}
              {phase === 'scored' && 'Match Ring Calculated ✓'}
              {phase === 'idle' && 'Ready to Shadow'}
            </span>
          </div>

          {/* Teleprompter Chunk Line */}
          <div className="mb-5 rounded-2xl border border-white/[0.07] bg-[#0B0C0F] p-6 text-center">
            <p className="font-serif-teleprompter text-2xl leading-relaxed text-white sm:text-3xl">
              “{activeChunk.text}”
            </p>
            <p className="mt-3 inline-flex rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 font-mono-studio text-xs text-amber-300">
              Cue: {activeChunk.cue}
            </p>
          </div>

          {/* Live Echo Bars OR Match Ring */}
          {phase === 'scored' && matchScores ? (
            <div className="mb-6 flex flex-col items-center gap-4 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-5 sm:flex-row sm:justify-around">
              <div className="relative flex h-24 w-24 items-center justify-center">
                <svg className="h-24 w-24 -rotate-90" viewBox="0 0 100 100">
                  <circle cx="50" cy="50" r="42" stroke="rgba(255,255,255,0.08)" strokeWidth="8" fill="none" />
                  <circle
                    cx="50"
                    cy="50"
                    r="42"
                    stroke="#F59E0B"
                    strokeWidth="8"
                    strokeLinecap="round"
                    fill="none"
                    strokeDasharray={`${matchScores.overall * 2.64} 264`}
                  />
                </svg>
                <div className="absolute text-center">
                  <div className="font-mono-studio text-xl font-bold text-white">{matchScores.overall}%</div>
                  <div className="text-[10px] text-amber-300">MATCH</div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4 text-center">
                <div>
                  <div className="text-[11px] text-slate-400">Pacing</div>
                  <div className="mt-1 font-mono-studio text-base font-semibold text-white">
                    {matchScores.pacing}%
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Pauses</div>
                  <div className="mt-1 font-mono-studio text-base font-semibold text-amber-300">
                    {matchScores.pauses}%
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Energy</div>
                  <div className="mt-1 font-mono-studio text-base font-semibold text-white">
                    {matchScores.energy}%
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="mb-6 flex h-16 items-center justify-center gap-1 rounded-2xl border border-white/[0.05] bg-[#0B0C0F] px-4">
              {liveBars.map((h, i) => (
                <div
                  key={i}
                  className={`w-1.5 rounded-full transition-all duration-75 ${
                    phase === 'echoing'
                      ? 'bg-emerald-400'
                      : phase === 'listening'
                        ? 'bg-amber-400/70'
                        : 'bg-slate-700/50'
                  }`}
                  style={{ height: `${Math.round(h * 46)}px` }}
                />
              ))}
            </div>
          )}

          {/* Controls */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            {phase === 'idle' || phase === 'scored' ? (
              <button
                type="button"
                onClick={() => runChunkCycle(phase === 'scored' && chunkIdx + 1 < chunks.length ? chunkIdx + 1 : chunkIdx)}
                className="inline-flex items-center gap-2 rounded-full bg-amber-400 px-7 py-3.5 text-sm font-semibold text-[#0B0C0F] shadow-[0_0_25px_rgba(245,158,11,0.3)] hover:bg-amber-300"
              >
                <Play className="h-4 w-4 fill-current" />
                {phase === 'scored' && chunkIdx + 1 < chunks.length
                  ? `Next: Chunk ${chunkIdx + 2}`
                  : `Start Shadowing Loop`}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-2 rounded-full border border-red-500/40 bg-red-500/15 px-6 py-3 text-sm font-semibold text-red-200 hover:bg-red-500/25"
              >
                <Square className="h-4 w-4 fill-current" />
                Stop Loop
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
