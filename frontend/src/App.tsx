import React, { useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import { RecordStep } from './components/RecordStep';
import { CompareTeleprompterStep } from './components/CompareTeleprompterStep';
import { ScoreboardStep } from './components/ScoreboardStep';
import { SettingsModal } from './components/SettingsModal';
import { getScenarioPreset } from './data/scenarios';
import { generateFutureYouPreview, runDiagnosisPipeline } from './lib/aiPipeline';
import { loadSettings, saveSettings } from './lib/storage';
import { DiagnosisResult, SessionRecord, StudioSettings } from './types';

type FlowStep = 'record' | 'compare' | 'scoreboard';

export default function App() {
  const [step, setStep] = useState<FlowStep>('record');
  const [settings, setSettings] = useState<StudioSettings>(() => loadSettings());
  const [autoClone, setAutoClone] = useState(true);
  const [showSettings, setShowSettings] = useState(false);

  const [session, setSession] = useState<SessionRecord | null>(null);
  const [takeNumber, setTakeNumber] = useState(2);
  const [take2AudioUrl, setTake2AudioUrl] = useState<string | null>(null);
  const [take2Diagnosis, setTake2Diagnosis] = useState<DiagnosisResult | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStage, setProcessingStage] = useState('Analyzing your pitch…');
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [isScoringTake2, setIsScoringTake2] = useState(false);
  const [apiNotice, setApiNotice] = useState<string | null>(null);

  const take1BlobRef = useRef<Blob | null>(null);
  const take1BackendIdRef = useRef<string | undefined>(undefined);

  const handleTake1Complete = async (blob: Blob, _durationSec: number, liveTranscript: string) => {
    const preset = getScenarioPreset('investor_pitch');
    take1BlobRef.current = blob;
    take1BackendIdRef.current = undefined;
    setApiNotice(null);
    setIsProcessing(true);
    setProcessingStage('Uploading & analyzing with Gemini…');

    try {
      const { diagnosis, backendSessionId } = await runDiagnosisPipeline({
        blob,
        scenarioId: 'investor_pitch',
        liveTranscript,
        settings,
      });
      take1BackendIdRef.current = backendSessionId;

      let futureAudioUrl: string | null = null;
      if (autoClone) {
        setProcessingStage('Cloning your voice with ElevenLabs…');
        try {
          const preview = await generateFutureYouPreview({
            blob,
            scenarioId: 'investor_pitch',
            diagnosis,
            settings,
            backendSessionId,
          });
          futureAudioUrl = preview.futureAudioUrl;
        } catch (err) {
          setApiNotice(err instanceof Error ? `Voice clone note: ${err.message}` : 'Voice clone unavailable');
          futureAudioUrl = null;
        }
      }

      setSession({
        id: `sess_${Date.now().toString(36)}`,
        scenarioId: 'investor_pitch',
        scenarioLabel: preset.label,
        createdAt: new Date().toISOString(),
        originalAudioUrl: URL.createObjectURL(blob),
        futureAudioUrl,
        diagnosis,
        consentAccepted: autoClone,
        isDemo: false,
      });
      setTakeNumber(2);
      setStep('compare');
    } catch (err) {
      setApiNotice(
        err instanceof Error ? `Using local fallback (${err.message})` : 'Using local fallback'
      );
      const { diagnosis } = await runDiagnosisPipeline({
        blob,
        scenarioId: 'investor_pitch',
        liveTranscript,
        settings: { ...settings, backendUrl: '', geminiApiKey: '' },
      });
      setSession({
        id: `sess_${Date.now().toString(36)}`,
        scenarioId: 'investor_pitch',
        scenarioLabel: preset.label,
        createdAt: new Date().toISOString(),
        originalAudioUrl: URL.createObjectURL(blob),
        futureAudioUrl: preset.demoFutureUrl,
        diagnosis,
        consentAccepted: autoClone,
        isDemo: false,
      });
      setTakeNumber(2);
      setStep('compare');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleLoadDemo = () => {
    const preset = getScenarioPreset('investor_pitch');
    take1BlobRef.current = null;
    take1BackendIdRef.current = undefined;
    setSession({
      id: `demo_${Date.now().toString(36)}`,
      scenarioId: 'investor_pitch',
      scenarioLabel: preset.label,
      createdAt: new Date().toISOString(),
      originalAudioUrl: preset.demoCurrentUrl,
      futureAudioUrl: preset.demoFutureUrl,
      diagnosis: preset.demoDiagnosis,
      consentAccepted: true,
      isDemo: true,
    });
    setTakeNumber(2);
    setStep('compare');
  };

  const handleUnlockFutureYou = async () => {
    if (!session) return;
    setIsSynthesizing(true);
    try {
      const { futureAudioUrl } = await generateFutureYouPreview({
        blob: take1BlobRef.current,
        scenarioId: session.scenarioId,
        diagnosis: session.diagnosis,
        settings,
        backendSessionId: take1BackendIdRef.current,
      });
      setSession({ ...session, futureAudioUrl, consentAccepted: true });
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleTake2Recorded = async (blob: Blob, _durationSec: number, liveTranscript: string) => {
    if (!session) return;
    setIsScoringTake2(true);
    try {
      const { diagnosis } = await runDiagnosisPipeline({
        blob,
        scenarioId: session.scenarioId,
        liveTranscript,
        settings,
      });
      setTake2AudioUrl(URL.createObjectURL(blob));
      setTake2Diagnosis(diagnosis);
      setStep('scoreboard');
    } catch {
      const { diagnosis } = await runDiagnosisPipeline({
        blob,
        scenarioId: session.scenarioId,
        liveTranscript,
        settings: { ...settings, backendUrl: '', geminiApiKey: '' },
      });
      setTake2AudioUrl(URL.createObjectURL(blob));
      setTake2Diagnosis(diagnosis);
      setStep('scoreboard');
    } finally {
      setIsScoringTake2(false);
    }
  };

  const handleReset = () => {
    setSession(null);
    setTake2AudioUrl(null);
    setTake2Diagnosis(null);
    setTakeNumber(2);
    setStep('record');
  };

  const stepIndex = step === 'record' ? 1 : step === 'compare' ? 2 : 3;

  return (
    <div className="min-h-screen bg-[#0B0C0F] text-[#F1F3F5]">
      {/* Minimal Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#0B0C0F]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-xl items-center justify-between px-4">
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-2 text-sm font-semibold tracking-tight text-white"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-400 text-[#0B0C0F]">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current">
                <rect x="4" y="8" width="2.5" height="8" rx="1.25" />
                <rect x="9" y="4" width="2.5" height="16" rx="1.25" />
                <rect x="14" y="6" width="2.5" height="12" rx="1.25" />
                <rect x="19" y="9" width="2" height="6" rx="1" />
              </svg>
            </span>
            MirraVoice
          </button>

          {/* Subtle 3-Step Indicator */}
          <div className="flex items-center gap-1.5 font-mono-studio text-[11px] text-slate-500">
            <span className={stepIndex === 1 ? 'font-semibold text-amber-300' : 'text-slate-500'}>
              1 Record
            </span>
            <span>·</span>
            <span className={stepIndex === 2 ? 'font-semibold text-amber-300' : 'text-slate-500'}>
              2 Teleprompter
            </span>
            <span>·</span>
            <span className={stepIndex === 3 ? 'font-semibold text-amber-300' : 'text-slate-500'}>
              3 Score
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowSettings(true)}
            aria-label="Settings"
            className="rounded-full p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main>
        {apiNotice && (
          <div className="mx-auto mt-3 max-w-xl px-4">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-center text-xs text-amber-200">
              {apiNotice}
            </div>
          </div>
        )}
        {step === 'record' && (
          <RecordStep
            autoClone={autoClone}
            onToggleAutoClone={setAutoClone}
            onRecordingComplete={handleTake1Complete}
            onLoadDemo={handleLoadDemo}
            isProcessing={isProcessing}
            processingStage={processingStage}
          />
        )}

        {step === 'compare' && session && (
          <CompareTeleprompterStep
            session={session}
            takeNumber={takeNumber}
            isSynthesizing={isSynthesizing}
            isScoringTake2={isScoringTake2}
            onUnlockFutureYou={handleUnlockFutureYou}
            onTake2Recorded={handleTake2Recorded}
            onReset={handleReset}
          />
        )}

        {step === 'scoreboard' && session && take2AudioUrl && take2Diagnosis && (
          <ScoreboardStep
            take1AudioUrl={session.originalAudioUrl}
            take1Diagnosis={session.diagnosis}
            take2AudioUrl={take2AudioUrl}
            take2Diagnosis={take2Diagnosis}
            futureAudioUrl={session.futureAudioUrl}
            takeNumber={takeNumber}
            onPracticeAgain={() => {
              setTakeNumber((n) => n + 1);
              setStep('compare');
            }}
            onNewPitch={handleReset}
          />
        )}
      </main>

      <SettingsModal
        isOpen={showSettings}
        settings={settings}
        onSave={(next) => {
          setSettings(next);
          saveSettings(next);
        }}
        onClose={() => setShowSettings(false)}
      />
    </div>
  );
}
