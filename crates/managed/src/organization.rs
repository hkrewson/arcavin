use crate::*;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct MoveTable {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub dataset_id: DatasetId,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct FavoriteTable {
    pub request_id: Uuid,
    pub favorite: bool,
}

pub async fn rename_dataset(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: DatasetId,
    input: Rename,
) -> Result<DatasetView, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "dataset.rename",
        &(ws, id, &input),
    )
    .await?;
    arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceManage)?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let name = validate_name(&input.name)?;
    let (version,description): (i64,String) = sqlx::query_as(
        "SELECT version,description FROM metadata.datasets WHERE workspace_id=$1 AND id=$2 FOR UPDATE",
    )
    .bind(ws.0)
    .bind(id.0)
    .fetch_optional(&mut *cmd.tx)
    .await?
    .ok_or(ServiceError::NotFound)?;
    if version != input.expected_version {
        return Err(ServiceError::Conflict);
    }
    sqlx::query("UPDATE metadata.datasets SET name=$1,version=version+1 WHERE id=$2")
        .bind(&name)
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    cmd.finish(
        DatasetView {
            description: Some(description),
            id,
            name,
            version: version + 1,
        },
        "dataset.renamed",
        id.0,
        serde_json::json!({}),
    )
    .await
}

pub async fn move_table(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: MoveTable,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "table.move",
        &(ws, id, &input),
    )
    .await?;
    arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceManage)?;
    let mut table =
        catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    if table.version != input.expected_version {
        return Err(ServiceError::Conflict);
    }
    if table.dataset_id == input.dataset_id {
        return Err(ServiceError::InvalidInput);
    }
    sqlx::query("SELECT id FROM metadata.datasets WHERE workspace_id=$1 AND id=$2 AND NOT archived FOR SHARE")
        .bind(ws.0)
        .bind(input.dataset_id.0)
        .fetch_optional(&mut *cmd.tx)
        .await?
        .ok_or(ServiceError::NotFound)?;
    // The catalog row lock serializes this check with formula edits. Never rebind by name.
    let dependent:bool=sqlx::query_scalar("SELECT EXISTS(
 SELECT FROM metadata.catalog_fields f JOIN metadata.formula_variable_dependencies d ON d.field_id=f.id
 JOIN metadata.variables v ON v.id=d.variable_id WHERE f.table_id=$1 AND v.scope='dataset')")
 .bind(id.0).fetch_one(&mut *cmd.tx).await?;
    if dependent {
        return Err(ServiceError::Conflict);
    }
    let previous = table.dataset_id;
    table.dataset_id = input.dataset_id;
    table.version += 1;
    sqlx::query("UPDATE metadata.catalog_tables SET dataset_id=$1,version=version+1 WHERE id=$2")
        .bind(table.dataset_id.0)
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    cmd.finish(table,"table.moved",id.0,serde_json::json!({"table_id":id,"previous_dataset":previous,"dataset_id":input.dataset_id})).await
}

pub async fn favorite_table(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: FavoriteTable,
) -> Result<bool, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "favorite.set",
        &(ws, id, &input),
    )
    .await?;
    arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceRead)?;
    catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableRead).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let query = if input.favorite {
        "INSERT INTO metadata.table_favorites(workspace_id,principal_id,table_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
    } else {
        "DELETE FROM metadata.table_favorites WHERE workspace_id=$1 AND principal_id=$2 AND table_id=$3"
    };
    sqlx::query(query)
        .bind(ws.0)
        .bind(cmd.actor.principal_id.0)
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    cmd.finish(
        input.favorite,
        "favorite.changed",
        id.0,
        serde_json::json!({"favorite":input.favorite}),
    )
    .await
}
