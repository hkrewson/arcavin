use crate::*;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AddComment {
    pub request_id: Uuid,
    pub body: String,
}
#[derive(Serialize, ToSchema)]
pub struct RecordComment {
    pub id: Uuid,
    pub author: String,
    pub created_at: String,
    pub body: String,
}

async fn check(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    record: RecordId,
    action: Action,
) -> Result<(), ServiceError> {
    let table = catalog::load_table(tx, actor, ws, id, action).await?;
    if table.restricted {
        return Err(ServiceError::Forbidden);
    }
    let query = format!("SELECT id FROM {} WHERE id=$1 FOR KEY SHARE", physical(id));
    sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(record.0)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::NotFound)?;
    Ok(())
}
pub async fn record_comments(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    record: RecordId,
) -> Result<Vec<RecordComment>, ServiceError> {
    let mut tx = pool.begin().await?;
    let actor = arcavin_metadata::locked_actor(&mut tx, actor).await?;
    check(&mut tx, &actor, ws, id, record, Action::TableRead).await?;
    let rows=sqlx::query(r#"SELECT c.id,p.display_name,c.body,to_char(c.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created
 FROM metadata.record_comments c JOIN metadata.principals p ON p.id=c.actor_id
 WHERE c.workspace_id=$1 AND c.table_id=$2 AND c.record_id=$3 ORDER BY c.created_at DESC,c.id DESC LIMIT 100"#)
 .bind(ws.0).bind(id.0).bind(record.0).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    rows.into_iter()
        .map(|r| {
            Ok(RecordComment {
                id: r.try_get("id")?,
                author: r.try_get("display_name")?,
                body: r.try_get("body")?,
                created_at: r.try_get("created")?,
            })
        })
        .collect()
}
pub async fn add_comment(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    record: RecordId,
    input: AddComment,
) -> Result<Uuid, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "record.comment",
        &(ws, id, record, &input),
    )
    .await?;
    check(&mut cmd.tx, &cmd.actor, ws, id, record, Action::TableWrite).await?;
    let body = input.body.trim();
    if body.is_empty() || body.chars().count() > 4000 || body.contains('\0') {
        return Err(ServiceError::InvalidInput);
    }
    if let Some(result) = cmd.replay::<Uuid>().await? {
        return Ok(result);
    }
    let comment:Uuid=sqlx::query_scalar("INSERT INTO metadata.record_comments(workspace_id,table_id,record_id,actor_id,body) VALUES($1,$2,$3,$4,$5) RETURNING id")
 .bind(ws.0).bind(id.0).bind(record.0).bind(cmd.actor.principal_id.0).bind(body).fetch_one(&mut *cmd.tx).await?;
    cmd.finish(
        comment,
        "record.commented",
        record.0,
        serde_json::json!({"table_id":id,"comment_id":comment}),
    )
    .await
}
