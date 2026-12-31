//! Metadata service boundary: every protected mutation rechecks identity and policy in its transaction.
mod catalog;
mod identity;
mod models;
pub mod schedule;
use arcavin_domain::*;
use arcavin_policy::Actor;
pub use catalog::*;
pub use identity::*;
pub use models::*;
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

pub async fn schema_ready(pool: &PgPool) -> bool {
    let Ok(rows) = sqlx::query(
        "SELECT version, checksum, success FROM metadata._sqlx_migrations ORDER BY version",
    )
    .fetch_all(pool)
    .await
    else {
        return false;
    };
    rows.len() == MIGRATOR.iter().count()
        && rows.iter().zip(MIGRATOR.iter()).all(|(row, m)| {
            row.get::<bool, _>("success")
                && row.get::<i64, _>("version") == m.version
                && row.get::<Vec<u8>, _>("checksum") == m.checksum.as_ref()
        })
}

pub fn validate_name(name: &str) -> Result<String, ServiceError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
        return Err(ServiceError::InvalidInput);
    }
    Ok(name.into())
}

pub async fn event(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    event_type: &str,
    resource: Uuid,
    data: serde_json::Value,
) -> Result<(), ServiceError> {
    event_for(
        tx,
        actor.workspace_id,
        actor.principal_id,
        Some(actor.token_id),
        event_type,
        resource,
        data,
    )
    .await
}

// Session-backed rules outlive the login that authorized them. The principal
// and run ID identify the operation without inventing an active session.
pub async fn event_for(
    tx: &mut Transaction<'_, Postgres>,
    workspace: WorkspaceId,
    principal: PrincipalId,
    token: Option<TokenId>,
    event_type: &str,
    resource: Uuid,
    data: serde_json::Value,
) -> Result<(), ServiceError> {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO metadata.audit_events(id,workspace_id,actor_id,token_id,event_type,resource_id,data) VALUES($1,$2,$3,$4,$5,$6,$7)")
        .bind(id).bind(workspace.0).bind(principal.0).bind(token.map(|v|v.0)).bind(event_type).bind(resource).bind(&data).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO metadata.outbox(id,workspace_id,event_type,resource_id,data) VALUES($1,$2,$3,$4,$5)")
        .bind(id).bind(workspace.0).bind(event_type).bind(resource).bind(&data).execute(&mut **tx).await?;
    // Invalidate cached calculations and schedule durable work in the source transaction.
    // Scope-wide invalidation also refreshes variable pickers in tables without dependencies.
    if event_type.starts_with("record.")
        || event_type.starts_with("field.")
        || event_type.starts_with("formula.")
        || event_type.starts_with("table.")
        || event_type.starts_with("variable.")
    {
        let table = data
            .get("table_id")
            .and_then(|v| v.as_str())
            .and_then(|v| Uuid::parse_str(v).ok())
            .unwrap_or(resource);
        sqlx::query("INSERT INTO metadata.calculation_jobs(table_id) SELECT t.id FROM metadata.catalog_tables t WHERE t.workspace_id=$1 AND t.storage_kind='managed' AND (CASE WHEN $3 THEN EXISTS(SELECT 1 FROM metadata.variables v WHERE v.id=$4 AND v.workspace_id=t.workspace_id AND (v.scope='global' OR v.table_id=t.id OR v.dataset_id=t.dataset_id)) ELSE t.id=$2 OR EXISTS(SELECT FROM metadata.related_fields rf WHERE rf.target_table=$2 AND rf.table_id=t.id) END) ORDER BY t.id ON CONFLICT(table_id) DO UPDATE SET generation=metadata.calculation_jobs.generation+1,cursor_id=NULL,lease_token=NULL,lease_until=NULL,attempts=0,available_at=now(),last_error=NULL,updated_at=now()")
            .bind(workspace.0).bind(table).bind(event_type.starts_with("variable.")).bind(resource).execute(&mut **tx).await?;
        // processed_at means handed to the durable calculation queue, not calculated.
        sqlx::query("UPDATE metadata.outbox SET processed_at=now() WHERE id=$1")
            .bind(id)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

pub fn require(actor: &Actor, workspace: WorkspaceId, action: Action) -> Result<(), ServiceError> {
    if arcavin_policy::allows(actor, workspace, None, &[], action) {
        Ok(())
    } else {
        Err(ServiceError::Forbidden)
    }
}
pub mod access;
pub mod accounts;
pub mod themes;
