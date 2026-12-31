#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .local
chmod 700 .local
# Create-new output and database emptiness checks prevent accidental credential replacement.
exec docker compose run --rm --no-deps --user "$(id -u):$(id -g)" bootstrap
