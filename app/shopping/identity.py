"""Conservative, evidence-based product identity; missing data is not agreement."""
from __future__ import annotations

import re
from typing import Any

VARIANT_KEYS = ("version", "interface", "generation", "color", "capacity", "size", "ram", "storage")


def normalized(value: Any) -> str:
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", str(value or "").lower())


def variant_conflict(left: dict, right: dict) -> bool:
    a = normalized(" ".join(str(left.get(k, "")) for k in ("title", "model", "sku")))
    b = normalized(" ".join(str(right.get(k, "")) for k in ("title", "model", "sku")))
    if ((any(t in a for t in ("usbc", "typec")) and "lightning" in b)
            or (any(t in b for t in ("usbc", "typec")) and "lightning" in a)):
        return True
    for key in VARIANT_KEYS:
        av = normalized((left.get("specs") or {}).get(key))
        bv = normalized((right.get("specs") or {}).get(key))
        if av and bv and av != bv:
            return True
    ac, bc = normalized(left.get("condition")), normalized(right.get("condition"))
    ac = "new" if ac in {"new", "全新"} else ac
    bc = "new" if bc in {"new", "全新"} else bc
    return bool(ac and bc and ac != bc)


def same_item_relation(left: dict, right: dict) -> tuple[str, float, list[str]]:
    if left.get("index") is not None and left.get("index") == right.get("index"):
        return "same", 1.0, ["同一候选项"]
    if variant_conflict(left, right):
        return "different", 0.12, ["关键规格或成色冲突"]
    for key in ("brand", "model"):
        a, b = normalized(left.get(key)), normalized(right.get(key))
        if a and b and a != b:
            return "different", 0.15, [f"{key} 明确不一致"]
    platform = normalized(left.get("platform"))
    same_platform = bool(platform and platform == normalized(right.get("platform")))
    sku = normalized(left.get("sku"))
    same_sku = bool(same_platform and sku and sku == normalized(right.get("sku")))
    if same_platform and sku and right.get("sku") and not same_sku:
        return "different", 0.2, ["同平台 SKU 不一致"]
    a_specs, b_specs = left.get("specs") or {}, right.get("specs") or {}
    supplied = {k for k in VARIANT_KEYS if a_specs.get(k) or b_specs.get(k)}
    complete = all(a_specs.get(k) and b_specs.get(k) for k in supplied)
    model = normalized(left.get("model"))
    brand = normalized(left.get("brand"))
    same_model = bool(model and model == normalized(right.get("model")))
    same_brand = bool(brand and brand == normalized(right.get("brand")))
    if same_sku and complete:
        return "same", 0.98, ["同平台 SKU 一致且无规格冲突"]
    if same_brand and same_model and supplied and complete:
        return "same", 0.95, ["品牌、型号及已提供关键规格一致"]
    return "uncertain", 0.4 if same_model else 0.2, ["身份或关键规格证据不足，请补充型号、平台 SKU 与规格"]
