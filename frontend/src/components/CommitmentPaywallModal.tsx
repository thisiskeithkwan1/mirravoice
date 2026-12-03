import React, { useState } from 'react';
import { X, Clock, Flame, Check, ShieldCheck, Sparkles, ArrowRight } from 'lucide-react';
import { CommitmentPlan, ScenarioId } from '../types';

interface CommitmentPaywallModalProps {
  isOpen: boolean;
  scenarioId: ScenarioId;
  scenarioLabel: string;
  stripeCheckoutUrl: string;
  onClose: () => void;
  onComplete: (plan: CommitmentPlan) => void;
}

const TIME_SLOTS = [
  { id: '08:30', label: '8:30 AM', tag: 'Before work' },
  { id: '12:30', label: '12:30 PM', tag: 'Pre-meeting' },
  { id: '18:00', label: '6:00 PM', tag: 'After wrap-up' },
  { id: '21:00', label: '9:00 PM', tag: 'Evening quiet' },
];

export const CommitmentPaywallModal: React.FC<CommitmentPaywallModalProps> = ({
  isOpen,
  scenarioId,
  scenarioLabel,
  stripeCheckoutUrl,
  onClose,
  onComplete,
}) => {
  const [step, setStep] = useState<'commit' | 'paywall'>('commit');
  const [dailyTime, setDailyTime] = useState('08:30');
  const [planTier, setPlanTier] = useState<'annual' | 'monthly'>('annual');

  if (!isOpen) return null;

  const handleStartTrial = () => {
    const plan: CommitmentPlan = {
      committed: true,
      dailyTime,
      scenarioId,
      trialActive: true,
      planTier,
      startedAt: new Date().toISOString(),
    };
    if (stripeCheckoutUrl.trim()) {
      window.open(stripeCheckoutUrl.trim(), '_blank', 'noopener,noreferrer');
    }
    onComplete(plan);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div className="relative w-full max-w-lg overflow-hidden rounded-3xl border border-white/15 bg-[#13151B] shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 rounded-full p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        {step === 'commit' ? (
          <div className="p-6 sm:p-8">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300">
              <Flame className="h-3.5 w-3.5" />
              Step 5 · The Commitment Bridge
            </div>
            <h2 className="font-serif-teleprompter text-2xl font-medium text-white sm:text-3xl">
              Voice is a motor skill — not a one-time trick.
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              Vocal coaching research shows <span className="font-semibold text-white">10 minutes a day for 30 days (~10–15 hours)</span> builds permanent breath, pause, and cadence muscle memory that holds up under real-world pressure.
            </p>

            {/* Research Visual Curve */}
            <div className="my-5 rounded-2xl border border-white/[0.08] bg-[#0B0C0F] p-4">
              <div className="mb-3 flex items-center justify-between text-xs text-slate-400">
                <span>30-Day Vocal Muscle Memory Curve</span>
                <span className="font-mono-studio text-amber-300">10 min/day</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl border border-white/[0.06] bg-[#13151B] p-3">
                  <div className="font-mono-studio text-xs text-slate-400">Day 1</div>
                  <div className="mt-1 text-sm font-semibold text-white">Hear the Gap</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Spot fillers & speed</div>
                </div>
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3">
                  <div className="font-mono-studio text-xs text-amber-300">Day 14</div>
                  <div className="mt-1 text-sm font-semibold text-white">Audible Shift</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">Pauses feel natural</div>
                </div>
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                  <div className="font-mono-studio text-xs text-amber-300">Day 30</div>
                  <div className="mt-1 text-sm font-semibold text-amber-200">Locked In</div>
                  <div className="mt-0.5 text-[11px] text-slate-300">Automatic on Zoom</div>
                </div>
              </div>
            </div>

            {/* Daily Practice Time Picker */}
            <div className="mb-6">
              <label className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                Pick your daily 10-minute rehearsal window:
              </label>
              <div className="grid grid-cols-2 gap-2">
                {TIME_SLOTS.map((slot) => (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => setDailyTime(slot.id)}
                    className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
                      dailyTime === slot.id
                        ? 'border-amber-400 bg-amber-500/15 text-white'
                        : 'border-white/10 bg-[#0B0C0F] text-slate-400 hover:border-white/20'
                    }`}
                  >
                    <div className="text-sm font-semibold">{slot.label}</div>
                    <div className="text-[11px] text-slate-400">{slot.tag}</div>
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setStep('paywall')}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-amber-400 py-3.5 text-sm font-semibold text-[#0B0C0F] shadow-[0_0_28px_rgba(245,158,11,0.35)] transition hover:bg-amber-300"
            >
              I Commit to 10 Min/Day
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="p-6 sm:p-8">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300">
              <Sparkles className="h-3.5 w-3.5" />
              14-Day Free Trial · Cancel Anytime
            </div>
            <h2 className="font-serif-teleprompter text-2xl font-medium text-white sm:text-3xl">
              Master your {scenarioLabel} in 10 min/day.
            </h2>
            <p className="mt-1.5 text-xs text-slate-400">
              Two full weeks to hear your real, unedited voice transform before you pay a cent.
            </p>

            {/* Benefits */}
            <ul className="my-5 space-y-2.5 text-sm text-slate-200">
              {[
                'Hands-free Shadowing Gym with real-time Pacing, Pause & Energy match rings',
                'Unlimited high-stakes script rehearsals & Instant Voice Clone previews',
                'Day 1 vs. Today Proof tracker so you hear undeniable real-world progress',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-300">
                    <Check className="h-3 w-3" />
                  </span>
                  <span className="text-xs leading-relaxed sm:text-sm">{item}</span>
                </li>
              ))}
            </ul>

            {/* Plan Selector */}
            <div className="mb-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPlanTier('annual')}
                className={`relative rounded-2xl border p-4 text-left transition ${
                  planTier === 'annual'
                    ? 'border-amber-400 bg-amber-500/15'
                    : 'border-white/10 bg-[#0B0C0F] hover:border-white/20'
                }`}
              >
                <span className="absolute -top-2.5 right-3 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-[#0B0C0F]">
                  SAVE 35%
                </span>
                <div className="text-xs font-medium text-slate-300">Annual Pro</div>
                <div className="mt-1 text-xl font-bold text-white">
                  $12.40<span className="text-xs font-normal text-slate-400">/mo</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">$149 billed yearly after trial</div>
              </button>

              <button
                type="button"
                onClick={() => setPlanTier('monthly')}
                className={`rounded-2xl border p-4 text-left transition ${
                  planTier === 'monthly'
                    ? 'border-amber-400 bg-amber-500/15'
                    : 'border-white/10 bg-[#0B0C0F] hover:border-white/20'
                }`}
              >
                <div className="text-xs font-medium text-slate-300">Monthly Pro</div>
                <div className="mt-1 text-xl font-bold text-white">
                  $19<span className="text-xs font-normal text-slate-400">/mo</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">Flexible monthly after trial</div>
              </button>
            </div>

            <button
              type="button"
              onClick={handleStartTrial}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-amber-400 py-3.5 text-sm font-semibold text-[#0B0C0F] shadow-[0_0_30px_rgba(245,158,11,0.35)] transition hover:bg-amber-300"
            >
              Start 14-Day Free Trial · $0 Due Today
            </button>

            <div className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              We’ll remind you 2 days before billing · Daily reminder set for {dailyTime}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
