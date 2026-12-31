use crate::*;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct GridColumn {
    pub field_id: FieldId,
    pub width: u16,
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
}
#[derive(Serialize, ToSchema)]
pub struct GridLayout {
    pub version: i64,
    pub columns: Vec<GridColumn>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveGridLayout {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub columns: Vec<GridColumn>,
}

async fn visible(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    kind: &str,
    target: Uuid,
) -> Result<(TableId, Option<Uuid>, HashSet<FieldId>), ServiceError> {
    arcavin_metadata::require(actor, ws, Action::WorkspaceRead)?;
    let (id, view) = match kind {
        "table" => (TableId(target), None),
        "view" => {
            let id = sqlx::query_scalar(
                "SELECT table_id FROM metadata.saved_views WHERE workspace_id=$1 AND id=$2",
            )
            .bind(ws.0)
            .bind(target)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(ServiceError::NotFound)?;
            (TableId(id), Some(target))
        }
        _ => return Err(ServiceError::InvalidInput),
    };
    let table = catalog::load_scoped(tx, actor, ws, id, Action::TableRead, view).await?;
    let mut ids: HashSet<_> = table.fields.iter().map(|f| f.id).collect();
    if let Some(view) = view {
        let (layout, _) = views::definition(tx, &table, view).await?;
        if layout.hidden.len() < ids.len() {
            ids.retain(|id| !layout.hidden.contains(&id.0));
        }
        if ids.is_empty() {
            return Err(ServiceError::Forbidden);
        }
    }
    Ok((id, view, ids))
}

pub async fn grid_layout(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    kind: &str,
    target: Uuid,
) -> Result<GridLayout, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let (id, view, ids) = visible(&mut tx, actor, ws, kind, target).await?;
    let row:Option<(i64,sqlx::types::Json<Vec<GridColumn>>)>=sqlx::query_as(
 "SELECT version,columns FROM metadata.grid_layouts WHERE workspace_id=$1 AND principal_id=$2 AND table_id=$3 AND view_id IS NOT DISTINCT FROM $4")
 .bind(ws.0).bind(actor.principal_id.0).bind(id.0).bind(view).fetch_optional(&mut *tx).await?;
    tx.commit().await?;
    let (version, sqlx::types::Json(mut columns)) = row.unwrap_or((0, sqlx::types::Json(vec![])));
    columns.retain(|c| ids.contains(&c.field_id));
    Ok(GridLayout { version, columns })
}

pub async fn save_grid_layout(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    kind: &str,
    target: Uuid,
    input: SaveGridLayout,
) -> Result<i64, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "grid.layout",
        &(ws, kind, target, &input),
    )
    .await?;
    let (id, view, mut ids) = visible(&mut cmd.tx, &cmd.actor, ws, kind, target).await?;
    if input.expected_version < 0 {
        return Err(ServiceError::InvalidInput);
    }
    let mut unpinned = false;
    for (i, c) in input.columns.iter().enumerate() {
        if !ids.remove(&c.field_id)
            || !(110..=580).contains(&c.width)
            || c.pinned && (unpinned || i >= 3)
        {
            return Err(ServiceError::InvalidInput);
        }
        unpinned |= !c.pinned;
    }
    if let Some(version) = cmd.replay().await? {
        return Ok(version);
    }
    // Keep an empty, versioned preference on reset to reject stale saves from other tabs.
    let query = if input.expected_version == 0 {
        "INSERT INTO metadata.grid_layouts(workspace_id,principal_id,table_id,view_id,columns,version)
 VALUES($1,$2,$3,$4,$5,$6::bigint+1) ON CONFLICT DO NOTHING RETURNING version"
    } else {
        "UPDATE metadata.grid_layouts SET columns=$5,version=version+1 WHERE workspace_id=$1 AND principal_id=$2
 AND table_id=$3 AND view_id IS NOT DISTINCT FROM $4 AND version=$6 RETURNING version"
    };
    let version: i64 = sqlx::query_scalar(query)
        .bind(ws.0)
        .bind(cmd.actor.principal_id.0)
        .bind(id.0)
        .bind(view)
        .bind(sqlx::types::Json(input.columns))
        .bind(input.expected_version)
        .fetch_optional(&mut *cmd.tx)
        .await?
        .ok_or(ServiceError::Conflict)?;
    cmd.finish(
        version,
        "grid.layout_changed",
        target,
        serde_json::json!({"version":version}),
    )
    .await
}
