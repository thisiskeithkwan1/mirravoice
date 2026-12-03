import base64
import json
import os
import shutil
import uuid
from pathlib import Path
from typing import Any

import httpx
from fastapi import BackgroundTasks, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

from audio_pipeline import clean_and_normalize_audio
from db import Database

STORAGE_DIR = Path(os.getenv("STORAGE_DIR", "./storage")).resolve()
DATABASE_PATH = Path(os.getenv("DATABASE_PATH", str(STORAGE_DIR / "mirravoice.db"))).resolve()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip()
ELEVENLABS_API_KEY = os.getenv("ELEVENLABS_API_KEY", "").strip()
ELEVENLABS_MAX_VOICE_SLOTS = int(os.getenv("ELEVENLABS_MAX_VOICE_SLOTS", "25"))
MIN_AUDIO_DURATION_SEC = float(os.getenv("MIN_AUDIO_DURATION_SEC", "5.0"))

db = Database(DATABASE_PATH)

app = FastAPI(title="MirraVoice API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "*").split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class CreateSessionReq(BaseModel):
    scenario: str = "investor_pitch"
    user_id: str = "anon"


class PreviewReq(BaseModel):
    consent_accepted: bool


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "gemini_configured": bool(GEMINI_API_KEY),
        "elevenlabs_configured": bool(ELEVENLABS_API_KEY),
    }


@app.post("/api/v1/sessions")
def create_session(req: CreateSessionReq) -> dict[str, Any]:
    session_id = f"sess_{uuid.uuid4().hex[:12]}"
    raw_dir = STORAGE_DIR / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    raw_path = raw_dir / f"{session_id}.audio"
    db.create_session(session_id, req.user_id, req.scenario, str(raw_path))
    return {
        "session_id": session_id,
        "upload_url": f"/api/v1/uploads/{session_id}",
    }


@app.put("/api/v1/uploads/{session_id}")
async def upload_raw_audio(session_id: str, request: Request) -> dict[str, Any]:
    sess = db.get_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found")
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="Empty audio upload")
    if len(body) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Audio exceeds 10 MB limit")
    raw_path = Path(sess["raw_path"])
    raw_path.parent.mkdir(parents=True, exist_ok=True)
    raw_path.write_bytes(body)
    db.update_session(session_id, status="uploaded")
    return {"ok": True, "bytes": len(body)}


