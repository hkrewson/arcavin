use super::*;
use chrono::{DateTime, Utc};

#[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ReviewAction {
    Approve,
    Reject,
    Revoke,
}

#[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ReviewState {
    Approved,
    Rejected,
    Revoked,
    Invalidated,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ReviewRequest {
    pub request_id: Uuid,
    pub preview_id: Uuid,
    pub digest: String,
    pub action: ReviewAction,
}

#[derive(Default, Serialize, Deserialize, ToSchema)]
pub struct ReviewCounts {
    inserts: i32,
    updates: i32,
    skips: i32,
    conflicts: i32,
}

#[derive(Serialize, Deserialize, ToSchema)]
pub struct ReviewEntry {
    preview_id: Uuid,
    mapping_version: i64,
    digest: String,
    decision: ReviewState,
    principal_id: Uuid,
    actor_name: String,
    decided_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
    counts: ReviewCounts,
}
#[derive(Serialize, ToSchema)]
pub struct ReviewHistory {
    pub preview_id: Option<Uuid>,
    pub entries: Vec<ReviewEntry>,
}

fn entry(row: &sqlx::postgres::PgRow) -> Result<ReviewEntry, ServiceError> {
    Ok(ReviewEntry {
        preview_id: row.try_get("preview_id")?,
        mapping_version: row.try_get("mapping_version")?,
        digest: row.try_get("digest")?,
        decision: decision(row)?,
        principal_id: row.try_get("principal_id")?,
        actor_name: row.try_get("actor_name")?,
        decided_at: row.try_get("decided_at")?,
        expires_at: row.try_get("expires_at")?,
        counts: row.try_get::<Json<ReviewCounts>, _>("counts")?.0,
    })
}
fn decision(row: &sqlx::postgres::PgRow) -> Result<ReviewState, ServiceError> {
    match row.try_get::<&str, _>("decision")? {
        "approved" => Ok(ReviewState::Approved),
        "rejected" => Ok(ReviewState::Rejected),
        "revoked" => Ok(ReviewState::Revoked),
        _ => Err(ServiceError::Unavailable),
    }
}

// A historical approval alone never establishes current authorization.
pub(super) async fn state(
    tx: &mut Transaction<'_, Postgres>,
    viewer: &Actor,
    preview: Uuid,
    digest: &str,
) -> Result<Option<ReviewState>, ServiceError> {
    let Some(row)=sqlx::query("SELECT decision,principal_id,token_id,digest FROM metadata.publish_reviews WHERE preview_id=$1 ORDER BY sequence DESC LIMIT 1").bind(preview).fetch_optional(&mut **tx).await? else{return Ok(None)};
    let status = decision(&row)?;
    if status != ReviewState::Approved {
        return Ok(Some(status));
    }
    let token = Actor {
        token_id: TokenId(row.try_get("token_id")?),
        ..viewer.clone()
    };
    let valid = match arcavin_metadata::locked_actor(tx, &token).await {
        Ok(owner) => {
            owner.principal_id.0 == row.try_get::<Uuid, _>("principal_id")?
                && authorize(&owner, viewer.workspace_id).is_ok()
        }
        Err(ServiceError::Unauthenticated) => false,
        Err(e) => return Err(e),
    };
    Ok(Some(
        if valid && digest == row.try_get::<&str, _>("digest")? {
            status
        } else {
            ReviewState::Invalidated
        },
    ))
}

pub async fn review_history(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
) -> Result<ReviewHistory, ServiceError> {
    let mut tx = pool.begin().await?;
    authorize(&arcavin_metadata::locked_actor(&mut tx, a).await?, ws)?;
    let preview_id=sqlx::query_scalar::<_,Option<Uuid>>("SELECT p.id FROM metadata.destinations d LEFT JOIN metadata.publish_previews p ON p.destination_id=d.id
 AND p.created_at>now()-interval '10 minutes' AND p.compared_at IS NOT NULL
 AND NOT EXISTS(SELECT FROM metadata.publish_controls c WHERE c.workspace_id=d.workspace_id AND c.relation_digest=d.offer->>'relation_digest' AND c.changed_at>=p.created_at)
 WHERE d.workspace_id=$1 AND d.id=$2").bind(ws.0).bind(id).fetch_optional(&mut *tx).await?.ok_or(ServiceError::NotFound)?;
    let rows=sqlx::query("SELECT * FROM metadata.publish_reviews WHERE destination_id=$1 ORDER BY sequence DESC LIMIT 50").bind(id).fetch_all(&mut *tx).await?;
    Ok(ReviewHistory {
        preview_id,
        entries: rows.iter().map(entry).collect::<Result<_, _>>()?,
    })
}

pub async fn review_plan(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: ReviewRequest,
) -> Result<ReviewEntry, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "publish.review",
        &(ws, id, &input),
    )
    .await?;
    authorize(&cmd.actor, ws)?;
    if let Some(entry) = cmd.replay().await? {
        return Ok(entry);
    }
    // Serialize replacement, policy changes and competing decisions before reading the ticket.
    sqlx::query("SELECT id FROM metadata.destinations WHERE id=$1 AND workspace_id=$2 FOR UPDATE")
        .bind(id)
        .bind(ws.0)
        .fetch_optional(&mut *cmd.tx)
        .await?
        .ok_or(ServiceError::NotFound)?;
    let plan = read_plan(&mut cmd.tx, &cmd.actor, ws, id, input.preview_id).await?;
    if plan.digest.as_ref() != Some(&input.digest) {
        return Err(ServiceError::Conflict);
    }
    if sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT FROM metadata.publish_deliveries WHERE preview_id=$1 AND issued_at IS NOT NULL)").bind(plan.id).fetch_one(&mut *cmd.tx).await?{return Err(ServiceError::Conflict)}
    let mut counts = ReviewCounts::default();
    for row in plan.rows.ok_or(ServiceError::Conflict)? {
        match row.action {
            Disposition::Insert => counts.inserts += 1,
            Disposition::Update => counts.updates += 1,
            Disposition::Skip => counts.skips += 1,
            Disposition::Conflict => counts.conflicts += 1,
        }
    }
    let status = match (input.action, plan.decision) {
        (ReviewAction::Approve, None)
            if counts.conflicts == 0 && counts.inserts + counts.updates > 0 =>
        {
            "approved"
        }
        (ReviewAction::Reject, None) => "rejected",
        (ReviewAction::Revoke, Some(ReviewState::Approved)) => "revoked",
        _ => return Err(ServiceError::Conflict),
    };
    let row=sqlx::query("INSERT INTO metadata.publish_reviews(destination_id,mapping_version,preview_id,digest,decision,principal_id,token_id,actor_name,expires_at,counts)
 SELECT $1,$2,$3,$4,$5,id,$7,display_name,$8,$9 FROM metadata.principals WHERE id=$6 AND clock_timestamp()<$8
 ON CONFLICT DO NOTHING RETURNING *")
 .bind(id).bind(plan.version).bind(plan.id).bind(&input.digest).bind(status).bind(cmd.actor.principal_id.0).bind(cmd.actor.token_id.0).bind(plan.expires_at).bind(Json(&counts)).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
    cmd.finish(entry(&row)?,"destination.review",id,json!({"preview_id":plan.id,"version":plan.version,"digest":input.digest,"decision":status,"counts":counts})).await
}
