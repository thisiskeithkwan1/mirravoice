import base64
import json
import os
import shutil
import uuid
from pathlib import Path
from typing import Any, Optional

import boto3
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

S3_BUCKET = os.getenv("S3_BUCKET", "").strip()
AWS_REGION = os.getenv("AWS_REGION", "us-east-1").strip()
s3_client = boto3.client("s3", region_name=AWS_REGION) if S3_BUCKET else None

db = Database(DATABASE_PATH)

app = FastAPI(title="MirraVoice API", version="0.2.0")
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
    content_type: str = "audio/webm"


class PreviewReq(BaseModel):
    consent_accepted: bool


def _presign_get(key_or_path: Optional[str], fallback_route: str) -> Optional[str]:
    if not key_or_path:
        return None
    if s3_client and S3_BUCKET and key_or_path.startswith("s3://"):
        key = key_or_path.replace(f"s3://{S3_BUCKET}/", "", 1)
        return s3_client.generate_presigned_url(
            "get_object",
            Params={"Bucket": S3_BUCKET, "Key": key},
            ExpiresIn=900,  # 15-minute signed URL
        )
    return fallback_route


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "s3_bucket": S3_BUCKET or None,
        "region": AWS_REGION,
        "gemini_configured": bool(GEMINI_API_KEY),
        "elevenlabs_configured": bool(ELEVENLABS_API_KEY),
    }


