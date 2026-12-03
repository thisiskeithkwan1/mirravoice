export type ScenarioId =
  | 'investor_pitch'
  | 'pricing_negotiation'
  | 'job_interview'
  | 'camera_intro'
  | 'difficult_ask'
  | 'freeform';

export type ScreenId = 'booth' | 'mirror' | 'gym' | 'proof';

export interface AnnotatedToken {
  text: string;
  type: 'normal' | 'filler' | 'pause' | 'power';
  note?: string;
}

export interface WordUpgrade {
  before: string;
  after: string;
  reason: string;
}

export interface AcousticDetails {
  durationSec: number;
  wpm: number;
  noiseFloorDb: number;
  isNoisy: boolean;
  fillerCount: number;
  pauseCount: number;
  avgPauseSec: number;
}

export interface DiagnosisResult {
  transcript: string;
  annotatedOriginal: AnnotatedToken[];
  annotatedFuture: AnnotatedToken[];
  previewScript: string;
  metrics: {
    pacing: number; // 0-100
    pauseControl: number; // 0-100
    vocalEnergy: number; // 0-100
  };
  futureMetrics: {
    pacing: number;
    pauseControl: number;
    vocalEnergy: number;
  };
  acoustics: AcousticDetails;
  wordUpgrades: WordUpgrade[];
  coachingCallouts: string[];
  chunks: {
    id: string;
    text: string;
    cue: string;
    startRatio: number;
    endRatio: number;
  }[];
  sourceMode: 'backend' | 'byok' | 'studio-demo' | 'local-acoustic';
}

export interface SessionRecord {
  id: string;
  scenarioId: ScenarioId;
  scenarioLabel: string;
  createdAt: string;
  originalAudioUrl: string;
  futureAudioUrl: string | null;
  diagnosis: DiagnosisResult;
  consentAccepted: boolean;
  isDemo: boolean;
}

export interface CommitmentPlan {
  committed: boolean;
  dailyTime: string;
  scenarioId: ScenarioId;
  trialActive: boolean;
  planTier: 'monthly' | 'annual';
  startedAt: string;
}

export interface PracticeProgress {
  totalMinutes: number;
  sessionsCompleted: number;
  streakDays: number;
  lastPracticedDate: string | null;
  day1SessionId: string | null;
  latestSessionId: string | null;
}

export interface StudioSettings {
  backendUrl: string;
  geminiApiKey: string;
  elevenLabsApiKey: string;
  stripeCheckoutUrl: string;
}

export interface ScenarioPreset {
  id: ScenarioId;
  label: string;
  shortLabel: string;
  promptHint: string;
  stakesTag: string;
  demoCurrentUrl: string;
  demoFutureUrl: string;
  demoDiagnosis: DiagnosisResult;
}
