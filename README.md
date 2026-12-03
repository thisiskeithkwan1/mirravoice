# MirraVoice

> **Hear how you sound at your best — then train your real voice to match it.**

MirraVoice is a dark-mode, studio-minimalist AI vocal mirror and daily 10-minute shadowing coach built for high-stakes speaking moments (investor pitches, pricing negotiations, job interviews, camera intros, and difficult asks).

## Live MVP
- **Frontend (GitHub Pages HTTPS)**: `https://thisiskeithkwan1.github.io/mirravoice/`
  - Works immediately out of the box with real ElevenLabs `eleven_v4` Studio Demos (`Current You` vs `Future You`), real browser microphone recording + Web Audio API acoustic analysis, and zero-lag dual-buffer A/B waveform playback.
  - Supports **Direct BYOK Mode** (paste Gemini + ElevenLabs API keys in **API / Keys** settings) or **FastAPI Backend Mode** for live Instant Voice Cloning (`POST /v1/voices/add`) + `eleven_v4` synthesis.

## 4 Core Screens (6-Step Day-0 Funnel)
1. **The Booth** — Scenario picker, live responsive waveform, dBFS room-noise monitor, soft 15s guardrail, and 1-click Studio Demo.
2. **The Mirror** — Free vocal diagnosis (3 clean metric bars: Pacing, Pause Control, Vocal Energy), teleprompter typography with strikethrough fillers / `[0.7s pause]` pills / power-word underlines, 1-tap voice-cloning consent, and giant zero-lag `Your Take ↔ Future You` A/B toggle.
3. **Commitment Bridge + Paywall** — Research-backed 30-day motor-skill commitment (10 min/day = ~10–15 hrs) + 14-day free trial offer.
4. **The Shadowing Gym & Proof Screen** — Hands-free call-and-response chunk loop (`Future You plays → chime → mic opens → match ring`) + persistent `Day 1 vs. Today` real-voice comparison.

## Local Development

### Frontend
```bash
cd frontend
npm install
npm run dev
```

### Backend (FastAPI + ffmpeg + Gemini + ElevenLabs)
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --reload --port 8000
```

### Deploy Backend to Railway / Render
The `backend/` directory includes a production `Dockerfile` (with `ffmpeg` installed) and `railway.json`.
```bash
cd backend
railway login
railway up
```
Then paste the live backend URL into MirraVoice's **API / Keys** modal.