@app.post("/api/v1/sessions")
def create_session(req: CreateSessionReq) -> dict[str, Any]:
    session_id = f"sess_{uuid.uuid4().hex[:12]}"
    if s3_client and S3_BUCKET:
        s3_key = f"raw/{req.user_id}/{session_id}.audio"
        db.create_session(session_id, req.user_id, req.scenario, f"s3://{S3_BUCKET}/{s3_key}")
        upload_url = s3_client.generate_presigned_url(
            "put_object",
            Params={"Bucket": S3_BUCKET, "Key": s3_key},
            ExpiresIn=300,  # 5-minute presigned PUT URL
        )
        return {
            "session_id": session_id,
            "upload_url": upload_url,
            "storage": "s3",
        }

    raw_dir = STORAGE_DIR / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    raw_path = raw_dir / f"{session_id}.audio"
    db.create_session(session_id, req.user_id, req.scenario, str(raw_path))
    return {
        "session_id": session_id,
        "upload_url": f"/api/v1/uploads/{session_id}",
        "storage": "local",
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


def _build_annotated_future(script: str) -> list[dict[str, str]]:
    import re
    parts = re.split(r"(\s+—\s+|\.\.\.\s*|\.\s+)", script.strip())
    tokens: list[dict[str, str]] = []
    for part in parts:
        if not part or not part.strip():
            continue
        if "—" in part or "..." in part:
            tokens.append({"text": "0.7s pause", "type": "pause"})
        elif part.strip() == ".":
            tokens.append({"text": "0.6s pause", "type": "pause"})
        else:
            words = part.strip().split()
            for i, w in enumerate(words):
                if i == len(words) - 1 and len(w) > 4:
                    tokens.append({"text": w, "type": "power"})
                else:
                    tokens.append({"text": w, "type": "normal"})
    return tokens


def _build_annotated_original(transcript: str) -> list[dict[str, str]]:
    fillers = {"um", "uh", "like", "basically", "actually", "literally", "totally", "maybe", "sorry", "you"}
    tokens: list[dict[str, str]] = []
    for w in transcript.strip().split():
        clean = "".join(ch for ch in w.lower() if ch.isalpha())
        tokens.append({"text": w, "type": "filler" if clean in fillers else "normal"})
    return tokens


async def _run_gemini_diagnosis(
    clean_mp3: Path,
    scenario: str,
    prep_duration: float,
    noise_db: float,
    is_noisy: bool,
) -> dict[str, Any]:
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
        f"You are MirraVoice's executive vocal coach. Listen closely to this {scenario} audio recording and evaluate BOTH vocal delivery and word choice.\n"
        "Return STRICT JSON with these exact keys:\n"
        "- transcript: verbatim speech preserving filler words (um, uh, like, basically).\n"
        "- previewScript: a crisp, punchy 25-40 word (~12-18s) spoken rewrite of their exact product/message, using em-dashes (—) or ellipses (...) where they should pause.\n"
        "- metrics: object with integer scores 0-100 based on their ACTUAL vocal delivery in the audio: { \"pacing\": int, \"pauseControl\": int, \"vocalEnergy\": int }. Be honest and differentiating (a hesitant/rushed take should score 45-68; a poised, clear, well-paced take should score 78-95).\n"
        "- coachingCallouts: array of EXACTLY 2 short, punchy 1-sentence tips (max 14 words each).\n"
        "- wordUpgrades: array of 1-2 objects with { before, after, reason }."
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

    transcript = parsed.get("transcript", fallback["transcript"])
    preview_script = parsed.get("previewScript", fallback["previewScript"])
    raw_metrics = parsed.get("metrics") or {}
    pacing = max(30, min(98, int(raw_metrics.get("pacing", fallback["metrics"]["pacing"]))))
    pause_ctrl = max(30, min(98, int(raw_metrics.get("pauseControl", fallback["metrics"]["pauseControl"]))))
    energy = max(30, min(98, int(raw_metrics.get("vocalEnergy", fallback["metrics"]["vocalEnergy"]))))

    fallback["transcript"] = transcript
    fallback["previewScript"] = preview_script
    fallback["annotatedOriginal"] = _build_annotated_original(transcript)
    fallback["annotatedFuture"] = _build_annotated_future(preview_script)
    fallback["metrics"] = {"pacing": pacing, "pauseControl": pause_ctrl, "vocalEnergy": energy}
    fallback["futureMetrics"] = {
        "pacing": max(90, min(98, pacing + 22)),
        "pauseControl": max(92, min(98, pause_ctrl + 26)),
        "vocalEnergy": max(89, min(97, energy + 18)),
    }
    fallback["wordUpgrades"] = parsed.get("wordUpgrades", fallback["wordUpgrades"])[:2]
    fallback["coachingCallouts"] = parsed.get("coachingCallouts", fallback["coachingCallouts"])[:2]
    return fallback


async def _job_diagnose(session_id: str) -> None:
    sess = db.get_session(session_id)
    if not sess:
        return
    try:
        tmp_dir = STORAGE_DIR / "tmp"
        tmp_dir.mkdir(parents=True, exist_ok=True)
        raw_loc = sess["raw_path"]

        if s3_client and S3_BUCKET and raw_loc.startswith("s3://"):
            raw_key = raw_loc.replace(f"s3://{S3_BUCKET}/", "", 1)
            local_raw = tmp_dir / f"{session_id}.raw"
            s3_client.download_file(S3_BUCKET, raw_key, str(local_raw))
        else:
            local_raw = Path(raw_loc)

        local_clean = STORAGE_DIR / "clean" / f"{session_id}.mp3"
        prep = clean_and_normalize_audio(local_raw, local_clean)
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

        if s3_client and S3_BUCKET:
            clean_key = f"clean/{sess['user_id']}/{session_id}.mp3"
            s3_client.upload_file(
                str(local_clean),
                S3_BUCKET,
                clean_key,
                ExtraArgs={"ContentType": "audio/mpeg"},
            )
            clean_ref = f"s3://{S3_BUCKET}/{clean_key}"
        else:
            clean_ref = str(local_clean)

        db.update_session(
            session_id,
            status="diagnosed",
            clean_path=clean_ref,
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
        clean_ref = sess["clean_path"]
        local_clean = STORAGE_DIR / "clean" / f"{session_id}.mp3"
        local_clean.parent.mkdir(parents=True, exist_ok=True)
        if not local_clean.exists() and s3_client and S3_BUCKET and clean_ref.startswith("s3://"):
            clean_key = clean_ref.replace(f"s3://{S3_BUCKET}/", "", 1)
            s3_client.download_file(S3_BUCKET, clean_key, str(local_clean))

        db.log_consent(
            session_id=session_id,
            user_id=sess["user_id"],
            ip_address=ip_address,
            clean_audio_key=clean_ref,
            audio_sha256=sess.get("audio_sha256") or "",
        )

        future_dir = STORAGE_DIR / "previews"
        future_dir.mkdir(parents=True, exist_ok=True)
        local_future = future_dir / f"{session_id}_future.mp3"
        char_cost = 0

        if not ELEVENLABS_API_KEY:
            shutil.copyfile(local_clean, local_future)
        else:
            headers = {"xi-api-key": ELEVENLABS_API_KEY}
            async with httpx.AsyncClient(timeout=60.0) as client:
                stale_voice = db.get_lru_eviction_candidate(ELEVENLABS_MAX_VOICE_SLOTS)
                if stale_voice:
                    await client.delete(
                        f"https://api.elevenlabs.io/v1/voices/{stale_voice}", headers=headers
                    )
                    db.delete_voice_cache(stale_voice)

                form_data = {"name": f"u_{sess['user_id'][:8]}_{session_id[-4:]}"}
                if sess.get("is_noisy"):
                    form_data["remove_background_noise"] = "true"

                with local_clean.open("rb") as f:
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
                local_future.write_bytes(tts_res.content)

        if s3_client and S3_BUCKET:
            future_key = f"previews/{sess['user_id']}/{session_id}_future.mp3"
            s3_client.upload_file(
                str(local_future),
                S3_BUCKET,
                future_key,
                ExtraArgs={"ContentType": "audio/mpeg"},
            )
            future_ref = f"s3://{S3_BUCKET}/{future_key}"
        else:
            future_ref = str(local_future)

        db.update_session(
            session_id,
            status="preview_ready",
            future_path=future_ref,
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
        "original_url": _presign_get(sess.get("clean_path"), f"/api/v1/media/{session_id}/original"),
        "future_url": _presign_get(sess.get("future_path"), f"/api/v1/media/{session_id}/future"),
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
