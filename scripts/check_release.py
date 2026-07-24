from __future__ import annotations

import ast
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SEMVER_PATTERN = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")


def main() -> None:
    app_version = _read_app_version()
    package = _read_json(ROOT / "frontend" / "package.json")
    package_lock = _read_json(ROOT / "frontend" / "package-lock.json")
    versions = {
        "backend/app/version.py": app_version,
        "frontend/package.json": package.get("version"),
        "frontend/package-lock.json": package_lock.get("version"),
        "frontend/package-lock.json packages['']": package_lock.get("packages", {}).get("", {}).get("version"),
    }
    invalid = {name: value for name, value in versions.items() if value != app_version}
    if not SEMVER_PATTERN.fullmatch(app_version):
        raise SystemExit(f"Invalid semantic version: {app_version}")
    if invalid:
        details = ", ".join(f"{name}={value!r}" for name, value in invalid.items())
        raise SystemExit(f"Version mismatch; expected {app_version}: {details}")
    print(f"BillWeave release metadata is consistent: {app_version}")


def _read_app_version() -> str:
    module = ast.parse((ROOT / "backend" / "app" / "version.py").read_text(encoding="utf-8"))
    for statement in module.body:
        if isinstance(statement, ast.Assign):
            if any(isinstance(target, ast.Name) and target.id == "APP_VERSION" for target in statement.targets):
                value = ast.literal_eval(statement.value)
                if isinstance(value, str):
                    return value
    raise SystemExit("APP_VERSION was not found in backend/app/version.py")


def _read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
