#!/usr/bin/env bash
# Start CloudShare with a self-hosted MinIO backend: no AWS account required.
#
#   ./scripts/start_local.sh              # two nodes + MinIO, console on :8000
#   ./scripts/start_local.sh --with-nginx  # add the load balancer on :80
#
# The application image and code are the same ones used on EC2; only the storage
# endpoint and credentials differ.
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is required. Install Docker Engine with the Compose plugin first." >&2
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "The 'docker compose' plugin is required (v2)." >&2
  exit 1
fi

if [[ ! -f .env ]]; then
  cp .env.local.example .env
  echo "Created .env from .env.local.example (local-only values)."
fi

PROFILE_ARGS=()
if [[ "${1:-}" == "--with-nginx" ]]; then
  PROFILE_ARGS=(--profile bonus)
fi

echo "Starting MinIO, node1, node2${PROFILE_ARGS[0]:+ and nginx} ..."
docker compose -f docker-compose.local.yml "${PROFILE_ARGS[@]}" up -d --build

echo
echo "Waiting for the console to answer ..."
for _ in $(seq 1 40); do
  if curl -fsS -o /dev/null "http://127.0.0.1:8000/healthz" 2>/dev/null; then
    echo
    echo "Console      : http://localhost:8000"
    echo "Second node  : http://localhost:8001"
    echo "MinIO console: http://localhost:9001  (user: cloudshare)"
    [[ "${1:-}" == "--with-nginx" ]] && echo "Nginx        : http://localhost"
    echo
    echo "Stop with: ./scripts/stop_local.sh"
    exit 0
  fi
  sleep 2
done

echo "The console did not become ready. Inspect logs with:" >&2
echo "  docker compose -f docker-compose.local.yml logs -f node1" >&2
exit 1