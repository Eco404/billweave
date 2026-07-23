from typing import Any

from backend.app.plugins.receipt_recognition import RECEIPT_RECOGNIZER_CAPABILITY, ReceiptRecognizer


CAPABILITY_CONTRACTS: dict[str, type] = {
    RECEIPT_RECOGNIZER_CAPABILITY: ReceiptRecognizer,
}


def validate_capability_provider(capabilities: frozenset[str], instance: Any) -> None:
    for capability in capabilities:
        contract = CAPABILITY_CONTRACTS.get(capability)
        if contract is not None and not isinstance(instance, contract):
            raise TypeError(f"Plugin declares {capability!r} but does not implement its provider contract")
