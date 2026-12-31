//! Owner-managed evaluations and explicitly scoped actions.
use crate::*;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::postgres::PgRow;
use utoipa::ToSchema;
mod deliveries;
mod scripts;
mod worker;
pub use deliveries::{Delivery, Outcome as DeliveryOutcome, claim_delivery, finish_delivery};
pub use scripts::ScriptAction;
pub use worker::run_script_once;
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Webhook {
    pub destination: String,
    pub secret_ref: String,
    pub max_attempts: i32,
}
fn alias(s: &str) -> bool {
    (1..=48).contains(&s.len())
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

pub use worker::run_once;

#[derive(Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AutomationTrigger {
    Created,
    Updated,
    Deleted,
    Interval,
    Manual,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AutomationDefinition {
    name: String,
    table_id: TableId,
    trigger: AutomationTrigger,
    interval_minutes: Option<i32>,
    enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    webhook: Option<Webhook>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    script: Option<ScriptAction>,
    conditions: Vec<layout::Condition>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveAutomation {
    pub request_id: Uuid,
    id: Option<Uuid>,
    expected_version: i64,
    definition: AutomationDefinition,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct StartAutomation {
    pub request_id: Uuid,
    expected_version: i64,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct AutomationReceipt {
    id: Uuid,
    version: i64,
}
#[derive(Serialize, ToSchema)]
pub struct Automation {
    id: Uuid,
    version: i64,
    definition: AutomationDefinition,
    next_run_at: Option<DateTime<Utc>>,
    latest_state: Option<String>,
    latest_at: Option<DateTime<Utc>>,
    credential: String,
}
#[derive(Serialize, ToSchema)]
pub struct AutomationRun {
    id: Uuid,
    version: i64,
    origin: String,
    state: String,
    reason: Option<String>,
    record_id: Option<Uuid>,
    event_id: Option<Uuid>,
    matches: Option<i64>,
    scheduled_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    finished_at: Option<DateTime<Utc>>,
    script_message: Option<String>,
    script_updates: Option<i32>,
    script_dry_run: Option<bool>,
    preview: Option<Vec<scripts::PreparationChange>>,
    preview_expires_at: Option<DateTime<Utc>>,
    delivery: Option<String>,
    attempts: i32,
    destination: Option<String>,
    delivery_reason: Option<String>,
    http_status: Option<i32>,
    due_at: Option<DateTime<Utc>>,
    delivery_at: Option<DateTime<Utc>>,
}

fn admin(a: &Actor, ws: WorkspaceId) -> Result<(), ServiceError> {
    arcavin_metadata::require(a, ws, Action::WorkspaceManage)?;
    if !Action::ALL.iter().all(|s| a.scopes.contains(s)) {
        return Err(ServiceError::Forbidden);
    }
    Ok(())
}
fn compile(
    conditions: Vec<layout::Condition>,
    table: &ManagedTable,
) -> Result<layout::Plan, ServiceError> {
    layout::Layout {
        filters: conditions,
        ..Default::default()
    }
    .compile(table)
}
fn conditions(r: &PgRow) -> Result<Vec<layout::Condition>, ServiceError> {
    serde_json::from_value(r.try_get("conditions")?).map_err(|_| ServiceError::Unavailable)
}
pub async fn list(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
) -> Result<Vec<Automation>, ServiceError> {
    let mut tx = pool.begin().await?;
    admin(&arcavin_metadata::locked_actor(&mut tx, a).await?, ws)?;
    let rows=sqlx::query("SELECT a.*,r.state,r.created_at FROM metadata.automations a
        LEFT JOIN LATERAL (SELECT state,created_at FROM metadata.automation_runs WHERE automation_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1) r ON true
        WHERE a.workspace_id=$1 ORDER BY lower(a.name),a.id").bind(ws.0).fetch_all(&mut *tx).await?;
    rows.iter()
        .map(|r| {
            Ok(Automation {
                id: r.try_get("id")?,
                version: r.try_get("version")?,
                definition: AutomationDefinition {
                    webhook: r
                        .try_get::<Option<sqlx::types::Json<Webhook>>, _>("webhook")?
                        .map(|x| x.0),
                    name: r.try_get("name")?,
                    table_id: TableId(r.try_get("table_id")?),
                    trigger: serde_json::from_value(serde_json::Value::String(
                        r.try_get("trigger_kind")?,
                    ))
                    .map_err(|_| ServiceError::Unavailable)?,
                    interval_minutes: r.try_get("interval_minutes")?,
                    enabled: r.try_get("enabled")?,
                    script: r
                        .try_get::<Option<sqlx::types::Json<ScriptAction>>, _>("script")?
                        .map(|v| v.0),
                    conditions: conditions(r)?,
                },
                credential: if r.try_get::<Option<Uuid>, _>("credential_id")?.is_some() {
                    "token"
                } else {
                    "owner"
                }
                .into(),
                next_run_at: r.try_get("next_run_at")?,
                latest_state: r.try_get("state")?,
                latest_at: r.try_get("created_at")?,
            })
        })
        .collect()
}
pub async fn save(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    input: SaveAutomation,
) -> Result<AutomationReceipt, ServiceError> {
    let mut cmd =
        Command::begin(pool, a, input.request_id, "automation.save", &(ws, &input)).await?;
    admin(&cmd.actor, ws)?;
    if let Some(receipt) = cmd.replay().await? {
        return Ok(receipt);
    }
    let d = input.definition;
    if d.webhook.as_ref().is_some_and(|w| {
        !alias(&w.destination) || !alias(&w.secret_ref) || !(1..=5).contains(&w.max_attempts)
    }) {
        return Err(ServiceError::InvalidInput);
    }
    let name = validate_name(&d.name)?;
    if (d.trigger == AutomationTrigger::Interval) != d.interval_minutes.is_some()
        || d.interval_minutes
            .is_some_and(|n| !(1..=43200).contains(&n))
        || (d.trigger == AutomationTrigger::Deleted && !d.conditions.is_empty())
        || input.expected_version < 0
        || input.id.is_some() != (input.expected_version > 0)
    {
        return Err(ServiceError::InvalidInput);
    }
    let table =
        catalog::load_table(&mut cmd.tx, &cmd.actor, ws, d.table_id, Action::TableRead).await?;
    if let Some(script) = &d.script {
        if (script.preparation && d.trigger != AutomationTrigger::Manual)
            || d.webhook.is_some()
            || d.trigger == AutomationTrigger::Deleted
        {
            return Err(ServiceError::InvalidInput);
        }
        if !script.valid(&table) && (d.enabled || input.id.is_none() ||
            sqlx::query("SELECT 1 FROM metadata.automations WHERE workspace_id=$1 AND id=$2 AND version=$3 AND table_id=$4 AND script=$5")
            .bind(ws.0).bind(input.id).bind(input.expected_version).bind(d.table_id.0).bind(sqlx::types::Json(script))
            .fetch_optional(&mut *cmd.tx).await?.is_none()){
            return Err(ServiceError::InvalidInput)
        }
    }
    if table.mirror.is_some()
        && !matches!(
            d.trigger,
            AutomationTrigger::Manual | AutomationTrigger::Interval
        )
    {
        return Err(ServiceError::InvalidInput);
    }
    // A schema change must never prevent pausing a broken rule. Invalid
    // predicates can only be retained verbatim on an existing disabled rule.
    if let Err(error) = compile(d.conditions.clone(), &table) {
        let unchanged = !d.enabled
            && input.id.is_some()
            && sqlx::query(
                "SELECT 1 FROM metadata.automations WHERE workspace_id=$1 AND id=$2
             AND version=$3 AND table_id=$4 AND conditions=$5",
            )
            .bind(ws.0)
            .bind(input.id)
            .bind(input.expected_version)
            .bind(d.table_id.0)
            .bind(sqlx::types::Json(&d.conditions))
            .fetch_optional(&mut *cmd.tx)
            .await?
            .is_some();
        if !unchanged {
            return Err(error);
        }
    }
    let id = input.id.unwrap_or_else(Uuid::new_v4);
    let kind = serde_json::to_value(d.trigger).map_err(|_| ServiceError::InvalidInput)?;
    let credential: Option<Uuid> = sqlx::query_scalar(
        "SELECT CASE WHEN session_seen IS NULL THEN id END FROM metadata.access_tokens WHERE id=$1",
    )
    .bind(cmd.actor.token_id.0)
    .fetch_one(&mut *cmd.tx)
    .await?;
    let sql = if input.id.is_none() {
        sqlx::query("INSERT INTO metadata.automations(id,workspace_id,principal_id,credential_id,name,table_id,trigger_kind,conditions,enabled,interval_minutes,next_run_at,version,webhook,script)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $9 AND $10::int IS NOT NULL THEN now()+make_interval(mins=>$10) END,$11::bigint+1,$12,$13)")
    } else {
        sqlx::query("UPDATE metadata.automations SET principal_id=$3,credential_id=$4,name=$5,table_id=$6,trigger_kind=$7,conditions=$8,enabled=$9,interval_minutes=$10,
          next_run_at=CASE WHEN $9 AND $10::int IS NOT NULL THEN now()+make_interval(mins=>$10) END,version=version+1,webhook=$12,script=$13
          WHERE id=$1 AND workspace_id=$2 AND version=$11")
    };
    let result = sql
        .bind(id)
        .bind(ws.0)
        .bind(cmd.actor.principal_id.0)
        .bind(credential)
        .bind(name)
        .bind(d.table_id.0)
        .bind(kind.as_str().ok_or(ServiceError::InvalidInput)?)
        .bind(sqlx::types::Json(d.conditions))
        .bind(d.enabled)
        .bind(d.interval_minutes)
        .bind(input.expected_version)
        .bind(d.webhook.as_ref().map(sqlx::types::Json))
        .bind(d.script.as_ref().map(sqlx::types::Json))
        .execute(&mut *cmd.tx)
        .await?;
    if result.rows_affected() != 1 {
        return Err(ServiceError::Conflict);
    }
    if input.id.is_some() {
        sqlx::query("DELETE FROM metadata.preparation_previews WHERE automation_id=$1")
            .bind(id)
            .execute(&mut *cmd.tx)
            .await?;
        sqlx::query("UPDATE metadata.automation_runs SET delivery='cancelled',delivery_reason=CASE WHEN delivery='sending' THEN 'in_flight_unknown' ELSE 'definition_changed' END,due_at=NULL,delivery_at=now() WHERE automation_id=$1 AND delivery IN ('pending','retry','sending')").bind(id).execute(&mut *cmd.tx).await?;
        sqlx::query("UPDATE metadata.automation_runs SET state='cancelled',reason='definition_changed',finished_at=clock_timestamp() WHERE automation_id=$1 AND state='queued'").bind(id).execute(&mut *cmd.tx).await?;
    }
    let version = input.expected_version + 1;
    cmd.finish(AutomationReceipt{id,version},"automation.saved",id,serde_json::json!({"version":version,"enabled":d.enabled,"trigger":kind,"table_id":d.table_id})).await
}
pub async fn start(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: StartAutomation,
) -> Result<AutomationReceipt, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "automation.start",
        &(ws, id, &input),
    )
    .await?;
    admin(&cmd.actor, ws)?;
    if let Some(receipt) = cmd.replay().await? {
        return Ok(receipt);
    }
    let version = input.expected_version;
    sqlx::query("SELECT id FROM metadata.automations WHERE workspace_id=$1 AND id=$2 AND version=$3 AND enabled AND trigger_kind IN ('manual','interval') FOR SHARE")
      .bind(ws.0).bind(id).bind(version).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
    let run = Uuid::new_v4();
    sqlx::query("INSERT INTO metadata.automation_runs(id,automation_id,version,origin) VALUES($1,$2,$3,'manual')").bind(run).bind(id).bind(version).execute(&mut *cmd.tx).await?;
    cmd.finish(
        AutomationReceipt { id: run, version },
        "automation.requested",
        id,
        serde_json::json!({"run_id":run}),
    )
    .await
}
pub async fn history(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
) -> Result<Vec<AutomationRun>, ServiceError> {
    let mut tx = pool.begin().await?;
    admin(&arcavin_metadata::locked_actor(&mut tx, a).await?, ws)?;
    sqlx::query("SELECT id FROM metadata.automations WHERE workspace_id=$1 AND id=$2")
        .bind(ws.0)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ServiceError::NotFound)?;
    sqlx::query("SELECT r.*,p.changes,p.expires_at FROM metadata.automation_runs r
    LEFT JOIN metadata.preparation_previews p ON p.run_id=r.id AND p.automation_id=r.automation_id AND p.expires_at>now()
    WHERE r.automation_id=$1 ORDER BY r.created_at DESC,r.id DESC LIMIT 100").bind(id).fetch_all(&mut *tx).await?.iter().map(|r|Ok(AutomationRun{
     id:r.try_get("id")?,version:r.try_get("version")?,origin:r.try_get("origin")?,state:r.try_get("state")?,reason:r.try_get("reason")?,record_id:r.try_get("record_id")?,event_id:r.try_get("event_id")?,matches:r.try_get("matches")?,scheduled_at:r.try_get("scheduled_at")?,created_at:r.try_get("created_at")?,finished_at:r.try_get("finished_at")?,
     preview:r.try_get::<Option<sqlx::types::Json<Vec<scripts::PreparationChange>>>,_>("changes")?.map(|v|v.0),
     preview_expires_at:r.try_get("expires_at")?,
     script_message:r.try_get("script_message")?,script_updates:r.try_get("script_updates")?,script_dry_run:r.try_get("script_dry_run")?,delivery:r.try_get("delivery")?,attempts:r.try_get("attempts")?,delivery_reason:r.try_get("delivery_reason")?,http_status:r.try_get("http_status")?,destination:r.try_get("destination")?,due_at:r.try_get("due_at")?,delivery_at:r.try_get("delivery_at")?
    })).collect()
}
