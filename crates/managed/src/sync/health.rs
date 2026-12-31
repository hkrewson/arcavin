//! Owner-only operational summaries. Avoid reading snapshot contents or local credentials.
use super::*;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RetrySync {
    pub run_id: Uuid,
    pub expected_version: i64,
    pub full_snapshot: bool,
}

#[derive(Serialize, ToSchema)]
pub struct SyncHealth {
    table_id: TableId,
    name: String,
    dataset_name: Option<String>,
    source_name: String,
    source_enabled: bool,
    schedule_authorization: String,
    source_freshness: String,
    file_modified_at: Option<DateTime<Utc>>,
    max_age_minutes: Option<i32>,
    agent_name: String,
    agent_status: String,
    last_seen_at: Option<DateTime<Utc>>,
    mirror: MirrorInfo,
    pair_id: Option<Uuid>,
    latest_pair_run_id: Option<Uuid>,
    latest_run_id: Option<Uuid>,
    pub progress: Option<SyncProgress>,
    latest_run_at: Option<DateTime<Utc>>,
    latest_finished_at: Option<DateTime<Utc>>,
    latest_error: Option<String>,
    overdue: bool,
    expired: bool,
}

pub async fn health(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
) -> Result<Vec<SyncHealth>, ServiceError> {
    arcavin_metadata::require(actor, ws, Action::WorkspaceManage)?;
    if !actor.scopes.contains(&Action::TableRead) {
        return Err(ServiceError::Forbidden);
    }
    let rows=sqlx::query(
        "SELECT m.table_id,CASE WHEN $2 THEN m.pair_id END pair_id,
        CASE WHEN $2 THEN b.id END latest_pair_run_id,m.source_id,m.source_table,m.incremental,m.schedule_transfer,m.interval_minutes,m.version,
        m.schedule_due_at,m.schedule_blocked_reason,m.missed_intervals,
        m.enabled,m.next_run_at,m.published_run_id,m.published_at,m.captured_at,m.last_error,
        t.name,d.name dataset_name,s.name source_name,s.enabled source_enabled,a.name agent_name,a.last_seen_at,
        s.file_modified_at,s.max_age_minutes,
        CASE WHEN s.max_age_minutes IS NULL THEN 'unmonitored'
             WHEN s.file_modified_at IS NULL OR a.last_seen_at IS NULL OR a.last_seen_at<=now()-interval '60 seconds'
               OR a.revoked_at IS NOT NULL THEN 'unknown'
             WHEN s.file_modified_at>now()+interval '60 seconds' THEN 'clock_skew'
             WHEN s.file_modified_at<now()-make_interval(mins=>s.max_age_minutes) THEN 'stale'
             ELSE 'fresh' END source_freshness,
        CASE WHEN NOT m.enabled OR m.interval_minutes IS NULL THEN 'none'
             WHEN k.revoked_at IS NOT NULL OR k.expires_at<=now() OR p.disabled OR u.role<>'owner'
               OR k.session_seen<=now()-interval '12 hours' THEN 'unavailable'
             WHEN k.schedule_table=m.table_id THEN 'durable'
             WHEN k.session_seen IS NOT NULL THEN 'session' ELSE 'token' END schedule_authorization,
        CASE WHEN a.revoked_at IS NOT NULL THEN 'revoked' WHEN a.enrolled_at IS NULL THEN 'unenrolled'
        WHEN a.last_seen_at>now()-interval '60 seconds' THEN 'recent' ELSE 'silent' END agent_status,
        COALESCE(r.state,'never_synced') state,r.id latest_run_id,r.created_at latest_run_at,
        r.finished_at latest_finished_at,r.error latest_error,
        g.large_transfer,g.run_incremental,g.run_scheduled,g.rows_received,g.attempt,g.elapsed_seconds,
        COALESCE(m.enabled AND m.next_run_at<now() AND COALESCE(r.state,'') NOT IN ('queued','extracting','staged'),false) overdue,
        COALESCE(r.expires_at<=now() AND r.state IN ('queued','extracting','staged'),false) expired
        FROM metadata.mirrors m
        JOIN metadata.access_tokens k ON k.id=m.token_id
        JOIN metadata.principals p ON p.id=m.principal_id
        JOIN metadata.memberships u ON u.principal_id=m.principal_id AND u.workspace_id=m.workspace_id
        JOIN metadata.catalog_tables t ON t.id=m.table_id AND t.workspace_id=m.workspace_id
        LEFT JOIN metadata.datasets d ON d.id=t.dataset_id AND d.workspace_id=m.workspace_id
        JOIN metadata.sources s ON s.id=m.source_id AND s.workspace_id=m.workspace_id
        JOIN metadata.agents a ON a.id=s.agent_id AND a.workspace_id=m.workspace_id
        LEFT JOIN LATERAL (SELECT id,pair_run_id,state,created_at,finished_at,error,expires_at FROM metadata.sync_runs
            WHERE table_id=m.table_id ORDER BY created_at DESC,id DESC LIMIT 1) r ON true
        LEFT JOIN metadata.pair_runs b ON b.id=r.pair_run_id AND b.pair_id=m.pair_id
        LEFT JOIN metadata.sync_progress g ON g.id=r.id
        WHERE m.workspace_id=$1 ORDER BY lower(t.name),m.table_id")
        .bind(ws.0).bind(actor.scopes.contains(&Action::TableSchema)).fetch_all(pool).await?;
    rows.iter()
        .map(|r| {
            Ok(SyncHealth {
                table_id: TableId(r.try_get("table_id")?),
                name: r.try_get("name")?,
                dataset_name: r.try_get("dataset_name")?,
                source_name: r.try_get("source_name")?,
                source_enabled: r.try_get("source_enabled")?,
                schedule_authorization: r.try_get("schedule_authorization")?,
                source_freshness: r.try_get("source_freshness")?,
                max_age_minutes: r.try_get("max_age_minutes")?,
                file_modified_at: r.try_get("file_modified_at")?,
                agent_name: r.try_get("agent_name")?,
                agent_status: r.try_get("agent_status")?,
                last_seen_at: r.try_get("last_seen_at")?,
                pair_id: r.try_get("pair_id")?,
                latest_pair_run_id: r.try_get("latest_pair_run_id")?,
                mirror: mirror_view(r)?,
                progress: r
                    .try_get::<Option<Uuid>, _>("latest_run_id")?
                    .map(|_| progress(r))
                    .transpose()?,
                latest_run_id: r.try_get("latest_run_id")?,
                latest_run_at: r.try_get("latest_run_at")?,
                latest_finished_at: r.try_get("latest_finished_at")?,
                latest_error: r.try_get("latest_error")?,
                overdue: r.try_get("overdue")?,
                expired: r.try_get("expired")?,
            })
        })
        .collect()
}

// The caller holds the source lock. Recheck the failure under the mirror lock so
// a stale browser cannot queue a second attempt after another operator recovered.
pub(super) async fn validate_retry(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
    retry: &RetrySync,
) -> Result<(), ServiceError> {
    let locked:Option<Uuid>=sqlx::query_scalar("SELECT table_id FROM metadata.mirrors WHERE table_id=$1 AND enabled AND version=$2 FOR UPDATE")
        .bind(id.0).bind(retry.expected_version).fetch_optional(&mut **tx).await?;
    if locked.is_none() {
        return Err(ServiceError::Conflict);
    }
    let latest:Option<(Uuid,String)>=sqlx::query_as("SELECT id,state FROM metadata.sync_runs WHERE table_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1")
        .bind(id.0).fetch_optional(&mut **tx).await?;
    if !matches!(latest,Some((run,state)) if run==retry.run_id && state=="failed") {
        return Err(ServiceError::Conflict);
    }
    Ok(())
}
