from datetime import UTC, date, datetime


def utcnow() -> datetime:
    return datetime.now(UTC)


def current_date() -> date:
    return utcnow().date()

