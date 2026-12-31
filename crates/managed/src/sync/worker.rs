use super::*;
use arcavin_metadata::schedule::advance_due;
pub(super) fn actor(row: &sqlx::postgres::PgRow) -> Result<Actor, ServiceError> {
    Ok(Actor {
        principal_id: PrincipalId(row.try_get("principal_id")?),
        token_id: TokenId(row.try_get("token_id")?),
        workspace_id: WorkspaceId(row.try_get("workspace_id")?),
        role: Role::Viewer,
        scopes: vec![],
        table_ids: None,
    })
}
pub async fn run_once(pool: &PgPool) -> Result<bool, ServiceError> {
    let independent = schedule(pool).await?;
    let scheduled = pair_access::schedule_pair(pool).await? || independent;
    let candidate=sqlx::query("SELECT r.*,m.workspace_id,m.source_id,m.source_table FROM metadata.sync_runs r JOIN metadata.mirrors m ON m.table_id=r.table_id WHERE r.state IN('queued','extracting','staged') ORDER BY r.checked_at,r.id LIMIT 1").fetch_optional(pool).await?;
    let Some(row) = candidate else {
        return Ok(scheduled);
    };
    let run: Uuid = row.try_get("id")?;
    let id = TableId(row.try_get("table_id")?);
    let original = actor(&row)?;
    if let Some(pair_run) = row.try_get::<Option<Uuid>, _>("pair_run_id")? {
        return pair_access::advance_pair(pool, &original, pair_run).await;
    }
    match advance(pool, &row, &original, run, id).await {
        Ok(work) => Ok(work),
        Err(error) => {
            // Storage failures remain retryable, including a rollback of publication and its outbox.
            if matches!(error, ServiceError::Unavailable) {
                return Err(error);
            }
            let code = match error {
                ServiceError::Unauthenticated | ServiceError::Forbidden => "authorization_changed",
                ServiceError::NotFound => "source_unavailable",
                ServiceError::Conflict => "definition_or_schema_changed",
                ServiceError::ScheduleDisabled | ServiceError::TransferDisabled => {
                    "schedule_transfer_disabled"
                }
                ServiceError::TransferAgent | ServiceError::SnapshotExtractor => {
                    "schedule_agent_unavailable"
                }
                _ => "snapshot_rejected",
            };
            let mut tx = pool.begin().await?;
            sqlx::query("SELECT table_id FROM metadata.mirrors WHERE table_id=$1 FOR UPDATE")
                .bind(id.0)
                .execute(&mut *tx)
                .await?;
            let changed=sqlx::query("UPDATE metadata.sync_runs SET state='failed',unchanged_ids='{}',error=$2,finished_at=now() WHERE id=$1 AND state IN('queued','extracting','staged')").bind(run).bind(code).execute(&mut *tx).await?.rows_affected();
            if changed == 1 {
                failed(&mut tx, &original, id, run, code).await?;
            }
            tx.commit().await?;
            Ok(true)
        }
    }
}
async fn advance(
    pool: &PgPool,
    row: &sqlx::postgres::PgRow,
    original: &Actor,
    run: Uuid,
    id: TableId,
) -> Result<bool, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL lock_timeout='2s'")
        .execute(&mut *tx)
        .await?;
    // Competing workers can select the same run. Yield before taking the source
    // lock so a long publication cannot time out a second worker on that lock.
    let claimed: bool = sqlx::query_scalar(
        "SELECT pg_try_advisory_xact_lock(hashtextextended('sync-run:' || $1::uuid::text,0))",
    )
    .bind(run)
    .fetch_one(&mut *tx)
    .await?;
    if !claimed {
        return Ok(false);
    }
    let scheduled = row.try_get::<bool, _>("scheduled")?;
    let actor = if scheduled {
        arcavin_metadata::locked_schedule_actor(&mut tx, original, id.0).await?
    } else {
        arcavin_metadata::locked_actor(&mut tx, original).await?
    };
    manage(&actor, original.workspace_id)?;
    let source: Uuid = row.try_get("source_id")?;
    let versions = source_lock(&mut tx, actor.workspace_id, source).await?;
    let mirror = sqlx::query(
        "SELECT enabled,version,schedule_transfer,incremental FROM metadata.mirrors WHERE table_id=$1 FOR UPDATE SKIP LOCKED",
    )
    .bind(id.0)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(mirror) = mirror else {
        return Ok(false);
    };
    let current = sqlx::query(
        "SELECT *,expires_at<=clock_timestamp() AS expired FROM metadata.sync_runs WHERE id=$1 FOR UPDATE",
    )
    .bind(run)
    .fetch_one(&mut *tx)
    .await?;
    let state: String = current.try_get("state")?;
    if !matches!(state.as_str(), "queued" | "extracting" | "staged") {
        return Ok(false);
    }
    if !mirror.get::<bool, _>("enabled")
        || mirror.get::<i64, _>("version") != current.get::<i64, _>("definition_version")
        || versions != (current.get("source_version"), current.get("agent_version"))
    {
        return Err(ServiceError::Conflict);
    }
    let transfer_run = current
        .get::<Option<serde_json::Value>, _>("transfer_plan")
        .is_some();
    if scheduled {
        let large =
            mirror.try_get::<ScheduleTransfer, _>("schedule_transfer")? == ScheduleTransfer::Large;
        if transfer_run != large
            || current.get::<bool, _>("incremental") != mirror.get::<bool, _>("incremental")
        {
            return Err(ServiceError::Conflict);
        }
        if large {
            readiness::scheduled(
                &mut tx,
                source,
                current.get::<bool, _>("incremental").then_some(id),
            )
            .await?;
        }
    }
    if current.get::<bool, _>("expired") {
        return reject(tx, &actor, id, run, "run_expired").await;
    }
    sqlx::query("UPDATE metadata.sync_runs SET checked_at=clock_timestamp() WHERE id=$1")
        .bind(run)
        .execute(&mut *tx)
        .await?;
    let mut work = true;
    match state.as_str() {
        "queued"
            if current
                .get::<Option<serde_json::Value>, _>("transfer_plan")
                .is_some() =>
        {
            transfer::prepare(&mut tx, run, id).await?;
        }
        "extracting"
            if current
                .get::<Option<serde_json::Value>, _>("transfer_plan")
                .is_some() =>
        {
            match transfer::recover(&mut tx, run).await? {
                transfer::Recovery::Waiting => work = false,
                transfer::Recovery::Replaced => {}
                transfer::Recovery::Exhausted => {
                    return reject(tx, &actor, id, run, "transfer_attempts_exhausted").await;
                }
            }
        }
        "queued" => {
            let table = serde_json::from_value(row.try_get("source_table")?)
                .map_err(|_| ServiceError::Unavailable)?;
            let operation =
                storage::operation(&mut tx, id, table, current.try_get("incremental")?).await?;
            let job = arcavin_agents::enqueue_sync(
                &mut tx,
                &actor,
                actor.workspace_id,
                source,
                scheduled.then_some(id.0),
                arcavin_agents::RequestRead {
                    request_id: run,
                    operation,
                },
            )
            .await?;
            sqlx::query(
                "UPDATE metadata.sync_runs SET state='extracting',agent_job_id=$2 WHERE id=$1",
            )
            .bind(run)
            .bind(job.id)
            .execute(&mut *tx)
            .await?;
        }
        "extracting" => {
            let job=sqlx::query("SELECT status,result,expires_at<=now() AS expired FROM metadata.agent_jobs WHERE id=$1").bind(current.get::<Uuid,_>("agent_job_id")).fetch_optional(&mut *tx).await?.ok_or(ServiceError::InvalidInput)?;
            if job.get::<bool, _>("expired") {
                return reject(tx, &actor, id, run, "agent_timeout").await;
            }
            match job.get::<String, _>("status").as_str() {
                "complete" => {
                    let output = serde_json::from_value(job.try_get("result")?)
                        .map_err(|_| ServiceError::InvalidInput)?;
                    if let Output::Error { code } = output {
                        let reason = connector_error(code);
                        return reject(tx, &actor, id, run, reason).await;
                    }
                    storage::stage(&mut tx, run, id, output, current.try_get("incremental")?)
                        .await?;
                }
                "pending" | "running" => work = false,
                _ => return Err(ServiceError::InvalidInput),
            }
        }
        "staged" => {
            if transfer_run {
                transfer::verify_staged(&mut tx, run, &current).await?;
            }
            arcavin_metadata::access::lock(&mut tx, actor.workspace_id, false).await?;
            if let Some(key) = storage::diverged(&mut tx, id).await? {
                let code = "warehouse_conflict";
                sqlx::query("UPDATE metadata.sync_runs SET state='failed',unchanged_ids='{}',conflict_record_id=$3,error=$2,finished_at=now() WHERE id=$1").bind(run).bind(code).bind(key).execute(&mut *tx).await?;
                failed(&mut tx, &actor, id, run, code).await?;
            } else {
                storage::publish(&mut tx, &actor, run, id).await?;
                if scheduled {
                    advance_due(&mut tx, id, None, Some(run)).await?;
                }
                if transfer_run {
                    // Locks protect revocation and configuration. A token can also
                    // expire with time while a large publication is being written.
                    let final_actor = if scheduled {
                        readiness::scheduled(
                            &mut tx,
                            source,
                            current.get::<bool, _>("incremental").then_some(id),
                        )
                        .await?;
                        arcavin_metadata::locked_schedule_actor(&mut tx, original, id.0).await?
                    } else {
                        arcavin_metadata::locked_actor(&mut tx, original).await?
                    };
                    manage(&final_actor, original.workspace_id)?;
                }
            }
        }
        _ => {}
    }
    tx.commit().await?;
    Ok(work)
}
async fn schedule(pool: &PgPool) -> Result<bool, ServiceError> {
    let row = sqlx::query(
        "SELECT * FROM metadata.mirrors m WHERE enabled AND next_run_at<=now()
         AND (schedule_transfer='standard' OR NOT EXISTS(
            SELECT FROM metadata.sync_runs WHERE scheduled AND transfer_plan IS NOT NULL
            AND state IN ('queued','extracting','staged')))
         AND NOT EXISTS(SELECT FROM metadata.sync_runs r WHERE r.table_id=m.table_id
            AND r.state IN ('queued','extracting','staged'))
         ORDER BY next_run_at,table_id LIMIT 1",
    )
    .fetch_optional(pool)
    .await?;
    let Some(row) = row else { return Ok(false) };
    let original = actor(&row)?;
    let id = TableId(row.get("table_id"));
    let mut tx = pool.begin().await?;
    let large = row.try_get::<ScheduleTransfer, _>("schedule_transfer")? == ScheduleTransfer::Large;
    if large {
        // Serialize admission across workers, then recheck after acquiring the slot.
        let claimed: bool = sqlx::query_scalar(
            "SELECT pg_try_advisory_xact_lock(hashtextextended('sync:large-schedule',0))",
        )
        .fetch_one(&mut *tx)
        .await?;
        if !claimed || sqlx::query_scalar::<_,bool>(
            "SELECT EXISTS(SELECT FROM metadata.sync_runs WHERE scheduled AND transfer_plan IS NOT NULL
             AND state IN ('queued','extracting','staged'))",
        ).fetch_one(&mut *tx).await? {
            return Ok(false);
        }
    }
    let incremental = row.try_get::<bool, _>("incremental")?;
    let authorization = async {
        let a = arcavin_metadata::locked_schedule_actor(&mut tx, &original, id.0).await?;
        manage(&a, original.workspace_id)?;
        let source = row.get("source_id");
        let versions = source_lock(&mut tx, a.workspace_id, source).await?;
        let connector = if large {
            Some(readiness::scheduled(&mut tx, source, incremental.then_some(id)).await?)
        } else {
            None
        };
        Ok::<_, ServiceError>((a, versions, connector))
    }
    .await;
    let blocked = match &authorization {
        Err(ServiceError::Unavailable) => return Err(ServiceError::Unavailable),
        Err(ServiceError::ScheduleDisabled | ServiceError::TransferDisabled) => {
            Some("schedule_transfer_disabled")
        }
        Err(ServiceError::TransferAgent | ServiceError::SnapshotExtractor) => {
            Some("schedule_agent_unavailable")
        }
        Err(ServiceError::Conflict) if large && incremental => Some("schedule_baseline_required"),
        Err(_) => Some("schedule_authorization_unavailable"),
        Ok(_) => None,
    };
    // Claim the original slot once, including when blocked. Advance by whole intervals.
    let due: Option<DateTime<Utc>> = sqlx::query_scalar(
        "SELECT next_run_at FROM metadata.mirrors m WHERE table_id=$1 AND enabled
         AND next_run_at=$3 AND next_run_at<=statement_timestamp() AND version=$2
         AND NOT EXISTS(SELECT FROM metadata.sync_runs r WHERE r.table_id=m.table_id
           AND r.state IN('queued','extracting','staged')) FOR UPDATE SKIP LOCKED",
    )
    .bind(id.0)
    .bind(row.get::<i64, _>("version"))
    .bind(row.get::<DateTime<Utc>, _>("next_run_at"))
    .fetch_optional(&mut *tx)
    .await?;
    let Some(due) = due else { return Ok(false) };
    advance_due(&mut tx, id, blocked, None).await?;
    let Ok((a, versions, connector)) = authorization else {
        tx.commit().await?;
        return Ok(false);
    };
    let run = queue(&mut tx, &a, id, versions, true).await?;
    if let Some(connector) = connector {
        let plan = transfer::snapshot_plan(&mut tx, id, connector, incremental).await?;
        transfer::attach_plan(&mut tx, run.id, plan).await?;
    }
    arcavin_metadata::event(
        &mut tx,
        &a,
        "table.sync_requested",
        id.0,
        serde_json::json!({
            "run_id":run.id, "scheduled":true, "large_transfer":large,
            "incremental":run.incremental, "due_at":due,
            "queue_delay_ms":(run.created_at - due).num_milliseconds()
        }),
    )
    .await?;
    tx.commit().await?;
    Ok(true)
}

