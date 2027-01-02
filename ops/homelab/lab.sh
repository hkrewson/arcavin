#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
export RUN_UID=$(id -u) RUN_GID=$(id -g)
[[ $RUN_UID != 0 ]] || { echo 'Run as a non-root deployment user.' >&2; exit 1; }
name=${ARCAVIN_SITE:-main}
[[ $name =~ ^[a-z][a-z0-9-]{0,40}$ ]] || exit 2
export SITE="$PWD/.local/lab-$name"
files=(-f ops/homelab/compose.yaml)
if [[ $name == rollback-* && -n ${ARCAVIN_IMAGE:-} ]]; then
  # Old rollback fixtures used a shell launcher and curl.
  if [[ $(docker image inspect -f '{{index .Config.Labels "io.arcavin.runtime"}}' "$ARCAVIN_IMAGE") != native ]]; then
    files+=(-f ops/homelab/legacy-rehearsal.yaml)
  fi
fi
dc() { docker compose "${files[@]}" -p "arcavin-lab-$name" "$@"; }
case ${1:-} in
  prepare|backup) ;;
  compose)
    case " $* " in
      *" up "*|*" run "*|*" create "*) dc --profile '*' config --format json | node ops/homelab/verify-image.mjs --compose ;;
    esac ;;
  *) dc --profile '*' config --format json | node ops/homelab/verify-image.mjs --compose ;;
esac
db() { dc exec -T database "$@"; }
sql() { db psql -XqAt -v ON_ERROR_STOP=1 -U arcavin_bootstrap -d arcavin "$@"; }
fresh() {
 dc up -d --wait database
 [[ $(sql -c "SELECT count(*) FROM pg_roles WHERE rolname IN ('arcavin_app','arcavin_migrator','arcavin_gateway')") == 0 &&
    $(sql -c "SELECT count(*) FROM pg_namespace WHERE nspname IN ('metadata','workspace')") == 0 ]] ||
    { echo 'Refusing initialized target. Choose a fresh ARCAVIN_SITE.' >&2; exit 1; }
 local app migrator gateway
 gateway=$(cat "$SITE/gateway-password")
 [[ $gateway =~ ^[0-9a-f]{64}$ ]]
 app=$(cat "$SITE/app")
 migrator=$(cat "$SITE/migrator")
 [[ $app =~ ^[0-9a-f]{64}$ && $migrator =~ ^[0-9a-f]{64}$ ]]
 sql <<SQL
BEGIN;
REVOKE ALL ON DATABASE arcavin FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE ROLE arcavin_gateway NOLOGIN NOINHERIT PASSWORD '$gateway';
CREATE ROLE arcavin_app NOLOGIN PASSWORD '$app';
CREATE ROLE arcavin_migrator NOLOGIN PASSWORD '$migrator';
GRANT CONNECT ON DATABASE arcavin TO arcavin_app,arcavin_migrator,arcavin_gateway;
COMMIT;
SQL
}
migrate() {
 dc run --rm --no-deps admin arcavin-admin migrate
 # Historic rollback targets predate the publishing schema and gateway role.
 if [[ $name == rollback-* && $(sql -c "SELECT to_regclass('metadata.publish_controls') IS NULL") == t ]]; then
   return
 fi
 [[ -f $SITE/gateway-password && ! -L $SITE/gateway-password ]] || {
   echo 'Provision the gateway role first with lab.sh prepare-gateway.' >&2
   exit 1
 }
 sql < ops/postgres/gateway.sql
 sql -c 'ALTER ROLE arcavin_gateway LOGIN'
}
owner_code() {
 local code_file="owner-$(openssl rand -hex 12).code"
 dc run --rm --no-deps admin arcavin-admin owner-code "/access/$code_file"
 mv "$SITE/access/$code_file" "$SITE/access/owner.code"
}
case ${1:-} in
 contain-owner)
 [[ ${2:-} =~ ^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$ ]] || exit 2
 running=$(dc --profile '*' ps --services --status running)
 [[ $running == database ]] || { echo 'Keep only the database running during containment.' >&2; exit 1; }
 sql -c "SET arcavin.incident_owner='$2'" -f - < ops/homelab/contain-owner.sql
 echo 'Owner contained. Keep ingress closed and issue a fresh owner code.'
 ;;
 owner-code) owner_code ;;
 prepare)
 mkdir -p .local
 mkdir "$SITE"
 mkdir "$SITE"/{access,tls,gateway,script-ipc}
 openssl rand 32 > "$SITE/mfa.key"
 for f in database app migrator gateway-password; do openssl rand -hex 32 > "$SITE/$f"; done
 # The database container changes UID during initialization. Parent directory stays 0700.
 chmod 444 "$SITE/database"
 ;;
 prepare-gateway)
 # One-time upgrade on a previously initialized site. Never reset an existing role.
 [[ -f $SITE/app && ! -e $SITE/gateway-password &&
    $(sql -c "SELECT count(*) FROM pg_roles WHERE rolname='arcavin_gateway'") == 0 ]]
 gateway=$(openssl rand -hex 32)
 [[ $gateway =~ ^[0-9a-f]{64}$ ]]
 (set -C; printf '%s\n' "$gateway" > "$SITE/gateway-password")
 sql <<SQL
