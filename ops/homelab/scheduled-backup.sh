#!/usr/bin/env bash
# Run as the deployment user. The site wrapper pins the active release.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
export PATH=/usr/local/bin:/usr/bin:/bin
export ARCAVIN_BACKUP_KEY="${ARCAVIN_BACKUP_KEY:?Set the absolute path to the backup key}"
export ARCAVIN_SITE=main
root="$PWD/.local/scheduled"
mkdir -p "$root"
exec 9>"$root/lock"
flock -n 9 || exit 75
stamp=$(date -u +%Y%m%dT%H%M%SZ)
log() {
  printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >>"$root/history.log"
  logger -t arcavin-backup -- "$*" || :
}
finish() {
  local rc=$?
  if [[ ${tmp:-} == "$root"/.incoming.* && -d $tmp ]]; then
    rm -rf -- "$tmp"
  fi
  if ((rc)); then log "Failed $stamp at $stage (exit $rc)"; fi
}
tmp=
trap finish EXIT
config="$HOME/.config/arcavin"
replicate() {
  timeout 2h "$config/smb-env/bin/python" ops/homelab/replicate.py "$@"
}
stage=validation
log "Starting $stamp"
verify_dump() {
  node ops/homelab/archive.mjs decrypt "$ARCAVIN_BACKUP_KEY" "$1" |
    ./lab compose exec -T database pg_restore --file=/dev/null
}
restore_check() (
  export ARCAVIN_SITE="verify-$(openssl rand -hex 10)"
  site=".local/lab-$ARCAVIN_SITE"
  ./lab prepare
  cleanup() {
    [[ $ARCAVIN_SITE =~ ^verify-[a-f0-9]{20}$ ]] || exit 1
    ./lab compose down -v && rm -rf -- "$site" || exit 1
  }
  trap cleanup EXIT
  ./lab restore "$1"
  result=$(./lab compose exec -T database psql -XAtq -v ON_ERROR_STOP=1 -U arcavin_bootstrap -d arcavin -c "
    SELECT (SELECT count(*) FROM metadata.workspaces)=1
      AND NOT EXISTS (SELECT FROM metadata._sqlx_migrations WHERE NOT success)
      AND NOT EXISTS (SELECT FROM metadata.accounts WHERE password_hash IS NOT NULL OR code_hash IS NOT NULL)
      AND NOT EXISTS (SELECT FROM metadata.mirrors WHERE enabled)
      AND NOT EXISTS (SELECT FROM metadata.agents WHERE enrolled_at IS NOT NULL)
      AND NOT EXISTS (SELECT FROM metadata.destinations WHERE advertised OR allow_update OR allow_insert)
      AND NOT EXISTS (SELECT FROM metadata.publish_controls WHERE NOT paused)
      AND NOT EXISTS (SELECT FROM metadata.publish_previews)
      AND NOT EXISTS (SELECT FROM metadata.publish_deliveries WHERE state IN ('queued','issued')
        OR resolution='checking' OR check_token IS NOT NULL OR check_until IS NOT NULL)
      AND NOT EXISTS (SELECT FROM metadata.access_tokens WHERE session_seen IS NOT NULL AND revoked_at IS NULL)")
  [[ $result == t ]]
)
case ${1:-backup} in
  backup)
    stage=database
    tmp=$(mktemp -d "$root/.incoming.XXXXXXXX")
    ./lab backup "$tmp/database.arcavin"
    verify_dump "$tmp/database.arcavin"
    stage=configuration
    tar -czf - lab ops/homelab .local/lab-main/{tls,gateway,app,database,migrator} |
      node ops/homelab/archive.mjs encrypt "$ARCAVIN_BACKUP_KEY" "$tmp/server.arcavin"
    node ops/homelab/archive.mjs decrypt "$ARCAVIN_BACKUP_KEY" "$tmp/server.arcavin" | tar -tzf - >/dev/null
    failed=0
    if [[ -x $config/export-agent ]]; then
      stage=agent
      if "$config/export-agent" |
        node ops/homelab/archive.mjs encrypt "$ARCAVIN_BACKUP_KEY" "$tmp/agent.arcavin" &&
        node ops/homelab/archive.mjs decrypt "$ARCAVIN_BACKUP_KEY" "$tmp/agent.arcavin" | tar -tzf - >/dev/null; then
        log "Verified agent configuration $stamp"
      else
        rm -f -- "$tmp/agent.arcavin"
        log "Failed agent export $stamp, continuing database backup"
        failed=1
      fi
    fi
    (cd "$tmp" && sha256sum *.arcavin >SHA256SUMS)
    mv -T "$tmp" "$root/$stamp"
    log "Verified local backup $stamp"
    stage=replication
    if [[ -f $config/nas.json ]]; then
      if replicate upload "$root/$stamp"; then
        log "Verified remote backup $stamp"
      else
        log "Failed remote copy $stamp"
        failed=1
      fi
    fi
    stage=retention
    mapfile -t runs < <(find "$root" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | grep -E '^[0-9]{8}T[0-9]{6}Z$' | LC_ALL=C sort -r)
    for old in "${runs[@]:3}"; do
      [[ -f "$root/$old/SHA256SUMS" ]] && rm -f -- "$root/$old/"{database.arcavin,server.arcavin,agent.arcavin,SHA256SUMS,.replicated} && rmdir "$root/$old"
    done
    stage=backup
    exit "$failed"
    ;;
  restore-check)
    stage=restore
    latest=$(find "$root" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | grep -E '^[0-9]{8}T[0-9]{6}Z$' | LC_ALL=C sort | tail -1)
    (cd "$root/$latest" && sha256sum -c SHA256SUMS)
    source="$root/$latest"
    if [[ -f $config/nas.json ]]; then
      stage=download
      tmp=$(mktemp -d "$root/.incoming.XXXXXXXX")
      replicate download "$source" "$tmp"
      source=$tmp
      log "Downloaded and verified remote set $latest"
    fi
    stage=configuration
    for item in server agent; do
      if [[ $item == agent && ! -x $config/export-agent && ! -f $source/agent.arcavin ]]; then
        continue
      fi
      node ops/homelab/archive.mjs decrypt "$ARCAVIN_BACKUP_KEY" "$source/$item.arcavin" | tar -tzf - >/dev/null
    done
    stage=restore
    restore_check "$source/database.arcavin"
    log "Isolated restore passed for $latest"
    ;;
  *) exit 2 ;;
esac
