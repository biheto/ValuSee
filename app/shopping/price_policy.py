"""One eligibility policy for history, comparison evidence and notifications."""
from __future__ import annotations

import json
import math
from datetime import datetime, timezone, timedelta


def timestamp(value: str) -> datetime | None:
    try:
        if ", " in str(value):
            return datetime.strptime(str(value), "%Y-%m-%d, %H:%M").replace(tzinfo=timezone(timedelta(hours=8)))
        result = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return result.replace(tzinfo=timezone.utc) if result.tzinfo is None else result
    except (ValueError, TypeError):
        return None


def eligible_snapshot(snapshot: dict, user_id: str | None, product: dict | None = None,
                      *, live: bool = False, now: datetime | None = None) -> bool:
    conditions = json.loads(snapshot.get("conditions_json") or "{}")
    public = conditions.get("visibility") == "public_verified" and snapshot.get("source") == "public_verified"
    if (not user_id or snapshot.get("user_id") != user_id) and not public:
        return False
    if conditions.get("confirmation_status") != "confirmed":
        return False
    if snapshot.get("anomaly_status") in {"pending", "dismissed"}:
        return False
    price = float(snapshot.get("final_price") or 0)
    if not math.isfinite(price) or price <= 0:
        return False
    captured = timestamp(snapshot.get("captured_at", ""))
    now = now or datetime.now(timezone.utc)
    if not captured or captured > now + timedelta(minutes=5):
        return False
    if live and captured < now - timedelta(hours=72):
        return False
    expires = timestamp(conditions.get("valid_until", ""))
    if live and expires and expires <= now:
        return False
    if product is not None:
        for key in ("sku", "selected_variant"):
            expected, actual = str(product.get(key) or "").strip(), str(conditions.get(key) or "").strip()
            if expected != actual and (expected or actual):
                return False
        for key in ("region", "membership"):
            expected = str(product.get(key) or "unknown").lower()
            actual = str(snapshot.get(key) or "unknown").lower()
            if actual not in {"unknown", "all", "none", "standard"} and expected != actual:
                return False
        if float(conditions.get("member_discount") or 0) > 0:
            membership = str(snapshot.get("membership") or "unknown")
            if membership in {"unknown", "none", "standard"} or membership != str(product.get("membership")):
                return False
    return True
