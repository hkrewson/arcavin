#!/usr/bin/env bash
# Only on a disposable GitHub runner. Use the same images as the release rehearsal.
set -euo pipefail
docker tag arcavin-server:ci arcavin-dev-api
docker tag arcavin-server:ci arcavin-mcp:test
docker tag arcavin-script-runner:ci arcavin-script-runner:local
mkdir -p .local "${RUNNER_TEMP:?}/web"
git checkout-index --all --prefix="$RUNNER_TEMP/web/"
export COMPOSE_FILE=compose.yaml:scripts/ci/compose.yaml
npm ci
npx playwright install --with-deps chromium webkit firefox
docker compose up --no-build -d --wait --wait-timeout 180
case "$1" in
  workspace)
    npm run test:smoke
    npm run test:brand -- --docker
    npm run test:migrations
    npm run test:accounts:browser
    npm run test:acl
    npm run test:phase-six
    npm run test:phase-six:browser
    node scripts/identity-smoke.mjs --automations
    npm run test:phase-two
    npm run test:formula:browser
    npm run test:jobs:browser
    node scripts/identity-smoke.mjs --sync --mcp
    npm run test:relationships
    npm run test:studio
    npm run test:recovery ;;
  schedules)
    npm run test:sync:browser
    npm run test:sync:schedule-options
    npm run test:sync:schedule-baseline
    npm run test:sync:schedule-full
    npm run test:sync:schedule-incremental
    npm run test:sync:schedule-concurrency
    npm run test:sync:schedule-recovery
    npm run test:sync:schedule-studio
    npm run test:sync:schedule-health
    npm run test:sync:accessibility ;;
  pairs)
    npm run test:sync:mixed-reports
    npm run test:sync:pair-reports
    npm run test:sync:pairs
    npm run test:sync:pair-protocol
    npm run test:sync:pair-auth
    npm run test:sync:pair-schedule
    npm run test:sync:pair-recovery
    npm run test:sync:pair-studio
    npm run test:sync:pair-full
    npm run test:sync:pair-incremental ;;
  *) exit 2 ;;
esac
