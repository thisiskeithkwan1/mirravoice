import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    def __init__(self, db_path: Path):
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    scenario TEXT NOT NULL,
                    status TEXT NOT NULL,
                    raw_path TEXT,
                    clean_path TEXT,
                    future_path TEXT,
                    is_noisy INTEGER DEFAULT 0,
                    audio_sha256 TEXT,
                    diagnosis_json TEXT,
                    character_cost INTEGER DEFAULT 0,
                    error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS consent_audit (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    user_id TEXT NOT NULL,
                    consent_timestamp TEXT NOT NULL,
                    ip_address TEXT NOT NULL,
                    clean_audio_key TEXT NOT NULL,
                    audio_sha256 TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS voice_cache (
                    voice_id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    last_used_at TEXT NOT NULL
                );
                """
            )

    def create_session(self, session_id: str, user_id: str, scenario: str, raw_path: str) -> None:
        now = utc_now()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO sessions (id, user_id, scenario, status, raw_path, created_at, updated_at)
                VALUES (?, ?, ?, 'uploading', ?, ?, ?)
                """,
                (session_id, user_id, scenario, raw_path, now, now),
            )

    def get_session(self, session_id: str) -> Optional[dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            if not row:
                return None
            d = dict(row)
            if d.get("diagnosis_json"):
                d["diagnosis"] = json.loads(d["diagnosis_json"])
            return d

    def update_session(self, session_id: str, **fields: Any) -> None:
        if "diagnosis" in fields:
            fields["diagnosis_json"] = json.dumps(fields.pop("diagnosis"))
        fields["updated_at"] = utc_now()
        cols = ", ".join(f"{k} = ?" for k in fields)
        vals = list(fields.values()) + [session_id]
        with self._connect() as conn:
            conn.execute(f"UPDATE sessions SET {cols} WHERE id = ?", vals)

    def log_consent(
        self,
        session_id: str,
        user_id: str,
        ip_address: str,
        clean_audio_key: str,
        audio_sha256: str,
    ) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO consent_audit
                (session_id, user_id, consent_timestamp, ip_address, clean_audio_key, audio_sha256)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (session_id, user_id, utc_now(), ip_address, clean_audio_key, audio_sha256),
            )

    def get_lru_eviction_candidate(self, max_slots: int) -> Optional[str]:
        with self._connect() as conn:
            count = conn.execute("SELECT COUNT(*) FROM voice_cache").fetchone()[0]
            if count < max_slots:
                return None
            row = conn.execute(
                "SELECT voice_id FROM voice_cache ORDER BY last_used_at ASC LIMIT 1"
            ).fetchone()
            return row["voice_id"] if row else None

    def upsert_voice_cache(self, voice_id: str, user_id: str) -> None:
        now = utc_now()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO voice_cache (voice_id, user_id, created_at, last_used_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(voice_id) DO UPDATE SET last_used_at = excluded.last_used_at
                """,
                (voice_id, user_id, now, now),
            )

    def delete_voice_cache(self, voice_id: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM voice_cache WHERE voice_id = ?", (voice_id,))