pub(super) async fn failed(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    id: TableId,
    run: Uuid,
    code: &str,
) -> Result<(), ServiceError> {
    sqlx::query("DELETE FROM metadata.sync_staging WHERE run_id=$1")
        .bind(run)
        .execute(&mut **tx)
        .await?;
    sqlx::query("UPDATE metadata.mirrors SET last_error=$2,next_run_at=CASE WHEN $3 THEN NULL ELSE next_run_at END WHERE table_id=$1")
    .bind(id.0).bind(code).bind(matches!(code,"warehouse_conflict"|"definition_or_schema_changed"|"unsupported_schema")).execute(&mut **tx).await?;
    advance_due(tx, id, None, Some(run)).await?;
    arcavin_metadata::event(
        tx,
        actor,
        "table.sync_failed",
        id.0,
        serde_json::json!({"run_id":run,"error":code}),
    )
    .await?;
    Ok(())
}

// Called before staging, with the mirror and active run locked. Only stable reason codes enter the ledger.
pub(super) async fn reject(
    mut tx: Transaction<'_, Postgres>,
    actor: &Actor,
    id: TableId,
    run: Uuid,
    reason: &'static str,
) -> Result<bool, ServiceError> {
    sqlx::query("UPDATE metadata.sync_runs SET state='failed',unchanged_ids='{}',error=$2,finished_at=now() WHERE id=$1").bind(run).bind(reason).execute(&mut *tx).await?;
    failed(&mut tx, actor, id, run, reason).await?;
    tx.commit().await?;
    Ok(true)
}

pub(super) fn connector_error(code: arcavin_agent_protocol::ConnectorError) -> &'static str {
    use arcavin_agent_protocol::ConnectorError::*;
    match code {
        SourceUnavailable => "source_unavailable",
        SourceDenied => "source_denied",
        UnsupportedSchema => "unsupported_schema",
        ResultTooLarge => "result_too_large",
        QueryTimeout => "query_timeout",
    }
}
