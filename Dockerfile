FROM node:20-bookworm-slim AS frontend-build
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
WORKDIR /app

RUN set -eux; \
    rm -f /etc/apt/apt.conf.d/docker-clean; \
    for attempt in 1 2 3 4 5; do \
        if apt-get -o Acquire::http::Pipeline-Depth=0 update && \
            apt-get -o Acquire::http::Pipeline-Depth=0 install -y --no-install-recommends \
            tesseract-ocr \
            tesseract-ocr-deu \
            tesseract-ocr-eng; then \
            break; \
        fi; \
        if [ "$attempt" = 5 ]; then exit 1; fi; \
        sleep $((attempt * 5)); \
    done; \
    apt-get clean; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*
COPY backend/requirements-runtime.txt /tmp/requirements-runtime.txt
RUN pip install --no-cache-dir -r /tmp/requirements-runtime.txt

COPY backend /app/backend
COPY billweave_plugin_sdk /app/billweave_plugin_sdk
COPY alembic.ini /app/alembic.ini
COPY --from=frontend-build /frontend/dist /app/frontend_dist
RUN mkdir -p /app/storage /app/data /app/plugins /app/plugin_data /app/config

EXPOSE 8000
CMD ["uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
