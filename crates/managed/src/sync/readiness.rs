//! Call after locking the active agent and source in the owner's workspace.
use super::*;
use arcavin_agent_protocol::Connector;

pub(super) async fn offer(
    tx: &mut Transaction<'_, Postgres>,
    source: Uuid,
    incremental: bool,
) -> Result<Connector, ServiceError> {
    let capabilities = sqlx::query(
            "SELECT CASE WHEN a.last_seen_at > clock_timestamp() - interval '30 seconds' THEN a.transfer_version END AS advertised,
                s.connector=ANY(a.snapshot_connectors) AS supports_snapshot,s.connector,a.incremental_transfer
             FROM metadata.sources s JOIN metadata.agents a ON a.id=s.agent_id WHERE s.id=$1",
        ).bind(source).fetch_one(&mut **tx).await?;
    let advertised: Option<i32> = capabilities.get("advertised");
    if advertised != Some(i32::from(arcavin_agent_protocol::transfer::VERSION)) {
        return Err(ServiceError::TransferAgent);
    }
    let connector = serde_json::from_value(serde_json::json!(
        capabilities.get::<String, _>("connector")
    ))
    .map_err(|_| ServiceError::TransferDisabled)?;
    let key = match connector {
        Connector::Postgresql => "ARCAVIN_POSTGRES_SNAPSHOTS",
        Connector::Mysql => "ARCAVIN_MYSQL_SNAPSHOTS",
        Connector::Sqlite => "ARCAVIN_SQLITE_SNAPSHOTS",
    };
    if std::env::var(key).as_deref() != Ok("true") {
        return Err(ServiceError::TransferDisabled);
    }
    if !capabilities.get::<bool, _>("supports_snapshot")
        || (incremental && !capabilities.get::<bool, _>("incremental_transfer"))
    {
        return Err(ServiceError::SnapshotExtractor);
    }
    Ok(connector)
}

// A full schedule may establish its own baseline. Incremental schedules require
// a compatible large full publication even after intervening incremental runs.
pub(super) async fn scheduled(
    tx: &mut Transaction<'_, Postgres>,
    source: Uuid,
    incremental_table: Option<TableId>,
) -> Result<Connector, ServiceError> {
    if std::env::var("ARCAVIN_LARGE_SCHEDULES").as_deref() != Ok("true") {
        return Err(ServiceError::ScheduleDisabled);
    }
    let connector = offer(tx, source, incremental_table.is_some()).await?;
    if let Some(id) = incremental_table {
        let baseline: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT FROM metadata.mirrors m
             JOIN metadata.sync_runs r ON r.table_id=m.table_id
             JOIN metadata.sources s ON s.id=m.source_id
             WHERE m.table_id=$1 AND m.published_run_id IS NOT NULL
             AND r.state='published' AND r.transfer_plan IS NOT NULL AND NOT r.incremental
             AND r.source_version=s.version AND r.snapshot_schema=m.source_schema)",
        )
        .bind(id.0)
        .fetch_one(&mut **tx)
        .await?;
        if !baseline {
            return Err(ServiceError::Conflict);
        }
    }
    Ok(connector)
}

#[derive(Clone, Copy, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ScheduleEligibility {
    Ready,
    SourceUnavailable,
    AgentUnavailable,
    SchedulesDisabled,
    ConnectorDisabled,
    Unsupported,
    BaselineRequired,
}

#[derive(Serialize, ToSchema)]
pub struct SchedulePreview {
    mirror: MirrorInfo,
    server_time: DateTime<Utc>,
    paired: bool,
    active_run_id: Option<Uuid>,
    standard: ScheduleEligibility,
    large_full: ScheduleEligibility,
    large_incremental: ScheduleEligibility,
}

fn eligibility(
    result: Result<Connector, ServiceError>,
) -> Result<ScheduleEligibility, ServiceError> {
    use ScheduleEligibility::*;
    Ok(match result {
        Ok(_) => Ready,
        Err(ServiceError::ScheduleDisabled) => SchedulesDisabled,
        Err(ServiceError::TransferDisabled) => ConnectorDisabled,
        Err(ServiceError::TransferAgent) => AgentUnavailable,
        Err(ServiceError::SnapshotExtractor) => Unsupported,
        Err(ServiceError::Conflict) => BaselineRequired,
        Err(e) => return Err(e),
    })
}

// A read-only snapshot gives the editor consistent options without taking the
// source lock on every poll. Saving and dispatch still perform locked checks.
pub async fn schedule_preview(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
) -> Result<SchedulePreview, ServiceError> {
    use ScheduleEligibility::*;
    manage(actor, ws)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let row=sqlx::query(
        "SELECT s.enabled,m.pair_id IS NOT NULL AS paired, a.enrolled_at IS NOT NULL AND a.revoked_at IS NULL AS connected,
         COALESCE(a.last_seen_at>now()-interval '60 seconds',false) AS recent,now() AS server_time,
         (SELECT id FROM metadata.sync_runs WHERE table_id=m.table_id AND state IN ('queued','extracting','staged')) active_run_id
         FROM metadata.mirrors m JOIN metadata.sources s ON s.id=m.source_id AND s.workspace_id=m.workspace_id
         JOIN metadata.agents a ON a.id=s.agent_id AND a.workspace_id=m.workspace_id
         WHERE m.table_id=$1 AND m.workspace_id=$2"
    ).bind(id.0).bind(ws.0).fetch_optional(&mut *tx).await?.ok_or(ServiceError::NotFound)?;
    let mirror = info(&mut tx, id).await?.ok_or(ServiceError::NotFound)?;
    let source = if !row.get::<bool, _>("enabled") {
        SourceUnavailable
    } else if !row.get::<bool, _>("connected") {
        AgentUnavailable
    } else {
        Ready
    };
    let standard = if matches!(source, Ready) && !row.get::<bool, _>("recent") {
        AgentUnavailable
    } else {
        source
    };
    let large_full = if matches!(source, Ready) {
        eligibility(scheduled(&mut tx, mirror.source_id, None).await)?
    } else {
        source
    };
    let large_incremental = if matches!(large_full, Ready) {
        eligibility(scheduled(&mut tx, mirror.source_id, Some(id)).await)?
    } else {
        large_full
    };
    Ok(SchedulePreview {
        mirror,
        standard,
        large_full,
        large_incremental,
        server_time: row.try_get("server_time")?,
        paired: row.try_get("paired")?,
        active_run_id: row.try_get("active_run_id")?,
    })
}