BEGIN;
CREATE ROLE arcavin_gateway NOLOGIN NOINHERIT PASSWORD '$gateway';
GRANT CONNECT ON DATABASE arcavin TO arcavin_gateway;
COMMIT;
SQL
 ;;
 init)
 fresh
 sql <<'SQL'
CREATE SCHEMA metadata AUTHORIZATION arcavin_migrator;
CREATE SCHEMA workspace AUTHORIZATION arcavin_migrator;
GRANT USAGE ON SCHEMA metadata,workspace TO arcavin_app;
ALTER ROLE arcavin_app LOGIN;
ALTER ROLE arcavin_migrator LOGIN;
SQL
 migrate
 if [[ ${2:-} == --token ]]; then
   dc run --rm --no-deps admin arcavin-admin bootstrap /access/owner.token
 else
   # The bootstrap credential exists only in the one-shot container's tmpfs.
   dc run --rm --no-deps admin arcavin-admin bootstrap /tmp/bootstrap.token
   sql -c 'UPDATE metadata.access_tokens SET revoked_at=now() WHERE revoked_at IS NULL'
   owner_code
 fi
 ;;
 backup)
 out=${2:?Supply a new archive path}
 key=${ARCAVIN_BACKUP_KEY:?Supply an external backup key file}
 [[ ! -e $out ]]
 [[ $(sql -c "SELECT count(*) FROM metadata.workspaces") == 1 &&
    $(sql -c "SELECT count(*) FROM metadata.memberships m JOIN metadata.principals p ON p.id=m.principal_id WHERE role='owner' AND NOT disabled AND kind='human'") == 1 ]] ||
    { echo 'Recovery expects one workspace with one active human owner.' >&2; exit 1; }
 tmp=$(mktemp -d "$(dirname "$out")/.backup.XXXXXXXX")
 trap 'rm -rf "$tmp"' EXIT
 db pg_dump -U arcavin_bootstrap -d arcavin -Fc --lock-wait-timeout=15s |
 node ops/homelab/archive.mjs encrypt "$key" "$tmp/archive"
 ln "$tmp/archive" "$out"
 ;;
 restore)
 archive=${2:?Supply an archive path}
 tmp=$(mktemp -d "$SITE/.restore.XXXXXXXX")
 trap 'rm -rf "$tmp"' EXIT
 node ops/homelab/archive.mjs decrypt "${ARCAVIN_BACKUP_KEY:?}" "$archive" > "$tmp/dump"
 fresh
 db pg_restore --single-transaction --exit-on-error -U arcavin_bootstrap -d arcavin < "$tmp/dump"
 secret=$(openssl rand -hex 32)
 [[ $secret =~ ^[0-9a-f]{64}$ ]]
 (set -C; printf 'avm_%s' "$secret" > "$SITE/access/owner.token")
 unset secret
 digest=$(openssl dgst -sha256 -r "$SITE/access/owner.token" | cut -d' ' -f1)
 sql -v digest="$digest" < ops/homelab/quarantine.sql
 migrate
 echo 'Restored offline. Review access and paused mirrors before starting services.'
 ;;
 up) dc up -d --wait database; migrate; dc up -d --wait api worker studio ;;
 compose) shift; dc "$@" ;;
 *) echo 'Expected prepare | prepare-gateway | init | contain-owner UUID | owner-code | backup FILE | restore FILE | up | compose ...' >&2; exit 2 ;;
esac
