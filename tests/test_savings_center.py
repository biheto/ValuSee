from pathlib import Path
from tempfile import TemporaryDirectory

from app.shopping.store import ShoppingStore


def product(price: float = 1200) -> dict:
    return {"title": "Monitor", "url": "https://shop.example/monitor", "platform": "JD", "price": price, "brand": "Dell", "model": "U27", "sku": "U27"}


def test_monitor_preferences_budget_pools_calendar_and_ledger_are_persisted():
    with TemporaryDirectory() as tmp:
        store = ShoppingStore(Path(tmp) / "savings.db")
        monitor = store.create_monitor(user_id="owner", product=product(), target_price=1000, current_final_price=1200, monitor_days=30, notify_channel="in_app")
        preference = store.save_monitor_preference("owner", monitor["monitor_id"], "Office", "weekly")
        assert preference["group_name"] == "Office"
        assert store.list_monitors("owner")[0]["frequency"] == "weekly"
        try:
            store.save_monitor_preference("other", monitor["monitor_id"], "Private", "daily")
        except ValueError:
            pass
        else:
            raise AssertionError("monitor preference must be owner scoped")

        pool = store.save_budget_pool("owner", {"name": "Desk setup", "target_amount": 5000, "spent_amount": 1200})
        assert store.list_budget_pools("owner")[0]["pool_id"] == pool["pool_id"]
        store.record_price_snapshot(user_id="owner", product=product(), final_price=1100, source="extension")
        assert store.price_calendar("owner")[0]["observations"] == 1

        purchase = store.create_purchase(user_id="owner", product=product(), paid_price=1000, platform="JD", store_name="Official", purchased_at=None, price_protection_days=7, return_days=7, warranty_months=12, consumable_cycle_days=None, notes="")
        ledger = store.list_savings("owner")
        assert ledger["total"] == 200 and ledger["items"][0]["source_id"] == purchase["purchase_id"]
        assert store.list_savings("other")["items"] == []


def test_savings_total_includes_entries_before_the_display_limit(tmp_path):
    store = ShoppingStore(tmp_path / "ledger.db")
    with store._session() as conn:
        for index in range(501):
            conn.execute(
                "INSERT INTO shopping_savings_ledger(entry_id,user_id,source_type,source_id,amount,title,occurred_at,created_at) VALUES(?,?,?,?,?,?,?,?)",
                (str(index), "owner", "purchase", str(index), 0.25, "purchase", "2026-01-01", "2026-01-01"),
            )
    ledger = store.list_savings("owner")
    assert len(ledger["items"]) == 500
    assert store.user_dashboard("owner")["actual_savings"] == ledger["total"] == 125.25
    assert store.list_savings("other")["total"] == 0


def test_monitor_target_edits_refresh_state_and_allow_zero(tmp_path):
    store = ShoppingStore(tmp_path / "monitor.db")
    monitor = store.create_monitor(user_id="owner", product=product(), target_price=1000, current_final_price=1200, monitor_days=30, notify_channel="in_app")
    key = monitor["monitor_id"]
    assert store.update_user_monitor("owner", key, target_price=1200)["status"] == "target_reached"
    assert store.update_user_monitor("owner", key, target_price=0)["status"] == "watching"
    assert store.update_user_monitor("owner", key, target_price=1300, status="paused")["status"] == "paused"
    assert store.update_user_monitor("owner", key, status="watching")["status"] == "target_reached"
