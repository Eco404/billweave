from __future__ import annotations

from copy import deepcopy
from typing import Any

from billweave_plugin_sdk import RECEIPT_RESULT_SCHEMA_VERSION

KNOWN_ITEM_KINDS = {
    "item",
    "discount",
    "pfand_charge",
    "pfand_refund",
    "total",
    "tax",
    "payment",
    "unknown",
}


def normalize_receipt_result(payload: dict[str, Any]) -> dict[str, Any]:
    result = deepcopy(payload)
    result["schema_version"] = RECEIPT_RESULT_SCHEMA_VERSION
    result["merchant_candidate"] = _optional_text(result.get("merchant_candidate"))
    result["date_candidate"] = _optional_text(result.get("date_candidate"))
    result["currency_candidate"] = _optional_text(result.get("currency_candidate"))
    result["total_amount_candidate"] = _optional_number(result.get("total_amount_candidate"))

    raw_items = result.get("items") if isinstance(result.get("items"), list) else []
    normalized_items: list[dict[str, Any]] = []
    used_ids: set[str] = set()
    for index, raw_item in enumerate(raw_items, start=1):
        if not isinstance(raw_item, dict):
            continue
        item_id = _optional_text(raw_item.get("item_id")) or f"item-{index}"
        if item_id in used_ids:
            suffix = 2
            while f"{item_id}-{suffix}" in used_ids:
                suffix += 1
            item_id = f"{item_id}-{suffix}"
        used_ids.add(item_id)
        amount = raw_item.get("amount_cents")
        if isinstance(amount, bool) or not isinstance(amount, (int, float)):
            continue
        kind = _optional_text(raw_item.get("kind")) or "unknown"
        normalized_items.append(
            {
                **raw_item,
                "item_id": item_id,
                "raw_text": _optional_text(raw_item.get("raw_text")) or "",
                "name": _optional_text(raw_item.get("name")) or "未命名项目",
                "inferred_name": _optional_text(raw_item.get("inferred_name")),
                "amount_cents": int(round(amount)),
                "kind": kind if kind in KNOWN_ITEM_KINDS else "unknown",
                "detail": _optional_text(raw_item.get("detail")),
                "search_query": _optional_text(raw_item.get("search_query")),
                "parent_item_id": _optional_text(raw_item.get("parent_item_id")),
                "default_selected": bool(raw_item.get("default_selected", True)),
            }
        )

    valid_ids = {item["item_id"] for item in normalized_items}
    for item in normalized_items:
        parent_id = item.get("parent_item_id")
        if parent_id not in valid_ids or parent_id == item["item_id"]:
            item["parent_item_id"] = None
    result["items"] = normalized_items
    result["ignored_lines"] = [str(item) for item in result.get("ignored_lines", []) if isinstance(item, str)][:200]
    result["warnings"] = [item for item in result.get("warnings", []) if isinstance(item, (str, dict))]
    return result


def _optional_text(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    normalized = value.strip()
    return normalized or None


def _optional_number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return round(float(value), 2)
