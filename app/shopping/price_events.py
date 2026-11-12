"""Transactional price outbox, targeted consumption and durable notification dispatch."""
from __future__ import annotations

import json
from datetime import datetime, timezone, timedelta
from uuid import uuid4

from app.shopping.price_policy import eligible_snapshot, timestamp


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class PriceEventStore:
    def _init_price_events(self):
        with self._session() as conn:
            conn.execute("""CREATE TABLE IF NOT EXISTS shopping_price_outbox(
                snapshot_id TEXT PRIMARY KEY, created_at TEXT NOT NULL,
                published_at TEXT, processed_at TEXT)""")
            conn.execute("""CREATE TABLE IF NOT EXISTS shopping_monitor_target(
                monitor_id TEXT PRIMARY KEY, product_url TEXT NOT NULL, last_captured_at TEXT)""")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_monitor_target_url ON shopping_monitor_target(product_url)")
            conn.execute("""CREATE TABLE IF NOT EXISTS shopping_snapshot_receipt(
                snapshot_id TEXT NOT NULL, monitor_id TEXT NOT NULL,
                PRIMARY KEY(snapshot_id,monitor_id))""")
            conn.execute("""CREATE TABLE IF NOT EXISTS shopping_notification_outbox(
                notification_id TEXT PRIMARY KEY, delivered_at TEXT, lease_until TEXT,
                lease_token TEXT, attempts INTEGER NOT NULL DEFAULT 0)""")
            # Additive migration: retain all historical data and re-evaluate it under
            # the eligibility policy. Receipts make restarts and duplicate events safe.
            conn.execute("""INSERT INTO shopping_price_outbox(snapshot_id,created_at)
                SELECT snapshot_id,captured_at FROM shopping_price_snapshot WHERE 1=1
                ON CONFLICT(snapshot_id) DO NOTHING""")
            for row in conn.execute("SELECT monitor_id,product_json FROM shopping_price_monitor").fetchall():
                conn.execute("""INSERT INTO shopping_monitor_target(monitor_id,product_url)
                    VALUES(?,?) ON CONFLICT(monitor_id) DO NOTHING""",
                    (row["monitor_id"], json.loads(row["product_json"]).get("url", "")))

    def dispatch_price_outbox(self, publisher, limit: int = 100) -> int:
        with self._session() as conn:
            rows = conn.execute("""SELECT snapshot_id FROM shopping_price_outbox
                WHERE published_at IS NULL AND processed_at IS NULL ORDER BY created_at LIMIT ?""", (limit,)).fetchall()
        sent = 0
        for row in rows:
            if not publisher({"type": "price_snapshot", "snapshot_id": row["snapshot_id"]}):
                break
            with self._session() as conn:
                conn.execute("UPDATE shopping_price_outbox SET published_at=? WHERE snapshot_id=?",
                             (utc_now_iso(), row["snapshot_id"]))
            sent += 1
        return sent

    def process_price_snapshot(self, snapshot_id: str) -> dict[str, int]:
        processed = notifications = 0
        now = utc_now_iso()
        with self._session() as conn:
            postgres = getattr(conn, "backend", "sqlite") == "postgresql"
            if not postgres:
                conn.execute("BEGIN IMMEDIATE")
            snapshot = conn.execute("SELECT * FROM shopping_price_snapshot WHERE snapshot_id=?" +
                                    (" FOR UPDATE" if postgres else ""), (snapshot_id,)).fetchone()
            if snapshot is None:
                raise ValueError("unknown snapshot_id")
            snapshot = dict(snapshot)
            anomaly = conn.execute("SELECT status FROM shopping_price_anomaly WHERE snapshot_id=?", (snapshot_id,)).fetchone()
            snapshot["anomaly_status"] = anomaly["status"] if anomaly else None
            monitors = conn.execute("""SELECT m.*,t.last_captured_at FROM shopping_price_monitor m
                JOIN shopping_monitor_target t ON m.monitor_id=t.monitor_id
                WHERE t.product_url=? AND m.status IN ('watching','target_reached')
                ORDER BY m.monitor_id""" +
                (" FOR UPDATE OF m,t" if postgres else ""), (snapshot["product_url"],)).fetchall()
            for monitor in monitors:
                product = json.loads(monitor["product_json"])
                expires = timestamp(monitor["expires_at"])
                if (expires and expires <= datetime.now(timezone.utc)) or not eligible_snapshot(snapshot, monitor["user_id"], product, live=True):
                    continue
                inserted = conn.execute("""INSERT INTO shopping_snapshot_receipt(snapshot_id,monitor_id)
                    VALUES(?,?) ON CONFLICT(snapshot_id,monitor_id) DO NOTHING""", (snapshot_id, monitor["monitor_id"]))
                if not inserted.rowcount:
                    continue
                conditions = json.loads(snapshot["conditions_json"])
                price = float(snapshot["final_price"])
                reached = price <= float(monitor["target_price"])
                message = f"已确认价格 {price:.2f} 元；目标价 {float(monitor['target_price']):.2f} 元"
                breakdown = {"page_price": snapshot["price"], **conditions, "final_price": price}
                conn.execute("""INSERT INTO shopping_price_check(check_id,monitor_id,source,price,final_price,
                    breakdown_json,stock_status,target_reached,message,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)""",
                    (f"chk_{uuid4().hex}", monitor["monitor_id"], f"snapshot:{snapshot_id}", snapshot["price"], price,
                     json.dumps(breakdown, ensure_ascii=False), "unknown", int(reached), message, now))
                last = timestamp(monitor["last_captured_at"] or "")
                if last is None or timestamp(snapshot["captured_at"]) >= last:
                    conn.execute("""UPDATE shopping_price_monitor SET status=?,current_final_price=?,updated_at=?,last_message=?
                        WHERE monitor_id=?""", ("target_reached" if reached else "watching", price, now, message, monitor["monitor_id"]))
                    conn.execute("UPDATE shopping_monitor_target SET last_captured_at=? WHERE monitor_id=?",
                                 (snapshot["captured_at"], monitor["monitor_id"]))
                processed += 1
                if reached:
                    note_id = f"note_{uuid4().hex}"
                    inserted = conn.execute("""INSERT INTO shopping_notification(notification_id,user_id,kind,title,message,status,
                        idempotency_key,created_at,read_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(idempotency_key) DO NOTHING""",
                        (note_id, monitor["user_id"], "price_reached", f"{product.get('title', '关注商品')} 已到目标价",
                         message, "unread", f"price:{monitor['monitor_id']}:{snapshot_id}", now, None))
                    if inserted.rowcount:
                        conn.execute("INSERT INTO shopping_notification_outbox(notification_id) VALUES(?)", (note_id,))
                        conn.execute("""INSERT INTO shopping_business_event(event_id,user_id,event_type,reference_id,value,
                            metadata_json,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(idempotency_key) DO NOTHING""",
                            (f"event_{uuid4().hex}", monitor["user_id"], "monitor_target_reached", monitor["monitor_id"], 0,
                             "{}", f"target:{monitor['monitor_id']}:{snapshot_id}", now))
                        notifications += 1
            conn.execute("UPDATE shopping_price_outbox SET processed_at=? WHERE snapshot_id=?", (now, snapshot_id))
        return {"processed": processed, "notifications": notifications}

    def recover_price_events(self, limit: int = 100) -> dict[str, int]:
        with self._session() as conn:
            rows = conn.execute("""SELECT snapshot_id FROM shopping_price_outbox WHERE processed_at IS NULL
                ORDER BY created_at,snapshot_id LIMIT ?""", (limit,)).fetchall()
        totals = {"processed": 0, "notifications": 0}
        for row in rows:
            result = self.process_price_snapshot(row["snapshot_id"])
            for key in totals:
                totals[key] += result[key]
        return totals

    def dispatch_notification_outbox(self, limit: int = 100) -> int:
        from app.shopping.notifications import deliver_notification, delivery_retry_required

        now = utc_now_iso()
        with self._session() as conn:
            rows = conn.execute("""SELECT notification_id FROM shopping_notification_outbox
                WHERE delivered_at IS NULL AND (lease_until IS NULL OR lease_until<?) LIMIT ?""", (now, limit)).fetchall()
        delivered = 0
        for row in rows:
            token = uuid4().hex
            lease = (datetime.now(timezone.utc) + timedelta(minutes=2)).isoformat()
            with self._session() as conn:
                claimed = conn.execute("""UPDATE shopping_notification_outbox SET lease_until=?,lease_token=?,attempts=attempts+1
                    WHERE notification_id=? AND delivered_at IS NULL AND (lease_until IS NULL OR lease_until<?)""",
                    (lease, token, row["notification_id"], now))
                if not claimed.rowcount:
                    continue
                note_row = conn.execute("SELECT * FROM shopping_notification WHERE notification_id=?", (row["notification_id"],)).fetchone()
                if note_row is None:
                    conn.execute("DELETE FROM shopping_notification_outbox WHERE notification_id=?", (row["notification_id"],))
                    continue
                note = dict(note_row)
            try:
                preferences = self.get_notification_preference(note["user_id"])
                result = deliver_notification(note, preferences)
                pending = delivery_retry_required(note, str(result), preferences)
                if pending:
                    self._record_notification_delivery(note, "pending:" + str(result))
                    continue
                self._record_notification_delivery(note, str(result))
            except Exception:
                continue  # The lease expires; the next periodic pass retries.
            with self._session() as conn:
                conn.execute("""UPDATE shopping_notification_outbox SET delivered_at=?,lease_until=NULL
                    WHERE notification_id=? AND lease_token=?""", (utc_now_iso(), note["notification_id"], token))
            delivered += 1
        return delivered
