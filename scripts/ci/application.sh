#!/usr/bin/env bash
# SEC-07 always owns its site, credentials and volume. No external target option.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
unset COMPOSE_FILE COMPOSE_PROJECT_NAME
lab=ops/homelab/lab.sh
tag=$(openssl rand -hex 8)
export ARCAVIN_SITE="validation-$tag"
site=".local/lab-$ARCAVIN_SITE"
export STUDIO_BIND=127.0.0.1:19447 ARCAVIN_STUDIO_ORIGIN=https://localhost:19447
"$lab" prepare
cleanup() {
  "$lab" compose down -v >/dev/null || exit 1
  rm -rf -- "$site"
}
trap cleanup EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
  -addext subjectAltName=DNS:localhost,IP:127.0.0.1 \
  -keyout "$site/tls/server.key" -out "$site/tls/server.crt" 2>/dev/null
"$lab" init
"$lab" compose up -d --wait api studio
[[ $("$lab" compose port studio 9443) == "$STUDIO_BIND" ]]
for service in database api studio; do
  cid=$("$lab" compose ps -q "$service")
  if [[ $service != studio ]]; then
    [[ $(docker inspect -f '{{len .HostConfig.PortBindings}}' "$cid") == 0 ]]
  fi
  printf '%s %s\n' "$service" "$(docker inspect -f '{{.Image}}' "$cid")"
done
node scripts/application-checks.mjs

# SEC-08. Exercise the operator commands only on this synthetic validation site.
owner=$("$lab" compose exec -T database psql -XqAt -U arcavin_bootstrap -d arcavin \
  -c "SELECT principal_id FROM metadata.memberships WHERE role='owner'")
if "$lab" contain-owner "$owner" >"$site/guard.log" 2>&1; then
  echo "Online containment was not blocked" >&2
  exit 1
fi
grep -q 'only the database' "$site/guard.log"
"$lab" compose stop studio api
"$lab" contain-owner "$owner"
"$lab" owner-code
# Capture the exact logger arguments without sending synthetic alerts off-host.
mkdir "$site/bin"
cat > "$site/bin/logger" <<'LOGGER'
#!/bin/sh
printf '%s\n' "$*" >> "$TEST_ALERT_LOG"
LOGGER
chmod 700 "$site/bin/logger"
export TEST_ALERT_LOG="$PWD/$site/alerts.log"
alerts() { PATH="$PWD/$site/bin:$PATH" node ops/homelab/security-alerts.mjs; }
alerts
grep -q 'account.owner_contained .*operator: Keep ingress closed' "$TEST_ALERT_LOG"
grep -q 'account.owner_code .*operator: Confirm operator' "$TEST_ALERT_LOG"
before=$(wc -l < "$TEST_ALERT_LOG")
alerts
[[ $(wc -l < "$TEST_ALERT_LOG") == "$before" ]]
echo "SEC-08 operator guard, containment, recovery code and local alert capture passed."
