import { getScenarioPreset } from '../data/scenarios';
import { AnnotatedToken, DiagnosisResult, ScenarioId, StudioSettings } from '../types';
import { analyzeRecordedBlob } from './audioEngine';

const FILLER_WORDS = new Set([
  'um',
  'uh',
  'like',
  'basically',
  'actually',
  'literally',
  'totally',
  'maybe',
  'sorry',
]);

function annotateTranscript(text: string): AnnotatedToken[] {
  const tokens: AnnotatedToken[] = [];
  const words = text.trim().split(/\s+/).filter(Boolean);
  for (const w of words) {
    const clean = w.toLowerCase().replace(/[^a-z]/g, '');
    if (FILLER_WORDS.has(clean)) {
      tokens.push({ text: w, type: 'filler' });
    } else {
      tokens.push({ text: w, type: 'normal' });
    }
  }
  return tokens;
}

function buildFutureTokensFromScript(script: string): AnnotatedToken[] {
  const parts = script.split(/(\s+—\s+|\.\.\.\s*|\.\s+)/);
  const tokens: AnnotatedToken[] = [];
  for (const part of parts) {
    if (!part.trim()) continue;
    if (part.includes('—') || part.includes('...')) {
      tokens.push({ text: '0.7s pause', type: 'pause' });
    } else if (part.trim() === '.') {
      tokens.push({ text: '0.6s pause', type: 'pause' });
    } else {
      const words = part.trim().split(/\s+/);
      words.forEach((word, idx) => {
        if (idx === words.length - 1 && word.length > 4) {
          tokens.push({ text: word, type: 'power' });
        } else {
          tokens.push({ text: word, type: 'normal' });
        }
      });
    }
  }
  return tokens;
}

