use crate::*;
use arcavin_policy::Actor;

pub async fn workspace(
    pool: &PgPool,
    actor: &Actor,
    id: WorkspaceId,
) -> Result<WorkspaceView, ServiceError> {
    require(actor, id, Action::WorkspaceRead)?;
    let row = sqlx::query("SELECT id,name,version FROM metadata.workspaces WHERE id=$1")
        .bind(id.0)
        .fetch_optional(pool)
        .await?
        .ok_or(ServiceError::NotFound)?;
    Ok(WorkspaceView {
        id: WorkspaceId(row.try_get("id")?),
        name: row.try_get("name")?,
        version: row.try_get("version")?,
    })
}
pub async fn rename_workspace(
    pool: &PgPool,
    actor: &Actor,
    id: WorkspaceId,
    input: RenameWorkspace,
) -> Result<WorkspaceView, ServiceError> {
    let name = validate_name(&input.name)?;
    if input.expected_version < 1 {
        return Err(ServiceError::InvalidInput);
    }
    let mut tx = pool.begin().await?;
    let actor = locked_actor(&mut tx, actor).await?;
    require(&actor, id, Action::WorkspaceManage)?;
    let row=sqlx::query("UPDATE metadata.workspaces SET name=$1,version=version+1 WHERE id=$2 AND version=$3 RETURNING version")
        .bind(&name).bind(id.0).bind(input.expected_version).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Conflict)?;
    let version: i64 = row.try_get("version")?;
    event(
        &mut tx,
        &actor,
        "workspace.renamed",
        id.0,
        serde_json::json!({"version":version}),
    )
    .await?;
    tx.commit().await?;
    Ok(WorkspaceView { id, name, version })
}
async fn table_grants(
    pool: &PgPool,
    actor: &Actor,
    id: TableId,
) -> Result<Vec<Action>, ServiceError> {
    let level=sqlx::query_scalar("SELECT level FROM metadata.acl_for($1,$2) WHERE table_id=$3 AND field_id IS NULL AND view_id IS NULL")
        .bind(actor.workspace_id.0).bind(actor.principal_id.0).bind(id.0).fetch_optional(pool).await?;
    Ok(access::actions(level))
}
pub async fn permissions(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    table: TableId,
) -> Result<PermissionsView, ServiceError> {
    if actor.workspace_id != ws {
        return Err(ServiceError::NotFound);
    }
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM metadata.catalog_tables WHERE workspace_id=$1 AND id=$2)",
    )
    .bind(ws.0)
    .bind(table.0)
    .fetch_one(pool)
    .await?;
    if !exists {
        return Err(ServiceError::NotFound);
    }
    let grants = table_grants(pool, actor, table).await?;
    let read = arcavin_policy::allows(actor, ws, Some(table), &grants, Action::TableRead);
    if !read {
        return Err(ServiceError::NotFound);
    }
    // Only explain a readable table. Never return another principal's grants.
    let write = arcavin_policy::allows(actor, ws, Some(table), &grants, Action::TableWrite);
    let write_restriction = if write {
        None
    } else if !arcavin_policy::role_allows(actor.role, Action::TableWrite) {
        Some(WriteRestriction::ViewerRole)
    } else if !actor.scopes.contains(&Action::TableWrite) {
        Some(WriteRestriction::TokenScope)
    } else {
        Some(WriteRestriction::TableGrant)
    };
    Ok(PermissionsView {
        write_restriction,
        table_id: table,
        read,
        write,
        schema: arcavin_policy::allows(actor, ws, Some(table), &grants, Action::TableSchema),
    })
}
pub async fn tables(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
) -> Result<Vec<TableView>, ServiceError> {
    require(actor, ws, Action::WorkspaceRead)?;
    // One query, not an unbounded permission-query loop. Table visibility must have a read scope.
    if !actor.scopes.contains(&Action::TableRead) {
        return Ok(vec![]);
    }
    let rows=sqlx::query("SELECT t.id,t.name,t.description,t.version,t.dataset_id,d.name AS dataset_name,
        fav.table_id IS NOT NULL AS favorite, m.table_id IS NOT NULL AS mirrored
        FROM metadata.catalog_tables t
        LEFT JOIN metadata.datasets d ON d.workspace_id=t.workspace_id AND d.id=t.dataset_id
        LEFT JOIN metadata.table_favorites fav ON fav.workspace_id=t.workspace_id AND fav.principal_id=$2 AND fav.table_id=t.id
        LEFT JOIN metadata.mirrors m ON m.table_id=t.id
        LEFT JOIN metadata.acl_for($1,$2) g ON g.table_id=t.id AND g.field_id IS NULL AND g.view_id IS NULL WHERE t.workspace_id=$1 AND NOT t.archived AND NOT coalesce(d.archived,false) AND ($3 OR g.level>0) AND ($4::uuid[] IS NULL OR t.id=ANY($4)) ORDER BY t.name,t.id LIMIT 1000")
        .bind(ws.0).bind(actor.principal_id.0).bind(actor.role==Role::Owner).bind(actor.table_ids.as_ref().map(|ids|ids.iter().map(|id|id.0).collect::<Vec<_>>())).fetch_all(pool).await?;
    rows.iter()
        .map(|r| {
            Ok(TableView {
                description: r.try_get("description")?,
                dataset_id: r.try_get::<Option<Uuid>, _>("dataset_id")?.map(DatasetId),
                dataset_name: r.try_get("dataset_name")?,
                favorite: r.try_get("favorite")?,
                mirrored: r.try_get("mirrored")?,
                id: TableId(r.try_get("id")?),
                workspace_id: ws,
                name: r.try_get("name")?,
                version: r.try_get("version")?,
            })
        })
        .collect()
}
pub async fn set_grant(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    table: TableId,
    principal: PrincipalId,
    input: SetGrant,
) -> Result<(), ServiceError> {
    if input.actions.len() > 3
        || input
            .actions
            .iter()
            .any(|a| matches!(a, Action::WorkspaceRead | Action::WorkspaceManage))
    {
        return Err(ServiceError::InvalidInput);
    }
    let mut tx = pool.begin().await?;
    let actor = locked_actor(&mut tx, actor).await?;
    require(&actor, ws, Action::WorkspaceManage)?;
    access::lock(&mut tx, ws, true).await?;
    if input.actions.iter().any(|a| !actor.scopes.contains(a)) {
        return Err(ServiceError::Forbidden);
    }
    let role: Option<String> = sqlx::query_scalar(
        "SELECT role FROM metadata.memberships WHERE workspace_id=$1 AND principal_id=$2 FOR SHARE",
    )
    .bind(ws.0)
    .bind(principal.0)
    .fetch_optional(&mut *tx)
    .await?;
    let role = role
        .and_then(|r| Role::parse(&r))
        .ok_or(ServiceError::NotFound)?;
    if input
        .actions
        .iter()
        .any(|a| !arcavin_policy::role_allows(role, *a))
    {
        return Err(ServiceError::Forbidden);
    }
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM metadata.catalog_tables WHERE workspace_id=$1 AND id=$2)",
    )
    .bind(ws.0)
    .bind(table.0)
    .fetch_one(&mut *tx)
    .await?;
    if !exists {
        return Err(ServiceError::NotFound);
    }
    sqlx::query("INSERT INTO metadata.table_grants(workspace_id,table_id,principal_id,actions) VALUES($1,$2,$3,$4) ON CONFLICT(table_id,principal_id) DO UPDATE SET actions=EXCLUDED.actions")
        .bind(ws.0).bind(table.0).bind(principal.0).bind(input.actions.iter().map(|a|a.as_str()).collect::<Vec<_>>()).execute(&mut *tx).await?;
    event(
        &mut tx,
        &actor,
        "table.grant_changed",
        table.0,
        serde_json::json!({"principal_id":principal,"actions":input.actions}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
