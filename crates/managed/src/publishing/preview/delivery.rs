//! Single-use manual pilot. Reconstruct from live authorization at dispatch.
//! Persist identifiers and outcomes only, never an executable write payload.
mod recovery;
use super::*;
use arcavin_agent_protocol::{PilotPoll, PilotTask};
use arcavin_agents::CertificateIdentity;
use chrono::{DateTime, Utc};
pub use recovery::*;
use sqlx::postgres::PgRow;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PublishRequest {
    pub request_id: Uuid,
    pub preview_id: Uuid,
    pub digest: String,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct Delivery {
    resolution: Option<String>,
    checked_at: Option<DateTime<Utc>>,
    recoverable: bool,
    deadline: DateTime<Utc>,
    preview_id: Uuid,
    state: String,
    created_at: DateTime<Utc>,
    finished_at: Option<DateTime<Utc>>,
}
fn delivery(row: &PgRow) -> Result<Delivery, ServiceError> {
    Ok(Delivery {
        resolution: row.try_get("resolution")?,
        checked_at: row.try_get("checked_at")?,
        recoverable: row
            .try_get::<Option<serde_json::Value>, _>("evidence")?
            .is_some(),
        deadline: row.try_get("deadline")?,
        preview_id: row.try_get("preview_id")?,
        state: row.try_get("state")?,
        created_at: row.try_get("created_at")?,
        finished_at: row.try_get("finished_at")?,
    })
}
pub async fn deliveries(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
) -> Result<Vec<Delivery>, ServiceError> {
    let mut tx = pool.begin().await?;
    authorize(&arcavin_metadata::locked_actor(&mut tx, a).await?, ws)?;
    let rows=sqlx::query("SELECT * FROM metadata.publish_deliveries WHERE workspace_id=$1 AND destination_id=$2 ORDER BY created_at DESC LIMIT 50").bind(ws.0).bind(id).fetch_all(&mut *tx).await?;
    rows.iter().map(delivery).collect()
}
async fn approved(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    preview: Uuid,
    digest: &str,
) -> Result<Preview, ServiceError> {
    authorize(actor, ws)?;
    let plan = read_plan(tx, actor, ws, id, preview).await?;
    if plan.decision != Some(ReviewState::Approved)
        || plan.digest.as_deref() != Some(digest)
        || plan.expires_at <= Utc::now()
    {
        return Err(ServiceError::Conflict);
    }
    Ok(plan)
}
pub async fn publish_plan(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: PublishRequest,
) -> Result<Delivery, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "publish.execute",
        &(ws, id, &input),
    )
    .await?;
    authorize(&cmd.actor, ws)?;
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    let offer = sqlx::query_scalar::<_, Json<DestinationOffer>>(
        "SELECT offer FROM metadata.destinations WHERE id=$1 AND workspace_id=$2 FOR UPDATE",
    )
    .bind(id)
    .bind(ws.0)
    .fetch_optional(&mut *cmd.tx)
    .await?
    .ok_or(ServiceError::NotFound)?
    .0;
    if !offer.pilot {
        return Err(ServiceError::Forbidden);
    }
    recovery::require_running(
        &mut cmd.tx,
        ws,
        offer
            .relation_digest
            .as_deref()
            .ok_or(ServiceError::Conflict)?,
        input.preview_id,
    )
    .await?;
    let plan = approved(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        id,
        input.preview_id,
        &input.digest,
    )
    .await?;
    let row=sqlx::query("INSERT INTO metadata.publish_deliveries(preview_id,destination_id,workspace_id,relation_digest,principal_id,token_id,digest,dispatch_token,state,deadline)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,'queued',least($9,clock_timestamp()+interval '45 seconds'))
 ON CONFLICT DO NOTHING RETURNING *").bind(plan.id).bind(id).bind(ws.0).bind(offer.relation_digest.ok_or(ServiceError::Conflict)?).bind(cmd.actor.principal_id.0).bind(cmd.actor.token_id.0).bind(&input.digest).bind(Uuid::new_v4()).bind(plan.expires_at).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
    cmd.finish(
        delivery(&row)?,
        "destination.publish",
        id,
        json!({"preview_id":plan.id,"digest":input.digest,"state":"queued"}),
    )
    .await
}

