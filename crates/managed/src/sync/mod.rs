//! Consistent snapshot import: definition/ledger, private staging and atomic publication.
mod batch_import;
mod evolution;
mod health;
mod pair_access;
pub use pair_access::{
    CancelPairRefresh, PairAuthorization, PairRefresh, SharedPairRequest, StartPairRefresh,
    cancel_pair_refresh, start_pair_refresh,
};
mod pairs;
pub use pairs::*;
mod quality;
mod readiness;
pub use evolution::*;
pub use health::*;
pub use quality::*;
pub use readiness::{ScheduleEligibility, SchedulePreview, schedule_preview};
mod storage;
mod transfer;
pub use batch_import::*;
pub use transfer::{claim_snapshot, receive_transfer};
mod worker;
use crate::*;
use arcavin_agent_protocol::{DiscoveredTable, Operation, Output, TableRef};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
pub use worker::run_once;

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum ScheduleTransfer {
    #[default]
    Standard,
    Large,
}

// Missing fields preserve legacy command fingerprints. Explicit null is invalid.
fn schedule_option<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<ScheduleTransfer>, D::Error> {
    ScheduleTransfer::deserialize(d).map(Some)
}

#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct ScheduleCheck {
    pub due_at: DateTime<Utc>,
    pub blocked_reason: Option<String>,
    pub missed_intervals: i64,
}

