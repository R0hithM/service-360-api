#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."

if [ ! -f .env ]; then
  cp .env.example .env
  if ! grep -q '^JWT_SECRET=.\+' .env; then
    echo 'JWT_SECRET=dev-secret-key-for-local-testing-only' >> .env
  fi
fi

if ! command -v pg_isready >/dev/null 2>&1; then
  echo "PostgreSQL client not found; install postgresql in the base image or snapshot."
  exit 1
fi

if ! pg_isready -q 2>/dev/null; then
  if command -v pg_ctlcluster >/dev/null 2>&1; then
    sudo pg_ctlcluster 16 main start
  else
    sudo service postgresql start
  fi
fi

for _ in $(seq 1 30); do
  if pg_isready -q 2>/dev/null; then
    break
  fi
  sleep 1
done

if ! pg_isready -q 2>/dev/null; then
  echo "PostgreSQL failed to become ready."
  exit 1
fi

sudo -u postgres psql -c "ALTER USER postgres PASSWORD 'postgres';" >/dev/null 2>&1 || true

if ! sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname = 'service_360'" | grep -q 1; then
  sudo -u postgres createdb service_360
fi

sudo -u postgres psql -d service_360 -f POSTGRES_DB.sql -q
