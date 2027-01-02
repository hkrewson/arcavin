#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
lab=ops/homelab/lab.sh
tag=$(openssl rand -hex 6)
src="test-$tag"
dst="restore-$tag"
export STUDIO_BIND=127.0.0.1:19443
export ARCAVIN_BACKUP_KEY="$PWD/.local/lab-$src/key"
export ARCAVIN_SITE=$src
cleanup() {
 for n in "$src" "$dst"; do
   ARCAVIN_SITE=$n "$lab" compose --profile agents --profile scripts down -v >/dev/null
   rm -rf ".local/lab-$n"
 done
}
trap cleanup EXIT
prepare() {
 "$lab" prepare
 site=".local/lab-$ARCAVIN_SITE"
 openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=IP:127.0.0.1 -keyout "$site/tls/server.key" -out "$site/tls/server.crt" 2>/dev/null
}
prepare
openssl rand 32 > "$ARCAVIN_BACKUP_KEY"
"$lab" init --token
"$lab" up
verify() { NODE_EXTRA_CA_CERTS="$site/tls/server.crt" node ops/homelab/verify.mjs "$1" "$src"; }
sql() { "$lab" compose exec -T database psql -XqAt -U arcavin_bootstrap -d arcavin -v ON_ERROR_STOP=1 "$@"; }
expected=$(verify seed)
for service in database worker api; do
 [[ $(docker inspect -f '{{len .HostConfig.PortBindings}}' "$("$lab" compose ps -q "$service")") == 0 ]]
done
[[ $("$lab" compose port studio 9443) == "$STUDIO_BIND" ]]
for service in api worker studio; do
 cid=$("$lab" compose ps -q "$service")
 [[ $(docker inspect -f '{{.HostConfig.ReadonlyRootfs}} {{index .HostConfig.CapDrop 0}} {{index .HostConfig.SecurityOpt 0}}' "$cid") == "true ALL no-new-privileges:true" ]]
 [[ $(docker inspect -f '{{.Config.User}}' "$cid") == "$(id -u):$(id -g)" ]]
