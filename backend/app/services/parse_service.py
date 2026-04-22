import json
import re
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path
from typing import Any


RULES_DIR = Path(__file__).resolve().parent.parent / "receipt_rules"
AMOUNT_PATTERN = re.compile(r"(?P<amount>-?\d+[.,]\d{2})(?:\s+[A-Z](?:\s*\*)?)?\s*$")
PRICE_LINE_PATTERN = re.compile(r"^(?P<name>.+?)\s{2,}(?P<amount>-?\d+[.,]\d{2})(?:\s+[A-Z](?:\s*\*)?)?\s*$")
INLINE_PRICE_FALLBACK_PATTERN = re.compile(r"^(?P<name>.+?)\s+(?P<amount>-?\d+[.,]\d{2})(?:\s+[A-Z](?:\s*\*)?)?\s*$")
LAST_AMOUNT_PATTERN = re.compile(r"(-?\d+[.,]\d{2})(?!.*-?\d+[.,]\d{2})")
MULTIPLIER_PATTERN = re.compile(r"(?P<unit>\d+[.,]\d{2})\s*x\s*(?P<count>\d+)", re.IGNORECASE)
NO_ITEMS_WARNING = "warning.receipt.no_items"
TOTAL_MISMATCH_WARNING = "warning.receipt.total_mismatch"


class ParseServiceError(RuntimeError):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _extract_pdf_text(path: Path) -> str:
    from pypdf import PdfReader

    reader = PdfReader(str(path))
    return "\n".join((page.extract_text() or "") for page in reader.pages).strip()


