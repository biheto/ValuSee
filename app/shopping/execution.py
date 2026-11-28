"""Bounded shopping jobs, independent of the lifetime of an HTTP connection.

Only request metadata/results are persisted here; user model secrets stay in the
worker's scoped context. A lease distinguishes a lost process from slow inference.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import sqlite3
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore, Event, Thread

from fastapi import HTTPException

from app.persistence.sqlite_store import task_store

_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="shopping-analysis")
_slots = BoundedSemaphore(4)
LEASE_SECONDS = 120


def _connect():
    conn = sqlite3.connect(task_store.db_path.with_name("shopping-execution.db"), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("""CREATE TABLE IF NOT EXISTS shopping_analysis_execution (
        task_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, status TEXT NOT NULL,
        heartbeat REAL NOT NULL, request_digest TEXT NOT NULL,
        response_json TEXT, error TEXT
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS ix_shopping_execution_owner ON shopping_analysis_execution(user_id, status)")
    return conn


def start(user_id: str, create: Callable, execute: Callable, payload: dict) -> dict:
    if not _slots.acquire(blocking=False):
        raise HTTPException(503, "分析任务较多，请稍后重试")
    submitted = False
    try:
        fingerprint = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
        with _connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("DELETE FROM shopping_analysis_execution WHERE heartbeat < ?", (time.time() - 86400,))
            previous = conn.execute(
                "SELECT task_id,request_digest FROM shopping_analysis_execution WHERE user_id=? AND status='running' AND heartbeat>?",
                (user_id, time.time() - LEASE_SECONDS),
            ).fetchone()
            if previous:
                if fingerprint != previous["request_digest"]:
                    raise HTTPException(409, "上一份购物分析仍在执行，请稍后再提交新需求")
                return {"task_id": previous["task_id"]}
            context = create()
            conn.execute("INSERT INTO shopping_analysis_execution VALUES(?,?,'running',?,?,NULL,NULL)",
                         (context.task_id, user_id, time.time(), fingerprint))
        _pool.submit(_run, context, execute)
        submitted = True
        return {"task_id": context.task_id}
    finally:
        if not submitted:
            _slots.release()


def _run(context, execute):
    stopped = Event()

    def keep_alive():
        while not stopped.wait(15):
            with _connect() as conn:
                conn.execute("UPDATE shopping_analysis_execution SET heartbeat=? WHERE task_id=? AND status='running'",
                             (time.time(), context.task_id))

    heartbeat = Thread(target=keep_alive, daemon=True)
    heartbeat.start()
    try:
        response = execute(context)
        with _connect() as conn:
            conn.execute("UPDATE shopping_analysis_execution SET status='completed', response_json=?, heartbeat=? WHERE task_id=?",
                         (json.dumps(response.model_dump(), ensure_ascii=False), time.time(), context.task_id))
    except Exception as exc:
        message = str(exc.detail) if isinstance(exc, HTTPException) else "分析执行失败，请检查模型连接后重试"
        task_store.update_task(context.task_id, "failed")
        with _connect() as conn:
            conn.execute("UPDATE shopping_analysis_execution SET status='failed', error=?, heartbeat=? WHERE task_id=?",
                         (message, time.time(), context.task_id))
    finally:
        stopped.set()
        heartbeat.join(timeout=2)
        _slots.release()


def snapshot(user_id: str, task_id: str) -> dict:
    with _connect() as conn:
        row = conn.execute("SELECT * FROM shopping_analysis_execution WHERE task_id=? AND user_id=?", (task_id, user_id)).fetchone()
    if not row:
        raise HTTPException(404, "分析任务不存在")
    status, error = row["status"], row["error"]
    if status == "running" and row["heartbeat"] < time.time() - LEASE_SECONDS:
        status, error = "interrupted", "服务已中断这次分析，请重新提交；不会自动重复调用模型"
    return {"task_id": task_id, "status": status, "error": error,
            "response": json.loads(row["response_json"]) if row["response_json"] else None,
            "events": task_store.get_events(task_id)}


async def stream(user_id: str, task_id: str):
    seen = set()
    yield _frame({"type": "task_started", "task_id": task_id})
    while True:
        state = await asyncio.to_thread(snapshot, user_id, task_id)
        for event in state["events"]:
            if event["event_id"] not in seen:
                seen.add(event["event_id"])
                yield _frame(event)
        if state["status"] != "running":
            if state["response"]:
                response = state["response"]
                yield _frame({"type": "task_result", "task_id": task_id, "status": response["status"], **response["result"]})
            else:
                yield _frame({"type": "error", "content": state["error"], "task_id": task_id})
            yield _frame({"type": "complete", "completed": True})
            return
        yield ": heartbeat\n\n"
        await asyncio.sleep(1)


def _frame(value: dict) -> str:
    return f"data: {json.dumps(value, ensure_ascii=False)}\n\n"