done
[[ $(sql -c "SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls)
 AND NOT pg_has_role('arcavin_app','arcavin_migrator','MEMBER')
 AND NOT has_schema_privilege('arcavin_app','workspace','CREATE')
 AND NOT has_schema_privilege('arcavin_app','metadata','CREATE')
 AND NOT has_table_privilege('arcavin_app','metadata.audit_events','UPDATE,DELETE')
 AND NOT has_table_privilege('arcavin_app','metadata._sqlx_migrations','UPDATE,DELETE,INSERT')
 FROM pg_roles WHERE rolname='arcavin_app'") == t ]]
api_id=$("$lab" compose ps -q api)
api_started=$(docker inspect -f '{{.State.StartedAt}}' "$api_id")
# Crash only the rehearsal database. Keep the API process and its existing pool alive.
"$lab" compose kill -s SIGKILL database
verify offline
"$lab" compose up -d --wait database
curl -fsS --retry 8 --retry-delay 1 --retry-all-errors --cacert "$site/tls/server.crt" "https://$STUDIO_BIND/health/ready" >/dev/null
[[ $(docker inspect -f '{{.State.StartedAt}}' "$api_id") == "$api_started" ]]
printf '%s' "$expected" | verify reconnected
echo 'Crash recovery, retry receipts, role and container restrictions passed.'
"$lab" compose stop worker
sql < ops/homelab/seed.sql
sql < ops/homelab/seed-publishing.sql
"$lab" owner-code
[[ -s "$site/access/owner.code" ]]
[[ $(sql -c "SELECT count(*) FROM metadata.accounts WHERE code_hash IS NOT NULL AND code_until>now()") == 1 ]]
dump="$site/test.arcavin"
"$lab" backup "$dump"
if "$lab" restore "$dump"; then exit 1; fi
"$lab" compose down
export ARCAVIN_SITE=$dst
prepare
cp "$dump" "$site/bad"
printf x >> "$site/bad"
if "$lab" restore "$site/bad" 2>"$site/error"; then exit 1; fi
openssl rand 32 > "$site/wrong-key"
if ARCAVIN_BACKUP_KEY="$site/wrong-key" "$lab" restore "$dump" 2>"$site/error"; then exit 1; fi
started=$SECONDS
"$lab" restore "$dump"
sql < ops/homelab/check-publishing.sql
[[ $(sql -c "SELECT count(*) FROM metadata.accounts WHERE password_hash IS NULL AND code_hash IS NULL AND code_until IS NULL") == 1 ]]
[[ $(sql -c "SELECT (SELECT count(*) FROM metadata.mirrors WHERE NOT enabled AND next_run_at IS NULL AND published_run_id IN (SELECT id FROM metadata.sync_runs WHERE state='published'))=1
AND (SELECT count(*) FROM metadata.sync_runs WHERE state='cancelled')=1
AND (SELECT count(*) FROM metadata.automations WHERE NOT enabled AND next_run_at IS NULL)=2
AND (SELECT count(*) FROM metadata.automation_runs WHERE state='cancelled' AND reason='restore_cancelled')=1
AND (SELECT count(*) FROM metadata.automation_runs WHERE delivery='cancelled' AND delivery_reason='restore_cancelled' AND due_at IS NULL)=3
AND NOT EXISTS (SELECT FROM metadata.sync_staging)
AND NOT EXISTS (SELECT FROM metadata.agents WHERE enrolled_at IS NOT NULL)
AND (SELECT count(*) FROM metadata.agent_jobs WHERE status='cancelled')=1
AND EXISTS (SELECT FROM metadata.calculation_jobs WHERE lease_token IS NULL AND completed_generation<generation)") == t ]]
"$lab" up
printf '%s' "$expected" | verify restored
unset expected
echo "Restore through verified HTTPS read/write took $((SECONDS-started)) seconds."
for _ in {1..20}; do
 [[ $(sql -c 'SELECT count(*) FROM metadata.calculation_jobs WHERE completed_generation<generation') == 0 ]] && break
 sleep 1
done
[[ $(sql -c "SELECT NOT EXISTS (SELECT FROM metadata.calculation_jobs WHERE completed_generation<generation) AND (SELECT count(*) FROM metadata.sync_runs)=2") == t ]]
echo 'Fresh-target recovery passed, remote work remains paused and local calculation jobs completed.'

"$lab" compose --profile scripts up -d --wait script-runner script-worker
runner=$("$lab" compose --profile scripts ps -q script-runner)
[[ $(docker inspect -f '{{.HostConfig.NetworkMode}} {{.HostConfig.ReadonlyRootfs}}' "$runner") == "none true" ]]
sql <<'SQL'
WITH sample AS (
 INSERT INTO metadata.automations(id,workspace_id,principal_id,table_id,name,version,trigger_kind,conditions,enabled,script)
 SELECT gen_random_uuid(),workspace_id,principal_id,table_id,'Script check',1,'manual','[]',true,
 '{"source":"return String(ctx.records.length)","read_fields":[],"write_fields":[],"dry_run":true}' FROM metadata.automations WHERE name='Scheduled check'
 RETURNING id
)
INSERT INTO metadata.automation_runs(automation_id,version,origin) SELECT id,1,'manual' FROM sample;
SQL
for _ in {1..15}; do
 [[ $(sql -c "SELECT count(*) FROM metadata.automation_runs WHERE state='queued'") == 0 ]] && break
 sleep 1
done
if [[ $(sql -c "SELECT count(*) FROM metadata.automation_runs WHERE script_dry_run AND script_message='1'") != 1 ]]; then
  sql -c "SELECT state, reason, script_dry_run FROM metadata.automation_runs WHERE automation_id IN (SELECT id FROM metadata.automations WHERE name='Script check')"
  echo 'Isolated script did not return the expected record count.' >&2
  exit 1
fi
[[ $(sql -c "SELECT NOT EXISTS (SELECT FROM metadata.automation_runs r JOIN metadata.automations a ON a.id=r.automation_id
 WHERE a.name IN ('Scheduled check','Notification check') AND (a.enabled OR r.state='queued' OR r.script_message IS NOT NULL OR r.delivery IN ('pending','sending','retry')))
 AND EXISTS (SELECT FROM metadata.automation_runs r JOIN metadata.automations a ON a.id=r.automation_id
 WHERE a.name='Scheduled check' AND a.script IS NOT NULL AND r.state='cancelled' AND r.reason='restore_cancelled')") == t ]]
echo 'Restored script and three webhook states remain quarantined. Fresh isolated script passed.'

RUN_UID=$(id -u)
RUN_GID=$(id -g)
export RUN_UID RUN_GID AGENT_DIR="$PWD/$site/agent"
export GATEWAY_BIND=127.0.0.1:19444
remote() { docker compose -p "arcavin-remote-$tag" -f ops/homelab/agent.yaml -f ops/homelab/remote-test.yaml "$@"; }
remote_check() { NODE_EXTRA_CA_CERTS="$site/tls/server.crt" node ops/homelab/remote-test.mjs "$1"; }
remote_check prepare
trap 'remote down -v; cleanup' EXIT
"$lab" compose --profile agents up -d gateway
remote up -d --wait
remote_check verify
sql < ops/homelab/check-publishing.sql
echo 'Publishing restore passed before startup and after worker and agent activity. Decisions retained, grants disabled and interrupted deliveries fenced.'
