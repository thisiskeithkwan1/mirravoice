import hashlib
import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path


@dataclass
class AudioPrepResult:
    duration_sec: float
    noise_floor_db: float
    is_noisy: bool
    sha256: str
    clean_mp3_path: Path


def probe_duration_sec(audio_path: Path) -> float:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "json",
        str(audio_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(proc.stdout)
    return round(float(data["format"]["duration"]), 2)


def measure_noise_floor_db(audio_path: Path) -> float:
    """Measure mean/floor loudness with ffmpeg volumedetect; returns dBFS."""
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-i",
        str(audio_path),
        "-af",
        "volumedetect",
        "-f",
        "null",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=True)
    stderr = proc.stderr
    mean_match = re.search(r"mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB", stderr)
    max_match = re.search(r"max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB", stderr)
    if mean_match and max_match:
        mean_db = float(mean_match.group(1))
        max_db = float(max_match.group(1))
        # Estimate quiet floor from mean minus dynamic headroom
        est_floor = round(max(-70.0, min(-15.0, mean_db - max(8.0, (max_db - mean_db) * 1.4))), 1)
        return est_floor
    return -50.0


def clean_and_normalize_audio(raw_path: Path, clean_mp3_path: Path) -> AudioPrepResult:
    """
    MirraVoice Step 2 ffmpeg pipeline:
    1. Probe duration
    2. Measure noise floor (is_noisy = True if > -45 dBFS)
    3. Strip >1.2s dead-air silences & normalize to -16 LUFS mono 44.1kHz 128kbps MP3
    4. Compute SHA-256 hash for consent audit trail
    """
    clean_mp3_path.parent.mkdir(parents=True, exist_ok=True)
    duration_sec = probe_duration_sec(raw_path)
    noise_floor_db = measure_noise_floor_db(raw_path)
    is_noisy = noise_floor_db > -45.0

    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(raw_path),
        "-af",
        "silenceremove=stop_periods=-1:stop_duration=1.2:stop_threshold=-40dB,loudnorm=I=-16:TP=-1.5:LRA=11",
        "-ac",
        "1",
        "-ar",
        "44100",
        "-b:a",
        "128k",
        str(clean_mp3_path),
    ]
    subprocess.run(cmd, check=True)

    sha256 = hashlib.sha256(clean_mp3_path.read_bytes()).hexdigest()
    return AudioPrepResult(
        duration_sec=duration_sec,
        noise_floor_db=noise_floor_db,
        is_noisy=is_noisy,
        sha256=sha256,
        clean_mp3_path=clean_mp3_path,
    )
