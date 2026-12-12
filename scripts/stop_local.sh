#!/usr/bin/env bash
# Stop the local (MinIO-backed) stack.
#
#   ./scripts/stop_local.sh          # stop containers, keep uploaded files
#   ./scripts/stop_local.sh --wipe   # stop and delete the MinIO volume as well
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ "${1:-}" == "--wipe" ]]; then
  docker compose -f docker-compose.local.yml down -v
  echo "Local stack stopped and the MinIO volume was deleted."
else
  docker compose -f docker-compose.local.yml down
  echo "Local stack stopped. Uploaded files remain in the MinIO volume."
fi