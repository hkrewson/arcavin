#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if command -v cargo >/dev/null 2>&1 && [[ "${ARCAVIN_RUST_DOCKER:-0}" != 1 ]]; then
  exec cargo "$@"
fi
exec docker compose run --rm --no-deps -T rust cargo "$@"
