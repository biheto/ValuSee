from pathlib import Path
from tempfile import TemporaryDirectory

from app.shopping.store import ShoppingStore


def test_saved_groups_search_and_bulk_actions_are_owner_scoped():
    with TemporaryDirectory() as tmp:
        store = ShoppingStore(Path(tmp) / "retention.db")
        first = store.save_item("owner", "favorite", "https://shop.example/1", "Dell monitor", {"title": "Dell monitor", "url": "https://shop.example/1", "brand": "Dell"})
        second = store.save_item("owner", "favorite", "https://shop.example/2", "Sony headset", {"title": "Sony headset", "url": "https://shop.example/2", "brand": "Sony"})
        foreign = store.save_item("other", "favorite", "https://shop.example/3", "Private", {"title": "Private", "url": "https://shop.example/3"})
        group = store.save_saved_group("owner", "Office")

        assert store.bulk_saved_items("owner", [first["saved_id"], foreign["saved_id"]], "move", group["group_id"]) == 1
        grouped = store.list_saved_items("owner", group_id=group["group_id"])
        assert grouped[0]["saved_id"] == first["saved_id"] and grouped[0]["group_name"] == "Office"
        assert [item["saved_id"] for item in store.list_saved_items("owner", query_text="Sony")] == [second["saved_id"]]
        assert store.bulk_saved_items("owner", [first["saved_id"], foreign["saved_id"]], "delete") == 1
        assert store.list_saved_items("other")[0]["saved_id"] == foreign["saved_id"]


def test_notification_delivery_retry_and_delete_are_audited_and_scoped():
    with TemporaryDirectory() as tmp:
        store = ShoppingStore(Path(tmp) / "retention.db")
        notification = store.create_notification(user_id="owner", kind="price_reached", title="Target reached", message="Now 999", idempotency_key="target:1")
        assert notification
        listed = store.list_notifications("owner")
        assert listed[0]["delivery"]["attempt"] == 1
        assert listed[0]["target_url"] == "/?view=monitors"
        retried = store.retry_notification("owner", notification["notification_id"])
        assert retried and retried["attempt"] == 2
        assert store.retry_notification("other", notification["notification_id"]) is None
        assert store.delete_notifications("other", [notification["notification_id"]]) == 0
        assert store.delete_notifications("owner", [notification["notification_id"]]) == 1
        assert store.list_notifications("owner") == []

def test_message_categories_and_destinations_use_the_actual_event_kind(tmp_path):
    store = ShoppingStore(tmp_path / "notifications.db")
    for kind, key in [
        ("support", "support:ticket_abc:msg_1"),
        ("recapture_required", "recapture:mon_1:now"),
        ("price_confirmation_required", "public-price:mon_1:now:5"),
    ]:
        store.create_notification(user_id="owner", kind=kind, title=kind, message="test", idempotency_key=key)
    rows = {row["kind"]: row for row in store.list_notifications("owner")}
    assert len(store.list_notifications("owner", offset=2)) == 1
    assert rows["support"]["category"] == "after_sales"
    assert rows["support"]["target_url"] == "/?view=purchases&section=support&ticket=ticket_abc"
    assert rows["price_confirmation_required"]["target_url"] == "/?view=analyze&tab=capture"
    assert rows["recapture_required"]["category"] == "price"
    assert rows["recapture_required"]["target_url"] == "/?view=analyze&tab=products"


def test_saved_pages_have_stable_order_and_product_references(tmp_path):
    store = ShoppingStore(tmp_path / "saved.db")
    for index in range(3):
        store.save_item("owner", "favorite", str(index), str(index), {"title": str(index)})
    one = store.list_saved_items("owner", limit=2)
    two = store.list_saved_items("owner", limit=2, offset=2)
    assert len({item["saved_id"] for item in one + two}) == 3
    assert all(store.product_detail("owner", item["product_ref"]) for item in one + two)
    assert not store.list_saved_items("other", limit=2, offset=2)