async fn materialize(
    tx: &mut Transaction<'_, Postgres>,
    row: &PgRow,
) -> Result<PilotTask, ServiceError> {
    let actor = arcavin_metadata::locked_token_actor(tx, TokenId(row.try_get("token_id")?)).await?;
    let ws = WorkspaceId(row.try_get("workspace_id")?);
    let id = row.try_get("destination_id")?;
    let preview = row.try_get("preview_id")?;
    if actor.principal_id.0 != row.try_get::<Uuid, _>("principal_id")? {
        return Err(ServiceError::Forbidden);
    }
    recovery::require_running(tx, ws, row.try_get("relation_digest")?, preview).await?;
    let plan = approved(tx, &actor, ws, id, preview, row.try_get("digest")?).await?;
    let data=sqlx::query("SELECT p.request,p.result,m.definition FROM metadata.publish_previews p JOIN metadata.publish_mappings m ON m.destination_id=p.destination_id AND m.version=p.mapping_version AND m.active WHERE p.id=$1 FOR SHARE OF p").bind(preview).fetch_optional(&mut **tx).await?.ok_or(ServiceError::Conflict)?;
    let comparison = data.try_get::<Json<Comparison>, _>("request")?.0;
    let mapping = data.try_get::<Json<PublishMapping>, _>("definition")?.0;
    let before = data.try_get::<Json<Vec<Cells>>, _>("result")?.0;
    if !comparison.offer.pilot {
        return Err(ServiceError::Forbidden);
    }
    let mut patches = vec![];
    for proposal in plan.rows.ok_or(ServiceError::Conflict)? {
        if proposal.action == Disposition::Conflict
            || comparison.keys.get(patches.len()) != Some(&proposal.key)
        {
            return Err(ServiceError::Conflict);
        }
        let mut patch = vec![];
        for change in proposal.changes {
            let i = comparison
                .columns
                .iter()
                .position(|c| *c == change.column)
                .ok_or(ServiceError::Conflict)?;
            patch.push((i, change.after));
        }
        patches.push(patch);
    }
    let deadline = row.try_get::<DateTime<Utc>, _>("deadline")?.timestamp();
    if deadline <= Utc::now().timestamp() + 2 {
        return Err(ServiceError::Conflict);
    }
    Ok(PilotTask {
        token: row.try_get("dispatch_token")?,
        deadline,
        comparison,
        before,
        patches,
        insert: mapping.insert,
        update: mapping.update,
    })
}

async fn audit(tx: &mut Transaction<'_, Postgres>, row: &PgRow) -> Result<(), ServiceError> {
    arcavin_metadata::event_for(tx,WorkspaceId(row.try_get("workspace_id")?),PrincipalId(row.try_get("principal_id")?),Some(TokenId(row.try_get("token_id")?)),"destination.delivery",row.try_get("destination_id")?,json!({"preview_id":row.try_get::<Uuid,_>("preview_id")?,"state":row.try_get::<String,_>("state")?})).await
}
pub async fn exchange_pilot(
    pool: &PgPool,
    cert: &CertificateIdentity,
    poll: PilotPoll,
) -> Result<Option<PilotTask>, ServiceError> {
    let (mut tx, agent) = arcavin_agents::transport(pool, cert).await?;
    if let Some(receipt) = poll.receipt {
        let outcome =
            serde_json::to_value(receipt.outcome).map_err(|_| ServiceError::InvalidInput)?;
        if let Some(row)=sqlx::query("UPDATE metadata.publish_deliveries p SET state=$3,evidence=CASE WHEN $3 IN ('unknown','unverified') THEN p.evidence ELSE NULL END,finished_at=clock_timestamp() FROM metadata.destinations d WHERE d.id=p.destination_id AND d.agent_id=$1 AND p.dispatch_token=$2 AND p.state='issued' RETURNING p.*").bind(agent).bind(receipt.token).bind(outcome.as_str().ok_or(ServiceError::InvalidInput)?).fetch_optional(&mut *tx).await?{
 audit(&mut tx,&row).await?;
 }
    }
    let row=sqlx::query("SELECT p.* FROM metadata.publish_deliveries p JOIN metadata.destinations d ON d.id=p.destination_id WHERE d.agent_id=$1 AND p.state='queued' ORDER BY p.created_at LIMIT 1 FOR UPDATE OF d,p SKIP LOCKED").bind(agent).fetch_optional(&mut *tx).await?;
    let task = if let Some(row) = row {
        let task = match materialize(&mut tx, &row).await {
            Ok(task) => Some(task),
            Err(
                ServiceError::Conflict
                | ServiceError::InvalidInput
                | ServiceError::Unauthenticated
                | ServiceError::Forbidden
                | ServiceError::NotFound,
            ) => None,
            Err(e) => return Err(e),
        };
        let evidence = task.as_ref().map(recovery::evidence).transpose()?;
        let updated=sqlx::query("UPDATE metadata.publish_deliveries SET evidence=$3,state=CASE WHEN $2 THEN 'issued' ELSE 'cancelled' END,issued_at=CASE WHEN $2 THEN clock_timestamp() END,finished_at=CASE WHEN NOT $2 THEN clock_timestamp() END WHERE preview_id=$1 RETURNING *").bind(row.try_get::<Uuid,_>("preview_id")?).bind(task.is_some()).bind(evidence).fetch_one(&mut *tx).await?;
        audit(&mut tx, &updated).await?;
        task
    } else {
        None
    };
    tx.commit().await?;
    Ok(task)
}
pub async fn expire_deliveries(pool: &PgPool) -> Result<(), ServiceError> {
    let mut tx = pool.begin().await?;
    let rows=sqlx::query("UPDATE metadata.publish_deliveries SET state=CASE WHEN state='queued' THEN 'cancelled' ELSE 'unknown' END,finished_at=clock_timestamp()
 WHERE (state='queued' AND deadline<now()) OR (state='issued' AND deadline<now()-interval '30 seconds') RETURNING *").fetch_all(&mut *tx).await?;
    recovery::expire(&mut tx).await?;
    for row in rows {
        audit(&mut tx, &row).await?
    }
    tx.commit().await?;
    Ok(())
}
