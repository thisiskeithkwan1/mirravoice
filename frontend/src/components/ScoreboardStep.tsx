import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, TrendingUp, Mic, RotateCcw, Sparkles } from 'lucide-react';
import { DiagnosisResult } from '../types';

interface ScoreboardStepProps {
  take1AudioUrl: string;
  take1Diagnosis: DiagnosisResult;
  take2AudioUrl: string;
  take2Diagnosis: DiagnosisResult;
  futureAudioUrl: string | null;
  takeNumber: number;
  onPracticeAgain: () => void;
  onNewPitch: () => void;
}

type ListenChoice = 'take1' | 'take2' | 'future';

export const ScoreboardStep: React.FC<ScoreboardStepProps> = ({
  take1AudioUrl,
  take1Diagnosis,
  take2AudioUrl,
  take2Diagnosis,
  futureAudioUrl,
  takeNumber,
  onPracticeAgain,
  onNewPitch,
}) => {
  const [selected, setSelected] = useState<ListenChoice>('take2');
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const avg = (m: DiagnosisResult['metrics']) =>
    Math.round((m.pacing + m.pauseControl + m.vocalEnergy) / 3);

  const score1 = avg(take1Diagnosis.metrics);
  const score2 = avg(take2Diagnosis.metrics);
  const delta = score2 - score1;

  const urlMap: Record<ListenChoice, string | null> = {
    take1: take1AudioUrl,
    take2: take2AudioUrl,
    future: futureAudioUrl,
  };

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const playChoice = (choice: ListenChoice) => {
    const url = urlMap[choice];
    if (!url) return;
    if (selected === choice && isPlaying && audioRef.current) {
      audioRef.current.pause();
      setIsPlaying(false);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(url);
    audioRef.current = audio;
    setSelected(choice);
    audio.onended = () => setIsPlaying(false);
    audio.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
  };

  const rows = [
    {
      label: 'Pacing',
      v1: take1Diagnosis.metrics.pacing,
      v2: take2Diagnosis.metrics.pacing,
    },
    {
      label: 'Pauses',
      v1: take1Diagnosis.metrics.pauseControl,
      v2: take2Diagnosis.metrics.pauseControl,
    },
    {
      label: 'Energy',
      v1: take1Diagnosis.metrics.vocalEnergy,
      v2: take2Diagnosis.metrics.vocalEnergy,
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pb-16 pt-4">
      {/* Score Comparison Hero */}
      <div className="rounded-3xl border border-amber-500/30 bg-gradient-to-b from-amber-500/12 to-[#13151B] p-6 text-center shadow-2xl">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300">
          <TrendingUp className="h-3.5 w-3.5" />
          Take 1 vs. Take {takeNumber} · Real Voice
        </div>

        <div className="mt-5 flex items-center justify-center gap-6">
          <div>
            <div className="text-xs text-slate-400">Take 1</div>
            <div className="font-mono-studio text-4xl font-bold text-slate-400">{score1}</div>
          </div>

          <div className="text-2xl text-slate-600">→</div>

          <div>
            <div className="text-xs text-amber-300">Take {takeNumber}</div>
            <div className="font-mono-studio text-5xl font-bold text-white">{score2}</div>
          </div>
        </div>

        <div className="mt-3">
          <span
            className={`inline-flex rounded-full px-3 py-1 font-mono-studio text-xs font-semibold ${
              delta > 0
                ? 'bg-emerald-500/15 text-emerald-300'
                : delta === 0
                  ? 'bg-white/10 text-slate-300'
                  : 'bg-amber-500/15 text-amber-300'
            }`}
          >
            {delta > 0
              ? `+${delta} pts sharper — zero AI`
              : delta === 0
                ? 'Steady score — slow down on pauses to break higher'
                : `${delta} pts — try slowing down 15% on the [pause] cues`}
          </span>
        </div>

        {/* 3 Clean Metric Bars */}
        <div className="mt-6 space-y-3 text-left">
          {rows.map((r) => {
            const diff = r.v2 - r.v1;
            return (
              <div key={r.label} className="rounded-2xl border border-white/[0.06] bg-[#0B0C0F]/70 p-3.5">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-300">{r.label}</span>
                  <span className="font-mono-studio text-slate-400">
                    {r.v1} → <span className="font-semibold text-white">{r.v2}</span>
                    {diff !== 0 && (
                      <span className={`ml-1.5 ${diff > 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                        ({diff > 0 ? `+${diff}` : diff})
                      </span>
                    )}
                  </span>
                </div>
                <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-slate-500/60"
                    style={{ width: `${r.v1}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-amber-400 transition-all duration-500"
                    style={{ width: `${r.v2}%`, opacity: 0.9 }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3-Way Audio Comparison */}
      <div className="rounded-3xl border border-white/10 bg-[#13151B] p-5">
        <div className="mb-3 text-xs font-medium text-slate-400">Hear the Difference</div>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: 'take1', label: 'Take 1' },
              { id: 'take2', label: `Take ${takeNumber}` },
              { id: 'future', label: 'Future You' },
            ] as { id: ListenChoice; label: string }[]
          ).map((item) => {
            const active = selected === item.id && isPlaying;
            const disabled = !urlMap[item.id];
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => playChoice(item.id)}
                className={`flex items-center justify-center gap-1.5 rounded-2xl border py-3 text-xs font-semibold transition ${
                  active
                    ? item.id === 'future'
                      ? 'border-amber-400 bg-amber-400 text-[#0B0C0F]'
                      : 'border-white bg-white text-[#0B0C0F]'
                    : 'border-white/10 bg-[#0B0C0F] text-slate-300 hover:border-white/25 disabled:opacity-35'
                }`}
              >
                {active ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : item.id === 'future' ? (
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Take 2 Feedback */}
        {take2Diagnosis.coachingCallouts.length > 0 && (
          <div className="mt-4 space-y-1.5 border-t border-white/[0.07] pt-3.5 text-xs text-slate-300">
            {take2Diagnosis.coachingCallouts.slice(0, 2).map((tip, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                <span>{tip}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={onPracticeAgain}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-amber-400 py-3.5 text-sm font-semibold text-[#0B0C0F] hover:bg-amber-300"
        >
          <Mic className="h-4 w-4" />
          Beat Score (Take {takeNumber + 1})
        </button>
        <button
          type="button"
          onClick={onNewPitch}
          className="inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-[#13151B] py-3.5 text-sm font-semibold text-slate-200 hover:border-white/30 hover:text-white"
        >
          <RotateCcw className="h-4 w-4" />
          New Pitch
        </button>
      </div>
    </div>
  );
};
