import { CommitmentPlan, PracticeProgress, SessionRecord, StudioSettings } from '../types';

const KEYS = {
  SETTINGS: 'mirravoice_settings_v1',
  COMMITMENT: 'mirravoice_commitment_v1',
  PROGRESS: 'mirravoice_progress_v1',
  SESSIONS: 'mirravoice_sessions_v1',
};

export const DEFAULT_BACKEND_URL = 'https://wkt3h3mvws.us-east-1.awsapprunner.com';

export function loadSettings(): StudioSettings {
  try {
    const raw = localStorage.getItem(KEYS.SETTINGS);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        backendUrl: parsed.backendUrl?.trim() || DEFAULT_BACKEND_URL,
        geminiApiKey: parsed.geminiApiKey ?? '',
        elevenLabsApiKey: parsed.elevenLabsApiKey ?? '',
        stripeCheckoutUrl: parsed.stripeCheckoutUrl ?? '',
      };
    }
  } catch {}
  return {
    backendUrl: DEFAULT_BACKEND_URL,
    geminiApiKey: '',
    elevenLabsApiKey: '',
    stripeCheckoutUrl: '',
  };
}

export function saveSettings(settings: StudioSettings) {
  localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
}

export function loadCommitment(): CommitmentPlan | null {
  try {
    const raw = localStorage.getItem(KEYS.COMMITMENT);
    if (raw) return JSON.parse(raw);
  } catch {}
  return null;
}

export function saveCommitment(plan: CommitmentPlan) {
  localStorage.setItem(KEYS.COMMITMENT, JSON.stringify(plan));
}

export function loadProgress(): PracticeProgress {
  try {
    const raw = localStorage.getItem(KEYS.PROGRESS);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    totalMinutes: 0,
    sessionsCompleted: 0,
    streakDays: 0,
    lastPracticedDate: null,
    day1SessionId: null,
    latestSessionId: null,
  };
}

export function saveProgress(progress: PracticeProgress) {
  localStorage.setItem(KEYS.PROGRESS, JSON.stringify(progress));
}

export function loadSessions(): SessionRecord[] {
  try {
    const raw = localStorage.getItem(KEYS.SESSIONS);
    if (raw) return JSON.parse(raw);
  } catch {}
  return [];
}

export function saveSessions(sessions: SessionRecord[]) {
  // Keep latest 20 sessions metadata in localStorage (blob URLs are ephemeral, demo URLs persist)
  const trimmed = sessions.slice(0, 20);
  localStorage.setItem(KEYS.SESSIONS, JSON.stringify(trimmed));
}

// IndexedDB helper for persisting user-recorded audio blobs across page reloads (Day 1 vs Today Proof)
const DB_NAME = 'mirravoice_audio_db';
const STORE_NAME = 'recordings';

function openAudioDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveAudioBlob(key: string, blob: Blob): Promise<void> {
  try {
    const db = await openAudioDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal in private browsing
  }
}

export async function loadAudioBlobUrl(key: string): Promise<string | null> {
  try {
    const db = await openAudioDB();
    const blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as Blob | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!blob) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}
