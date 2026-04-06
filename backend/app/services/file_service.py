from pathlib import Path

from fastapi import UploadFile

from backend.app.core.config import get_settings
from backend.app.utils.dates import utcnow


def _build_timestamped_name(original_name: str) -> str:
    extension = Path(original_name or "upload.bin").suffix
    return f"{utcnow().strftime('%Y%m%dT%H%M%S%fZ')}{extension}"


def save_receipt_upload(ledger_id: int, upload: UploadFile) -> tuple[str, str, int]:
    now = utcnow()
    settings = get_settings()
    stored_name = _build_timestamped_name(upload.filename or "upload.bin")
    relative_dir = Path("receipts") / f"ledger_{ledger_id}" / f"{now.year:04d}" / f"{now.month:02d}"
    target_dir = settings.storage_path / relative_dir
    target_dir.mkdir(parents=True, exist_ok=True)
    content = upload.file.read()
    target_path = target_dir / stored_name
    suffix_index = 1
    while target_path.exists():
        stem = Path(stored_name).stem
        extension = Path(stored_name).suffix
        candidate_name = f"{stem}_{suffix_index}{extension}"
        target_path = target_dir / candidate_name
        suffix_index += 1
    stored_name = target_path.name
    target_path.write_bytes(content)
    return (relative_dir / stored_name).as_posix(), stored_name, len(content)


def absolute_storage_path(relative_path: str) -> Path:
    return get_settings().storage_path / relative_path


def delete_storage_file(relative_path: str) -> None:
    path = absolute_storage_path(relative_path)
    if path.exists():
        path.unlink()
