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

