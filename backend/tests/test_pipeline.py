import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import main  # noqa: E402


def test_full_audio_pipeline_and_consent_audit(tmp_path: Path):
    # Generate a real 6-second synthetic audio clip with ffmpeg
    sample_wav = tmp_path / "sample.wav"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=220:duration=6",
            str(sample_wav),
        ],
        check=True,
    )

    client = TestClient(main.app)

    # Health check
    h = client.get("/health")
    assert h.status_code == 200
    assert h.json()["status"] == "ok"

    # Step 1: Create session & upload audio
    res = client.post("/api/v1/sessions", json={"scenario": "investor_pitch", "user_id": "test_user"})
    assert res.status_code == 200
    data = res.json()
    session_id = data["session_id"]

    up = client.put(data["upload_url"], content=sample_wav.read_bytes())
    assert up.status_code == 200
    assert up.json()["ok"] is True

    # Step 2: Diagnose (runs real ffprobe + ffmpeg silenceremove & loudnorm)
    diag = client.post(f"/api/v1/sessions/{session_id}/diagnose")
    assert diag.status_code == 202

    poll = client.get(f"/api/v1/sessions/{session_id}")
    assert poll.status_code == 200
    body = poll.json()
    assert body["status"] == "diagnosed"
    assert body["diagnosis"]["acoustics"]["durationSec"] >= 5.5
    assert body["original_url"] is not None

    # Step 3: Consent required
    no_consent = client.post(f"/api/v1/sessions/{session_id}/preview", json={"consent_accepted": False})
    assert no_consent.status_code == 400

    # Consent accepted -> preview_ready
    prev = client.post(f"/api/v1/sessions/{session_id}/preview", json={"consent_accepted": True})
    assert prev.status_code == 202

    ready = client.get(f"/api/v1/sessions/{session_id}")
    assert ready.status_code == 200
    assert ready.json()["status"] == "preview_ready"
    assert ready.json()["future_url"] is not None

    # Media endpoint returns valid MP3 bytes
    media = client.get(ready.json()["future_url"])
    assert media.status_code == 200
    assert len(media.content) > 1000
