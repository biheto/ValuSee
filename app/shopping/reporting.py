"""The model may select evidence, never author authoritative shopping facts."""
from __future__ import annotations

import json


def evidence_catalog(state: dict) -> dict[str, str]:
    catalog = {}
    for index, price in enumerate(state.get("price_breakdowns", [])):
        catalog[f"candidate:{index}:price"] = f"候选 {index + 1} 规则到手价：{float(price.get('final_price') or 0):.2f} 元"
    for index, match in enumerate(state.get("same_item_matches", [])):
        catalog[f"candidate:{index}:identity"] = f"候选 {index + 1} 同款关系：{match.get('relation', 'uncertain')}"
    for index, risk in enumerate(state.get("risk_reports", [])):
        catalog[f"candidate:{index}:risk"] = f"候选 {index + 1} 规则风险：{risk.get('overall_risk', 'unknown')}"
    return catalog


def render_explanations(text: str, state: dict) -> tuple[str, bool]:
    """Validate an exact schema and render only server-owned evidence statements.

    Free-form claims (including arbitrary prose alongside valid references) are
    rejected, not heuristically sanitized. This deliberately trades expressivity
    for verifiable claims in the final purchasing report.
    """
    catalog = evidence_catalog(state)
    try:
        payload = json.loads(text)
        if not isinstance(payload, dict) or set(payload) != {"explanations"}:
            raise ValueError("invalid explanation schema")
        entries = payload["explanations"]
        if not isinstance(entries, list) or len(entries) > 12:
            raise ValueError("invalid explanation count")
        lines = []
        for entry in entries:
            if not isinstance(entry, dict) or set(entry) != {"candidate_index", "evidence_ids"}:
                raise ValueError("unsupported claim fields")
            index, refs = entry["candidate_index"], entry["evidence_ids"]
            if type(index) is not int or not 0 <= index < len(state.get("price_breakdowns", [])):
                raise ValueError("invalid candidate")
            if not isinstance(refs, list) or not 1 <= len(refs) <= 3:
                raise ValueError("missing evidence")
            for ref in refs:
                if not isinstance(ref, str) or ref not in catalog or not ref.startswith(f"candidate:{index}:"):
                    raise ValueError("invalid evidence")
                lines.append(f"- {catalog[ref]}（证据 `{ref}`）")
        return ("\n\n## 决策依据\n" + "\n".join(dict.fromkeys(lines)) if lines else ""), True
    except (ValueError, TypeError, KeyError):
        return "", False