#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct MirrorInfo {
    #[serde(default)]
    pub paired: bool,
    pub schedule_check: Option<ScheduleCheck>,
    // Receipts issued before migration 49 lack the setting.
    #[serde(default)]
    pub schedule_transfer: ScheduleTransfer,
    #[serde(default)]
    pub incremental: bool,
    pub next_run_at: Option<DateTime<Utc>>,
    pub source_id: Uuid,
    pub source_table: TableRef,
    pub enabled: bool,
    pub interval_minutes: Option<i32>,
    pub version: i64,
    pub published_run_id: Option<Uuid>,
    pub published_at: Option<DateTime<Utc>>,
    pub captured_at: Option<DateTime<Utc>>,
    pub last_error: Option<String>,
    pub state: String,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ImportColumn {
    pub source: arcavin_agent_protocol::Column,
    pub name: String,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateMirror {
    /// Scheduled runs only. Omit to use standard on creation or preserve an existing schedule.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "schedule_option"
    )]
    #[schema(value_type = ScheduleTransfer, required = false)]
    pub schedule_transfer: Option<ScheduleTransfer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub columns: Option<Vec<ImportColumn>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dataset_id: Option<DatasetId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub incremental: Option<bool>,
    pub request_id: Uuid,
    pub name: String,
    pub source_id: Uuid,
    pub source_table: TableRef,
    pub interval_minutes: Option<i32>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RunGuard {
    pub active_run_id: Option<Uuid>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ConfigureMirror {
    /// When supplied, cancel only the reviewed run. An empty guard expects no active run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_guard: Option<RunGuard>,
    /// Scheduled runs only. Omit to use standard on creation or preserve an existing schedule.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "schedule_option"
    )]
    #[schema(value_type = ScheduleTransfer, required = false)]
    pub schedule_transfer: Option<ScheduleTransfer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub incremental: Option<bool>,
    pub request_id: Uuid,
    pub expected_version: i64,
    pub enabled: bool,
    pub interval_minutes: Option<i32>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct StartSync {
    /// Require this snapshot transfer contract. Omit for a standard sync.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer_version: Option<u16>,
    /// Compare with a previous publication. Requires transfer_version 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer_incremental: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry: Option<RetrySync>,
    pub request_id: Uuid,
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct SyncProgress {
    pub large_transfer: bool,
    pub incremental: bool,
    pub scheduled: bool,
    pub rows_received: i32,
    pub attempt: Option<i32>,
    pub elapsed_seconds: i64,
}
fn progress(r: &sqlx::postgres::PgRow) -> Result<SyncProgress, ServiceError> {
    Ok(SyncProgress {
        large_transfer: r.try_get("large_transfer")?,
        incremental: r.try_get("run_incremental")?,
        scheduled: r.try_get("run_scheduled")?,
        rows_received: r.try_get("rows_received")?,
        attempt: r.try_get("attempt")?,
        elapsed_seconds: r.try_get("elapsed_seconds")?,
    })
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct SyncRun {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pair_run_id: Option<Uuid>,
    #[serde(default)]
    pub progress: Option<SyncProgress>,
    #[serde(default)]
    pub incremental: bool,
    #[serde(default)]
    pub scheduled: bool,
    pub conflict_record_id: Option<Uuid>,
    pub inserted_count: Option<i32>,
    pub updated_count: Option<i32>,
    pub unchanged_count: Option<i32>,
    pub absent_count: Option<i32>,
    pub id: Uuid,
    pub table_id: TableId,
    pub state: String,
    pub record_count: Option<i32>,
    pub error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub finished_at: Option<DateTime<Utc>>,
}
fn run_view(r: &sqlx::postgres::PgRow) -> Result<SyncRun, ServiceError> {
    Ok(SyncRun {
        pair_run_id: r.try_get("pair_run_id")?,
        progress: Some(progress(r)?),
        incremental: r.try_get("incremental")?,
        scheduled: r.try_get("scheduled")?,
        conflict_record_id: r.try_get("conflict_record_id")?,
        inserted_count: r.try_get("inserted_count")?,
        updated_count: r.try_get("updated_count")?,
        unchanged_count: r.try_get("unchanged_count")?,
        absent_count: r.try_get("absent_count")?,
        id: r.try_get("id")?,
        table_id: TableId(r.try_get("table_id")?),
        state: r.try_get("state")?,
        record_count: r.try_get("record_count")?,
        error: r.try_get("error")?,
        created_at: r.try_get("created_at")?,
        finished_at: r.try_get("finished_at")?,
    })
}
fn interval(value: Option<i32>) -> Result<(), ServiceError> {
    if value.is_some_and(|v| !(1..=1440).contains(&v)) {
        Err(ServiceError::InvalidInput)
    } else {
        Ok(())
    }
}
fn manage(a: &Actor, ws: WorkspaceId) -> Result<(), ServiceError> {
    arcavin_metadata::require(a, ws, Action::WorkspaceManage)?;
    if !a.scopes.contains(&Action::TableSchema) || !a.scopes.contains(&Action::TableRead) {
        return Err(ServiceError::Forbidden);
    }
    Ok(())
}
// Common lock order: actor -> agent -> source -> mirror -> catalog -> records -> calculation job.
async fn source_lock(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    source: Uuid,
) -> Result<(i64, i64), ServiceError> {
    let agent: Uuid =
        sqlx::query_scalar("SELECT agent_id FROM metadata.sources WHERE workspace_id=$1 AND id=$2")
            .bind(ws.0)
            .bind(source)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(ServiceError::NotFound)?;
    let av:i64=sqlx::query_scalar("SELECT version FROM metadata.agents WHERE id=$1 AND workspace_id=$2 AND enrolled_at IS NOT NULL AND revoked_at IS NULL FOR SHARE").bind(agent).bind(ws.0).fetch_optional(&mut **tx).await?.ok_or(ServiceError::NotFound)?;
    let sv: i64 = sqlx::query_scalar(
        "SELECT version FROM metadata.sources WHERE id=$1 AND enabled AND agent_id=$2 AND workspace_id=$3 FOR UPDATE",
    )
    .bind(source).bind(agent).bind(ws.0)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ServiceError::NotFound)?;
    Ok((sv, av))
}
pub(crate) async fn info(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
) -> Result<Option<MirrorInfo>, ServiceError> {
    let row=sqlx::query("SELECT m.*,COALESCE((SELECT state FROM metadata.sync_runs WHERE table_id=m.table_id ORDER BY created_at DESC,id DESC LIMIT 1),'never_synced') AS state FROM metadata.mirrors m WHERE table_id=$1").bind(id.0).fetch_optional(&mut **tx).await?;
    row.as_ref().map(mirror_view).transpose()
}
fn mirror_view(r: &sqlx::postgres::PgRow) -> Result<MirrorInfo, ServiceError> {
    Ok(MirrorInfo {
        paired: r.try_get::<Option<Uuid>, _>("pair_id")?.is_some(),
        schedule_check: match r.try_get("schedule_due_at")? {
            Some(due_at) => Some(ScheduleCheck {
                due_at,
                blocked_reason: r.try_get("schedule_blocked_reason")?,
                missed_intervals: r.try_get("missed_intervals")?,
            }),
            None => None,
        },
        schedule_transfer: r.try_get("schedule_transfer")?,
        incremental: r.try_get("incremental")?,
        next_run_at: r.try_get("next_run_at")?,
        source_id: r.try_get("source_id")?,
        source_table: serde_json::from_value(r.try_get("source_table")?)
            .map_err(|_| ServiceError::Unavailable)?,
        enabled: r.try_get("enabled")?,
        interval_minutes: r.try_get("interval_minutes")?,
        version: r.try_get("version")?,
        published_run_id: r.try_get("published_run_id")?,
        published_at: r.try_get("published_at")?,
        captured_at: r.try_get("captured_at")?,
        last_error: r.try_get("last_error")?,
        state: r.try_get("state")?,
    })
}
pub async fn create(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: CreateMirror,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "mirror.create",
        &(ws, &input),
    )
    .await?;
    manage(&cmd.actor, ws)?;
    source_lock(&mut cmd.tx, ws, input.source_id).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let table = insert_mirror(&mut cmd, ws, input).await?;
    let id = table.id;
    cmd.finish(table, "table.mirror_created", id.0, serde_json::json!({}))
        .await
}
async fn insert_mirror(
    cmd: &mut Command<'_>,
    ws: WorkspaceId,
    input: CreateMirror,
) -> Result<ManagedTable, ServiceError> {
    interval(input.interval_minutes)?;
    let size = input.schedule_transfer.unwrap_or_default();
    if size == ScheduleTransfer::Large {
        if input.interval_minutes.is_none() {
            return Err(ServiceError::InvalidInput);
        }
        if input.incremental.unwrap_or(false) {
            return Err(ServiceError::Conflict);
        }
    }
    if size == ScheduleTransfer::Large {
        readiness::scheduled(&mut cmd.tx, input.source_id, None).await?;
    }
    if let Some(mapping) = &input.columns {
        let mut labels = std::collections::BTreeSet::new();
        let cols = mapping.iter().map(|m| m.source.clone()).collect::<Vec<_>>();
        if !arcavin_agent_protocol::valid_projection(&cols) {
            return Err(ServiceError::InvalidInput);
        }
        for entry in mapping {
            let target = validate_name(&entry.name)?;
            if !labels.insert(target.to_lowercase()) {
                return Err(ServiceError::InvalidInput);
            }
            storage::kind(&entry.source.data_type)?;
        }
    }
    if !arcavin_agent_protocol::valid_table(&input.source_table) {
        return Err(ServiceError::InvalidInput);
    }
    let name = validate_name(&input.name)?;
    sqlx::query("SELECT id FROM metadata.workspaces WHERE id=$1 FOR UPDATE")
        .bind(ws.0)
        .execute(&mut *cmd.tx)
        .await?;
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM metadata.catalog_tables WHERE workspace_id=$1")
            .bind(ws.0)
            .fetch_one(&mut *cmd.tx)
            .await?;
    if count >= 1000 {
        return Err(ServiceError::InvalidInput);
    }
    let dataset_id = input.dataset_id.unwrap_or(DatasetId(ws.0));
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM metadata.datasets WHERE workspace_id=$1 AND id=$2 AND NOT archived FOR SHARE)",
    )
    .bind(ws.0)
    .bind(dataset_id.0)
    .fetch_one(&mut *cmd.tx)
    .await?;
    if !exists {
        return Err(ServiceError::NotFound);
    }
    let id = TableId::new();
    sqlx::query("INSERT INTO metadata.catalog_tables(id,workspace_id,name,storage_kind,dataset_id) VALUES($1,$2,$3,'managed',$4)").bind(id.0).bind(ws.0).bind(name).bind(dataset_id.0).execute(&mut *cmd.tx).await?;
    sqlx::query("SELECT metadata.provision_managed_table($1)")
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    sqlx::query("INSERT INTO metadata.mirrors(table_id,workspace_id,source_id,source_table,interval_minutes,next_run_at,principal_id,token_id,incremental,column_mapping,schedule_transfer) VALUES($1,$2,$3,$4,$5,CASE WHEN $5::integer IS NULL THEN NULL ELSE now()+make_interval(mins=>$5) END,$6,$7,$8,$9,$10)").bind(id.0).bind(ws.0).bind(input.source_id).bind(serde_json::to_value(input.source_table).map_err(|_|ServiceError::InvalidInput)?).bind(input.interval_minutes).bind(cmd.actor.principal_id.0).bind(cmd.actor.token_id.0).bind(input.incremental.unwrap_or(false)).bind(input.columns.map(sqlx::types::Json)).bind(size).execute(&mut *cmd.tx).await?;
    let table = catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableRead).await?;
    Ok(table)
}
async fn queue(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    id: TableId,
    versions: (i64, i64),
    scheduled: bool,
) -> Result<SyncRun, ServiceError> {
    let r = sqlx::query(
        "SELECT version,incremental FROM metadata.mirrors WHERE table_id=$1 AND enabled AND pair_id IS NULL FOR UPDATE",
    )
    .bind(id.0)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ServiceError::Conflict)?;
    let run = Uuid::new_v4();
    // Start the lifetime at admission, after waiting for the source and mirror locks.
    let row = sqlx::query(
        "INSERT INTO metadata.sync_runs(id,table_id,definition_version,source_version,
         agent_version,principal_id,token_id,state,incremental,scheduled,created_at,checked_at,expires_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,'queued',$8,$9,statement_timestamp(),statement_timestamp(),
           statement_timestamp()+interval '5 minutes')
         RETURNING *,false AS large_transfer,incremental AS run_incremental,
           scheduled AS run_scheduled,0 AS rows_received,NULL::integer AS attempt,0::bigint AS elapsed_seconds",
    )
    .bind(run).bind(id.0).bind(r.get::<i64,_>("version")).bind(versions.0).bind(versions.1)
    .bind(actor.principal_id.0).bind(actor.token_id.0).bind(r.get::<bool,_>("incremental"))
    .bind(scheduled).fetch_one(&mut **tx).await?;
    run_view(&row)
}
pub async fn start(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: StartSync,
) -> Result<SyncRun, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "mirror.start",
        &(ws, id, &input),
    )
    .await?;
    manage(&cmd.actor, ws)?;
    let source: Uuid = sqlx::query_scalar(
        "SELECT source_id FROM metadata.mirrors WHERE table_id=$1 AND workspace_id=$2",
    )
    .bind(id.0)
    .bind(ws.0)
    .fetch_optional(&mut *cmd.tx)
    .await?
    .ok_or(ServiceError::NotFound)?;
    let versions = source_lock(&mut cmd.tx, ws, source).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let incremental = input.transfer_incremental.unwrap_or(false);
    if incremental
        && (input.transfer_version.is_none()
            || input.retry.as_ref().is_some_and(|r| r.full_snapshot))
    {
        return Err(ServiceError::InvalidInput);
    }
    let plan = if let Some(version) = input.transfer_version {
        use arcavin_agent_protocol::transfer;
        if version != transfer::VERSION {
            return Err(ServiceError::TransferVersion);
        }
        let connector = readiness::offer(&mut cmd.tx, source, incremental).await?;
        Some(self::transfer::snapshot_plan(&mut cmd.tx, id, connector, incremental).await?)
    } else {
        None
    };
    if let Some(retry) = &input.retry {
        health::validate_retry(&mut cmd.tx, id, retry).await?;
    }
    let mut result = queue(&mut cmd.tx, &cmd.actor, id, versions, false).await?;
    let mut audit = serde_json::json!({});
    if let Some(retry) = input.retry {
        if retry.full_snapshot && result.incremental {
            sqlx::query("UPDATE metadata.sync_runs SET incremental=false WHERE id=$1")
                .bind(result.id)
                .execute(&mut *cmd.tx)
                .await?;
            result.incremental = false;
        }
        audit = serde_json::json!({"run_id":result.id,"retry_of":retry.run_id,"incremental":result.incremental});
    }
    if let Some(plan) = plan {
        transfer::attach_plan(&mut cmd.tx, result.id, plan).await?;
        result.incremental = incremental;
        audit["incremental"] = serde_json::json!(incremental);
        audit["transfer_version"] = serde_json::json!(input.transfer_version);
    }
    if let Some(p) = &mut result.progress {
        p.incremental = result.incremental;
        p.large_transfer = input.transfer_version.is_some();
    }
    cmd.finish(result, "table.sync_requested", id.0, audit)
        .await
}
pub async fn configure(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: ConfigureMirror,
) -> Result<MirrorInfo, ServiceError> {
    interval(input.interval_minutes)?;
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "mirror.configure",
        &(ws, id, &input),
    )
    .await?;
    manage(&cmd.actor, ws)?;
    // Disable must also work when the agent/source is revoked. No agent/job mutation here.
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let current = sqlx::query(
        "SELECT schedule_transfer,incremental,source_id FROM metadata.mirrors
         WHERE table_id=$1 AND workspace_id=$2 AND version=$3 AND pair_id IS NULL",
    )
    .bind(id.0)
    .bind(ws.0)
    .bind(input.expected_version)
    .fetch_optional(&mut *cmd.tx)
    .await?
    .ok_or(ServiceError::Conflict)?;
    let size = match (input.interval_minutes, input.schedule_transfer) {
        (None, Some(ScheduleTransfer::Large)) => return Err(ServiceError::InvalidInput),
        (None, _) => ScheduleTransfer::Standard,
        (_, Some(size)) => size,
        (_, None) => current.try_get("schedule_transfer")?,
    };
    let incremental = input.incremental.unwrap_or(current.try_get("incremental")?);
    if size == ScheduleTransfer::Large && input.enabled {
        let source = current.try_get("source_id")?;
        source_lock(&mut cmd.tx, ws, source).await?;
        readiness::scheduled(&mut cmd.tx, source, incremental.then_some(id)).await?;
    }
    // Lock after agent and source. A concurrent edit invalidates the version below.
    let changed = sqlx::query(
        "UPDATE metadata.mirrors SET incremental=$8,schedule_transfer=$9,enabled=$1,interval_minutes=$2,
         last_error=CASE WHEN last_error=schedule_blocked_reason THEN NULL ELSE last_error END,
         schedule_due_at=NULL,schedule_blocked_reason=NULL,missed_intervals=0,
         next_run_at=CASE WHEN $1 AND COALESCE(last_error,'') NOT IN
         ('warehouse_conflict','definition_or_schema_changed','unsupported_schema')
         AND $2::integer IS NOT NULL THEN now()+make_interval(mins=>$2) ELSE NULL END,
         principal_id=$3,token_id=$4,version=version+1
         WHERE table_id=$5 AND workspace_id=$6 AND version=$7 AND pair_id IS NULL",
    )
    .bind(input.enabled)
    .bind(input.interval_minutes)
    .bind(cmd.actor.principal_id.0)
    .bind(cmd.actor.token_id.0)
    .bind(id.0)
    .bind(ws.0)
    .bind(input.expected_version)
    .bind(incremental)
    .bind(size)
    .execute(&mut *cmd.tx)
    .await?
    .rows_affected();
    if changed != 1 {
        return Err(ServiceError::Conflict);
    }
    // The update holds the mirror lock. A changed run rolls back the entire
    // settings edit, including any replacement scheduling grant.
    if let Some(guard) = input.run_guard {
        let active:Option<Uuid>=sqlx::query_scalar(
            "SELECT id FROM metadata.sync_runs WHERE table_id=$1 AND state IN ('queued','extracting','staged')"
        ).bind(id.0).fetch_optional(&mut *cmd.tx).await?;
        if active != guard.active_run_id {
            return Err(ServiceError::Conflict);
        }
    }
    sqlx::query("DELETE FROM metadata.sync_staging WHERE run_id IN(SELECT id FROM metadata.sync_runs WHERE table_id=$1 AND state IN('queued','extracting','staged'))").bind(id.0).execute(&mut *cmd.tx).await?;
    sqlx::query("UPDATE metadata.sync_runs SET state='cancelled',unchanged_ids='{}',error='configuration_changed',finished_at=now() WHERE table_id=$1 AND state IN('queued','extracting','staged')").bind(id.0).execute(&mut *cmd.tx).await?;
    let result = info(&mut cmd.tx, id).await?.ok_or(ServiceError::NotFound)?;
    cmd.finish(
        result,
        "table.sync_configured",
        id.0,
        serde_json::json!({"schedule_transfer":size,"incremental":incremental}),
    )
    .await
}
pub async fn runs(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
) -> Result<Vec<SyncRun>, ServiceError> {
    manage(actor, ws)?;
    let rows=sqlx::query("SELECT r.*,p.large_transfer,p.run_incremental,p.run_scheduled,p.rows_received,p.attempt,p.elapsed_seconds FROM metadata.sync_runs r JOIN metadata.sync_progress p ON p.id=r.id JOIN metadata.mirrors m ON m.table_id=r.table_id WHERE m.workspace_id=$1 AND r.table_id=$2 ORDER BY r.created_at DESC,r.id DESC LIMIT 100").bind(ws.0).bind(id.0).fetch_all(pool).await?;
    rows.iter().map(run_view).collect()
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CancelSync {
    pub request_id: Uuid,
    pub run_id: Uuid,
}

pub async fn cancel(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: CancelSync,
) -> Result<SyncRun, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "mirror.cancel",
        &(ws, id, &input),
    )
    .await?;
    manage(&cmd.actor, ws)?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    // Lock in publication order. A stale request must never cancel a replacement run.
    sqlx::query(
        "SELECT table_id FROM metadata.mirrors WHERE table_id=$1 AND workspace_id=$2 FOR UPDATE",
    )
    .bind(id.0)
    .bind(ws.0)
    .fetch_optional(&mut *cmd.tx)
    .await?
    .ok_or(ServiceError::NotFound)?;
    let run = input.run_id;
    let job:Option<Uuid>=sqlx::query_scalar(
        "UPDATE metadata.sync_runs SET state='cancelled',unchanged_ids='{}',error='owner_cancelled',finished_at=clock_timestamp()
         WHERE table_id=$1 AND id=$2 AND pair_run_id IS NULL AND state IN ('queued','extracting','staged') RETURNING agent_job_id")
         .bind(id.0).bind(run).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
    arcavin_metadata::schedule::advance_due(&mut cmd.tx, id, None, Some(run)).await?;
    if let Some(job) = job {
        sqlx::query("UPDATE metadata.agent_jobs SET status='cancelled',lease_token=NULL,lease_until=NULL,result=NULL WHERE id=$1 AND status IN ('pending','running')")
          .bind(job).execute(&mut *cmd.tx).await?;
    }
    sqlx::query("DELETE FROM metadata.sync_staging WHERE run_id=$1")
        .bind(run)
        .execute(&mut *cmd.tx)
        .await?;
    let row=sqlx::query("SELECT r.*,p.large_transfer,p.run_incremental,p.run_scheduled,p.rows_received,p.attempt,p.elapsed_seconds FROM metadata.sync_runs r JOIN metadata.sync_progress p ON p.id=r.id WHERE r.id=$1").bind(run).fetch_one(&mut *cmd.tx).await?;
    cmd.finish(
        run_view(&row)?,
        "table.sync_cancelled",
        id.0,
        serde_json::json!({"run_id":run}),
    )
    .await
}
