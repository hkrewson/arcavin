use crate::*;
use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use std::collections::HashSet;
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct BoardLayout {
    pub lane: Uuid,
    pub title: Option<Uuid>,
    pub details: Vec<Uuid>,
    pub compact: bool,
    pub hide_empty: bool,
    pub open_board: bool,
}

#[derive(Default, Serialize, ToSchema)]
pub struct BoardPreference {
    pub version: i64,
    pub layout: Option<BoardLayout>,
}
#[derive(Default, Serialize, ToSchema)]
pub struct BoardLayouts {
    pub personal: BoardPreference,
    pub shared: BoardPreference,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveBoardLayout {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub shared: bool,
    pub reset: bool,
    pub layout: Option<BoardLayout>,
}

// Check every reference against the current projection, including on polling reads.
fn visible(table: &ManagedTable, layout: &layout::Layout, id: Uuid) -> bool {
    !layout.hidden.contains(&id) && table.fields.iter().any(|f| f.id.0 == id)
}
fn axis(table: &ManagedTable, layout: &layout::Layout, id: Uuid) -> bool {
    visible(table, layout, id)
        && table.fields.iter().any(|f| {
            f.id.0 == id && matches!(f.kind, FieldKind::Checkbox | FieldKind::SingleSelect)
        })
}

pub(crate) async fn read(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    table: &ManagedTable,
    view: Uuid,
    layout: &layout::Layout,
) -> Result<BoardLayouts, ServiceError> {
    let rows:Vec<(bool,i64,Option<Json<BoardLayout>>)>=sqlx::query_as(
 "SELECT principal_id IS NULL,version,layout FROM metadata.board_layouts WHERE workspace_id=$1 AND table_id=$2 AND view_id=$3 AND (principal_id IS NULL OR principal_id=$4)")
 .bind(ws.0).bind(table.id.0).bind(view).bind(actor.principal_id.0).fetch_all(&mut **tx).await?;
    let mut result = BoardLayouts::default();
    for (shared, version, value) in rows {
        let layout = value.and_then(|Json(mut b)| {
            if !axis(table, layout, b.lane) {
                return None;
            }
            b.title = b.title.filter(|id| visible(table, layout, *id));
            b.details.retain(|id| visible(table, layout, *id));
            Some(b)
        });
        let slot = if shared {
            &mut result.shared
        } else {
            &mut result.personal
        };
        *slot = BoardPreference { version, layout };
    }
    Ok(result)
}

pub async fn save_board_layout(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: SaveBoardLayout,
) -> Result<i64, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "board.layout",
        &(ws, view, &input),
    )
    .await?;
    arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceRead)?;
    if input.shared {
        arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceManage)?;
        if cmd.actor.role != Role::Owner
            || !Action::ALL.iter().all(|x| cmd.actor.scopes.contains(x))
        {
            return Err(ServiceError::Forbidden);
        }
    }
    let principal = (!input.shared).then_some(cmd.actor.principal_id.0);
    let id = sqlx::query_scalar(
        "SELECT table_id FROM metadata.saved_views WHERE workspace_id=$1 AND id=$2",
    )
    .bind(ws.0)
    .bind(view)
    .fetch_optional(&mut *cmd.tx)
    .await?
    .map(TableId)
    .ok_or(ServiceError::NotFound)?;
    let table = catalog::load_scoped(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        id,
        Action::TableRead,
        Some(view),
    )
    .await?;
    let (layout, _) = views::definition(&mut cmd.tx, &table, view).await?;
    layout
        .compile(&table)
        .map_err(|_| ServiceError::Forbidden)?;
    if input.expected_version < 0 || input.reset != input.layout.is_none() {
        return Err(ServiceError::InvalidInput);
    }
    if let Some(b) = &input.layout {
        let mut used = HashSet::from([b.lane]);
        if !axis(&table, &layout, b.lane)
            || b.details.len() > 6
            || b.title
                .iter()
                .chain(&b.details)
                .any(|id| !visible(&table, &layout, *id) || !used.insert(*id))
        {
            return Err(ServiceError::InvalidInput);
        }
    }
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    let sql = if input.expected_version == 0 {
        "INSERT INTO metadata.board_layouts(workspace_id,principal_id,table_id,view_id,layout,version) VALUES($1,$2,$3,$4,$5,$6::bigint+1) ON CONFLICT DO NOTHING RETURNING version"
    } else {
        "UPDATE metadata.board_layouts SET layout=$5,version=version+1 WHERE workspace_id=$1 AND principal_id IS NOT DISTINCT FROM $2 AND table_id=$3 AND view_id=$4 AND version=$6 RETURNING version"
    };
    let version: i64 = sqlx::query_scalar(sql)
        .bind(ws.0)
        .bind(principal)
        .bind(id.0)
        .bind(view)
        .bind(input.layout.map(Json))
        .bind(input.expected_version)
        .fetch_optional(&mut *cmd.tx)
        .await?
        .ok_or(ServiceError::Conflict)?;
    cmd.finish(
        version,
        "board.layout_changed",
        view,
        serde_json::json!({"shared":input.shared,"version":version,"reset":input.reset}),
    )
    .await
}
