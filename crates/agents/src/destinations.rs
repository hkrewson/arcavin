//! Destination advertisements, grants and read-only comparisons.
use super::*;
use std::collections::BTreeMap;

#[derive(Serialize, ToSchema)]
pub struct DestinationView {
    id: Uuid,
    agent_id: Uuid,
    agent_name: String,
    online: bool,
    advertised: bool,
    offer: DestinationOffer,
    allow_insert: bool,
    allow_update: bool,
    version: i64,
}
#[derive(Deserialize, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SetDestination {
    expected_version: i64,
    allow_insert: bool,
    allow_update: bool,
}

pub(super) async fn reconcile(
    tx: &mut Transaction<'_, Postgres>,
    agent: Uuid,
    offers: &[DestinationOffer],
) -> Result<(), ServiceError> {
    let mut pending = BTreeMap::new();
    if offers.len() > 16
        || offers
            .iter()
            .any(|o| !o.valid() || pending.insert(&o.alias, o).is_some())
    {
        return Err(ServiceError::InvalidInput);
    }
    let rows=sqlx::query("SELECT id,alias,offer,advertised FROM metadata.destinations WHERE agent_id=$1 ORDER BY id FOR UPDATE")
 .bind(agent).fetch_all(&mut **tx).await?;
    let capacity = 64usize.saturating_sub(rows.len());
    for row in rows {
        let alias: String = row.try_get("alias")?;
        let next = pending.remove(&alias);
        let prior = row
            .try_get::<sqlx::types::Json<DestinationOffer>, _>("offer")?
            .0;
        if row.try_get::<bool, _>("advertised")? == next.is_some()
            && next.is_none_or(|o| *o == prior)
        {
            continue;
        }
        let id: Uuid = row.try_get("id")?;
        sqlx::query("UPDATE metadata.destinations SET advertised=$2,offer=$3,allow_insert=false,allow_update=false,version=version+1 WHERE id=$1")
 .bind(id).bind(next.is_some()).bind(sqlx::types::Json(next.unwrap_or(&prior))).execute(&mut **tx).await?;
        audit(
            tx,
            agent,
            id,
            if next.is_some() { "changed" } else { "missing" },
        )
        .await?;
    }
    for o in pending.values().take(capacity) {
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO metadata.destinations(id,agent_id,workspace_id,alias,offer) SELECT $1,id,workspace_id,$3,$4 FROM metadata.agents WHERE id=$2")
 .bind(id).bind(agent).bind(&o.alias).bind(sqlx::types::Json(o)).execute(&mut **tx).await?;
        audit(tx, agent, id, "registered").await?;
    }
    Ok(())
}
async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    agent: Uuid,
    id: Uuid,
    state: &str,
) -> Result<(), ServiceError> {
    sqlx::query("WITH logged AS (INSERT INTO metadata.audit_events(id,workspace_id,event_type,resource_id,data)
 SELECT gen_random_uuid(),workspace_id,'destination.inventory',$1,$3 FROM metadata.agents WHERE id=$2
 RETURNING id,workspace_id,event_type,resource_id,data)
 INSERT INTO metadata.outbox(id,workspace_id,event_type,resource_id,data) SELECT * FROM logged")
 .bind(id).bind(agent).bind(serde_json::json!({"agent_id":agent,"state":state})).execute(&mut **tx).await?;
    Ok(())
}
fn access(a: &Actor) -> Result<(), ServiceError> {
    if !Action::ALL.iter().all(|s| a.scopes.contains(s)) {
        return Err(ServiceError::Forbidden);
    }
    Ok(())
}
pub async fn list_destinations(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
) -> Result<Vec<DestinationView>, ServiceError> {
    let (mut tx, a) = owner(pool, actor, ws).await?;
    access(&a)?;
    let rows=sqlx::query("SELECT d.*,a.name,COALESCE(a.last_seen_at>now()-interval '60 seconds' AND a.revoked_at IS NULL AND a.enrolled_at IS NOT NULL,false) online
 FROM metadata.destinations d JOIN metadata.agents a ON a.id=d.agent_id WHERE d.workspace_id=$1 ORDER BY a.name,d.alias")
 .bind(ws.0).fetch_all(&mut *tx).await?;
    rows.into_iter()
        .map(|r| {
            Ok(DestinationView {
                id: r.try_get("id")?,
                agent_id: r.try_get("agent_id")?,
                agent_name: r.try_get("name")?,
                online: r.try_get("online")?,
                advertised: r.try_get("advertised")?,
                offer: r
                    .try_get::<sqlx::types::Json<DestinationOffer>, _>("offer")?
                    .0,
                allow_insert: r.try_get("allow_insert")?,
                allow_update: r.try_get("allow_update")?,
                version: r.try_get("version")?,
            })
        })
        .collect()
}
pub async fn set_destination(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: SetDestination,
) -> Result<(), ServiceError> {
    let (mut tx, a) = owner(pool, actor, ws).await?;
    access(&a)?;
    let online:bool=sqlx::query_scalar("SELECT COALESCE(a.last_seen_at>now()-interval '60 seconds' AND a.revoked_at IS NULL AND a.enrolled_at IS NOT NULL,false)
 FROM metadata.agents a JOIN metadata.destinations d ON d.agent_id=a.id WHERE d.workspace_id=$1 AND d.id=$2 FOR SHARE OF a")
 .bind(ws.0).bind(id).fetch_optional(&mut *tx).await?.ok_or(ServiceError::NotFound)?;
    let row = sqlx::query(
        "SELECT * FROM metadata.destinations WHERE id=$1 AND workspace_id=$2 FOR UPDATE",
    )
    .bind(id)
    .bind(ws.0)
    .fetch_one(&mut *tx)
    .await?;
    let offer = row
        .try_get::<sqlx::types::Json<DestinationOffer>, _>("offer")?
        .0;
    if input.expected_version != row.try_get::<i64, _>("version")? {
        return Err(ServiceError::Conflict);
    }
    if (input.allow_insert || input.allow_update)
        && (!online
            || !row.try_get::<bool, _>("advertised")?
            || !offer.verified
            || (input.allow_insert && !offer.insert)
            || (input.allow_update && !offer.update))
    {
        return Err(ServiceError::Forbidden);
    }
    sqlx::query("UPDATE metadata.destinations SET allow_insert=$2,allow_update=$3,version=version+1 WHERE id=$1")
 .bind(id).bind(input.allow_insert).bind(input.allow_update).execute(&mut *tx).await?;
    arcavin_metadata::event(
        &mut tx,
        &a,
        "destination.permissions",
        id,
        serde_json::json!({"policy":input,"target_digest":offer.target_digest}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

// The transport already holds the authenticated agent lock. Rotate the token
// on redelivery so a late reply cannot replace a newer observation.
pub(super) async fn exchange(
    tx: &mut Transaction<'_, Postgres>,
    agent: Uuid,
    reply: Option<ComparisonReply>,
) -> Result<Option<ComparisonTask>, ServiceError> {
    if let Some(reply) = reply {
        let rows = serde_json::to_value(reply.rows).map_err(|_| ServiceError::InvalidInput)?;
        if rows.to_string().len() > 65536 {
            return Err(ServiceError::InvalidInput);
        }
        sqlx::query(
            "UPDATE metadata.publish_previews p SET result=$3,compared_at=clock_timestamp()
 FROM metadata.destinations d WHERE p.destination_id=d.id AND d.agent_id=$1 AND p.token=$2
 AND p.result IS NULL AND p.leased_until>now() AND d.version=p.destination_version",
        )
        .bind(agent)
        .bind(reply.token)
        .bind(rows)
        .execute(&mut **tx)
        .await?;
    }
    let job=sqlx::query("UPDATE metadata.publish_previews SET token=$2,leased_until=now()+interval '30 seconds'
 WHERE id=(SELECT p.id FROM metadata.publish_previews p
 JOIN metadata.destinations d ON d.id=p.destination_id AND p.destination_version=d.version
 JOIN metadata.publish_mappings m ON m.destination_id=d.id AND m.active AND m.version=p.mapping_version
 WHERE d.agent_id=$1 AND d.advertised AND (d.allow_insert OR d.allow_update)
 AND p.created_at>now()-interval '2 minutes' AND p.result IS NULL AND (p.leased_until IS NULL OR p.leased_until<now())
 ORDER BY p.created_at LIMIT 1 FOR UPDATE OF p SKIP LOCKED) RETURNING token,request")
 .bind(agent).bind(Uuid::new_v4()).fetch_optional(&mut **tx).await?;
    Ok(if let Some(row) = job {
        Some(ComparisonTask {
            token: row.try_get("token")?,
            input: row
                .try_get::<sqlx::types::Json<Comparison>, _>("request")?
                .0,
        })
    } else {
        None
    })
}
