import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Sparkles,
  Check,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  RotateCcw,
  ShieldCheck,
  Volume2,
} from 'lucide-react';
import { DualBufferABPlayer } from '../lib/audioEngine';
import { AnnotatedToken, SessionRecord } from '../types';

interface MirrorScreenProps {
  session: SessionRecord;
  isSynthesizing: boolean;
  synthesisError: string | null;
  onRequestFutureYou: () => void;
  onProceedToCommitment: () => void;
  onRecordAgain: () => void;
}

export const MirrorScreen: React.FC<MirrorScreenProps> = ({
  session,
  isSynthesizing,
  synthesisError,
  onRequestFutureYou,
  onProceedToCommitment,
  onRecordAgain,
}) => {
  const { diagnosis } = session;
  const hasFutureAudio = Boolean(session.futureAudioUrl);

  const [activeTrack, setActiveTrack] = useState<'current' | 'future'>(
    hasFutureAudio ? 'future' : 'current'
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(diagnosis.acoustics.durationSec);
  const [currentPeaks, setCurrentPeaks] = useState<number[]>(() => Array(64).fill(0.25));
  const [futurePeaks, setFuturePeaks] = useState<number[]>(() => Array(64).fill(0.32));
  const [audioReady, setAudioReady] = useState(false);

  const [consentChecked, setConsentChecked] = useState(true);
  const [showDetails, setShowDetails] = useState(false);
  const [hasListenedFuture, setHasListenedFuture] = useState(false);

  const playerRef = useRef<DualBufferABPlayer | null>(null);

  useEffect(() => {
    const player = new DualBufferABPlayer();
    playerRef.current = player;
    player.setCallbacks(
      (prog, cur, dur) => {
        setProgress(prog);
        setCurrentTime(cur);
        setDuration(dur);
      },
      () => {
        setIsPlaying(false);
      }
    );

    let cancelled = false;
    setAudioReady(false);
    player
      .load(session.originalAudioUrl, session.futureAudioUrl)
      .then(({ currentPeaks: cp, futurePeaks: fp, duration: dur }) => {
        if (cancelled) return;
        setCurrentPeaks(cp);
        setFuturePeaks(fp);
        setDuration(dur);
        setAudioReady(true);
        const initialTrack = session.futureAudioUrl ? 'future' : 'current';
        setActiveTrack(initialTrack);
        player.setActiveTrack(initialTrack);
      })
      .catch(() => {
        if (!cancelled) setAudioReady(true);
      });

    return () => {
      cancelled = true;
      player.dispose();
    };
  }, [session.id, session.originalAudioUrl, session.futureAudioUrl]);

  const togglePlay = async () => {
    if (!playerRef.current || !audioReady) return;
    if (isPlaying) {
      playerRef.current.pause();
      setIsPlaying(false);
    } else {
      playerRef.current.setActiveTrack(activeTrack);
      await playerRef.current.play();
      setIsPlaying(true);
      if (activeTrack === 'future') setHasListenedFuture(true);
    }
  };

  const handleSwitchTrack = async (track: 'current' | 'future') => {
    if (track === 'future' && !hasFutureAudio) return;
    setActiveTrack(track);
    playerRef.current?.setActiveTrack(track);
    if (track === 'future') setHasListenedFuture(true);
    if (!isPlaying && audioReady) {
      await playerRef.current?.play();
      setIsPlaying(true);
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    playerRef.current?.seek(ratio);
  };

  const formatSec = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = Math.floor(s % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const renderTokens = (tokens: AnnotatedToken[]) => (
    <div className="font-serif-teleprompter text-xl leading-[1.85] text-slate-100 sm:text-2xl">
      {tokens.map((tok, idx) => {
        if (tok.type === 'filler') {
          return (
            <span
              key={idx}
              title={tok.note || 'Filler word'}
              className="mx-0.5 rounded bg-slate-800/80 px-1.5 py-0.5 text-slate-500 line-through decoration-slate-400/70"
            >
              {tok.text}
            </span>
          );
        }
        if (tok.type === 'pause') {
          return (
            <span
              key={idx}
              className="mx-1.5 inline-flex items-center rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 align-middle font-mono-studio text-[11px] font-medium text-amber-300"
            >
              [{tok.text}]
            </span>
          );
        }
        if (tok.type === 'power') {
          return (
            <span
              key={idx}
              title={tok.note || 'Power phrase'}
              className="mx-0.5 border-b-2 border-amber-400/80 pb-0.5 font-medium text-white"
            >
              {tok.text}
            </span>
          );
        }
        return (
          <span key={idx} className="mx-0.5">
            {tok.text}
          </span>
        );
      })}
    </div>
  );

  const displayedMetrics =
    activeTrack === 'future' && hasFutureAudio ? diagnosis.futureMetrics : diagnosis.metrics;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-20 pt-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#13151B] px-3 py-1 text-xs font-medium text-slate-300">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            The Mirror · {session.scenarioLabel}
            {session.isDemo && (
              <span className="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                Studio Demo
              </span>
            )}
          </div>
          <h2 className="mt-2 font-serif-teleprompter text-2xl font-medium text-white sm:text-3xl">
            {hasFutureAudio ? 'Hear the gap — instantly.' : 'Your Vocal Diagnosis'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onRecordAgain}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#13151B] px-3.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-white/20 hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          New Take
        </button>
      </div>

      {/* TOP HALF: Synchronized Dual Waveform & Zero-Lag A/B Toggle */}
      <div className="rounded-3xl border border-white/10 bg-[#13151B] p-5 shadow-2xl sm:p-7">
        {/* Giant A/B Toggle */}
        <div className="mb-5 grid grid-cols-2 gap-2 rounded-2xl border border-white/[0.08] bg-[#0B0C0F] p-1.5">
          <button
            type="button"
            onClick={() => handleSwitchTrack('current')}
            className={`flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition-all ${
              activeTrack === 'current'
                ? 'bg-slate-200 text-[#0B0C0F] shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-slate-500" />
            Your Take
          </button>
          <button
            type="button"
            disabled={!hasFutureAudio}
            onClick={() => handleSwitchTrack('future')}
            className={`flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition-all ${
              activeTrack === 'future' && hasFutureAudio
                ? 'bg-amber-400 text-[#0B0C0F] shadow-[0_0_24px_rgba(245,158,11,0.35)]'
                : hasFutureAudio
                  ? 'text-amber-300/80 hover:bg-amber-500/10 hover:text-amber-300'
                  : 'cursor-not-allowed text-slate-600'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {hasFutureAudio ? 'Future You' : 'Future You (Unlock Below)'}
          </button>
        </div>

        {/* Synchronized Dual Waveform Canvas */}
        <div
          onClick={handleSeek}
          role="slider"
          aria-label="Audio timeline"
          aria-valuenow={Math.round(progress * 100)}
          tabIndex={0}
          className="group relative mb-5 cursor-pointer rounded-2xl border border-white/[0.06] bg-[#0B0C0F] p-4"
        >
          {/* Current You Waveform (Slate) */}
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className={activeTrack === 'current' ? 'font-medium text-slate-200' : 'text-slate-500'}>
              Current You
            </span>
            <span className="font-mono-studio text-slate-500">
              {formatSec(currentTime)} / {formatSec(duration)}
            </span>
          </div>
          <div className="mb-3 flex h-11 items-end gap-[3px]">
            {currentPeaks.map((p, idx) => {
              const barProg = idx / currentPeaks.length;
              const passed = barProg <= progress;
              const isCurrent = activeTrack === 'current';
              return (
                <div
                  key={idx}
                  className="flex-1 rounded-full transition-colors duration-100"
                  style={{
                    height: `${Math.max(14, Math.round(p * 100))}%`,
                    backgroundColor: isCurrent
                      ? passed
                        ? '#E2E8F0'
                        : 'rgba(148, 163, 184, 0.28)'
                      : 'rgba(148, 163, 184, 0.14)',
                  }}
                />
              );
            })}
          </div>

          {/* Future You Waveform (Amber) */}
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span
              className={
                activeTrack === 'future' && hasFutureAudio
                  ? 'font-medium text-amber-300'
                  : 'text-slate-500'
              }
            >
              Future You {hasFutureAudio ? '· Instant Voice Clone' : '· Ready to synthesize'}
            </span>
            {hasFutureAudio && (
              <span className="font-mono-studio text-[10px] text-amber-400/80">
                Zero-lag A/B toggle ready
              </span>
            )}
          </div>
          <div className="flex h-11 items-start gap-[3px]">
            {futurePeaks.map((p, idx) => {
              const barProg = idx / futurePeaks.length;
              const passed = barProg <= progress;
              const isFuture = activeTrack === 'future' && hasFutureAudio;
              return (
                <div
                  key={idx}
                  className="flex-1 rounded-full transition-colors duration-100"
                  style={{
                    height: `${Math.max(14, Math.round(p * 100))}%`,
                    backgroundColor: !hasFutureAudio
                      ? 'rgba(245, 158, 11, 0.08)'
                      : isFuture
                        ? passed
                          ? '#F59E0B'
                          : 'rgba(245, 158, 11, 0.30)'
                        : 'rgba(245, 158, 11, 0.13)',
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Playback Controls */}
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            disabled={!audioReady}
            onClick={togglePlay}
            className={`inline-flex items-center gap-2.5 rounded-full px-6 py-3 text-sm font-semibold transition active:scale-95 ${
              activeTrack === 'future' && hasFutureAudio
                ? 'bg-amber-400 text-[#0B0C0F] hover:bg-amber-300'
                : 'bg-white text-[#0B0C0F] hover:bg-slate-200'
            }`}
          >
            {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
            {isPlaying ? 'Pause' : activeTrack === 'future' ? 'Play Future You' : 'Play Your Take'}
          </button>

          <p className="hidden text-xs text-slate-400 sm:block">
            {hasFutureAudio
              ? 'Tip: Tap Your Take ↔ Future You while playing to hear the contrast mid-sentence.'
              : 'Listen to your take, then tap below to hear Future You say it.'}
          </p>
        </div>
      </div>

      {/* STEP 3: 1-Tap Consent Hook (shown when Future You not unlocked yet) */}
      {!hasFutureAudio && (
        <div className="rounded-3xl border border-amber-500/30 bg-gradient-to-b from-amber-500/10 to-[#13151B] p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-lg font-semibold text-white">
                Want to hear Future You deliver this with better pacing?
              </h3>
              <p className="mt-1 text-xs text-slate-300">
                No second recording needed — we use your take above to synthesize a 15-second Future You preview.
              </p>
            </div>
            <Volume2 className="h-6 w-6 shrink-0 text-amber-400" />
          </div>

          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-[#0B0C0F]/70 p-3.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-white/20 accent-amber-400"
            />
            <span>
              Use my recording above to preview Future Me.{' '}
              <span className="text-slate-500">(Consent logged; audio stays private and is never shared.)</span>
            </span>
          </label>

          {synthesisError && (
            <p className="mt-3 text-xs text-red-300">{synthesisError}</p>
          )}

          <button
            type="button"
            disabled={!consentChecked || isSynthesizing}
            onClick={onRequestFutureYou}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-amber-400 py-3.5 text-sm font-semibold text-[#0B0C0F] shadow-[0_0_30px_rgba(245,158,11,0.3)] transition hover:bg-amber-300 disabled:opacity-50"
          >
            {isSynthesizing ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#0B0C0F]/25 border-t-[#0B0C0F]" />
                Synthesizing Future You (Instant Voice Clone)…
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Hear Future You Say This
              </>
            )}
          </button>
        </div>
      )}

      {/* 3 Core Vocal Metrics (Max 3 at once; raw jargon tucked in Details) */}
      <div className="rounded-3xl border border-white/10 bg-[#13151B] p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Vocal Snapshot · {activeTrack === 'future' && hasFutureAudio ? 'Future You Target' : 'Your Take'}
          </h3>
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
          >
            Details {showDetails ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: 'Pacing', val: displayedMetrics.pacing, base: diagnosis.metrics.pacing },
            { label: 'Pause Control', val: displayedMetrics.pauseControl, base: diagnosis.metrics.pauseControl },
            { label: 'Vocal Energy', val: displayedMetrics.vocalEnergy, base: diagnosis.metrics.vocalEnergy },
          ].map((m) => (
            <div key={m.label} className="rounded-2xl border border-white/[0.06] bg-[#0B0C0F]/70 p-4">
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-xs font-medium text-slate-300">{m.label}</span>
                <span
                  className={`font-mono-studio text-sm font-semibold ${
                    activeTrack === 'future' && hasFutureAudio ? 'text-amber-300' : 'text-slate-200'
                  }`}
                >
                  {m.val}
                  {activeTrack === 'future' && hasFutureAudio && m.val > m.base && (
                    <span className="ml-1 text-[11px] text-emerald-400">+{m.val - m.base}</span>
                  )}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.07]">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    activeTrack === 'future' && hasFutureAudio ? 'bg-amber-400' : 'bg-slate-300'
                  }`}
                  style={{ width: `${m.val}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        {showDetails && (
          <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl border border-white/[0.06] bg-[#0B0C0F]/50 p-4 font-mono-studio text-xs text-slate-400 sm:grid-cols-4">
            <div>
              <div className="text-[10px] uppercase text-slate-500">Speaking Rate</div>
              <div className="mt-0.5 text-slate-200">{diagnosis.acoustics.wpm} WPM</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-500">Noise Floor</div>
              <div className="mt-0.5 text-slate-200">
                {diagnosis.acoustics.noiseFloorDb} dBFS {diagnosis.acoustics.isNoisy ? '(Denoise ON)' : '(Clean)'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-500">Fillers Cut</div>
              <div className="mt-0.5 text-slate-200">{diagnosis.acoustics.fillerCount} detected</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-500">Avg Pause</div>
              <div className="mt-0.5 text-slate-200">{diagnosis.acoustics.avgPauseSec}s</div>
            </div>
          </div>
        )}
      </div>

      {/* BOTTOM HALF: Teleprompter Annotated Script + Coaching Callouts */}
      <div className="rounded-3xl border border-white/10 bg-[#13151B] p-6 sm:p-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Teleprompter Script · {activeTrack === 'future' && hasFutureAudio ? 'Future You Cadence' : 'Your Take'}
          </h3>
          <div className="flex items-center gap-3 text-[11px] text-slate-500">
            <span className="line-through">filler</span>
            <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 font-mono-studio text-[10px] text-amber-300">
              [pause]
            </span>
            <span className="border-b border-amber-400 text-slate-300">power word</span>
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.06] bg-[#0B0C0F]/80 p-5 sm:p-6">
          {renderTokens(
            activeTrack === 'future' && hasFutureAudio
              ? diagnosis.annotatedFuture
              : diagnosis.annotatedOriginal
          )}
        </div>

        {/* Top 2-3 Crisp Coaching Callouts */}
        <div className="mt-5 space-y-2.5">
          {diagnosis.coachingCallouts.slice(0, 3).map((callout, idx) => (
            <div
              key={idx}
              className="flex items-start gap-3 rounded-xl border border-white/[0.06] bg-[#0B0C0F]/50 px-4 py-3 text-sm text-slate-300"
            >
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-[11px] font-semibold text-amber-300">
                {idx + 1}
              </span>
              <span>{callout}</span>
            </div>
          ))}
        </div>

        {/* Word-Choice Diff */}
        {diagnosis.wordUpgrades.length > 0 && (
          <div className="mt-5 border-t border-white/[0.07] pt-5">
            <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Word-Choice Upgrades
            </div>
            <div className="space-y-3">
              {diagnosis.wordUpgrades.slice(0, 2).map((u, idx) => (
                <div key={idx} className="rounded-2xl border border-white/[0.06] bg-[#0B0C0F]/60 p-4 text-xs">
                  <div className="text-slate-500 line-through">{u.before}</div>
                  <div className="mt-1.5 font-medium text-amber-200">→ {u.after}</div>
                  <div className="mt-1.5 text-slate-400">{u.reason}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Step 4 -> Step 5 Transition CTA (Peak Motivation) */}
      {hasFutureAudio && (
        <div className="rounded-3xl border border-amber-500/35 bg-gradient-to-r from-amber-500/15 via-[#13151B] to-[#13151B] p-6">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-amber-300">
                <ShieldCheck className="h-4 w-4" />
                {hasListenedFuture ? 'You just heard what’s possible.' : 'Ready to lock this voice in?'}
              </div>
              <h3 className="mt-1 text-lg font-semibold text-white">
                Train your real voice to match Future You
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                10 minutes/day of hands-free shadowing builds lasting vocal muscle memory in 30 days.
              </p>
            </div>
            <button
              type="button"
              onClick={onProceedToCommitment}
              className="inline-flex shrink-0 items-center gap-2 rounded-full bg-amber-400 px-6 py-3.5 text-sm font-semibold text-[#0B0C0F] shadow-[0_0_28px_rgba(245,158,11,0.35)] transition hover:bg-amber-300"
            >
              Build My 30-Day Plan
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          {session.consentAccepted && (
            <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500">
              <Check className="h-3 w-3 text-emerald-400" />
              Voice clone preview unlocked · Keep your real voice improving with daily shadowing
            </div>
          )}
        </div>
      )}
    </div>
  );
};
