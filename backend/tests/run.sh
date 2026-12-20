#!/usr/bin/env bash
# Backend tests against a throwaway PostgreSQL in Docker (there is no local venv).
#   ./backend/tests/run.sh [pytest args]
set -euo pipefail
cd "$(dirname "$0")/.."
NET=lyst-test-net; DB=lyst-test-db; IMG=lyst-backend-test
docker network create "$NET" >/dev/null 2>&1 || true
docker rm -f "$DB" >/dev/null 2>&1 || true
docker run -d --rm --name "$DB" --network "$NET" -e POSTGRES_USER=lyst -e POSTGRES_PASSWORD=lyst -e POSTGRES_DB=lyst postgres:16-alpine >/dev/null
trap 'docker rm -f "$DB" >/dev/null 2>&1 || true' EXIT
docker build -q -t "$IMG" . >/dev/null
until docker exec "$DB" pg_isready -U lyst >/dev/null 2>&1; do sleep 1; done
sleep 1
docker run --rm --network "$NET" -u root \
  -e DATABASE_URL=postgresql+asyncpg://lyst:lyst@$DB:5432/lyst \
  -v "$PWD/tests:/app/tests:ro" -v "$PWD/requirements-dev.txt:/app/requirements-dev.txt:ro" -v "$PWD/pytest.ini:/app/pytest.ini:ro" \
  "$IMG" sh -c "pip install -q -r requirements-dev.txt && alembic upgrade head && alembic downgrade 0034 && alembic upgrade head && python -m pytest -q -p no:cacheprovider $*"