function splitIntoChunks(script: string) {
  const raw = script
    .split(/(?<=[.!?—])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const grouped = raw.length >= 2 ? raw.slice(0, 4) : [script];
  const step = 1 / grouped.length;
  const cues = [
    'Hold 0.7s pause at the end of this phrase',
    'Drop your pitch cleanly — zero uptalk',
    'Slow down 15% on the final power words',
    'Keep steady breath support through the finish',
  ];
  return grouped.map((text, idx) => ({
    id: `chunk-${idx + 1}`,
    text,
    cue: cues[idx % cues.length],
    startRatio: Number((idx * step).toFixed(2)),
    endRatio: Number(((idx + 1) * step).toFixed(2)),
  }));
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const str = String(reader.result || '');
      resolve(str.includes(',') ? str.split(',')[1] : str);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Step 2: Diagnose audio (Backend -> BYOK Gemini -> Local Acoustic Analysis)
 */
export async function runDiagnosisPipeline(params: {
  blob: Blob;
  scenarioId: ScenarioId;
  liveTranscript: string;
  settings: StudioSettings;
}): Promise<{ diagnosis: DiagnosisResult; backendSessionId?: string }> {
  const { blob, scenarioId, liveTranscript, settings } = params;
  const preset = getScenarioPreset(scenarioId);

  // 1. Try FastAPI Backend if configured
  if (settings.backendUrl.trim()) {
    const base = settings.backendUrl.replace(/\/+$/, '');
    const createRes = await fetch(`${base}/api/v1/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: scenarioId }),
    });
    if (!createRes.ok) throw new Error('Backend session creation failed');
    const { session_id, upload_url } = await createRes.json();

    const putUrl = upload_url.startsWith('http') ? upload_url : `${base}${upload_url}`;
    const putRes = await fetch(putUrl, {
      method: 'PUT',
      body: blob,
    });
    if (!putRes.ok) throw new Error(`Audio upload failed (${putRes.status})`);

    const diagRes = await fetch(`${base}/api/v1/sessions/${session_id}/diagnose`, {
      method: 'POST',
    });
    if (!diagRes.ok) throw new Error(`Diagnosis trigger failed (${diagRes.status})`);

    // Poll until diagnosed (up to 45s for ffmpeg + Gemini multimodal)
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const pollRes = await fetch(`${base}/api/v1/sessions/${session_id}`);
      const data = await pollRes.json();
      if (data.status === 'diagnosed' && data.diagnosis) {
        return {
          backendSessionId: session_id,
          diagnosis: {
            ...data.diagnosis,
            sourceMode: 'backend',
          },
        };
      }
      if (data.status === 'failed') {
        throw new Error(data.error || 'Backend diagnosis failed');
      }
    }
    throw new Error('Backend diagnosis timed out');
  }

  // Always compute real local acoustic measurements
  const local = await analyzeRecordedBlob(blob, liveTranscript);

  // 2. Try Direct BYOK Gemini Multimodal Audio Analysis if key is set
  if (settings.geminiApiKey.trim()) {
    const base64Audio = await blobToBase64(blob);
    const mimeType = blob.type.split(';')[0] || 'audio/webm';
    const prompt = `You are MirraVoice's executive vocal coach. Analyze this user's high-stakes "${preset.label}" audio recording.
Return STRICT JSON matching this exact schema:
{
  "transcript": "verbatim speech preserving filler words",
  "previewScript": "a tightened 35-45 word (~15-20s) spoken rewrite of their strongest point using em-dashes and ellipses for natural pauses",
  "wordUpgrades": [
    { "before": "short original phrase", "after": "crisper spoken phrase", "reason": "1-sentence vocal/psychological reason" }
  ],
  "coachingCallouts": ["max 3 crisp 1-sentence callouts about pacing, pauses, inflection, or fillers"]
}`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        settings.geminiApiKey.trim()
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { inline_data: { mime_type: mimeType, data: base64Audio } },
                { text: prompt },
              ],
            },
          ],
          generationConfig: {
            response_mime_type: 'application/json',
          },
        }),
      }
    );

    if (res.ok) {
      const json = await res.json();
      const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (rawText) {
        const parsed = JSON.parse(rawText);
        const transcript = parsed.transcript || liveTranscript || preset.demoDiagnosis.transcript;
        const previewScript = parsed.previewScript || preset.demoDiagnosis.previewScript;
        return {
          diagnosis: {
            transcript,
            annotatedOriginal: annotateTranscript(transcript),
            annotatedFuture: buildFutureTokensFromScript(previewScript),
            previewScript,
            metrics: local.metrics,
            futureMetrics: {
              pacing: Math.min(96, local.metrics.pacing + 28),
              pauseControl: Math.min(97, local.metrics.pauseControl + 34),
              vocalEnergy: Math.min(94, local.metrics.vocalEnergy + 22),
            },
            acoustics: local.acoustics,
            wordUpgrades: (parsed.wordUpgrades || []).slice(0, 2),
            coachingCallouts: (parsed.coachingCallouts || []).slice(0, 3),
            chunks: splitIntoChunks(previewScript),
            sourceMode: 'byok',
          },
        };
      }
    }
  }

  // 3. Instant Local Acoustic + Transcript Analysis (Zero API keys required)
  const cleanTranscript =
    liveTranscript.trim().length > 12 ? liveTranscript.trim() : preset.demoDiagnosis.transcript;
  const cleanedSentence = cleanTranscript
    .replace(/\b(um|uh|basically|like|you know|actually|totally|literally),?\s*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const previewScript =
    liveTranscript.trim().length > 18
      ? `${cleanedSentence.replace(/\.$/, '')}.`
      : preset.demoDiagnosis.previewScript;

  const callouts: string[] = [];
  if (local.acoustics.wpm > 165) {
    callouts.push(
      `Speaking pace hit ${local.acoustics.wpm} WPM — slowing to ~140 WPM with a 0.7s pause before your key point doubles perceived authority.`
    );
  } else {
    callouts.push(
      `Measured pace at ${local.acoustics.wpm} WPM — adding two intentional 0.6s pauses will let your key phrase land harder.`
    );
  }
  if (local.acoustics.fillerCount > 0) {
    callouts.push(
      `Detected ${local.acoustics.fillerCount} filler word${local.acoustics.fillerCount > 1 ? 's' : ''} — replacing fillers with silent micro-pauses signals calm control.`
    );
  } else {
    callouts.push(
      `Strong baseline clarity — focus on dropping your pitch cleanly at sentence endings instead of trailing off.`
    );
  }
  if (local.acoustics.isNoisy) {
    callouts.push(
      `Room noise floor measured ${local.acoustics.noiseFloorDb} dBFS (above -45 dBFS) — MirraVoice will enable background noise isolation during cloning.`
    );
  } else {
    callouts.push(
      `Clean acoustic floor (${local.acoustics.noiseFloorDb} dBFS) — ready for direct Instant Voice Cloning without audio degradation.`
    );
  }

  return {
    diagnosis: {
      transcript: cleanTranscript,
      annotatedOriginal: annotateTranscript(cleanTranscript),
      annotatedFuture: buildFutureTokensFromScript(previewScript),
      previewScript,
      metrics: local.metrics,
      futureMetrics: {
        pacing: Math.min(95, Math.max(88, local.metrics.pacing + 24)),
        pauseControl: Math.min(96, Math.max(90, local.metrics.pauseControl + 30)),
        vocalEnergy: Math.min(93, Math.max(87, local.metrics.vocalEnergy + 20)),
      },
      acoustics: local.acoustics,
      wordUpgrades:
        liveTranscript.trim().length > 18
          ? [
              {
                before: cleanTranscript.slice(0, 95) + (cleanTranscript.length > 95 ? '...' : ''),
                after: previewScript.slice(0, 95) + (previewScript.length > 95 ? '...' : ''),
                reason: 'Stripped hedging fillers and tightened rhythm for confident spoken delivery.',
              },
            ]
          : preset.demoDiagnosis.wordUpgrades,
      coachingCallouts: callouts.slice(0, 3),
      chunks: splitIntoChunks(previewScript),
      sourceMode: 'local-acoustic',
    },
  };
}

/**
 * Step 3: 1-Tap Consent -> Instant Voice Clone + Future You Synthesis
 */
export async function generateFutureYouPreview(params: {
  blob: Blob | null;
  scenarioId: ScenarioId;
  diagnosis: DiagnosisResult;
  settings: StudioSettings;
  backendSessionId?: string;
}): Promise<{ futureAudioUrl: string; mode: 'backend' | 'byok' | 'studio-demo' }> {
  const { blob, scenarioId, diagnosis, settings, backendSessionId } = params;
  const preset = getScenarioPreset(scenarioId);

  // 1. Backend API mode
  if (settings.backendUrl.trim() && backendSessionId) {
    const base = settings.backendUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/v1/sessions/${backendSessionId}/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent_accepted: true }),
    });
    if (!res.ok) throw new Error('Preview generation failed');

    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 800));
      const pollRes = await fetch(`${base}/api/v1/sessions/${backendSessionId}`);
      const data = await pollRes.json();
      if (data.status === 'preview_ready' && data.future_url) {
        const url = data.future_url.startsWith('http') ? data.future_url : `${base}${data.future_url}`;
        return { futureAudioUrl: url, mode: 'backend' };
      }
      if (data.status === 'failed') {
        throw new Error(data.error || 'Voice synthesis failed');
      }
    }
    throw new Error('Voice synthesis timed out');
  }

  // 2. Direct BYOK ElevenLabs Instant Voice Clone + eleven_v4 TTS
  if (settings.elevenLabsApiKey.trim() && blob) {
    const apiKey = settings.elevenLabsApiKey.trim();
    const formData = new FormData();
    formData.append('name', `mirravoice_${Date.now().toString(36)}`);
    formData.append('files', blob, 'take.webm');
    if (diagnosis.acoustics.isNoisy) {
      formData.append('remove_background_noise', 'true');
    }

    const cloneRes = await fetch('https://api.elevenlabs.io/v1/voices/add', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: formData,
    });
    if (!cloneRes.ok) {
      const errText = await cloneRes.text();
      throw new Error(`ElevenLabs IVC failed: ${errText.slice(0, 140)}`);
    }
    const cloneJson = await cloneRes.json();
    if (cloneJson.requires_verification) {
      throw new Error('Voice matched a protected voiceprint — please record a fresh 20s take.');
    }
    const voiceId: string = cloneJson.voice_id;

    // Synthesize Future You with eleven_v4 (stability 0.45, similarity_boost 0.75)
    const ttsRes = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: diagnosis.previewScript,
          model_id: 'eleven_v4',
          voice_settings: {
            stability: 0.45,
            similarity_boost: 0.75,
          },
        }),
      }
    );

    if (!ttsRes.ok) {
      const errText = await ttsRes.text();
      throw new Error(`ElevenLabs TTS failed: ${errText.slice(0, 140)}`);
    }

    const audioBlob = await ttsRes.blob();
    return { futureAudioUrl: URL.createObjectURL(audioBlob), mode: 'byok' };
  }

  // 3. Studio Demo Mode (pre-generated ElevenLabs eleven_v4 keith_english Future You)
  await new Promise((r) => setTimeout(r, 950));
  return { futureAudioUrl: preset.demoFutureUrl, mode: 'studio-demo' };
}
