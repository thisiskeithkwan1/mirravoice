import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, Flame, TrendingUp, Clock, Mic } from 'lucide-react';
import { DualBufferABPlayer } from '../lib/audioEngine';
import { CommitmentPlan, PracticeProgress, SessionRecord } from '../types';

interface ProofScreenProps {
  sessions: SessionRecord[];
  progress: PracticeProgress;
  commitment: CommitmentPlan | null;
  onGoToBooth: () => void;
  onOpenSession: (session: SessionRecord) => void;
}

export const ProofScreen: React.FC<ProofScreenProps> = ({
  sessions,
  progress,
  commitment,
  onGoToBooth,
  onOpenSession,
}) => {
  // Compare earliest recording (Day 1) vs latest recording (or Studio Demo Day 1 vs Day 14)
  const day1Session = sessions.length > 0 ? sessions[sessions.length - 1] : null;
  const latestSession = sessions.length > 0 ? sessions[0] : null;

  const day1Url = day1Session?.originalAudioUrl || './demos/pitch_current.mp3';
  const todayUrl =
    sessions.length > 1 && latestSession
      ? latestSession.originalAudioUrl
      : latestSession?.futureAudioUrl || './demos/pitch_future.mp3';

  const [activeSide, setActiveSide] = useState<'current' | 'future'>('current');
  const [isPlaying, setIsPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const playerRef = useRef<DualBufferABPlayer | null>(null);

  useEffect(() => {
    const p = new DualBufferABPlayer();
    playerRef.current = p;
    p.setCallbacks(
      () => {},
      () => setIsPlaying(false)
    );
    let cancelled = false;
    p.load(day1Url, todayUrl)
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
      p.dispose();
    };
  }, [day1Url, todayUrl]);

  const toggleSide = async (side: 'current' | 'future') => {
    setActiveSide(side);
    playerRef.current?.setActiveTrack(side);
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
      playerRef.current.setActiveTrack(activeSide);
      await playerRef.current.play();
      setIsPlaying(true);
    }
  };

  const hoursLogged = Number((progress.totalMinutes / 60).toFixed(1));
  const masteryPct = Math.min(100, Math.round((progress.totalMinutes / 600) * 100)); // 10 hrs = 600 min

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-20 pt-4">
      <div>
        <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#13151B] px-3 py-1 text-xs font-medium text-slate-300">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          The Proof Screen · Real Voice Transformation
        </div>
        <h2 className="mt-2 font-serif-teleprompter text-2xl font-medium text-white sm:text-3xl">
          Day 1 vs. Today — Zero AI.
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          Hearing undeniable real-world improvement in your own unedited voice is how the habit sticks.
        </p>
      </div>

      {/* Pinned Day 1 vs Today Comparison Card */}
      <div className="rounded-3xl border border-amber-500/25 bg-[#13151B] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-amber-300">
            Pinned Vocal Proof
          </span>
          <span className="font-mono-studio text-xs text-slate-400">
            {sessions.length > 1 ? `${sessions.length} takes recorded` : 'Sample Baseline vs. Target'}
          </span>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2 rounded-2xl border border-white/[0.08] bg-[#0B0C0F] p-1.5">
          <button
            type="button"
            onClick={() => toggleSide('current')}
            className={`rounded-xl py-3 text-sm font-semibold transition ${
              activeSide === 'current'
                ? 'bg-slate-200 text-[#0B0C0F]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Day 1 Take
          </button>
          <button
            type="button"
            onClick={() => toggleSide('future')}
            className={`rounded-xl py-3 text-sm font-semibold transition ${
              activeSide === 'future'
                ? 'bg-amber-400 text-[#0B0C0F]'
                : 'text-amber-300/80 hover:bg-amber-500/10'
            }`}
          >
            {sessions.length > 1 ? 'Latest Real Take' : 'Day 14 Target'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            disabled={!ready}
            onClick={togglePlay}
            className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#0B0C0F] hover:bg-amber-400"
          >
            {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
            {isPlaying ? 'Pause Proof' : 'Hear Day 1 vs. Today'}
          </button>

          <button
            type="button"
            onClick={onGoToBooth}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#0B0C0F] px-5 py-2.5 text-xs font-semibold text-slate-200 hover:border-amber-400/50 hover:text-amber-300"
          >
            <Mic className="h-3.5 w-3.5" />
            Record Today’s Check-In
          </button>
        </div>
      </div>

      {/* 30-Day Motor Skill Stats */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-[#13151B] p-5">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Clock className="h-4 w-4 text-amber-400" />
            Motor-Skill Hours
          </div>
          <div className="mt-2 font-mono-studio text-2xl font-bold text-white">
            {hoursLogged} <span className="text-sm font-normal text-slate-500">/ 10.0 hrs</span>
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div className="h-full rounded-full bg-amber-400" style={{ width: `${Math.max(4, masteryPct)}%` }} />
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#13151B] p-5">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Flame className="h-4 w-4 text-amber-400" />
            Practice Streak
          </div>
          <div className="mt-2 font-mono-studio text-2xl font-bold text-white">
            {progress.streakDays}{' '}
            <span className="text-sm font-normal text-slate-500">
              {progress.streakDays === 1 ? 'day' : 'days'}
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {commitment ? `Daily goal: ${commitment.dailyTime}` : '10 min/day target'}
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#13151B] p-5">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <TrendingUp className="h-4 w-4 text-emerald-400" />
            Rehearsals Logged
          </div>
          <div className="mt-2 font-mono-studio text-2xl font-bold text-white">
            {progress.sessionsCompleted}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {commitment?.trialActive ? '14-Day Pro Trial Active' : 'Free Preview Tier'}
          </div>
        </div>
      </div>

      {/* Rehearsal History */}
      <div className="rounded-3xl border border-white/10 bg-[#13151B] p-6">
        <h3 className="mb-4 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Recent Takes
        </h3>
        {sessions.length === 0 ? (
          <p className="text-sm text-slate-500">
            Your recorded takes will appear here so you can compare your real progress over 30 days.
          </p>
        ) : (
          <div className="space-y-2.5">
            {sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onOpenSession(s)}
                className="flex w-full items-center justify-between rounded-2xl border border-white/[0.06] bg-[#0B0C0F]/70 px-4 py-3 text-left transition hover:border-white/20"
              >
                <div>
                  <div className="text-sm font-medium text-white">
                    {s.scenarioLabel}{' '}
                    {s.isDemo && (
                      <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                        Demo
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {new Date(s.createdAt).toLocaleString()} · Pacing {s.diagnosis.metrics.pacing} · Pauses{' '}
                    {s.diagnosis.metrics.pauseControl}
                  </div>
                </div>
                <span className="text-xs font-medium text-amber-300">Open Mirror →</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
