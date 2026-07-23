# BillWeave

BillWeave is a shared-expense web application for multi-user, multi-ledger bookkeeping.

## Stack

- Backend: FastAPI, SQLAlchemy 2.x, APScheduler, SQLite
- Frontend: React, TypeScript, Vite, Ant Design
- Storage: local filesystem for receipt uploads

## Quick Start

1. Copy `.env.example` to `.env` and adjust values if needed.
2. Start the app with Docker Compose:

```bash
docker compose up --build
```

3. Open `http://localhost:8000`.
4. On first launch, create the initial super administrator account.

## Local Development

Backend:

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r backend/requirements.txt
uvicorn backend.app.main:app --reload
```

Frontend:

```bash
cd frontend
npm install
npm run dev
```

## Tests

```bash
pytest backend/tests
```

## Database Migrations

BillWeave uses Alembic to record the schema revision in the database's
`alembic_version` table. Application startup automatically upgrades the
database to the migration bundled with the running version before background
tasks or API traffic start.

The migration chain starts with `0001_legacy_schema`, which represents the
last unversioned BillWeave database, followed by `0002_current_schema`. An
unversioned database is matched against known revisions, stamped at the
matching revision, backed up, and then upgraded in order.

For SQLite, a schema upgrade first creates a consistent backup in the
`backups` directory next to the database file. With the default Docker setup,
these backups are stored under `/app/data/backups` and are included in the
persisted data volume. An unknown revision, a newer revision, a failed backup,
or an incompatible unversioned schema stops startup instead of modifying the
database speculatively.

Run an upgrade manually with:

```bash
python -m backend.app.core.migrations
```

After changing SQLAlchemy models, generate and review a new migration before
committing it:

```bash
alembic revision --autogenerate -m "describe the schema change"
pytest backend/tests
```
