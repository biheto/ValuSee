"""Opt-in integration tests: use the disposable services in docs/ITERATION.md."""
import os
import time
from datetime import datetime, timezone, timedelta
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from uuid import uuid4
from urllib.parse import urlparse

import pytest

from app.shopping.store import ShoppingStore
from app.shopping.worker import consume_events
from app.core.infrastructure import publish_monitor_event, declare_monitor_queues, MONITOR_QUEUE, MONITOR_RETRY_QUEUE, MONITOR_DEAD_QUEUE


@pytest.mark.skipif(not os.getenv("ITERATION_PG_URL"), reason="disposable PostgreSQL not configured")
def test_postgres_snapshot_transaction_rolls_back_and_concurrent_delivery_deduplicates(tmp_path, monkeypatch):
    url = os.environ["ITERATION_PG_URL"]
    assert urlparse(url).hostname in {"127.0.0.1", "localhost"} and urlparse(url).path == "/iteration_test"
    monkeypatch.setenv("DATABASE_URL", url)
    store = ShoppingStore(tmp_path / "unused.db")
    owner = uuid4().hex
    product = {"url": f"https://example.test/{owner}", "title": "Test", "sku": "A", "price": 800, "observation_status": "confirmed"}
    monitor = store.create_monitor(user_id=owner, product=product, target_price=500, current_final_price=800, monitor_days=2, notify_channel="in_app")
    snapshot = store.record_price_snapshot(user_id=owner, product=product, final_price=399, source="test")
    original = store._session
    @contextmanager
    def interrupted_session():
        with original() as conn:
            execute = conn.execute
            def injected(sql, params=()):
                if "INSERT INTO shopping_notification(" in sql:
                    raise RuntimeError("injected crash after receipt/check but before notification")
                return execute(sql, params)
            conn.execute = injected
            yield conn
    monkeypatch.setattr(store, "_session", interrupted_session)
    with pytest.raises(RuntimeError):
        store.process_price_snapshot(snapshot["snapshot_id"])
    monkeypatch.setattr(store, "_session", original)
    assert store.list_price_checks(monitor["monitor_id"]) == []
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: store.process_price_snapshot(snapshot["snapshot_id"]), range(4)))
    assert sum(item["notifications"] for item in results) == 1
    assert len(store.list_price_checks(monitor["monitor_id"])) == 1
    assert len(store.list_notifications(owner)) == 1


@pytest.mark.skipif(not os.getenv("ITERATION_PG_URL"), reason="disposable PostgreSQL not configured")
def test_postgres_concurrent_out_of_order_events_keep_newest_price(tmp_path, monkeypatch):
    url = os.environ["ITERATION_PG_URL"]
    assert urlparse(url).hostname in {"127.0.0.1", "localhost"} and urlparse(url).path == "/iteration_test"
    monkeypatch.setenv("DATABASE_URL", url)
    store = ShoppingStore(tmp_path / "unused.db")
    owner = uuid4().hex
    product = {"url": f"https://example.test/{owner}", "title": "Test", "sku": "A", "price": 800, "observation_status": "confirmed"}
    monitor = store.create_monitor(user_id=owner, product=product, target_price=500, current_final_price=800, monitor_days=2, notify_channel="in_app")
    now = datetime.now(timezone.utc)
    snapshots = [store.record_price_snapshot(user_id=owner, product=product, final_price=790-index,
                 source="test", captured_at=(now-timedelta(seconds=10-index)).isoformat()) for index in range(8)]
    # Independent snapshot locks must also serialize the monitor and its ordering cursor.
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda snapshot: store.process_price_snapshot(snapshot["snapshot_id"]), reversed(snapshots)))
    with store._session() as conn:
        latest = conn.execute("SELECT current_final_price FROM shopping_price_monitor WHERE monitor_id=?", (monitor["monitor_id"],)).fetchone()
        assert latest["current_final_price"] == 783
    assert len(store.list_price_checks(monitor["monitor_id"])) == 8


@pytest.mark.skipif(not os.getenv("ITERATION_MQ_URL"), reason="disposable RabbitMQ not configured")
def test_real_broker_redelivery_and_confirmed_retry(monkeypatch):
    import pika
    url = os.environ["ITERATION_MQ_URL"]
    parsed = urlparse(url)
    assert parsed.hostname == "127.0.0.1" and parsed.port == 15678, "Never purge a shared broker"
    monkeypatch.setenv("RABBITMQ_URL", url)
    monkeypatch.setenv("VALUSee_QUEUE_RETRY_DELAY_MS", "1000")
    conn = pika.BlockingConnection(pika.URLParameters(url))
    channel = conn.channel()
    declare_monitor_queues(channel)
    for queue in (MONITOR_QUEUE, MONITOR_RETRY_QUEUE, MONITOR_DEAD_QUEUE):
        channel.queue_purge(queue)
    assert publish_monitor_event({"type": "price_snapshot", "snapshot_id": "crash-before-ack"})
    delivery, _, _ = channel.basic_get(MONITOR_QUEUE, auto_ack=False)
    assert delivery
    conn.close()  # Simulate the worker disappearing without acknowledging.
    seen = []
    deadline = time.monotonic() + 8
    while not seen and time.monotonic() < deadline:
        consume_events(seen.append, limit=1)
        time.sleep(0.1)
    assert seen[0]["snapshot_id"] == "crash-before-ack"
    assert publish_monitor_event({"type": "price_snapshot", "snapshot_id": "retry"})
    def fail(_payload):
        raise TimeoutError("transient")
    assert consume_events(fail, limit=1)["retried"] == 1
    seen.clear()
    deadline = time.monotonic() + 8
    while not seen and time.monotonic() < deadline:
        consume_events(seen.append, limit=1)
        time.sleep(0.2)
    assert seen[0]["snapshot_id"] == "retry"
