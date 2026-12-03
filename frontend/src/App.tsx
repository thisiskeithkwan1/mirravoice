import React, { useEffect, useRef, useState } from 'react';
import { Mic, Sparkles, Dumbbell, TrendingUp, Settings } from 'lucide-react';
import { BoothScreen } from './components/BoothScreen';
import { MirrorScreen } from './components/MirrorScreen';
import { ShadowingGymScreen } from './components/ShadowingGymScreen';
import { ProofScreen } from './components/ProofScreen';
import { CommitmentPaywallModal } from './components/CommitmentPaywallModal';
import { SettingsModal } from './components/SettingsModal';
import { getScenarioPreset } from './data/scenarios';
import { generateFutureYouPreview, runDiagnosisPipeline } from './lib/aiPipeline';
import {
  loadAudioBlobUrl,
  loadCommitment,
  loadProgress,
  loadSessions,
  loadSettings,
  saveAudioBlob,
  saveCommitment,
  saveProgress,
  saveSessions,
  saveSettings,
} from './lib/storage';
import {
  CommitmentPlan,
  PracticeProgress,
  ScenarioId,
  ScreenId,
  SessionRecord,
  StudioSettings,
} from './types';

export default function App() {
  const [screen, setScreen] = useState<ScreenId>('booth');
  const [selectedScenario, setSelectedScenario] = useState<ScenarioId>('investor_pitch');
  const [settings, setSettings] = useState<StudioSettings>(() => loadSettings());
  const [commitment, setCommitment] = useState<CommitmentPlan | null>(() => loadCommitment());
  const [progress, setProgress] = useState<PracticeProgress>(() => loadProgress());
  const [sessions, setSessions] = useState<SessionRecord[]>(() => loadSessions());
  const [activeSession, setActiveSession] = useState<SessionRecord | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStage, setProcessingStage] = useState('Preparing studio audio…');
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [synthesisError, setSynthesisError] = useState<string | null>(null);

  const [showCommitmentModal, setShowCommitmentModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  // Keep raw recorded blob & backend session id in memory for Step 3 synthesis
  const activeBlobRef = useRef<Blob | null>(null);
  const activeBackendIdRef = useRef<string | undefined>(undefined);

  // Rehydrate stored audio blobs from IndexedDB on load
  useEffect(() => {
    (async () => {
      if (sessions.length === 0) return;
      const hydrated = await Promise.all(
        sessions.map(async (s) => {
          if (s.isDemo) return s;
          const orig = await loadAudioBlobUrl(`${s.id}_orig`);
          const fut = await loadAudioBlobUrl(`${s.id}_future`);
          return {
            ...s,
            originalAudioUrl: orig || s.originalAudioUrl,
            futureAudioUrl: fut || s.futureAudioUrl,
          };
        })
      );
      setSessions(hydrated);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistNewSession = (rec: SessionRecord) => {
    setActiveSession(rec);
    setSessions((prev) => {
      const next = [rec, ...prev.filter((x) => x.id !== rec.id)];
      saveSessions(next);
      return next;
    });
    setProgress((prev) => {
      const today = new Date().toISOString().slice(0, 10);
      const nextStreak = prev.lastPracticedDate === today ? Math.max(1, prev.streakDays) : prev.streakDays + 1;
      const next: PracticeProgress = {
        ...prev,
        sessionsCompleted: prev.sessionsCompleted + 1,
        streakDays: nextStreak,
        lastPracticedDate: today,
        day1SessionId: prev.day1SessionId || rec.id,
        latestSessionId: rec.id,
      };
      saveProgress(next);
      return next;
    });
  };

  const handleRecordingComplete = async (blob: Blob, _durationSec: number, liveTranscript: string) => {
    const preset = getScenarioPreset(selectedScenario);
    activeBlobRef.current = blob;
    activeBackendIdRef.current = undefined;
    setIsProcessing(true);
    setProcessingStage(
      settings.backendUrl
        ? 'Uploading & running ffmpeg + Gemini diagnosis…'
        : settings.geminiApiKey
          ? 'Running live Gemini multimodal audio diagnosis…'
          : 'Analyzing pacing, pauses, and room acoustics…'
    );

    try {
      const { diagnosis, backendSessionId } = await runDiagnosisPipeline({
        blob,
        scenarioId: selectedScenario,
        liveTranscript,
        settings,
      });
      activeBackendIdRef.current = backendSessionId;

      const sessionId = `sess_${Date.now().toString(36)}`;
      await saveAudioBlob(`${sessionId}_orig`, blob);
      const originalAudioUrl = URL.createObjectURL(blob);

      const rec: SessionRecord = {
        id: sessionId,
        scenarioId: selectedScenario,
        scenarioLabel: preset.label,
        createdAt: new Date().toISOString(),
        originalAudioUrl,
        futureAudioUrl: null,
        diagnosis,
        consentAccepted: false,
        isDemo: false,
      };

      persistNewSession(rec);
      setScreen('mirror');
    } catch (err) {
      // Graceful fallback to local acoustic mode if remote API errors
      const { diagnosis } = await runDiagnosisPipeline({
        blob,
        scenarioId: selectedScenario,
        liveTranscript,
        settings: { ...settings, backendUrl: '', geminiApiKey: '' },
      });
      const sessionId = `sess_${Date.now().toString(36)}`;
      await saveAudioBlob(`${sessionId}_orig`, blob);
      const rec: SessionRecord = {
        id: sessionId,
        scenarioId: selectedScenario,
        scenarioLabel: preset.label,
        createdAt: new Date().toISOString(),
        originalAudioUrl: URL.createObjectURL(blob),
        futureAudioUrl: null,
        diagnosis,
        consentAccepted: false,
        isDemo: false,
      };
      persistNewSession(rec);
      setSynthesisError(err instanceof Error ? `Remote API fallback: ${err.message}` : null);
      setScreen('mirror');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleLoadStudioDemo = (scenarioId: ScenarioId) => {
    const preset = getScenarioPreset(scenarioId);
    activeBlobRef.current = null;
    activeBackendIdRef.current = undefined;
    setSynthesisError(null);

    const rec: SessionRecord = {
      id: `demo_${scenarioId}_${Date.now().toString(36)}`,
      scenarioId,
      scenarioLabel: preset.label,
      createdAt: new Date().toISOString(),
      originalAudioUrl: preset.demoCurrentUrl,
      futureAudioUrl: preset.demoFutureUrl,
      diagnosis: preset.demoDiagnosis,
      consentAccepted: true,
      isDemo: true,
    };
    persistNewSession(rec);
    setScreen('mirror');
  };

  const handleRequestFutureYou = async () => {
    if (!activeSession) return;
    setIsSynthesizing(true);
    setSynthesisError(null);
    try {
      const { futureAudioUrl } = await generateFutureYouPreview({
        blob: activeBlobRef.current,
        scenarioId: activeSession.scenarioId,
        diagnosis: activeSession.diagnosis,
        settings,
        backendSessionId: activeBackendIdRef.current,
      });

      const updated: SessionRecord = {
        ...activeSession,
        futureAudioUrl,
        consentAccepted: true,
      };
      setActiveSession(updated);
      setSessions((prev) => {
        const next = prev.map((s) => (s.id === updated.id ? updated : s));
        saveSessions(next);
        return next;
      });
    } catch (err) {
      setSynthesisError(err instanceof Error ? err.message : 'Failed to generate Future You audio.');
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleCompleteCommitment = (plan: CommitmentPlan) => {
    setCommitment(plan);
    saveCommitment(plan);
    setShowCommitmentModal(false);
    setScreen('gym');
  };

  const handleCompleteWorkout = (minutesEarned: number) => {
    setProgress((prev) => {
      const today = new Date().toISOString().slice(0, 10);
      const next: PracticeProgress = {
        ...prev,
        totalMinutes: prev.totalMinutes + minutesEarned,
        streakDays: prev.lastPracticedDate === today ? Math.max(1, prev.streakDays) : prev.streakDays + 1,
        lastPracticedDate: today,
      };
      saveProgress(next);
      return next;
    });
  };

  const navItems: { id: ScreenId; label: string; icon: React.ReactNode }[] = [
    { id: 'booth', label: 'The Booth', icon: <Mic className="h-4 w-4" /> },
    { id: 'mirror', label: 'The Mirror', icon: <Sparkles className="h-4 w-4" /> },
    { id: 'gym', label: 'Shadowing Gym', icon: <Dumbbell className="h-4 w-4" /> },
    { id: 'proof', label: 'Proof', icon: <TrendingUp className="h-4 w-4" /> },
  ];

  const activeModeBadge = settings.backendUrl
    ? 'Live Backend'
    : settings.geminiApiKey || settings.elevenLabsApiKey
      ? 'Live BYOK AI'
      : 'Studio Ready';

  return (
    <div className="min-h-screen bg-[#0B0C0F] text-[#F1F3F5]">
      {/* Top Studio Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0B0C0F]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4">
          <button
            type="button"
            onClick={() => setScreen('booth')}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 text-[#0B0C0F] shadow-[0_0_18px_rgba(245,158,11,0.3)]">
              <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
                <rect x="3" y="9" width="2.5" height="6" rx="1.25" />
                <rect x="7.5" y="5" width="2.5" height="14" rx="1.25" />
                <rect x="12" y="3" width="2.5" height="18" rx="1.25" />
                <rect x="16.5" y="7" width="2.5" height="10" rx="1.25" />
                <rect x="20.5" y="10" width="2" height="4" rx="1" />
              </svg>
            </div>
            <div>
              <span className="text-sm font-semibold tracking-tight text-white">MirraVoice</span>
              <span className="ml-2 hidden rounded-full border border-white/10 bg-[#13151B] px-2 py-0.5 text-[10px] font-medium text-slate-400 sm:inline-block">
                {activeModeBadge}
              </span>
            </div>
          </button>

          {/* Desktop 4-Screen Navigation */}
          <nav className="hidden items-center gap-1 rounded-full border border-white/[0.08] bg-[#13151B] p-1 md:flex">
            {navItems.map((item) => {
              const active = screen === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'mirror' && !activeSession) {
                      handleLoadStudioDemo(selectedScenario);
                      return;
                    }
                    setScreen(item.id);
                  }}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'bg-white text-[#0B0C0F]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setShowSettingsModal(true)}
            aria-label="Studio Settings"
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/10 bg-[#13151B] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-white/20 hover:text-white"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">API / Keys</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="pb-20 pt-4 md:pb-8">
        {screen === 'booth' && (
          <BoothScreen
            selectedScenario={selectedScenario}
            onSelectScenario={setSelectedScenario}
            onRecordingComplete={handleRecordingComplete}
            onLoadStudioDemo={handleLoadStudioDemo}
            isProcessing={isProcessing}
            processingStage={processingStage}
          />
        )}

        {screen === 'mirror' && activeSession && (
          <MirrorScreen
            session={activeSession}
            isSynthesizing={isSynthesizing}
            synthesisError={synthesisError}
            onRequestFutureYou={handleRequestFutureYou}
            onProceedToCommitment={() => {
              if (commitment?.trialActive) {
                setScreen('gym');
              } else {
                setShowCommitmentModal(true);
              }
            }}
            onRecordAgain={() => setScreen('booth')}
          />
        )}

        {screen === 'gym' && (
          <ShadowingGymScreen
            session={activeSession}
            onCompleteWorkout={handleCompleteWorkout}
            onGoToBooth={() => setScreen('booth')}
            onGoToProof={() => setScreen('proof')}
          />
        )}

        {screen === 'proof' && (
          <ProofScreen
            sessions={sessions}
            progress={progress}
            commitment={commitment}
            onGoToBooth={() => setScreen('booth')}
            onOpenSession={(s) => {
              setActiveSession(s);
              setScreen('mirror');
            }}
          />
        )}
      </main>

      {/* Mobile Bottom 4-Screen Nav */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/[0.08] bg-[#0B0C0F]/95 px-2 py-2 backdrop-blur-xl md:hidden">
        <div className="grid grid-cols-4 gap-1">
          {navItems.map((item) => {
            const active = screen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'mirror' && !activeSession) {
                    handleLoadStudioDemo(selectedScenario);
                    return;
                  }
                  setScreen(item.id);
                }}
                className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition ${
                  active ? 'text-amber-300' : 'text-slate-500'
                }`}
              >
                {item.icon}
                <span>{item.label.replace('The ', '')}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals */}
      <CommitmentPaywallModal
        isOpen={showCommitmentModal}
        scenarioId={activeSession?.scenarioId ?? selectedScenario}
        scenarioLabel={activeSession?.scenarioLabel ?? getScenarioPreset(selectedScenario).label}
        stripeCheckoutUrl={settings.stripeCheckoutUrl}
        onClose={() => setShowCommitmentModal(false)}
        onComplete={handleCompleteCommitment}
      />

      <SettingsModal
        isOpen={showSettingsModal}
        settings={settings}
        onSave={(next) => {
          setSettings(next);
          saveSettings(next);
        }}
        onClose={() => setShowSettingsModal(false)}
      />
    </div>
  );
}
