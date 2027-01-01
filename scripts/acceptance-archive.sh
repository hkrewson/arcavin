#!/usr/bin/env bash
# Only export the temporary database created by identity-smoke.
set -euo pipefail
umask 077
[[ $1 =~ ^arcavin_identity_test_[0-9a-f]+$ ]] || exit 2
docker compose exec -T database pg_dump -U arcavin_bootstrap -d "$1" -Fc |
  node ops/homelab/archive.mjs encrypt "${ARCAVIN_BACKUP_KEY:?}" "${ARCAVIN_ACCEPTANCE_ARCHIVE:?}"