async def _run_gemini_diagnosis(clean_mp3: Path, scenario: str, prep_duration: float, noise_db: float, is_noisy: bool) -> dict[str, Any]:
    fallback = {
        "transcript": "Recorded high-stakes take ready for Future You synthesis.",
        "annotatedOriginal": [
            {"text": "Recorded high-stakes take ready for", "type": "normal"},
            {"text": "Future You", "type": "power"},
            {"text": "synthesis.", "type": "normal"},
        ],
        "annotatedFuture": [
            {"text": "Deliver your core point calmly", "type": "normal"},
            {"text": "0.7s pause", "type": "pause"},
            {"text": "then drop your pitch cleanly at the finish.", "type": "power"},
        ],
        "previewScript": "Deliver your core point calmly — then drop your pitch cleanly at the finish.",
        "metrics": {"pacing": 58, "pauseControl": 46, "vocalEnergy": 64},
        "futureMetrics": {"pacing": 91, "pauseControl": 94, "vocalEnergy": 89},
        "acoustics": {
            "durationSec": prep_duration,
            "wpm": 168,
            "noiseFloorDb": noise_db,
            "isNoisy": is_noisy,
            "fillerCount": 2,
            "pauseCount": 1,
            "avgPauseSec": 0.3,
        },
        "wordUpgrades": [
            {
                "before": "Opening with hedging filler words",
                "after": "Start immediately on the core stake with a 0.7s pause.",
                "reason": "Eliminating throat-clearing builds immediate vocal authority.",
            }
        ],
        "coachingCallouts": [
            f"Normalized to -16 LUFS ({prep_duration}s) with noise floor {noise_db} dBFS.",
            "Add a 0.7s pause before your headline takeaway to double perceived authority.",
            "Land downward at the end of declarative sentences.",
        ],
        "chunks": [
            {
                "id": "c1",
                "text": "Deliver your core point calmly —",
                "cue": "Hold 0.7s silence right after calmly",
                "startRatio": 0.0,
                "endRatio": 0.5,
            },
            {
                "id": "c2",
                "text": "then drop your pitch cleanly at the finish.",
                "cue": "Firm downward inflection on finish.",
                "startRatio": 0.5,
                "endRatio": 1.0,
            },
        ],
    }

    if not GEMINI_API_KEY:
        return fallback

    b64 = base64.b64encode(clean_mp3.read_bytes()).decode("ascii")
    prompt = (
        f"You are MirraVoice's executive vocal coach. Analyze this {scenario} audio clip.\n"
        "Return strict JSON with keys: transcript, previewScript (35-45 words using em-dashes/ellipses for pauses), "
        "wordUpgrades (max 2 objects with before/after/reason), coachingCallouts (max 3 concise strings)."
    )

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent?key={GEMINI_API_KEY}"
    payload = {
        "contents": [
            {
                "parts": [
                    {"inline_data": {"mime_type": "audio/mp3", "data": b64}},
                    {"text": prompt},
                ]
            }
        ],
        "generationConfig": {"response_mime_type": "application/json"},
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        res = await client.post(url, json=payload)
        res.raise_for_status()
        data = res.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        parsed = json.loads(text)

    fallback["transcript"] = parsed.get("transcript", fallback["transcript"])
    fallback["previewScript"] = parsed.get("previewScript", fallback["previewScript"])
    fallback["wordUpgrades"] = parsed.get("wordUpgrades", fallback["wordUpgrades"])[:2]
    fallback["coachingCallouts"] = parsed.get("coachingCallouts", fallback["coachingCallouts"])[:3]
    return fallback


async def _job_diagnose(session_id: str) -> None:
    sess = db.get_session(session_id)
    if not sess:
        return
    try:
        raw_path = Path(sess["raw_path"])
        clean_path = STORAGE_DIR / "clean" / f"{session_id}.mp3"
        prep = clean_and_normalize_audio(raw_path, clean_path)
        if prep.duration_sec < MIN_AUDIO_DURATION_SEC:
            db.update_session(
                session_id,
                status="failed",
                error=f"Recording too short ({prep.duration_sec}s). Speak for at least {MIN_AUDIO_DURATION_SEC}s.",
            )
            return

        diagnosis = await _run_gemini_diagnosis(
            prep.clean_mp3_path,
            sess["scenario"],
            prep.duration_sec,
            prep.noise_floor_db,
            prep.is_noisy,
        )
        db.update_session(
            session_id,
            status="diagnosed",
            clean_path=str(prep.clean_mp3_path),
            is_noisy=1 if prep.is_noisy else 0,
            audio_sha256=prep.sha256,
            diagnosis=diagnosis,
        )
    except Exception as exc:
        db.update_session(session_id, status="failed", error=str(exc))


@app.post("/api/v1/sessions/{session_id}/diagnose", status_code=202)
async def trigger_diagnose(session_id: str, background_tasks: BackgroundTasks) -> dict[str, str]:
    sess = db.get_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found")
    db.update_session(session_id, status="diagnosing")
    background_tasks.add_task(_job_diagnose, session_id)
    return {"session_id": session_id, "status": "diagnosing"}


async def _job_preview(session_id: str, ip_address: str) -> None:
    sess = db.get_session(session_id)
    if not sess or not sess.get("clean_path"):
        return
    try:
        clean_path = Path(sess["clean_path"])
        db.log_consent(
            session_id=session_id,
            user_id=sess["user_id"],
            ip_address=ip_address,
            clean_audio_key=str(clean_path),
            audio_sha256=sess.get("audio_sha256") or "",
        )

        future_dir = STORAGE_DIR / "previews"
        future_dir.mkdir(parents=True, exist_ok=True)
        future_path = future_dir / f"{session_id}_future.mp3"

        if not ELEVENLABS_API_KEY:
            # Local dev fallback when ElevenLabs key is absent
            shutil.copyfile(clean_path, future_path)
            db.update_session(session_id, status="preview_ready", future_path=str(future_path))
            return

        headers = {"xi-api-key": ELEVENLABS_API_KEY}
        async with httpx.AsyncClient(timeout=60.0) as client:
            # 1. Enforce LRU voice slot cap
            stale_voice = db.get_lru_eviction_candidate(ELEVENLABS_MAX_VOICE_SLOTS)
            if stale_voice:
                await client.delete(f"https://api.elevenlabs.io/v1/voices/{stale_voice}", headers=headers)
                db.delete_voice_cache(stale_voice)

            # 2. Instant Voice Clone (only enable remove_background_noise if is_noisy)
            form_data = {"name": f"u_{sess['user_id'][:8]}_{session_id[-4:]}"}
            if sess.get("is_noisy"):
                form_data["remove_background_noise"] = "true"

            with clean_path.open("rb") as f:
                clone_res = await client.post(
                    "https://api.elevenlabs.io/v1/voices/add",
                    headers=headers,
                    data=form_data,
                    files={"files": ("clean.mp3", f, "audio/mpeg")},
                )
            clone_res.raise_for_status()
            clone_json = clone_res.json()
            if clone_json.get("requires_verification"):
                db.update_session(
                    session_id,
                    status="failed",
                    error="Audio matched a protected voiceprint — please record a fresh 20s take.",
                )
                return

            voice_id = clone_json["voice_id"]
            db.upsert_voice_cache(voice_id, sess["user_id"])

            # 3. Synthesize Future You with eleven_v4 (stability 0.45, similarity_boost 0.75)
            preview_script = (sess.get("diagnosis") or {}).get(
                "previewScript",
                "Most founders lose the room in the first fifteen seconds — not because of their idea, but because of how they deliver it.",
            )
            tts_res = await client.post(
                f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128",
                headers={**headers, "Content-Type": "application/json"},
                json={
                    "text": preview_script,
                    "model_id": "eleven_v4",
                    "voice_settings": {
                        "stability": 0.45,
                        "similarity_boost": 0.75,
                    },
                },
            )
            tts_res.raise_for_status()
            char_cost = int(tts_res.headers.get("x-character-count", "0") or "0")
            future_path.write_bytes(tts_res.content)

        db.update_session(
            session_id,
            status="preview_ready",
            future_path=str(future_path),
            character_cost=char_cost,
        )
    except Exception as exc:
        db.update_session(session_id, status="failed", error=str(exc))


@app.post("/api/v1/sessions/{session_id}/preview", status_code=202)
async def trigger_preview(
    session_id: str,
    req: PreviewReq,
    request: Request,
    background_tasks: BackgroundTasks,
) -> dict[str, str]:
    if not req.consent_accepted:
        raise HTTPException(status_code=400, detail="Voice cloning consent is required")
    sess = db.get_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found")
    if not sess.get("clean_path"):
        raise HTTPException(status_code=409, detail="Run diagnosis before requesting preview")
    db.update_session(session_id, status="synthesizing")
    ip_addr = request.client.host if request.client else "unknown"
    background_tasks.add_task(_job_preview, session_id, ip_addr)
    return {"session_id": session_id, "status": "synthesizing"}


@app.get("/api/v1/sessions/{session_id}")
def get_session(session_id: str) -> dict[str, Any]:
    sess = db.get_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found")
    return {
        "session_id": sess["id"],
        "scenario": sess["scenario"],
        "status": sess["status"],
        "diagnosis": sess.get("diagnosis"),
        "original_url": f"/api/v1/media/{session_id}/original" if sess.get("clean_path") else None,
        "future_url": f"/api/v1/media/{session_id}/future" if sess.get("future_path") else None,
        "character_cost": sess.get("character_cost", 0),
        "error": sess.get("error"),
    }


@app.get("/api/v1/media/{session_id}/{kind}")
def serve_media(session_id: str, kind: str) -> FileResponse:
    sess = db.get_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found")
    key = "clean_path" if kind == "original" else "future_path"
    path_str = sess.get(key)
    if not path_str or not Path(path_str).exists():
        raise HTTPException(status_code=404, detail="Media file not ready")
    return FileResponse(path_str, media_type="audio/mpeg")
