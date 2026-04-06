from collections import defaultdict


def ensure_positive_cents(value: int, *, allow_zero: bool = False) -> None:
    if allow_zero and value == 0:
        return
    if value <= 0:
        raise ValueError("Amount must be a positive integer number of cents.")


def cents_to_display(value: int) -> str:
    sign = "-" if value < 0 else ""
    absolute = abs(value)
    return f"{sign}{absolute // 100}.{absolute % 100:02d}"


def greedy_match_transfers(balances: dict[int, int]) -> list[dict[str, int]]:
    creditors = [[member_id, amount] for member_id, amount in balances.items() if amount > 0]
    debtors = [[member_id, -amount] for member_id, amount in balances.items() if amount < 0]
    transfers: list[dict[str, int]] = []
    creditor_index = 0
    debtor_index = 0

    while creditor_index < len(creditors) and debtor_index < len(debtors):
        to_member_id, credit_remaining = creditors[creditor_index]
        from_member_id, debt_remaining = debtors[debtor_index]
        amount = min(credit_remaining, debt_remaining)
        transfers.append(
            {
                "from_member_id": from_member_id,
                "to_member_id": to_member_id,
                "amount_cents": amount,
            }
        )
        creditors[creditor_index][1] -= amount
        debtors[debtor_index][1] -= amount
        if creditors[creditor_index][1] == 0:
            creditor_index += 1
        if debtors[debtor_index][1] == 0:
            debtor_index += 1

    return transfers


def combine_member_totals(rows: list[tuple[int, int]]) -> dict[int, int]:
    result: dict[int, int] = defaultdict(int)
    for member_id, amount_cents in rows:
        result[member_id] += amount_cents
    return dict(result)

