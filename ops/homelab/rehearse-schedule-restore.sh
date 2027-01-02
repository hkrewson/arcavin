#!/usr/bin/env bash
# Restore only disposable single-workspace schedule or pair acceptance fixtures.
set -euo pipefail
umask 077
archive=${1:?Supply the encrypted scheduled fixture}
export ARCAVIN_IMAGE=${2:?Supply the candidate server image}
: "${ARCAVIN_BACKUP_KEY:?Supply the fixture key file}"
mode=${3:-large}
[[ -f $archive && ( $mode == large || $mode == pair ) ]]
docker image inspect "$ARCAVIN_IMAGE" >/dev/null
export ARCAVIN_SITE="rollback-$(openssl rand -hex 10)"
site=".local/lab-$ARCAVIN_SITE"
lab=ops/homelab/lab.sh
[[ ! -e $site ]]
"$lab" prepare
cleanup() {
  [[ $ARCAVIN_SITE =~ ^rollback-[a-f0-9]{20}$ ]] || exit 1
  "$lab" compose down -v && rm -rf -- "$site" || exit 1
}
trap cleanup EXIT
sql() {
  "$lab" compose exec -T database psql -XqAt -v ON_ERROR_STOP=1 -U arcavin_bootstrap -d arcavin -c "$1" </dev/null
}
"$lab" restore "$archive"
if [[ $mode == pair ]]; then
  export ARCAVIN_MIRROR_PAIRS=true
  [[ $(sql "SELECT max(version) FROM metadata._sqlx_migrations WHERE success") == 60 ]]
  [[ $(sql "SELECT count(*) FROM metadata.mirror_pairs") == 1 ]]
  [[ $(sql "SELECT count(*) FROM metadata.mirrors WHERE pair_id IS NOT NULL") == 2 ]]
  [[ $(sql "SELECT count(*) FROM metadata.agents WHERE enrolled_at IS NOT NULL") == 0 ]]
  [[ $(sql "SELECT count(*) FROM metadata.access_tokens WHERE schedule_table IS NOT NULL AND revoked_at IS NULL") == 0 ]]
  [[ $(sql "SELECT count(*) FROM metadata.sync_runs WHERE scheduled AND state='published' AND pair_run_id IS NOT NULL") == 6 ]]
  [[ $(sql "SELECT count(*) FROM metadata.sync_runs WHERE state='failed' AND error='run_expired'") == 2 ]]
  [[ $(sql "SELECT count(*) FROM metadata.sync_runs WHERE state='cancelled' AND error='restore_cancelled' AND cardinality(unchanged_ids)=0") == 2 ]]
  check_paused() {
    [[ $(sql "SELECT NOT EXISTS(SELECT FROM metadata.mirror_pairs WHERE interval_minutes IS NOT NULL OR next_run_at IS NOT NULL
        OR schedule_due_at IS NOT NULL OR missed_intervals<>0 OR schedule_blocked_reason IS NOT NULL)
      AND NOT EXISTS(SELECT FROM metadata.mirrors WHERE enabled OR next_run_at IS NOT NULL)
      AND NOT EXISTS(SELECT FROM metadata.sync_runs WHERE state IN ('queued','extracting','staged'))
      AND NOT EXISTS(SELECT FROM metadata.agent_jobs WHERE status IN ('pending','running'))
      AND (SELECT count(*) FROM metadata.pair_runs)=5 AND (SELECT count(*) FROM metadata.sync_runs)=13") == t ]]
  }
  check_paused
  "$lab" compose up --wait -d api
  ws=$(sql "SELECT id FROM metadata.workspaces")
  { printf 'Authorization: Bearer '; cat "$site/access/owner.token"; echo; } |
    bash ops/homelab/rehearsal-curl.sh -fsS -H @- "http://127.0.0.1:8080/api/v1/workspaces/$ws/sync/pairs" |
    node -e 'const {enabled,pairs}=JSON.parse(require("node:fs").readFileSync(0));
      if (!enabled || pairs.length!==1 || pairs[0].capture_mode!=="separate" || pairs[0].interval_minutes!==null || pairs[0].next_run_at!==null)
        throw Error("Expected one manual pair")'
else
  [[ $(sql "SELECT max(version) FROM metadata._sqlx_migrations WHERE success") == 50 ]]
  [[ $(sql "SELECT count(*) FROM metadata.mirrors") == 1 ]]
  [[ $(sql "SELECT count(*) FROM metadata.agents WHERE enrolled_at IS NOT NULL") == 0 ]]
  [[ $(sql "SELECT count(*) FROM metadata.mirrors WHERE NOT enabled AND next_run_at IS NULL
   AND schedule_transfer='large' AND incremental AND interval_minutes=1 AND published_run_id IS NOT NULL") == 1 ]]
  [[ $(sql "SELECT count(*) FROM metadata.sync_runs WHERE scheduled AND state='published'") == 3 ]]
  [[ $(sql "SELECT count(*) FROM metadata.sync_runs") == 4 ]]
  [[ $(sql "SELECT count(*) FROM metadata.mirror_records WHERE last_seen_run_id=(SELECT published_run_id FROM metadata.mirrors)") == 10002 ]]
  # Check the recovered publication through the candidate API.
  "$lab" compose up --wait -d api
  ws=$(sql "SELECT id FROM metadata.workspaces")
  { printf 'Authorization: Bearer '; cat "$site/access/owner.token"; echo; } |
    bash ops/homelab/rehearsal-curl.sh -fsS -H @- "http://127.0.0.1:8080/api/v1/workspaces/$ws/sync/health" |
    node -e 'const [h]=JSON.parse(require("node:fs").readFileSync(0));
      const m=h.mirror;
      if (m.enabled || m.next_run_at || m.schedule_transfer!=="large" || !m.incremental ||
          m.published_run_id!==h.latest_run_id || h.schedule_authorization!=="none" ||
          !h.progress.scheduled || h.progress.rows_received!==10002) throw Error("Unexpected recovery health")'
fi
if [[ -n ${STUDIO_IMAGE:-} ]]; then
  docker image inspect "$STUDIO_IMAGE" >/dev/null
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=IP:127.0.0.1 \
    -keyout "$site/tls/server.key" -out "$site/tls/server.crt" 2>/dev/null
  export STUDIO_BIND=127.0.0.1:0
  "$lab" compose up -d --wait studio
  origin="https://$("$lab" compose port studio 9443)"
  web() { curl -sS --cacert "$site/tls/server.crt" "$@"; }
  web -f "$origin/health/ready" >/dev/null
  [[ $(web -o /dev/null -w '%{http_code}' "$origin/api/v1/workspaces/$ws/sync/health") == 401 ]]
  web -f "$origin/" | grep -q 'id="root"'
  echo 'Candidate Studio served the app and readiness over HTTPS. Anonymous health access denied.'
fi
if [[ $mode == pair ]]; then
  "$lab" compose run --rm --no-deps worker arcavin-worker --sync-once
  check_paused
  EXPECTED_DIGEST=$(printf '%s' '[[1,1,100],[2,1,45]]' | openssl dgst -sha256 -r | cut -d' ' -f1)
  export EXPECTED_DIGEST
  node ops/homelab/check-catalog.mjs --pair-fixture
  echo 'Restored pair stayed manual with pairing enabled. Both staged reads were cancelled.'
else
  # Exercise an overdue slot on the isolated copy with both feature flags on.
  sql "UPDATE metadata.mirrors SET next_run_at=now()-interval '1 minute'"
  export ARCAVIN_LARGE_SCHEDULES=true ARCAVIN_POSTGRES_SNAPSHOTS=true
  "$lab" compose run --rm --no-deps worker arcavin-worker --sync-once
  [[ $(sql "SELECT count(*) FROM metadata.sync_runs") == 4 ]]
  [[ $(sql "SELECT NOT enabled AND next_run_at<now() AND schedule_blocked_reason IS NULL FROM metadata.mirrors") == t ]]
  echo 'Restored large incremental schedule stayed disabled with both flags on. Prior publication and four runs retained.'
fi
[[ $(sql "SELECT (SELECT count(*) FROM metadata.sync_attempts)+(SELECT count(*) FROM metadata.sync_batches)+(SELECT count(*) FROM metadata.sync_staging)") == 0 ]]