def _extract_image_text(path: Path) -> str:
    tesseract = shutil.which("tesseract")
    if not tesseract:
        raise ParseServiceError("error.receipt.ocr_unavailable")
    result = subprocess.run(
        [tesseract, str(path), "stdout", "-l", "deu+eng"],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        raise ParseServiceError("error.receipt.ocr_failed")
    return result.stdout.strip()


def _extract_plain_text(path: Path) -> str:
    return path.read_text(encoding="utf-8").strip()


def _read_rule_file(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def _merge_rule_sets(base: dict[str, Any], extra: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for key, value in extra.items():
        if isinstance(value, list):
            merged[key] = [*merged.get(key, []), *value]
        elif isinstance(value, dict):
            merged[key] = {**merged.get(key, {}), **value}
        else:
            merged[key] = value
    return merged


def _normalize_ocr_text(raw_text: str, rules: dict[str, Any]) -> str:
    normalized_lines: list[str] = []
    substitutions = rules.get("ocr_substitutions", [])

    for raw_line in raw_text.splitlines():
        line = raw_line
        line = re.sub(r"(?<=\d),\s+(?=\d{2}\b)", ",", line)
        for item in substitutions:
            if not isinstance(item, dict):
                continue
            pattern = item.get("pattern")
            replacement = item.get("replacement", "")
            if not isinstance(pattern, str) or not isinstance(replacement, str):
                continue
            line = re.sub(pattern, replacement, line, flags=re.IGNORECASE)
        normalized_lines.append(line)

    return "\n".join(normalized_lines)


@lru_cache
def _load_rule_sets() -> tuple[dict[str, Any], list[dict[str, Any]]]:
    default_rules = _read_rule_file(RULES_DIR / "default.json")
    common_rules = _read_rule_file(RULES_DIR / "de" / "common.json")
    merchant_rules: list[dict[str, Any]] = []
    for path in sorted((RULES_DIR / "de").glob("*.json")):
        if path.name == "common.json":
            continue
        payload = _read_rule_file(path)
        if payload:
            merchant_rules.append(payload)
    return _merge_rule_sets(default_rules, common_rules), merchant_rules


def _compile_patterns(values: list[str]) -> list[re.Pattern[str]]:
    return [re.compile(value, re.IGNORECASE) for value in values]


def _pattern_matches(line: str, patterns: list[re.Pattern[str]]) -> bool:
    return any(pattern.search(line) for pattern in patterns)


def _parse_amount_to_cents(raw_value: str) -> int:
    normalized = raw_value.replace(".", "").replace(",", ".")
    return int(round(float(normalized) * 100))


def _parse_total_candidate(raw_text: str) -> float | None:
    lines = [line.strip() for line in raw_text.splitlines() if line.strip()]
    keyword_patterns = [
        re.compile(r"\b(summe|gesamtbetrag|total|amount due|zu zahlen|betrag)\b", re.IGNORECASE),
        re.compile(r"\b(kartenzahlung|kreditkarte|visa|mastercard|ec-karte|zahlung erfolgt)\b", re.IGNORECASE),
    ]
    eur_only_pattern = re.compile(r"^\s*eur\s+(-?\d+[.,]\d{2})\s*$", re.IGNORECASE)
    for line in reversed(lines):
        normalized = re.sub(r"\s+", " ", line).strip()
        eur_match = eur_only_pattern.match(normalized)
        if eur_match:
            return float(eur_match.group(1).replace(",", "."))
        if any(pattern.search(normalized) for pattern in keyword_patterns):
            amount_match = LAST_AMOUNT_PATTERN.search(normalized)
            if amount_match:
                return float(amount_match.group(1).replace(",", "."))
    return None


def _correct_amount_from_multiplier(line: str, amount_cents: int) -> int:
    matches = list(MULTIPLIER_PATTERN.finditer(line))
    if not matches:
        return amount_cents

    unit_cents = _parse_amount_to_cents(matches[-1].group("unit"))
    count = int(matches[-1].group("count"))
    expected_cents = unit_cents * count
    if 0 < abs(expected_cents - amount_cents) <= 10:
        return expected_cents
    return amount_cents


def _candidate_total_from_items(items: list[dict[str, Any]]) -> float | None:
    total_cents = 0
    has_candidate = False
    excluded_kinds = {"payment", "tax", "total"}
    for item in items:
        amount_cents = item.get("amount_cents")
        if not isinstance(amount_cents, int):
            continue
        if item.get("kind") in excluded_kinds:
            continue
        total_cents += amount_cents
        has_candidate = True
    if not has_candidate:
        return None
    return round(total_cents / 100, 2)


def refresh_parsed_result_warnings(parsed_result: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(parsed_result)
    items = normalized.get("items")
    normalized_items = items if isinstance(items, list) else []
    total_amount_candidate = normalized.get("total_amount_candidate")
    item_total_candidate = _candidate_total_from_items(normalized_items)
    warnings = normalized.get("warnings")
    retained_warnings = [
        warning
        for warning in (warnings if isinstance(warnings, list) else [])
        if isinstance(warning, str) and warning not in {TOTAL_MISMATCH_WARNING, NO_ITEMS_WARNING}
    ]

    if not normalized_items:
        retained_warnings.append(NO_ITEMS_WARNING)

    if (
        isinstance(total_amount_candidate, (int, float))
        and item_total_candidate is not None
        and abs(float(total_amount_candidate) - item_total_candidate) > 0.01
    ):
        retained_warnings.append(TOTAL_MISMATCH_WARNING)

    normalized["warnings"] = retained_warnings
    return normalized


def _parse_date_candidate(raw_text: str) -> str | None:
    patterns = [
        re.compile(r"\b(20\d{2}[-/.]\d{1,2}[-/.]\d{1,2})\b"),
        re.compile(r"\b(\d{1,2}[-/.]\d{1,2}[-/.]20\d{2})\b"),
        re.compile(r"\b(\d{1,2}[./]\d{1,2}[./]\d{2})\b"),
    ]
    for pattern in patterns:
        match = pattern.search(raw_text)
        if match:
            return match.group(1)
    return None


def _classify_item_kind(name: str, amount_cents: int, rules: dict[str, Any]) -> str:
    normalized = name.lower()

    if amount_cents < 0 and (
        any(pattern in normalized for pattern in rules.get("pfand_refund_patterns", []))
        or "leergut" in normalized
        or "pfand" in normalized
    ):
        return "pfand_refund"
    if amount_cents < 0 and any(pattern in normalized for pattern in rules.get("discount_patterns", [])):
        return "discount"
    if _pattern_matches(normalized, _compile_patterns(rules.get("pfand_refund_patterns", []))):
        return "pfand_refund"
    if _pattern_matches(normalized, _compile_patterns(rules.get("pfand_charge_patterns", []))):
        return "pfand_charge"
    if _pattern_matches(normalized, _compile_patterns(rules.get("discount_patterns", []))):
        return "discount"
    if _pattern_matches(normalized, _compile_patterns(rules.get("payment_patterns", []))):
        return "payment"
    if _pattern_matches(normalized, _compile_patterns(rules.get("tax_patterns", []))):
        return "tax"
    return "item"


def _build_search_query(name: str, merchant_name: str | None) -> str:
    if merchant_name:
        return f"{name} {merchant_name}"
    return name


def _select_rule_set(raw_text: str) -> tuple[dict[str, Any], str | None]:
    base_rules, merchant_rules = _load_rule_sets()
    lowered = raw_text.lower()
    selected_merchant_name: str | None = None
    selected_rules = dict(base_rules)

    for merchant_rule in merchant_rules:
        patterns = _compile_patterns(merchant_rule.get("merchant_patterns", []))
        if _pattern_matches(lowered, patterns):
            selected_rules = _merge_rule_sets(selected_rules, merchant_rule)
            selected_merchant_name = merchant_rule.get("merchant_name")
            break

    return selected_rules, selected_merchant_name


def _slice_receipt_body(lines: list[str], rules: dict[str, Any]) -> tuple[list[str], list[str]]:
    start_patterns = _compile_patterns(rules.get("start_patterns", []))
    stop_patterns = _compile_patterns(rules.get("stop_patterns", []))
    ignore_patterns = _compile_patterns(rules.get("ignore_patterns", []))

    start_index = 0
    for index, line in enumerate(lines):
        if _pattern_matches(line, start_patterns):
            start_index = index + 1
            break

    body: list[str] = []
    ignored_lines: list[str] = []
    for line in lines[start_index:]:
        if _pattern_matches(line, stop_patterns):
            break
        if _pattern_matches(line, ignore_patterns):
            ignored_lines.append(line)
            continue
        body.append(line)

    if not body:
        fallback_body: list[str] = []
        for line in lines:
            if _pattern_matches(line, ignore_patterns):
                ignored_lines.append(line)
                continue
            if _pattern_matches(line, stop_patterns):
                continue
            fallback_body.append(line)
        body = fallback_body

    return body, ignored_lines


def _is_continuation_line(line: str, rules: dict[str, Any]) -> bool:
    patterns = _compile_patterns(rules.get("continuation_patterns", []))
    return _pattern_matches(line, patterns)


def _normalize_item_name(name: str) -> str:
    return re.sub(r"\s{2,}", " ", name).strip(" -")


def _extract_receipt_items(lines: list[str], rules: dict[str, Any], merchant_name: str | None) -> tuple[list[dict[str, Any]], list[str]]:
    items: list[dict[str, Any]] = []
    ignored_lines: list[str] = []
    index = 0

    while index < len(lines):
        line = lines[index].strip()
        if not line:
            index += 1
            continue

        if _is_continuation_line(line, rules):
            ignored_lines.append(line)
            index += 1
            continue

        match = PRICE_LINE_PATTERN.match(line) or INLINE_PRICE_FALLBACK_PATTERN.match(line)
        name = ""
        amount_cents: int | None = None
        detail: str | None = None
        confidence = 0.88
        raw_parts = [line]

        if match:
            name = _normalize_item_name(match.group("name"))
            amount_cents = _correct_amount_from_multiplier(line, _parse_amount_to_cents(match.group("amount")))
            if index + 1 < len(lines) and _is_continuation_line(lines[index + 1].strip(), rules):
                detail = lines[index + 1].strip()
                raw_parts.append(detail)
                index += 1
                confidence = 0.96
            else:
                confidence = 0.91
        else:
            pending_name = _normalize_item_name(line)
            if index + 1 < len(lines):
                next_line = lines[index + 1].strip()
                amount_match = AMOUNT_PATTERN.search(next_line)
                if amount_match:
                    name = pending_name
                    amount_cents = _parse_amount_to_cents(amount_match.group("amount"))
                    detail = next_line
                    raw_parts.append(next_line)
                    index += 1
                    confidence = 0.84

        if amount_cents is None or not name:
            ignored_lines.append(line)
            index += 1
            continue

        kind = _classify_item_kind(f"{name} {detail or ''}".strip(), amount_cents, rules)
        item_id = f"item-{len(items) + 1}"
        item = {
            "item_id": item_id,
            "raw_text": " | ".join(raw_parts),
            "name": name,
            "amount_cents": amount_cents,
            "kind": kind,
            "detail": detail,
            "confidence": round(confidence, 2),
            "search_query": _build_search_query(name, merchant_name),
        }
        items.append(item)
        index += 1

    return items, ignored_lines


def parse_receipt_file(path: Path, mime_type: str) -> tuple[str, dict[str, Any]]:
    warnings: list[str] = []

    suffix = path.suffix.lower()
    if mime_type == "application/pdf" or suffix == ".pdf":
        raw_text = _extract_pdf_text(path)
    elif mime_type.startswith("text/") or suffix in {".txt", ".text"}:
        raw_text = _extract_plain_text(path)
    else:
        raw_text = _extract_image_text(path)

    rules, selected_merchant = _select_rule_set(raw_text)
    normalized_text = _normalize_ocr_text(raw_text, rules)
    lines = [line.strip() for line in normalized_text.splitlines() if line.strip()]
    merchant_candidate = selected_merchant or next((line for line in lines if line), None)
    body_lines, ignored_lines = _slice_receipt_body(lines, rules)
    items, extracted_ignored_lines = _extract_receipt_items(body_lines, rules, merchant_candidate)
    ignored_lines.extend(extracted_ignored_lines)

    if not items:
        warnings.append(NO_ITEMS_WARNING)

    explicit_total_candidate = _parse_total_candidate(normalized_text)
    item_total_candidate = _candidate_total_from_items(items)
    total_amount_candidate = explicit_total_candidate if explicit_total_candidate is not None else item_total_candidate

    if (
        explicit_total_candidate is not None
        and item_total_candidate is not None
        and abs(explicit_total_candidate - item_total_candidate) > 0.01
    ):
        warnings.append(TOTAL_MISMATCH_WARNING)

    parsed = {
        "merchant_candidate": merchant_candidate,
        "merchant_rule": selected_merchant,
        "date_candidate": _parse_date_candidate(normalized_text),
        "total_amount_candidate": total_amount_candidate,
        "currency_candidate": next(
            (keyword for keyword in rules.get("currency_keywords", []) if keyword.lower() in normalized_text.lower()),
            None,
        ),
        "items": items,
        "ignored_lines": ignored_lines[:80],
        "warnings": warnings,
    }
    return raw_text, refresh_parsed_result_warnings(parsed)
