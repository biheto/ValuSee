from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import uuid4

from app.core.database import connect_database
from app.core.paths import resolve_runtime_path
from app.harness.events import utc_now_iso

ALLOWED_ENGINES = {"valuesee_site", "web_search", "llm_answer"}


class GeoStore:
    """Durable SQLite/PostgreSQL store for GEO prompt targets, visibility probes, and content audits."""

    def __init__(self, db_path: str | Path = "data/valuesee.db"):
        self.db_path = resolve_runtime_path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self):
        return connect_database(self.db_path)

    @contextmanager
    def _session(self) -> Iterator[Any]:
        conn = self._connect()
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._session() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS geo_prompt_target (
                    target_id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    prompt TEXT NOT NULL,
                    category TEXT NOT NULL,
                    brand_terms_json TEXT NOT NULL,
                    brand_domains_json TEXT NOT NULL,
                    competitors_json TEXT NOT NULL,
                    engines_json TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_geo_target_status ON geo_prompt_target(status, updated_at)")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS geo_probe_run (
                    run_id TEXT PRIMARY KEY,
                    target_id TEXT NOT NULL,
                    prompt TEXT NOT NULL,
                    engines_json TEXT NOT NULL,
                    overall_visibility REAL NOT NULL,
                    mention_rate REAL NOT NULL,
                    citation_share REAL NOT NULL,
                    avg_pawc REAL NOT NULL,
                    competitor_sov_json TEXT NOT NULL,
                    cited_domains_json TEXT NOT NULL,
                    source_gaps_json TEXT NOT NULL,
                    engine_results_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_geo_probe_target ON geo_probe_run(target_id, created_at)")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS geo_content_audit (
                    audit_id TEXT PRIMARY KEY,
                    target_type TEXT NOT NULL,
                    target_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    overall_score INTEGER NOT NULL,
                    grade TEXT NOT NULL,
                    dimensions_json TEXT NOT NULL,
                    recommendations_json TEXT NOT NULL,
                    anti_patterns_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_geo_audit_target ON geo_content_audit(target_type, target_id, created_at)")

    @staticmethod
    def _clean_string_list(value: Any, *, default: list[str] | None = None, limit: int = 20) -> list[str]:
        if isinstance(value, str):
            raw = [part.strip() for part in value.replace("，", ",").split(",")]
        elif isinstance(value, list):
            raw = [str(item or "").strip() for item in value]
        else:
            raw = list(default or [])
        cleaned: list[str] = []
        for item in raw:
            if item and item not in cleaned:
                cleaned.append(item[:100])
            if len(cleaned) >= limit:
                break
        return cleaned

    @staticmethod
    def _decode_target(row: Any) -> dict[str, Any]:
        item = dict(row)
        return {
            "target_id": item["target_id"],
            "name": item["name"],
            "prompt": item["prompt"],
            "category": item["category"],
            "brand_terms": json.loads(item["brand_terms_json"] or "[]"),
            "brand_domains": json.loads(item["brand_domains_json"] or "[]"),
            "competitors": json.loads(item["competitors_json"] or "[]"),
            "engines": json.loads(item["engines_json"] or "[]"),
            "status": item["status"],
            "created_at": item["created_at"],
            "updated_at": item["updated_at"],
        }

    @staticmethod
    def _decode_run(row: Any) -> dict[str, Any]:
        item = dict(row)
        return {
            "run_id": item["run_id"],
            "target_id": item["target_id"],
            "prompt": item["prompt"],
            "engines": json.loads(item["engines_json"] or "[]"),
            "overall_visibility": float(item["overall_visibility"]),
            "mention_rate": float(item["mention_rate"]),
            "citation_share": float(item["citation_share"]),
            "avg_pawc": float(item["avg_pawc"]),
            "competitor_sov": json.loads(item["competitor_sov_json"] or "[]"),
            "cited_domains": json.loads(item["cited_domains_json"] or "[]"),
            "source_gaps": json.loads(item["source_gaps_json"] or "[]"),
            "engine_results": json.loads(item["engine_results_json"] or "[]"),
            "created_at": item["created_at"],
        }

    @staticmethod
    def _decode_audit(row: Any) -> dict[str, Any]:
        item = dict(row)
        return {
            "audit_id": item["audit_id"],
            "target_type": item["target_type"],
            "target_id": item["target_id"],
            "title": item["title"],
            "overall_score": int(item["overall_score"]),
            "grade": item["grade"],
            "dimensions": json.loads(item["dimensions_json"] or "[]"),
            "recommendations": json.loads(item["recommendations_json"] or "[]"),
            "anti_patterns": json.loads(item["anti_patterns_json"] or "[]"),
            "created_at": item["created_at"],
        }

    def save_target(self, payload: dict[str, Any], target_id: str | None = None) -> dict[str, Any]:
        prompt = str(payload.get("prompt") or "").strip()
        if len(prompt) < 2:
            raise ValueError("监测 Prompt 至少需要 2 个字符")
        name = str(payload.get("name") or prompt[:48]).strip()[:120]
        category = str(payload.get("category") or "综合").strip()[:60]
        brand_terms = self._clean_string_list(payload.get("brand_terms"), default=["ValuSee", "见值"])
        if not brand_terms:
            brand_terms = ["ValuSee", "见值"]
        brand_domains = [
            item.lower().removeprefix("https://").removeprefix("http://").split("/", 1)[0]
            for item in self._clean_string_list(payload.get("brand_domains"), default=["valusee.com"])
        ]
        competitors = self._clean_string_list(payload.get("competitors"), default=[])
        raw_engines = self._clean_string_list(payload.get("engines"), default=["valuesee_site", "web_search", "llm_answer"])
        engines = [eng for eng in raw_engines if eng in ALLOWED_ENGINES] or ["valuesee_site", "web_search", "llm_answer"]
        status = str(payload.get("status") or "active").strip().lower()
        if status not in {"active", "paused"}:
            raise ValueError("status must be active or paused")

        now = utc_now_iso()
        resolved_id = target_id or str(payload.get("target_id") or f"geot_{uuid4().hex[:12]}")
        with self._session() as conn:
            old = conn.execute("SELECT created_at FROM geo_prompt_target WHERE target_id=?", (resolved_id,)).fetchone()
            created = old["created_at"] if old else now
            conn.execute(
                """
                INSERT INTO geo_prompt_target(
                    target_id, name, prompt, category, brand_terms_json, brand_domains_json,
                    competitors_json, engines_json, status, created_at, updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(target_id) DO UPDATE SET
                    name=excluded.name,
                    prompt=excluded.prompt,
                    category=excluded.category,
                    brand_terms_json=excluded.brand_terms_json,
                    brand_domains_json=excluded.brand_domains_json,
                    competitors_json=excluded.competitors_json,
                    engines_json=excluded.engines_json,
                    status=excluded.status,
                    updated_at=excluded.updated_at
                """,
                (
                    resolved_id,
                    name,
                    prompt[:500],
                    category,
                    json.dumps(brand_terms, ensure_ascii=False),
                    json.dumps(brand_domains, ensure_ascii=False),
                    json.dumps(competitors, ensure_ascii=False),
                    json.dumps(engines, ensure_ascii=False),
                    status,
                    created,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM geo_prompt_target WHERE target_id=?", (resolved_id,)).fetchone()
        return self._decode_target(row)

    def list_targets(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._session() as conn:
            rows = conn.execute(
                "SELECT * FROM geo_prompt_target ORDER BY updated_at DESC LIMIT ?",
                (max(1, min(limit, 500)),),
            ).fetchall()
        return [self._decode_target(row) for row in rows]

    def get_target(self, target_id: str) -> dict[str, Any] | None:
        with self._session() as conn:
            row = conn.execute("SELECT * FROM geo_prompt_target WHERE target_id=?", (target_id,)).fetchone()
        return self._decode_target(row) if row else None

    def delete_target(self, target_id: str) -> bool:
        with self._session() as conn:
            cursor = conn.execute("DELETE FROM geo_prompt_target WHERE target_id=?", (target_id,))
            return cursor.rowcount > 0

    def save_probe_run(self, record: dict[str, Any]) -> dict[str, Any]:
        run_id = str(record.get("run_id") or f"geor_{uuid4().hex[:12]}")
        now = str(record.get("created_at") or utc_now_iso())
        with self._session() as conn:
            conn.execute(
                """
                INSERT INTO geo_probe_run(
                    run_id, target_id, prompt, engines_json, overall_visibility, mention_rate,
                    citation_share, avg_pawc, competitor_sov_json, cited_domains_json,
                    source_gaps_json, engine_results_json, created_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    run_id,
                    str(record.get("target_id") or "adhoc"),
                    str(record.get("prompt") or "")[:500],
                    json.dumps(record.get("engines") or [], ensure_ascii=False),
                    float(record.get("overall_visibility") or 0.0),
                    float(record.get("mention_rate") or 0.0),
                    float(record.get("citation_share") or 0.0),
                    float(record.get("avg_pawc") or 0.0),
                    json.dumps(record.get("competitor_sov") or [], ensure_ascii=False),
                    json.dumps(record.get("cited_domains") or [], ensure_ascii=False),
                    json.dumps(record.get("source_gaps") or [], ensure_ascii=False),
                    json.dumps(record.get("engine_results") or [], ensure_ascii=False),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM geo_probe_run WHERE run_id=?", (run_id,)).fetchone()
        return self._decode_run(row)

    def list_probe_runs(self, *, target_id: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        sql = "SELECT * FROM geo_probe_run"
        params: list[Any] = []
        if target_id:
            sql += " WHERE target_id=?"
            params.append(target_id)
        sql += " ORDER BY created_at DESC LIMIT ?"
        params.append(max(1, min(limit, 200)))
        with self._session() as conn:
            rows = conn.execute(sql, tuple(params)).fetchall()
        return [self._decode_run(row) for row in rows]

    def save_audit(self, audit: dict[str, Any]) -> dict[str, Any]:
        audit_id = f"geoa_{uuid4().hex[:12]}"
        now = str(audit.get("audited_at") or utc_now_iso())
        with self._session() as conn:
            conn.execute(
                """
                INSERT INTO geo_content_audit(
                    audit_id, target_type, target_id, title, overall_score, grade,
                    dimensions_json, recommendations_json, anti_patterns_json, created_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    audit_id,
                    str(audit.get("target_type") or "content"),
                    str(audit.get("target_id") or ""),
                    str(audit.get("title") or "")[:200],
                    int(audit.get("overall_score") or 0),
                    str(audit.get("grade") or "D"),
                    json.dumps(audit.get("dimensions") or [], ensure_ascii=False),
                    json.dumps(audit.get("recommendations") or [], ensure_ascii=False),
                    json.dumps(audit.get("anti_patterns") or [], ensure_ascii=False),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM geo_content_audit WHERE audit_id=?", (audit_id,)).fetchone()
        return self._decode_audit(row)

    def list_audits(self, *, target_type: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        sql = "SELECT * FROM geo_content_audit"
        params: list[Any] = []
        if target_type:
            sql += " WHERE target_type=?"
            params.append(target_type)
        sql += " ORDER BY created_at DESC LIMIT ?"
        params.append(max(1, min(limit, 200)))
        with self._session() as conn:
            rows = conn.execute(sql, tuple(params)).fetchall()
        return [self._decode_audit(row) for row in rows]


geo_store = GeoStore()
