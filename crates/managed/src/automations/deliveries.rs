use super::*;

// The run UUID is the receiver's stable idempotency key. Attempts fence late
// completions after a worker loses its lease. No transaction spans HTTP.
pub struct Delivery {
    pub id: Uuid,
    pub workspace: Uuid,
    pub action: Webhook,
    pub attempt: i32,
    pub body: Vec<u8>,
}

pub async fn claim_delivery(pool: &PgPool) -> Result<Option<Delivery>, ServiceError> {
    let mut tx = pool.begin().await?;
    let Some(row) = sqlx::query(
        "SELECT a.*,r.id AS run_id,r.version AS run_version,r.origin,r.matches,
                r.record_id,r.event_id,r.attempts,r.created_at, r.created_at < now()-interval '24 hours' AS expired
         FROM metadata.automation_runs r JOIN metadata.automations a ON r.automation_id=a.id
         WHERE r.delivery IN ('pending','sending','retry') AND r.due_at<=now()
         ORDER BY r.due_at,r.id LIMIT 1 FOR SHARE OF a SKIP LOCKED FOR UPDATE OF r SKIP LOCKED",
    )
    .fetch_optional(&mut *tx)
    .await?
    else {
        return Ok(None);
    };
    let id: Uuid = row.try_get("run_id")?;
    let version: i64 = row.try_get("run_version")?;
    let workspace: Uuid = row.try_get("workspace_id")?;
    let attempt = row.try_get::<i32, _>("attempts")? + 1;
    let action = row
        .try_get::<Option<sqlx::types::Json<Webhook>>, _>("webhook")?
        .map(|v| v.0);
    let denied = if !row.try_get::<bool, _>("enabled")?
        || row.try_get::<i64, _>("version")? != version
        || action.is_none()
    {
        Some("definition_changed")
    } else if row.try_get::<bool, _>("expired")? {
        Some("delivery_expired")
    } else if action.as_ref().is_some_and(|w| attempt > w.max_attempts) {
        Some("outcome_unknown")
    } else {
        match worker::authority(&mut tx, &row).await {
            Ok(()) => None,
            Err(ServiceError::Forbidden) => Some("authorization_changed"),
            Err(e) => return Err(e),
        }
    };
    if let Some(reason) = denied {
        sqlx::query("UPDATE metadata.automation_runs SET delivery='failed',delivery_reason=$2,due_at=NULL,delivery_at=now() WHERE id=$1")
            .bind(id).bind(reason).execute(&mut *tx).await?;
        tx.commit().await?;
        return Ok(None);
    }
    let action = action.ok_or(ServiceError::InvalidInput)?;
    let payload = serde_json::json!({
        "type":"automation.matched","run_id":id,"workspace_id":workspace,
        "automation_id":row.try_get::<Uuid,_>("id")?,"version":version,
        "origin":row.try_get::<String,_>("origin")?,"table_id":row.try_get::<Uuid,_>("table_id")?,
        "record_id":row.try_get::<Option<Uuid>,_>("record_id")?,
        "event_id":row.try_get::<Option<Uuid>,_>("event_id")?,
        "matches":row.try_get::<i64,_>("matches")?,
        "created_at":row.try_get::<DateTime<Utc>,_>("created_at")?
    });
    sqlx::query("UPDATE metadata.automation_runs SET delivery='sending',attempts=$2,due_at=clock_timestamp()+interval '60 seconds',delivery_at=now(),delivery_reason=NULL,http_status=NULL WHERE id=$1")
        .bind(id).bind(attempt).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Some(Delivery {
        id,
        workspace,
        action,
        attempt,
        body: payload.to_string().into_bytes(),
    }))
}

pub enum Outcome {
    Response(u16),
    Transport,
    Unconfigured,
}
pub async fn finish_delivery(
    pool: &PgPool,
    job: &Delivery,
    result: Outcome,
) -> Result<(), ServiceError> {
    let (status, reason, retryable) = match result {
        Outcome::Response(n @ 200..=299) => (Some(i32::from(n)), None, false),
        Outcome::Response(n) => (
            Some(i32::from(n)),
            Some("http_error"),
            matches!(n, 408 | 429 | 500..=599),
        ),
        Outcome::Transport => (None, Some("transport_error"), true),
        Outcome::Unconfigured => (None, Some("destination_unavailable"), false),
    };
    let retry = retryable && job.attempt < job.action.max_attempts;
    let state = if retry {
        "retry"
    } else if reason.is_none() {
        "delivered"
    } else {
        "failed"
    };
    let delay = retry.then(|| 15_i32 * 4_i32.pow((job.attempt - 1) as u32));
    sqlx::query(
        "UPDATE metadata.automation_runs SET delivery=$3,http_status=$4,delivery_reason=$5,
       delivery_at=clock_timestamp(),due_at=clock_timestamp()+make_interval(secs=>$6::integer)
       WHERE id=$1 AND attempts=$2 AND delivery='sending'",
    )
    .bind(job.id)
    .bind(job.attempt)
    .bind(state)
    .bind(status)
    .bind(reason)
    .bind(delay)
    .execute(pool)
    .await?;
    Ok(())
}
