//! Agent identities, source routing and leased read requests. Never stores source credentials.
mod destinations;
mod inventory;
use arcavin_agent_protocol::*;
use arcavin_domain::{Action, WorkspaceId};
use arcavin_metadata::{ServiceError, validate_name};
use arcavin_policy::Actor;
use chrono::{DateTime, Utc};
pub use destinations::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Row, Transaction};
use utoipa::ToSchema;
use uuid::Uuid;
pub fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn fingerprint(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn secret() -> Result<String, ServiceError> {
    let mut b = [0; 32];
    getrandom::fill(&mut b).map_err(|_| ServiceError::Unavailable)?;
    Ok(format!(
        "ave_{}",
        b.iter().map(|b| format!("{b:02x}")).collect::<String>()
    ))
}
async fn owner<'a>(
    pool: &'a PgPool,
    actor: &Actor,
    ws: WorkspaceId,
) -> Result<(Transaction<'a, Postgres>, Actor), ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    let actor = arcavin_metadata::locked_actor(&mut tx, actor).await?;
    arcavin_metadata::require(&actor, ws, Action::WorkspaceManage)?;
    Ok((tx, actor))
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RegisterAgent {
    pub name: String,
    pub certificate_sha256: String,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RotateAgent {
    pub expected_version: i64,
    pub certificate_sha256: String,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct AgentView {
    pub id: Uuid,
    pub name: String,
    pub certificate_sha256: String,
    pub version: i64,
    pub enrollment_expires_at: Option<DateTime<Utc>>,
    pub enrolled_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub last_seen_at: Option<DateTime<Utc>>,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct EnrollmentIssued {
    pub agent_id: Uuid,
    pub token: String,
    pub expires_in_seconds: u32,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateSource {
    #[serde(default)]
    pub connector: Connector,
    pub agent_id: Uuid,
    pub name: String,
    pub local_name: String,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct SourceView {
    pub registration: String,
    pub id: Uuid,
    pub agent_id: Uuid,
    pub name: String,
    pub local_name: String,
    pub enabled: bool,
    pub version: i64,
    pub connector: Connector,
    pub capabilities: Vec<String>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SetSource {
    pub name: Option<String>,
    pub expected_version: i64,
    pub enabled: bool,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RequestRead {
    pub request_id: Uuid,
    pub operation: Operation,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct JobView {
    pub id: Uuid,
    pub source_id: Uuid,
    pub status: String,
    pub attempts: i32,
    pub output: Option<Output>,
}

pub async fn list_agents(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
) -> Result<Vec<AgentView>, ServiceError> {
    arcavin_metadata::require(actor, ws, Action::WorkspaceManage)?;
    let rows = sqlx::query(
        "SELECT * FROM metadata.agents WHERE workspace_id=$1 ORDER BY name,id LIMIT 100",
    )
    .bind(ws.0)
    .fetch_all(pool)
    .await?;
    rows.iter()
        .map(|r| {
            Ok(AgentView {
                id: r.try_get("id")?,
                name: r.try_get("name")?,
                certificate_sha256: r.try_get("certificate_sha256")?,
                version: r.try_get("version")?,
                enrollment_expires_at: if r.get::<Option<String>, _>("enrollment_hash").is_some() {
                    r.try_get("enrollment_expires_at")?
                } else {
                    None
                },
                enrolled_at: r.try_get("enrolled_at")?,
                revoked_at: r.try_get("revoked_at")?,
                last_seen_at: r.try_get("last_seen_at")?,
            })
        })
        .collect()
}
// Administration accepts display names and local aliases, never connection strings.
fn admin_name(input: &str) -> Result<String, ServiceError> {
    let name = validate_name(input)?;
    let lower = name.to_ascii_lowercase();
    if [
        "://",
        "password=",
        "postgres:",
        "postgresql:",
        "mysql:",
        "sqlite:",
        "-----begin ",
        "ave_",
    ]
    .iter()
    .any(|part| lower.contains(part))
    {
        return Err(ServiceError::InvalidInput);
    }
    Ok(name)
}
pub async fn register(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: RegisterAgent,
) -> Result<EnrollmentIssued, ServiceError> {
    if !fingerprint(&input.certificate_sha256) {
        return Err(ServiceError::InvalidInput);
    }
    let name = admin_name(&input.name)?;
    let (mut tx, a) = owner(pool, actor, ws).await?;
    sqlx::query("SELECT id FROM metadata.workspaces WHERE id=$1 FOR UPDATE")
        .bind(ws.0)
        .execute(&mut *tx)
        .await?;
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM metadata.agents WHERE workspace_id=$1")
            .bind(ws.0)
            .fetch_one(&mut *tx)
            .await?;
    if count >= 100 {
        return Err(ServiceError::InvalidInput);
    }
    let id = Uuid::new_v4();
    let token = secret()?;
    sqlx::query("INSERT INTO metadata.agents(id,workspace_id,name,certificate_sha256,enrollment_hash,enrollment_expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '15 minutes')").bind(id).bind(ws.0).bind(name).bind(input.certificate_sha256).bind(hash(token.as_bytes())).execute(&mut *tx).await?;
    arcavin_metadata::event(&mut tx, &a, "agent.registered", id, serde_json::json!({})).await?;
    tx.commit().await?;
    Ok(EnrollmentIssued {
        agent_id: id,
        token,
        expires_in_seconds: 900,
    })
}
pub async fn rotate(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: RotateAgent,
) -> Result<EnrollmentIssued, ServiceError> {
    if !fingerprint(&input.certificate_sha256) {
        return Err(ServiceError::InvalidInput);
    }
    let (mut tx, a) = owner(pool, actor, ws).await?;
    let token = secret()?;
    let changed=sqlx::query("UPDATE metadata.agents SET certificate_sha256=$1,enrollment_hash=$2,enrollment_expires_at=now()+interval '15 minutes',enrolled_at=NULL,last_seen_at=NULL,pair_snapshot_v1='{}',pair_offer_at=NULL,transfer_version=NULL,snapshot_connectors='{}',incremental_transfer=false,version=version+1 WHERE workspace_id=$3 AND id=$4 AND version=$5 AND revoked_at IS NULL")
 .bind(input.certificate_sha256).bind(hash(token.as_bytes())).bind(ws.0).bind(id).bind(input.expected_version).execute(&mut *tx).await?.rows_affected();
    if changed != 1 {
        return Err(ServiceError::Conflict);
    }
    cancel(&mut tx, id).await?;
    arcavin_metadata::schedule::cancel_agent_transfers(&mut tx, &a, id, "agent_rotated").await?;
    arcavin_metadata::event(&mut tx, &a, "agent.rotated", id, serde_json::json!({})).await?;
    tx.commit().await?;
    Ok(EnrollmentIssued {
        agent_id: id,
        token,
        expires_in_seconds: 900,
    })
}
async fn cancel(tx: &mut Transaction<'_, Postgres>, agent: Uuid) -> Result<(), ServiceError> {
    sqlx::query("UPDATE metadata.destinations SET advertised=false,allow_insert=false,allow_update=false,version=version+1 WHERE agent_id=$1").bind(agent).execute(&mut **tx).await?;
    sqlx::query("UPDATE metadata.agent_jobs SET status='cancelled',lease_token=NULL,lease_until=NULL,result=NULL WHERE source_id IN(SELECT id FROM metadata.sources WHERE agent_id=$1) AND status IN ('pending','running')").bind(agent).execute(&mut **tx).await?;
    Ok(())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Revocation {
    pub expected_version: Option<i64>,
}
pub async fn revoke(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    expected_version: Option<i64>,
) -> Result<(), ServiceError> {
    let (mut tx, a) = owner(pool, actor, ws).await?;
    let version: i64 = sqlx::query_scalar(
        "SELECT version FROM metadata.agents WHERE workspace_id=$1 AND id=$2 FOR UPDATE",
    )
    .bind(ws.0)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ServiceError::NotFound)?;
    if expected_version.is_some_and(|v| v != version) {
        return Err(ServiceError::Conflict);
    }
    sqlx::query("UPDATE metadata.agents SET revoked_at=COALESCE(revoked_at,now()),enrollment_hash=NULL,version=version+1 WHERE workspace_id=$1 AND id=$2").bind(ws.0).bind(id).execute(&mut *tx).await?;
    cancel(&mut tx, id).await?;
    arcavin_metadata::schedule::cancel_agent_transfers(&mut tx, &a, id, "agent_revoked").await?;
    arcavin_metadata::event(&mut tx, &a, "agent.revoked", id, serde_json::json!({})).await?;
    tx.commit().await?;
    Ok(())
}
fn connector(row: &sqlx::postgres::PgRow) -> Result<Connector, ServiceError> {
    match row.try_get::<&str, _>("connector")? {
        "postgresql" => Ok(Connector::Postgresql),
        "mysql" => Ok(Connector::Mysql),
        "sqlite" => Ok(Connector::Sqlite),
        _ => Err(ServiceError::Unavailable),
    }
}
pub async fn list_sources(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
) -> Result<Vec<SourceView>, ServiceError> {
    arcavin_metadata::require(actor, ws, Action::WorkspaceManage)?;
    let rows = sqlx::query(
        "SELECT * FROM metadata.sources WHERE workspace_id=$1 ORDER BY name,id LIMIT 3200",
    )
    .bind(ws.0)
    .fetch_all(pool)
    .await?;
    rows.iter()
        .map(|r| {
            Ok(SourceView {
                registration: r.try_get("registration")?,
                id: r.try_get("id")?,
                agent_id: r.try_get("agent_id")?,
                name: r.try_get("name")?,
                local_name: r.try_get("local_name")?,
                enabled: r.try_get("enabled")?,
                version: r.try_get("version")?,
                connector: connector(r)?,
                capabilities: vec![
                    "discover".into(),
                    "read_uuid_page".into(),
                    "read_integer_page".into(),
                ],
            })
        })
        .collect()
}
pub async fn create_source(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: CreateSource,
) -> Result<Uuid, ServiceError> {
    let name = admin_name(&input.name)?;
    let local = admin_name(&input.local_name)?;
    let (mut tx, a) = owner(pool, actor, ws).await?;
    let found:Option<Uuid>=sqlx::query_scalar("SELECT id FROM metadata.agents WHERE workspace_id=$1 AND id=$2 AND enrolled_at IS NOT NULL AND revoked_at IS NULL FOR UPDATE").bind(ws.0).bind(input.agent_id).fetch_optional(&mut *tx).await?;
    if found.is_none() {
        return Err(ServiceError::NotFound);
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM metadata.sources WHERE agent_id=$1")
        .bind(input.agent_id)
        .fetch_one(&mut *tx)
        .await?;
    if count >= 32 {
        return Err(ServiceError::InvalidInput);
    }
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO metadata.sources(id,workspace_id,agent_id,name,local_name,connector) VALUES($1,$2,$3,$4,$5,$6)").bind(id).bind(ws.0).bind(input.agent_id).bind(name).bind(local).bind(input.connector.name()).execute(&mut *tx).await?;
    arcavin_metadata::event(
        &mut tx,
        &a,
        "source.created",
        id,
        serde_json::json!({"agent_id":input.agent_id}),
    )
    .await?;
    tx.commit().await?;
    Ok(id)
}
pub async fn set_source(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: SetSource,
) -> Result<(), ServiceError> {
    let (mut tx, a) = owner(pool, actor, ws).await?;
    let name = input.name.as_deref().map(admin_name).transpose()?;
    // Agent -> source -> job is the common lock order for transport and administration.
    let agent: Uuid =
        sqlx::query_scalar("SELECT agent_id FROM metadata.sources WHERE workspace_id=$1 AND id=$2")
            .bind(ws.0)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(ServiceError::NotFound)?;
    let enrolled:bool=sqlx::query_scalar("SELECT enrolled_at IS NOT NULL AND revoked_at IS NULL FROM metadata.agents WHERE id=$1 FOR SHARE")
        .bind(agent)
        .fetch_one(&mut *tx)
        .await?;
    if input.enabled && !enrolled {
        return Err(ServiceError::Conflict);
    }
    if sqlx::query("UPDATE metadata.sources SET enabled=$1,name=COALESCE($5,name),version=version+1 WHERE workspace_id=$2 AND id=$3 AND version=$4 AND (NOT $1 OR registration IN ('manual','advertised'))").bind(input.enabled).bind(ws.0).bind(id).bind(input.expected_version).bind(name).execute(&mut *tx).await?.rows_affected()!=1{return Err(ServiceError::Conflict)}
    if !input.enabled {
        sqlx::query("UPDATE metadata.agent_jobs SET status='cancelled',lease_token=NULL,lease_until=NULL,result=NULL WHERE source_id=$1 AND status IN ('pending','running')").bind(id).execute(&mut *tx).await?;
    }
    arcavin_metadata::event(
        &mut tx,
        &a,
        "source.configured",
        id,
        serde_json::json!({"enabled":input.enabled}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
fn job(row: &sqlx::postgres::PgRow) -> Result<JobView, ServiceError> {
    let status: String = row.try_get("effective_status")?;
    let output: Option<serde_json::Value> = if status == "expired" {
        None
    } else {
        row.try_get("result")?
    };
    Ok(JobView {
        id: row.try_get("id")?,
        source_id: row.try_get("source_id")?,
        status,
        attempts: row.try_get("attempts")?,
        output: output
            .map(serde_json::from_value)
            .transpose()
            .map_err(|_| ServiceError::Unavailable)?,
    })
}
pub async fn request(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    source: Uuid,
    input: RequestRead,
) -> Result<JobView, ServiceError> {
    let (mut tx, a) = owner(pool, actor, ws).await?;
    if matches!(input.operation, Operation::Incremental { .. }) {
        return Err(ServiceError::InvalidInput);
    }
    let result = enqueue(&mut tx, &a, ws, source, input).await?;
    tx.commit().await?;
    Ok(result)
}
/// Transactional queue interface for sync orchestration; identity/policy are rechecked here.
pub async fn enqueue(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    source: Uuid,
    input: RequestRead,
) -> Result<JobView, ServiceError> {
    enqueue_sync(tx, actor, ws, source, None, input).await
}
pub async fn enqueue_sync(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    source: Uuid,
    schedule: Option<Uuid>,
    input: RequestRead,
) -> Result<JobView, ServiceError> {
    if input.request_id.is_nil() || !input.operation.valid() {
        return Err(ServiceError::InvalidInput);
    }
    let a = if let Some(table) = schedule {
        let pair = sqlx::query_scalar::<_, Option<Uuid>>(
            "SELECT m.pair_id FROM metadata.sync_runs r JOIN metadata.mirrors m USING(table_id)
          WHERE r.id=$1 AND r.scheduled AND r.state='queued' AND m.table_id=$2 AND m.source_id=$3
          AND r.token_id=m.token_id AND r.definition_version=m.version
          AND ((m.pair_id IS NULL AND r.pair_run_id IS NULL) OR EXISTS (
            SELECT FROM metadata.pair_runs b JOIN metadata.mirror_pairs p ON p.id=b.pair_id
            WHERE b.id=r.pair_run_id AND b.due_at IS NOT NULL AND p.id=m.pair_id
              AND p.version=b.pair_version AND p.interval_minutes IS NOT NULL))",
        )
        .bind(input.request_id)
        .bind(table)
        .bind(source)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::Forbidden)?;
        if let Some(pair) = pair {
            let grant = arcavin_metadata::locked_pair_grant(tx, ws, pair, table).await?;
            if grant.token_id != actor.token_id || grant.principal_id != actor.principal_id {
                return Err(ServiceError::Forbidden);
            }
            grant
        } else {
            arcavin_metadata::locked_schedule_actor(tx, actor, table).await?
        }
    } else {
        arcavin_metadata::locked_actor(tx, actor).await?
    };
    arcavin_metadata::require(&a, ws, Action::WorkspaceManage)?;
    let agent: Uuid =
        sqlx::query_scalar("SELECT agent_id FROM metadata.sources WHERE workspace_id=$1 AND id=$2")
            .bind(ws.0)
            .bind(source)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(ServiceError::NotFound)?;
    sqlx::query("SELECT id FROM metadata.agents WHERE id=$1 AND revoked_at IS NULL AND enrolled_at IS NOT NULL FOR SHARE").bind(agent).fetch_optional(&mut **tx).await?.ok_or(ServiceError::NotFound)?;
    sqlx::query("SELECT id FROM metadata.sources WHERE id=$1 AND enabled FOR UPDATE")
        .bind(source)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::NotFound)?;
    let operation =
        serde_json::to_value(&input.operation).map_err(|_| ServiceError::InvalidInput)?;
    if let Some(row)=sqlx::query("SELECT *,CASE WHEN expires_at<=now() THEN 'expired' ELSE status END AS effective_status FROM metadata.agent_jobs WHERE workspace_id=$1 AND actor_id=$2 AND request_id=$3").bind(ws.0).bind(a.principal_id.0).bind(input.request_id).fetch_optional(&mut **tx).await?{
  if row.get::<Uuid,_>("source_id")!=source||row.get::<serde_json::Value,_>("operation")!=operation{return Err(ServiceError::Conflict)}
  return job(&row);
 }
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM metadata.agent_jobs WHERE source_id=$1 AND expires_at>now()",
    )
    .bind(source)
    .fetch_one(&mut **tx)
    .await?;
    if count >= 100 {
        return Err(ServiceError::Conflict);
    }
    let id = Uuid::new_v4();
    let row=sqlx::query("INSERT INTO metadata.agent_jobs(id,workspace_id,source_id,request_id,actor_id,token_id,operation) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *,status AS effective_status").bind(id).bind(ws.0).bind(source).bind(input.request_id).bind(a.principal_id.0).bind(a.token_id.0).bind(operation).fetch_one(&mut **tx).await?;
    arcavin_metadata::event(
        tx,
        &a,
        "source.read_requested",
        source,
        serde_json::json!({"job_id":id}),
    )
    .await?;
    let result = job(&row)?;
    Ok(result)
}
pub async fn get_job(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: Uuid,
) -> Result<JobView, ServiceError> {
    arcavin_metadata::require(actor, ws, Action::WorkspaceManage)?;
    let row=sqlx::query("SELECT j.*,CASE WHEN j.expires_at<=now() THEN 'expired' ELSE j.status END AS effective_status FROM metadata.agent_jobs j JOIN metadata.sources s ON s.id=j.source_id JOIN metadata.agents a ON a.id=s.agent_id WHERE j.workspace_id=$1 AND j.id=$2 AND s.enabled AND a.revoked_at IS NULL AND a.enrolled_at IS NOT NULL").bind(ws.0).bind(id).fetch_optional(pool).await?.ok_or(ServiceError::NotFound)?;
    let mut result = job(&row)?;
    if result.status == "expired" {
        result.output = None;
    }
    Ok(result)
}

// Certificate identity comes only from the verified TLS connection, never a header.
#[derive(Clone)]
pub struct CertificateIdentity(pub String);
pub async fn enroll(
    pool: &PgPool,
    cert: &CertificateIdentity,
    input: Enrollment,
) -> Result<Enrolled, ServiceError> {
    if input.protocol_version != PROTOCOL_VERSION
        || input.token.len() != 68
        || !input.token.starts_with("ave_")
    {
        return Err(ServiceError::Unauthenticated);
    }
    let mut tx = pool.begin().await?;
    let row=sqlx::query("UPDATE metadata.agents SET enrolled_at=now(),pair_snapshot_v1='{}',pair_offer_at=NULL,transfer_version=NULL,snapshot_connectors='{}',incremental_transfer=false,enrollment_hash=NULL,last_seen_at=now(),version=version+1 WHERE certificate_sha256=$1 AND enrollment_hash=$2 AND enrollment_expires_at>now() AND revoked_at IS NULL AND enrolled_at IS NULL RETURNING id,workspace_id")
 .bind(&cert.0).bind(hash(input.token.as_bytes())).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Unauthenticated)?;
    let event = Uuid::new_v4();
    let agent: Uuid = row.try_get("id")?;
    let workspace: Uuid = row.try_get("workspace_id")?;
    sqlx::query("INSERT INTO metadata.audit_events(id,workspace_id,event_type,resource_id,data) VALUES($1,$2,'agent.enrolled',$3,'{}')").bind(event).bind(workspace).bind(agent).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO metadata.outbox(id,workspace_id,event_type,resource_id,data) VALUES($1,$2,'agent.enrolled',$3,'{}')").bind(event).bind(workspace).bind(agent).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Enrolled {
        agent_id: row.try_get("id")?,
        workspace_id: row.try_get("workspace_id")?,
    })
}
pub async fn transport<'a>(
    pool: &'a PgPool,
    cert: &CertificateIdentity,
) -> Result<(Transaction<'a, Postgres>, Uuid), ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    let id:Uuid=sqlx::query_scalar("SELECT id FROM metadata.agents WHERE certificate_sha256=$1 AND enrolled_at IS NOT NULL AND revoked_at IS NULL FOR UPDATE").bind(&cert.0).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Unauthenticated)?;
    Ok((tx, id))
}
pub async fn poll(
    pool: &PgPool,
    cert: &CertificateIdentity,
    input: Poll,
    offered: Option<u16>,
    snapshot_connectors: &[&str],
    incremental: bool,
    paired: &[&str],
) -> Result<PollResponse, ServiceError> {
    if input.protocol_version != PROTOCOL_VERSION {
        return Err(ServiceError::InvalidInput);
    }
    let (mut tx, agent) = transport(pool, cert).await?;
    // Identity is exclusively locked before source/job locks; refresh heartbeat here.
    sqlx::query("UPDATE metadata.agents SET last_seen_at=now(), transfer_version=$2,snapshot_connectors=$3,incremental_transfer=$4,pair_snapshot_v1=$5,pair_offer_at=now() WHERE id=$1")
        .bind(agent)
        .bind(offered.map(i32::from))
        .bind(snapshot_connectors).bind(incremental).bind(paired)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM metadata.agent_jobs WHERE source_id IN(SELECT id FROM metadata.sources WHERE agent_id=$1) AND expires_at<now()-interval '1 hour'").bind(agent).execute(&mut *tx).await?;
    destinations::reconcile(&mut tx, agent, &input.destinations).await?;
    let rejected_aliases = inventory::reconcile(
        &mut tx,
        agent,
        input.inventory.as_deref().unwrap_or_default(),
    )
    .await?;
    let sources=sqlx::query("SELECT id,local_name,connector,target_digest FROM metadata.sources WHERE agent_id=$1 AND enabled ORDER BY id FOR SHARE").bind(agent).fetch_all(&mut *tx).await?;
    let ids = sources
        .iter()
        .map(|r| r.get::<Uuid, _>("id"))
        .collect::<Vec<_>>();
    let row=sqlx::query("SELECT j.id,j.source_id,j.operation FROM metadata.agent_jobs j JOIN metadata.access_tokens t ON t.id=j.token_id JOIN metadata.principals p ON p.id=j.actor_id JOIN metadata.memberships m ON m.principal_id=j.actor_id AND m.workspace_id=j.workspace_id WHERE j.source_id=ANY($1) AND j.expires_at>now() AND j.attempts<3 AND (j.status='pending' OR (j.status='running' AND j.lease_until<now())) AND t.revoked_at IS NULL AND t.expires_at>now() AND NOT p.disabled AND m.role='owner' AND 'workspace_manage'=ANY(t.scopes) AND t.table_ids IS NULL AND t.workspace_id=j.workspace_id AND t.principal_id=j.actor_id
 AND (t.schedule_table IS NULL OR EXISTS (
 SELECT 1 FROM metadata.sync_runs r JOIN metadata.mirrors x USING(table_id)
 WHERE r.agent_job_id=j.id AND r.scheduled AND r.state='extracting' AND r.token_id=t.id
 AND x.table_id=t.schedule_table AND x.token_id=t.id AND x.source_id=j.source_id
 AND ((x.enabled AND r.pair_run_id IS NULL) OR EXISTS (
 SELECT FROM metadata.pair_runs b JOIN metadata.mirror_pairs q ON q.id=b.pair_id
 WHERE b.id=r.pair_run_id AND b.due_at IS NOT NULL AND q.id=x.pair_id
 AND q.version=b.pair_version AND q.interval_minutes IS NOT NULL))
 AND r.definition_version=x.version)) ORDER BY j.created_at,j.id FOR UPDATE OF j SKIP LOCKED LIMIT 1").bind(ids).fetch_optional(&mut *tx).await?;
    let task = if let Some(r) = row {
        let id = r.get::<Uuid, _>("id");
        let lease = Uuid::new_v4();
        sqlx::query("UPDATE metadata.agent_jobs SET status='running',lease_token=$1,lease_until=now()+interval '20 seconds',attempts=attempts+1 WHERE id=$2").bind(lease).bind(id).execute(&mut *tx).await?;
        let source = r.get::<Uuid, _>("source_id");
        let target = sources
            .iter()
            .find(|s| s.get::<Uuid, _>("id") == source)
            .ok_or(ServiceError::Unavailable)?;
        Some(Task {
            protocol_version: PROTOCOL_VERSION,
            id,
            lease_token: lease,
            connector: connector(target)?,
            local_source: target.get("local_name"),
            target_digest: target.get("target_digest"),
            operation: serde_json::from_value(r.get("operation"))
                .map_err(|_| ServiceError::Unavailable)?,
        })
    } else {
        None
    };
    let comparison = destinations::exchange(&mut tx, agent, input.comparison).await?;
    tx.commit().await?;
    Ok(PollResponse {
        pair_snapshot: (!paired.is_empty()).then(|| pair_snapshot::Agreement {
            version: 1,
            connectors: paired.iter().map(|c| (*c).to_owned()).collect(),
        }),
        snapshot: None,
        transfer: offered.map(transfer::negotiate),
        comparison,
        task,
        rejected_aliases,
    })
}
pub async fn complete(
    pool: &PgPool,
    cert: &CertificateIdentity,
    input: Completion,
) -> Result<(), ServiceError> {
    if input.protocol_version != PROTOCOL_VERSION {
        return Err(ServiceError::InvalidInput);
    }
    let json = serde_json::to_value(&input.output).map_err(|_| ServiceError::InvalidInput)?;
    if serde_json::to_vec(&json)
        .map_err(|_| ServiceError::InvalidInput)?
        .len()
        > MAX_RESULT_BYTES
    {
        return Err(ServiceError::InvalidInput);
    }
    let (mut tx, agent) = transport(pool, cert).await?;
    let binding=sqlx::query("SELECT s.id,s.connector FROM metadata.sources s JOIN metadata.agent_jobs j ON j.source_id=s.id WHERE j.id=$1 AND s.agent_id=$2 AND s.enabled FOR SHARE OF s").bind(input.id).bind(agent).fetch_optional(&mut *tx).await?.ok_or(ServiceError::NotFound)?;
    let source: Uuid = binding.try_get("id")?;
    let row=sqlx::query("SELECT operation,result,status,lease_token FROM metadata.agent_jobs WHERE id=$1 AND source_id=$2 AND lease_token=$3 AND expires_at>now() AND (status='complete' OR (status='running' AND lease_until>clock_timestamp())) FOR UPDATE").bind(input.id).bind(source).bind(input.lease_token).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Conflict)?;
    let operation: Operation =
        serde_json::from_value(row.get("operation")).map_err(|_| ServiceError::Unavailable)?;
    let valid = valid_for(connector(&binding)?, &operation, &input.output);
    if !valid {
        return Err(ServiceError::InvalidInput);
    }
    if row.get::<String, _>("status") == "complete" {
        if row.get::<Option<serde_json::Value>, _>("result").as_ref() != Some(&json) {
            return Err(ServiceError::Conflict);
        }
    } else {
        sqlx::query("UPDATE metadata.agent_jobs SET result=$1,status='complete' WHERE id=$2")
            .bind(json)
            .bind(input.id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
fn valid_output(operation: &Operation, output: &Output) -> bool {
    valid_for(Connector::Postgresql, operation, output)
}
pub fn valid_for(driver: Connector, operation: &Operation, output: &Output) -> bool {
    match (operation, output) {
        (
            Operation::Snapshot { table, .. } | Operation::Incremental { table, .. },
            Output::Snapshot {
                schema,
                rows,
                unchanged,
                source_snapshot,
                captured_at,
            },
        ) => {
            let pk = schema
                .columns
                .iter()
                .filter(|c| c.primary_key)
                .collect::<Vec<_>>();
            if operation
                .columns()
                .is_some_and(|cols| cols != schema.columns)
                || !schema.readable
                || schema.table != *table
                || pk.len() != 1
                || pk[0].nullable
                || !match driver {
                    Connector::Postgresql => {
                        matches!(pk[0].data_type.as_str(), "uuid" | "int2" | "int4" | "int8")
                    }
                    _ => pk[0].data_type == "int8",
                }
                || source_snapshot.is_empty()
                || source_snapshot.len() > 4096
                || chrono::DateTime::parse_from_rfc3339(captured_at).is_err()
            {
                return false;
            }
            match (operation, unchanged) {
                (Operation::Snapshot { .. }, None) => {}
                (Operation::Incremental { known, .. }, Some(ids)) => {
                    if ids.len() + rows.len() > MAX_SNAPSHOT_ROWS
                        || !ids.windows(2).all(|w| w[0] < w[1])
                        || ids.iter().any(|id| !known.contains_key(id))
                        || rows.iter().any(|r| {
                            r.get(&pk[0].name)
                                .and_then(Option::as_deref)
                                .and_then(|v| source_key(&pk[0].data_type, v))
                                .is_none_or(|id| ids.binary_search(&id).is_ok())
                        })
                    {
                        return false;
                    }
                }
                _ => return false,
            }
            if !valid_for(
                driver,
                &Operation::Discover,
                &Output::Discovery {
                    tables: vec![schema.clone()],
                    next_table: None,
                },
            ) {
                return false;
            }
            if rows.iter().any(|r| {
                r.get(&pk[0].name)
                    .and_then(Option::as_deref)
                    .and_then(|v| source_key(&pk[0].data_type, v))
                    .is_none()
                    || r.len() != schema.columns.len()
                    || schema.columns.iter().any(|c| !r.contains_key(&c.name))
            }) {
                return false;
            }
            valid_for(
                driver,
                &Operation::Read {
                    columns: None,
                    table: table.clone(),
                    after: None,
                    limit: MAX_SNAPSHOT_ROWS as u32,
                },
                &Output::Records {
                    table: table.clone(),
                    primary_key: pk[0].name.clone(),
                    rows: rows.clone(),
                    next_cursor: None,
                },
            )
        }
        (
            Operation::Relationships { tables: requested },
            Output::Relationships {
                tables,
                foreign_keys,
            },
        ) => {
            operation.valid()
                && tables.iter().map(|t| &t.table).eq(requested)
                && foreign_keys.len() <= 100
                && foreign_keys.windows(2).all(|w| w[0] < w[1])
                && foreign_keys.iter().all(|k| k.matches(tables))
                && valid_for(
                    driver,
                    &Operation::Discover,
                    &Output::Discovery {
                        tables: tables.clone(),
                        next_table: None,
                    },
                )
        }
        (_, Output::Error { .. }) => true,
        (
            Operation::Discover | Operation::DiscoverMore { .. },
            Output::Discovery { tables, next_table },
        ) => {
            if let Operation::DiscoverMore { after } = operation
                && tables.iter().any(|t| &t.table <= after)
            {
                return false;
            }
            if let Some(cursor) = next_table
                && (!valid_table(cursor)
                    || tables.last().is_none_or(|t| &t.table != cursor)
                    || !tables.windows(2).all(|w| w[0].table < w[1].table))
            {
                return false;
            }
            let mut names = std::collections::BTreeSet::new();
            tables.len() <= 100
                && tables.iter().all(|t| {
                    let mut fields = std::collections::BTreeSet::new();
                    valid_table(&t.table)
                        && names.insert((&t.table.schema, &t.table.table))
                        && t.columns.len() <= 100
                        && t.unsupported_columns.len() <= t.columns.len()
                        && t.unsupported_columns.iter().all(|name| {
                            !t.readable
                                && t.columns.iter().any(|c| !c.primary_key && c.name == *name)
                        })
                        && t.columns.iter().all(|c| {
                            !c.name.is_empty()
                                && c.name.len() <= 63
                                && c.data_type.len() <= 120
                                && fields.insert(&c.name)
                        })
                })
        }
        (
            Operation::Read {
                table,
                limit,
                after,
                columns,
            },
            Output::Records {
                table: actual,
                primary_key,
                rows,
                next_cursor,
            },
        ) => {
            if let Some(selected) = columns
                && (!selected
                    .iter()
                    .any(|c| c.primary_key && c.name == *primary_key)
                    || rows.iter().any(|row| {
                        row.len() != selected.len()
                            || selected.iter().any(|c| !row.contains_key(&c.name))
                    }))
            {
                return false;
            }
            if table != actual
                || rows.len() > *limit as usize
                || primary_key.is_empty()
                || primary_key.len() > 63
            {
                return false;
            }
            // Read pages carry the key name only. Require one canonical key format for the whole page.
            let uuid_key = driver == Connector::Postgresql
                && rows
                    .first()
                    .and_then(|row| row.get(primary_key))
                    .and_then(Option::as_deref)
                    .is_some_and(|v| source_key("uuid", v).is_some());
            if !rows.is_empty() && !uuid_key && after.is_some_and(|id| integer_after(id).is_none())
            {
                return false;
            }
            let mut previous = *after;
            let mut keys = None;
            for row in rows {
                if row.len() > 100
                    || row.iter().any(|(k, v)| {
                        k.is_empty() || k.len() > 63 || v.as_ref().is_some_and(|v| v.len() > 4096)
                    })
                {
                    return false;
                }
                let columns = row.keys().collect::<Vec<_>>();
                if let Some(keys) = &keys {
                    if keys != &columns {
                        return false;
                    }
                } else {
                    keys = Some(columns);
                }
                let Some(id) = row
                    .get(primary_key)
                    .and_then(|v| v.as_ref())
                    .and_then(|v| source_key(if uuid_key { "uuid" } else { "int8" }, v))
                else {
                    return false;
                };
                if previous.is_some_and(|p| id <= p) {
                    return false;
                }
                previous = Some(id);
            }
            next_cursor.is_none()
                || (!rows.is_empty() && *next_cursor == previous && rows.len() == *limit as usize)
        }
        _ => false,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_wrong_result_shape_and_nonadvancing_cursor() {
        let table = TableRef {
            schema: "public".into(),
            table: "items".into(),
        };
        let id = Uuid::new_v4();
        let read = Operation::Read {
            columns: None,
            table: table.clone(),
            after: Some(id),
            limit: 1,
        };
        let output = Output::Records {
            table,
            primary_key: "id".into(),
            rows: vec![std::collections::BTreeMap::from([(
                "id".into(),
                Some(id.to_string()),
            )])],
            next_cursor: Some(id),
        };
        assert!(!valid_output(&read, &output));
        assert!(!valid_output(&Operation::Discover, &output));
        assert!(valid_output(
            &read,
            &Output::Error {
                code: ConnectorError::SourceDenied
            }
        ));
    }
    #[test]
    fn postgres_pages_reject_mixed_and_nonadvancing_keys() {
        let table = TableRef {
            schema: "public".into(),
            table: "items".into(),
        };
        let valid = |keys: &[&str], after| {
            valid_output(
                &Operation::Read {
                    columns: None,
                    table: table.clone(),
                    after,
                    limit: 10,
                },
                &Output::Records {
                    table: table.clone(),
                    primary_key: "id".into(),
                    rows: keys
                        .iter()
                        .map(|v| [("id".into(), Some((*v).to_owned()))].into())
                        .collect(),
                    next_cursor: None,
                },
            )
        };
        assert!(valid(&["-5", "2", "10"], integer_key("-9")));
        assert!(!valid(&["2", "10"], integer_key("2")));
        assert!(!valid(&["10", "2"], None));
        assert!(!valid(&["1", "ffffffff-ffff-ffff-ffff-ffffffffffff"], None));
        assert!(!valid(&["1"], Some(Uuid::nil())));
    }

    #[test]
    fn fingerprints_are_exact_sha256() {
        assert!(fingerprint(&hash(b"cert")));
        assert!(!fingerprint(&"A".repeat(64)));
        assert!(!fingerprint(""));
    }

    #[test]
    fn incremental_manifest_is_bound_to_checkpoint() {
        let table = TableRef {
            schema: "main".into(),
            table: "sample".into(),
        };
        let key = integer_key("1").unwrap();
        let op = Operation::Incremental {
            columns: None,
            table: table.clone(),
            known: [(key, "a".repeat(64))].into(),
        };
        let result = |ids: Vec<Uuid>, rows| Output::Snapshot {
            schema: DiscoveredTable {
                unsupported_columns: vec![],
                table: table.clone(),
                readable: true,
                columns: vec![Column {
                    name: "id".into(),
                    data_type: "int8".into(),
                    nullable: false,
                    primary_key: true,
                }],
            },
            rows,
            unchanged: Some(ids),
            source_snapshot: "sample".into(),
            captured_at: "2026-12-01T00:00:00Z".into(),
        };
        let valid = |out| valid_for(Connector::Sqlite, &op, &out);
        assert!(valid(result(vec![key], vec![])));
        assert!(!valid(result(vec![key, key], vec![])));
        assert!(!valid(result(vec![Uuid::nil()], vec![])));
        assert!(!valid(result(
            vec![key],
            vec![[("id".into(), Some("1".into()))].into()]
        )));
    }
}
