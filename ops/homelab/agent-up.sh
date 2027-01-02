#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
RUN_UID=$(id -u)
RUN_GID=$(id -g)
export RUN_UID RUN_GID
[[ $RUN_UID != 0 ]] || exit 1
node ops/homelab/agent-security.mjs check "${AGENT_DIR:?}" || [[ $? == 2 ]]
compose=(docker compose -f ops/homelab/agent.yaml)
"${compose[@]}" config --format json | node ops/homelab/verify-image.mjs --compose
"${compose[@]}" up -d
