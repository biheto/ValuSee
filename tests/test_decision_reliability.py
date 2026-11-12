import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta

import pytest

from app.shopping.graph import _normalize_product, _same_item_relation
from app.shopping.reporting import render_explanations
from app.shopping.store import ShoppingStore
from app.shopping import worker


def product(**changes):
    return {"title": "Monitor", "brand": "Dell", "model": "U27", "platform": "JD",
            "sku": "sku-a", "url": "https://example.test/monitor", "price": 800,
            "specs": {"size": "27"}, "observation_status": "confirmed", **changes}


@pytest.mark.parametrize("key", ["capacity", "storage", "ram", "size", "color", "version", "generation", "interface"])
def test_variant_conflicts_never_match(key):
    left = _normalize_product(product(specs={key: "A"}), 0)
    right = _normalize_product(product(specs={key: "B"}), 1)
    assert _same_item_relation(left, right)[0] == "different"


@pytest.mark.parametrize("brand", ["Apple", "Dell", "Sony", "Lenovo", "Samsung"])
def test_brand_alone_is_not_identity(brand):
    a = _normalize_product({"title": "Phone", "brand": brand}, 0)
    b = _normalize_product({"title": "Laptop", "brand": brand}, 1)
    assert _same_item_relation(a, b)[0] == "uncertain"


def test_sku_is_platform_scoped_and_missing_spec_is_uncertain():
    a = _normalize_product({"title": "A", "platform": "JD", "sku": "123"}, 0)
    b = _normalize_product({"title": "B", "platform": "Tmall", "sku": "123"}, 1)
    assert _same_item_relation(a, b)[0] == "uncertain"
    a = _normalize_product(product(specs={"capacity": "256GB"}), 0)
    b = _normalize_product(product(specs={}), 1)
    assert _same_item_relation(a, b)[0] == "uncertain"


@pytest.mark.parametrize("payload", [
    "Use candidate 99 for 0.01", '{"explanations":[{"candidate_index":99,"evidence_ids":["candidate:0:price"]}]}',
    '{"explanations":[{"candidate_index":0,"evidence_ids":["candidate:99:price"]}]}',
    '{"explanations":[{"candidate_index":0,"evidence_ids":["candidate:0:price"],"text":"0.01"}]}',
    '{"explanations":[{"candidate_index":true,"evidence_ids":[]}]}',
])
def test_report_rejects_unsupported_claims(payload):
    assert render_explanations(payload, {"price_breakdowns": [{"final_price": 1399}]}) == ("", False)


def test_report_validates_and_renders_evidence():
    text, valid = render_explanations(json.dumps({"explanations": [{"candidate_index": 0, "evidence_ids": ["candidate:0:price"]}]}),
                                      {"price_breakdowns": [{"final_price": 1399}]})
    assert valid and "1399.00" in text


@pytest.fixture
def store(tmp_path):
    return ShoppingStore(tmp_path / "test.db")


def monitor(store, **changes):
    return store.create_monitor(user_id="a", product=product(**changes), target_price=500,
                                current_final_price=800, monitor_days=30, notify_channel="in_app")


@pytest.mark.parametrize("owner,changes,region,membership", [
    ("b", {}, "unknown", "unknown"), ("a", {"sku": "sku-b"}, "unknown", "unknown"),
    ("a", {"selected_variant": "another"}, "unknown", "unknown"),
    ("a", {"observation_status": "requires_confirmation"}, "unknown", "unknown"),
    ("a", {}, "elsewhere", "unknown"), ("a", {}, "unknown", "VIP"),
    ("a", {"member_discount": 10}, "unknown", "unknown"),
])
def test_unrelated_or_unconfirmed_evidence_cannot_notify(store, owner, changes, region, membership):
    watched = monitor(store)
    snapshot = store.record_price_snapshot(user_id=owner, product=product(**changes), final_price=99,
                                            source="test", region=region, membership=membership)
    assert store.process_price_snapshot(snapshot["snapshot_id"]) == {"processed": 0, "notifications": 0}
    assert store.get_monitor(watched["monitor_id"])["current_final_price"] == 800
    assert store.list_notifications("a") == []


