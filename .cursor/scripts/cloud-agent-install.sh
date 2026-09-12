#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."

if [ ! -f .env ]; then
  cp .env.example .env
fi

if ! grep -q '^JWT_SECRET=.\+' .env; then
  if grep -q '^JWT_SECRET=' .env; then
    sed -i 's/^JWT_SECRET=.*/JWT_SECRET=dev-secret-key-for-local-testing-only/' .env
  else
    echo 'JWT_SECRET=dev-secret-key-for-local-testing-only' >> .env
  fi
fi

npm ci
npm run generate:swagger