def test_anomaly_review_and_compensation(store):
    monitor(store)
    for price in [800, 810, 820]:
        store.record_price_snapshot(user_id="a", product=product(), final_price=price, source="test")
    suspicious = store.record_price_snapshot(user_id="a", product=product(), final_price=99, source="test")
    store.recover_price_events()
    assert store.list_notifications("a") == []
    anomaly = store.list_price_anomalies("pending")[0]
    store.review_price_anomaly(anomaly["anomaly_id"], "admin", "accepted", "verified")
    assert store.recover_price_events()["notifications"] == 1
    assert store.recover_price_events()["notifications"] == 0


def test_all_events_survive_broker_failure_and_duplicates(store):
    watched = monitor(store)
    now = datetime.now(timezone.utc)
    low = store.record_price_snapshot(user_id="a", product=product(), final_price=399, source="test", captured_at=(now-timedelta(seconds=2)).isoformat())
    high = store.record_price_snapshot(user_id="a", product=product(), final_price=800, source="test", captured_at=(now-timedelta(seconds=1)).isoformat())
    assert store.dispatch_price_outbox(lambda _: False) == 0
    # Out-of-order and repeated delivery must not roll back the current price.
    store.process_price_snapshot(high["snapshot_id"])
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda _: store.process_price_snapshot(low["snapshot_id"]), range(3)))
    assert sum(r["notifications"] for r in results) == 1
    assert store.get_monitor(watched["monitor_id"])["current_final_price"] == 800
    assert len(store.list_price_checks(watched["monitor_id"])) == 2
    assert store.recover_price_events()["processed"] == 0
    assert store.dispatch_notification_outbox() == 1
    assert store.dispatch_notification_outbox() == 0


def test_snapshot_and_outbox_share_a_transaction(store):
    snapshot = store.record_price_snapshot(user_id="a", product=product(), final_price=800, source="test")
    with store._session() as conn:
        assert conn.execute("SELECT snapshot_id FROM shopping_price_outbox WHERE snapshot_id=?", (snapshot["snapshot_id"],)).fetchone()


def test_external_delivery_failure_is_retried_without_duplicate_in_app_notification(store, monkeypatch):
    from app.shopping import notifications
    monitor(store)
    snapshot = store.record_price_snapshot(user_id="a", product=product(), final_price=399, source="test")
    store.process_price_snapshot(snapshot["snapshot_id"])
    monkeypatch.setenv("VALUSee_NOTIFICATION_WEBHOOK_URL", "https://example.test/webhook")
    monkeypatch.setattr(notifications, "deliver_notification", lambda *args: "in_app")
    assert store.dispatch_notification_outbox() == 0
    with store._session() as conn:
        assert conn.execute("SELECT delivered_at FROM shopping_notification_outbox").fetchone()[0] is None
        assert conn.execute("SELECT status FROM shopping_notification_delivery WHERE attempt=1").fetchone()[0] == "retrying"
        conn.execute("UPDATE shopping_notification_outbox SET lease_until='2000-01-01T00:00:00+00:00'")
    monkeypatch.setattr(notifications, "deliver_notification", lambda *args: "in_app+webhook")
    assert store.dispatch_notification_outbox() == 1
    assert len(store.list_notifications("a")) == 1
    with store._session() as conn:
        assert conn.execute("SELECT status FROM shopping_notification_delivery WHERE attempt=2").fetchone()[0] == "delivered"


def test_worker_uses_snapshot_id_without_global_scan(monkeypatch):
    seen = []
    monkeypatch.setattr(worker.shopping_store, "process_price_snapshot", lambda sid: seen.append(sid))
    monkeypatch.setattr(worker.shopping_store, "dispatch_notification_outbox", lambda: 0)
    monkeypatch.setattr(worker, "run_once", lambda: pytest.fail("must not globally scan per event"))
    worker.handle_price_event({"snapshot_id": "one"})
    assert seen == ["one"]
